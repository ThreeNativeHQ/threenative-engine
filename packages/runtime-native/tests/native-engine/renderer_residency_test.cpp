#include "check.h"
#include "engine/renderer/render_database.h"
#include "engine/renderer/texture_residency.h"
#include "engine/scene/geometries.h"
#include "mystral/webgpu/context.h"

#include <chrono>
#include <thread>

using namespace tn::engine;
using namespace std::chrono_literals;

void policy() {
    using namespace residency;
    // One pixel spans 16 texels at the far plane after reach and sphere.
    CHECK(level(25, 1, 1, 1, 1, 1024, 1, 2048) == 3);
    CHECK(level(0, 0, 100, 100, 1, 1024, 1, 64) == 0);
    CHECK(level(9, 1, 1, 1, 1, 1024, 1, 2048) == 0);
    CHECK(level(25, 1, 1, 2, 1, 1024, 1, 2048) == 4);
    CHECK(level(25, 1, 1, 1, 2, 1024, 1, 2048) == 2);
    CHECK(level(4200, 1, 1, 1, 1, 1024, 1, 2048) == 4);
    CHECK(level(4200, 1, 0, 1, 1, 1024, 1, 2048) == 0);
    Demand demand;
    demand.add(4);
    demand.add(2);
    CHECK(demand.wanted == 2);
    Delay delay;
    CHECK(!delay.ready(2, 0));
    CHECK(!delay.ready(2, 1.99));
    CHECK(delay.ready(2, 2));
    CHECK(!delay.ready(0, 3));
    CHECK(!delay.ready(2, 4));
}

namespace tn::engine {
struct ResidencyTest {
    static void noErrors(mystral::webgpu::Context& context) {
        bool popped = false;
        WGPUPopErrorScopeCallbackInfo info{};
        info.mode = WGPUCallbackMode_AllowProcessEvents;
        info.userdata1 = &popped;
        info.callback = [](WGPUPopErrorScopeStatus status, WGPUErrorType type, WGPUStringView msg, void* user, void*) {
            if (type != WGPUErrorType_NoError) std::fprintf(stderr, "%.*s\n", int(msg.length), msg.data);
            CHECK(status == WGPUPopErrorScopeStatus_Success && type == WGPUErrorType_NoError);
            *static_cast<bool*>(user) = true;
        };
        wgpuDevicePopErrorScope(context.getDevice(), info);
        for (int i = 0; i < 2000 && !popped; ++i) {
            wgpuInstanceProcessEvents(context.getInstance());
            std::this_thread::sleep_for(1ms);
        }
        CHECK(popped);
    }
    static void run() {
        mystral::webgpu::Context context;
        CHECK(context.initializeHeadless());
        wgpuDevicePushErrorScope(context.getDevice(), WGPUErrorFilter_Validation);
        EventQueue events;
        Renderer r(context.getInstance(), context.getDevice(), context.getQueue(), events);
        r.setSize(128, 128);
        RenderDatabase db;
        Scene scene;
        PerspectiveCamera camera{90, 1, 0.1, 1000};
        auto material = std::make_shared<Material>(MaterialType::Basic);
        auto map = std::make_shared<Texture>();
        std::vector<uint8_t> data(256 * 256 * 4, 255);
        for (size_t i = 0; i < data.size(); i += 4) data[i] = (i / 4 + i / 1024) % 251;
        map->width() = map->height() = 256;
        map->data() = data;
        map->needsUpdate();
        material->maps["map"] = map;
        Mesh mesh(makePlaneGeometry(8, 8), material);
        scene.add(mesh);
        auto draw = [&](double z) {
            camera.position.set(0, 0, z);
            db.render(r, scene, camera);
        };
        auto read = [&](int mip = -1) {
            std::vector<uint8_t> bytes;
            auto done = [&](GpuStatus status, std::vector<uint8_t> pixels) {
                CHECK(status == GpuStatus::Ok);
                bytes = std::move(pixels);
            };
            if (mip < 0) r.readPixels(done);
            else r.readRgba16(r.textures_->records.at(map->ident.value()).texture, done, 4, 0, mip);
            for (int i = 0; i < 2000 && bytes.empty(); ++i) {
                r.poll();
                events.drain();
                if (bytes.empty()) std::this_thread::sleep_for(1ms);
            }
            CHECK(!bytes.empty());
            return bytes;
        };
        r.setTextureResidency(false);
        draw(8);
        const auto nearPixels = read();
        const auto fullBytes = r.textureResidencyInfo().resident;
        CHECK(fullBytes == 87381 * 4);
        draw(25);
        const auto partial = read();
        draw(64);
        const auto middle = read();
        draw(96);
        const auto far = read();
        CHECK(far != nearPixels && far != middle);
        std::vector<std::vector<uint8_t>> chain;
        for (int i = 2; i < 9; ++i) chain.push_back(read(i));
        r.setTextureResidency(true);
        auto& record = r.textures_->records.at(map->ident.value());
        bool first = true;
        auto shrink = [&](unsigned maps = 1) {
            mesh.setVisible(false);
            draw(96);
            draw(96);  // the pass that was under way still holds the nearer demand
            if (first) std::this_thread::sleep_for(2050ms);
            else record.delay.since -= 3;  // run the stress loop without sleeping two seconds per swap
            first = false;
            r.textures_->shrunk = -1;
            draw(96);
            CHECK(r.textureResidencyInfo().saved == (256 * 256 + 128 * 128) * 4);
            CHECK(r.textureResidencyInfo().resident + r.textureResidencyInfo().saved == fullBytes * maps);
            mesh.setVisible(true);
        };
        shrink();
        for (int i = 0; i < 7; ++i) CHECK(read(i) == chain[i]);
        draw(96);
        CHECK(read() == far);
        draw(64);
        CHECK(read() == middle);
        draw(8);
        CHECK(r.textureResidencyInfo().saved == 0 && read() == nearPixels);
        for (int i = 0; i < 96; ++i) {
            shrink();
            draw(25);
            CHECK(record.base == 1 && read() == partial);
            draw(8);
            CHECK(record.base == 0 && read() == nearPixels);
        }
        // An anisotropic sampler reads a finer level than the area of the map says: a tilted wall with a stretched map.
        {
            auto wall = std::make_shared<Material>(MaterialType::Basic);
            auto paint = std::make_shared<Texture>();
            paint->width() = paint->height() = 256;
            paint->data() = data;
            paint->anisotropy = 8;
            paint->needsUpdate();
            wall->maps["map"] = paint;
            auto plane = makePlaneGeometry(8, 8);
            const auto uv = plane->getAttribute("uv");
            for (uint64_t i = 0; i < uv->count(); ++i) uv->setX(i, uv->getX(i) * 6);
            Mesh tilted(plane, wall);
            tilted.rotation.set(-1.3, 0, 0);
            mesh.setVisible(false);
            scene.add(tilted);
            for (double z : {42., 64., 96., 150.}) {
                r.setTextureResidency(false);
                draw(z);
                const auto expected = read();
                r.setTextureResidency(true);
                draw(z);
                r.textures_->records.at(paint->ident.value()).delay.since -= 3;
                r.textures_->shrunk = -1;
                draw(z);
                CHECK(read() == expected);
            }
            CHECK(r.textures_->records.at(paint->ident.value()).base > 0);
            scene.remove(tilted);
            mesh.setVisible(true);
            draw(8);
        }
        // The texture row of the player: a far map gives more back, and a near or pinned one keeps every texel.
        {
            const auto settle = [&](double z) {
                draw(z);
                draw(z);
                record.delay.since -= 3;
                r.textures_->shrunk = -1;
                draw(z);
                return record.base;
            };
            draw(8);
            CHECK(settle(25) == 1);
            const auto spared = r.textureResidencyInfo().saved;
            r.setTextureDetail(0.5);
            CHECK(settle(25) == 2 && r.textureResidencyInfo().saved > spared);
            r.setTextureDetail(0.25);
            draw(8);
            CHECK(record.base == 0 && read() == nearPixels);
            CHECK(settle(8) == 0);
            scene.backgroundTexture = map;
            CHECK(settle(25) == 0);
            scene.backgroundTexture = nullptr;
            r.setTextureDetail(1);
            draw(8);
        }
        shrink();
        r.initTexture(*map);
        CHECK(record.base == 0);
        shrink();
        auto sibling = r.sibling();
        sibling->setSize(128, 128);
        RenderDatabase other;
        std::vector<std::function<void()>> jobs;
        other.encodeJobs = &jobs;
        other.render(*sibling, scene, camera);
        draw(8);
        for (auto& job : jobs) job();
        CHECK(!jobs.empty());
        shrink();
        Texture copy;
        copy.width() = copy.height() = 256;
        copy.data() = data;
        copy.needsUpdate();
        r.copyTextureToTexture(*map, copy, {});
        CHECK(record.base == 0);
        shrink(2);
        r.copyTextureToTexture(copy, *map, {});
        CHECK(record.base == 0);
        draw(96);
        record.delay.since -= 3;
        draw(96);
        CHECK(record.base == 0);
        copy.dispose();
        map->needsUpdate();
        draw(96);
        shrink();
        std::fill(map->data().begin(), map->data().end(), 0);
        map->needsUpdate();
        draw(96);
        const auto updated = read();
        CHECK(updated != far);
        r.setTextureResidency(false);
        draw(96);
        CHECK(read() == updated);
        r.setTextureResidency(true);
        shrink();
        Group hidden;
        hidden.setVisible(false);
        scene.add(hidden);
        std::vector<std::unique_ptr<Mesh>> users;
        for (int i = 0; i < 3000; ++i) {
            users.push_back(std::make_unique<Mesh>(mesh.geometry, material));
            hidden.add(*users.back());
        }
        draw(96);
        CHECK(record.base == 2);
        for (int i = 0; i < 30; ++i) draw(96);
        mesh.position.z = 88;
        draw(96);
        CHECK(record.base == 0);
        mesh.position.z = 0;
        scene.remove(hidden);
        shrink();
        OrthographicCamera ortho;
        db.render(r, scene, ortho);
        CHECK(record.base == 0);
        shrink();
        auto close = std::make_shared<Mesh>(mesh.geometry, material);
        close->position.z = 90;
        close->setVisible(false);
        scene.add(*close);
        draw(96);
        CHECK(record.base == 0);
        scene.remove(*close);
        shrink();
        InstancedMesh instances(mesh.geometry, material, 2);
        instances.setVisible(false);
        scene.add(instances);
        draw(96);
        CHECK(record.base == 2);
        instances.setMatrixAt(1, Matrix4().makeTranslation(0, 0, 90));
        draw(96);
        CHECK(record.base == 0);
        scene.remove(instances);
        shrink();
        CHECK(r.textureResidencyInfo().shrinks >= 96 && r.textureResidencyInfo().grows >= 192);
        map->dispose();
        r.prepareEnvironments({});
        CHECK(r.materialTextureCount() == 0);
        noErrors(context);
    }

    // The page keeps one recorded list of draws and patches the rows that moved beside it. The list still names the
    // map of a replaced row, so a swap in plain sight must not leave that list in use.
    static void rows() {
        mystral::webgpu::Context context;
        CHECK(context.initializeHeadless());
        wgpuDevicePushErrorScope(context.getDevice(), WGPUErrorFilter_Validation);
        EventQueue events;
        Renderer r(context.getInstance(), context.getDevice(), context.getQueue(), events);
        r.setSize(64, 64);
        const RenderFeatures features{.stableRows = true};
        r.setFeatures(features);
        RenderDatabase db(features);
        Scene scene;
        PerspectiveCamera camera{90, 1, 0.1, 1000};
        std::vector<std::unique_ptr<Mesh>> meshes;
        std::vector<std::shared_ptr<Texture>> maps;
        for (int i = 0; i < 6; ++i) {
            auto map = maps.emplace_back(std::make_shared<Texture>());
            map->width() = map->height() = 256;
            map->data().assign(256 * 256 * 4, uint8_t(40 * i));
            map->needsUpdate();
            auto material = std::make_shared<Material>(MaterialType::Basic);
            material->maps["map"] = map;
            meshes.push_back(std::make_unique<Mesh>(makePlaneGeometry(8, 8), material));
            meshes.back()->position.x = 2 * i;
            scene.add(*meshes.back());
        }
        const auto draw = [&](double z) {
            camera.position.set(0, 0, z);
            db.render(r, scene, camera);
        };
        for (int turn = 0; turn < 12; ++turn) {
            for (int i = 0; i < 3; ++i) draw(96);
            for (const auto& map : maps) r.textures_->records.at(map->ident.value()).delay.since -= 3;
            r.textures_->shrunk = -1;
            for (int i = 0; i < 6; ++i) draw(96);
            for (const auto& map : maps) CHECK(r.textures_->records.at(map->ident.value()).base > 0);
            for (int i = 0; i < 3; ++i) draw(8);
            for (const auto& map : maps) CHECK(r.textures_->records.at(map->ident.value()).base == 0);
        }
        noErrors(context);
    }

    // A film cut puts the eye in a new place. What the picture shows is sharp in that frame. What is behind the eye
    // comes a few maps in each frame, because all of them at once stop the game. A turn does not wait for its rest.
    static void cut() {
        mystral::webgpu::Context context;
        CHECK(context.initializeHeadless());
        wgpuDevicePushErrorScope(context.getDevice(), WGPUErrorFilter_Validation);
        EventQueue events;
        Renderer r(context.getInstance(), context.getDevice(), context.getQueue(), events);
        r.setSize(64, 64);
        RenderDatabase db;
        Scene scene;
        PerspectiveCamera camera{90, 1, 0.1, 1000};
        std::vector<std::unique_ptr<Mesh>> meshes;
        std::vector<std::shared_ptr<Texture>> maps;
        for (int i = 0; i < 16; ++i) {
            auto map = maps.emplace_back(std::make_shared<Texture>());
            map->width() = map->height() = 1024;
            map->data().assign(1024 * 1024 * 4, uint8_t(9 * i));
            map->needsUpdate();
            auto material = std::make_shared<Material>(MaterialType::Basic);
            material->side = Side::Double;
            material->maps["map"] = map;
            meshes.push_back(std::make_unique<Mesh>(makePlaneGeometry(4, 4), material));
            meshes.back()->position.set(i % 8 - 3.5, 0, i < 8 ? -6 : 6);  // eight before the eye, eight behind it
            scene.add(*meshes.back());
        }
        const auto draw = [&](double z, double turn = 0) {
            camera.position.set(0, 0, z);
            camera.rotation.set(0, turn, 0);
            db.render(r, scene, camera);
        };
        const auto coarse = [&](int from, int to) {
            int n = 0;
            for (int i = from; i < to; ++i) n += r.textures_->records.at(maps[i]->ident.value()).base > 0;
            return n;
        };
        const auto shrink = [&] {
            for (int i = 0; i < 3; ++i) draw(400);
            for (const auto& map : maps) r.textures_->records.at(map->ident.value()).delay.since -= 3;
            r.textures_->shrunk = -1;
            for (int i = 0; i < 3; ++i) draw(400);
            CHECK(coarse(0, 16) == 16);
        };
        shrink();
        draw(0);
        CHECK(coarse(0, 8) == 0);
        CHECK(coarse(8, 16) >= 5);
        const int rest = coarse(8, 16);
        draw(0);
        CHECK(coarse(8, 16) < rest && coarse(8, 16) > 0);
        draw(0, std::acos(-1.));
        CHECK(coarse(8, 16) == 0);
        shrink();
        for (int i = 0; i < 9; ++i) draw(0);
        CHECK(coarse(0, 16) == 0);  // nobody turned, and the rest came by itself
        // What was hidden and coarse is sharp in the frame that shows it.
        for (int i = 8; i < 16; ++i) meshes[i]->position.z = -6;
        for (int i = 8; i < 16; ++i) meshes[i]->setVisible(false);
        shrink();
        draw(0);
        CHECK(coarse(8, 16) > 0);
        for (int i = 8; i < 16; ++i) meshes[i]->setVisible(true);
        draw(0);
        CHECK(coarse(8, 16) == 0);
        noErrors(context);
    }

    // One large picture holds the page while it goes to the card. A map that the picture does not read yet goes in parts.
    static void parts() {
        mystral::webgpu::Context context;
        CHECK(context.initializeHeadless());
        wgpuDevicePushErrorScope(context.getDevice(), WGPUErrorFilter_Validation);
        EventQueue events;
        Renderer r(context.getInstance(), context.getDevice(), context.getQueue(), events);
        r.setSize(64, 64);
        r.textures_->growTime = std::chrono::hours(1);  // the bytes alone end a frame here
        constexpr uint32_t size = 2048, stride = size * 4;
        std::vector<uint8_t> pixels(size_t(size) * stride, 255);
        for (size_t i = 0; i < pixels.size(); i += 4) pixels[i] = uint8_t(i / 4 % 251 + i / stride);
        std::vector<uint32_t> sent;  // rows of each copy
        r.setExternalImageCopy([&](uint32_t, WGPUTexture gpu, bool, bool, uint32_t firstRow, uint32_t rows) {
            sent.push_back(rows);
            WGPUImageCopyTexture_Compat destination = {};
            destination.texture = gpu;
            destination.aspect = WGPUTextureAspect_All;
            destination.origin.y = firstRow;
            WGPUTextureDataLayout_Compat layout = {};
            layout.bytesPerRow = stride;
            layout.rowsPerImage = rows;
            const WGPUExtent3D extent = {size, rows, 1};
            wgpuQueueWriteTexture(context.getQueue(), &destination, pixels.data() + size_t(firstRow) * stride, size_t(rows) * stride, &layout, &extent);
            return true;
        });
        RenderDatabase db;
        Scene scene;
        PerspectiveCamera camera{90, 1, 0.1, 1000};
        auto map = std::make_shared<Texture>();
        map->width() = map->height() = size;
        map->flipY = false;
        map->external() = std::make_shared<const ExternalImage>(3, size, size, nullptr);
        map->needsUpdate();
        auto material = std::make_shared<Material>(MaterialType::Basic);
        material->side = Side::Double;
        material->maps["map"] = map;
        Mesh mesh(makePlaneGeometry(4, 4), material);
        mesh.position.z = 6;  // behind the eye of draw(0)
        scene.add(mesh);
        const auto draw = [&](double z, double turn = 0) {
            camera.position.set(0, 0, z);
            camera.rotation.set(0, turn, 0);
            sent.clear();
            db.render(r, scene, camera);
            uint32_t rows = 0;
            for (const auto part : sent) rows += part;
            return rows;
        };
        const auto read = [&] {
            std::vector<uint8_t> bytes;
            r.readPixels([&](GpuStatus status, std::vector<uint8_t> result) { CHECK(status == GpuStatus::Ok); bytes = std::move(result); });
            for (int i = 0; i < 2000 && bytes.empty(); ++i) {
                r.poll();
                events.drain();
                if (bytes.empty()) std::this_thread::sleep_for(1ms);
            }
            CHECK(!bytes.empty());
            return bytes;
        };
        const double back = std::acos(-1.);
        CHECK(draw(0, back) == size);  // its first use takes all of it
        const auto whole = read();
        auto& record = r.textures_->records.at(map->ident.value());
        const auto shrink = [&] {
            for (int i = 0; i < 3; ++i) draw(400);
            record.delay.since -= 3;
            r.textures_->shrunk = -1;
            for (int i = 0; i < 3; ++i) draw(400);
            CHECK(record.base > 0);
        };
        shrink();
        CHECK(draw(0) == size / 2);  // 8 MB
        for (const auto rows : sent) CHECK(rows * stride <= 2 << 20);
        CHECK(record.base > 0);  // the old map stays until the new one is whole
        CHECK(draw(0) == size / 2);
        CHECK(record.base == 0 && !record.growing);
        draw(0, back);
        CHECK(read() == whole);
        // A turn does not wait: the rest comes in the frame that shows it, and no row goes twice.
        shrink();
        CHECK(draw(0) == size / 2);
        CHECK(draw(0, back) == size / 2);
        CHECK(record.base == 0 && read() == whole);
        // A player who goes away again gives the half map back.
        shrink();
        CHECK(draw(0) == size / 2 && record.growing);
        for (int i = 0; i < 3; ++i) draw(400);
        CHECK(!record.growing && record.base > 0);
        // New pixels start again.
        CHECK(draw(0) == size / 2 && record.growing);
        for (auto& byte : pixels) byte = 255;
        map->needsUpdate();
        draw(0, back);
        CHECK(record.base == 0 && !record.growing && read() != whole);
        // A frame that already took its time sends one part.
        shrink();
        r.textures_->growTime = {};
        CHECK(draw(0) == size / 8);
        map->dispose();
        r.prepareEnvironments({});
        CHECK(r.materialTextureCount() == 0);
        noErrors(context);
    }

    // The walk's list follows adds, removes and moves between parents without a full scan of the scene.
    static void tree() {
        mystral::webgpu::Context context;
        CHECK(context.initializeHeadless());
        EventQueue events;
        Renderer r(context.getInstance(), context.getDevice(), context.getQueue(), events);
        r.setSize(16, 16);
        RenderDatabase db;
        Scene scene;
        PerspectiveCamera camera{90, 1, 0.1, 1000};
        camera.position.set(0, 0, 9);
        auto map = std::make_shared<Texture>();
        map->width() = map->height() = 4;
        map->data().assign(64, 90);
        map->needsUpdate();
        auto material = std::make_shared<Material>(MaterialType::Basic);
        material->maps["map"] = map;
        const auto plane = makePlaneGeometry(1, 1);
        std::vector<std::unique_ptr<Object3D>> nodes;
        for (int i = 0; i < 40; ++i) {
            if (i % 2) nodes.push_back(std::make_unique<Mesh>(plane, material));
            else nodes.push_back(std::make_unique<Group>());
        }
        uint32_t random = 7;
        const auto dice = [&](uint32_t n) { return (random = random * 1664525u + 1013904223u) / 65536 % n; };
        for (int turn = 0; turn < 600; ++turn) {
            for (uint32_t k = dice(4); k-- > 0;) {
                Object3D& node = *nodes[dice(40)];
                Object3D* parent = dice(3) ? nodes[dice(40)].get() : &scene;
                bool loop = false;
                for (auto* up = parent; up; up = up->parent) loop |= up == &node;
                if (dice(4) == 0) { if (node.parent) node.parent->remove(node); }
                else if (!loop) parent->add(node);
            }
            db.render(r, scene, camera);
            std::vector<uint64_t> expected, list = db.residencyMeshes_;
            const auto walk = [&](auto& self, Object3D& object) -> void {
                if (dynamic_cast<Mesh*>(&object)) expected.push_back(object.id());
                for (auto* child : object.children) self(self, *child);
            };
            walk(walk, scene);
            if (db.residencyKey_ != scene.subtreeKey()) continue;  // nothing on the card yet, so nothing to follow
            std::sort(expected.begin(), expected.end());
            std::sort(list.begin(), list.end());
            CHECK(list == expected);
            CHECK(db.residencyById_.size() == expected.size());
        }
        CHECK(db.residencyKey_ == scene.subtreeKey());
    }

    // A graph that reads a picture at the mesh's uv, scaled by a constant, is as easy to measure as a plain map. A
    // coordinate it cannot follow, a texel read or a size read keeps the picture whole.
    static void graphs() {
        namespace g = shader::graph;
        mystral::webgpu::Context context;
        CHECK(context.initializeHeadless());
        EventQueue events;
        Renderer r(context.getInstance(), context.getDevice(), context.getQueue(), events);
        r.setSize(64, 64);
        RenderDatabase db;
        Scene scene;
        PerspectiveCamera camera{90, 1, 0.1, 1000};
        const auto read = [](const std::shared_ptr<Texture>& map, g::Node at) {
            return g::objectTexture(map, "nodeMapT" + std::to_string(map->ident.binding()), std::move(at));
        };
        std::vector<std::shared_ptr<Texture>> maps;
        std::vector<std::unique_ptr<Mesh>> meshes;
        const auto wall = [&](const std::function<g::Node(const std::shared_ptr<Texture>&)>& colour) {
            auto map = maps.emplace_back(std::make_shared<Texture>());
            map->width() = map->height() = 256;
            map->data().assign(256 * 256 * 4, 90);
            map->needsUpdate();
            auto material = std::make_shared<Material>(MaterialType::Basic);
            material->nodes.colorNode = colour(map);
            meshes.push_back(std::make_unique<Mesh>(makePlaneGeometry(8, 8), material));
            scene.add(*meshes.back());
        };
        wall([&](const auto& map) { return read(map, g::uv()); });
        wall([&](const auto& map) { return read(map, g::add(g::mul(g::uv(), g::float_(0.1)), g::float_(0.5))); });
        wall([&](const auto& map) { return g::add(read(map, g::uv()), read(map, g::mul(g::uv(), g::float_(0.01)))); });
        wall([&](const auto& map) { return read(map, g::mul(g::uv(), g::uniform("k", shader::Type::f32(), {1}))); });
        for (int i = 0; i < 9; ++i) {
            if (i == 3) for (const auto& map : maps) r.textures_->records.at(map->ident.value()).delay.since -= 3;
            camera.position.set(0, 0, 80);
            db.render(r, scene, camera);
        }
        const auto base = [&](int i) { return r.textures_->records.at(maps[i]->ident.value()).base; };
        CHECK(base(0) == 2);
        CHECK(base(1) == 1);  // ten times as large on the wall
        CHECK(base(2) == 0);
        CHECK(base(3) == 0);
    }
};
}

TN_TEST_MAIN({"policy", policy}, {"swaps", ResidencyTest::run}, {"rows", ResidencyTest::rows}, {"cut", ResidencyTest::cut}, {"parts", ResidencyTest::parts}, {"graphs", ResidencyTest::graphs}, {"tree", ResidencyTest::tree})
