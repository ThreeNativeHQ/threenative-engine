#include "check.h"
#include "engine/renderer/shadows/virtual/atlas.h"
#include "engine/renderer/shadows/virtual/caster_plan.h"
#include "engine/shader/standard.h"
#include "engine/shader/package.h"
#include "engine/shader/wgsl.h"
#include "engine/abi/bindings.h"
#include "engine/foundation/waste_counters.h"
#include "engine/scene/geometry.h"
#include "engine/scene/lights.h"

#include <algorithm>
#include <bit>
#include <cmath>
#include <cstdint>
#include <limits>

#if defined(TN_NATIVE_ENGINE_GPU_PAGE_TEST)
#include "engine/renderer/gpu_resources.h"
#include "engine/renderer/shadows/virtual/gpu_pages.h"
#include "mystral/webgpu/context.h"

#include <chrono>
#include <cstring>
#include <thread>
#include <unordered_map>
#endif

using namespace tn::engine;
using namespace tn::engine::shadows;

namespace {
// One number per page table, so a run before a change and a run after it compare in one line (`FNV-1a`).
uint64_t tableDigest(const std::vector<float>& table) {
    uint64_t hash = 0xcbf29ce484222325ull;
    for (const float value : table) {
        const uint32_t bits = std::bit_cast<uint32_t>(value);
        for (int byte = 0; byte < 4; ++byte) { hash ^= (bits >> (8 * byte)) & 0xffu; hash *= 0x100000001b3ull; }
    }
    return hash;
}
} // namespace

// The same registry setter is reached by the Wasm ABI and desktop V8 adapter.
void binding() {
    using namespace tn::binding;
    struct EmptyStore : Store {
        Object* find(const Value&) override { return nullptr; }
        Value adopt(std::string, std::shared_ptr<void>) override { return {}; }
        Value adoptAlias(std::string, void*, void*) override { return {}; }
        Value share(std::string, std::shared_ptr<void>) override { return {}; }
        std::vector<double> numbers(const Value&) override { return {}; }
    } store;
    Registry registry;
    registerMaterialBindings(registry);
    const auto& setters = registry.at("DirectionalLightShadow").setters;
    CHECK(setters.count("shadowNode") == 1);
    if (!setters.count("shadowNode")) return;
    DirectionalLight light;
    light.shadow.bias = -0.002; light.shadow.normalBias = 0.03;
    light.shadow.intensity = 0.7; light.shadow.radius = 1.25;
    const Value options = Value::record({{"clipExtents", Value::list({8, 24})},
        {"mapSize", Value::of(256.0)}, {"lightDistance", Value::of(20.0)}, {"depthRange", Value::of(40.0)}});
    const auto& set = setters.at("shadowNode");
    set(&light.shadow, options, store);
    const auto installed = light.shadow.virtualShadow;
    CHECK(installed != nullptr);
    CHECK(light.shadow.bias == -0.002 && light.shadow.normalBias == 0.03);
    CHECK(light.shadow.intensity == 0.7 && light.shadow.radius == 1.25);
    std::string error;
    auto plan = PageAtlas::create(*installed, error);
    CHECK(plan.has_value());
    CHECK(!plan->update(Vector3(0, 0, 0), Vector3(0, 1, 1)).empty());
    CHECK(!plan->update(Vector3(0, 0, 0), Vector3(0, 1, 1)).empty());
    CHECK(plan->update(Vector3(0, 0, 0), Vector3(0, 1, 1)).empty());
    const auto held = plan->table();
    CHECK(!plan->update(Vector3(100, 0, 0), Vector3(0, 1, 1)).empty());
    CHECK(plan->table() != held);
    auto defaults = options;
    for (const char* key : {"adaptiveRefresh", "adaptiveCasterGate", "followViewFocus", "shadowLodBias"})
        defaults.fields.emplace_back(key, Value::of(true));
    defaults.fields.emplace_back("invalidationDelay", Value::list({0.25, 0.75}));
    defaults.fields.emplace_back("minCasterTexels", Value::of(1.5));
    bool accepted = true;
    try { set(&light.shadow, defaults, store); } catch (const Unsupported&) { accepted = false; }
    CHECK(accepted);
    // Core sends one size per level, and the texel rule's switch with its bias and page budget.
    const Value perLevel = Value::record({{"clipExtents", Value::list({8, 24})}, {"mapSize", Value::list({256, 512})},
        {"autoMapSize", Value::of(true)}, {"resolutionLodBiasDirectional", Value::of(-1.0)},
        {"maxPhysicalPages", Value::of(2048.0)}, {"lightDistance", Value::of(20.0)}, {"depthRange", Value::of(40.0)}});
    DirectionalLight sized;
    set(&sized.shadow, perLevel, store);
    const auto& rule = *sized.shadow.virtualShadow;
    CHECK((rule.levelMapSizes == std::vector<int>{256, 512}) && rule.pageTexels == 128);
    CHECK(rule.autoMapSize && rule.resolutionLodBias == -1 && rule.maxPhysicalPages == 2048);
    bool refusedPages = false;
    try { set(&sized.shadow, Value::record({{"maxPhysicalPages", Value::of(0.0)}}), store); } catch (const Unsupported&) { refusedPages = true; }
    CHECK(refusedPages);
    auto bad = options;
    bad.fields.emplace_back("autoDepth", Value::of(true));
    set(&light.shadow, bad, store);
    CHECK(light.shadow.virtualShadow != installed);
    auto automatic = PageAtlas::create(*light.shadow.virtualShadow, error);
    CHECK(automatic.has_value());
    CHECK(!automatic->update(Vector3(0, 0, 0), Vector3(0, 1, 0)).empty());
    const Value filter = Value::record({{"sourceAngleRad", Value::of(0.01)},
        {"blockerSamples", Value::of(8.0)}, {"filterSamples", Value::of(12.0)}});
    setters.at("filterNode")(&light.shadow, filter, store);
    CHECK(light.shadow.sourceAngleFilter && (*light.shadow.sourceAngleFilter)[0] == 0.01);
    CHECK((*light.shadow.sourceAngleFilter)[1] == 8 && (*light.shadow.sourceAngleFilter)[2] == 12);
    CHECK((*light.shadow.sourceAngleFilter)[3] == 0);  // no floor unless the record names one
    // Unreal's shadow-ray test unless the record turns it off (core's defaults: 4 samples, 1.5 view distances).
    CHECK((*light.shadow.sourceAngleFilter)[4] == 4 && (*light.shadow.sourceAngleFilter)[5] == 1.5);
    auto rayOff = filter; rayOff.fields.emplace_back("samplesPerRay", Value::of(0.0));
    rayOff.fields.emplace_back("rayLengthScale", Value::of(2.0));
    setters.at("filterNode")(&light.shadow, rayOff, store);
    CHECK((*light.shadow.sourceAngleFilter)[4] == 0 && (*light.shadow.sourceAngleFilter)[5] == 2);
    for (const auto& [key, bad] : std::initializer_list<std::pair<const char*, double>>{
             {"samplesPerRay", 1.5}, {"samplesPerRay", -1}, {"samplesPerRay", 65}, {"rayLengthScale", 0}}) {
        auto wrong = filter; wrong.fields.emplace_back(key, Value::of(bad));
        bool refused = false;
        try { setters.at("filterNode")(&light.shadow, wrong, store); } catch (const Unsupported&) { refused = true; }
        CHECK(refused);
    }
    auto floored = filter; floored.fields.emplace_back("minPenumbraPixels", Value::of(1.5));
    setters.at("filterNode")(&light.shadow, floored, store);
    CHECK((*light.shadow.sourceAngleFilter)[3] == 1.5);
    auto stray = filter; stray.fields.emplace_back("minPenumbraPixel", Value::of(1.5));
    bool refusedStray = false;
    try { setters.at("filterNode")(&light.shadow, stray, store); }
    catch (const Unsupported& e) { refusedStray = e.reason == "TN_VIRTUAL_SHADOW_INVALID: source-angle filter"; }
    CHECK(refusedStray && (*light.shadow.sourceAngleFilter)[3] == 1.5);  // an unknown key never passes quietly
    auto negative = filter; negative.fields.emplace_back("minPenumbraPixels", Value::of(-1.0));
    bool refusedNegative = false;
    try { setters.at("filterNode")(&light.shadow, negative, store); }
    catch (const Unsupported&) { refusedNegative = true; }
    CHECK(refusedNegative);
    setters.at("filterNode")(&light.shadow, filter, store);
    CHECK((*light.shadow.sourceAngleFilter)[3] == 0);
    auto invalidFilter = filter; invalidFilter.fields[0].second = Value::of(-0.1);
    bool invalid = false;
    try { setters.at("filterNode")(&light.shadow, invalidFilter, store); }
    catch (const Unsupported& e) { invalid = e.reason == "TN_VIRTUAL_SHADOW_INVALID: source-angle filter"; }
    CHECK(invalid && (*light.shadow.sourceAngleFilter)[0] == 0.01);
    setters.at("filterNode")(&light.shadow, Value{}, store);
    CHECK(!light.shadow.sourceAngleFilter);
    bool refused = false;
    try { setters.at("filterNode")(&light.shadow, Value::of(1.0), store); }
    catch (const Unsupported& e) { refused = e.reason.find("TN_VIRTUAL_SHADOW_UNSUPPORTED: filterNode") == 0; }
    CHECK(refused);
    // The starter's PCF radius (2 texels) is wider than a page border; the source-angle filter
    // replaces that footprint, so installing the node before or after the filter must not refuse.
    light.shadow.radius = 2;
    bool wide = true;
    try { set(&light.shadow, options, store); } catch (const Unsupported&) { wide = false; }
    CHECK(wide);
    // The ground-fitted window ratio crosses the facade; a ratio outside (0, 1] is refused.
    auto fitted = options;
    fitted.fields.emplace_back("minWindowAspect", Value::of(0.2));
    set(&light.shadow, fitted, store);
    CHECK(light.shadow.virtualShadow && light.shadow.virtualShadow->minWindowAspect == 0.2);
    fitted.fields.back().second = Value::of(0.0);
    bool flat = false;
    try { set(&light.shadow, fitted, store); } catch (const Unsupported&) { flat = true; }
    CHECK(flat);
    set(&light.shadow, Value{}, store);
    CHECK(!light.shadow.virtualShadow);
    // The filter without the node is refused whichever was set first, and says the fix.
    DirectionalLight order;
    setters.at("filterNode")(&order.shadow, filter, store);
    const char* refusal = sourceAngleFilterRefusal(order.shadow);
    CHECK(refusal && std::string(refusal).find("TN_VIRTUAL_SHADOW_UNSUPPORTED: sourceAngleShadowFilter requires VirtualShadowNode") == 0);
    CHECK(refusal && std::string(refusal).find("set light.shadow.shadowNode = new VirtualShadowNode(light)") != std::string::npos);
    set(&order.shadow, options, store);
    CHECK(!sourceAngleFilterRefusal(order.shadow));
    DirectionalLight reverse;
    set(&reverse.shadow, options, store);
    setters.at("filterNode")(&reverse.shadow, filter, store);
    CHECK(!sourceAngleFilterRefusal(reverse.shadow));
    set(&reverse.shadow, Value{}, store);
    CHECK(sourceAngleFilterRefusal(reverse.shadow));
    setters.at("filterNode")(&reverse.shadow, Value{}, store);
    CHECK(!sourceAngleFilterRefusal(reverse.shadow));
    // A lamp's filter names the share of the geometric penumbra it keeps; a sun's record never carries one.
    SpotLight lamp;
    const auto& lampSet = registry.at("SpotLightShadow").setters.at("filterNode");
    const Value soft = Value::record({{"sourceRadius", Value::of(0.05)}, {"blockerSamples", Value::of(16.0)},
        {"filterSamples", Value::of(8.0)}, {"penumbraScale", Value::of(0.6)}});
    lampSet(lamp.shadow.get(), soft, store);
    CHECK(lamp.shadow->sourceRadiusFilter && *lamp.shadow->sourceRadiusFilter == (std::array<double, 4>{0.05, 16, 8, 0.6}));
    for (const double scale : {0.0, -1.0, 4.5, std::nan("")}) {
        auto bad = soft; bad.fields[3].second = Value::of(scale);
        bool refusedScale = false;
        try { lampSet(lamp.shadow.get(), bad, store); }
        catch (const Unsupported& e) { refusedScale = e.reason == "TN_VIRTUAL_SHADOW_INVALID: source-radius filter"; }
        CHECK(refusedScale && (*lamp.shadow->sourceRadiusFilter)[3] == 0.6);
    }
    auto named = soft; named.fields[3].first = "gain";  // four fields, none of them penumbraScale
    bool unnamed = false;
    try { lampSet(lamp.shadow.get(), named, store); }
    catch (const Unsupported& e) { unnamed = e.reason == "TN_VIRTUAL_SHADOW_INVALID: source-radius filter"; }
    CHECK(unnamed);
    auto old = Value::record({{"sourceRadius", Value::of(0.05)}, {"blockerSamples", Value::of(16.0)}, {"filterSamples", Value::of(8.0)}});
    bool threeFields = false;
    try { lampSet(lamp.shadow.get(), old, store); }
    catch (const Unsupported& e) { threeFields = e.reason.find("TN_VIRTUAL_SHADOW_UNSUPPORTED: filterNode") == 0; }
    CHECK(threeFields);
    lampSet(lamp.shadow.get(), Value{}, store);
    CHECK(!lamp.shadow->sourceRadiusFilter);
    // A caster's chain crosses as its derived geometries and their errors, and reaches the atlas control.
    struct GeometryStore : Store {
        Object object{"BufferGeometry", std::make_shared<BufferGeometry>()};
        bool known = true;
        Object* find(const Value&) override { return known ? &object : nullptr; }
        Value adopt(std::string, std::shared_ptr<void>) override { return {}; }
        Value adoptAlias(std::string, void*, void*) override { return {}; }
        Value share(std::string, std::shared_ptr<void>) override { return {}; }
        std::vector<double> numbers(const Value&) override { return {}; }
    } geometries;
    DirectionalLight chained;
    set(&chained.shadow, options, store);
    const auto lodCommand = [&](std::vector<Value> rungs, std::vector<double> errors) {
        return Value::record({{"command", Value{Value::Kind::String, 0, "lod"}}, {"id", Value::of(7.0)},
            {"geometries", Value::array(std::move(rungs))}, {"errors", Value::list(std::move(errors))}});
    };
    const Value rung{Value::Kind::Ref, 0, "g"};
    set(&chained.shadow, lodCommand({rung, rung}, {0.25, 1.0}), geometries);
    const auto& chains = chained.shadow.virtualShadow->control->lods;
    CHECK(chains.count(7) == 1 && chains.at(7).rungs.size() == 2 && chains.at(7).errors == std::vector<double>({0.25, 1.0}));
    // A chain redraws only its own caster's pages: a streamed forest registers one per arriving batch, and a blanket
    // invalidation per chain redrew every level each time the player walked into a new cell.
    auto& chainControl = *chained.shadow.virtualShadow->control;
    CHECK(!chainControl.invalidateAll && chainControl.lodChanged.count(7) == 1);
    chainControl.lodChanged.clear();
    set(&chained.shadow, Value::record({{"command", Value{Value::Kind::String, 0, "unlod"}}, {"id", Value::of(7.0)}}), geometries);
    CHECK(chains.count(7) == 0 && !chainControl.invalidateAll && chainControl.lodChanged.count(7) == 1);
    set(&chained.shadow, lodCommand({rung, rung}, {0.25, 1.0}), geometries);
    const auto refusesLod = [&](Value command, bool known = true) {
        geometries.known = known;
        bool refused = false;
        try { set(&chained.shadow, command, geometries); }
        catch (const Unsupported& e) { refused = e.reason.find("TN_VIRTUAL_SHADOW_INVALID: lod") == 0; }
        geometries.known = true;
        return refused;
    };
    CHECK(refusesLod(lodCommand({rung, rung}, {0.25})));      // an error for every rung
    CHECK(refusesLod(lodCommand({rung}, {-0.25})));           // and none negative
    CHECK(refusesLod(lodCommand({rung}, {std::nan("")})));    // or unmeasured
    CHECK(refusesLod(lodCommand({}, {})));                    // a chain has a rung
    CHECK(refusesLod(lodCommand({rung}, {0.25}), false));     // that the engine holds
    CHECK(chains.at(7).rungs.size() == 2);                    // a refused chain leaves the held one alone
    // The texel budget of a coarser rung is one unless the node names it, and a positive number (infinity too).
    DirectionalLight budgeted;
    set(&budgeted.shadow, options, store);
    CHECK(budgeted.shadow.virtualShadow->shadowLodTexels == 1);
    auto unbounded = options;
    unbounded.fields.emplace_back("shadowLodTexels", Value::of(std::numeric_limits<double>::infinity()));
    set(&budgeted.shadow, unbounded, store);
    CHECK(std::isinf(budgeted.shadow.virtualShadow->shadowLodTexels));
    for (const double bad : {0.0, -1.0, std::nan("")}) {
        auto refusedBudget = options;
        refusedBudget.fields.emplace_back("shadowLodTexels", Value::of(bad));
        bool refusedBad = false;
        try { set(&budgeted.shadow, refusedBudget, store); }
        catch (const Unsupported& e) { refusedBad = e.reason == "TN_VIRTUAL_SHADOW_INVALID: shadowLodTexels"; }
        CHECK(refusedBad);
    }
    CHECK(std::isinf(budgeted.shadow.virtualShadow->shadowLodTexels));  // a refused budget leaves the node alone
}

// A level draws the coarsest rung one of its texels cannot tell from the full mesh, never one finer than
// the main pass shows, and the mesh's own geometry (rung 0) where no rung is that accurate.
void lodRung() {
    const std::vector<double> errors{0.02, 0.1, 0.5};  // rungs 1 to 3
    CHECK(shadowLodRung(errors, 0, 0.1, 1) == 2);      // 0.1 fits a texel of 0.1, 0.5 does not
    CHECK(shadowLodRung(errors, 0, 0.6, 1) == 3);
    CHECK(shadowLodRung(errors, 0, 0.01, 1) == 0);     // finer than the first rung: the mesh's own
    CHECK(shadowLodRung(errors, 0, 0.1, 2) == 1);      // twice the size, twice the error: 0.2 and 0.04
    CHECK(shadowLodRung(errors, 3, 0.6, 1) == 0);      // the main pass already shows the coarsest
    CHECK(shadowLodRung(errors, 2, 0.1, 1) == 0);      // and a rung that is not coarser than what it shows is no change
    CHECK(shadowLodRung({}, 0, 1, 1) == 0);
}

void policies() {
    std::string error;
    AtlasOptions options;
    options.clipExtents = {8, 24}; options.mapSize = 256; options.pageTexels = 64;
    options.staticAfterFrames = 2;
    options.adaptiveRefresh = true; options.adaptiveCasterGate = true;
    options.minCasterTexels = 1.5;
    auto atlas = PageAtlas::create(options, error);
    CHECK(atlas.has_value()); if (!atlas) return;
    const Vector3 eye(0, 0, 0), sun(0, 1, 0);
    CasterState caster; caster.key = 1;
    caster.bounds.set(Vector3(-1, 0, -1), Vector3(1, 2, 1));
    atlas->updateCasters({caster});
    atlas->update(eye, sun); atlas->update(eye, sun);
    CHECK(atlas->update(eye, sun).empty());
    const double base = atlas->refreshStep(0), gate = atlas->casterGate(0);
    atlas->recordCost(0, 100, 1.0 / 120); atlas->recordCost(0, 100, 1.0 / 120);
    CHECK(atlas->refreshStep(0) == base); // warm-up readings ignored
    atlas->recordCost(0, 100, 1.0 / 120);
    CHECK(atlas->refreshStep(0) > base);
    CHECK(atlas->refreshStep(0) <= 1 - (0.9 - base));
    CHECK(atlas->casterGate(0) > gate);
    CHECK(atlas->casterGate(1) == 1.5 * 48 / 256);
    // Rotation can change a caster while leaving its AABB exactly unchanged.
    caster.world.makeRotationY(0.5);
    atlas->updateCasters({caster});
    CHECK(atlas->isMover(1) && !atlas->drawsStatic(1));
    auto pages = atlas->update(eye, sun);
    CHECK(!pages.empty() && pages.size() < 32); // urgent regional eviction on both levels
    CHECK(std::any_of(pages.begin(), pages.end(), [](const auto& p) { return p.level == 0; }));
    CHECK(std::any_of(pages.begin(), pages.end(), [](const auto& p) { return p.level == 1; }));
    CHECK(atlas->table()[35] > 0 && atlas->table()[71] > 0);
    atlas->appendMoverPages(pages);
    CHECK(std::count_if(pages.begin(), pages.end(), [](const auto& p) { return p.mover; }) == 2);
    CHECK(atlas->table().back() == 1);
    // Deformation renders movers every frame without a new static invalidation.
    caster.deforming = true;
    for (int frame = 0; frame < 4; ++frame) {
        atlas->updateCasters({caster});
        pages = atlas->update(eye, sun);
        CHECK(pages.empty());
        atlas->appendMoverPages(pages);
        CHECK(pages.size() == 2 && pages.front().mover);
    }
    // Settling outside the fine window must wait only for the coarse level which covers it.
    caster.bounds.set(Vector3(18, 0, -1), Vector3(20, 2, 1));
    caster.world.makeTranslation(19, 0, 0);
    atlas->updateCasters({caster});
    atlas->update(eye, sun);
    caster.deforming = false;
    // Unreal's rule: static only after MORE than staticAfterFrames quiet frames (here 2).
    atlas->updateCasters({caster});
    CHECK(!atlas->drawsStatic(1));
    atlas->updateCasters({caster});
    CHECK(!atlas->drawsStatic(1));
    atlas->updateCasters({caster});
    CHECK(atlas->drawsStatic(1) && atlas->isMover(1));
    for (int frame = 0; frame < 120; ++frame) atlas->update(eye, sun);
    CHECK(!atlas->isMover(1));
    // Explicit tracking survives stillness; pinStatic opts out of transform detection.
    caster.tracked = true; atlas->updateCasters({caster});
    CHECK(atlas->isMover(1));
    caster.tracked = false; caster.pinned = true; atlas->updateCasters({caster});
    for (int frame = 0; frame < 120; ++frame) atlas->update(eye, sun);
    caster.world.makeRotationY(1); atlas->updateCasters({caster});
    CHECK(!atlas->isMover(1));
    atlas->updateCasters({});
    CHECK(!atlas->isMover(1));

    // An owner-told caster (off layer 0) whose instance count falls to zero and comes back is the same
    // content change as any other count change: its owner names the region, the atlas redraws nothing.
    {
        auto told = PageAtlas::create(options, error);
        CasterState batch; batch.key = 9; batch.automatic = false; batch.signature = {1, 1, 40};
        batch.bounds.set(Vector3(-20, 0, -20), Vector3(20, 4, 20));
        told->updateCasters({batch});
        for (int frame = 0; frame < 8; ++frame) told->update(eye, sun);
        CHECK(told->update(eye, sun).empty());
        told->updateCasters({}, {9});
        CHECK(told->update(eye, sun).empty());
        batch.signature = {1, 2, 12};
        told->updateCasters({batch});
        CHECK(told->update(eye, sun).empty() && told->update(eye, sun).empty());
        // A caster that really leaves (not reported empty) still clears its pages.
        told->updateCasters({});
        CHECK(!told->update(eye, sun).empty());
    }

    options.adaptiveRefresh = false; options.adaptiveCasterGate = false;
    options.invalidationDelay = {0.25, 0.75};
    auto delayed = PageAtlas::create(options, error);
    delayed->update(eye, sun); delayed->update(eye, sun);
    Box3 region; region.set(Vector3(-1, 0, -1), Vector3(1, 2, 1));
    delayed->invalidate(region);
    CHECK(delayed->update(eye, sun).empty());
    std::set<int> redrawn;
    for (int frame = 0; frame < 60; ++frame) {
        pages = delayed->update(eye, sun);
        if (!pages.empty()) redrawn.insert(pages.front().level);
    }
    CHECK(redrawn == std::set<int>({0, 1}));
    CHECK(delayed->update(eye, sun).empty());
    Box3 floor; floor.set(Vector3(-100, -1, -100), Vector3(100, 0, 100));
    const auto focused = PageAtlas::viewFocus(Vector3(0, 30, 0), Vector3(0, -0.6, -0.8), 100, 8, {floor});
    CHECK(focused.distanceTo(Vector3(0, 0, -40)) < 1e-10);
    CHECK(PageAtlas::viewFocus(Vector3(0, 3, 0), Vector3(0, -1, 0), 100, 8, {floor}).y == 3);
    CHECK(PageAtlas::viewFocus(Vector3(0, 30, 0), Vector3(0, 1, 0), 100, 8, {floor}).y == 30);
    options.invalidationDelay = {-1}; CHECK(!PageAtlas::create(options, error));
    options.invalidationDelay = {0}; options.expensiveRefreshShare = 0; CHECK(!PageAtlas::create(options, error));
}

void atlas() {
    binding();
    policies();
    std::string error;
    AtlasOptions options;
    options.clipExtents = {8, 24}; options.mapSize = 256; options.pageTexels = 64;
    options.refreshStep = {0}; options.lightDistance = 20; options.depthRange = 40;
    auto atlas = PageAtlas::create(options, error);
    CHECK(atlas.has_value());
    if (!atlas) return;
    const Vector3 eye(0, 0, 0), sun(0, 1, 1);
    auto pages = atlas->update(eye, sun);
    CHECK(pages.size() == 16);
    CHECK(atlas->table().size() == (18 + 32 + 2) * 4);
    CHECK(atlas->table()[35] > 0 && atlas->table()[71] == 0);
    for (const auto& page : pages) {
        const auto [px, py] = atlas->origin(page.slot);
        CHECK(px + atlas->stride() <= atlas->edge() && py + atlas->stride() <= atlas->edge());
        // Page projection into the padded tile and page-table translation agree at the centre.
        Vector3 center = page.axisU;
        center.multiplyScalar((page.lowU + page.highU) / 2).addScaledVector(page.axisV, (page.lowV + page.highV) / 2);
        center.applyMatrix4(page.view).applyMatrix4(page.projection);
        CHECK(std::abs(center.x) < 1e-12 && std::abs(center.y) < 1e-12);
        const int tableRow = 18 + (3 - page.y) * 4 + page.x;
        CHECK(atlas->table()[tableRow * 4] == px && atlas->table()[tableRow * 4 + 1] == py);
    }
    CHECK(atlas->update(eye, sun).size() == 16); // coarsest warm-up
    CHECK(atlas->update(eye, sun).empty()); // cached
    Box3 changed; changed.set(Vector3(-1, 0, -1), Vector3(1, 2, 1));
    atlas->invalidate(changed);
    CHECK(atlas->update(eye, sun).size() == 4);
    const auto held = atlas->table();
    pages = atlas->update(Vector3(100, 0, 0), sun);
    CHECK(pages.size() == 16 && pages.front().level == 0);
    CHECK(atlas->table()[35] > 0 && atlas->table()[71] > 0);
    // The deferred coarse map keeps its own matrix/window and protected physical pages.
    CHECK(std::equal(held.begin() + 36, held.begin() + 72, atlas->table().begin() + 36));
    CHECK(std::equal(held.begin() + 136, held.begin() + 200, atlas->table().begin() + 136));
    for (const auto& page : pages) {
        const auto [px, py] = atlas->origin(page.slot);
        for (int i = 136; i < 200; i += 4)
            CHECK(atlas->table()[i] != px || atlas->table()[i + 1] != py);
    }
    CHECK(atlas->table()[16] == -100);
    CHECK(atlas->update(Vector3(100, 0, 0), sun).size() == 16);
    CHECK(atlas->update(Vector3(100, 0, 0), sun, true).size() == 16); // explicit rotation cut
    CHECK(atlas->table()[71] > 0);
    CHECK(atlas->update(Vector3(100, 0, 0), sun).size() == 16);
    CHECK(atlas->update(Vector3(100, 0, 0), sun).empty());

    // vsm-cut: two pre-cut renders, then inspect the first post-cut plan without warming it.
    auto cut = PageAtlas::create(options, error), fresh = PageAtlas::create(options, error);
    const Vector3 after(0.5, 5.5, 6.5), before(100.5, 5.5, 6.5), light(-2, 6, 1);
    CHECK(cut->update(before, light).size() == 16);
    CHECK(cut->update(before, light).size() == 16);
    const auto beforeTable = cut->table();
    pages = cut->update(after, light, true);
    const auto first = fresh->update(after, light);
    CHECK(pages.size() == first.size() && pages.front().level == 0);
    CHECK(std::equal(cut->table().begin(), cut->table().begin() + 36, fresh->table().begin()));
    CHECK(std::equal(beforeTable.begin() + 36, beforeTable.begin() + 72, cut->table().begin() + 36));
    for (int i = 0; i < int(pages.size()); ++i) {
        CHECK(pages[i].view.elements == first[i].view.elements);
        CHECK(pages[i].projection.elements == first[i].projection.elements);
    }
    CHECK(cut->update(after, light).size() == 16);
    CHECK(fresh->update(after, light).size() == 16);
    CHECK(std::equal(cut->table().begin(), cut->table().begin() + 72, fresh->table().begin()));
    CHECK(cut->update(after, light).empty());
    // Automatic depth uses only overlapping casters, holds cached/deferred cameras, and refits
    // a changed caster. A wide ground mass contributes its height, not its world diagonal.
    options.autoDepth = true;
    auto fitted = PageAtlas::create(options, error);
    Box3 prop; prop.set(Vector3(-1, 2, -1), Vector3(1, 4, 1));
    Box3 remote; remote.set(Vector3(100, 1000, 100), Vector3(101, 1001, 101));
    const std::vector<Box3> casters{prop, remote};
    auto fitPages = fitted->update(eye, Vector3(0, 1, 0), false, casters);
    CHECK(!fitPages.empty());
    // FG3: a re-fit pads the fitted span by the level's extent on each side, so a pan keeps the mapping.
    CHECK(std::abs(fitted->table()[31] - (std::sqrt(12.0) + 2 * options.clipExtents[0])) < 1e-5);
    for (const auto& point : {prop.min, prop.max}) {
        Vector3 projected = point;
        projected.applyMatrix4(fitPages[0].view).applyMatrix4(fitPages[0].projection);
        CHECK(projected.z >= 0 && projected.z <= 1);
    }
    fitted->update(eye, Vector3(0, 1, 0), false, casters);
    const auto fittedTable = fitted->table();
    CHECK(fitted->update(Vector3(0, 5, 0), Vector3(0, 1, 0), false, casters).empty());
    CHECK(fitted->table() == fittedTable);
    prop.max.y = 14;
    fitted->invalidate(prop);
    CHECK(!fitted->update(eye, Vector3(0, 1, 0), false, {prop}).empty());
    CHECK(fitted->table()[31] > fittedTable[31]);
    Box3 mass; mass.set(Vector3(-1000, -2, -1000), Vector3(1000, 0, 1000));
    auto massFit = PageAtlas::create(options, error);  // FG3: a mapped level holds a range that still fits, so a first fit
    fitPages = massFit->update(eye, Vector3(0, 1, 0), false, {mass});
    CHECK(massFit->table()[fitPages.front().level * 36 + 31] == float(2 + 2 * options.clipExtents[std::size_t(fitPages.front().level)]));
    // A sun below the derivation threshold keeps the configured fallback, as the JS node does.
    auto horizon = PageAtlas::create(options, error);
    horizon->update(eye, Vector3(1, 0, 0), false, casters);
    CHECK(horizon->table()[31] == 59);
    options.autoDepth = false;
    options.adaptiveRefresh = true;
    CHECK(PageAtlas::create(options, error).has_value());
    options.adaptiveRefresh = false;
    options.mapSize = 255;
    CHECK(!PageAtlas::create(options, error));
    options.mapSize = 256; options.selectionGuard = {0.1}; options.refreshStep = {0.2};
    CHECK(!PageAtlas::create(options, error));
}

void continuousInvalidation() {
    std::string error;
    AtlasOptions options;
    options.clipExtents = {8, 24, 72}; options.mapSize = 256; options.pageTexels = 64;
    options.refreshStep = {0}; options.lightDistance = 20; options.depthRange = 40;
    auto atlas = PageAtlas::create(options, error);
    CHECK(atlas.has_value());
    if (!atlas) return;
    const int count = int(options.clipExtents.size());
    for (int frame = 0; frame < 2 * count; ++frame) {
        const auto held = atlas->table();
        atlas->invalidateAll();
        const auto pages = atlas->update(Vector3(0, 0, 0), Vector3(0, 1, 1));
        CHECK(pages.size() == 16);
        if (pages.empty()) return;
        CHECK(pages.front().level == frame % count);
        for (const auto& page : pages) CHECK(page.level == pages.front().level);
        // One level per frame, as in the browser: all levels must be resident after count frames.
        for (int level = 0; level < count; ++level) {
            CHECK((atlas->table()[level * 36 + 35] > 0) == (frame >= level));
            if (!held.empty() && level != pages.front().level)
                CHECK(std::equal(held.begin() + level * 36, held.begin() + (level + 1) * 36,
                                 atlas->table().begin() + level * 36));
        }
    }
}

void sampling() {
    using namespace shader;
    // "2": two levels of PCF. ":" ('8' + 2): the same with the source-angle filter, whose blocker search
    // and filter taps are the only integer loads of the atlas. A light without the filter must not
    // compile them: the dead branch cost the forest about 12% of its GPU frame in registers.
    for (const char* kinds : {"2", ":"}) {
        const bool sourceAngle = kinds[0] == ':';
        const auto standard = buildStandard({}, {}, {kinds});
        const auto lambert = buildLambert({}, {kinds});
        const auto phong = buildPhong({}, {kinds});
        for (const auto* p : {&standard, &lambert, &phong}) {
            const auto vertex = buildStage(p->vertex, 0), fragment = buildStage(p->fragment, 1);
            CHECK(vertex.wgsl.ok() && fragment.wgsl.ok());
            CHECK(fragment.wgsl.code.find("vsmTable0") != std::string::npos);
            CHECK(fragment.wgsl.code.find("textureSampleCompare") != std::string::npos);
            CHECK((fragment.wgsl.code.find("textureLoad(t_vsm0") != std::string::npos) == sourceAngle);
            CHECK(vertex.wgsl.code.find("positionWorld") != std::string::npos);
        }
    }
}

// A low sun stretches a texel along the light's V axis over 1 / sin(elevation) of floor, so a window
// as high as it is wide would blur every floor shadow edge that many times more than a high sun does.
// With `minWindowAspect` the window's light-space height is sin(elevation) of its width, never less.
void groundWindow() {
    constexpr double kPi = 3.14159265358979323846;
    std::string error;
    AtlasOptions options;
    options.clipExtents = {8, 24}; options.mapSize = 256; options.pageTexels = 64;
    options.refreshStep = {0}; options.lightDistance = 20; options.depthRange = 40;
    options.minWindowAspect = 0.1;
    const double elevation = 15 * kPi / 180, sinEl = std::sin(elevation);
    const Vector3 eye(0, 0, 0), sun(std::cos(elevation), sinEl, 0);
    auto atlas = PageAtlas::create(options, error);
    CHECK(atlas.has_value());
    if (!atlas) return;
    const auto pages = atlas->update(eye, sun);
    CHECK(pages.size() == 16);
    for (const auto& page : pages) {
        // The page camera is `vScale` as high as it is wide: elements 0 and 5 are 2 / width and 2 / height.
        CHECK(std::abs(page.projection.elements[0] / page.projection.elements[5] - sinEl) < 1e-9);
        // It still lands on its own tile: the page centre projects to the middle of its padded viewport.
        Vector3 center = page.axisU;
        center.multiplyScalar((page.lowU + page.highU) / 2).addScaledVector(page.axisV, (page.lowV + page.highV) / 2);
        center.applyMatrix4(page.view).applyMatrix4(page.projection);
        CHECK(std::abs(center.x) < 1e-9 && std::abs(center.y) < 1e-9);
    }
    // The shader's V row is the unit V over the ratio, so its dot product counts pages along the height.
    const auto& table = atlas->table();
    for (int level = 0; level < 2; ++level) {
        const float* row = table.data() + level * 36 + 24;
        CHECK(std::abs(std::sqrt(row[0] * row[0] + row[1] * row[1] + row[2] * row[2]) - 1 / sinEl) < 1e-4);
    }
    // One metre of floor along the sun's azimuth is one page-grid unit, as one metre across it is.
    const auto along = atlas->clipmap().project(Vector3(1, 0, 0)), across = atlas->clipmap().project(Vector3(0, 0, 1));
    CHECK(std::abs(std::abs(along.v) - 1) < 1e-9 && std::abs(std::abs(across.u) - 1) < 1e-9);
    // Under minWindowAspect the height stops shrinking, an overhead sun stays square, and 1 keeps every sun square.
    auto aspectOf = [&](const Vector3& towards, double minimum) {
        auto o = options; o.minWindowAspect = minimum;
        auto a = PageAtlas::create(o, error);
        const auto p = a->update(eye, towards);
        return p.front().projection.elements[0] / p.front().projection.elements[5];
    };
    const double low = 4 * kPi / 180;
    CHECK(std::abs(aspectOf(Vector3(std::cos(low), std::sin(low), 0), 0.25) - 0.25) < 1e-9);
    CHECK(std::abs(aspectOf(Vector3(std::cos(low), std::sin(low), 0), 1) - 1) < 1e-9);
    CHECK(std::abs(aspectOf(Vector3(0.1, 1, 0), 0.25) - 1) < 1e-9);
    options.minWindowAspect = 0;
    CHECK(!PageAtlas::create(options, error));
}

// The mover maps share the square with the static pages: six 3072-texel levels and their 512 mover maps
// fit WebGPU's 8192 texture edge, which a mover column beside the pages (10884 texels) did not.
void packing() {
    std::string error;
    AtlasOptions options;
    options.clipExtents = {1, 2, 4, 8, 16, 32}; options.mapSize = 3072; options.pageTexels = 128;
    options.moverMapSize = 512;
    auto atlas = PageAtlas::create(options, error);
    CHECK(atlas.has_value());
    if (!atlas) return;
    std::printf("packing: atlas edge %d\n", atlas->edge());
    CHECK(atlas->edge() <= 8192);
    const int slots = atlas->pageCount(), mover = options.moverMapSize + 2 * options.border;
    int lastStatic = 0;
    for (int slot = 0; slot < slots; ++slot) lastStatic = std::max(lastStatic, atlas->origin(slot).second + atlas->stride());
    for (int l = 0; l < 6; ++l) {
        const auto [x, y] = atlas->moverOrigin(l);
        CHECK(x + mover <= atlas->edge() && y + mover <= atlas->edge());
        CHECK(y >= lastStatic);  // below every static page
        for (int k = 0; k < l; ++k) {
            const auto [ox, oy] = atlas->moverOrigin(k);
            CHECK(x >= ox + mover || ox >= x + mover || y >= oy + mover || oy >= y + mover);
        }
    }
}

// Unreal's texel rule sizes each level, and a level's page table starts where the last one's ends. The
// numbers are core's `clipmapMapSizes` spec: hfov 60 at 1280 px, guards 0.9 - 0.125.
void mapSizes() {
    AtlasOptions options;
    options.clipExtents = {7, 14, 28, 56}; options.moverMapSize = 512;
    const double tan30 = std::tan(M_PI / 6);
    const auto sizes = clipmapMapSizes(options, tan30, 1280, 8192);
    std::printf("map sizes: %d %d %d %d\n", sizes[0], sizes[1], sizes[2], sizes[3]);
    CHECK((sizes == std::vector<int>{2944, 2944, 2944, 2944}));
    options.clipExtents = {4, 8, 32};
    CHECK((clipmapMapSizes(options, tan30, 1280, 8192) == std::vector<int>{2944, 2944, 4096}));
    CHECK((clipmapMapSizes(options, tan30, 640, 8192) == std::vector<int>{1536, 1536, 2944}));
    options.clipExtents = {7, 14, 28, 56};
    options.maxPhysicalPages = 1000;
    CHECK((clipmapMapSizes(options, tan30, 1280, 8192) == std::vector<int>{1792, 1792, 1792, 1792}));
    // The packed atlas must fit the device's edge too: 2944 texels need 49 slots of 132 (6468).
    options.maxPhysicalPages = 4096;
    const auto fitted = clipmapMapSizes(options, tan30, 1280, 6000);
    options.levelMapSizes = fitted;
    std::string error;
    auto atlas = PageAtlas::create(options, error);
    CHECK(atlas.has_value());
    if (!atlas) return;
    std::printf("map sizes: %d under a 6000 edge, atlas %d\n", fitted[0], atlas->edge());
    CHECK(fitted[0] < 2944 && atlas->edge() <= 6000);

    // Two levels of 2 and 4 tiles: level 1's entries start after level 0's 4, not at 1 x 16.
    AtlasOptions mixed;
    mixed.clipExtents = {8, 24}; mixed.mapSize = 256; mixed.levelMapSizes = {128, 256}; mixed.pageTexels = 64;
    auto plan = PageAtlas::create(mixed, error);
    CHECK(plan.has_value());
    if (!plan) return;
    CHECK(plan->tiles(0) == 2 && plan->tiles(1) == 4 && plan->pageCount() == 20 && plan->pageBase(1) == 4);
    plan->update(Vector3(0, 0, 0), Vector3(0, 1, 1));
    plan->update(Vector3(0, 0, 0), Vector3(0, 1, 1));
    const auto& table = plan->table();
    CHECK(table.size() == std::size_t(2 * 9 + 20 + 2) * 4);
    CHECK(table[23] == 128 && table[27] == 2 && table[36 + 23] == 256 && table[36 + 27] == 4);
    // Every page of both levels is mapped, so every entry carries its slot (z = 1).
    for (int entry = 0; entry < 20; ++entry) CHECK(table[std::size_t(18 + entry) * 4 + 2] == 1);
    AtlasOptions bad = mixed;
    bad.levelMapSizes = {128, 200};
    CHECK(!PageAtlas::create(bad, error));
}

// A panned window keeps the pages it still covers, as Unreal's clipmap panning does: only the
// pages that enter at the edge are drawn. A depth change or a dirty page still redraws.
// A fixed depth range (autoDepth off) is Unreal's cached Z radius. Under a tilted sun a pan also moves the camera along
// the light, and the level keeps its depth centre and its pages while that drift plus the level radius stays inside 0.9
// of the radius (UE 5.8.3: VirtualShadowMapCacheManager.cpp:276). Re-centring on every pan redrew the whole level each
// time the window moved: a walking forest player paid 2.6 million shadow instances, 410 ms of GPU, per step.
void tiltedPanKeepsPages() {
    std::string error;
    AtlasOptions options;
    options.clipExtents = {8, 24}; options.mapSize = 256; options.pageTexels = 64;
    auto atlas = PageAtlas::create(options, error);
    CHECK(atlas.has_value()); if (!atlas) return;
    Vector3 sun(0.4, 1, 0.3);
    sun.normalize();
    for (int frame = 0; frame < 3; ++frame) atlas->update(Vector3(0, 0, 0), sun);
    CHECK(atlas->update(Vector3(0, 0, 0), sun).empty());
    waste::setDebugEnabled(true);
    auto& counts = waste::counters();
    const uint64_t rebuilds = counts.shadowRefreshRebuild.load(), pans = counts.shadowRefreshPan.load();
    std::size_t fine = 0;
    for (int frame = 0; frame < 3; ++frame)
        for (const auto& page : atlas->update(Vector3(4.5, 0.5, 0), sun)) fine += page.level == 0;
    const uint64_t panRebuilds = counts.shadowRefreshRebuild.load() - rebuilds, panned = counts.shadowRefreshPan.load() - pans;
    std::printf("tilted pan: %zu fine page(s) redrawn, %llu pan(s), %llu rebuild(s)\n", fine,
                (unsigned long long)panned, (unsigned long long)panRebuilds);
    CHECK(fine > 0 && fine < 16);
    CHECK(panned > 0);
    CHECK(panRebuilds == 0);
    // Past the guard band the level re-centres: climbing 240 m in 6 m steps (no camera cut) drifts the light depth past
    // 0.9 x 199 m, and the depth range follows the camera instead of leaving it outside.
    const uint64_t before = counts.shadowRefreshRebuild.load();
    for (int frame = 1; frame <= 40; ++frame) atlas->update(Vector3(4.5, 0.5 + 6.0 * frame, 0), sun);
    CHECK(counts.shadowRefreshRebuild.load() > before);
    waste::setDebugEnabled(false);
}

// A level is selected around the followed centre, not its snapped window: a window steps by `refreshStep`, and
// selecting around it moved the level edge across a whole tree in one frame (lit, then self-shadowed).
void selectionFollowsCentre() {
    std::string error;
    AtlasOptions options;
    options.clipExtents = {8, 24}; options.mapSize = 256; options.pageTexels = 64;
    auto atlas = PageAtlas::create(options, error);
    CHECK(atlas.has_value()); if (!atlas) return;
    const Vector3 sun(0, 1, 0);
    for (int frame = 0; frame < 3; ++frame) atlas->update(Vector3(0, 0, 0), sun);
    // Half a metre is under level 0's one-metre step: no level re-renders, and the selection centre follows.
    const Vector3 eye(0.5, 0, 0.25);
    CHECK(atlas->update(eye, sun).empty());
    const auto centre = atlas->clipmap().project(eye);
    for (int level = 0; level < 2; ++level) {
        CHECK(std::abs(atlas->table()[level * 36 + 16] - centre.u) < 1e-4);
        CHECK(std::abs(atlas->table()[level * 36 + 17] - centre.v) < 1e-4);
    }
}

void panKeepsPages() {
    std::string error;
    AtlasOptions options;
    options.clipExtents = {8, 24}; options.mapSize = 256; options.pageTexels = 64;
    auto atlas = PageAtlas::create(options, error);
    CHECK(atlas.has_value()); if (!atlas) return;
    const Vector3 sun(0, 1, 0);
    for (int frame = 0; frame < 3; ++frame) atlas->update(Vector3(0, 0, 0), sun);
    CHECK(atlas->update(Vector3(0, 0, 0), sun).empty());
    std::size_t fine = 0, coarse = 0;
    for (int frame = 0; frame < 3; ++frame)
        for (const auto& page : atlas->update(Vector3(4.5, 0, 0), sun)) ++(page.level == 0 ? fine : coarse);
    // The fine level (4 x 4 pages of 4 m) moved by one page column: four new pages, not sixteen.
    CHECK(fine > 0 && fine < 16);
    CHECK(coarse < 16);
    // A dirty page inside the panned window still redraws.
    Box3 changed;
    changed.set(Vector3(4, 0, -1), Vector3(5, 1, 1));
    atlas->invalidate(changed, true);
    std::size_t dirty = 0;
    for (const auto& page : atlas->update(Vector3(4.5, 0, 0), sun)) dirty += page.level == 0;
    CHECK(dirty > 0 && dirty < 16);
    // FS12: a page's identity is three integers. Twenty panning frames grant pages, evict pages and protect the
    // deferred level's tiles on every one of them, and the table the shader reads stays byte-identical while no
    // page key is formatted at all: the string set, its per-tile insert, its erase pass and the pool's string lookup
    // are what the frame used to pay for.
    waste::setDebugEnabled(true);
    const uint64_t keysBefore = waste::counters().shadowPageKeyStrings.load();
    uint64_t panDigest = 0xcbf29ce484222325ull;
    std::size_t granted = 0;
    for (int frame = 0; frame < 20; ++frame) {
        granted += atlas->update(Vector3(4.5 + 0.5 * frame, 0, 0), sun).size();
        const uint64_t digest = tableDigest(atlas->table());
        if (frame == 0) std::printf("pan: frame digests");
        std::printf(" %016llx", (unsigned long long)digest);
        panDigest = (panDigest ^ digest) * 0x100000001b3ull;
    }
    const uint64_t keyStrings = waste::counters().shadowPageKeyStrings.load() - keysBefore;
    waste::setDebugEnabled(false);
    std::printf("\npan: %zu page(s) granted over 20 panning frames, table digest %016llx, page keys formatted %llu\n",
                granted, (unsigned long long)panDigest, (unsigned long long)keyStrings);
    CHECK(granted > 0);
    CHECK(keyStrings == 0);  // no string per tile, per granted page or per pool lookup
    // A window whose page coordinates do not fit a page's numeric identity (24 signed bits per axis) grants nothing:
    // an aliased id would protect one tile and evict another. Guards the refusal `pageId`'s packing needs. (At a
    // level's 0.0625 m page unit, 1e6 m is 1.6e7 pages: past the limit, and still an exact int.)
    CHECK(atlas->update(Vector3(1e6, 0, 0), sun).empty());
}

// PRD-773: every refresh names its cause. A level's grant is a rebuild (first map, camera cut), a pan that kept its
// pages, or an invalidation under a window that stayed put, and the pages it drew are counted, so a slow shadow frame
// in TN_FRAME_BUDGET.counters.engine says which of the three it was.
void refreshReasons() {
    std::string error;
    AtlasOptions options;
    options.clipExtents = {8, 24}; options.mapSize = 256; options.pageTexels = 64;
    auto atlas = PageAtlas::create(options, error);
    CHECK(atlas.has_value()); if (!atlas) return;
    const Vector3 sun(0, 1, 0);
    waste::setDebugEnabled(true);
    auto& w = waste::counters();
    struct Tally { uint64_t all, pan, rebuild, invalidation, pages, evictions; };
    const auto read = [&] {
        return Tally{w.shadowRefreshes.load(), w.shadowRefreshPan.load(), w.shadowRefreshRebuild.load(),
                     w.shadowRefreshInvalidation.load(), w.shadowPagesRefreshed.load(), w.shadowPageEvictions.load()};
    };
    const auto show = [](const char* what, const Tally& a, const Tally& b) {
        std::printf("refresh %s: grants %llu (pan %llu, rebuild %llu, invalidation %llu), pages %llu, evictions %llu\n", what,
                    (unsigned long long)(b.all - a.all), (unsigned long long)(b.pan - a.pan),
                    (unsigned long long)(b.rebuild - a.rebuild), (unsigned long long)(b.invalidation - a.invalidation),
                    (unsigned long long)(b.pages - a.pages), (unsigned long long)(b.evictions - a.evictions));
    };
    Tally before = read();
    for (int frame = 0; frame < 3; ++frame) atlas->update(Vector3(0, 0, 0), sun);
    Tally after = read();
    show("cold start", before, after);
    CHECK(after.all - before.all == 2 && after.rebuild - before.rebuild == 2);  // one grant per level, both rebuilds
    CHECK(after.pan == before.pan && after.invalidation == before.invalidation);
    CHECK(after.pages - before.pages == 32);  // 2 levels x 4 x 4 pages

    before = after;
    CHECK(atlas->update(Vector3(0, 0, 0), sun).empty());
    after = read();
    CHECK(after.all == before.all && after.pages == before.pages);  // a steady frame refreshes nothing

    before = after;
    for (int frame = 0; frame < 3; ++frame) atlas->update(Vector3(4.5, 0, 0), sun);
    after = read();
    show("pan", before, after);
    CHECK(after.pan > before.pan && after.rebuild == before.rebuild && after.invalidation == before.invalidation);
    CHECK(after.pages - before.pages < 16 * (after.all - before.all));  // a pan draws the entering pages only

    before = after;
    Box3 changed;
    changed.set(Vector3(4, 0, -1), Vector3(5, 1, 1));
    atlas->invalidate(changed, true);
    const std::size_t dirty = atlas->update(Vector3(4.5, 0, 0), sun).size();
    after = read();
    show("invalidation", before, after);
    CHECK(after.invalidation > before.invalidation && after.pan == before.pan && after.rebuild == before.rebuild);
    CHECK(dirty > 0 && after.pages - before.pages == dirty);  // the counter is the pages the grant returned

    before = after;
    atlas->update(Vector3(40, 0, 0), sun, true);
    atlas->update(Vector3(40, 0, 0), sun, true);
    after = read();
    show("camera cut", before, after);
    CHECK(after.rebuild > before.rebuild && after.pan == before.pan);  // a cut to a far eye rebuilds, it keeps no page

    waste::setDebugEnabled(false);
    before = read();
    atlas->update(Vector3(-80, 0, 0), sun, true);
    CHECK(read().all == before.all);  // counters are opt-in: nothing counts while tnDebug is off
}

// The readiness evidence a startup frame waits on: a level's window is granted one per update (the clipmap cuts
// finest first), so `initialized()` is the mapped levels themselves, never a draw count. A sun that moved is a new
// shadow provider: every level is unmapped and the atlas is initialized again only once each one is granted.
void initialized() {
    std::string error;
    AtlasOptions options;
    options.clipExtents = {8, 24, 48}; options.mapSize = 256; options.pageTexels = 64;
    auto atlas = PageAtlas::create(options, error);
    CHECK(atlas.has_value()); if (!atlas) return;
    CHECK(!atlas->initialized());
    const Vector3 sun(0, 1, 0);
    for (int grant = 1; grant <= 3; ++grant) {
        CHECK(!atlas->update(Vector3(0, 0, 0), sun).empty());
        // Two of three levels mapped is still cold; only the grant that maps the last one is initialized.
        CHECK(atlas->initialized() == (grant == 3));
    }
    // A steady frame grants nothing and keeps the answer.
    CHECK(atlas->update(Vector3(0, 0, 0), sun).empty());
    CHECK(atlas->initialized());
    const Vector3 moved(0.2, 1, 0.1);
    CHECK(!atlas->update(Vector3(0, 0, 0), moved).empty());
    CHECK(!atlas->initialized());
    atlas->update(Vector3(0, 0, 0), moved);
    CHECK(!atlas->initialized());
    atlas->update(Vector3(0, 0, 0), moved);
    CHECK(atlas->initialized());
}


// A declared focus (UE 5.8.3: VirtualShadowMapClipmap.cpp:256-295 moves the clipmap WorldOrigin to the view target)
// owns the clip windows, so an eye that orbits it, as a third-person camera does, pans and redraws nothing.
void focusPoint() {
    std::string error;
    AtlasOptions options;
    options.clipExtents = {8, 24, 48}; options.mapSize = 256; options.pageTexels = 64;
    options.adaptiveRefresh = false; options.adaptiveCasterGate = false;
    const Vector3 sun(0, 1, 0);
    auto warm = [&](PageAtlas& atlas) { for (int grant = 0; grant < 3; ++grant) atlas.update(Vector3(0, 0, 0), sun); };
    // Without a focus the window follows the eye: a 12 m step redraws.
    auto eyeFollowing = PageAtlas::create(options, error);
    CHECK(eyeFollowing.has_value()); if (!eyeFollowing) return;
    warm(*eyeFollowing);
    CHECK(eyeFollowing->update(Vector3(0, 0, 0), sun).empty());
    CHECK(!eyeFollowing->update(Vector3(12, 0, 0), sun).empty());
    // With one, the eye can walk a full orbit (radius 12 m) and every update is served from the cache.
    options.control->focus = Vector3(0, 0, 0);
    auto focused = PageAtlas::create(options, error);
    CHECK(focused.has_value()); if (!focused) return;
    warm(*focused);
    const auto held = focused->table();
    for (int step = 0; step < 36; ++step) {
        const double angle = step * 3.14159265358979 / 18;
        CHECK(focused->update(Vector3(12 * std::cos(angle), 0, 12 * std::sin(angle)), sun).empty());
    }
    CHECK(focused->table() == held);
    // The focus moving is what moves the windows.
    options.control->focus = Vector3(12, 0, 0);
    CHECK(!focused->update(Vector3(0, 0, 0), sun).empty());
    // Clearing it hands the windows back to the eye.
    options.control->focus.reset();
    for (int grant = 0; grant < 3; ++grant) focused->update(Vector3(0, 0, 0), sun);
    CHECK(focused->update(Vector3(0, 0, 0), sun).empty());
    // The command that carries it: three numbers sets it, an empty list clears it, a short list throws.
    struct EmptyStore : tn::binding::Store {
        tn::binding::Object* find(const tn::binding::Value&) override { return nullptr; }
        tn::binding::Value adopt(std::string, std::shared_ptr<void>) override { return {}; }
        tn::binding::Value adoptAlias(std::string, void*, void*) override { return {}; }
        tn::binding::Value share(std::string, std::shared_ptr<void>) override { return {}; }
        std::vector<double> numbers(const tn::binding::Value&) override { return {}; }
    } store;
    using tn::binding::Value;
    tn::binding::Registry registry;
    registerMaterialBindings(registry);
    const auto& set = registry.at("DirectionalLightShadow").setters.at("shadowNode");
    DirectionalLight light;
    set(&light.shadow, Value::record({{"clipExtents", Value::list({8, 24})}, {"mapSize", Value::of(256.0)},
        {"lightDistance", Value::of(20.0)}, {"depthRange", Value::of(40.0)}}), store);
    CHECK(light.shadow.virtualShadow != nullptr); if (!light.shadow.virtualShadow) return;
    const auto control = light.shadow.virtualShadow->control;
    auto command = [&](std::vector<double> at) {
        set(&light.shadow, Value::record({{"command", Value{Value::Kind::String, 0, "focus"}}, {"at", Value::list(std::move(at))}}), store);
    };
    command({1, 2, 3});
    CHECK(control->focus && control->focus->x == 1 && control->focus->y == 2 && control->focus->z == 3);
    command({});
    CHECK(!control->focus);
    bool refused = false;
    try { command({1, 2}); } catch (const tn::binding::Unsupported&) { refused = true; }
    CHECK(refused);
}

// PRD-872: a caster whose inputs did not move costs a comparison, not a rebuild. The plan counts what it rebuilt, so a
// frame of static casters reads 0 and a frame with one mover reads 1.
void casterPlanRebuildsOnlyWhatMoved() {
    CasterPlan plan;
    const std::array<double, 16> world{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 4, 5, 6, 1};
    std::array<double, 16> moved = world; moved[12] += 1;
    CasterInputs inputs;
    inputs.positions = &plan; inputs.positionsVersion = 4; inputs.instanceCount = 7; inputs.layers = 1;
    inputs.cache = &plan; inputs.casts = true;
    plan.begin(3);
    for (std::size_t i = 0; i < 3; ++i) { bool stale = false; plan.slot(i, world, inputs, stale); CHECK(stale); }
    CHECK(plan.rebuilds() == 3);
    // Nothing moved: no rebuild, and the record still carries the world matrix it was built with.
    plan.begin(3);
    for (std::size_t i = 0; i < 3; ++i) {
        bool stale = true; const PlannedCaster& caster = plan.slot(i, world, inputs, stale);
        CHECK(!stale);
        CHECK(caster.state.world.elements == world);
    }
    CHECK(plan.rebuilds() == 0);
    // One mover rebuilds alone.
    plan.begin(3);
    { bool stale = false; plan.slot(1, moved, inputs, stale); CHECK(stale); }
    { bool stale = true; plan.slot(0, world, inputs, stale); CHECK(!stale); }
    CHECK(plan.rebuilds() == 1);
    // Each input the record is derived from invalidates it, and only it.
    for (int change = 0; change < 4; ++change) {
        CasterInputs next = inputs;
        if (change == 0) next.positionsVersion = 5;
        else if (change == 1) next.instanceCount = 8;
        else if (change == 2) next.casts = false;
        else next.cache = nullptr;
        bool stale = false; plan.slot(0, world, next, stale); CHECK(stale);
        bool again = true; plan.slot(0, world, next, again); CHECK(!again);
    }
    // A re-registered control set rebuilds every caster that reads it; the same set again does not.
    AtlasControl control; control.tracked.insert(11);
    CasterInputs tracked = inputs; tracked.controlEpoch = controlStamp(control);
    plan.begin(2);
    for (std::size_t i = 0; i < 2; ++i) { bool stale = false; plan.slot(i, world, tracked, stale); CHECK(stale); }
    CHECK(plan.rebuilds() == 2);
    plan.begin(2);
    { bool stale = true; plan.slot(0, world, tracked, stale); CHECK(!stale); }
    // PRD-878: a rig deforms only on a frame its pose version moved. With the version held it is a rigid mover: a
    // record moved by its world alone, kept like any rigid caster's (UE 5.8.3:
    // Engine/Source/Runtime/Engine/Private/Components/PrimitiveComponent.cpp:655-664 sends a move as a transform).
    CasterInputs rig = inputs; rig.skinned = true; rig.pose = 3;
    const auto plan1 = [&](const std::array<double, 16>& at, const CasterInputs& in, bool& stale) -> const PlannedCaster& {
        plan.begin(1); return plan.slot(0, at, in, stale);
    };
    { bool stale = false; CHECK(plan1(world, rig, stale).state.deforming && stale); }  // new: its pose is new
    { bool stale = false; CHECK(!plan1(world, rig, stale).state.deforming && stale); }  // held: it stops deforming
    { bool stale = true; CHECK(!plan1(world, rig, stale).state.deforming && !stale); }  // and keeps its record
    { bool stale = false; CHECK(!plan1(moved, rig, stale).state.deforming && stale); }  // a rigid move
    rig.pose = 4;
    { bool stale = false; CHECK(plan1(moved, rig, stale).state.deforming && stale); }  // a bone write
    CasterInputs batch = rig; batch.pose = 0;  // no single skeleton to read: it deforms every frame, as before
    { bool stale = false; plan1(moved, batch, stale); bool again = true; CHECK(plan1(moved, batch, again).state.deforming && !again); }
    CasterInputs node = inputs; node.nodeDeformed = true;
    { bool stale = false; plan1(world, node, stale); bool again = true; CHECK(plan1(world, node, again).state.deforming && !again); }
}


#if defined(TN_NATIVE_ENGINE_GPU_PAGE_TEST)
namespace {
bool readBack(tn::engine::GpuResources& gpu, tn::engine::EventQueue& events, tn::engine::Handle handle,
              uint64_t bytes, std::vector<uint8_t>& out) {
    bool done = false, ok = false;
    gpu.readBuffer(handle, 0, size_t(bytes), [&](tn::engine::GpuStatus status, std::vector<uint8_t> data) {
        ok = status == tn::engine::GpuStatus::Ok;
        out = std::move(data);
        done = true;
    });
    for (int i = 0; i < 4000 && !done; ++i) {
        gpu.poll();
        events.drain();
        if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    return done && ok;
}
}  // namespace

// PRD-775 Phase 3: the GPU page manager maps the same virtual pages as the CPU `PageAtlas` over pans, a camera cut, a
// sun direction change and an invalidation, with no lost or duplicated physical page. The CPU atlas is the oracle: its
// pool's (page id, slot) pairs and its table must equal the GPU's physical meta and table at every frame.
void gpuPageTableMatchesCpuAtlas() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (context.getDevice() == nullptr) return;
    EventQueue events;
    GpuResources gpu(context.getInstance(), context.getDevice(), context.getQueue(), events, 1);

    AtlasOptions options;
    options.clipExtents = {8, 24};
    options.mapSize = 256;
    options.pageTexels = 128;
    options.border = 2;
    options.lightDistance = 20;
    options.depthRange = 40;
    options.maxPhysicalPages = 8;  // two levels of 2 x 2 pages: a pool exactly as large as the mapped pages
    std::string error;
    auto cpuAtlas = PageAtlas::create(options, error);
    auto gpuAtlas = PageAtlas::create(options, error);
    CHECK(cpuAtlas.has_value() && gpuAtlas.has_value());
    if (!cpuAtlas || !gpuAtlas) return;
    cpuAtlas->setGpuManaged(false);
    gpuAtlas->setGpuManaged(true);
    const uint32_t capacity = uint32_t(gpuAtlas->pageCount());
    CHECK(capacity == 8);
    GpuPhysicalPagePool pool(capacity);

    const auto usage = WGPUBufferUsage_Storage | WGPUBufferUsage_CopyDst | WGPUBufferUsage_CopySrc;
    const Handle tableHandle = gpu.createBuffer(4096, usage);
    const Handle pagesHandle = gpu.createBuffer(4096, usage);
    std::vector<uint8_t> zeroes(4096, 0);
    gpu.writeBuffer(tableHandle, 0, zeroes.data(), zeroes.size());
    gpu.writeBuffer(pagesHandle, 0, zeroes.data(), zeroes.size());
    const uint64_t headerBytes = uint64_t(options.clipExtents.size()) * 9 * 16;
    const uint64_t pageEndByte = headerBytes + uint64_t(capacity) * 16;

    wgpuDevicePushErrorScope(context.getDevice(), WGPUErrorFilter_Validation);
    uint64_t generation = 0;
    int frameChecks = 0;

    const auto drive = [&](const Vector3& eye, const Vector3& direction, bool cameraCut) {
        cpuAtlas->update(eye, direction, cameraCut);
        const auto gpuPages = gpuAtlas->update(eye, direction, cameraCut);
        CHECK(cpuAtlas->initialized() == gpuAtlas->initialized());
        CHECK(cpuAtlas->table().size() == gpuAtlas->table().size());
        if (gpuAtlas->poolGeneration() != generation) {
            pool.requestReset();
            generation = gpuAtlas->poolGeneration();
        }
        // Mimic the renderer's upload: headers before the GPU-owned page region and the mover/filter rows after it.
        const std::vector<float>& table = gpuAtlas->table();
        const uint64_t tableBytes = table.size() * 4;
        if (tableBytes >= headerBytes)
            gpu.writeBuffer(tableHandle, 0, table.data(), headerBytes);
        if (tableBytes > pageEndByte)
            gpu.writeBuffer(tableHandle, pageEndByte, table.data() + pageEndByte / 4, tableBytes - pageEndByte);
        std::vector<shadows::VsmPageRequest> requests;
        requests.reserve(gpuAtlas->frameRequests().size());
        for (const PlannedPageRequest& request : gpuAtlas->frameRequests()) {
            shadows::VsmPageRequest out;
            out.pageIdLo = uint32_t(request.id & 0xFFFFFFFFu);
            out.pageIdHi = uint32_t(request.id >> 32);
            out.tableVec4Offset = request.tableEntry;
            out.gpuPageIndex = request.gpuPageIndex;  // this test's page vector is the GPU page vector, in order
            out.requestFlags = request.flags;
            requests.push_back(out);
        }
        shadows::VsmPoolUniforms uniforms;
        uniforms.slotsPerAxis = uint32_t(gpuAtlas->slotsPerAxis());
        uniforms.stride = uint32_t(gpuAtlas->stride());
        uniforms.invEdge = float(1.0 / double(gpuAtlas->edge()));
        uniforms.receiverPlaneBias = options.receiverPlaneBias ? 1.0f : 0.0f;
        uniforms.frameNumber = float(gpuAtlas->frameNumber());
        uniforms.hasVsmGpuPages = gpuPages.empty() ? 0u : 1u;
        CHECK(pool.prepare(gpu, context.getDevice(), requests, uniforms, tableHandle, headerBytes, pageEndByte));
        WGPUCommandEncoderDescriptor encoderDesc = {};
        WGPUCommandEncoder encoder = wgpuDeviceCreateCommandEncoder(context.getDevice(), &encoderDesc);
        pool.dispatch(encoder, gpu.buffer(tableHandle), gpu.buffer(pagesHandle));
        WGPUCommandBufferDescriptor commandDesc = {};
        gpu.submit(wgpuCommandEncoderFinish(encoder, &commandDesc));
        wgpuCommandEncoderRelease(encoder);

        std::vector<uint8_t> tableOut, metaOut, countsOut;
        CHECK(readBack(gpu, events, tableHandle, tableBytes, tableOut));
        CHECK(readBack(gpu, events, pool.metaHandle(), uint64_t(capacity) * sizeof(shadows::VsmPhysicalPageMeta), metaOut));
        CHECK(readBack(gpu, events, pool.countsHandle(), 4 * sizeof(uint32_t), countsOut));
        if (tableOut.size() != tableBytes || metaOut.size() != size_t(capacity) * sizeof(shadows::VsmPhysicalPageMeta) ||
            countsOut.size() != 4 * sizeof(uint32_t))
            return;
        // The whole table equals the CPU's: page entries are (originX, originY, 1, bias), headers are the same level
        // state, and the tail rows are the same mover records.
        CHECK(std::memcmp(tableOut.data(), cpuAtlas->table().data(), size_t(tableBytes)) == 0);
        const auto* meta = reinterpret_cast<const shadows::VsmPhysicalPageMeta*>(metaOut.data());
        const auto* counts = reinterpret_cast<const uint32_t*>(countsOut.data());
        CHECK(counts[0] + counts[2] + counts[3] == capacity);
        CHECK(counts[1] == capacity - counts[3]);
        const auto residents = cpuAtlas->residentPages();
        std::vector<uint64_t> cpuAtSlot(capacity, 0);
        std::vector<char> cpuOccupied(capacity, 0);
        for (const PhysicalPageEntry& entry : residents) {
            CHECK(entry.slot >= 0 && uint32_t(entry.slot) < capacity);
            if (entry.slot < 0 || uint32_t(entry.slot) >= capacity) continue;
            cpuAtSlot[std::size_t(entry.slot)] = entry.id;
            cpuOccupied[std::size_t(entry.slot)] = 1;
        }
        uint32_t occupied = 0, mappedTableEntries = 0;
        std::unordered_map<uint64_t, int> gpuSlot;
        for (uint32_t slot = 0; slot < capacity; ++slot) {
            const uint64_t cpuId = cpuAtSlot[slot];
            const bool gpuHas = meta[slot].flags != 0;
            CHECK(gpuHas == (cpuOccupied[slot] != 0));
            if (!gpuHas) continue;
            ++occupied;
            const uint64_t gpuId = (uint64_t(meta[slot].pageIdHi) << 32) | meta[slot].pageIdLo;
            CHECK(gpuId == cpuId);
            CHECK(meta[slot].lastUsedFrame == float(gpuAtlas->frameNumber()));
            CHECK(gpuSlot.emplace(gpuId, int(slot)).second);  // one slot per virtual page
        }
        CHECK(occupied == residents.size());
        // The page manager also patched every drawn page's GPU entry: its identity names the slot the table uses,
        // and a kept panning page carries a zero-size slot rect.
        const uint64_t pagesBytes = uint64_t(gpuPages.size()) * sizeof(shadows::VsmGpuPage);
        if (pagesBytes > 0) {
            std::vector<uint8_t> pagesOut;
            CHECK(readBack(gpu, events, pagesHandle, pagesBytes, pagesOut));
            if (pagesOut.size() == pagesBytes) {
                const auto* words = reinterpret_cast<const uint32_t*>(pagesOut.data());
                for (const shadows::VsmPageRequest& request : requests) {
                    if (request.gpuPageIndex == 0xFFFFFFFFu) continue;
                    const uint32_t* entry = words + std::size_t(request.gpuPageIndex) * 32;
                    const uint32_t slot = entry[31];  // identity.w
                    CHECK(slot < capacity);
                    if (slot >= capacity) continue;
                    CHECK(((uint64_t(meta[slot].pageIdHi) << 32) | meta[slot].pageIdLo) ==
                          ((uint64_t(request.pageIdHi) << 32) | request.pageIdLo));
                    // slotRect.z: zero for a kept panning page, else the page stride (stored as a float's bits).
                    CHECK(entry[18] == 0u || std::bit_cast<float>(entry[18]) == float(gpuAtlas->stride()));
                }
            }
        }
        // Every mapped page has a valid slot and a nonzero table entry, and the counts agree with the residents.
        const auto& expected = cpuAtlas->table();
        for (int level = 0; level < int(options.clipExtents.size()); ++level) {
            if (!gpuAtlas->initialized()) continue;
            const int n = gpuAtlas->tiles(level);
            for (int y = 0; y < n; ++y)
                for (int x = 0; x < n; ++x) {
                    const float* entry = expected.data() +
                        (int(options.clipExtents.size()) * 9 + gpuAtlas->pageBase(level) + (n - 1 - y) * n + x) * 4;
                    CHECK(entry[2] == 1.0f);
                    if (entry[2] != 1.0f) continue;
                    ++mappedTableEntries;
                    const int slot = int(entry[1]) / gpuAtlas->stride() * gpuAtlas->slotsPerAxis() +
                                     int(entry[0]) / gpuAtlas->stride();
                    CHECK(slot >= 0 && uint32_t(slot) < capacity);
                    CHECK(meta[slot].flags != 0);
                }
        }
        if (gpuAtlas->initialized()) CHECK(mappedTableEntries == residents.size());
        ++frameChecks;
    };

    const Vector3 direction(0, 1, 0.35);
    // A: the first grants: one level per frame, until both levels are mapped.
    drive(Vector3(0, 0, 0), direction, false);
    drive(Vector3(0, 0, 0), direction, false);
    drive(Vector3(0, 0, 0), direction, false);
    drive(Vector3(0, 0, 0), direction, false);
    CHECK(cpuAtlas->initialized() && gpuAtlas->initialized());
    // B: small pans: pages still covered keep their slots and are not redrawn; the new edge pages reuse evicted slots.
    drive(Vector3(6, 0, 0), direction, false);
    drive(Vector3(12, 0, 0), direction, false);
    drive(Vector3(18, 0, 0), direction, false);
    drive(Vector3(24, 0, 0), direction, false);
    drive(Vector3(30, 0, 0), direction, false);
    // C: a camera cut: every level invalidates and rebuilds from the LRU.
    drive(Vector3(200, 0, 0), direction, true);
    drive(Vector3(200, 0, 0), direction, false);
    drive(Vector3(200, 0, 0), direction, false);
    // D: a sun direction change resets both pools; each level is granted again.
    Vector3 sun = Vector3(1, 2, -1);
    sun.normalize();
    drive(Vector3(200, 0, 0), sun, false);
    drive(Vector3(200, 0, 0), sun, false);
    drive(Vector3(200, 0, 0), sun, false);
    // E: a region invalidation redraws only the pages it overlaps, at the same slots.
    Box3 region;
    region.set(Vector3(194, -2, -6), Vector3(206, 4, 6));
    cpuAtlas->invalidate(region);
    gpuAtlas->invalidate(region);
    drive(Vector3(200, 0, 0), sun, false);
    drive(Vector3(200, 0, 0), sun, false);
    drive(Vector3(200, 0, 0), sun, false);
    CHECK(frameChecks >= 18);

    bool popped = false;
    WGPUErrorType errorType = WGPUErrorType_Unknown;
    WGPUPopErrorScopeCallbackInfo info = {};
    info.mode = WGPUCallbackMode_AllowProcessEvents;
    info.userdata1 = &errorType;
    info.userdata2 = &popped;
    info.callback = [](WGPUPopErrorScopeStatus, WGPUErrorType type, WGPUStringView message, void* out, void* done) {
        *static_cast<WGPUErrorType*>(out) = type;
        *static_cast<bool*>(done) = true;
        if (type != WGPUErrorType_NoError && message.data)
            std::fprintf(stderr, "VSM page table validation: %.*s\n", int(message.length), message.data);
    };
    wgpuDevicePopErrorScope(context.getDevice(), info);
    for (int i = 0; i < 1000 && !popped; ++i) wgpuInstanceProcessEvents(context.getInstance());
    CHECK(popped && errorType == WGPUErrorType_NoError);
}

// A pool of a 1080p window. Its GPU slots equal the CPU pool's while pages arrive, stay, leave and are evicted, and the
// ranking lists only the slots that the frame's misses take: none when every page is resident.
void gpuPagePoolRanksOnlyItsMisses() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    if (context.getDevice() == nullptr) return;
    EventQueue events;
    GpuResources gpu(context.getInstance(), context.getDevice(), context.getQueue(), events, 1);
    constexpr uint32_t capacity = 3072;
    GpuPhysicalPagePool pool(capacity);
    std::string error;
    auto oracle = PhysicalPagePool::create(int(capacity), error);
    CHECK(oracle.has_value());
    if (!oracle) return;
    const auto usage = WGPUBufferUsage_Storage | WGPUBufferUsage_CopyDst | WGPUBufferUsage_CopySrc;
    const Handle table = gpu.createBuffer(uint64_t{capacity} * 16, usage);
    float frame = 0;
    const auto dispatch = [&](uint32_t first, uint32_t count) {
        std::vector<shadows::VsmPageRequest> requests(count);
        for (uint32_t i = 0; i < count; ++i) {
            requests[i].pageIdLo = first + i * 7 % count;  // out of order; no count here divides by 7
            requests[i].tableVec4Offset = i;
            requests[i].gpuPageIndex = 0xFFFFFFFFu;
        }
        shadows::VsmPoolUniforms uniforms;
        uniforms.slotsPerAxis = 64; uniforms.stride = 128; uniforms.invEdge = 1.0f / 8192.0f; uniforms.frameNumber = ++frame;
        CHECK(pool.prepare(gpu, context.getDevice(), requests, uniforms, table, 0, uint64_t{capacity} * 16));
        WGPUCommandEncoder encoder = wgpuDeviceCreateCommandEncoder(context.getDevice(), nullptr);
        pool.dispatch(encoder, gpu.buffer(table), nullptr);
        gpu.submit(wgpuCommandEncoderFinish(encoder, nullptr));
        wgpuCommandEncoderRelease(encoder);
        return requests;
    };
    const auto step = [&](uint32_t first, uint32_t count) {
        const auto requests = dispatch(first, count);
        std::unordered_set<uint64_t> wanted;
        for (const auto& request : requests) wanted.insert(request.pageIdLo);
        uint32_t misses = 0;
        for (const auto& request : requests) misses += !oracle->has(request.pageIdLo);
        for (const auto& request : requests) CHECK(oracle->allocate(request.pageIdLo, frame, false, wanted).has_value());
        std::vector<uint8_t> metaOut, listOut;
        CHECK(readBack(gpu, events, pool.metaHandle(), uint64_t{capacity} * sizeof(shadows::VsmPhysicalPageMeta), metaOut));
        CHECK(readBack(gpu, events, pool.listHandle(GpuPhysicalPagePool::PageList::Available), uint64_t{capacity} * 4, listOut));
        const auto* meta = reinterpret_cast<const shadows::VsmPhysicalPageMeta*>(metaOut.data());
        const auto* list = reinterpret_cast<const uint32_t*>(listOut.data());
        std::size_t same = 0, resident = 0;
        for (const PhysicalPageEntry& entry : oracle->entries())
            same += meta[entry.slot].flags != 0 && meta[entry.slot].pageIdLo == entry.id;
        for (uint32_t slot = 0; slot < capacity; ++slot) resident += meta[slot].flags != 0;
        const auto listed = capacity - uint32_t(std::count(list, list + capacity, 0xFFFFFFFFu));
        std::printf("pages %u to %u: %u misses, %u slots listed\n", first, first + count, misses, listed);
        CHECK(same == oracle->size() && resident == same);
        CHECK(listed == misses);
    };
    step(0, 1000);     // an empty pool
    step(0, 1000);     // every page is resident
    step(500, 1500);   // some stay, some arrive in empty slots
    step(1500, 1300);
    step(2500, 2500);  // more arrive than there are empty slots
    step(100, 3000);
    // What a resident frame costs on this GPU, for the record: no limit is set on it.
    const auto started = std::chrono::steady_clock::now();
    for (int i = 0; i < 100; ++i) dispatch(100, 3000);
    std::vector<uint8_t> done;
    CHECK(readBack(gpu, events, pool.countsHandle(), 16, done));
    std::printf("resident frame: %.3f ms\n",
                std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count() / 100);
}
#else
void gpuPagePoolRanksOnlyItsMisses() { CHECK(false); }  // needs the native WebGPU backend
void gpuPageTableMatchesCpuAtlas() {
    CHECK(false);  // the GPU page table case needs the native WebGPU backend
}
#endif

// PRD-775: TSL node depth programs (masked foliage / Strata terrain) with `vsmBatched = true` emit `vsmPageClip`
// as a computed vertex-to-fragment varying; `linkNodeVaryings` must never synthesize it as a geometry attribute.
void vsmBatchedDepthSkipsVsmPageClipAttribute() {
    namespace g = tn::engine::shader::graph;
    const auto hasVsmPageClipAttr = [](const tn::engine::shader::StageModule& vertex) {
        return std::any_of(vertex.attributes.begin(), vertex.attributes.end(),
                           [](const tn::engine::shader::VertexAttribute& attr) { return attr.name == "vsmPageClip"; });
    };

    shader::VertexVariant masked;
    masked.alphaTest = true;
    masked.vsmBatched = true;
    masked.nodes.colorNode = g::uniform("nodeTint", shader::Type::vec(4), {1.0f, 1.0f, 1.0f, 0.5f});
    masked.nodes.alphaTestNode = g::uniform("nodeCut", shader::Type::f32(), {0.2f});
    const auto maskedProgs = shader::buildMaskedDepth(masked);
    const auto maskedVertex = shader::buildStage(maskedProgs.vertex, 0, false);
    const auto maskedFragment = shader::buildStage(maskedProgs.fragment, 1, false);
    CHECK(maskedVertex.wgsl.ok());
    CHECK(maskedFragment.wgsl.ok());
    CHECK(!hasVsmPageClipAttr(maskedVertex));

    shader::VertexVariant depth;
    depth.alphaHash = true;
    depth.vsmBatched = true;
    depth.nodes.positionNode = g::add(g::positionLocal(), g::uniform("nodeOffset", shader::Type::vec(3), {0.0f, 0.1f, 0.0f}));
    const auto depthProgs = shader::buildDepth(depth);
    const auto depthVertex = shader::buildStage(depthProgs.vertex, 0, false);
    const auto depthFragment = shader::buildStage(depthProgs.fragment, 1, false);
    CHECK(depthVertex.wgsl.ok());
    CHECK(depthFragment.wgsl.ok());
    CHECK(!hasVsmPageClipAttr(depthVertex));
}

// PRD-775 AC-1: with `clip-distances` a batched record clips to its page in the vertex stage, so the unmasked depth
// pass has nothing left to do per fragment (no discard: early depth holds, and no slot outside the page rasterizes).
// Without the feature the fragment discard stays. A masked caster keeps its mask, never the page discard.
void vsmBatchedDepthClipsInHardware() {
    namespace g = tn::engine::shader::graph;
    const auto code = [](const tn::engine::shader::StageModule& module) { return module.wgsl.code; };
    shader::VertexVariant discardArm;
    discardArm.vsmBatched = true;
    CHECK(discardArm.vsmDiscards());
    const auto discardProgs = shader::buildVsmBatchedDepth(discardArm);
    const auto discardVertex = shader::buildStage(discardProgs.vertex, 0, false);
    const auto discardFragment = shader::buildStage(discardProgs.fragment, 1, false);
    CHECK(discardVertex.wgsl.ok() && discardFragment.wgsl.ok());
    CHECK(code(discardVertex).find("clip_distances") == std::string::npos);
    CHECK(code(discardFragment).find("discard") != std::string::npos);

    shader::VertexVariant clipArm = discardArm;
    clipArm.vsmClipDistances = true;
    CHECK(!clipArm.vsmDiscards());
    CHECK(clipArm.key() != discardArm.key());
    const auto clipProgs = shader::buildVsmBatchedDepth(clipArm);
    const auto clipVertex = shader::buildStage(clipProgs.vertex, 0, false);
    CHECK(clipVertex.wgsl.ok());
    CHECK(code(clipVertex).find("enable clip_distances;") != std::string::npos);
    CHECK(code(clipVertex).find("@builtin(clip_distances) clipDistances: array<f32, 4>") != std::string::npos);
    CHECK(code(clipVertex).find("vsmPageClip") == std::string::npos);

    shader::VertexVariant masked = clipArm;
    masked.alphaTest = true;
    masked.nodes.colorNode = g::uniform("nodeTint", shader::Type::vec(4), {1.0f, 1.0f, 1.0f, 0.5f});
    masked.nodes.alphaTestNode = g::uniform("nodeCut", shader::Type::f32(), {0.2f});
    const auto maskedProgs = shader::buildMaskedDepth(masked);
    const auto maskedVertex = shader::buildStage(maskedProgs.vertex, 0, false);
    const auto maskedFragment = shader::buildStage(maskedProgs.fragment, 1, false);
    CHECK(maskedVertex.wgsl.ok() && maskedFragment.wgsl.ok());
    CHECK(code(maskedVertex).find("@builtin(clip_distances)") != std::string::npos);
    CHECK(code(maskedFragment).find("vsmPageClip") == std::string::npos);
}

TN_TEST_MAIN({"gpu_page_pool_ranks_only_its_misses", gpuPagePoolRanksOnlyItsMisses}, {"focus_point", focusPoint}, {"atlas", atlas}, {"initialized", initialized}, {"selection_follows_centre", selectionFollowsCentre}, {"pan_keeps_pages", panKeepsPages}, {"tilted_pan_keeps_pages", tiltedPanKeepsPages}, {"refresh_reasons", refreshReasons}, {"packing", packing}, {"map_sizes", mapSizes}, {"continuous_invalidation", continuousInvalidation}, {"sampling", sampling}, {"ground_window", groundWindow}, {"lod_rung", lodRung}, {"caster_plan", casterPlanRebuildsOnlyWhatMoved}, {"gpu_page_table_matches_cpu_atlas", gpuPageTableMatchesCpuAtlas}, {"vsm_batched_depth_skips_vsm_page_clip_attr", vsmBatchedDepthSkipsVsmPageClipAttribute}, {"vsm_batched_depth_clips_in_hardware", vsmBatchedDepthClipsInHardware})
