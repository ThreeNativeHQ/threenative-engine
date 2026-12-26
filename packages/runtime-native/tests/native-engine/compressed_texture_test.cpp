// PRD-867: a compressed texture uploads in its block format and draws. The KTX2 fixture (ktx2-textured.glb,
// solid red ETC1S base colour) loads on a device with texture-compression-bc: the loader transcodes it to BC7
// levels, the renderer uploads them, and a mapped plane reads back red. A device created without the feature
// refuses the same texture by name instead of drawing it blank.
#include "check.h"
#include "engine/abi/bindings.h"
#include "engine/assets/gltf/loader.h"
#include "engine/foundation/buffers.h"
#include "engine/renderer/pipeline_cache.h"
#include "engine/renderer/render_database.h"
#include "engine/renderer/renderer.h"
#include "engine/scene/nodes.h"
#include "engine/scene/texture.h"
#include "mystral/webgpu/context.h"
#include "mystral/webgpu_compat.h"

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <thread>

extern "C" int stbi_write_png(const char* filename, int w, int h, int comp, const void* data, int stride);

using namespace tn::engine;

namespace {

std::shared_ptr<const Texture> loadedMap() {
    std::ifstream in(TN_GLTF_KTX2_FIXTURE, std::ios::binary);
    const std::string bytes((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    const gltf::LoadResult loaded =
        gltf::load(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size()));
    if (!loaded.error.empty()) std::printf("ktx2 fixture: %s\n", loaded.error.c_str());
    const auto* mesh = loaded.scene ? dynamic_cast<Mesh*>(loaded.scene->getObjectByName("quad")) : nullptr;
    if (!mesh || !mesh->material) return nullptr;
    const auto found = mesh->material->maps.find("map");
    return found == mesh->material->maps.end() ? nullptr : found->second;
}

struct Plane {
    BufferStore positions{Scalar::F32, 12};
    BufferStore uvs{Scalar::F32, 8};
    BufferStore indices{Scalar::U16, 6};
    Plane() {
        const float v[12] = {-1, 1, 0, 1, 1, 0, -1, -1, 0, 1, -1, 0};
        const float uv[8] = {0, 0, 1, 0, 0, 1, 1, 1};
        const uint16_t i[6] = {0, 2, 1, 2, 3, 1};
        positions.write(0, v, sizeof v);
        uvs.write(0, uv, sizeof uv);
        indices.write(0, i, sizeof i);
    }
};

CameraState ortho() {
    CameraState camera;
    camera.matrixWorldInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -5, 1};
    camera.projectionMatrix = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1 / 9.9, 0, 0, 0, -0.1 / 9.9, 1};
    return camera;
}

std::vector<uint8_t> readPixels(Renderer& renderer, EventQueue& events) {
    std::vector<uint8_t> out;
    bool done = false;
    renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> px) {
        if (status == GpuStatus::Ok) out = std::move(px);
        done = true;
    });
    for (int i = 0; i < 4000 && !done; ++i) {
        renderer.poll();
        events.drain();
        if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    return out;
}

std::vector<uint8_t> drawn(Renderer& renderer, EventQueue& events, const std::shared_ptr<const Texture>& map,
                           float alphaTest = 0) {
    renderer.setSize(8, 8);
    const Plane plane;
    shader::StandardMaterial material;
    material.alphaTest = alphaTest;
    DrawItem item;
    item.key = item.id = 1;
    item.kind = MaterialKind::Basic;
    item.positions = const_cast<BufferStore*>(&plane.positions);
    item.uvs = const_cast<BufferStore*>(&plane.uvs);
    item.indices = const_cast<BufferStore*>(&plane.indices);
    item.material = &material;
    item.map = map.get();  // DrawItem holds a const Texture*
    item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    const std::vector<DrawItem> items{item};
    renderer.render(items, ortho(), LightState{}, {0, 0, 1, 1});
    return readPixels(renderer, events);
}

bool rendersPixels(mystral::webgpu::Context& context) {
    WGPUAdapterInfo info{};
    wgpuAdapterGetInfo(context.getAdapter(), &info);
    const bool pixels = info.backendType != WGPUBackendType_Null;
    wgpuAdapterInfoFreeMembers(info);
    return pixels;
}

void bc7Draws() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    const bool pixels = rendersPixels(context);
    if (!pixels) std::fprintf(stderr, "TN_BC7_REQUIRES_RENDERING_BACKEND\n");
    CHECK(pixels);
    const bool bc = wgpuDeviceHasFeature(context.getDevice(), WGPUFeatureName_TextureCompressionBC);
    if (!bc) std::fprintf(stderr, "TN_BC7_REQUIRES_TEXTURE_COMPRESSION_BC on this adapter\n");
    CHECK(bc);
    if (!pixels || !bc) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    CHECK(compressedTextureTarget().load() == kTextureBC7Format);
    const auto map = loadedMap();
    CHECK(map && map->compressed());
    if (!map || !map->compressed()) return;
    std::printf("bc7 map: %ux%u, %zu levels, level 0 %zu bytes\n", map->width(), map->height(), map->mipmaps().size(),
                map->mipmaps()[0].data.size());
    CHECK(map->imageSource->mipmapFormat == kTextureBC7Format);
    CHECK(map->mipmaps()[0].data.size() == 2 * 2 * 16);  // 8x8: 2x2 blocks of 16 bytes
    CHECK(map->data().empty());
    // The control: the same plane under an RGBA red texture, so a blank draw is told from a blank texture.
    auto control = std::make_shared<Texture>();
    control->width() = control->height() = 8;
    for (int i = 0; i < 64; ++i) control->data().insert(control->data().end(), {255, 0, 0, 255});
    control->flipY = false;
    control->needsUpdate();
    const auto rgba = drawn(renderer, events, control);
    CHECK(rgba.size() == 8 * 8 * 4);
    if (rgba.size() == 8 * 8 * 4) std::printf("rgba control centre pixel: %u %u %u\n", rgba[144], rgba[145], rgba[146]);
    const auto px = drawn(renderer, events, map);
    CHECK(px.size() == 8 * 8 * 4);
    if (px.size() != 8 * 8 * 4) return;
    const uint8_t* centre = &px[(4 * 8 + 4) * 4];
    std::printf("bc7 centre pixel: %u %u %u %u\n", centre[0], centre[1], centre[2], centre[3]);
    CHECK(centre[0] > 230 && centre[1] < 25 && centre[2] < 25);  // the fixture's red, not the blue clear

    // A panorama samples BC7 but writes its six cube faces to a renderable format.
    auto sky = std::make_shared<Texture>();
    sky->width() = map->width();
    sky->height() = map->height();
    sky->mapping = 303;  // EquirectangularReflectionMapping
    sky->colorSpace = TextureColorSpace::SRGB;
    sky->mipmaps() = map->mipmaps();
    sky->imageSource->mipmapFormat = kTextureBC7Format;
    sky->needsUpdate();
    Scene scene;
    scene.backgroundTexture = sky;
    PerspectiveCamera camera(55, 1, 0.1, 100);
    RenderDatabase database;
    const auto compiled = database.compileAsync(renderer, scene, camera);
    CHECK(!compiled.empty());
    for (const auto& pipeline : compiled) {
        for (int i = 0; i < 4000 && !pipeline->ready(); ++i) {
            renderer.poll();
            events.drain();
            if (!pipeline->ready()) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(pipeline->ready());
        CHECK(pipeline->get() != nullptr);
    }
    CHECK(database.render(renderer, scene, camera, {0, 0, 1, 1}) != 0);
    const auto panorama = readPixels(renderer, events);
    CHECK(panorama.size() == 8 * 8 * 4);
    if (panorama.size() == 8 * 8 * 4) {
        const uint8_t* pixel = &panorama[(4 * 8 + 4) * 4];
        CHECK(pixel[0] > 230 && pixel[1] < 25 && pixel[2] < 25);
    }
}

// PRD-867 AC-7: a streamed texture holds its coarse level first, then one finer level is written into the GPU
// texture that is already there. Level 1 is one all-zero BC7 block (an invalid mode: transparent black), level 0
// the fixture's red blocks. Only level 0's 64 bytes go up: a re-created texture would upload level 1 again.
void finerLevelWritesInPlace() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (!rendersPixels(context) || !wgpuDeviceHasFeature(context.getDevice(), WGPUFeatureName_TextureCompressionBC)) {
        std::fprintf(stderr, "TN_BC7_REQUIRES_TEXTURE_COMPRESSION_BC on a rendering adapter\n");
        CHECK(false);
        return;
    }
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setPresentationRevealed(true);  // a revealed game: uploads keep to the per-frame budget
    const auto red = loadedMap();
    CHECK(red && red->compressed());
    if (!red || !red->compressed()) return;
    auto map = std::make_shared<Texture>();
    map->width() = map->height() = 8;
    map->flipY = false;
    map->allocateMipmaps(kTextureBC7Format, 2);
    CHECK(!map->compressed());  // no level holds blocks yet: nothing to sample
    std::string early;
    try {
        map->writeMipLevel(0, red->mipmaps()[0].data);
    } catch (const std::invalid_argument& refused) {
        early = refused.what();
    }
    CHECK(early == "TN_NATIVE_TEXTURE_INVALID: compressed level 0 before level 1: levels arrive coarse first");
    map->writeMipLevel(1, std::vector<uint8_t>(16, 0));
    CHECK(map->compressed() && map->residentLevel() == 1);
    // Model textures start with a decoded tail; expand it without replacing the shared source.
    map = std::make_shared<Texture>();
    map->width() = map->height() = 4;
    map->flipY = false;
    map->allocateMipmaps(kTextureBC7Format, 1);
    map->writeMipLevel(0, std::vector<uint8_t>(16, 0));
    const auto alias = std::make_shared<Texture>(*map);
    CHECK(!alias->prepareStreamedMipLayout(16, 8, 2));
    CHECK(map->prepareStreamedMipLayout(8, 8, 2));
    CHECK(alias->prepareStreamedMipLayout(8, 8, 2)); // another material uses the same image
    CHECK(alias->residentLevel() == 1);
    const uint32_t beforeVersion = alias->version();
    const auto coarse = drawn(renderer, events, map);
    CHECK(coarse.size() == 8 * 8 * 4);
    if (coarse.size() != 8 * 8 * 4) return;
    const uint64_t before = renderer.textureUploadBytes(), groups = renderer.currentGroupEpoch();
    map->writeMipLevel(0, red->mipmaps()[0].data);
    CHECK(map->residentLevel() == 0);
    CHECK(alias->version() != beforeVersion && alias->residentLevel() == 0);
    const auto fine = drawn(renderer, events, map);
    CHECK(fine.size() == 8 * 8 * 4);
    if (fine.size() != 8 * 8 * 4) return;
    const uint64_t uploaded = renderer.textureUploadBytes() - before;
    const uint8_t* a = &coarse[(4 * 8 + 4) * 4];
    const uint8_t* b = &fine[(4 * 8 + 4) * 4];
    std::printf("coarse centre %u %u %u, fine centre %u %u %u, bytes uploaded for the finer level %llu\n", a[0], a[1],
                a[2], b[0], b[1], b[2], static_cast<unsigned long long>(uploaded));
    CHECK(a[0] < 25);                  // the black coarse level, not the red one
    CHECK(b[0] > 230 && b[1] < 25);    // the finer red level is sampled
    CHECK(uploaded == 2 * 2 * 16);     // level 0 alone: no re-create, no rewrite of level 1
    CHECK(renderer.currentGroupEpoch() == groups);  // the other draws keep their groups and bundles

    const uint64_t fullId = map->ident.value();
    const uint64_t aliasId = alias->ident.value();
    const uint64_t beforeTrim = renderer.textureUploadBytes();
    CHECK(map->trimStreamedMipTail(1));
    CHECK(alias->trimStreamedMipTail(1));
    CHECK(map->ident.value() != fullId && alias->ident.value() != aliasId);
    CHECK(map->mipAllocationBase() == 1 && alias->residentLevel() == 1);
    const auto trimmed = drawn(renderer, events, alias);
    CHECK(trimmed.size() == fine.size());
    if (trimmed.size() != fine.size()) return;
    CHECK(trimmed[(4 * 8 + 4) * 4] < 25);
    const uint64_t trimmedBytes = renderer.textureUploadBytes() - beforeTrim;
    CHECK(trimmedBytes == 16);
    const uint64_t beforeRestore = renderer.textureUploadBytes();
    map->writeMipLevel(0, red->mipmaps()[0].data);
    const auto restored = drawn(renderer, events, alias);
    CHECK(restored == fine);
    std::printf("TN_TEST_TEXTURE_POOL {\"promotedBytes\":%llu,\"trimmedBytes\":%llu,\"restoredBytes\":%llu,\"restoredMatches\":%s}\n",
                static_cast<unsigned long long>(uploaded), static_cast<unsigned long long>(trimmedBytes),
                static_cast<unsigned long long>(renderer.textureUploadBytes() - beforeRestore),
                restored == fine ? "true" : "false");

    Texture tinyTail;
    tinyTail.width() = tinyTail.height() = 64;
    tinyTail.allocateMipmaps(kTextureBC7Format, 7);
    tinyTail.writeMipLevel(6, std::vector<uint8_t>(16, 0));
    CHECK(tinyTail.trimStreamedMipTail(1));
    CHECK(tinyTail.residentLevel() == 6 && tinyTail.mipAllocationBase() == 4);

    // An 8 MiB promotion streams across frames with the old view bound until its level commits.
    constexpr uint32_t width = 4096, height = 2048;
    constexpr uint64_t fullBytes = uint64_t(width) * height;
    auto large = std::make_shared<Texture>();
    large->width() = width;
    large->height() = height;
    large->flipY = false;
    large->allocateMipmaps(kTextureBC7Format, 2);
    large->writeMipLevel(1, std::vector<uint8_t>(fullBytes / 4, 0));
    const uint64_t beforeTail = renderer.textureUploadBytes();
    for (int frame = 0; frame < 8; ++frame) {
        (void)drawn(renderer, events, large);
        CHECK(renderer.uploadBytesPerFrame() <= 4 * 1024 * 1024);
        if (renderer.uploadQueueDepth() == 0) break;
    }
    CHECK(renderer.uploadQueueDepth() == 0);
    CHECK(renderer.textureUploadBytes() - beforeTail == fullBytes / 4);
    const uint64_t start = renderer.textureUploadBytes();
    large->writeMipLevel(0, std::vector<uint8_t>(fullBytes, 0));
    (void)drawn(renderer, events, large);
    const uint64_t first = renderer.textureUploadBytes() - start;
    CHECK(first > 0 && first <= 4 * 1024 * 1024);

    // A new full-resolution asset has the same budget. Its first complete coarse mip is drawable.
    auto arriving = std::make_shared<Texture>();
    arriving->width() = width;
    arriving->height() = height;
    arriving->flipY = false;
    arriving->repeat.set(8.0 / width, 8.0 / height);
    arriving->allocateMipmaps(kTextureBC7Format, 2);
    std::vector<uint8_t> redFine(fullBytes);
    for (size_t offset = 0; offset < redFine.size(); offset += 16)
        std::copy_n(red->mipmaps()[0].data.begin(), 16, redFine.begin() + offset);
    arriving->writeMipLevel(1, std::vector<uint8_t>(fullBytes / 4, 0));
    arriving->writeMipLevel(0, std::move(redFine));
    const uint64_t beforeArrival = renderer.textureUploadBytes();
    bool drewTail = false;
    for (int frame = 0; frame < 4 && !drewTail; ++frame) {
        const uint64_t beforeFrame = renderer.textureUploadBytes();
        const auto earlyArrival = drawn(renderer, events, arriving);
        CHECK(renderer.textureUploadBytes() - beforeFrame <= 4 * 1024 * 1024);
        drewTail = earlyArrival.size() == fine.size() && earlyArrival[(4 * 8 + 4) * 4] < 25;
    }
    CHECK(drewTail);
    CHECK(renderer.textureUploadBytes() - beforeArrival < fullBytes + fullBytes / 4);

    renderer.setPresentationRevealed(false);
    const uint64_t beforeOldPromotion = renderer.textureUploadBytes();
    (void)drawn(renderer, events, large);
    CHECK(renderer.textureUploadBytes() - beforeOldPromotion == fullBytes - first);
    const uint64_t beforeFinish = renderer.textureUploadBytes();
    const auto finishedArrival = drawn(renderer, events, arriving);
    const uint64_t arrived = renderer.textureUploadBytes() - beforeFinish;
    CHECK(finishedArrival.size() == fine.size() && finishedArrival[(4 * 8 + 4) * 4] > 230 &&
          finishedArrival[(4 * 8 + 4) * 4 + 1] < 25);
    CHECK(arrived > 0);

    // Rewriting an already visible mip must still respect the play budget and keep the old view.
    renderer.setPresentationRevealed(true);
    const uint64_t beforeRewrite = renderer.textureUploadBytes();
    arriving->writeMipLevel(0, std::vector<uint8_t>(fullBytes, 0));
    const auto duringRewrite = drawn(renderer, events, arriving);
    const uint64_t rewriteFirst = renderer.textureUploadBytes() - beforeRewrite;
    std::printf("TN_TEST_COMPRESSED_REWRITE firstBytes=%llu\n", static_cast<unsigned long long>(rewriteFirst));
    CHECK(rewriteFirst > 0 && rewriteFirst <= 4 * 1024 * 1024);
    CHECK(renderer.uploadQueueDepth() == 1);
    CHECK(duringRewrite.size() == fine.size() && duringRewrite[(4 * 8 + 4) * 4] > 230);
    for (int frame = 0; frame < 20 && renderer.uploadQueueDepth() != 0; ++frame) {
        const auto rewriting = drawn(renderer, events, arriving);
        CHECK(renderer.uploadBytesPerFrame() <= 4 * 1024 * 1024);
        if (renderer.uploadQueueDepth() != 0)
            CHECK(rewriting.size() == fine.size() && rewriting[(4 * 8 + 4) * 4] > 230);
    }
    CHECK(renderer.uploadQueueDepth() == 0);
    const auto rewritten = drawn(renderer, events, arriving);
    CHECK(rewritten.size() == fine.size() && rewritten[(4 * 8 + 4) * 4] < 25);
    if (const char* capture = std::getenv("TN_COMPRESSED_REWRITE_CAPTURE")) {
        std::printf("TN_TEST_RED_BC7 ");
        for (size_t i = 0; i < 16; ++i) std::printf("%02x", red->mipmaps()[0].data[i]);
        std::puts("");
        const auto save = [&](const char* name, const std::vector<uint8_t>& pixels) {
            const auto path = std::string(capture) + "-" + name + ".png";
            CHECK(pixels.size() == 8 * 8 * 4 && stbi_write_png(path.c_str(), 8, 8, 4, pixels.data(), 8 * 4));
        };
        save("before", finishedArrival);
        save("pending", duringRewrite);
        save("committed", rewritten);
    }

    // A late RGBA texture has no coarser level to show, so its first frame uploads it whole: it draws its own
    // pixels at once, never a placeholder, even when its rows have to be flipped.
    auto rgba = std::make_shared<Texture>();
    rgba->width() = rgba->height() = 2048;
    rgba->generateMipmaps = false;
    rgba->flipY = true;
    rgba->repeat.set(8.0 / rgba->width(), 8.0 / rgba->height());
    rgba->data().resize(size_t(rgba->width()) * rgba->height() * 4, 255);
    for (size_t pixel = 0; pixel < rgba->data().size(); pixel += 4) {
        rgba->data()[pixel + 1] = 0;
        rgba->data()[pixel + 2] = 0;
    }
    rgba->needsUpdate();
    renderer.setPresentationRevealed(true);
    const uint64_t beforeRgba = renderer.textureUploadBytes();
    const auto beforeCommit = drawn(renderer, events, rgba);
    const uint64_t rgbaFirst = renderer.textureUploadBytes() - beforeRgba;
    CHECK(rgbaFirst == rgba->data().size() && renderer.uploadQueueDepth() == 0);
    CHECK(beforeCommit.size() == fine.size() && beforeCommit[(4 * 8 + 4) * 4] > 230 &&
          beforeCommit[(4 * 8 + 4) * 4 + 1] < 25);

    // An alpha-tested material's first frame draws its own map too: a card never vanishes waiting for it.
    auto masked = std::make_shared<Texture>();
    masked->width() = masked->height() = 2048;
    masked->generateMipmaps = false;
    masked->repeat.set(8.0 / masked->width(), 8.0 / masked->height());
    masked->data().resize(size_t(masked->width()) * masked->height() * 4, 255);
    masked->needsUpdate();
    renderer.setPresentationRevealed(true);
    const auto maskedFirst = drawn(renderer, events, masked, 0.5f);
    CHECK(renderer.uploadQueueDepth() == 0);
    CHECK(maskedFirst.size() == fine.size() && maskedFirst[(4 * 8 + 4) * 4 + 1] > 230);

    // A first appearance with a padded row pitch, larger than one frame's budget, still lands whole in its first frame.
    auto padded = std::make_shared<Texture>();
    padded->width() = 2050;
    padded->height() = 1024;
    padded->generateMipmaps = false;
    padded->flipY = false;
    padded->data().resize(size_t(padded->width()) * padded->height() * 4, 255);
    for (size_t byte = 0; byte < padded->data().size(); byte += 4) {
        padded->data()[byte + 1] = 0;
        padded->data()[byte + 2] = 0;
    }
    padded->needsUpdate();
    renderer.setPresentationRevealed(true);
    const uint64_t beforePadded = renderer.textureUploadBytes();
    std::vector<uint8_t> paddedFrame;
    paddedFrame = drawn(renderer, events, padded);
    CHECK(renderer.uploadQueueDepth() == 0);
    CHECK(renderer.textureUploadBytes() - beforePadded == padded->data().size());
    CHECK(paddedFrame.size() == fine.size() && paddedFrame[(4 * 8 + 4) * 4] > 230 &&
          paddedFrame[(4 * 8 + 4) * 4 + 1] < 25);
    std::printf("TN_TEST_LATE_TEXTURE_UPLOAD {\"compressedFirstBytes\":%llu,\"rgbaFirstBytes\":%llu,"
                "\"rgbaTotalBytes\":%zu}\n",
                static_cast<unsigned long long>(first), static_cast<unsigned long long>(rgbaFirst), rgba->data().size());
}

// A device created without texture-compression-bc: the same BC7 texture is refused by name.
// A renderer no host announced a presentation to (a test, an offline capture) uploads a map whole on the frame that
// first draws it: the per-frame upload budget is the revealed game's, so its first frame never depends on CPU load.
void unannouncedRendererUploadsWhole() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (!rendersPixels(context)) {
        std::fprintf(stderr, "TN_BC7_REQUIRES_RENDERING_BACKEND\n");
        CHECK(false);
        return;
    }
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    auto map = std::make_shared<Texture>();
    map->width() = map->height() = 2048;  // 16 MiB: past the revealed game's 4 MiB a frame
    map->generateMipmaps = false;
    map->repeat.set(8.0 / map->width(), 8.0 / map->height());
    map->data().resize(size_t(map->width()) * map->height() * 4, 255);
    map->needsUpdate();
    const auto pixels = drawn(renderer, events, map);
    CHECK(renderer.uploadQueueDepth() == 0);
    CHECK(pixels.size() == 8 * 8 * 4 && pixels[(4 * 8 + 4) * 4 + 1] > 200);
}

void bc7RefusedWithoutFeature() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    // An adapter hands out one device, so the featureless device comes from a fresh adapter.
    WGPUAdapter adapter = nullptr;
    WGPURequestAdapterCallbackInfo adapterCallback{};
    adapterCallback.mode = WGPUCallbackMode_AllowProcessEvents;
    adapterCallback.userdata1 = &adapter;
    adapterCallback.callback = [](WGPURequestAdapterStatus, WGPUAdapter a, WGPUStringView, void* user, void*) {
        *static_cast<WGPUAdapter*>(user) = a;
    };
    wgpuInstanceRequestAdapter(context.getInstance(), nullptr, adapterCallback);
    wgpuInstanceProcessEvents(context.getInstance());
    CHECK(adapter != nullptr);
    if (!adapter) return;
    WGPUDevice device = nullptr;
    WGPURequestDeviceCallbackInfo callback{};
    callback.mode = WGPUCallbackMode_AllowProcessEvents;
    callback.userdata1 = &device;
    callback.callback = [](WGPURequestDeviceStatus, WGPUDevice d, WGPUStringView, void* user, void*) {
        *static_cast<WGPUDevice*>(user) = d;
    };
    wgpuAdapterRequestDevice(adapter, nullptr, callback);
    wgpuInstanceProcessEvents(context.getInstance());
    CHECK(device != nullptr);
    if (!device) return static_cast<void>(wgpuAdapterRelease(adapter));
    CHECK(!wgpuDeviceHasFeature(device, WGPUFeatureName_TextureCompressionBC));
    auto map = std::make_shared<Texture>();
    map->width() = map->height() = 8;
    map->mipmaps().push_back({std::vector<uint8_t>(2 * 2 * 16, 0), 8, 8});
    map->imageSource->mipmapFormat = kTextureBC7Format;
    map->needsUpdate();
    std::string error;
    {
        EventQueue events;
        WGPUQueue queue = wgpuDeviceGetQueue(device);
        Renderer renderer(context.getInstance(), device, queue, events);
        CHECK(compressedTextureTarget().load() != kTextureBC7Format);  // the loader keeps KTX2 off BC7 here
        try {
            drawn(renderer, events, map);
        } catch (const std::runtime_error& refused) {
            error = refused.what();
        }
        wgpuQueueRelease(queue);
    }
    wgpuDeviceRelease(device);
    wgpuAdapterRelease(adapter);
    std::printf("refused: %s\n", error.c_str());
    CHECK(error == "TN_NATIVE_TEXTURE_UNSUPPORTED: BC7 needs the device feature texture-compression-bc");
}

// A device whose only block format is ETC2, as an ARM GPU (a Chromebook): three's opaque RGB_ETC2 (8-byte
// blocks, what KTX2Loader picks for an opaque file there) uploads in its own format and draws. Each ETC2
// format takes only its own level size, so an ETC2 RGBA level cut to RGB size is refused, never reread.
void etc2RgbDrawsOnEtc2OnlyDevice() {
    for (const auto& [format, blockBytes] : {std::pair{kTextureETC2RGBFormat, 8u}, std::pair{kTextureETC2RGBAFormat, 16u}}) {
        Texture texture;
        texture.width() = texture.height() = 8;
        texture.allocateMipmaps(format, 1);
        const uint32_t other = blockBytes == 8 ? 16 : 8;
        std::string refused;
        try {
            texture.writeMipLevel(0, std::vector<uint8_t>(4 * other));
        } catch (const std::invalid_argument& error) {
            refused = error.what();
        }
        CHECK(refused == "TN_NATIVE_TEXTURE_INVALID: compressed level 0 (8x8) takes " + std::to_string(4 * blockBytes) +
                             " bytes, not " + std::to_string(4 * other));
        texture.writeMipLevel(0, std::vector<uint8_t>(4 * blockBytes));
        CHECK(texture.mipmaps()[0].data.size() == 4 * blockBytes);
    }
    // three's CompressedTexture through the ABI keeps the format it was built with.
    struct EmptyStore : tn::binding::Store {
        tn::binding::Object* find(const tn::binding::Value&) override { return nullptr; }
        tn::binding::Value adopt(std::string, std::shared_ptr<void>) override { return {}; }
        tn::binding::Value adoptAlias(std::string, void*, void*) override { return {}; }
        tn::binding::Value share(std::string, std::shared_ptr<void>) override { return {}; }
        std::vector<double> numbers(const tn::binding::Value&) override { return {}; }
    } store;
    tn::binding::Registry registry;
    tn::binding::registerTextureBindings(registry);
    const auto& binding = registry.at("CompressedTexture");
    const auto built = binding.ctor({tn::binding::Value::of(1.0), tn::binding::Value::of(8.0), tn::binding::Value::of(8.0),
                                     tn::binding::Value::of(37492.0)},
                                    store);
    CHECK(binding.getters.at("format")(built.get()).number == 37492);

    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (!rendersPixels(context)) {
        std::fprintf(stderr, "TN_ETC2_REQUIRES_RENDERING_BACKEND\n");
        CHECK(false);
        return;
    }
    WGPUAdapter adapter = nullptr;
    WGPURequestAdapterCallbackInfo adapterCallback{};
    adapterCallback.mode = WGPUCallbackMode_AllowProcessEvents;
    adapterCallback.userdata1 = &adapter;
    adapterCallback.callback = [](WGPURequestAdapterStatus, WGPUAdapter a, WGPUStringView, void* user, void*) {
        *static_cast<WGPUAdapter*>(user) = a;
    };
    wgpuInstanceRequestAdapter(context.getInstance(), nullptr, adapterCallback);
    wgpuInstanceProcessEvents(context.getInstance());
    CHECK(adapter != nullptr);
    if (!adapter) return;
    if (!wgpuAdapterHasFeature(adapter, WGPUFeatureName_TextureCompressionETC2)) {
        // NVIDIA and lavapipe (the CI runners) expose no ETC2: ctest reports the draw skipped, never passed,
        // and only when every check above held. An ETC2 adapter (Intel, ARM) runs the draw.
        if (tn_check_failures == 0) std::printf("TN_TEST_SKIPPED: this adapter has no texture-compression-etc2\n");
        return static_cast<void>(wgpuAdapterRelease(adapter));
    }
    const WGPUFeatureName etc2 = WGPUFeatureName_TextureCompressionETC2;
    WGPUDeviceDescriptor descriptor{};
    descriptor.requiredFeatureCount = 1;
    descriptor.requiredFeatures = &etc2;
    WGPUDevice device = nullptr;
    WGPURequestDeviceCallbackInfo callback{};
    callback.mode = WGPUCallbackMode_AllowProcessEvents;
    callback.userdata1 = &device;
    callback.callback = [](WGPURequestDeviceStatus, WGPUDevice d, WGPUStringView, void* user, void*) {
        *static_cast<WGPUDevice*>(user) = d;
    };
    wgpuAdapterRequestDevice(adapter, &descriptor, callback);
    wgpuInstanceProcessEvents(context.getInstance());
    CHECK(device != nullptr);
    if (!device) return static_cast<void>(wgpuAdapterRelease(adapter));
    CHECK(!wgpuDeviceHasFeature(device, WGPUFeatureName_TextureCompressionBC));
    // ETC1-compatible differential block: base red 31 (255), green and blue 0, table 0, every texel index 2
    // (modifier -2, so green and blue clamp to 0 and red reads 253).
    const uint8_t red[8] = {0xF8, 0x00, 0x00, 0x02, 0xFF, 0xFF, 0x00, 0x00};
    auto map = std::make_shared<Texture>();
    map->width() = map->height() = 8;
    map->allocateMipmaps(kTextureETC2RGBFormat, 1);
    std::vector<uint8_t> blocks;
    for (int block = 0; block < 4; ++block) blocks.insert(blocks.end(), red, red + 8);
    map->writeMipLevel(0, blocks);
    std::vector<uint8_t> pixels;
    {
        EventQueue events;
        WGPUQueue queue = wgpuDeviceGetQueue(device);
        Renderer renderer(context.getInstance(), device, queue, events);
        CHECK(compressedTextureTarget().load() == kTextureETC2RGBAFormat);
        const uint64_t before = renderer.textureUploadBytes();
        pixels = drawn(renderer, events, map);
        // The GPU holds the RGB blocks as they are: 8 bytes per 4x4 block, half of ETC2 RGBA.
        CHECK(renderer.textureUploadBytes() - before == 32);
        wgpuQueueRelease(queue);
    }
    wgpuDeviceRelease(device);
    wgpuAdapterRelease(adapter);
    const size_t at = (4 * 8 + 4) * 4;
    CHECK(pixels.size() == 8 * 8 * 4);
    if (pixels.size() == 8 * 8 * 4) {
        std::printf("TN_TEST_RED_ETC2_RGB %u,%u,%u,%u\n", pixels[at], pixels[at + 1], pixels[at + 2], pixels[at + 3]);
        CHECK(pixels[at] > 240 && pixels[at + 1] < 8 && pixels[at + 2] < 8);
    }
}

void streamedKtx2UsesResidentFormat() {
    std::ifstream in(TN_GLTF_KTX2_FIXTURE, std::ios::binary);
    const std::string glb((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    const std::string_view magic{"\xabKTX 20\xbb\r\n\x1a\n", 12};
    const size_t offset = glb.find(magic);
    const size_t end = glb.find(magic, offset + magic.size());
    CHECK(offset != std::string::npos && end != std::string::npos);
    if (offset == std::string::npos || end == std::string::npos) return;
    std::string packet(1, '\0');
    packet.append(glb, offset, end - offset);
    struct EmptyStore : tn::binding::Store {
        tn::binding::Object* find(const tn::binding::Value&) override { return nullptr; }
        tn::binding::Value adopt(std::string, std::shared_ptr<void>) override { return {}; }
        tn::binding::Value adoptAlias(std::string, void*, void*) override { return {}; }
        tn::binding::Value share(std::string, std::shared_ptr<void>) override { return {}; }
        std::vector<double> numbers(const tn::binding::Value&) override { return {}; }
    } store;
    tn::binding::Registry registry;
    tn::binding::registerTextureBindings(registry);
    const auto& commit = registry.at("Texture").setters.at("__tnStreamKtx2Mip");
    auto input = tn::binding::Value::list({});
    input.text = "Uint8Array";
    input.bytes = packet;
    for (const uint16_t format : {kTextureBC7Format, kTextureETC2RGBAFormat}) {
        Texture texture;
        texture.width() = texture.height() = 4;
        texture.allocateMipmaps(format, 1);
        texture.writeMipLevel(0, std::vector<uint8_t>(16));
        CHECK(texture.prepareStreamedMipLayout(8, 8, 2));
        commit(&texture, input, store);
        CHECK(texture.residentLevel() == 0);
        CHECK(texture.imageSource->mipmapFormat == format);
        CHECK(texture.mipmaps()[0].data.size() == 64);
        const auto version = texture.version();
        commit(&texture, input, store);  // a material alias may submit the same blocks
        CHECK(texture.version() == version);
    }
}

void invalidDescriptorsAreRefusedBeforeGpuUse() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    auto map = std::make_shared<Texture>();
    const auto refused = [&] {
        try {
            drawn(renderer, events, map);
            return false;
        } catch (const std::runtime_error& error) {
            return std::string(error.what()).find("TN_NATIVE_TEXTURE_INVALID:") == 0;
        }
    };

    map->width() = renderer.deviceLimits().maxTextureDimension2D + 1;
    map->height() = 1;
    map->dataReady() = false;
    CHECK(refused());

    map->width() = map->height() = 8;
    map->allocateMipmaps(kTextureBC7Format, 3);
    map->mipmaps()[0].data.resize(64);
    map->mipmaps()[2].data.resize(16);
    map->needsUpdate();
    CHECK(refused());
}

}  // namespace

TN_TEST_MAIN({"bc7_draws", bc7Draws}, {"bc7_refused_without_feature", bc7RefusedWithoutFeature},
             {"etc2_rgb_draws_on_etc2_only_device", etc2RgbDrawsOnEtc2OnlyDevice},
             {"finer_level_writes_in_place", finerLevelWritesInPlace},
             {"streamed_ktx2_uses_resident_format", streamedKtx2UsesResidentFormat},
             {"invalid_descriptors", invalidDescriptorsAreRefusedBeforeGpuUse},
             {"unannounced_renderer_uploads_whole", unannouncedRendererUploadsWhole})
