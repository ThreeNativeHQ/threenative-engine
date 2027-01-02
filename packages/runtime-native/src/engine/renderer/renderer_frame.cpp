// The renderer: renderPrepared: one frame's plan, uniforms, shadow pages and passes. PRD-840 split renderer.cpp by concern; renderer_internal.h holds what they share.
#include "engine/renderer/renderer_internal.h"
#include "engine/shader/view_uniforms.h"
#include "engine/foundation/frame_work.h"
#include <chrono>  // PRD-913 Phase 1: the debug-only uniform and storage scan counters time their scans
#include <unordered_set>

namespace tn::engine {

namespace {

/** A map whose alpha the material reads: a pending upload samples transparent there, never an opaque quad. */
bool maskedMap(const DrawItem& item) {
    return item.transparent || (item.material != nullptr && (item.material->alphaTest > 0 || item.material->alphaHash));
}

bool extractInstanceLocalBounds(const DrawItem& drawn, Vector3& center, Vector3& halfExtents,
                                double& radius, bool& hasBox) {
    hasBox = false;
    auto setFromBox = [&](const Box3& box) {
        box.getCenter(center);
        box.getSize(halfExtents);
        halfExtents.multiplyScalar(0.5);
        radius = halfExtents.length();
        hasBox = true;
        return radius >= 0.0 &&
               std::isfinite(center.x + center.y + center.z + halfExtents.x + halfExtents.y + halfExtents.z + radius);
    };
    if (drawn.geometryBox && !drawn.geometryBox->isEmpty()) {
        return setFromBox(*drawn.geometryBox);
    }
    if (drawn.shadowObject != nullptr) {
        const auto* mesh = dynamic_cast<const Mesh*>(drawn.shadowObject);
        if (!mesh || !mesh->geometry) return false;
        if (!mesh->geometry->boundingBox)
            const_cast<BufferGeometry*>(mesh->geometry.get())->computeBoundingBox();
        if (mesh->geometry->boundingBox && !mesh->geometry->boundingBox->isEmpty()) {
            return setFromBox(*mesh->geometry->boundingBox);
        }
        if (!mesh->geometry->boundingSphere)
            const_cast<BufferGeometry*>(mesh->geometry.get())->computeBoundingSphere();
        const Sphere* sphere = mesh->geometry->boundingSphere.get();
        if (!sphere) return false;
        center = sphere->center;
        radius = sphere->radius;
        halfExtents = {};
        return radius >= 0.0 && std::isfinite(center.x + center.y + center.z + radius);
    }
    return false;
}

bool extractInstanceLocalSphere(const DrawItem& drawn, Vector3& center, double& radius) {
    Vector3 halfExtents{};
    bool hasBox = false;
    return extractInstanceLocalBounds(drawn, center, halfExtents, radius, hasBox);
}

struct CulledCustomSource {
    std::size_t attrIndex = 0;
    const BufferStore* store = nullptr;
    uint64_t stride = 0;
};

bool collectCustomInstanceSources(const DrawItem& drawn, uint32_t srcCount, uint64_t matrixMaxCount,
                                  std::vector<CulledCustomSource>& out) {
    out.clear();
    if (!drawn.attributes || drawn.attributes->empty()) return true;
    for (std::size_t i = 0; i < drawn.attributes->size(); ++i) {
        const auto& attr = (*drawn.attributes)[i];
        if (!attr.perInstance || !attr.store) continue;
        const uint64_t bytes = attr.store->byteLength();
        uint64_t stride = 0;
        if (matrixMaxCount > 0 && bytes >= matrixMaxCount && bytes % matrixMaxCount == 0)
            stride = bytes / matrixMaxCount;
        else if (srcCount > 0 && bytes >= srcCount && bytes % srcCount == 0)
            stride = bytes / srcCount;
        if (stride == 0 || bytes < uint64_t{srcCount} * stride) return false;
        out.push_back({i, attr.store, stride});
    }
    return true;
}

std::array<uint64_t, 3> storeStampOf(const BufferStore* s) {
    if (!s) return {};
    return {s->id() ^ (s->epoch() * 0x9e3779b97f4a7c15ull), s->writes(), s->version()};
}

bool isIdentityMatrix(const Matrix& m) {
    static constexpr Matrix kIdentity = {
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 1,
    };
    for (std::size_t i = 0; i < 16; ++i) {
        if (std::abs(m[i] - kIdentity[i]) > 1e-6) return false;
    }
    return true;
}

}  // namespace

const DrawItem* Renderer::cullMainInstanceItem(const DrawItem& drawn, const Frustum& frustum, const Matrix& view,
                                               FrameJob& job, std::vector<std::pair<uint32_t, float>>& survivors,
                                               std::vector<uint32_t>& ordered) {
    if (!drawn.mainPass || drawn.transparent || drawn.indirect || drawn.boneMatrices || drawn.gpuJoints ||
        drawn.morphGeometry || !drawn.instanceMatrices || drawn.instanceCount == 0) {
        return &drawn;
    }
    const bool hasDisp = bool(drawn.positionNode || drawn.nodes->shadowPositionNode());
    const double dispMargin = drawn.material ? drawn.material->maxPositionOffset : 0.0;
    if (hasDisp && dispMargin <= 0.0 && !displacedByGeometryBox(drawn)) return &drawn;

    Vector3 localCenter;
    double lr = -1.0;
    if (!extractInstanceLocalSphere(drawn, localCenter, lr)) return &drawn;

    const uint32_t srcCount = drawn.instanceCount;
    const BufferStore* srcMatrices = drawn.instanceMatrices;
    const BufferStore* srcColors = drawn.instanceColors;
    if (srcMatrices->count() < uint64_t{srcCount} * 16) return &drawn;
    if (srcColors && srcColors->count() < uint64_t{srcCount} * 3) return &drawn;

    thread_local std::vector<CulledCustomSource> customSources;
    if (!collectCustomInstanceSources(drawn, srcCount, srcMatrices->byteLength() / 64, customSources)) return &drawn;

    const auto* matrices = reinterpret_cast<const float*>(srcMatrices->data());
    const Matrix& mw = drawn.matrixWorld;
    static constexpr Matrix kIdentity{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    const bool identityModel = mw == kIdentity;

    survivors.clear();
    survivors.reserve(srcCount);
    float minDepth = std::numeric_limits<float>::infinity();
    float maxDepth = -std::numeric_limits<float>::infinity();
    const double lx = localCenter.x, ly = localCenter.y, lz = localCenter.z;
    for (uint32_t i = 0; i < srcCount; ++i) {
        const float* m = matrices + std::size_t(i) * 16;
        double c0x, c0y, c0z, c1x, c1y, c1z, c2x, c2y, c2z, tx, ty, tz;
        if (identityModel) {
            c0x = m[0]; c0y = m[1]; c0z = m[2];
            c1x = m[4]; c1y = m[5]; c1z = m[6];
            c2x = m[8]; c2y = m[9]; c2z = m[10];
            tx = m[12]; ty = m[13]; tz = m[14];
        } else {
            c0x = mw[0] * m[0] + mw[4] * m[1] + mw[8] * m[2];
            c0y = mw[1] * m[0] + mw[5] * m[1] + mw[9] * m[2];
            c0z = mw[2] * m[0] + mw[6] * m[1] + mw[10] * m[2];
            c1x = mw[0] * m[4] + mw[4] * m[5] + mw[8] * m[6];
            c1y = mw[1] * m[4] + mw[5] * m[5] + mw[9] * m[6];
            c1z = mw[2] * m[4] + mw[6] * m[5] + mw[10] * m[6];
            c2x = mw[0] * m[8] + mw[4] * m[9] + mw[8] * m[10];
            c2y = mw[1] * m[8] + mw[5] * m[9] + mw[9] * m[10];
            c2z = mw[2] * m[8] + mw[6] * m[9] + mw[10] * m[10];
            tx = mw[0] * m[12] + mw[4] * m[13] + mw[8] * m[14] + mw[12];
            ty = mw[1] * m[12] + mw[5] * m[13] + mw[9] * m[14] + mw[13];
            tz = mw[2] * m[12] + mw[6] * m[13] + mw[10] * m[14] + mw[14];
        }
        const double cx = c0x * lx + c1x * ly + c2x * lz + tx;
        const double cy = c0y * lx + c1y * ly + c2y * lz + ty;
        const double cz = c0z * lx + c1z * ly + c2z * lz + tz;
        const double maxSq = std::max({c0x * c0x + c0y * c0y + c0z * c0z,
                                       c1x * c1x + c1y * c1y + c1z * c1z,
                                       c2x * c2x + c2y * c2y + c2z * c2z});
        if (!std::isfinite(cx + cy + cz + maxSq)) {
            survivors.emplace_back(i, 0.0f);
            continue;
        }
        const double scale = std::sqrt(maxSq);
        const double radius = (lr * scale + dispMargin * std::max(1.0, scale)) * 1.02 + 1e-3;
        if (!frustum.intersectsSphere(Sphere(Vector3(cx, cy, cz), radius))) continue;
        const float d = -static_cast<float>(view[2] * cx + view[6] * cy + view[10] * cz + view[14]);
        if (d < minDepth) minDepth = d;
        if (d > maxDepth) maxDepth = d;
        survivors.emplace_back(i, d);
    }

    auto& cache = culledInstances_[{drawn.key, srcMatrices}];
    cache.lastPlanSeen = planSerial_;
    // TR1: the same survivors keep the order they were uploaded in, so a camera turn sends no bytes; only a new
    // survivor set is sorted front to back again.
    const bool sameMembers =
        cache.srcCount == srcCount && cache.lastMembers.size() == survivors.size() &&
        std::equal(survivors.begin(), survivors.end(), cache.lastMembers.begin(),
                   [](const std::pair<uint32_t, float>& s, uint32_t member) { return s.first == member; });
    ordered.resize(survivors.size());
    if (sameMembers) {
        ordered = cache.lastIndices;
    } else if (survivors.size() > 16 && std::isfinite(minDepth) && std::isfinite(maxDepth) &&
               maxDepth > minDepth + 1e-3f) {
        std::array<uint32_t, 16> counts{};
        const float invSpan = 16.0f / (maxDepth - minDepth);
        for (const auto& [origIdx, d] : survivors) {
            (void)origIdx;
            ++counts[std::size_t(std::clamp(int((d - minDepth) * invSpan), 0, 15))];
        }
        std::array<uint32_t, 16> offsets{};
        for (int b = 1; b < 16; ++b)
            offsets[std::size_t(b)] = offsets[std::size_t(b - 1)] + counts[std::size_t(b - 1)];
        for (const auto& [origIdx, d] : survivors) {
            const int b = std::clamp(int((d - minDepth) * invSpan), 0, 15);
            ordered[offsets[std::size_t(b)]++] = origIdx;
        }
    } else {
        for (std::size_t k = 0; k < survivors.size(); ++k) ordered[k] = survivors[k].first;
    }

    const auto matStamp = storeStampOf(srcMatrices);
    const auto colStamp = storeStampOf(srcColors);
    bool customChanged = cache.customStores.size() != customSources.size() ||
                         cache.srcCustomStamps.size() != customSources.size();
    for (std::size_t k = 0; !customChanged && k < customSources.size(); ++k)
        customChanged = cache.srcCustomStamps[k] != storeStampOf(customSources[k].store);
    const bool matChanged = matStamp != cache.srcMatrixStamp;
    const bool colChanged = colStamp != cache.srcColorStamp;
    const bool sameOrder = sameMembers || (cache.lastIndices == ordered);
    const bool changed = cache.srcCount != srcCount || matChanged || colChanged || !sameOrder || customChanged;
    if (changed && !ordered.empty()) {
        const uint64_t needMat = std::max<uint64_t>(srcMatrices->count(), uint64_t{srcCount} * 16);
        const uint64_t needCol = srcColors ? std::max<uint64_t>(srcColors->count(), uint64_t{srcCount} * 3) : 0;
        const bool hasMatRanges = !matChanged || !srcMatrices->dirtyByteRanges().empty();
        const bool hasColRanges = !colChanged || (srcColors && !srcColors->dirtyByteRanges().empty());
        const auto spansCovered = [](std::span<const UpdateRange> spans, uint64_t maxBytes) {
            uint64_t sum = 0;
            for (const auto& s : spans) sum += s.count;
            return sum * 4 >= maxBytes;
        };
        const bool incremental =
            sameMembers && cache.srcCount == srcCount && sameOrder &&
            !customChanged && cache.matrices && cache.matrices->count() >= needMat &&
            cache.srcMatrixStamp[0] == matStamp[0] && !srcMatrices->dirtyAll() && hasMatRanges &&
            (!matChanged || !spansCovered(srcMatrices->dirtyByteRanges(), uint64_t{srcCount} * 16 * sizeof(float))) &&
            (!srcColors || (cache.colors && cache.colors->count() >= needCol &&
                            cache.srcColorStamp[0] == colStamp[0] && !srcColors->dirtyAll() && hasColRanges &&
                            (!colChanged || !spansCovered(srcColors->dirtyByteRanges(), uint64_t{srcCount} * 3 * sizeof(float)))));
        if (incremental) {
            std::vector<std::pair<uint64_t, uint64_t>> sortedSpans;
            const auto prepareSpans = [&](std::span<const UpdateRange> spans) {
                sortedSpans.clear();
                for (const auto& s : spans) {
                    if (s.count > 0) sortedSpans.emplace_back(s.start, s.start + s.count);
                }
                if (sortedSpans.size() <= 1) return;
                std::sort(sortedSpans.begin(), sortedSpans.end());
                std::size_t out = 0;
                for (const auto& sp : sortedSpans) {
                    if (out > 0 && sp.first <= sortedSpans[out - 1].second) {
                        sortedSpans[out - 1].second = std::max(sortedSpans[out - 1].second, sp.second);
                    } else {
                        sortedSpans[out++] = sp;
                    }
                }
                sortedSpans.resize(out);
            };
            const auto inRanges = [&](uint32_t index, uint64_t strideBytes) {
                if (sortedSpans.empty()) return false;
                const uint64_t at = uint64_t(index) * strideBytes;
                const uint64_t end = at + strideBytes;
                if (sortedSpans.size() == 1) {
                    const auto& s = sortedSpans[0];
                    return at < s.second && end > s.first;
                }
                auto it = std::upper_bound(sortedSpans.begin(), sortedSpans.end(), at,
                                           [](uint64_t val, const auto& p) { return val < p.second; });
                return it != sortedSpans.end() && it->first < end;
            };
            if (matChanged) {
                bool wroteMat = false;
                prepareSpans(srcMatrices->dirtyByteRanges());
                for (std::size_t k = 0; k < ordered.size(); ++k) {
                    if (inRanges(ordered[k], 16 * sizeof(float))) {
                        cache.matrices->write(uint64_t(k) * 16 * sizeof(float),
                                              matrices + std::size_t(ordered[k]) * 16, 16 * sizeof(float));
                        wroteMat = true;
                    }
                }
                if (wroteMat) cache.matrices->needsUpdate();
            }
            if (colChanged && srcColors) {
                bool wroteCol = false;
                const auto* srcCol = reinterpret_cast<const float*>(srcColors->data());
                prepareSpans(srcColors->dirtyByteRanges());
                for (std::size_t k = 0; k < ordered.size(); ++k) {
                    if (inRanges(ordered[k], 3 * sizeof(float))) {
                        cache.colors->write(uint64_t(k) * 3 * sizeof(float),
                                            srcCol + std::size_t(ordered[k]) * 3, 3 * sizeof(float));
                        wroteCol = true;
                    }
                }
                if (wroteCol) cache.colors->needsUpdate();
            }
        } else {
            if (!cache.matrices || cache.matrices->count() < needMat)
                cache.matrices = std::make_shared<BufferStore>(Scalar::F32, needMat);
            auto* dstMat = reinterpret_cast<float*>(cache.matrices->data());
            for (std::size_t k = 0; k < ordered.size(); ++k)
                std::memcpy(dstMat + k * 16, matrices + std::size_t(ordered[k]) * 16, 16 * sizeof(float));
            cache.matrices->needsUpdate();

            if (srcColors) {
                if (!cache.colors || cache.colors->count() < needCol)
                    cache.colors = std::make_shared<BufferStore>(Scalar::F32, needCol);
                const auto* srcCol = reinterpret_cast<const float*>(srcColors->data());
                auto* dstCol = reinterpret_cast<float*>(cache.colors->data());
                for (std::size_t k = 0; k < ordered.size(); ++k)
                    std::memcpy(dstCol + k * 3, srcCol + std::size_t(ordered[k]) * 3, 3 * sizeof(float));
                cache.colors->needsUpdate();
            } else {
                cache.colors.reset();
            }

            cache.customStores.resize(customSources.size());
            cache.srcCustomStamps.resize(customSources.size());
            for (std::size_t ci = 0; ci < customSources.size(); ++ci) {
                const auto& cs = customSources[ci];
                auto& dstStore = cache.customStores[ci];
                if (!dstStore || dstStore->scalar() != cs.store->scalar() ||
                    dstStore->byteLength() < cs.store->byteLength()) {
                    dstStore = std::make_shared<BufferStore>(cs.store->scalar(), cs.store->count());
                }
                const std::byte* srcBytes = cs.store->data();
                std::byte* dstBytes = dstStore->data();
                for (std::size_t k = 0; k < ordered.size(); ++k)
                    std::memcpy(dstBytes + k * cs.stride, srcBytes + std::size_t(ordered[k]) * cs.stride, cs.stride);
                // The compacted vertex stream draws only the survivors. Keep capacity for the next view.
                dstStore->clearUpdateRanges();
                dstStore->addUpdateRange(0, ordered.size() * cs.stride / scalarSize(dstStore->scalar()));
                dstStore->needsUpdate();
                cache.srcCustomStamps[ci] = storeStampOf(cs.store);
            }
        }
    }
    if (changed) {
        instanceClearedStores_.push_back(srcMatrices);
        if (srcColors) instanceClearedStores_.push_back(srcColors);
        cache.srcCount = srcCount;
        cache.srcMatrixStamp = matStamp;
        cache.srcColorStamp = colStamp;
        cache.lastIndices = ordered;
        cache.lastMembers.resize(survivors.size());
        for (std::size_t k = 0; k < survivors.size(); ++k) cache.lastMembers[k] = survivors[k].first;
    }

    DrawItem& culled = job.culledMainItems.emplace_back(drawn);
    culled.instanceCount = static_cast<uint32_t>(ordered.size());
    if (culled.instanceCount > 0) {
        culled.instanceMatrices = cache.matrices.get();
        job.culledStores.push_back(cache.matrices);
        if (cache.colors) {
            culled.instanceColors = cache.colors.get();
            job.culledStores.push_back(cache.colors);
        }
        if (!customSources.empty()) {
            auto& attrs = job.culledAttributes.emplace_back(*drawn.attributes);
            for (std::size_t ci = 0; ci < customSources.size(); ++ci) {
                attrs[customSources[ci].attrIndex].store = cache.customStores[ci].get();
                job.culledStores.push_back(cache.customStores[ci]);
            }
            culled.attributes = &attrs;
        }
    }
    return &culled;
}

void Renderer::coalesceDirtyRanges(std::vector<std::pair<uint64_t, uint64_t>>& ranges, std::size_t maxWrites,
                                   std::vector<uint64_t>& gapScratch) {
    if (ranges.size() <= 1) return;
    const uint64_t first = ranges.front().first;
    const uint64_t last = ranges.back().first + ranges.back().second;
    uint64_t dirtyBytes = 0;
    for (const auto& range : ranges) dirtyBytes += range.second;
    if (maxWrites <= 1 || dirtyBytes * 2 >= last - first) {
        ranges.assign(1, {first, last - first});
        return;
    }
    if (ranges.size() <= maxWrites) return;
    const std::size_t gapCount = ranges.size() - 1;
    gapScratch.resize(gapCount);
    for (std::size_t i = 0; i < gapCount; ++i)
        gapScratch[i] = ranges[i + 1].first - (ranges[i].first + ranges[i].second);
    const std::size_t mergesNeeded = ranges.size() - maxWrites;
    std::nth_element(gapScratch.begin(), gapScratch.begin() + std::ptrdiff_t(mergesNeeded - 1), gapScratch.end());
    const uint64_t threshold = gapScratch[mergesNeeded - 1];
    std::size_t strictlySmaller = 0;
    for (std::size_t i = 0; i < gapCount; ++i) {
        const uint64_t gap = ranges[i + 1].first - (ranges[i].first + ranges[i].second);
        if (gap < threshold) ++strictlySmaller;
    }
    std::size_t equalBudget = mergesNeeded - strictlySmaller;
    std::size_t write = 0;
    for (std::size_t i = 1; i < ranges.size(); ++i) {
        const uint64_t prevEnd = ranges[write].first + ranges[write].second;
        const uint64_t gap = ranges[i].first - prevEnd;
        if (gap < threshold || (gap == threshold && equalBudget > 0)) {
            if (gap == threshold) --equalBudget;
            ranges[write].second = (ranges[i].first + ranges[i].second) - ranges[write].first;
        } else {
            ranges[++write] = ranges[i];
        }
    }
    ranges.resize(write + 1);
    uint64_t mergedBytes = 0;
    for (const auto& range : ranges) mergedBytes += range.second;
    if (mergedBytes * 2 >= last - first) ranges.assign(1, {first, last - first});
}

namespace {
/** What the game calls a draw: its object's name, else that of the nearest named parent. */
std::string_view nameOf(const DrawItem& item) {
    const Object3D* object = item.shadowObject;
    while (object && object->name.empty() && object->parent) object = object->parent;
    return object ? std::string_view(object->name) : std::string_view{};
}

/** Names the shader and pipeline builds that `item` causes while this lives. */
struct BuildNamer {
    const DrawItem& item;
    explicit BuildNamer(const DrawItem& draw) : item(draw) {}
    ~BuildNamer() { if (frameWork().unnamed(FrameWork::Kind::Shader)) frameWork().name(FrameWork::Kind::Shader, nameOf(item)); }
};
}  // namespace

uint64_t Renderer::renderPrepared(std::span<const DrawItem> items, const CameraState& inputCamera,
                                  const LightState& lights, std::array<double, 4> clear,
                                  std::vector<std::shared_ptr<PipelineCompilation>>* compilation,
                                  WGPUTextureFormat outputFormat, bool defer,
                                  std::span<const DirtyPrimitive> dirtyPrimitives, bool hasDirtyTracking,
                                  uint64_t topologyVersion) {
    const double prepareStarted = meterStart(cpuMetered_);
    FrameGpuTimer::Scope timerScope(compilation ? nullptr : passTimer_.get());
    // One frame in flight per renderer: the game thread may not plan while the encode half is pending or running.
    if (!compilation && (pendingEncode_ || encoding_))
        throw std::logic_error("TN_RENDER_THREAD_BATON: a frame was planned before the previous one was encoded");
    if (!compilation && ownsPassTimer_) {
        textures_->frameUploadBytes = 0;
        textures_->frameUploadTime = {};
        textures_->allocatedUploadSlot = false;
        textures_->limitUpload = revealed_;
        frameWork().nextFrame();
    }
    if (!compilation) flushTargetEncoder();
    if (!compilation) recordDeferred(false);
    const uint64_t id = compilation ? renderId_ : ++renderId_;
    // Taken at once: a frame that throws must not leave a borrowed view armed for the next one.
    WGPUTextureView presentTarget = compilation ? nullptr : std::exchange(presentTarget_, nullptr);
    auto acquire = compilation ? std::function<WGPUTextureView()>{} : std::exchange(presentAcquire_, nullptr);
    bool incompleteInputs = false;
    const WGPUTextureFormat presentFormat = presentFormat_;
    for (const auto& target : rttTargets_) {
        auto& state = *target.state;
        state.material = state.quad->material;
        if (!state.material || !state.material->nodeMaterial)
            throw std::runtime_error("RTT quad needs a node material");
        state.material->nodes.fragmentNode = state.source;
    }
    if (!compilation && std::any_of(rttTargets_.begin(), rttTargets_.end(), [](const auto& target) {
            return target.state->material && (target.materialVersion != target.state->material->version() ||
                                              target.material != target.state->material.get());
        }))
        setPostGraph(postGraph_);
    CameraState unjitteredCamera = inputCamera;
    const bool manualView = liveTraa_ && liveTraa_->viewOffset;
    if (manualView)
        unjitteredCamera.projectionMatrix = liveTraa_->originalProjection;
    CameraState camera = unjitteredCamera;
    if (liveTraa_ && traa_ && !compilation) {
        const auto parameter = [&](const char* name) { return static_cast<float>(liveTraa_->parameters.at(name).at(0)); };
        traa_->setOptions({parameter("depthThreshold"), parameter("edgeDepthDiff"),
                           parameter("maxVelocityLength"), parameter("useSubpixelCorrection") != 0});
    }
    if (traa_ && !compilation)
        camera.projectionMatrix = traa_->begin(camera.projectionMatrix, camera.matrixWorld, camera.matrixWorldInverse,
                                               manualView ? &inputCamera.projectionMatrix : nullptr);
    if (!compilation) {
        readTraaCounts();
        const auto status = traa_ ? traa_->status() : TraaPass::Status{};
        if (traa_) {
            waste::debugAdd(waste::counters().temporalActiveFrames);
            if (!status.historyValid) waste::debugAdd(waste::counters().temporalInvalidFrames);
        }
        temporalStatus_ = {traa_ != nullptr, status.historyValid, status.frame, status.jitterX, status.jitterY,
                           traaCounts_->rejected, traaCounts_->clamped, traaCounts_->pixels, traaCounts_->frame};
    }
    const Matrix& view = camera.matrixWorldInverse;
    ++planSerial_;  // FM2: a program's frame slab is one plan old at most
    if (planSerial_ % 256 == 0) {
        std::erase_if(mirrors_, [](const auto& entry) { return entry.second.first.expired(); });
        for (auto& [key, program] : programs_)
            if (program) {
                program->variant.nodes = {};
                program->variant.positionNode = nullptr;
                program->graphsDropped = true;
            }
    }
    if (ownsPassTimer_) {
        geometry_->cache.sweep();  // GPU copies of attributes released since the last frame
        sweepTextures();    // ...and of textures that no longer exist
    }
    // A sibling replaced or released a shared map texture: this renderer's groups may bind its old view.
    // Seeing the change is not making one: bumping the count here made the siblings hand it back and
    // forth, and every renderer dropped its groups and bundles on every frame.
    if (texturesSeen_ != textures_->generation) {
        dropMapGroups();
        texturesSeen_ = textures_->generation;
    }
    diagnostics_.clear();
    if (!compilation) {  // a compile is no frame: three's deltaTime spans presented frames only
        const float now = std::chrono::duration<float>(std::chrono::steady_clock::now() - start_).count();
        frameDelta_ = frameTime_ == 0 ? 1.0f / 60.0f : std::max(0.0f, now - frameTime_);
        frameTime_ = now;
    }
    // storage(attribute) reads: each attribute's data is the storage buffer its name binds, synced
    // like a vertex buffer. A new or regrown buffer rebinds the programs' groups before any draw.
    bool storagesMoved = false;
    indirectCasters_.clear();
    for (const DrawItem& item : items) {
        if (item.indirect && item.castShadow && !virtualShadows_.empty())
            indirectCasters_.push_back(std::size_t(&item - items.data()));
        if (!item.nodeStorages) continue;
        for (const auto& [name, attribute] : *item.nodeStorages) {
            const Handle buffer = geometry_->cache.sync(*attribute->store, WGPUBufferUsage_Storage | WGPUBufferUsage_CopySrc);
            const std::pair<Handle, uint64_t> bound{buffer, attribute->store->byteLength()};
            if (const auto found = externalStorage_.find(name); found != externalStorage_.end()) {
                const Handle& was = found->second.first;
                if (was.type == buffer.type && was.context == buffer.context && was.index == buffer.index &&
                    was.generation == buffer.generation && found->second.second == bound.second)
                    continue;
            }
            setStorage(name, bound.first, bound.second);
            storagesMoved = true;
        }
    }
    if (storagesMoved && uniformCapacity_ != 0) rebuildGroups();

    WGPUCommandEncoderDescriptor encoderDesc = {};
    WGPUCommandEncoder encoder = compilation ? nullptr : wgpuDeviceCreateCommandEncoder(device_, &encoderDesc);
    WGPURenderPassColorAttachment color = {};
    if (sampleCount_ == 4) {
        color.view = msaaColorView_;
        color.resolveTarget = sceneView_;
    } else {
        color.view = sceneView_;
    }
    color.loadOp = keepColor_ ? WGPULoadOp_Load : WGPULoadOp_Clear;
    color.storeOp = WGPUStoreOp_Store;
    color.clearValue = {clear[0], clear[1], clear[2], clear[3]};
#if defined(MYSTRAL_WEBGPU_DAWN)
    color.depthSlice = WGPU_DEPTH_SLICE_UNDEFINED;
#endif
    WGPURenderPassDepthStencilAttachment depth = {};
    depth.view = sampleCount_ == 4 ? msaaDepthView_ : depthView_;
    depth.depthLoadOp = keepDepth_ ? WGPULoadOp_Load : WGPULoadOp_Clear;
    depth.depthStoreOp = WGPUStoreOp_Store;
    depth.depthClearValue = 1.0f;
    const bool timed = ownsPassTimer_ && passTimer_->active();

    const auto opaque = items.size() <= 1
        ? (items.empty() ? std::vector<std::pair<double, const DrawItem*>>{}
                         : std::vector<std::pair<double, const DrawItem*>>{{0.0, &items[0]}})
        : sortDraws(items, camera);

    double stageStarted = meterStart(cpuMetered_);
    // The light layout every lit program this frame is specialized for, in three's light order.
    // Upper case: the light casts a shadow, which a receiving mesh's program reads; a mesh that does
    // not receive shadows takes the lower-case layout, as three keys a program on receiveShadow.
    DrawCache uncachedBounds;
    std::map<std::size_t, std::vector<shadows::AtlasPage>> virtualPages;
    /** PRD-775 Phase 3: a light's AtlasPage index -> its index in the frame's GPU page entries (movers omitted). */
    std::map<std::size_t, std::vector<uint32_t>> lightPageIndex;
    const bool anyLampShadow = !compilation && !skipShadows_ && std::any_of(lights.direct.begin(), lights.direct.end(), [&](const DirectLight& l) {
        if (!l.shadow || l.kind == DirectLight::Kind::Directional) return false;
        const auto index = std::size_t(&l - lights.direct.data());
        return !virtualShadows_.count(index);
    });
    // One stamp per pass: rigs that share a skeleton read its bones once (PRD-871).
    const uint64_t planStamp = (!virtualShadows_.empty() || anyLampShadow) ? Skeleton::nextPlanStamp() : 0;
    for (auto& [i, shadow] : virtualShadows_) {
        if (compilation) continue;
        if (i >= lights.direct.size() || lights.direct[i].kind != DirectLight::Kind::Directional || !lights.direct[i].shadow)
            throw std::runtime_error("TN_VIRTUAL_SHADOW_UNSUPPORTED: requires a shadow-casting directional light");
        const uint32_t mask = lights.direct[i].shadow->layersMask;
        // FS11: one record per draw list position, sized to the frozen list and kept between frames. The two maps
        // this replaced were rebuilt from scratch every frame: a tree node allocated per caster, an insert per
        // caster into each, and two descents per draw to rebuild the states.
        auto& record = casterRecords_[i];
        // A caster whose inputs did not move keeps last frame's bounds and state (PRD-872). `play` re-derives 1,145
        // casters every frame otherwise, and 902 of them are static: the plan is a comparison for those, not a rebuild.
        auto& plan = casterPlan_[i];
        const auto& planControl = *shadow.atlas.options().control;
        const uint64_t controlEpoch = controlStamp(planControl);
        // PRD-775 Phase 2: the caster stage is a change set. A frame whose layout, control and change set all hold
        // reads no caster at all; a frame with changes updates only the casters it names (plus every active mover,
        // whose quiet count must still advance) and hands the atlas the change set instead of the whole list.
        const bool layoutHolds = topologyVersion == shadow.lastTopologyVersion && items.size() == shadow.lastItemsCount;
        const bool steadyDirtyFast = !compilation && hasDirtyTracking && shadow.atlas.seeded() &&
                                     shadow.incrementalCacheValid && layoutHolds &&
                                     controlEpoch == shadow.lastControlEpoch && planControl.lodChanged.empty() &&
                                     dirtyPrimitives.empty() && !shadow.atlas.hasActiveMovers() &&
                                     shadow.dynamicIndices.empty();
        const bool incrementalUpdate = !steadyDirtyFast && !compilation && hasDirtyTracking && shadow.atlas.seeded() &&
                                       shadow.incrementalCacheValid && controlEpoch == shadow.lastControlEpoch &&
                                       planControl.lodChanged.empty();
        const bool incrementalDirtyFast = incrementalUpdate && layoutHolds && record.size() == items.size() &&
                                          shadow.depthSlots.size() == items.size() &&
                                          shadow.receiverSlots.size() == items.size();
        shadow.emptiedScratch.clear();
        shadow.removedScratch.clear();
        shadow.changedStatesScratch.clear();
        shadow.rungChangedScratch.clear();
        auto& emptied = shadow.emptiedScratch;
        auto& removed = shadow.removedScratch;
        auto& changedStates = shadow.changedStatesScratch;
        auto& rungChanged = shadow.rungChangedScratch;
        const auto buildInputs = [&](const DrawItem& item) {
            shadows::CasterInputs inputs;
            inputs.positions = item.positions;
            inputs.positionsVersion = item.positions->version();
            inputs.instances = item.instanceMatrices;
            inputs.instanceVersion = item.instanceMatrices ? item.instanceMatrices->version() : 0;
            inputs.instanceCount = item.instanceCount;
            inputs.layers = item.layers;
            inputs.cache = item.cache;
            inputs.casts = item.castShadow;
            inputs.controlEpoch = controlEpoch;
            inputs.nodeDeformed = item.positionNode || item.nodes->shadowPositionNode() || item.morphGeometry;
            inputs.skinned = item.boneMatrices != nullptr;
            if (item.skinnedRig && item.skinnedRig->skeleton && !item.instanceMatrices)
                inputs.pose = item.skinnedRig->skeleton->poseVersion();
            return inputs;
        };
        const auto refreshCasterSlot = [&](std::size_t index, const DrawItem& item, shadows::PlannedCaster& caster) {
            const shadows::CasterInputs inputs = buildInputs(item);
            const auto& [bounds, diameter] = (item.cache ? *item.cache : uncachedBounds).virtualShadowBounds(item, planStamp);
            caster.bounds = bounds;
            caster.diameter = diameter;
            caster.casts = item.castShadow;
            caster.instanceBoxes = item.cache && item.cache->shadowInstanceBoxes.size() == item.instanceCount ? &item.cache->shadowInstanceBoxes : nullptr;
            shadows::CasterState& state = caster.state;
            state.key = item.key; state.bounds = bounds;
            state.signature = shadows::CasterSignature{item.positions->version(), inputs.instanceVersion, item.instanceCount};
            state.tracked = (item.layers & (1u << 29)) != 0;
            state.automatic = (item.layers & 1u) != 0;
            state.pinned = false;
            if (!planControl.tracked.empty() || !planControl.pinned.empty())
                for (auto* object = item.shadowObject; object; object = object->parent) {
                    state.tracked |= planControl.tracked.count(object->id()) != 0;
                    state.pinned |= planControl.pinned.count(object->id()) != 0;
                }
        };
        const auto gpuJointsBounded = [&](const DrawItem& item) {
            if (!item.gpuJoints || item.morphGeometry || item.positionNode || item.nodes->shadowPositionNode())
                return false;
            Box3 probe;
            if (item.gpuJointRigs.empty())
                return item.gpuJoints->rigWorldBox(item.gpuJointRig, planStamp, probe);
            for (const uint32_t rigIdx : item.gpuJointRigs)
                if (!item.gpuJoints->rigWorldBox(rigIdx, planStamp, probe)) return false;
            return true;
        };
        if (steadyDirtyFast) {
            shadow.atlas.updateCastersChanged({}, {}, {});
        } else if (incrementalDirtyFast) {
            shadow.incrementalMarks.resize(items.size(), 0);
            if (++shadow.incrementalMarkStamp == 0) {
                std::fill(shadow.incrementalMarks.begin(), shadow.incrementalMarks.end(), 0);
                shadow.incrementalMarkStamp = 1;
            }
            const uint32_t mark = shadow.incrementalMarkStamp;
            auto& candidateIndices = shadow.candidateIndices;
            candidateIndices.clear();
            const std::size_t want = dirtyPrimitives.size() + shadow.dynamicIndices.size() + shadow.atlas.activeMoverKeys().size();
            if (candidateIndices.capacity() < want) candidateIndices.reserve(want);
            const auto queueIndex = [&](std::size_t index) {
                if (index < items.size() && shadow.incrementalMarks[index] != mark) {
                    shadow.incrementalMarks[index] = mark;
                    candidateIndices.push_back(index);
                }
            };
            for (const DirtyPrimitive& d : dirtyPrimitives) {
                if (d.objectId == 0) continue;
                auto it = std::lower_bound(shadow.objectToIndex.begin(), shadow.objectToIndex.end(), d.objectId,
                                           [](const auto& entry, uint64_t id) { return entry.first < id; });
                for (; it != shadow.objectToIndex.end() && it->first == d.objectId; ++it) queueIndex(it->second);
            }
            for (const std::size_t idx : shadow.dynamicIndices) queueIndex(idx);
            for (const uint64_t key : shadow.atlas.activeMoverKeys()) {
                auto it = std::lower_bound(shadow.keyToIndex.begin(), shadow.keyToIndex.end(), key,
                                           [](const auto& entry, uint64_t k) { return entry.first < k; });
                for (; it != shadow.keyToIndex.end() && it->first == key; ++it) queueIndex(it->second);
            }
            for (const std::size_t index : candidateIndices) {
                const DrawItem& item = items[index];
                if ((!item.castShadow && !item.receiveShadow) || !item.positions || (item.layers & (mask | (1u << 29) | (1u << 28))) == 0) continue;
                if (item.instanceCount == 0) {
                    if (item.castShadow) emptied.push_back(item.key);
                    continue;
                }
                if (item.castShadow && shadow.atlas.options().autoDepth && !displacedByGeometryBox(item) &&
                    (item.positionNode || item.nodes->shadowPositionNode() || (item.gpuJoints && !gpuJointsBounded(item))))
                    throw std::runtime_error("TN_VIRTUAL_SHADOW_UNSUPPORTED: automatic depth for GPU-deformed casters; supply lightDistance and depthRange");
                const shadows::CasterInputs inputs = buildInputs(item);
                bool stale = false;
                shadows::PlannedCaster& caster = plan.slot(index, item.matrixWorld, inputs, stale);
                if (stale) {
                    refreshCasterSlot(index, item, caster);
                    if (shadow.depthSlots[index] < shadow.depthCastersCache.size())
                        shadow.depthCastersCache[shadow.depthSlots[index]] = caster.bounds;
                    if (shadow.receiverSlots[index] < shadow.receiversCache.size())
                        shadow.receiversCache[shadow.receiverSlots[index]] = caster.bounds;
                    if (caster.casts) {
                        record[index] = CasterRecord{caster.bounds, caster.diameter, true, caster.instanceBoxes};
                        changedStates.push_back(caster.state);
                    }
                }
            }
            shadow.atlas.updateCastersChanged(changedStates, {}, emptied);
        } else {
            record.assign(items.size(), {});
            plan.begin(items.size());
            shadow.objectToIndex.clear();
            shadow.keyToIndex.clear();
            shadow.prevCasterKeys.swap(shadow.casterKeys);
            shadow.casterKeys.clear();
            shadow.depthSlots.assign(items.size(), ~std::size_t{0});
            shadow.receiverSlots.assign(items.size(), ~std::size_t{0});
            shadow.dynamicIndices.clear();
            shadow.depthCastersCache.clear();
            shadow.receiversCache.clear();
            auto& states = shadow.statesScratch;
            states.clear();
            for (const DrawItem& item : items) {
                const auto index = std::size_t(&item - items.data());
                if ((!item.castShadow && !item.receiveShadow) || !item.positions || (item.layers & (mask | (1u << 29) | (1u << 28))) == 0) continue;
                if (item.instanceCount == 0) {
                    if (item.castShadow) emptied.push_back(item.key);
                    continue;
                }
                // Bind-pose bounds cannot fit a GPU-displaced caster without clipping its shadow.
                if (item.castShadow && shadow.atlas.options().autoDepth && !displacedByGeometryBox(item) &&
                    (item.positionNode || item.nodes->shadowPositionNode() || (item.gpuJoints && !gpuJointsBounded(item))))
                    throw std::runtime_error("TN_VIRTUAL_SHADOW_UNSUPPORTED: automatic depth for GPU-deformed casters; supply lightDistance and depthRange");
                const shadows::CasterInputs inputs = buildInputs(item);
                bool stale = false;
                shadows::PlannedCaster& caster = plan.slot(index, item.matrixWorld, inputs, stale);
                if (stale) refreshCasterSlot(index, item, caster);
                shadow.keyToIndex.emplace_back(item.key, uint32_t(index));
                if (item.shadowObject) shadow.objectToIndex.emplace_back(item.shadowObject->id(), uint32_t(index));
                const bool dynamic = item.boneMatrices != nullptr || item.morphGeometry != nullptr ||
                                     item.positionNode || item.nodes->shadowPositionNode() || item.gpuJoints ||
                                     caster.state.tracked || caster.state.pinned;
                if (dynamic) shadow.dynamicIndices.push_back(index);
                if (caster.casts) {
                    record[index] = CasterRecord{caster.bounds, caster.diameter, true, caster.instanceBoxes};
                    if (stale) changedStates.push_back(caster.state);
                    if (!incrementalUpdate) states.push_back(caster.state);
                    shadow.casterKeys.push_back(item.key);
                    const auto& lodChanged = planControl.lodChanged;
                    if (!lodChanged.empty() && item.shadowObject && lodChanged.count(item.shadowObject->id()))
                        rungChanged.push_back(caster.bounds);
                }
                shadow.depthSlots[index] = shadow.depthCastersCache.size();
                shadow.depthCastersCache.push_back(caster.bounds);
                if (item.receiveShadow) {
                    shadow.receiverSlots[index] = shadow.receiversCache.size();
                    shadow.receiversCache.push_back(caster.bounds);
                }
            }
            const auto byFirstThenSecond = [](const auto& a, const auto& b) {
                return a.first != b.first ? a.first < b.first : a.second < b.second;
            };
            std::sort(shadow.objectToIndex.begin(), shadow.objectToIndex.end(), byFirstThenSecond);
            std::sort(shadow.keyToIndex.begin(), shadow.keyToIndex.end(), byFirstThenSecond);
            std::sort(shadow.casterKeys.begin(), shadow.casterKeys.end());
            if (incrementalUpdate) {
                std::sort(emptied.begin(), emptied.end());
                std::size_t cur = 0, emp = 0;
                const std::size_t curEnd = shadow.casterKeys.size(), empEnd = emptied.size();
                for (const uint64_t prevKey : shadow.prevCasterKeys) {
                    if (!removed.empty() && removed.back() == prevKey) continue;
                    while (cur < curEnd && shadow.casterKeys[cur] < prevKey) ++cur;
                    if (cur < curEnd && shadow.casterKeys[cur] == prevKey) continue;
                    while (emp < empEnd && emptied[emp] < prevKey) ++emp;
                    if (emp < empEnd && emptied[emp] == prevKey) continue;
                    removed.push_back(prevKey);
                }
            }
            shadow.lastTopologyVersion = topologyVersion;
            shadow.lastItemsCount = items.size();
            shadow.lastControlEpoch = controlEpoch;
            shadow.incrementalCacheValid = true;
            // A full seed hands the atlas every caster; a change-set frame names only the casters it touched, and
            // the atlas advances every active mover it did not name as an unchanged still frame would.
            if (incrementalUpdate) shadow.atlas.updateCastersChanged(changedStates, removed, emptied);
            else shadow.atlas.updateCasters(states, emptied);
        }
        const auto& direction = lights.direct[i].direction;
        const Vector3 towards(direction[0], direction[1], direction[2]);
        if (!std::isfinite(towards.lengthSq()) || towards.lengthSq() == 0)
            throw std::runtime_error("TN_VIRTUAL_SHADOW_INVALID: light direction");
        const double radius = lights.direct[i].shadow->radius;
        if (!std::isfinite(radius) || radius < 0 ||
            (!lights.direct[i].shadow->sourceAngleFilter && radius + 0.5 > shadow.atlas.options().border))
            throw std::runtime_error("TN_VIRTUAL_SHADOW_UNSUPPORTED: PCF radius exceeds page guard texels");
        auto& control = *shadow.atlas.options().control;
        if (control.invalidateAll) { shadow.atlas.invalidateAll(); control.invalidateAll = false; }
        for (const auto& region : control.regions) shadow.atlas.invalidate(region);
        control.regions.clear();
        // A caster that left the scene with its chain is invalidated by updateCasters' removal pass.
        for (const Box3& bounds : rungChanged) shadow.atlas.invalidate(bounds);
        control.lodChanged.clear();
        // GPU-written indirect arguments can change even when the caster and its bounds stay
        // still. Invalidate the old footprint once more on removal or a return to direct draws.
        auto& previous = shadow.indirectBounds;
        for (const Box3& bounds : previous) shadow.atlas.invalidate(bounds);
        std::size_t count = 0;
        for (const std::size_t index : indirectCasters_) {
            if (index >= record.size() || !record[index].casts) continue;
            const auto& bounds = record[index].bounds;
            if (count == previous.size()) {
                previous.push_back(bounds);
                shadow.atlas.invalidate(bounds);
            } else if (!previous[count].equals(bounds)) {
                previous[count] = bounds;
                shadow.atlas.invalidate(bounds);
            }
            ++count;
        }
        previous.resize(count);
        {
            std::lock_guard lock(shadow.costs->mutex);
            for (const auto& [level, reading] : shadow.costs->levels) {
                if (shadow.consumedCosts[level] == reading.second) continue;
                shadow.atlas.recordCost(level, reading.first, frameDelta_);
                shadow.consumedCosts[level] = reading.second;
            }
        }

        Vector3 focus(camera.matrixWorld[12], camera.matrixWorld[13], camera.matrixWorld[14]);
        if (shadow.atlas.options().followViewFocus && !control.focus) {
            Vector3 forward(-camera.matrixWorld[8], -camera.matrixWorld[9], -camera.matrixWorld[10]); forward.normalize();
            focus = shadows::PageAtlas::viewFocus(focus, forward, camera.far, shadow.atlas.options().clipExtents.front(),
                                                  shadow.receiversCache);
        }
        virtualPages[i] = shadow.atlas.update(focus, towards, virtualCut_, shadow.depthCastersCache, frameDelta_);
        // A newly enabled sun grants one clip level per frame. Bound the wait to its
        // first rotation so a moving light or a failed allocation cannot stall presentation.
        if (switchingPost_ && !virtualPages[i].empty() && !shadow.atlas.initialized() &&
            shadow.atlas.frameNumber() < shadow.atlas.options().clipExtents.size()) incompleteInputs = true;
        shadow.atlas.appendMoverPages(virtualPages[i]);
    }

    if (!compilation) virtualCut_ = false;

    addCpuStage(CpuVirtualPages, stageStarted);
    // Box-vs-frustum test with an optional last-rejecting-plane hint for the next draw.
    const auto frustumIntersectsBox = [](const Frustum& frustum, const Box3& box, uint8_t* hint = nullptr) {
        const auto outside = [&](const Plane& plane) {
            Vector3 corner;
            corner.x = plane.normal.x > 0 ? box.max.x : box.min.x;
            corner.y = plane.normal.y > 0 ? box.max.y : box.min.y;
            corner.z = plane.normal.z > 0 ? box.max.z : box.min.z;
            return plane.distanceToPoint(corner) < 0;
        };
        // A reordered batch or a moving light can only change the test order, never the verdict.
        if (hint && outside(frustum.planes[*hint])) return false;
        for (uint8_t p = 0; p < frustum.planes.size(); ++p) {
            if (!outside(frustum.planes[p])) continue;
            if (hint) *hint = p;
            return false;
        }
        return true;
    };
    // PRD-650: a lamp's map is as fine as the finest pixel footprint over the visible receivers it
    // lights (shadows/lamp_resolution.h). A shadow.mapSize other than three's 512² is the game's override.
    std::map<std::size_t, uint32_t> lampSizes;
    std::vector<std::optional<Frustum>> spotFrustums(lights.direct.size());
    const auto boxDistanceSq = [](const Box3& box, const Vector3& point) {
        const double dx = point.x < box.min.x ? box.min.x - point.x : point.x > box.max.x ? point.x - box.max.x : 0.0;
        const double dy = point.y < box.min.y ? box.min.y - point.y : point.y > box.max.y ? point.y - box.max.y : 0.0;
        const double dz = point.z < box.min.z ? box.min.z - point.z : point.z > box.max.z ? point.z - box.max.z : 0.0;
        return dx * dx + dy * dy + dz * dz;
    };
    if (!compilation && !skipShadows_) {
        bool anyAutoLamp = false;
        for (std::size_t i = 0; i < lights.direct.size(); ++i) {
            const DirectLight& l = lights.direct[i];
            if (!l.shadow || l.kind == DirectLight::Kind::Directional || virtualShadows_.count(i)) continue;
            const DirectLight::Shadow& s = *l.shadow;
            if (s.width != 512 || s.height != 512) {
                const std::string note = "TN_LAMP_SHADOW_MAPSIZE_OVERRIDE: light " + std::to_string(l.id) + " keeps shadow.mapSize " +
                    std::to_string(s.width) + "x" + std::to_string(s.height) + " instead of its footprint size";
                if (std::find(diagnostics_.begin(), diagnostics_.end(), note) == diagnostics_.end()) diagnostics_.push_back(note);
            } else {
                anyAutoLamp = true;
            }
        }
        if (anyAutoLamp) {
            std::vector<std::size_t> autoLamps;
            std::vector<shadows::LampDemand> demands;
            // The unjittered view: a pixel's footprint does not move with the TRAA subpixel offset, and a jittered
            // frustum flips a receiver on the view's edge in and out, which reallocated the map every frame (PRD-539).
            Matrix4 view; view.elements = unjitteredCamera.matrixWorldInverse;
            Matrix4 viewProjection; viewProjection.elements = unjitteredCamera.projectionMatrix; viewProjection.multiply(view);
            Frustum cameraFrustum;
            cameraFrustum.setFromProjectionMatrix(viewProjection, CoordinateSystem::WebGPU, false);
            const auto& p = unjitteredCamera.projectionMatrix;
            const double screenRadius = std::min(1 / (inputWidth_ * std::abs(p[0])), 1 / (inputHeight_ * std::abs(p[5])));
            const WGPULimits& limits = deviceLimits();

            struct LampReceiver { Box3 box; uint32_t layers; };
            std::vector<LampReceiver> lampReceivers;
            lampReceivers.reserve(items.size());
            // A virtual page's caster record already holds this pass's world box for every draw list position, so a
            // settled receiver costs a box test here rather than a mesh lookup and a box transform of its own.
            const std::vector<CasterRecord>* const vsmRecord =
                !virtualShadows_.empty() ? &casterRecords_.begin()->second : nullptr;
            for (const DrawItem& item : items) {
                if (!item.mainPass || !item.receiveShadow) continue;
                if (vsmRecord != nullptr) {
                    const auto itemIndex = std::size_t(&item - items.data());
                    if (itemIndex < vsmRecord->size() && (*vsmRecord)[itemIndex].casts) {
                        const Box3& bounds = (*vsmRecord)[itemIndex].bounds;
                        if (!bounds.isEmpty() && std::isfinite(bounds.min.x + bounds.min.y + bounds.min.z +
                                                                bounds.max.x + bounds.max.y + bounds.max.z)) {
                            if (frustumIntersectsBox(cameraFrustum, bounds)) lampReceivers.push_back({bounds, item.layers});
                            continue;
                        }
                    }
                }
                const auto* mesh = dynamic_cast<const Mesh*>(item.shadowObject);
                if (!mesh || !mesh->geometry) continue;
                std::shared_ptr<Box3> local = mesh->geometry->boundingBox;
                if (const auto* instanced = dynamic_cast<const InstancedMesh*>(mesh)) {
                    if (!instanced->boundingBox) const_cast<InstancedMesh*>(instanced)->computeBoundingBox();
                    local = instanced->boundingBox;
                } else if (!local) {
                    mesh->geometry->computeBoundingBox();
                    local = mesh->geometry->boundingBox;
                }
                if (!local || local->isEmpty()) continue;
                Matrix4 model; model.elements = item.matrixWorld;
                Box3 box = shadows::affineTransformBox(*local, model);
                if (!frustumIntersectsBox(cameraFrustum, box)) continue;
                lampReceivers.push_back({box, item.layers});
            }

            const Vector3 eye(camera.matrixWorld[12], camera.matrixWorld[13], camera.matrixWorld[14]);
            const double p11 = -p[11], p15 = p[15];
            for (std::size_t i = 0; i < lights.direct.size(); ++i) {
                const DirectLight& l = lights.direct[i];
                if (!l.shadow || l.kind == DirectLight::Kind::Directional || virtualShadows_.count(i)) continue;
                const DirectLight::Shadow& s = *l.shadow;
                if (s.width != 512 || s.height != 512) continue;
                // A pose seen for the first time is still: a still lamp draws its first map at its still size.
                uint64_t pose = 0xcbf29ce484222325ull;
                for (double e : l.position) pose = (pose ^ std::bit_cast<uint64_t>(e)) * 0x100000001b3ull;
                for (double e : l.direction) pose = (pose ^ std::bit_cast<uint64_t>(e)) * 0x100000001b3ull;
                auto [state, seen] = lampMotion_.try_emplace(i, LampMotion{pose, int64_t(id) - shadows::kLampActiveFrames});
                if (state->second.pose != pose) state->second = {pose, int64_t(id)};
                shadows::LampDemand demand;
                demand.mobility = shadows::lampMobility(int64_t(id) - state->second.movedAt);
                demand.cube = s.cube;
                while (shadows::lampMipSize(demand.minMip) > limits.maxTextureDimension2D && demand.minMip < shadows::kLampMaxMip) ++demand.minMip;
                const Vector3 at(l.position[0], l.position[1], l.position[2]);
                const Vector3 axis = Vector3(-l.direction[0], -l.direction[1], -l.direction[2]).normalize();
                Matrix4 shadowView; shadowView.elements = s.view;
                const bool hasSpotFrustum = l.kind == DirectLight::Kind::Spot && !s.cube;
                if (hasSpotFrustum) {
                    Matrix4 sProj; sProj.elements = s.projection;
                    Matrix4 spotVP; spotVP.multiplyMatrices(sProj, shadowView);
                    spotFrustums[i].emplace();
                    spotFrustums[i]->setFromProjectionMatrix(spotVP, CoordinateSystem::WebGPU, false);
                }
                const double shadowP00 = std::abs(s.projection[0]);
                const double distSq = l.distance > 0 ? l.distance * l.distance : 0.0;
                double footprint = INFINITY;
                // ponytail: a 5³ grid and the camera's nearest point per receiver box; a depth-buffer reduction
                // (Unreal's page marking) when a big receiver's grid misses the pixels nearest the camera.
                for (const LampReceiver& rec : lampReceivers) {
                    if ((rec.layers & s.layersMask) == 0) continue;
                    if (l.distance > 0 && boxDistanceSq(rec.box, at) > distSq) continue;
                    if (hasSpotFrustum && !frustumIntersectsBox(*spotFrustums[i], rec.box)) continue;
                    shadows::accumulateLampBoxFootprint(
                        rec.box, eye, at, axis, l.kind == DirectLight::Kind::Spot, s.cube, l.distance, l.coneCos,
                        s.near, shadowP00, p11, p15, screenRadius, view, viewProjection, shadowView, footprint);
                }
                demand.footprint = std::isfinite(footprint) ? footprint : 0;
                autoLamps.push_back(i);
                demands.push_back(demand);
            }
            const auto sizes = shadows::lampMapSizes(demands);
            for (std::size_t k = 0; k < autoLamps.size(); ++k) lampSizes[autoLamps[k]] = sizes[k];
        }
    }
    const auto mapExtent = [&](std::size_t i) {
        const auto found = lampSizes.find(i);
        return found != lampSizes.end() ? std::array<uint32_t, 2>{found->second, found->second}
                                        : std::array<uint32_t, 2>{lights.direct[i].shadow->width, lights.direct[i].shadow->height};
    };
    std::string lightKinds, unshadowedKinds;
    for (std::size_t i = 0; i < lights.direct.size(); ++i) {
        const DirectLight& l = lights.direct[i];
        const bool useShadow = !skipShadows_ && l.shadow.has_value();
        if (useShadow)
            if (const char* refusal = sourceAngleFilterRefusal(*l.shadow)) throw std::runtime_error(refusal);
        const char kind = l.kind == DirectLight::Kind::Directional ? 'd' : l.kind == DirectLight::Kind::Point ? 'p' : 's';
        unshadowedKinds += kind;
        // A lamp with sourceRadiusShadowFilter reads the soft filter: 'Q' a point light, 'R' a spot light.
        const char shadowed = useShadow && l.shadow->sourceRadiusFilter ? (kind == 'p' ? 'Q' : 'R') : static_cast<char>(kind - 'a' + 'A');
        // A virtual shadow's kind counts its levels from '0', or from '8' when its source-angle filter is compiled in.
        lightKinds += useShadow && virtualShadows_.count(i) ? char((l.shadow->sourceAngleFilter ? '8' : '0') + virtualShadows_.at(i).atlas.options().clipExtents.size())
                                                           : useShadow ? shadowed : kind;
        if (useShadow && virtualShadows_.count(i)) {
            ensureVirtualShadowMap(i);
            continue;
        }
        if (!useShadow) continue;
        std::vector<ShadowMap>& maps = l.shadow->cube ? cubeShadowMaps_ : shadowMaps_;
        if (maps.size() <= i) maps.resize(i + 1);
        ShadowMap& map = maps[i];
        const auto [mapWidth, mapHeight] = mapExtent(i);
        if (map.width == mapWidth && map.height == mapHeight) continue;
        if (map.view) wgpuTextureViewRelease(map.view);
        for (WGPUTextureView& face : map.faces) {
            if (face) wgpuTextureViewRelease(face);
            face = nullptr;
        }
        if (map.texture) wgpuTextureRelease(map.texture);
        WGPUTextureDescriptor desc = {};
        desc.dimension = WGPUTextureDimension_2D;
        desc.size = {mapWidth, mapHeight, l.shadow->cube ? 6u : 1u};
        desc.format = WGPUTextureFormat_Depth24Plus;
        desc.usage = WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_TextureBinding;
        desc.mipLevelCount = 1;
        desc.sampleCount = 1;
        map.texture = wgpuDeviceCreateTexture(device_, &desc);
        map.cube = l.shadow->cube;
        if (map.cube) {
            WGPUTextureViewDescriptor view = {};
            view.format = WGPUTextureFormat_Depth24Plus;
            view.mipLevelCount = 1;
            view.dimension = WGPUTextureViewDimension_Cube;
            view.arrayLayerCount = 6;
            map.view = wgpuTextureCreateView(map.texture, &view);
            view.dimension = WGPUTextureViewDimension_2D;
            view.arrayLayerCount = 1;
            for (uint32_t face = 0; face < 6; ++face) {
                view.baseArrayLayer = face;
                map.faces[face] = wgpuTextureCreateView(map.texture, &view);
            }
        } else {
            map.view = view2d(map.texture, WGPUTextureFormat_Depth24Plus);
        }
        map.width = mapWidth;
        map.height = mapHeight;
        mapSignatures_.erase(i);  // a new texture holds no depth: its first frame draws
        mapRequests_.erase(i);
        shadowMapsChanged_ = true;
    }

    // Each skinned draw's palette, appended once to the frame's bone buffer; its draws (main and shadow)
    // read it from `boneBase`. three's skeleton.update() ran in the render database.
    // Each morphed draw's targets and influences likewise (three's morph texture, as vec4 per vertex
    // and target, the normal after the position), and its base influence: 1 for relative targets,
    // else 1 minus the influences' sum, summed in double as JS reduces them.
    for (auto& [name, storage] : storages_)
        if (name.rfind("probe_", 0) != 0 && name != "instances") storage.data.clear();
    for (const auto& [i, shadow] : virtualShadows_) {
        FrameStorage& tableStorage = storages_["vsmTable" + std::to_string(i)];
        auto& table = tableStorage.data;
        table = shadow.atlas.table();
        // PRD-775 Phase 3: the GPU page manager owns the table's page entries. An upload writes the level headers
        // before them and the mover/filter rows after, never the bytes in between.
        if (shadow.atlas.gpuManaged()) {
            tableStorage.gpuOwnedStartByte = uint64_t(shadow.atlas.options().clipExtents.size()) * 9 * 16;
            tableStorage.gpuOwnedEndByte = tableStorage.gpuOwnedStartByte + uint64_t(shadow.atlas.pageCount()) * 16;
        } else {
            tableStorage.gpuOwnedStartByte = tableStorage.gpuOwnedEndByte = 0;
        }
        const auto& filter = lights.direct[i].shadow->sourceAngleFilter;
        table.insert(table.end(), {filter ? float(std::tan((*filter)[0])) : 0.0f,
            filter ? float((*filter)[1]) : 0.0f, filter ? float((*filter)[2]) : 0.0f,
            filter ? 1.0f + float((*filter)[3]) : 0.0f});  // w > 0 is the filter; w - 1 its minimum penumbra, in pixels
        // The shadow-ray test: samples per ray (0 is off) and the ray length over the view distance.
        table.insert(table.end(), {filter ? float((*filter)[4]) : 0.0f, filter ? float((*filter)[5]) : 0.0f, 0.0f, 0.0f});
    }
    const uint64_t jointPrefix = gpuJoints_ && gpuJoints_->current() ? gpuJoints_->parents.size() * 64 : 0;
    std::vector<float>& bones = storages_["boneMatrices"].data;
    std::vector<float>& morphData = storages_["morphData"].data;
    std::vector<float>& morphInfluences = storages_["morphInfluences"].data;
    std::unordered_map<const BufferGeometry*, double> morphBases;
    std::vector<float>& instances = storages_["instances"].data;
    std::unordered_map<const DrawItem*, double> instanceBases;
    // Twenty floats per instance: its matrix, then its colour and a pad. TR1: a draw keeps its place from plan to
    // plan (instanceSlots_), so a depth reorder or a draw that leaves the view moves no other draw's bytes, and the
    // upload below sends only the bytes that changed. The storage keeps its elements between plans, so a steady
    // crowd overwrites memory it owns; the shadow rows append past instanceTop_ and the next plan cuts them off.
    if (planSerial_ % 256 == 0) {  // a place unasked for in a long time goes; when the gaps outweigh the live places, start over
        uint64_t live = 0;
        for (auto slot = instanceSlots_.begin(); slot != instanceSlots_.end();) {
            if (planSerial_ - slot->second.seen > kInstanceSlotPlans) slot = instanceSlots_.erase(slot);
            else live += (slot++)->second.count;
        }
        if (instanceTop_ > 2 * live + 20 * 1024) {
            instanceSlots_.clear(); instanceTop_ = 0;
            // The cull's records follow the places they name: a started-over storage reuses those slots, so the
            // retained rows that point at them must re-record.
            gpuCullSlotTop_ = 0; gpuCullPrevSlotEnd_ = 0; shadowGpuCullSlots_.clear(); dropBundles();
        }
    }
    std::vector<const DrawItem*> mainItems(opaque.size());
    std::vector<uint32_t> mainCapacities(opaque.size(), 0);
    for (std::size_t idx = 0; idx < opaque.size(); ++idx) mainItems[idx] = opaque[idx].second;
    if (!compilation) {
        if (!job_) job_ = std::make_unique<FrameJob>();
        job_->culledMainItems.clear();
        job_->culledStores.clear();
        job_->culledAttributes.clear();
    }
    instanceClearedStores_.clear();
    // PRD-914 Phase 3: a draw whose instances a compute pass can reject keeps its full packed store and draws its
    // survivors through an indirect record. The CPU path stays for draws the GPU cannot place (a per-instance vertex
    // attribute, a displaced draw with no bound margin) and for TN_GPU_INSTANCE_CULL=0; under TRAA it no longer runs,
    // because the persistent instance ids keep previous-frame history coherent.
    struct GpuCullLocal {
        Vector3 center{};
        Vector3 halfExtents{};
        double radius = 0, dispMargin = 0;
        bool hasBox = false;
    };
    std::vector<bool> mainGpuCulled(opaque.size(), false);
    bool anyMainGpuCulled = false;
    std::vector<GpuCullLocal> gpuCullLocals(opaque.size());
    std::vector<uint32_t> cpuCullIds;
    struct MainCpuCull {
        bool active = false;
        uint32_t offset = 0;
        uint32_t count = 0;
    };
    std::vector<MainCpuCull> mainCpuCull(opaque.size());
    const bool useGpuInstanceCull = instanceCullEnabled() && gpuInstanceCullEnabled();
    const auto gpuCullEligible = [](const DrawItem& drawn, GpuCullLocal& local, bool checkMain = true) {
        if ((checkMain && (!drawn.mainPass || drawn.transparent)) || drawn.indirect || drawn.boneMatrices ||
            drawn.gpuJoints || drawn.morphGeometry || !drawn.instanceMatrices)
            return false;  // any count culls: a batch keeps one pipeline as it streams from 0 to 1 to many (PRD-994)
        if (drawn.instanceMatrices->count() < uint64_t{drawn.instanceCount} * 16) return false;
        if (drawn.instanceColors && drawn.instanceColors->count() < uint64_t{drawn.instanceCount} * 3) return false;
        if (drawn.attributes)
            for (const DrawItem::CustomAttribute& attr : *drawn.attributes)
                if (attr.perInstance) return false;  // its own per-instance vertex stream cannot be compacted here
        const bool hasDisp = bool(drawn.positionNode || drawn.nodes->shadowPositionNode());
        local.dispMargin = drawn.material ? drawn.material->maxPositionOffset : 0.0;
        if (hasDisp && local.dispMargin <= 0.0 && !displacedByGeometryBox(drawn)) return false;
        return extractInstanceLocalBounds(drawn, local.center, local.halfExtents, local.radius, local.hasBox);
    };
    if (instanceCullEnabled()) {
        if (!compilation && planSerial_ % 256 == 0) {
            for (auto it = culledInstances_.begin(); it != culledInstances_.end();) {
                if (planSerial_ - it->second.lastPlanSeen > kInstanceSlotPlans) it = culledInstances_.erase(it);
                else ++it;
            }
        }
        bool anyInstanced = false;
        for (const auto& entry : opaque) {
            if (entry.second->instanceMatrices) {
                anyInstanced = true;
                break;
            }
        }
        if (anyInstanced) {
            Matrix4 projViewMat;
            projViewMat.elements = multiply(camera.projectionMatrix, view);
            Frustum viewFrustum;
            viewFrustum.setFromProjectionMatrix(projViewMat, CoordinateSystem::WebGPU, false);
            std::vector<std::pair<uint32_t, float>> survivorsScratch;
            std::vector<uint32_t> orderedScratch;
            for (std::size_t idx = 0; idx < opaque.size(); ++idx) {
                const DrawItem* orig = opaque[idx].second;
                if (useGpuInstanceCull && gpuCullEligible(*orig, gpuCullLocals[idx])) {
                    mainGpuCulled[idx] = true;
                    anyMainGpuCulled = true;
                    continue;
                }
                if (orig->mainPass && !orig->transparent && orig->gpuJoints && !orig->gpuJointRigs.empty() &&
                    orig->instanceMatrices && orig->instanceCount == orig->gpuJointRigs.size() &&
                    orig->instanceCount > 1 && !orig->indirect && !orig->morphGeometry && !orig->positionNode &&
                    !orig->nodes->shadowPositionNode() &&
                    (!orig->attributes || std::none_of(orig->attributes->begin(), orig->attributes->end(),
                        [](const DrawItem::CustomAttribute& a) { return a.perInstance; }))) {
                    if (compilation) {
                        mainCpuCull[idx].active = true;
                        continue;
                    }
                    std::vector<uint32_t> survivors;
                    survivors.reserve(orig->gpuJointRigs.size());
                    Box3 rigBox;
                    bool ok = true;
                    for (uint32_t n = 0; n < orig->gpuJointRigs.size(); ++n) {
                        if (!orig->gpuJoints->rigWorldBox(orig->gpuJointRigs[n], planStamp, rigBox)) {
                            ok = false;
                            break;
                        }
                        if (!std::isfinite(rigBox.min.x + rigBox.min.y + rigBox.min.z +
                                           rigBox.max.x + rigBox.max.y + rigBox.max.z) ||
                            frustumIntersectsBox(viewFrustum, rigBox)) {
                            survivors.push_back(n);
                        }
                    }
                    if (ok) {
                        mainCpuCull[idx] = {true, uint32_t(cpuCullIds.size()), uint32_t(survivors.size())};
                        cpuCullIds.insert(cpuCullIds.end(), survivors.begin(), survivors.end());
                        continue;
                    }
                }
                if (compilation || traa_) continue;
                const DrawItem* culled =
                    cullMainInstanceItem(*orig, viewFrustum, view, *job_, survivorsScratch, orderedScratch);
                if (culled != orig) {
                    mainItems[idx] = culled;
                    mainCapacities[idx] = orig->instanceCount;
                }
            }
        }
    }
    instancePlanned_.clear();
    instanceDirty_.clear();
    instanceDirectWrites_.clear();
    instanceDiffSpans_.clear();
    const bool persistentGpuScene = persistentGpuSceneEnabled();
    uint32_t instanceCopies = 0;
    std::vector<std::pair<uint64_t, uint64_t>> dirtyInstanceRanges;
    const auto packInstance = [&](const DrawItem* drawn, uint32_t reserveInstances) {
        if (!drawn->instanceMatrices) return;
        if (drawn->indirect) {  // read in place as a vertex buffer; nothing to pack
            instanceBases[drawn] = 0.0;
            return;
        }
        const uint64_t floats = uint64_t{drawn->instanceCount} * 20;
        const uint64_t slotReserve = std::max(floats, uint64_t{reserveInstances} * 20);
        const BufferStore& matrixStore = *drawn->instanceMatrices;
        const BufferStore* colorStore = drawn->instanceColors;
        InstanceSlot& slot = instanceSlots_[{matrixStore.id(), colorStore ? colorStore->id() : 0}];
        bool placed = false;
        if (slot.count < slotReserve) {  // new, or grown past its place: the last place grows in place, any other takes the end
            if (slot.count != 0 && slot.offset + slot.count == instanceTop_) {
                instanceTop_ += slotReserve - slot.count;
            } else {
                slot.offset = instanceTop_;
                instanceTop_ += slotReserve;
            }
            slot.count = slotReserve;
            placed = true;
        }
        slot.seen = planSerial_;
        instanceBases[drawn] = double(slot.offset / 4);
        // Three's rule: a store whose epoch, write count and version did not move has the bytes it had. A place that
        // moved or grew has nothing on the GPU yet, so it copies whatever its stamp says.
        const InstanceStamp stamp{matrixStore.epoch(), matrixStore.writes(), matrixStore.version(),
                                  colorStore ? colorStore->epoch() : 0, colorStore ? colorStore->writes() : 0,
                                  colorStore ? colorStore->version() : 0, drawn->instanceCount};
        instancePlanned_.emplace_back(&slot, stamp);
        if (!placed && slot.stamped && slot.stamp == stamp) return;
        const auto* matrices = reinterpret_cast<const float*>(matrixStore.data());
        const auto* colors = colorStore ? reinterpret_cast<const float*>(colorStore->data()) : nullptr;
        if (instances.size() < instanceTop_) instances.resize(instanceTop_);

        const bool incrementalEligible =
            persistentGpuScene && !placed && slot.stamped && drawn->instanceCount == slot.stamp[6] &&
            matrixStore.epoch() == slot.stamp[0] &&
            (colorStore ? colorStore->epoch() : 0) == slot.stamp[3] &&
            !matrixStore.dirtyAll() && (!colorStore || !colorStore->dirtyAll());
        if (incrementalEligible) {
            dirtyInstanceRanges.clear();
            const uint32_t instCount = drawn->instanceCount;
            const auto addByteSpans = [&](std::span<const UpdateRange> spans, uint64_t strideBytes) {
                for (const auto& s : spans) {
                    if (s.count == 0) continue;
                    const uint32_t first = static_cast<uint32_t>(std::min<uint64_t>(s.start / strideBytes, instCount));
                    const uint32_t end =
                        static_cast<uint32_t>(std::min<uint64_t>((s.start + s.count + strideBytes - 1) / strideBytes, instCount));
                    if (first < end) dirtyInstanceRanges.emplace_back(first, end);
                }
            };
            addByteSpans(matrixStore.dirtyByteRanges(), 16 * sizeof(float));
            if (colorStore) addByteSpans(colorStore->dirtyByteRanges(), 3 * sizeof(float));
            if (!dirtyInstanceRanges.empty()) {
                std::sort(dirtyInstanceRanges.begin(), dirtyInstanceRanges.end());
                std::size_t merged = 0;
                for (const auto& r : dirtyInstanceRanges) {
                    if (merged > 0 && r.first <= dirtyInstanceRanges[merged - 1].second) {
                        dirtyInstanceRanges[merged - 1].second = std::max(dirtyInstanceRanges[merged - 1].second, r.second);
                    } else {
                        dirtyInstanceRanges[merged++] = r;
                    }
                }
                dirtyInstanceRanges.resize(merged);
                for (const auto& [first, end] : dirtyInstanceRanges) {
                    float* out = instances.data() + slot.offset + uint64_t{first} * 20;
                    for (uint32_t i = first; i < end; ++i, out += 20) {
                        std::memcpy(out, matrices + i * 16, 16 * sizeof(float));
                        out[16] = colors ? colors[i * 3] : 1;
                        out[17] = colors ? colors[i * 3 + 1] : 1;
                        out[18] = colors ? colors[i * 3 + 2] : 1;
                        out[19] = 0;
                    }
                    instanceDirectWrites_.emplace_back((slot.offset + uint64_t{first} * 20) * sizeof(float),
                                                         uint64_t{end - first} * 20 * sizeof(float));
                }
                instanceClearedStores_.push_back(&matrixStore);
                if (colorStore) instanceClearedStores_.push_back(colorStore);
                slot.stamped = false;
                ++instanceCopies;
                return;
            }
        }

        float* out = instances.data() + slot.offset;
        for (uint32_t i = 0; i < drawn->instanceCount; ++i, out += 20) {
            std::memcpy(out, matrices + i * 16, 16 * sizeof(float));
            out[16] = colors ? colors[i * 3] : 1;
            out[17] = colors ? colors[i * 3 + 1] : 1;
            out[18] = colors ? colors[i * 3 + 2] : 1;
            out[19] = 0;
        }
        slot.stamped = false;  // until the upload below has gone through
        ++instanceCopies;
        if (persistentGpuScene) {
            if (placed) {
                instanceDirectWrites_.emplace_back(slot.offset * sizeof(float), floats * sizeof(float));
            } else {
                instanceDiffSpans_.emplace_back(slot.offset * sizeof(float), floats * sizeof(float));
            }
        } else {
            instanceDirty_.emplace_back(slot.offset, floats);
        }
        instanceClearedStores_.push_back(&matrixStore);
        if (colorStore) instanceClearedStores_.push_back(colorStore);
    };
    const bool anyShadowPass = !compilation && !skipShadows_ &&
                               std::any_of(lights.direct.begin(), lights.direct.end(),
                                           [](const DirectLight& l) { return bool(l.shadow); });
    for (std::size_t idx = 0; idx < opaque.size(); ++idx) {
        const DrawItem* orig = opaque[idx].second;
        const DrawItem* mainD = mainItems[idx];
        if (mainD != orig) {
            if (mainD->instanceCount > 0) packInstance(mainD, mainCapacities[idx]);
            if (anyShadowPass && orig->castShadow && orig->instanceCount > 0) packInstance(orig, 0);
        } else {
            packInstance(orig, 0);
        }
    }
    instances.resize(instanceTop_);
    // The upload consumes the update ranges, as three's does. A list that no draw empties grows with each write.
    for (const BufferStore* s : instanceClearedStores_) {
        s->clearDirtyByteRanges();
        s->clearUpdateRanges();
    }
    instanceClearedStores_.clear();
    struct Deform {
        double boneBase = 0, morphBase = 0, morphInfluenceBase = 0, morphVertexCount = 0, morphBaseInfluence = 1;
    };
    // FrameStats::paletteWrites: the palettes copied below. Bytes decide, not pointers: SkeletonUtils.clone gives each
    // primitive its own Skeleton over the same bones, and a palette batch holds a copy of each rig's matrices, so one
    // rig reaches this list four times (two primitives, main batch and shadow draw) with the same bytes. Each palette's
    // rig starts are keyed by their first matrix, so a draw reuses a batch's slot. A batch reads contiguous rigs, so
    // batches go first and only draws with the same bytes in the same order share one.
    uint32_t paletteWrites = 0;
    std::unordered_map<const DrawItem*, Deform> deforms;
    std::unordered_multimap<uint64_t, uint32_t> paletteStarts;
    const auto firstMatrixKey = [](const float* matrix) {
        uint64_t key = 14695981039346656037ull;
        for (int i = 0; i < 16; ++i) key = (key ^ std::bit_cast<uint32_t>(matrix[i])) * 1099511628211ull;
        return key;
    };
    std::unordered_map<const std::vector<float>*, double> placedPalettes;  // a palette two draws read is compared once
    bonePlacements_.clear();
    const auto placePalette = [&](const std::vector<float>& matrices, uint32_t stride, uint64_t version) {
        const auto baseOf = [&](std::size_t at) { return double(jointPrefix / 64 + at / 16); };
        if (matrices.size() < 16) return baseOf(bones.size());
        if (const auto placed = placedPalettes.find(&matrices); placed != placedPalettes.end()) return placed->second;
        const auto remember = [&](double base) { placedPalettes.emplace(&matrices, base); return base; };
        const auto [from, to] = paletteStarts.equal_range(firstMatrixKey(matrices.data()));
        for (auto start = from; start != to; ++start) {
            if (start->second + matrices.size() <= bones.size() &&
                std::memcmp(bones.data() + start->second, matrices.data(), matrices.size() * sizeof(float)) == 0)
                return remember(baseOf(start->second));
        }
        const std::size_t at = bones.size();
        const std::size_t step = stride ? std::size_t{stride} * 16 : matrices.size();
        for (std::size_t o = 0; o + 16 <= matrices.size(); o += step)
            paletteStarts.emplace(firstMatrixKey(matrices.data() + o), uint32_t(at + o));
        bonePlacements_.push_back({&matrices, version, jointPrefix + at * sizeof(float), matrices.size() * sizeof(float)});
        bones.insert(bones.end(), matrices.begin(), matrices.end());
        ++paletteWrites;
        return remember(baseOf(at));
    };
    for (const auto& [depthKey, drawn] : opaque) {
        if (drawn->boneMatrices && drawn->boneStride && !drawn->gpuJoints)
            deforms[drawn].boneBase = placePalette(*drawn->boneMatrices, drawn->boneStride, drawn->boneVersion);
    }
    std::vector<uint32_t> jointOutputs(jointPrefix ? gpuJoints_->rigs.size() : 0, UINT32_MAX);
    uint32_t jointWritten = 0;
    for (const auto& [depthKey, drawn] : opaque) {
        if (!drawn->boneMatrices && !drawn->morphGeometry) continue;
        Deform& d = deforms[drawn];
        if (drawn->boneMatrices) {
            if (drawn->gpuJoints && !drawn->gpuJointRigs.empty()) {
                if (drawn->gpuJoints != gpuJoints_ || !jointPrefix) throw std::runtime_error("TN_GPU_JOINTS: invalidated before submission");
                const uint32_t firstRig = drawn->gpuJointRigs.front();
                if (firstRig < jointOutputs.size() && jointOutputs[firstRig] != UINT32_MAX) {
                    const uint32_t base = jointOutputs[firstRig];
                    uint32_t expected = base;
                    for (uint32_t rig : drawn->gpuJointRigs) {
                        if (rig >= jointOutputs.size() || jointOutputs[rig] != expected)
                            throw std::runtime_error("TN_GPU_JOINTS: batch rig sequence mismatch");
                        expected += gpuJoints_->topology[rig].count;
                    }
                    d.boneBase = base;
                } else {
                    d.boneBase = jointWritten;
                    for (uint32_t rig : drawn->gpuJointRigs) {
                        if (rig >= jointOutputs.size() || jointOutputs[rig] != UINT32_MAX)
                            throw std::runtime_error("TN_GPU_JOINTS: duplicate or invalid batch rig");
                        jointOutputs[rig] = jointWritten;
                        jointWritten += gpuJoints_->topology[rig].count;
                    }
                    paletteWrites += uint32_t(drawn->gpuJointRigs.size());
                }
            } else if (!drawn->gpuJoints && !drawn->boneStride) {
                d.boneBase = placePalette(*drawn->boneMatrices, 0, drawn->boneVersion) + drawn->boneOffset;
            }
        }
        if (const BufferGeometry* g = drawn->morphGeometry) {
            const bool normals = !g->morphNormals.empty();
            const std::size_t vertices = g->morphPositions.front()->count();
            d.morphVertexCount = double(vertices);
            // three packs a geometry's morph texture once and reuses it (three r187 src/nodes/accessors/Morph.js:93-199
            // getEntry, a WeakMap per geometry); repacking every component every frame cost each morphed draw a
            // pass over all its targets. The pack moves with the geometry's revision and each target's writes.
            bool packed = g->morphPackedRevision_ == g->revision() &&
                          g->morphPackedAt_.size() == g->morphPositions.size() + g->morphNormals.size();
            for (std::size_t i = 0; packed && i < g->morphPositions.size(); ++i)
                packed = g->morphPackedAt_[i] == std::pair<const BufferAttribute*, uint32_t>{g->morphPositions[i].get(), g->morphPositions[i]->version()};
            for (std::size_t i = 0; packed && i < g->morphNormals.size(); ++i)
                packed = g->morphPackedAt_[g->morphPositions.size() + i] ==
                         std::pair<const BufferAttribute*, uint32_t>{g->morphNormals[i].get(), g->morphNormals[i]->version()};
            if (!packed) {
                std::vector<float>& pack = g->morphPacked_;
                pack.clear();
                pack.reserve(g->morphPositions.size() * vertices * (normals ? 8 : 4));
                for (std::size_t i = 0; i < g->morphPositions.size(); ++i) {
                    for (std::size_t j = 0; j < vertices; ++j) {
                        const BufferAttribute& p = *g->morphPositions[i];
                        pack.insert(pack.end(), {float(p.getComponent(j, 0)), float(p.getComponent(j, 1)),
                                                 float(p.getComponent(j, 2)), 0.0f});
                        if (normals) {
                            const BufferAttribute& n = *g->morphNormals.at(i);
                            pack.insert(pack.end(), {float(n.getComponent(j, 0)), float(n.getComponent(j, 1)),
                                                     float(n.getComponent(j, 2)), 0.0f});
                        }
                    }
                }
                g->morphPackedRevision_ = g->revision();
                g->morphPackedAt_.clear();
                for (const auto& target : g->morphPositions) g->morphPackedAt_.emplace_back(target.get(), target->version());
                for (const auto& target : g->morphNormals) g->morphPackedAt_.emplace_back(target.get(), target->version());
                ++morphPacks_;
            }
            // Draws of one geometry read one copy. A face at rest needs it too: the shader reads before it weighs.
            const auto [base, fresh] = morphBases.try_emplace(g, double(morphData.size() / 4));
            if (fresh) morphData.insert(morphData.end(), g->morphPacked_.begin(), g->morphPacked_.end());
            d.morphBase = base->second;
            d.morphInfluenceBase = double(morphInfluences.size());
            double sum = 0;
            for (const double influence : *drawn->morphInfluences) {
                morphInfluences.push_back(float(influence));
                sum += influence;
            }
            // One influence per target the program reads; a shorter array reads as zeros.
            for (std::size_t i = drawn->morphInfluences->size(); i < g->morphPositions.size(); ++i)
                morphInfluences.push_back(0.0f);
            d.morphBaseInfluence = g->morphTargetsRelative ? 1 : 1 - sum;
        }
    }
    for (const auto& [depthKey, drawn] : opaque) {
        if (!drawn->gpuJoints || !drawn->gpuJointRigs.empty()) continue;
        if (drawn->gpuJoints != gpuJoints_ || !jointPrefix) throw std::runtime_error("TN_GPU_JOINTS: invalidated before submission");
        const uint32_t rig = drawn->gpuJointRig;
        if (rig >= jointOutputs.size()) throw std::runtime_error("TN_GPU_JOINTS: invalid rig index");
        if (jointOutputs[rig] == UINT32_MAX) {
            jointOutputs[rig] = jointWritten;
            jointWritten += gpuJoints_->topology[rig].count;
            ++paletteWrites;
        }
        deforms[drawn].boneBase = jointOutputs[rig];
    }
    auto putSkin = [&](uint64_t v, const shader::UniformField* const* vs, const DrawItem& item) {
        const auto found = deforms.find(&item);
        if (found == deforms.end()) return;
        const Deform& d = found->second;
        if (item.boneMatrices) {
            put(frameUniforms_, v, vs[kBoneStride], std::array<double, 1>{double(item.boneStride)});
            put(frameUniforms_, v, vs[kBoneBase], std::array<double, 1>{d.boneBase});
            put(frameUniforms_, v, vs[kBindMatrix], item.bindMatrix);
            put(frameUniforms_, v, vs[kBindMatrixInverse], item.bindMatrixInverse);
        }
        put(frameUniforms_, v, vs[kMorphBase], std::array<double, 1>{d.morphBase});
        put(frameUniforms_, v, vs[kMorphInfluenceBase], std::array<double, 1>{d.morphInfluenceBase});
        put(frameUniforms_, v, vs[kMorphVertexCount], std::array<double, 1>{d.morphVertexCount});
        put(frameUniforms_, v, vs[kMorphBaseInfluence], std::array<double, 1>{d.morphBaseInfluence});
    };
    // Only a frame that draws a second pipeline depth-Equal against the colour pass asks for @invariant
    // positions: the normal pass (it shares the colour vertex stage) and TRAA's velocity pass (its own
    // vertex stage, flagged the same way below). Every other frame is compiled as three's is.
    const bool invariantPosition = (postEffects_ && (postEffects_->reads("normal") || postEffects_->reads("albedo") ||
        postEffects_->reads("emissive") || postEffects_->reads("indirectDiffuse") || postEffects_->reads("metalness") ||
        postEffects_->reads("roughness"))) || traa_;
    // PRD-888 (prepass.h): TN_PREPASS draws masked opaque draws and heavy/instanced lit solid draws depth-only first
    // (solids before masked), then shades them at depth Equal. Pure per-DrawItem eligibility guarantees live
    // frustum-culled renders match compileAsync pipeline keys identically.
    const bool prepass = prepassEnabled();
    // variantOf's inputs that refresh()'s material half does not own (see DepthRowKey).
    const auto depthRowKey = [invariantPosition](const DrawItem& item) {
        DepthRowKey k;
        k.material = item.material; k.nodes = item.nodes; k.fogNode = item.nodes->fogNode.get(); k.morph = item.morphGeometry;
        k.side = item.side; k.colorSize = item.colorSize; k.map = item.map != nullptr;
        if (item.morphGeometry) {
            k.morphTargets = uint32_t(item.morphGeometry->morphPositions.size());
            k.morphNormals = !item.morphGeometry->morphNormals.empty();
        }
        k.fog = item.fog ? item.fog->exponential() ? 2 : 1 : 0;
        k.invariantPosition = invariantPosition; k.background = item.background; k.sprite = item.sprite;
        k.receiveShadow = item.receiveShadow; k.envMap = item.envMap != nullptr;
        k.instanced = item.instanceMatrices != nullptr; k.instanceColor = item.instanceColors != nullptr;
        k.indirect = item.indirect != nullptr; k.skinned = item.boneMatrices != nullptr; k.palette = item.boneStride != 0;
        k.shadowGroup = item.shadowGroup;
        k.skinIdentityBind = item.boneMatrices != nullptr &&
            (item.shadowGroup ? item.skinIdentityBind
                              : (item.gpuJoints != nullptr ||
                                 (isIdentityMatrix(item.bindMatrix) && isIdentityMatrix(item.bindMatrixInverse))));
        return k;
    };
    auto variantOf = [invariantPosition](const DrawItem& item, bool gpuCulled = false) {
        shader::VertexVariant v;
        v.invariantPosition = invariantPosition;
        v.alphaHash = item.material && item.material->alphaHash;
        v.alphaToCoverage = item.material && item.material->alphaToCoverage;
        v.alphaTest = item.material && item.material->alphaTest > 0;
        v.background = item.background;
        v.fog = item.fog ? item.fog->exponential() ? 2 : 1 : 0;
        v.sprite = item.sprite;
        v.backSide = item.side == 1;
        v.doubleSide = item.side == 2;
        v.leafReceiver = item.receiveShadow && item.twoSidedFoliage;
        v.twoSidedFoliage = item.twoSidedFoliage;
        v.roughDiffuse = item.roughDiffuse;
        v.flatShading = item.flatShading;
        v.premultipliedAlpha = (item.blendFactors >> 54) & 1;  // Material::blendFactors: premultipliedAlpha
        v.vertexColors = item.colors ? item.colorSize : 0;
        v.instanced = item.instanceMatrices != nullptr;
        v.instanceColor = item.instanceColors != nullptr;
        v.vertexColors = item.colorSize;
        // An indirect draw's instances live where the GPU wrote them (core's cull kernel, PRD-857): bound as an
        // instance-step vertex buffer, as three binds a StorageInstancedBufferAttribute, `firstInstance` from the
        // record offsets the fetch. The packed frame copy reads the CPU store, which the GPU never writes back.
        v.instanceStorage = v.instanced && !item.indirect;
        v.skinned = item.boneMatrices != nullptr;
        v.skinnedPalette = item.boneStride != 0;
        v.skinInstanceValues = item.shadowGroup && item.boneMatrices != nullptr;
        v.skinIdentityBind = item.boneMatrices != nullptr &&
            (item.shadowGroup ? item.skinIdentityBind
                              : (item.gpuJoints != nullptr ||
                                 (isIdentityMatrix(item.bindMatrix) && isIdentityMatrix(item.bindMatrixInverse))));
        if (item.morphGeometry) {
            v.morphTargets = static_cast<uint8_t>(item.morphGeometry->morphPositions.size());
            v.morphNormals = !item.morphGeometry->morphNormals.empty();
        }
        v.positionNode = item.positionNode;
        v.nodes = *item.nodes;
        if ((item.kind == MaterialKind::Lambert || item.kind == MaterialKind::Phong) && item.material) {
            v.unlit = shader::unlitDiffuse(item.material->lights, v.nodes.lightsNode);
            // Explicit lights can still shade the surface, but setupMaterialLightings only runs for scene lighting.
            if (!item.material->lights) v.nodes.lightMapNode.reset();
            if (!item.material->lights || item.material->combine == shader::LitCombine::Unsupported)
                v.nodes.envNode.reset();
            if (v.nodes.envNode) v.combine = item.material->combine;
        }
        v.environment = item.envMap != nullptr;
        v.map = item.map != nullptr;
        v.normalMap = item.normalMap != nullptr;
        for (int k = 0; k < shader::kPbrMapCount; ++k)
            if (item.pbrMaps[k]) v.pbrMaps |= static_cast<uint16_t>(1u << k);
        // three's useClearcoat: a physical material with clearcoat > 0 builds the clearcoat layer.
        v.clearcoat = item.kind == MaterialKind::Physical && item.material && item.material->clearcoat > 0;
        // three's useAnisotropy: a physical material with anisotropy > 0 builds the anisotropic GGX.
        v.anisotropy = item.kind == MaterialKind::Physical && item.material && item.material->anisotropy > 0;
        v.mapSRGB = false;  // WGSLNodeBuilder uses GPU sRGB formats; no shader colour conversion.
        // Only a main-camera draw reads the cull's compacted ids: a shadow pass draws the full store through its own
        // view frustum, so its depth program must keep indexing `instanceIndex` directly.
        v.gpuCulled = gpuCulled && v.instanceStorage;
        return v;
    };

    // The program invalidators (PRD-...): a draw whose VertexVariant, kind and light layout are
    // unchanged reuses its record's cached Program*, exactly as three keys a material's program cache.
    const auto hashBytes = [](const void* data, std::size_t size) {
        uint64_t h = 0xcbf29ce484222325ull;  // FNV-1a: stable across runs and targets
        for (const unsigned char* p = static_cast<const unsigned char*>(data), *end = p + size; p != end; ++p)
            h = (h ^ *p) * 0x100000001b3ull;
        return h;
    };
    // An ordinary material reads the scene's lights alone; the ones after them reach only a lightsNode that lists them.
    const std::string listedKinds = lightKinds, listedUnshadowedKinds = unshadowedKinds;
    lightKinds.resize(std::min(lightKinds.size(), lights.sceneDirect));
    unshadowedKinds.resize(lightKinds.size());
    const uint64_t lightKindsKey = hashBytes(lightKinds.data(), lightKinds.size());
    const uint64_t unshadowedKindsKey = hashBytes(unshadowedKinds.data(), unshadowedKinds.size());
    const uint64_t basicLightsKey = hashBytes("", 0) ^ 0x5bf03635ull;
    // NodeMaterial.lightsNode: the kinds with every light it does not list marked excluded, then `#` and the ids it
    // lists. The ids key the program, whose frame slab then holds only their ambient and hemisphere terms.
    // ponytail: rebuilt per draw each frame; cache it on the draw when many materials carry a lightsNode.
    const auto selectiveLights = [&](const DrawItem& item) {
        const shader::graph::Node& node = item.nodes ? item.nodes->lightsNode : shader::graph::Node{};
        std::string out;
        if (!node || item.kind == MaterialKind::Basic) return out;
        std::vector<uint64_t> ids;
        for (const auto& entry : node->args)
            ids.push_back(static_cast<const Light*>(entry->object.get())->id());
        std::sort(ids.begin(), ids.end());
        ids.erase(std::unique(ids.begin(), ids.end()), ids.end());
        const auto listed = [&](uint64_t id) { return std::binary_search(ids.begin(), ids.end(), id); };
        out = item.receiveShadow ? listedKinds : listedUnshadowedKinds;
        for (std::size_t i = 0; i < lights.direct.size(); ++i)
            if (!listed(lights.direct[i].id)) out[i] = shader::LightLayout::kExcluded;
        out.resize(out.find_last_not_of(shader::LightLayout::kExcluded) + 1);  // a light that joins after them is not in the key
        out += '#';
        for (const uint64_t id : ids) out += std::to_string(id) + ',';
        return out;
    };
    const auto drawLightsKey = [&](const DrawItem& item, const std::string& selective) {
        // A receiving mesh reads its lights' shadow maps, any other the unshadowed kinds: three keys a program on
        // receiveShadow, and r187 has one shadow filter, so the map type no longer enters the key.
        return !selective.empty()                 ? hashBytes(selective.data(), selective.size())
               : item.kind == MaterialKind::Basic ? basicLightsKey
               : item.receiveShadow               ? lightKindsKey
                                                  : unshadowedKindsKey;
    };
    // The pipeline target inputs not already in the VertexVariant: side, blending, depth state and
    // the vertex layout. Equal keys mean the same pipeline, so the cached handle can be reused.
    const auto drawTargetKey = [&](const DrawItem& item, const PipelineTarget& target) {
        uint64_t h = 0xcbf29ce484222325ull;
        const auto mix = [&h](uint64_t v) { h = (h ^ v) * 0x100000001b3ull; };
        mix(item.side); mix(item.shadowSide); mix(item.blending); mix(item.blendFactors); mix(item.transparent); mix(item.depthWrite); mix(item.depthTest); mix(item.colorWrite);
        mix(item.depthBias); mix(std::bit_cast<uint32_t>(item.depthBiasSlopeScale));
        mix(item.background); mix(target.frontFace == WGPUFrontFace_CW);
        mix(static_cast<uint64_t>(item.topology));
        const bool stripIndexed = item.indices &&
            (item.topology == WGPUPrimitiveTopology_LineStrip || item.topology == WGPUPrimitiveTopology_TriangleStrip);
        mix(stripIndexed ? (item.indices->scalar() == Scalar::U32 ? 2ull : 1ull) : 0ull);
        mix(static_cast<uint64_t>(target.skinIndex));
        mix(target.instanceStepMask);
        mix(sampleCount_);
        return h;
    };

    stageStarted = meterStart(cpuMetered_);
    // Plan: each draw's program, pipeline and uniform slices, all uniforms into one CPU block.
    FrameJob compileJob;  // a compile plans pipelines only: it never touches a pending frame's job
    if (!compilation && !job_) job_ = std::make_unique<FrameJob>();
    FrameJob& job = compilation ? compileJob : *job_;
    job.plan.clear(); job.velocityPlan.clear(); job.auxPlan.clear(); job.translucentPlan.clear();
    job.zeroRangeDraws.clear();
    job.shadowPasses.clear(); job.shadowLodItems.clear();
    job.vsmDrawItems.clear();
    job.shadowGroupItems.clear(); job.shadowGroups.clear();
    job.previousBytes = {}; job.previousSeed = false; job.instancesMutated = false; job.traaSeedFrame = false;
    job.keptShadowMaps = 0; job.shadowGroupRows = 0; job.paletteWrites = paletteWrites; job.instanceCopies = instanceCopies;
    job.deformationUpserts.clear();
    const uint64_t submitEpoch = compilation ? 0 : deformationEpoch_ + 1;
    job.deformationEpoch = submitEpoch;
    job.gpuCullDraws.clear(); job.gpuCullDrawRanges.clear(); job.gpuCullTotalInstances = 0;
    job.gpuCullFrustum.fill(0.0f);
    job.gpuCullFrustumCount = 1;
    job.staticVsmPasses = 0; job.dispatchVsmCull = false; job.vsmPageDispatches.clear();
    std::vector<Planned>& plan = job.plan;
    std::vector<const DrawItem*> deferredDraws;  // no pipeline yet: they draw nothing now, but their textures load
    std::vector<Planned>& velocityPlan = job.velocityPlan;
    plan.reserve(opaque.size());
    job.deformationUpserts.reserve(opaque.size());
    // PRD-914 Phase 3: the plan entries drawn from the GPU cull's indirect records, in `job.gpuCullDraws` order.
    std::vector<std::size_t> gpuCullPlanDraws;
    // Each GPU-culled draw keeps its indirect record and its id range where its instance place lives, so a depth
    // reorder or a camera turn moves neither its record nor another draw's. Two draws that name one place take a
    // record and a range of their own for the frame.
    struct GpuCullPlace {
        uint32_t idBase = 0;              // where its surviving ids go in `gpuCullIds`
        uint32_t argsSlot = UINT32_MAX;   // its five-word record in `gpuCullArgs_`
    };
    std::vector<GpuCullPlace> gpuCullPlaces(anyMainGpuCulled ? opaque.size() : 0);
    uint32_t gpuCullSlotNext = gpuCullSlotTop_;  // the highest record index this frame needs, persistent or temporary
    uint32_t gpuCullIdCursor = 0;
    if (!compilation && anyMainGpuCulled) {
        std::vector<InstanceSlot*> slotOf(opaque.size(), nullptr);
        std::vector<std::size_t> culled;
        uint32_t persistentIdEnd = 0;
        for (std::size_t idx = 0; idx < opaque.size(); ++idx) {
            if (!mainGpuCulled[idx]) continue;
            const DrawItem& item = *mainItems[idx];
            const auto found = instanceSlots_.find({item.instanceMatrices->id(),
                                                    item.instanceColors ? item.instanceColors->id() : 0});
            InstanceSlot* slot = found == instanceSlots_.end() ? nullptr : &found->second;
            slotOf[idx] = slot;
            culled.push_back(idx);
            if (slot) {
                gpuCullPlaces[idx].idBase = uint32_t(slot->offset / 20);
                persistentIdEnd = std::max(persistentIdEnd, gpuCullPlaces[idx].idBase + item.instanceCount);
            }
        }
        for (std::size_t idx : culled) {  // a persistent record per place, given the first frame that culls it
            InstanceSlot* slot = slotOf[idx];
            if (slot && slot->gpuCullDraw == UINT32_MAX) slot->gpuCullDraw = gpuCullSlotTop_++;
        }
        uint32_t fallbackId = persistentIdEnd, tempSlot = gpuCullSlotTop_;
        std::unordered_set<const InstanceSlot*> placedId;
        std::unordered_set<uint32_t> usedSlot;
        for (std::size_t idx : culled) {
            GpuCullPlace& place = gpuCullPlaces[idx];
            InstanceSlot* slot = slotOf[idx];
            if (!slot || !placedId.insert(slot).second) {
                place.idBase = fallbackId;
                fallbackId += mainItems[idx]->instanceCount;
            }
            if (slot) place.argsSlot = slot->gpuCullDraw;
            if (place.argsSlot == UINT32_MAX || !usedSlot.insert(place.argsSlot).second)
                place.argsSlot = tempSlot++;
            gpuCullSlotNext = std::max(gpuCullSlotNext, place.argsSlot + 1);
        }
        gpuCullIdCursor = fallbackId;
    }
    const auto colourTarget = [&](const DrawItem& item, const Program& program) {
        // material.side: FrontSide culls back faces, BackSide front faces, DoubleSide none.
        const WGPUCullMode cull = item.side == 2 ? WGPUCullMode_None : item.side == 1 ? WGPUCullMode_Front : WGPUCullMode_Back;
        // three blends unless NoBlending, or NormalBlending on a material that is not transparent.
        uint32_t blendState = 0;
        const uint8_t blend = materialBlend(item.blending, item.transparent, item.blendFactors, blendState);
        PipelineTarget target{sceneFormat_, WGPUTextureFormat_Depth32Float, cull, blend,
                              item.depthWrite};
        target.blendState = blendState;
        target.colorWrite = item.colorWrite;
        target.sampleCount = sampleCount_;
        // WebGPU coverage needs a blendable colour target with alpha. RG targets have none.
        target.alphaToCoverage = sampleCount_ > 1 &&
                                 (target.color == WGPUTextureFormat_RGBA16Float || target.color == WGPUTextureFormat_RGBA8Unorm) &&
                                 item.material && item.material->alphaToCoverage;
        target.layout = program.pipelineLayout;
        if (item.background || !item.depthTest) target.depthCompare = WGPUCompareFunction_Always;
        target.depthBias = item.depthBias;
        target.depthBiasSlopeScale = item.depthBiasSlopeScale;
        target.frontFace = item.frontFace();
        target.skinIndex = skinIndexFormat(item);
        target.instanceStepMask = instanceStepMask(program.vertex, item);
        lineTopology(target, item);
        return target;
    };
    // The main draws' blocks: a stable slot per draw (PRD-754), or appended in plan order with the knob off.
    // A new slot takes a freed block of its size, else grows the arena; returns false when this frame's appended blocks
    // already sit where the arena would grow.
    const auto addSlot = [&](uint64_t slotKey, uint64_t bytes) {
        auto& free = freeSlots_[bytes];
        uint64_t at = slotArena_;
        const bool reused = !free.empty();
        if (reused) { at = free.back(); free.pop_back(); }
        else if (frameUniforms_.size() > slotArena_) return false;
        else slotArena_ += bytes;
        uniformSlots_.emplace(slotKey, UniformSlot{at, bytes, 0});
        if (frameUniforms_.size() < slotArena_) frameUniforms_.resize(slotArena_, 0);
        if (reused) std::memset(frameUniforms_.data() + at, 0, bytes);
        return true;
    };
    const bool sharedView = sharedViewEnabled();
    const bool useUniformSlots = (features().stablePasses || sharedView) && !compilation;
    if (useUniformSlots) {
        frameUniforms_.resize(slotArena_);
        ++slotFrame_;
        slotUses_.clear();
        // The slots asked for after last frame's appended blocks (a velocity block after the transparent draws') are
        // made first, before this frame appends any.
        for (const auto& [slotKey, bytes] : lateSlots_)
            if (!uniformSlots_.contains(slotKey)) addSlot(slotKey, bytes);
        lateSlots_.clear();
    } else {
        frameUniforms_.clear();
    }
    const auto uniformBlocks = [&](uint64_t slotKey, uint64_t bytes, bool zero = true) -> uint64_t {
        const auto append = [&] {
            const uint64_t at = frameUniforms_.size();
            frameUniforms_.resize(at + bytes, 0);
            return at;
        };
        if (slotKey == 0) return append();
        auto slot = uniformSlots_.find(slotKey);
        if (slot != uniformSlots_.end() && slot->second.bytes != bytes) {
            freeSlots_[slot->second.bytes].push_back(slot->second.offset);
            uniformSlots_.erase(slot);
            slot = uniformSlots_.end();
        }
        if (slot == uniformSlots_.end()) {
            if (!addSlot(slotKey, bytes)) {  // appended this frame, a slot from the next
                lateSlots_.emplace_back(slotKey, bytes);
                return append();
            }
            slot = uniformSlots_.find(slotKey);
        }
        slot->second.seen = slotFrame_;
        if (zero) std::memset(frameUniforms_.data() + slot->second.offset, 0, bytes);
        return slot->second.offset;
    };
    // FM2: the fields every draw of a frame writes the same bytes for — the light slab, the camera slots, the
    // shadow noise term, hemisphere and ambient — in a slot's own layout (v then f). A draw used to evaluate
    // them into its own slot: roughly two thirds of a lit draw's slot writes, and the reason a whole arena was
    // re-uploaded every frame. They are frame-constant, so this writes them where the caller says: once into a
    // program's slab, and no longer once per draw. `fog` stays per draw: `item.fog` is the draw's own pointer, so a
    // slab would need every draw of the program to share one.
    struct ViewSliceData {
        Matrix view{};
        Matrix projection{};
        Matrix cameraWorld{};
        Matrix cameraProjection{};
        Matrix unjitteredProjection{};
        Matrix previousProjection{};
        Matrix previousView{};
        std::array<double, 3> cameraPosition{};
        double nearPlane = 0.1, farPlane = 1000.0;
        bool selective = false;
        std::vector<uint64_t> lightSelection;
        bool isShadow = false;
    };
    std::vector<ViewSliceData> viewSlices;
    std::unordered_map<const Program*, uint32_t> selectiveViewSlices;
    uint32_t maxViewLights = uint32_t(lights.direct.size());
    const std::array<double, 3> cameraPosition{camera.matrixWorld[12], camera.matrixWorld[13], camera.matrixWorld[14]};
    if (sharedView) {
        ViewSliceData mainSlice{};
        mainSlice.view = view;
        mainSlice.projection = camera.projectionMatrix;
        mainSlice.cameraWorld = camera.matrixWorld;
        mainSlice.cameraProjection = camera.projectionMatrix;
        if (traa_) {
            mainSlice.unjitteredProjection = unjitteredCamera.projectionMatrix;
            mainSlice.previousProjection = traa_->previousProjection();
            mainSlice.previousView = traa_->previousView();
        }
        mainSlice.cameraPosition = cameraPosition;
        mainSlice.nearPlane = camera.near;
        mainSlice.farPlane = camera.far;
        viewSlices.push_back(std::move(mainSlice));
    }
    const auto putFrameConstants = [&](std::vector<uint8_t>& block, uint64_t v, uint64_t f, Program& program) {
        waste::count(waste::counters().uniformFrameConstantEvaluations);
        const auto* vs = program.vertexSlots;
        const auto* fs = program.fragmentSlots;
        put(block, v, vs[kViewMatrix], view);
        put(block, v, vs[kProjectionMatrix], camera.projectionMatrix);
        put(block, f, fs[kViewMatrix], view);  // normalWorld is derived in the fragment, as three does
        for (const auto [base, slots] : {std::pair{v, vs}, std::pair{f, fs}}) {
            put(block, base, slots[kCameraPosition], cameraPosition);  // TSL's camera accessors, either stage
            put(block, base, slots[kCameraProjectionMatrix], camera.projectionMatrix);
            put(block, base, slots[kCameraWorldMatrix], camera.matrixWorld);
            put(block, base, slots[kCameraNear], std::array<double, 1>{camera.near});
            put(block, base, slots[kCameraFar], std::array<double, 1>{camera.far});
            put(block, base, slots[kScreenSize], std::array<double, 2>{double(inputWidth_), double(inputHeight_)});  // a vertex stage projects by hand
        }
        for (std::size_t i = 0; i < lights.direct.size() && i < program.lightSlots.size(); ++i) {
            const DirectLight& l = lights.direct[i];
            const auto& slot = program.lightSlots[i];
            put(block, f, slot[kLightColor], l.color);
            put(block, f, slot[kLightDirection], rotate(view, l.direction));
            put(block, f, slot[kLightAxis], rotate(view, l.direction));
            put(block, f, slot[kLightPosition], transformPoint(view, l.position));
            put(block, f, slot[kLightDistance], std::array<double, 1>{l.distance});
            put(block, f, slot[kLightDecay], std::array<double, 1>{l.decay});
            put(block, f, slot[kLightSourceRadius], std::array<double, 1>{l.sourceRadius});
            put(block, f, slot[kLightConeCos], std::array<double, 1>{l.coneCos});
            put(block, f, slot[kLightPenumbraCos], std::array<double, 1>{l.penumbraCos});
            if (l.shadow && !skipShadows_) {
                put(block, f, slot[kLightShadowMatrix], l.shadow->matrix);
                put(block, f, slot[kLightShadowBias], std::array<double, 1>{l.shadow->bias});
                put(block, f, slot[kLightShadowNormalBias], std::array<double, 1>{l.shadow->normalBias});
                put(block, f, slot[kLightShadowRadius], std::array<double, 1>{l.shadow->radius});
                put(block, f, slot[kLightShadowMapSize],
                    std::array<double, 2>{double(mapExtent(i)[0]), double(mapExtent(i)[1])});
                put(block, f, slot[kLightShadowIntensity], std::array<double, 1>{l.shadow->intensity});
                put(block, f, slot[kLightShadowNear], std::array<double, 1>{l.shadow->near});
                put(block, f, slot[kLightShadowFar], std::array<double, 1>{l.shadow->far});
                if (const auto& soft = l.shadow->sourceRadiusFilter) {
                    put(block, f, slot[kLightShadowSourceRadius],
                        std::array<double, 4>{(*soft)[0], l.shadow->tanHalfFov, (*soft)[1], (*soft)[2]});
                    put(block, f, slot[kLightShadowPenumbraScale], std::array<double, 1>{(*soft)[3]});
                }
            }
        }
        put(block, f, fs[kShadowNoiseFrame], std::array<double, 1>{shadowNoiseFrame()});
        put(block, f, fs[kViewMipBias], std::array<double, 1>{viewMipBias()});
        put(block, f, fs[kHemisphereDirection], lights.hemisphereUp);  // world space: it meets normalWorld
        if (!program.selective) {
            put(block, f, fs[kHemisphereSky], lights.hemisphereSky);
            put(block, f, fs[kHemisphereGround], lights.hemisphereGround);
            put(block, f, fs[kAmbient], lights.ambient);
            return;
        }
        // A lightsNode program: only the ambient and hemisphere lights it lists (the slab starts zeroed).
        const auto& ids = program.lightSelection;
        const auto listed = [&](uint64_t id) { return std::find(ids.begin(), ids.end(), id) != ids.end(); };
        std::array<double, 3> ambient{0, 0, 0};
        for (const auto& [id, term] : lights.ambients)
            if (listed(id)) for (int c = 0; c < 3; ++c) ambient[c] += term[c];
        put(block, f, fs[kAmbient], ambient);
        for (const auto& hemisphere : lights.hemispheres) {
            if (!listed(hemisphere.id)) continue;
            put(block, f, fs[kHemisphereSky], hemisphere.sky);
            put(block, f, fs[kHemisphereGround], hemisphere.ground);
            put(block, f, fs[kHemisphereDirection], hemisphere.up);
            break;
        }
    };
    // PRD-913 Phase 1 (debug only): the bytes each draw's slot copies from its program's frame slab, and what those
    // copies cost. The clock is read only under `tnDebug`; a frame's copies are summed and counted once after the plan.
    const bool slabCopyTimed = waste::debugEnabled().load(std::memory_order_relaxed);
    uint64_t slabCopyNanos = 0, slabCopyBytes = 0;
    // The post targets besides colour and velocity: three's MRT `normal` (GTAO, denoise, SSR), metalness/roughness
    // (SSR), `diffuseColor` albedo (GTAO's indirect occlusion) and emissive (SSGI). Like Unreal's base pass writing its
    // GBuffer (PRD-740), one pass over the opaque lit draws writes every target the post graph reads, each at its own
    // colour attachment: each draw's own vertex stage (skinning, morphs, instancing and position nodes included, so
    // the depth matches the colour pass exactly) with a fragment of one output per target, depth-tested Equal against
    // the colour pass's depth. A draw the pass cannot write (unlit, transparent, sprite) leaves every target cleared
    // there: the effects read a depth-derived normal, no surface, no albedo and no emission. An alpha-tested draw writes
    // its targets where its fragment survives, as three's MRT and Unreal's masked base pass do: its own fragment
    // discards, so the cut holds at 4x too, where the depth test alone would let it through.
    const bool normalPass = postEffects_ && postEffects_->reads("normal");
    const bool materialPass = postEffects_ && (postEffects_->reads("metalness") || postEffects_->reads("roughness"));
    const bool albedoPass = postEffects_ && postEffects_->reads("albedo");
    const bool emissivePass = postEffects_ && postEffects_->reads("emissive");
    const bool indirectPass = postEffects_ && postEffects_->reads("indirectDiffuse");
    // The target feeds a post pass: with no post graph there is nothing to bind it to, and the frame keeps its own
    // colour alone. The graph asks for it by name (collectPostSources), in a pass or in the output program.
    const bool translucentPass =
        postEffects_ && (translucentRequested_ || postEffects_->reads("translucent"));
    const uint8_t auxMask = uint8_t((normalPass ? kAuxNormal : 0) | (materialPass ? kAuxMaterial : 0) |
                                    (albedoPass ? kAuxAlbedo : 0) | (emissivePass ? kAuxEmissive : 0) |
                                    (indirectPass ? kAuxIndirect : 0));
    // A material's own mrt() slots (three's custom MRT outputs): the frame's union, in name order so the pass's
    // attachments and every fragment's outputs agree from one frame to the next. A slot the material names is a
    // further colour target; one it does not name is zero there, which keeps every pipeline of the pass equal.
    std::vector<std::string> mrtSlots;
    for (std::size_t i = 0; i < opaque.size(); ++i) {
        const DrawItem& item = *mainItems[i];
        if (!item.nodes) continue;
        for (const auto& slot : item.nodes->mrt) {
            const shader::Type type = slot.node ? slot.node->type : shader::Type{};
            if (!slot.node || type.scalar != shader::Type::Scalar::F32 || type.isMatrix() || type.rows > 4)
                throw std::runtime_error("TN_NATIVE_MRT_UNSUPPORTED: slot '" + slot.name + "' writes " +
                                         type.name() + ", not a float or float vector");
            if (std::find(mrtSlots.begin(), mrtSlots.end(), slot.name) == mrtSlots.end()) mrtSlots.push_back(slot.name);
        }
    }
    std::sort(mrtSlots.begin(), mrtSlots.end());
    // PRD-914 + PRD-978: the main pass can hold the post targets itself beside `color` (both 1x and 4x MSAA, when
    // attachment count and aligned bytes per sample fit the device's WebGPU limits), so the frame draws once instead of
    // paying a separate aux geometry pass. `mainAuxKey` is the layout the main bundles were recorded for.
    const std::size_t namedTargets = std::size_t(std::popcount(auxMask));
    const std::size_t auxTotal = namedTargets + mrtSlots.size();
    const auto attachmentLayout = [](WGPUTextureFormat fmt) -> std::pair<uint32_t, uint32_t> {
        switch (fmt) {
        case WGPUTextureFormat_RG8Unorm: return {2u, 1u};
        case WGPUTextureFormat_RGBA16Float: return {8u, 2u};
        case WGPUTextureFormat_RGBA32Float: return {16u, 4u};
        default: return {4u, 4u};
        }
    };
    uint32_t bytesPerSample = attachmentLayout(sceneFormat_).first;
    const auto addAttachmentBytes = [&](WGPUTextureFormat fmt) {
        const auto [size, align] = attachmentLayout(fmt);
        bytesPerSample = ((bytesPerSample + align - 1u) / align) * align + size;
    };
    for (const uint8_t bit : {kAuxNormal, kAuxMaterial, kAuxAlbedo, kAuxEmissive, kAuxIndirect}) {
        if (auxMask & bit)
            addAttachmentBytes(bit == kAuxMaterial ? WGPUTextureFormat_RG8Unorm : WGPUTextureFormat_RGBA16Float);
    }
    for (std::size_t slot = 0; slot < mrtSlots.size(); ++slot) addAttachmentBytes(WGPUTextureFormat_RGBA16Float);
    const WGPULimits& limits = deviceLimits();
    const std::size_t maxAttachments = limits.maxColorAttachments > 0
        ? std::min<std::size_t>(kMaxColourTargets, limits.maxColorAttachments)
        : kMaxColourTargets;
    const uint32_t maxBytesPerSample = limits.maxColorAttachmentBytesPerSample > 0
        ? limits.maxColorAttachmentBytesPerSample
        : 32u;
    const bool unifiedAux = unifiedAuxEnabled() && (sampleCount_ == 1 || sampleCount_ == 4) && auxTotal > 0 &&
        (1 + auxTotal <= maxAttachments) && bytesPerSample <= maxBytesPerSample &&
        (sampleCount_ == 1 || 1 + auxTotal <= maxResolvedColours());
    uint64_t mainAuxKey = 0;
    if (unifiedAux) {
        mainAuxKey = hashBytes(&auxMask, sizeof(auxMask)) ^ 0x9e3779b97f4a7c15ull;
        for (const std::string& slotName : mrtSlots) {
            mainAuxKey = (mainAuxKey * 0x100000001b3ull) ^ hashBytes(slotName.data(), slotName.size());
        }
        if (mainAuxKey == 0) mainAuxKey = 1;
    }
    job.unifiedAux = unifiedAux;
    job.unifiedAuxMask = unifiedAux ? auxMask : 0;
    job.unifiedAuxMrt = unifiedAux ? mrtSlots : std::vector<std::string>{};
    job.mainAuxKey = mainAuxKey;
    job.auxMask = unifiedAux ? 0 : auxMask;
    job.auxMrt = unifiedAux ? std::vector<std::string>{} : mrtSlots;
    for (std::size_t opaqueIdx = 0; opaqueIdx < opaque.size(); ++opaqueIdx) {
        const DrawItem* planItem = mainItems[opaqueIdx];
        if (!planItem->mainPass) continue;
        const bool isMainCpuCulled = !compilation && mainCpuCull[opaqueIdx].active;
        if (isMainCpuCulled) {
            if (mainCpuCull[opaqueIdx].count == 0) continue;
            DrawItem& cut = job.culledMainItems.emplace_back(*planItem);
            cut.instanceCount = mainCpuCull[opaqueIdx].count;
            instanceBases[&cut] = instanceBases.at(planItem);
            if (const auto dit = deforms.find(planItem); dit != deforms.end()) deforms[&cut] = dit->second;
            planItem = &cut;
        }
        const DrawItem& item = *planItem;
        shader::VertexVariant variant = variantOf(item, mainGpuCulled[opaqueIdx] || mainCpuCull[opaqueIdx].active);
        const std::string selective = selectiveLights(item);
        const uint64_t lightsKey = drawLightsKey(item, selective);
        DrawCache* cache = item.cache;
        Program* built = nullptr;
        if (cache && cache->program && cache->kind == item.kind && cache->lightsKey == lightsKey &&
            cache->variant == variant) {
            built = static_cast<Program*>(cache->program);
        } else {
            const uint64_t lateBefore = lateProgramBuilds_;
            const BuildNamer namer(item);
            built = this->program(item.kind, variant,
                                  !selective.empty()               ? selective
                                  : item.kind == MaterialKind::Basic ? ""
                                  : item.receiveShadow            ? lightKinds
                                                                  : unshadowedKinds);
            // Debug runs name the object behind a late program, so prewarm can cover it.
            if (lateProgramBuilds_ != lateBefore && waste::debugEnabled().load(std::memory_order_relaxed))
                std::fprintf(stdout, "TN_PROGRAM_LATE_DRAW object=%s parent=%s count=%u visible=%d\n",
                             item.shadowObject ? item.shadowObject->name.c_str() : "?",
                             item.shadowObject && item.shadowObject->parent ? item.shadowObject->parent->name.c_str() : "?",
                             static_cast<unsigned>(item.instanceCount),
                             item.shadowObject ? int(item.shadowObject->visible()) : -1);
            if (!built) continue;
            if (cache) {
                // The shadow pass caches its depth program on this record with `gpuCulled` clear, so a main variant
                // that differs only by the cull keeps it; a variant that moved anywhere else drops it.
                shader::VertexVariant was = variant;
                was.gpuCulled = cache->variant.gpuCulled;
                const bool depthMoved = !(cache->variant == was);
                cache->kind = item.kind; cache->variant = variant; cache->lightsKey = lightsKey;
                cache->program = built; cache->pipeline = nullptr; cache->targetKey = 0;
                if (depthMoved) {
                    cache->depth.program = nullptr; cache->depth.pipeline = nullptr;
                    cache->spotGpuDepth.program = nullptr; cache->spotGpuDepth.pipeline = nullptr;
                }
                cache->auxPipeline = nullptr; cache->auxTargetKey = 0;
                cache->translucentPipeline = nullptr; cache->translucentTargetKey = 0;
            }
        }
        Program& program = *built;
        if (std::exchange(program.graphsDropped, false)) {
            program.variant.nodes = variant.nodes;
            program.variant.nodes.lightsNode = nullptr;
            program.variant.positionNode = variant.positionNode;
        }
        if (!compilation && revealed_ && item.instanceCount == 0) continue;
        const bool lit = item.kind != MaterialKind::Basic;
        if (!item.positions || (lit && !item.normals && !item.flatShading) || !item.material) continue;
        PipelineTarget target = colourTarget(item, program);
        // PRD-914: the unified base pass keeps `color` at location 0 and adds the post targets after it, so one draw
        // writes the scene and its GBuffer. A draw that writes no named target (unlit, transparent without its own
        // slot, sprite) masks them: its colour still draws, the targets keep the opaque values behind it.
        const shader::StageModule* mainFragment = &program.fragment;
        if (unifiedAux) {
            size_t auxSlot = 0;
            for (const uint8_t bit : {kAuxNormal, kAuxMaterial, kAuxAlbedo, kAuxEmissive, kAuxIndirect}) {
                if (auxMask & bit)
                    target.moreColors[auxSlot++] = bit == kAuxMaterial ? WGPUTextureFormat_RG8Unorm
                                                                       : WGPUTextureFormat_RGBA16Float;
            }
            for (; auxSlot < auxTotal; ++auxSlot) target.moreColors[auxSlot] = WGPUTextureFormat_RGBA16Float;
            target.materialColorWrite = item.colorWrite;
            const bool custom = !mrtSlots.empty() && item.nodes &&
                std::any_of(item.nodes->mrt.begin(), item.nodes->mrt.end(), [&](const shader::MrtOutput& slot) {
                    return std::binary_search(mrtSlots.begin(), mrtSlots.end(), slot.name);
                });
            const bool customOnly = item.transparent || item.sprite || item.kind == MaterialKind::Basic;
            if (item.background || (customOnly && !custom)) {
                target.moreWrites = 0;
                // The fragment still writes `color` at location 0; the zeroed targets stay masked, and a builder that
                // refuses leaves the program's own fragment, safe for the same reason.
                if (const shader::StageModule* zFrag = basePassAuxFragment(program, auxMask, mrtSlots, true)) mainFragment = zFrag;
                if (customOnly && !custom && !item.background && item.kind != MaterialKind::Basic && normalPass) {
                    const std::string reason = item.transparent ? "transparent" : "sprite";
                    const std::string note = "TN_POST_NORMAL_SKIPPED: " + reason + " draws write no normal (depth-derived there)";
                    if (std::find(diagnostics_.begin(), diagnostics_.end(), note) == diagnostics_.end()) diagnostics_.push_back(note);
                }
            } else {
                // A custom-only draw masks the named attachments and writes its own slots; `color` stays written.
                if (customOnly) target.moreWrites = namedTargets < 8 ? uint8_t(0xffu << namedTargets) : uint8_t(0);
                else target.moreWrites = 0xff;
                if (const shader::StageModule* unifiedFrag = basePassAuxFragment(program, auxMask, mrtSlots, customOnly)) {
                    mainFragment = unifiedFrag;
                } else {
                    const std::string note = "TN_POST_AUX_SKIPPED: a draw's program has no post-target fragment on its own layout";
                    if (std::find(diagnostics_.begin(), diagnostics_.end(), note) == diagnostics_.end()) diagnostics_.push_back(note);
                    target.moreWrites = 0;
                }
            }
        }
        // PRD-888: the depth-only prepass pipeline (every colour channel masked, the same cull, bias, face and samples),
        // then the shipped program at Equal with no depth write. Its discards stay: they cost nothing once early depth
        // rejects the hidden fragments, and a fragment without them, or an @invariant position the shipped draw lacks,
        // changed up to 41 k pixels of the forest's overview where this pair changed none. Both pipelines run the one
        // vertex stage, so the Equal test meets the depth the prepass wrote.
        const bool solidCandidate = prepass && prepassSolidEligible(item);
        const bool maskedCandidate = prepass && prepassMaskedEligible(item);
        const bool equalDraw = (solidCandidate || maskedCandidate) && prepassFragment(program) != nullptr;
        const PipelineTarget depthOnly = equalDraw ? prepassTargets(target) : PipelineTarget{};
        if (compilation) {
            compilation->push_back(pipelines_->getAsync(program.vertex, mainFragment, target));
            if (equalDraw) compilation->push_back(pipelines_->getAsync(program.vertex, prepassFragment(program), depthOnly));
            if (sendsGeometry_) {
                const auto send = [&](BufferStore& store, WGPUBufferUsage usage) {
                    if (pacesGeometry_) geometry_->cache.queue(store, usage);
                    else geometry_->cache.sync(store, usage, true);
                };
                if (item.indices) send(*item.indices, WGPUBufferUsage_Index);
                for (const auto& attribute : program.vertex.attributes)
                    if (BufferStore* source = vertexSourceOf(item, attribute)) send(*source, WGPUBufferUsage_Vertex);
            }
            plan.push_back({&item, &program, nullptr, 0, 0});
            continue;
        }
        const uint64_t targetKey = drawTargetKey(item, target) ^ (mainAuxKey * 0x9e3779b97f4a7c15ull);
        WGPURenderPipeline pipeline;
        if (cache && cache->pipeline && cache->targetKey == targetKey && cache->prepass == equalDraw) {
            pipeline = static_cast<WGPURenderPipeline>(cache->pipeline);
        } else {
            bool deferred = false;
            const BuildNamer namer(item);
            pipeline = deferUncompiled_ ? pipelines_->getOrDefer(program.vertex, mainFragment, target, deferred)
                                        : pipelines_->get(program.vertex, mainFragment, target);
            if (deferred) { incompleteInputs = true; deferredDraws.push_back(&item); continue; }
            if (!pipeline) throw std::runtime_error("TN_NATIVE_PIPELINE_REFUSED: material program");
            if (cache) { cache->targetKey = targetKey; cache->pipeline = pipeline; cache->prepass = equalDraw; cache->prepassPipeline = nullptr; }
        }
        WGPURenderPipeline prepassPipeline = nullptr;
        if (equalDraw) {
            if (cache && cache->prepassPipeline) {
                prepassPipeline = static_cast<WGPURenderPipeline>(cache->prepassPipeline);
            } else {
                bool deferred = false;
                const shader::StageModule* depthFragment = prepassFragment(program);
                prepassPipeline = deferUncompiled_ ? pipelines_->getOrDefer(program.vertex, depthFragment, depthOnly, deferred)
                                                   : pipelines_->get(program.vertex, depthFragment, depthOnly);
                if (deferred) { incompleteInputs = true; deferredDraws.push_back(&item); continue; }  // Equal needs its prepass
                if (!prepassPipeline) throw std::runtime_error("TN_NATIVE_PIPELINE_REFUSED: masked depth prepass");
                if (cache) cache->prepassPipeline = prepassPipeline;
            }
        }
        if (item.instanceCount == 0) continue;  // World cells prewarm empty batches before reveal without drawing them.
        // Revert harmful transparent slotting if not needed, keep existing behaviour:
        // A transparent draw records in the tail bundle, which re-records on change anyway: its blocks are appended, so the
        // slots of draws out of view (a batch and its unbatched members) do not grow every frame's upload.
        const uint64_t slotKey = useUniformSlots && item.key && !item.transparent
                                     ? item.key * 0x9e3779b97f4a7c15ull + slotUses_[item.key]++
                                     : 0;
        const uint64_t slotBytes = aligned(program.vertex.uniformBlockSize) + aligned(program.fragment.uniformBlockSize);
        uint32_t viewSliceIdx = 0;
        if (sharedView) {
            maxViewLights = std::max(maxViewLights, program.viewLightCount);
            if (program.selective) {
                const auto [it, inserted] = selectiveViewSlices.emplace(&program, uint32_t(viewSlices.size()));
                if (inserted) {
                    ViewSliceData sel = viewSlices[0];
                    sel.selective = true;
                    sel.lightSelection = program.lightSelection;
                    viewSlices.push_back(std::move(sel));
                }
                viewSliceIdx = it->second;
            }
        } else if (program.frameSlabSerial != planSerial_) {  // once per program per frame, not once per draw
            program.frameSlab.assign(slotBytes, 0);
            putFrameConstants(program.frameSlab, 0, aligned(program.vertex.uniformBlockSize), program);
            program.frameSlabSerial = planSerial_;
        }
        const uint64_t v = uniformBlocks(slotKey, slotBytes, false);
        const uint64_t f = v + aligned(program.vertex.uniformBlockSize);
        const auto* vs = program.vertexSlots;
        const auto* fs = program.fragmentSlots;
        if (!sharedView) {
            const auto slabCopyStart = slabCopyTimed ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
            std::memcpy(frameUniforms_.data() + v, program.frameSlab.data(), slotBytes);
            if (slabCopyTimed) {
                slabCopyNanos += static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::nanoseconds>(
                    std::chrono::steady_clock::now() - slabCopyStart).count());
                slabCopyBytes += slotBytes;
            }
        }
        put(frameUniforms_, v, vs[kModelMatrix], item.matrixWorld);
        if (item.instanceMatrices) put(frameUniforms_, v, vs[kInstanceBase], std::array<double, 1>{instanceBases.at(&item)});
        if (!sharedView) put(frameUniforms_, v, vs[kNormalMatrix], normalMatrix(multiply(view, item.matrixWorld)));
        putSkin(v, vs, item);
        const shader::StandardMaterial& m = *item.material;
        put(frameUniforms_, f, fs[kDiffuse], std::array<double, 4>{m.color[0], m.color[1], m.color[2], m.opacity});
        put(frameUniforms_, f, fs[kModelMatrix], item.matrixWorld);
        // three's modelNormalMatrix (transformNormalToView), only for a program that reads it.
        const bool modelNormal = vs[kModelNormalMatrix] || fs[kModelNormalMatrix];
        const std::array<double, 9> modelNormalMatrix = modelNormal ? normalMatrix(item.matrixWorld) : std::array<double, 9>{};
        if (modelNormal) {
            put(frameUniforms_, v, vs[kModelNormalMatrix], modelNormalMatrix);
            put(frameUniforms_, f, fs[kModelNormalMatrix], modelNormalMatrix);
        }
        put(frameUniforms_, f, fs[kAlphaTest], std::array<double, 1>{m.alphaTest});
        // Three.js leaves coverage alpha available to the multisample state.
        put(frameUniforms_, f, fs[kOpaque],
            std::array<double, 1>{!item.transparent && item.blending == 1 && !m.alphaToCoverage ? 1.0 : 0.0});
        put(frameUniforms_, f, fs[kRoughness], std::array<double, 1>{m.roughness});
        put(frameUniforms_, f, fs[kMetalness], std::array<double, 1>{m.metalness});
        put(frameUniforms_, f, fs[kEmissive],
            std::array<double, 3>{m.emissive[0] * m.emissiveIntensity, m.emissive[1] * m.emissiveIntensity,
                                  m.emissive[2] * m.emissiveIntensity});
        put(frameUniforms_, f, fs[kSpecular], std::array<double, 3>{m.specular[0], m.specular[1], m.specular[2]});
        put(frameUniforms_, f, fs[kShininess], std::array<double, 1>{m.shininess});
        put(frameUniforms_, f, fs[kReflectivity], std::array<double, 1>{m.reflectivity});
        put(frameUniforms_, f, fs[kIor], std::array<double, 1>{m.ior});
        put(frameUniforms_, f, fs[kSpecularIntensity], std::array<double, 1>{m.specularIntensity});
        put(frameUniforms_, f, fs[kSpecularColor], std::array<double, 3>{m.specularColor[0], m.specularColor[1], m.specularColor[2]});
        put(frameUniforms_, f, fs[kSubsurfaceColor], std::array<double, 3>{m.subsurfaceColor[0], m.subsurfaceColor[1], m.subsurfaceColor[2]});
        put(frameUniforms_, f, fs[kClearcoat], std::array<double, 1>{m.clearcoat});
        put(frameUniforms_, f, fs[kClearcoatRoughness], std::array<double, 1>{m.clearcoatRoughness});
        put(frameUniforms_, f, fs[kClearcoatNormalScale], std::array<double, 2>{m.clearcoatNormalScale[0], m.clearcoatNormalScale[1]});
        // materialAnisotropyVector (MaterialNode.js:829-839): anisotropy * (cos rotation, sin rotation).
        put(frameUniforms_, f, fs[kAnisotropyVector],
            std::array<double, 2>{m.anisotropy * std::cos(m.anisotropyRotation), m.anisotropy * std::sin(m.anisotropyRotation)});
        put(frameUniforms_, f, fs[kBumpScale], std::array<double, 1>{m.bumpScale});
        if (item.background) put(frameUniforms_, f, fs[kBackgroundRotation], item.backgroundRotation);
        if (item.fog) {
            const auto& fog = *item.fog;
            put(frameUniforms_, f, fs[kFogColor], std::array<double, 3>{fog.color.r, fog.color.g, fog.color.b});
            put(frameUniforms_, f, fs[kFogNear], std::array<double, 1>{fog.near});
            put(frameUniforms_, f, fs[kFogFar], std::array<double, 1>{fog.far});
            put(frameUniforms_, f, fs[kFogDensity], std::array<double, 1>{fog.density});
        }
        if (item.map) put(frameUniforms_, f, fs[kUvTransform], uvTransformOf(*item.map));
        for (int k = 0; k < shader::kPbrMapCount; ++k)
            if (item.pbrMaps[k]) put(frameUniforms_, f, fs[kRoughnessMapUvTransform + k], uvTransformOf(*item.pbrMaps[k]));
        if (item.pbrMaps[shader::kAoMap]) put(frameUniforms_, f, fs[kAoMapIntensity], std::array<double, 1>{item.aoMapIntensity});
        if (item.normalMap) {
            put(frameUniforms_, f, fs[kNormalScale], std::array<double, 2>{item.normalScaleX, item.normalScaleY});
            put(frameUniforms_, f, fs[kNormalUvTransform], uvTransformOf(*item.normalMap));
        }
        if (item.envMap) {
            const EnvironmentGpu& env = environment(*item.envMap);
            put(frameUniforms_, f, fs[kEnvRotation], item.envRotation);
            put(frameUniforms_, f, fs[kEnvMapMaxMip], std::array<double, 1>{double(env.maxLod)});
        }
        // three's materialEnvIntensity (MaterialProperties.js:23) is material.envMapIntensity when the material
        // carries an envMap, else scene.environmentIntensity, and a plain MaterialNode.envNode's radiance scales
        // by that same number. The program reads the factor only where it lowers an environment, and the render
        // database resolves the factor for every draw, so it is written whenever a program reads it: keyed on the
        // envMap alone, a material lit by envNode alone (the Strata ocean) read 0 and drew black.
        put(frameUniforms_, f, fs[kEnvMapIntensity], std::array<double, 1>{item.envMapIntensity});
        if (item.pmremMap) {
            const EnvironmentGpu& pmrem = environment(*item.pmremMap);
            put(frameUniforms_, f, fs[kPmremRotation], item.pmremRotation);
            put(frameUniforms_, f, fs[kPmremMaxMip], std::array<double, 1>{double(pmrem.maxLod)});
        }
        if (item.sprite) for (const auto& field : program.vertex.uniforms) {
            if (field.name == "spriteCenter") put(frameUniforms_, v, &field, item.spriteCenter);
            if (field.name == "spriteRotation") put(frameUniforms_, v, &field, std::array<double, 1>{item.spriteRotation});
            if (field.name == "spriteNoAttenuation") put(frameUniforms_, v, &field,
                std::array<double, 1>{!item.spriteSizeAttenuation && camera.projectionMatrix[11] == -1 ? 1.0 : 0.0});
        }
        putNodesPair(frameUniforms_, v, program.vertexNodeUniforms, f, program.fragmentNodeUniforms,
                     *item.nodes, frameTime_, frameDelta_, lights);
        std::size_t gpuCullPlanIndex = 0;
        if (!compilation && mainGpuCulled[opaqueIdx]) {
            // PRD-914 Phase 3: the draw keeps its full packed store; the compute pass writes its surviving original
            // indices here and the draw's indirect record counts them. `meta.x` is the store's base in vec4s, the same
            // unit `put(instanceBase)` uses, `meta.z` is where this draw's ids start in `gpuCullIds` (its instance
            // place, so it does not move when the draw order does), and `meta.w` is its persistent record's slot.
            const GpuCullLocal& local = gpuCullLocals[opaqueIdx];
            const GpuCullPlace& place = gpuCullPlaces[opaqueIdx];
            const uint32_t dispatchBase = job.gpuCullTotalInstances;
            GpuCullDrawDesc desc;
            for (std::size_t e = 0; e < 16; ++e) desc.model[e] = float(item.matrixWorld[e]);
            desc.localSphere = {float(local.center.x), float(local.center.y), float(local.center.z), float(local.radius)};
            desc.margin = {local.hasBox ? float(local.halfExtents.x) : -1.0f, float(local.halfExtents.y),
                           float(local.halfExtents.z), float(local.dispMargin)};
            desc.meta = {uint32_t(instanceBases.at(&item)), item.instanceCount, place.idBase, place.argsSlot};
            desc.dispatch = {dispatchBase, 0u, 0u, 0u};
            job.gpuCullDraws.push_back(desc);
            job.gpuCullDrawRanges.push_back(sourceElementSpan(item));
            job.gpuCullTotalInstances += item.instanceCount;
            put(frameUniforms_, v, vs[kGpuCullIdBase], std::array<double, 1>{double(place.idBase)});
            gpuCullPlanIndex = plan.size();
        } else if (isMainCpuCulled) {
            put(frameUniforms_, v, vs[kGpuCullIdBase], std::array<double, 1>{double(mainCpuCull[opaqueIdx].offset)});
        }
        plan.push_back({&item, &program, pipeline, static_cast<uint32_t>(v), static_cast<uint32_t>(f)});
        if (item.drawRange.count == 0 && item.instanceCount == 1 && !item.indirect)
            job.zeroRangeDraws.push_back(item.id);
        plan.back().slot = slotKey;
        plan.back().viewOffset = viewSliceIdx;
        plan.back().prepass = prepassPipeline;
        plan.back().prepassSolid = equalDraw && solidCandidate && !program.hasDiscard;
        if (isMainCpuCulled) {
            plan.back().cpuCullIds = true;
            plan.back().cpuCullCapacity = mainItems[opaqueIdx]->instanceCount;
            plan.back().gpuCullIdBase = mainCpuCull[opaqueIdx].offset;
        }
        if (!compilation && mainGpuCulled[opaqueIdx]) gpuCullPlanDraws.push_back(gpuCullPlanIndex);
    }
    // Fill frustum 0 for main-pass GPU-culled draws here; spotlight frustums append during shadow planning below,
    // and the shared cull buffers upload once after the shadow loop finishes.
    if (!compilation && !job.gpuCullDraws.empty()) {
        Matrix4 projViewMat;
        projViewMat.elements = multiply(camera.projectionMatrix, view);
        Frustum viewFrustum;
        viewFrustum.setFromProjectionMatrix(projViewMat, CoordinateSystem::WebGPU, false);
        for (std::size_t i = 0; i < 6; ++i) {
            const Plane& plane = viewFrustum.planes[i];
            job.gpuCullFrustum[i * 4 + 0] = float(plane.normal.x);
            job.gpuCullFrustum[i * 4 + 1] = float(plane.normal.y);
            job.gpuCullFrustum[i * 4 + 2] = float(plane.normal.z);
            job.gpuCullFrustum[i * 4 + 3] = float(plane.constant);
        }
    }
    if (slabCopyTimed) {
        waste::debugAdd(waste::counters().uniformSlabCopyBytes, slabCopyBytes);
        waste::debugAdd(waste::counters().uniformSlabCopyMicros, slabCopyNanos / 1000);
    }

    const uint64_t slotTtl = features().stablePasses ? kSlotFrames : 8;
    if (useUniformSlots)
        for (auto slot = uniformSlots_.begin(); slot != uniformSlots_.end();) {
            if (slotFrame_ - slot->second.seen <= slotTtl) { ++slot; continue; }
            freeSlots_[slot->second.bytes].push_back(slot->second.offset);
            slot = uniformSlots_.erase(slot);
        }

    addCpuStage(CpuPlan, stageStarted);
    stageStarted = meterStart(cpuMetered_);
    struct LampBounds {
        bool ready = false;
        bool hasSphere = false;
        Sphere sphere{};
        bool hasBox = false;
        Box3 box{};
    };
    std::vector<LampBounds> lampBounds;
    if (anyLampShadow) {
        lampBounds.resize(opaque.size());
        const std::vector<CasterRecord>* vsmRecord =
            !virtualShadows_.empty() ? &casterRecords_.begin()->second : nullptr;
        for (std::size_t idx = 0; idx < opaque.size(); ++idx) {
            const DrawItem* drawn = opaque[idx].second;
            if (!drawn->castShadow || drawn->instanceCount == 0 || !drawn->positions) continue;
            LampBounds& b = lampBounds[idx];
            b.ready = true;
            if (drawn->gpuJoints && !drawn->morphGeometry && !drawn->positionNode &&
                !drawn->nodes->shadowPositionNode()) {
                if (drawn->gpuJointRigs.empty()) {
                    Box3 bounds;
                    if (drawn->gpuJoints->rigWorldBox(drawn->gpuJointRig, planStamp, bounds)) {
                        b.hasBox = true;
                        b.box = bounds;
                    }
                } else {
                    Box3 allBounds, rigBox;
                    bool ok = true;
                    for (uint32_t rigIdx : drawn->gpuJointRigs) {
                        if (!drawn->gpuJoints->rigWorldBox(rigIdx, planStamp, rigBox)) { ok = false; break; }
                        allBounds.unionWith(rigBox);
                    }
                    if (ok && !allBounds.isEmpty()) { b.hasBox = true; b.box = allBounds; }
                }
                continue;
            }
            if (!drawn->shadowObject || drawn->positionNode || drawn->nodes->shadowPositionNode() ||
                drawn->morphGeometry || drawn->gpuJoints) {
                continue;
            }
            if (vsmRecord != nullptr) {
                const std::size_t itemIndex = std::size_t(drawn - items.data());
                if (itemIndex < vsmRecord->size() && (*vsmRecord)[itemIndex].casts) {
                    const Box3& bounds = (*vsmRecord)[itemIndex].bounds;
                    if (!bounds.isEmpty() && std::isfinite(bounds.min.x + bounds.min.y + bounds.min.z +
                                                             bounds.max.x + bounds.max.y + bounds.max.z)) {
                        b.hasBox = true;
                        b.box = bounds;
                    }
                    continue;
                }
            }
            if (drawn->boneMatrices != nullptr || drawn->instanceMatrices != nullptr) {
                const auto& [bounds, diameter] =
                    (drawn->cache ? *drawn->cache : uncachedBounds).virtualShadowBounds(*drawn, planStamp);
                if (!bounds.isEmpty() && std::isfinite(bounds.min.x + bounds.min.y + bounds.min.z +
                                                         bounds.max.x + bounds.max.y + bounds.max.z)) {
                    b.hasBox = true;
                    b.box = bounds;
                }
                continue;
            }
            const auto* mesh = dynamic_cast<const Mesh*>(drawn->shadowObject);
            if (!mesh || !mesh->geometry) continue;
            if (!mesh->geometry->boundingSphere)
                const_cast<BufferGeometry*>(mesh->geometry.get())->computeBoundingSphere();
            const Sphere* local = mesh->geometry->boundingSphere.get();
            if (!local || !(local->radius >= 0) || !std::isfinite(local->radius)) continue;
            Sphere world = *local;
            Matrix4 model;
            model.elements = drawn->matrixWorld;
            world.applyMatrix4(model);
            if (std::isfinite(world.center.x + world.center.y + world.center.z + world.radius)) {
                b.hasSphere = true;
                b.sphere = world;
            }
        }
    }
    // Each shadow-casting light's depth pass: every caster through the shadow camera, back faces for
    // front-sided materials (three's _shadowSide), depth only. Order is free: depth keeps the nearest.
    std::vector<ViewSliceData> shadowViewSlices;
    std::vector<ShadowPass>& shadowPasses = job.shadowPasses;
    std::size_t spotBatch = 0;
    const bool anyDirectShadow = !skipShadows_ && std::any_of(lights.direct.begin(), lights.direct.end(),
                                                              [](const DirectLight& l) { return bool(l.shadow); });
    if (anyDirectShadow) {
        struct ShadowDrawKey {
            const DrawItem* item;
            const Program* program;
            uint64_t instanceBase;
            uint32_t recordBase = 0;  // PRD-775: each batched VSM draw's own records
            uint32_t gpuCullIdBase = 0;
            bool operator==(const ShadowDrawKey&) const = default;
        };
        struct ShadowDrawKeyHash {
            std::size_t operator()(const ShadowDrawKey& k) const noexcept {
                std::size_t h = std::hash<const DrawItem*>{}(k.item);
                h ^= std::hash<const Program*>{}(k.program) + 0x9e3779b97f4a7c15ull + (h << 6) + (h >> 2);
                h ^= std::hash<uint64_t>{}(k.instanceBase) + 0x9e3779b97f4a7c15ull + (h << 6) + (h >> 2);
                h ^= std::hash<uint32_t>{}(k.recordBase) + 0x9e3779b97f4a7c15ull + (h << 6) + (h >> 2);
                h ^= std::hash<uint32_t>{}(k.gpuCullIdBase) + 0x9e3779b97f4a7c15ull + (h << 6) + (h >> 2);
                return h;
            }
        };
        std::unordered_map<ShadowDrawKey, std::pair<uint32_t, uint32_t>, ShadowDrawKeyHash> shadowSliceOffsets;
        // PRD-775 Phase 1: every virtual light's static pages, cull rows and records, shared by one cull dispatch.
        std::vector<shadows::VsmGpuPage> vsmPages;
        std::vector<const shadows::AtlasPage*> vsmPageSources;
        std::vector<shadows::VsmLevelGridGpu> vsmLevels;
        std::vector<uint32_t> vsmTileLookup;
        std::vector<shadows::VsmCullDrawDesc> vsmDraws;
        std::vector<uint32_t> vsmInitialArgs;
        uint32_t vsmTotalInstances = 0, vsmTotalRecords = 0, vsmArgsSlots = 0;
        for (std::size_t i = 0; i < lights.direct.size(); ++i) {
            if (!lights.direct[i].shadow) continue;
        const DirectLight::Shadow& shadow = *lights.direct[i].shadow;
        const auto virtualIt = virtualShadows_.find(i);
        const bool virtualMap = virtualIt != virtualShadows_.end();
        if (shadow.request != 0 && !virtualMap && !compilation) {
            const auto drawn = mapRequests_.find(i);
            if (drawn != mapRequests_.end() && drawn->second == shadow.request) {
                ++job.keptShadowMaps;
                continue;
            }
        }
        bool deferredCaster = false;
        const std::size_t firstPass = shadowPasses.size();
        const std::size_t prevGpuCullDraws = job.gpuCullDraws.size();
        const std::size_t prevCpuCullIds = cpuCullIds.size();
        const uint32_t prevGpuCullInstances = job.gpuCullTotalInstances;
        const uint32_t prevGpuCullFrustums = job.gpuCullFrustumCount;
        const uint32_t prevGpuCullIdCursor = gpuCullIdCursor;
        const uint32_t prevGpuCullSlotNext = gpuCullSlotNext;
        const bool lampMap = lights.direct[i].kind != DirectLight::Kind::Directional && !virtualMap;
        const bool lamp = lampMap && !compilation;
        // Every page selects its casters from the same frozen draw list with the same read-only reducer, so the
        // pages are independent: each one collects its own list, and a light worth splitting hands the pages to
        // the pool. Only the selection moves — the programs, pipelines, LOD copies and uniform slices below stay
        // on the caller, in page and render-list order.
        //
        // FS9: that reducer is the same for every page of a level, so a granted level is indexed once — a caster's
        // bounds project to a range of that level's page cells (PageAtlas::pageRange) and it is appended to each of
        // them in draw-list order. A page then reads its own few casters instead of the whole list: on a granting
        // frame in the stress lab the scan judged 259 pages x 1316 casters and 0.47% of them became a draw.
        const auto mayCast = [&](const DrawItem* drawn) {
            if (!drawn->castShadow || (!compilation && drawn->instanceCount == 0) || !drawn->positions) return false;
            return (drawn->layers & (shadow.layersMask | (virtualMap ? (1u << 29) | (1u << 28) : 0u))) != 0;
        };
        // PRD-775 Phase 1: a virtual light's static pages are one batched pass driven by GPU records. Mover pages
        // keep the per-page path (their rows are shared between levels). An indirect caster's instances are the GPU's
        // own vertex stream, which the record path cannot re-index, so it keeps the whole light on the CPU path.
        const bool gpuPages = virtualMap && vsmGpuPagesEnabled();  // read once a light: each draw below asks
        bool batchStatic = gpuPages && !compilation;
        if (batchStatic) {
            batchStatic = std::any_of(virtualPages[i].begin(), virtualPages[i].end(),
                                      [](const shadows::AtlasPage& page) { return !page.mover; });
            for (const auto& [depthKey, drawn] : opaque) {
                if (!batchStatic) break;
                if (mayCast(drawn) && drawn->indirect) batchStatic = false;
            }
        }
        std::vector<const shadows::AtlasPage*> soloPages;  // the pages this loop plans one at a time
        if (virtualMap && !compilation)
            for (const shadows::AtlasPage& page : virtualPages[i])
                if (!batchStatic || page.mover) soloPages.push_back(&page);
        const int passCount = compilation ? 1 : virtualMap ? int(soloPages.size()) : shadow.cube ? 6 : 1;
        std::vector<std::size_t> lampCasters;
        std::vector<const DrawItem*> spotCasters;
        std::array<Frustum, 6> cubeFrustums;
        const bool isSpotLamp = lamp && lights.direct[i].kind == DirectLight::Kind::Spot && !shadow.cube;
        const bool isCubeLamp = lamp && shadow.cube;
        if (isSpotLamp && !spotFrustums[i]) {
            Matrix4 sProj; sProj.elements = shadow.projection;
            Matrix4 sView; sView.elements = shadow.view;
            Matrix4 spotVP; spotVP.multiplyMatrices(sProj, sView);
            spotFrustums[i].emplace();
            spotFrustums[i]->setFromProjectionMatrix(spotVP, CoordinateSystem::WebGPU, false);
        } else if (isCubeLamp) {
            Matrix4 sProj; sProj.elements = shadow.projection;
            for (int face = 0; face < 6; ++face) {
                Matrix4 fView; fView.elements = shadow.faceViews[face];
                Matrix4 cubeVP; cubeVP.multiplyMatrices(sProj, fView);
                cubeFrustums[face].setFromProjectionMatrix(cubeVP, CoordinateSystem::WebGPU, false);
            }
        }
        if (lamp) {
            const auto& at = lights.direct[i].position;
            const Vector3 lightPos(at[0], at[1], at[2]);
            const double farSq = shadow.far > 0 ? shadow.far * shadow.far : 0.0;
            if (isSpotLamp) spotCasters.reserve(opaque.size());
            else lampCasters.reserve(opaque.size());
            for (std::size_t idx = 0; idx < opaque.size(); ++idx) {
                const DrawItem* drawn = opaque[idx].second;
                if (!mayCast(drawn)) continue;
                const LampBounds& b = lampBounds[idx];
                if (b.hasBox) {
                    if (shadow.far > 0 && boxDistanceSq(b.box, lightPos) > farSq) continue;
                    if (isSpotLamp && !frustumIntersectsBox(*spotFrustums[i], b.box)) continue;
                } else if (b.hasSphere) {
                    const double maxReach = shadow.far + b.sphere.radius;
                    const double dx = b.sphere.center.x - lightPos.x;
                    const double dy = b.sphere.center.y - lightPos.y;
                    const double dz = b.sphere.center.z - lightPos.z;
                    if (shadow.far > 0 && (dx * dx + dy * dy + dz * dz) > maxReach * maxReach) continue;
                    if (isSpotLamp && !spotFrustums[i]->intersectsSphere(b.sphere)) continue;
                }
                if (isSpotLamp) spotCasters.push_back(drawn);
                else lampCasters.push_back(idx);
            }
        }
        // A caster whose bounds move with its node graph, its skin or its morph targets is on every page, as the
        // scan admitted it: there is no rectangle to index it by.
        // A positionNode caster is placed by its boxes grown by the material's maxPositionOffset (see virtualShadowBounds).
        const auto displaced = [](const DrawItem* const drawn) { return drawn->positionNode || drawn->nodes->shadowPositionNode(); };
        const auto bounded = [&](const DrawItem* const drawn) {
            return (!displaced(drawn) || (drawn->material && drawn->material->maxPositionOffset > 0) ||
                    displacedByGeometryBox(*drawn)) && !drawn->boneMatrices && !drawn->morphGeometry;
        };
        // FG1: an instanced caster's instances by page cell of one level, counting-sorted: cell c is reached by the
        // instances list[first[c] .. first[c + 1]), ascending.
        struct InstanceCells {
            std::vector<uint32_t> first, list;
        };
        struct LevelPages {
            int level = 0;
            std::vector<std::vector<const DrawItem*>> cell;  // tiles(level)^2 lists, each in draw-list order
            std::unordered_map<const DrawItem*, InstanceCells> instances;
        };
        const bool pageIndex = virtualMap && !compilation && passCount > 0 && !flatShadowSelection();
        // FS11: a draw's position in the frame's frozen list is its caster record. `opaque` holds pointers into the
        // same span (`sortDraws` pushes `&item`), so the subtraction is exact, not a lookup.
        const std::vector<CasterRecord>* const record = virtualMap ? &casterRecords_[i] : nullptr;
        const auto casterOf = [&](const DrawItem* drawn) -> const CasterRecord& {
            const std::size_t index = std::size_t(drawn - items.data());
            assert(record != nullptr && index < items.size() && drawn == &items[index]);
            return (*record)[index];
        };
        // PRD-965: a shadow caster whose depth pipeline is still compiling skips this frame's draw, as the main pass does.
        // A virtual map keeps its static pages, so the skipped caster's bounds invalidate them: they redraw next frame,
        // with the caster once its pipeline lands. A plain map's signature already hashes the draw list.
        const auto skipDeferredCaster = [&](const DrawItem* drawn) {
            incompleteInputs = true;
            deferredCaster = true;
            if (virtualMap && !compilation) virtualIt->second.atlas.options().control->regions.push_back(casterOf(drawn).bounds);
        };
        // FG1: Unreal culls a virtual shadow page's instances one by one (UE 5.8.3: Engine/Shaders/Private/
        // VirtualShadowMaps/VirtualShadowMapBuildPerPageDrawCommands.usf:206-215 reads each instance's own bounds, :307
        // turns them into a rect of pages, :350-352 adds the instance to every page of that rect; dispatched by
        // Engine/Source/Runtime/Renderer/Private/VirtualShadowMaps/VirtualShadowMapArray.cpp:3765 FCullPerPageDrawCommandsCs),
        // where one InstancedMesh row spans the union of its instances and so reached every page of a level. An
        // instanced caster with a box per instance is placed instance by instance: a page draws only the instances
        // whose own box can reach it. The same product of the same float32 values reaches the vertex stage, so the
        // depth a page writes is unchanged and only the instances its scissor clipped are gone.
        const bool cullInstances = (virtualMap || isSpotLamp) && shadowInstanceCullEnabled();
        const auto instanceBoxes = [&](const DrawItem* drawn) -> const std::vector<Box3>* {
            // An indirect caster's instances are the GPU's: its record already chose them.
            if (!cullInstances || !drawn->instanceMatrices || drawn->indirect || !bounded(drawn) || drawn->gpuJoints) return nullptr;
            return casterOf(drawn).instances;
        };
        // Once per granted level: O(instances x cells an instance reaches), never instances x pages. The caster joins
        // the cells some instance reaches, in draw-list order like any other.
        const auto indexInstances = [&](LevelPages& level, const shadows::PageAtlas& atlas,
                                        const shadows::PageAtlas::PageGrid& grid, const DrawItem* drawn,
                                        const std::vector<Box3>& boxes) {
            const int lastTile = atlas.tiles(level.level) - 1;
            const std::size_t side = std::size_t(lastTile + 1);
            InstanceCells& cells = level.instances[drawn];
            cells.first.assign(side * side + 1, 0);
            std::vector<std::array<int, 4>> reach(boxes.size());
            for (std::size_t j = 0; j < boxes.size(); ++j) {
                auto& [x0, x1, y0, y1] = reach[j];
                const Box3& box = boxes[j];
                if (std::isfinite(box.min.x + box.min.y + box.min.z + box.max.x + box.max.y + box.max.z)) {
                    grid.range(box, x0, x1, y0, y1);
                } else {
                    x0 = y0 = 0;
                    x1 = y1 = lastTile;
                }
                for (int y = y0; y <= y1; ++y)
                    for (int x = x0; x <= x1; ++x) ++cells.first[std::size_t(y) * side + std::size_t(x) + 1];
            }
            for (std::size_t c = 0; c < side * side; ++c) cells.first[c + 1] += cells.first[c];
            cells.list.resize(cells.first.back());
            std::vector<uint32_t> next(cells.first.begin(), cells.first.end() - 1);
            for (std::size_t j = 0; j < boxes.size(); ++j) {
                const auto& [x0, x1, y0, y1] = reach[j];
                for (int y = y0; y <= y1; ++y)
                    for (int x = x0; x <= x1; ++x) cells.list[next[std::size_t(y) * side + std::size_t(x)]++] = uint32_t(j);
            }
            for (std::size_t c = 0; c < side * side; ++c)
                if (cells.first[c + 1] > cells.first[c]) level.cell[c].push_back(drawn);
        };
        std::vector<LevelPages> levelPages;
        std::vector<const DrawItem*> moverCasters;
        std::map<int, std::size_t> levelSlot;
        if (pageIndex) {
            const auto& atlas = virtualIt->second.atlas;
            bool anyMover = false;
            for (const shadows::AtlasPage& page : virtualPages[i]) {
                if (page.mover) { anyMover = true; continue; }
                if (batchStatic) continue;  // the batched pass indexes the static pages itself
                if (!levelSlot.emplace(page.level, levelPages.size()).second) continue;
                const std::size_t side = std::size_t(atlas.tiles(page.level));
                LevelPages& added = levelPages.emplace_back();
                added.level = page.level;
                added.cell.resize(side * side);
            }
            // A mover page draws every moving caster wherever it is (the scan tests no bounds for it), and a caster
            // settling between moving and still is on the static pages and the mover page at once.
            if (anyMover)
                for (const auto& [depthKey, drawn] : opaque)
                    if (mayCast(drawn) && atlas.isMover(drawn->key)) moverCasters.push_back(drawn);
            for (LevelPages& level : levelPages) {
                const std::size_t side = std::size_t(atlas.tiles(level.level));
                const double gate = atlas.casterGate(level.level);
                const auto grid = atlas.pageGrid(level.level);
                for (const auto& [depthKey, drawn] : opaque) {
                    if (!mayCast(drawn) || !atlas.drawsStatic(drawn->key)) continue;
                    // The gate the scan applied to a caster with fixed bounds, and then the bounds themselves: a
                    // GPU-displaced one has none to index by, so it stays on every page.
                    if (bounded(drawn)) {
                        if (casterOf(drawn).diameter < gate) continue;
                        if (drawn->gpuJoints) {
                            for (auto& cell : level.cell) cell.push_back(drawn);
                            continue;
                        }
                        if (const std::vector<Box3>* boxes = instanceBoxes(drawn)) {
                            indexInstances(level, atlas, grid, drawn, *boxes);
                            continue;
                        }
                        int x0, x1, y0, y1;
                        grid.range(casterOf(drawn).bounds, x0, x1, y0, y1);
                        for (int y = y0; y <= y1; ++y)
                            for (int x = x0; x <= x1; ++x)
                                level.cell[std::size_t(y) * side + std::size_t(x)].push_back(drawn);
                        continue;
                    }
                    // An instanced caster the engine cannot place draws all its instances on every page: say which, once.
                    if (displaced(drawn) && drawn->instanceMatrices && !drawn->boneMatrices && !drawn->morphGeometry && !drawn->gpuJoints &&
                        unboundedNoted_.insert(drawn->key).second) {
                        const std::string note = "TN_SHADOW_UNBOUNDED_CASTER: " + std::to_string(drawn->instanceCount) +
                            " instances of a positionNode caster" + (drawn->shadowObject && !drawn->shadowObject->name.empty() ? " '" + drawn->shadowObject->name + "'" : std::string()) +
                            " draw on every virtual shadow page; set its material's maxPositionOffset to the farthest the positionNode moves a vertex, in metres";
                        diagnostics_.push_back(note);
                    }
                    for (auto& cell : level.cell) cell.push_back(drawn);
                }
            }
        }
        std::vector<std::vector<const DrawItem*>> selectedCasters(static_cast<std::size_t>(passCount));
        std::vector<std::exception_ptr> failedFace(selectedCasters.size());
        // Every mover page of a light draws the same moving casters wherever they are: only its camera differs, and
        // that is a per-pass uniform. The first plans the rows, and the others draw them: their instance and skin
        // floats would be the same bytes, once per level, every frame.
        int firstMoverFace = passCount;
        if (virtualMap && !compilation)
            for (int face = passCount - 1; face >= 0 && soloPages[std::size_t(face)]->mover; --face) firstMoverFace = face;
        const bool moverLodActive = virtualMap && virtualIt->second.atlas.options().shadowLodBias;
        const bool cullMoverPages = pageIndex && firstMoverFace < passCount;
        struct MoverCore {
            bool valid = false;
            double winU = 0.0;
            double winV = 0.0;
            double coreEdge = 0.0;
            std::array<double, 3> axisU{};
            std::array<double, 3> axisV{};
        };
        std::vector<MoverCore> moverCores;
        std::vector<double> moverFilterPads;
        if (virtualMap && !compilation && firstMoverFace < passCount) {
            const auto& vsmOpts = virtualIt->second.atlas.options();
            const int levelCount = int(vsmOpts.clipExtents.size());
            std::vector<bool> hasMoverPass(std::size_t(levelCount), false);
            for (int face = firstMoverFace; face < passCount; ++face) {
                const int level = soloPages[std::size_t(face)]->level;
                if (level >= 0 && level < levelCount) hasMoverPass[std::size_t(level)] = true;
            }
            const auto tableIt = storages_.find("vsmTable" + std::to_string(i));
            const std::vector<float>* tablePtr = tableIt != storages_.end() ? &tableIt->second.data : nullptr;
            moverCores.resize(std::size_t(levelCount));
            moverFilterPads.assign(std::size_t(levelCount), 0.0);
            for (int level = 0; level < levelCount; ++level) {
                const double moverTexel = 2.0 * vsmOpts.clipExtents[std::size_t(level)] / double(vsmOpts.moverMapSize);
                double filterPad =
                    std::max(double(vsmOpts.border) + 1.0, lights.direct[i].shadow->radius + 2.0) * moverTexel;
                if (lights.direct[i].shadow->sourceAngleFilter) {
                    filterPad = std::max(filterPad, 4.0 * moverTexel) +
                        std::min(1.0, std::tan(std::max(0.0, (*lights.direct[i].shadow->sourceAngleFilter)[0])) * 8.0);
                }
                moverFilterPads[std::size_t(level)] = filterPad;
                if (level + 1 >= levelCount || !hasMoverPass[std::size_t(level)] || !tablePtr) continue;
                const std::size_t base = std::size_t(level) * 36;
                if (base + 35 >= tablePtr->size() || (*tablePtr)[base + 35] <= 0.0f) continue;
                const double extent = double((*tablePtr)[base + 18]);
                const double guard = double((*tablePtr)[base + 19]);
                const double mapSize = double((*tablePtr)[base + 23]);
                if (extent <= 0.0 || guard <= 0.0 || mapSize <= 0.0) continue;
                const double edge = extent * guard;
                const double band = std::max(extent - edge, 4.0 * extent / mapSize);
                const double coreEdge = edge - band;
                if (coreEdge <= 0.0) continue;
                moverCores[std::size_t(level)] = MoverCore{
                    true,
                    double((*tablePtr)[base + 16]),
                    double((*tablePtr)[base + 17]),
                    coreEdge,
                    {double((*tablePtr)[base + 20]), double((*tablePtr)[base + 21]), double((*tablePtr)[base + 22])},
                    {double((*tablePtr)[base + 24]), double((*tablePtr)[base + 25]), double((*tablePtr)[base + 26])},
                };
            }
        }
        const auto inFinerMoverCore = [&](int level, const Box3& box) {
            if (moverCores.empty() || level <= 0 || level >= int(moverCores.size()) || box.isEmpty()) return false;
            const double pad = moverFilterPads[std::size_t(level)];
            const double cx = 0.5 * (box.min.x + box.max.x);
            const double cy = 0.5 * (box.min.y + box.max.y);
            const double cz = 0.5 * (box.min.z + box.max.z);
            const double hx = 0.5 * (box.max.x - box.min.x);
            const double hy = 0.5 * (box.max.y - box.min.y);
            const double hz = 0.5 * (box.max.z - box.min.z);
            for (int fine = level - 1; fine >= 0; --fine) {
                const MoverCore& core = moverCores[std::size_t(fine)];
                if (!core.valid) continue;
                const double limit = core.coreEdge - pad;
                if (limit <= 0.0) continue;
                const double cu = cx * core.axisU[0] + cy * core.axisU[1] + cz * core.axisU[2];
                const double ru = hx * std::abs(core.axisU[0]) + hy * std::abs(core.axisU[1]) + hz * std::abs(core.axisU[2]);
                if (std::abs(cu - core.winU) + ru > limit) continue;
                const double cv = cx * core.axisV[0] + cy * core.axisV[1] + cz * core.axisV[2];
                const double rv = hx * std::abs(core.axisV[0]) + hy * std::abs(core.axisV[1]) + hz * std::abs(core.axisV[2]);
                if (std::abs(cv - core.winV) + rv <= limit) return true;
            }
            return false;
        };
        std::vector<Box3> moverBounds;
        if (cullMoverPages) {
            moverBounds.resize(items.size());
            for (const DrawItem* drawn : moverCasters) {
                if (drawn->morphGeometry || drawn->indirect) continue;
                Box3 box;
                if (drawn->gpuJoints) {
                    if (drawn->nodes->vertexNode || displaced(drawn)) continue;
                    if (drawn->gpuJointRigs.empty()) {
                        if (!drawn->gpuJoints->rigWorldBox(drawn->gpuJointRig, planStamp, box)) continue;
                    } else {
                        Box3 rigBox;
                        bool ok = true;
                        for (uint32_t rigIdx : drawn->gpuJointRigs) {
                            if (!drawn->gpuJoints->rigWorldBox(rigIdx, planStamp, rigBox)) { ok = false; break; }
                            box.unionWith(rigBox);
                        }
                        if (!ok) continue;
                    }
                } else if (drawn->instanceMatrices) {
                    if (!bounded(drawn)) continue;
                    box = casterOf(drawn).bounds;
                } else if (features().cullSkinnedMoverPages && drawn->skinnedRig && drawn->boneMatrices) {
                    if (drawn->nodes->vertexNode || displaced(drawn) ||
                        !drawn->positions || !drawn->skinIndices || !drawn->skinWeights)
                        continue;
                    // A compute dispatch can change the rendered attributes without changing their CPU copies.
                    const auto& cache = geometry_->cache;
                    if (cache.usedAsStorage(*drawn->positions) || cache.usedAsStorage(*drawn->skinIndices) ||
                        cache.usedAsStorage(*drawn->skinWeights))
                        continue;
                    if (!drawn->skinnedRig->boneReachBounds(box, planStamp)) continue;
                    Matrix4 model;
                    model.elements = drawn->matrixWorld;
                    box = shadows::affineTransformBox(box, model);
                } else if (!drawn->skinnedRig && !drawn->boneMatrices && bounded(drawn)) {
                    box = casterOf(drawn).bounds;
                } else {
                    continue;
                }
                if (box.isEmpty() || !std::isfinite(box.min.x + box.min.y + box.min.z + box.max.x + box.max.y + box.max.z))
                    continue;
                Box3& padded = moverBounds[std::size_t(drawn - items.data())];
                padded = box;
                const double coordinates = std::max({1.0, std::abs(box.min.x), std::abs(box.min.y), std::abs(box.min.z),
                    std::abs(box.max.x), std::abs(box.max.y), std::abs(box.max.z)});
                padded.expandByScalar(0.002 * coordinates);
            }
        }
        constexpr std::size_t kNoMoverPass = ~std::size_t(0);
        std::vector<std::size_t> moverPassIdx(std::size_t(passCount), kNoMoverPass);
        const auto selectFace = [&](std::size_t face) {
            if (int(face) > firstMoverFace && !cullMoverPages && !moverLodActive) return;
            try {
                const shadows::AtlasPage* page = virtualMap && !compilation ? soloPages[face] : nullptr;
                std::vector<const DrawItem*>& selected = selectedCasters[face];
                const std::vector<const DrawItem*>* candidates = nullptr;
                if (pageIndex) {
                    const auto& atlas = virtualIt->second.atlas;
                    candidates = page->mover ? &moverCasters
                        : &levelPages[levelSlot.at(page->level)].cell[std::size_t(page->y) * std::size_t(atlas.tiles(page->level)) + std::size_t(page->x)];
                    // The index is conservative, so the bounds test still decides — as it did for every caster of
                    // the flat scan — and a caster on a page's edge is on every cell it reaches.
                    Frustum moverFrustum;
                    if (page->mover && cullMoverPages) {
                        Matrix4 transform;
                        transform.multiplyMatrices(page->projection, page->view);
                        moverFrustum.setFromProjectionMatrix(transform, CoordinateSystem::WebGPU, false);
                    }
                    for (const DrawItem* drawn : *candidates) {
                        if (!page->mover && bounded(drawn) && !drawn->gpuJoints &&
                            !atlas.overlaps(*page, casterOf(drawn).bounds)) continue;
                        if (page->mover) {
                            const std::size_t idx = std::size_t(drawn - items.data());
                            if (cullMoverPages) {
                                const Box3& box = moverBounds[idx];
                                if (!box.isEmpty()) {
                                    if (!frustumIntersectsBox(moverFrustum, box)) continue;
                                    if (inFinerMoverCore(page->level, box)) continue;
                                }
                            }
                            const double gate = atlas.casterGate(page->level);
                            if (gate > 0.0) {
                                if (cullMoverPages && !moverBounds[idx].isEmpty()) {
                                    const Box3& b = moverBounds[idx];
                                    const double dx = b.max.x - b.min.x, dy = b.max.y - b.min.y, dz = b.max.z - b.min.z;
                                    if (dx * dx + dy * dy + dz * dz < gate * gate) continue;
                                } else if (bounded(drawn) && !drawn->gpuJoints && !drawn->skinnedRig &&
                                           casterOf(drawn).diameter < gate) {
                                    continue;
                                }
                            }
                        }
                        selected.push_back(drawn);
                    }
                } else if (lamp) {
                    if (isSpotLamp) {
                        selected = std::move(spotCasters);
                    } else {
                        for (const std::size_t idx : lampCasters) {
                            if (isCubeLamp) {
                                const LampBounds& b = lampBounds[idx];
                                if (b.hasSphere && !cubeFrustums[face].intersectsSphere(b.sphere)) continue;
                                if (b.hasBox && !frustumIntersectsBox(cubeFrustums[face], b.box)) continue;
                            }
                            selected.push_back(opaque[idx].second);
                        }
                    }
                } else {
                    for (const auto& [depthKey, drawn] : opaque) {
                        if (!mayCast(drawn)) continue;
                        if (page) {
                            const auto& atlas = virtualIt->second.atlas;
                            if (page->mover ? !atlas.isMover(drawn->key) : !atlas.drawsStatic(drawn->key)) continue;
                            if (!page->mover && bounded(drawn) &&
                                casterOf(drawn).diameter < atlas.casterGate(page->level)) continue;
                            if (!page->mover && bounded(drawn) && !drawn->gpuJoints &&
                                !atlas.overlaps(*page, casterOf(drawn).bounds)) continue;
                        }
                        selected.push_back(drawn);
                    }
                }
                waste::debugAdd(waste::counters().shadowPageSelectionProbes,
                                candidates ? candidates->size() : opaque.size());
            } catch (...) {
                failedFace[face] = std::current_exception();  // rethrown on the caller, in page order
            }
        };
        // The gate is a proposed one, not a measured crossover: a whole light's page x caster pairs below it
        // cost less than a dispatch. The pool starts here, on the caller, never inside a job.
        const bool split = !compilation && passCount >= 2 && !JobPool::inJob() &&
            uint64_t(passCount) * opaque.size() >= kShadowPageJobPairs;
        JobPool* pool = split && JobPool::shared().workers() > 0 ? &JobPool::shared() : nullptr;
        if (pool) pool->forEach(uint32_t(selectedCasters.size()), [&](uint32_t face) { selectFace(face); });
        else for (std::size_t face = 0; face < selectedCasters.size(); ++face) selectFace(face);
        for (const std::exception_ptr& failure : failedFace) if (failure) std::rethrow_exception(failure);
        // PRD-775 Phase 1: one pass draws every static page of this light from records the cull kernel builds.
        // The CPU still decides every caster row: it writes the level grids and the drawn-page lookup, and it drops
        // a caster whose box reaches no drawn page of a level so the GPU never walks it. Movers keep the per-page
        // path below, including the row sharing between their levels.
        if (batchStatic) {
            const auto& atlas = virtualIt->second.atlas;
            const double pageTexels = double(atlas.options().pageTexels + 2 * atlas.options().border);
            std::vector<int> grantedLevels;
            for (const shadows::AtlasPage& page : virtualPages[i]) {
                if (page.mover) continue;
                if (std::find(grantedLevels.begin(), grantedLevels.end(), page.level) == grantedLevels.end())
                    grantedLevels.push_back(page.level);
            }
            const uint32_t lightPageStart = uint32_t(vsmPages.size());
            std::vector<uint32_t>& pageIndex = lightPageIndex[i];
            pageIndex.assign(virtualPages[i].size(), 0xFFFFFFFFu);
            struct LevelInfo {
                int level = 0;
                uint32_t lookupOffset = 0, tiles = 0, pageStart = 0;
                uint32_t levelIndex = 0;
                double minCell = 0;
                double maxPadCells = 0;
                double lodBudget = 0;
                std::size_t pageCount = 0;
            };
            std::vector<LevelInfo> levelInfo;
            for (const int level : grantedLevels) {
                const shadows::PageAtlas::PageGrid grid = atlas.pageGrid(level);
                if (!grid.valid) continue;
                const uint32_t tiles = uint32_t(std::max(0, atlas.tiles(level)));
                if (tiles == 0) continue;
                LevelInfo info;
                info.level = level;
                info.lookupOffset = uint32_t(vsmTileLookup.size());
                info.tiles = tiles;
                info.pageStart = uint32_t(vsmPages.size());
                info.levelIndex = uint32_t(vsmLevels.size());
                info.minCell = std::min(1.0 / grid.invCellU, 1.0 / grid.invCellV);
                info.maxPadCells = std::max(((grid.highU - grid.lowU) + 2.0 * grid.slopU) * grid.invCellU,
                                            ((grid.highV - grid.lowV) + 2.0 * grid.slopV) * grid.invCellV);
                const shadows::AtlasPage* first = nullptr;
                vsmTileLookup.resize(vsmTileLookup.size() + std::size_t(tiles) * tiles, 0xFFFFFFFFu);
                for (std::size_t vi = 0; vi < virtualPages[i].size(); ++vi) {
                    const shadows::AtlasPage& page = virtualPages[i][vi];
                    if (page.mover || page.level != level) continue;
                    if (first == nullptr) first = &page;
                    const uint32_t pageIdx = uint32_t(vsmPages.size());
                    pageIndex[vi] = pageIdx;
                    shadows::VsmGpuPage gpuPage{};
                    Matrix4 viewProj;
                    viewProj.multiplyMatrices(page.projection, page.view);
                    for (int e = 0; e < 16; ++e) gpuPage.viewProj[e] = float(viewProj.elements[e]);
                    const auto [ox, oy] = atlas.origin(page.slot);
                    const double stride = double(atlas.stride());
                    const double invEdge = 1.0 / double(atlas.edge());
                    gpuPage.slotRect[0] = float(ox);
                    gpuPage.slotRect[1] = float(oy);
                    gpuPage.slotRect[2] = float(stride);
                    gpuPage.slotRect[3] = float(invEdge);
                    gpuPage.pageScaleBias[0] = float(stride * invEdge);
                    gpuPage.pageScaleBias[1] = float(2.0 * (double(ox) + 0.5 * stride) * invEdge - 1.0);
                    gpuPage.pageScaleBias[2] = float(1.0 - 2.0 * (double(oy) + 0.5 * stride) * invEdge);
                    gpuPage.pageScaleBias[3] = 0.0f;
                    gpuPage.boundsUV[0] = float(page.lowU);
                    gpuPage.boundsUV[1] = float(page.highU);
                    gpuPage.boundsUV[2] = float(page.lowV);
                    gpuPage.boundsUV[3] = float(page.highV);
                    gpuPage.meta[0] = uint32_t(level);
                    gpuPage.meta[1] = uint32_t(page.x);
                    gpuPage.meta[2] = uint32_t(page.y);
                    gpuPage.meta[3] = uint32_t(page.slot);
                    vsmPages.push_back(gpuPage);
                    vsmPageSources.push_back(&page);
                    vsmTileLookup[info.lookupOffset + std::size_t(page.y) * tiles + std::size_t(page.x)] = pageIdx;
                    ++info.pageCount;
                }
                if (first == nullptr) continue;
                // The clipped page's texels in world units, as the per-page LOD check reads them (all pages of one
                // level share the window, so the first page's rect is the level's).
                info.lodBudget = (first->highU - first->lowU) / pageTexels * atlas.options().shadowLodTexels;
                shadows::VsmLevelGridGpu gpuLevel{};
                gpuLevel.axisU[0] = float(grid.axisU.x); gpuLevel.axisU[1] = float(grid.axisU.y);
                gpuLevel.axisU[2] = float(grid.axisU.z); gpuLevel.axisU[3] = float(grid.invCellU);
                gpuLevel.axisV[0] = float(grid.axisV.x); gpuLevel.axisV[1] = float(grid.axisV.y);
                gpuLevel.axisV[2] = float(grid.axisV.z); gpuLevel.axisV[3] = float(grid.invCellV);
                gpuLevel.bounds[0] = float(grid.lowU); gpuLevel.bounds[1] = float(grid.highU);
                gpuLevel.bounds[2] = float(grid.lowV); gpuLevel.bounds[3] = float(grid.highV);
                gpuLevel.params[0] = float(grid.slopU); gpuLevel.params[1] = float(grid.slopV);
                gpuLevel.params[2] = float(tiles); gpuLevel.params[3] = float(info.lookupOffset);
                gpuLevel.counts[0] = info.pageStart; gpuLevel.counts[1] = uint32_t(info.pageCount);
                gpuLevel.counts[2] = tiles; gpuLevel.counts[3] = info.lookupOffset;
                vsmLevels.push_back(gpuLevel);
                levelInfo.push_back(info);
            }
            if (!levelInfo.empty()) {
                ShadowPass& batched = shadowPasses.emplace_back();
                batched.virtualLight = i;
                batched.batchedVsm = true;
                batched.virtualLevel = levelInfo.front().level;
                batched.vsmLevels = grantedLevels;
                batched.vsmPageOffset = lightPageStart;
                batched.vsmPageCount = uint32_t(vsmPages.size()) - lightPageStart;
                batched.view = virtualPages[i].front().view.elements;
                batched.projection = virtualPages[i].front().projection.elements;
                batched.target = virtualIt->second.map.view;
                ++job.staticVsmPasses;
                const auto recordsFor = [](uint64_t instances, uint32_t pages) {
                    const uint64_t records = instances * pages;
                    return records > UINT32_MAX ? UINT32_MAX : uint32_t(records);
                };
                for (const LevelInfo& info : levelInfo) {
                    const int level = info.level;
                    for (const auto& [depthKey, drawn] : opaque) {
                        if (!mayCast(drawn) || !atlas.drawsStatic(drawn->key)) continue;
                        const bool boundedItem = bounded(drawn);
                        if (boundedItem && casterOf(drawn).diameter < atlas.casterGate(level)) continue;
                        const bool instanced = drawn->instanceMatrices != nullptr;
                        const bool perInstanceBoxes = instanced && !drawn->indirect && boundedItem && !drawn->gpuJoints &&
                            drawn->cache && !drawn->cache->localShadowBox.isEmpty();
                        const bool unboundedItem = !boundedItem || drawn->gpuJoints || (instanced && !perInstanceBoxes);
                        int x0 = 0, x1 = -1, y0 = 0, y1 = -1;
                        if (!unboundedItem) {
                            const auto& grid = atlas.pageGrid(level);
                            grid.range(casterOf(drawn).bounds, x0, x1, y0, y1);
                            if (x1 < x0 || y1 < y0) continue;
                            bool reaches = false;
                            for (int y = y0; y <= y1 && !reaches; ++y)
                                for (int x = x0; x <= x1 && !reaches; ++x) {
                                    const uint32_t pageIdx =
                                        vsmTileLookup[info.lookupOffset + std::size_t(y) * info.tiles + std::size_t(x)];
                                    if (pageIdx == 0xFFFFFFFFu) continue;
                                    reaches = atlas.overlaps(*vsmPageSources[pageIdx], casterOf(drawn).bounds);
                                }
                            if (!reaches) continue;  // no drawn page of this level is reachable: zero GPU cull work
                        }
                        const DrawItem* selected = drawn;
                        if (level > 0 && atlas.options().shadowLodBias && drawn->drawRange.full() &&
                            (drawn->shadowLodChain != nullptr || drawn->shadowObject ||
                             (drawn->topology == WGPUPrimitiveTopology_TriangleList && drawn->autoShadowLodChain != nullptr))) {
                            // Same choice as the per-page path: a settled static batch carries its own chain and
                            // merged scale; a plain caster reads its chain by object id; else falls back to auto LOD.
                            const shadows::ShadowLodChain* chainPtr = drawn->shadowLodChain;
                            if (chainPtr == nullptr && drawn->shadowObject) {
                                const auto& lods = atlas.options().control->lods;
                                const auto lod = lods.find(drawn->shadowObject->id());
                                chainPtr = lod != lods.end() ? &lod->second : nullptr;
                            }
                            if (chainPtr == nullptr && drawn->topology == WGPUPrimitiveTopology_TriangleList)
                                chainPtr = drawn->autoShadowLodChain;
                            if (chainPtr != nullptr) {
                                const auto& chain = *chainPtr;
                                int shown = 0;
                                for (std::size_t r = 0; r < chain.rungs.size(); ++r)
                                    if (chain.rungs[r]->index && chain.rungs[r]->index->store.get() == drawn->indices)
                                        shown = int(r) + 1;
                                double scale = drawn->shadowLodMaxScale;
                                if (scale <= 0.0) {
                                    Matrix4 model;
                                    model.elements = drawn->matrixWorld;
                                    scale = model.getMaxScaleOnAxis();
                                }
                                const int rung = shadows::shadowLodRung(chain.errors, shown, info.lodBudget, scale);
                                if (rung > 0 && std::size_t(rung) <= chain.rungs.size() &&
                                    chain.rungs[std::size_t(rung - 1)]->index) {
                                    DrawItem& copy = job.shadowLodItems.emplace_back(*drawn);
                                    copy.indices = chain.rungs[std::size_t(rung - 1)]->index->store.get();
                                    const bool keepCache =
                                        (drawn->topology != WGPUPrimitiveTopology_LineStrip &&
                                         drawn->topology != WGPUPrimitiveTopology_TriangleStrip) ||
                                        (drawn->indices && copy.indices &&
                                         drawn->indices->scalar() == copy.indices->scalar());
                                    if (!keepCache) copy.cache = nullptr;
                                    if (const auto dit = deforms.find(drawn); dit != deforms.end())
                                        deforms[&copy] = dit->second;
                                    if (const auto iit = instanceBases.find(drawn); iit != instanceBases.end())
                                        instanceBases[&copy] = iit->second;
                                    selected = &copy;
                                }
                            }
                        }
                        const DrawItem& item = *selected;
                        DrawCache* cache = item.cache;
                        Program* cachedDepth = nullptr;
                        bool masked = false, alphaHash = false;
                        const DepthRowKey rowKey = depthRowKey(item);
                        if (cache && cache->vsmDepthProgram && item.variantStamp != 0 &&
                            cache->vsmDepthStamp == item.variantStamp && cache->vsmDepthKey == rowKey) {
                            cachedDepth = static_cast<Program*>(cache->vsmDepthProgram);
                            masked = cache->vsmDepthMasked;
                            alphaHash = cache->variant.alphaHash;
                        } else {
                            shader::VertexVariant variant = variantOf(item);
                            if (variant.alphaHash && (item.nodes->colorNode || item.nodes->opacityNode || variant.vertexColors == 4))
                                throw std::runtime_error("TN_NATIVE_SHADOW_ALPHA_UNSUPPORTED: alphaHash shadow supports material opacity and diffuse-map alpha only");
                            masked = shadowMasked(*item.material, *item.nodes);
                            alphaHash = variant.alphaHash;
                            shader::VertexVariant depthVariant = variant;
                            depthVariant.gpuCulled = false;
                            depthVariant.vsmBatched = true;
                            depthVariant.vsmClipDistances = vsmClipDistancesEnabled();
                            cachedDepth = &depthProgram(depthVariant, masked);
                            if (cache) {
                                if (!cache->program) cache->variant = variant;
                                cache->vsmDepthProgram = cachedDepth;
                                cache->vsmDepthPipeline = nullptr;
                                cache->vsmDepthTargetKey = 0;
                                cache->vsmDepthMasked = masked;
                                cache->vsmDepthStamp = item.variantStamp;
                                cache->vsmDepthKey = rowKey;
                            }
                        }
                        const shader::StageModule* depthFragment =
                            (masked || alphaHash || cachedDepth->variant.vsmDiscards()) ? &cachedDepth->fragment : nullptr;
                        const uint8_t derived = item.side == 2 ? 2 : item.side == 1 || virtualMap ? 0 : 1;
                        const uint8_t faces = item.shadowSide != 255 ? item.shadowSide : derived;
                        const WGPUCullMode cull =
                            faces == 2 ? WGPUCullMode_None : faces == 0 ? WGPUCullMode_Back : WGPUCullMode_Front;
                        PipelineTarget target{WGPUTextureFormat_Undefined, WGPUTextureFormat_Depth24Plus, cull};
                        target.layout = cachedDepth->pipelineLayout;
                        target.frontFace = item.frontFace();
                        target.skinIndex = skinIndexFormat(item);
                        target.instanceStepMask = instanceStepMask(cachedDepth->vertex, item);
                        const uint64_t depthTargetKey =
                            drawTargetKey(item, target) * 6 + (faces == 2 ? 0 : faces == 0 ? 1 : 2);
                        WGPURenderPipeline pipeline;
                        if (cache && cache->vsmDepthPipeline && cache->vsmDepthTargetKey == depthTargetKey) {
                            pipeline = static_cast<WGPURenderPipeline>(cache->vsmDepthPipeline);
                        } else {
                            bool deferred = false;
                            pipeline = deferUncompiled_ ? pipelines_->getOrDefer(cachedDepth->vertex, depthFragment, target, deferred)
                                                        : pipelines_->get(cachedDepth->vertex, depthFragment, target);
                            if (deferred) { skipDeferredCaster(drawn); continue; }
                            if (!pipeline) throw std::runtime_error("TN_NATIVE_PIPELINE_REFUSED: shadow depth program");
                            if (cache) { cache->vsmDepthTargetKey = depthTargetKey; cache->vsmDepthPipeline = pipeline; }
                        }
                        uint32_t flags = 0;
                        const uint32_t levelPageCount = uint32_t(info.pageCount);
                        uint32_t maxPagesPerInst = levelPageCount;
                        uint32_t maxRecords = 0;
                        if (unboundedItem) {
                            flags |= 2u;
                            if (instanced) flags |= 1u;
                            if (displaced(drawn) && instanced && !drawn->boneMatrices && !drawn->morphGeometry &&
                                !drawn->gpuJoints && unboundedNoted_.insert(drawn->key).second) {
                                const std::string note = "TN_SHADOW_UNBOUNDED_CASTER: " + std::to_string(drawn->instanceCount) +
                                    " instances of a positionNode caster" + (drawn->shadowObject && !drawn->shadowObject->name.empty() ? " '" + drawn->shadowObject->name + "'" : std::string()) +
                                    " draw on every virtual shadow page; set its material's maxPositionOffset to the farthest the positionNode moves a vertex, in metres";
                                diagnostics_.push_back(note);
                            }
                            maxRecords = recordsFor(item.instanceCount, maxPagesPerInst);
                        } else if (instanced) {
                            flags |= 1u;
                            const double span = std::floor(casterOf(drawn).diameter / std::max(1e-9, info.minCell) + info.maxPadCells) + 1.0;
                            const uint32_t square = span >= 65535.0 ? UINT32_MAX : uint32_t(span) * uint32_t(span);
                            maxPagesPerInst = std::min<uint32_t>(maxPagesPerInst, std::max<uint32_t>(1u, square));
                            maxRecords = recordsFor(item.instanceCount, maxPagesPerInst);
                        } else {
                            const uint64_t cells = uint64_t(x1 - x0 + 1) * uint64_t(y1 - y0 + 1);
                            maxPagesPerInst = std::min<uint32_t>(maxPagesPerInst,
                                                                 cells > UINT32_MAX ? UINT32_MAX : uint32_t(cells));
                            maxRecords = maxPagesPerInst;
                        }
                        if (maxRecords == 0) continue;
                        const uint32_t argsSlot = vsmArgsSlots;
                        const uint32_t recordBase = vsmTotalRecords;
                        const uint32_t dispatchBase = vsmTotalInstances;
                        shadows::VsmCullDrawDesc desc{};
                        for (int e = 0; e < 16; ++e) desc.model[e] = float(drawn->matrixWorld[e]);
                        if (unboundedItem) {
                            desc.localMin[3] = 0.0f;
                            desc.localMax[3] = 0.0f;
                        } else if (instanced) {
                            const Box3& local = drawn->cache->localShadowBox;
                            desc.localMin[0] = float(local.min.x);
                            desc.localMin[1] = float(local.min.y);
                            desc.localMin[2] = float(local.min.z);
                            desc.localMin[3] = float(drawn->material ? drawn->material->maxPositionOffset : 0.0);
                            desc.localMax[0] = float(local.max.x);
                            desc.localMax[1] = float(local.max.y);
                            desc.localMax[2] = float(local.max.z);
                            desc.localMax[3] = 0.0f;
                        } else {
                            const Box3& bounds = casterOf(drawn).bounds;
                            desc.localMin[0] = float(bounds.min.x);
                            desc.localMin[1] = float(bounds.min.y);
                            desc.localMin[2] = float(bounds.min.z);
                            desc.localMin[3] = 0.0f;
                            desc.localMax[0] = float(bounds.max.x);
                            desc.localMax[1] = float(bounds.max.y);
                            desc.localMax[2] = float(bounds.max.z);
                            desc.localMax[3] = 0.0f;
                        }
                        const double instanceBase = item.instanceMatrices ? instanceBases.at(drawn) : 0.0;
                        desc.drawMeta[0] = uint32_t(instanceBase);
                        desc.drawMeta[1] = item.instanceCount;
                        desc.drawMeta[2] = recordBase;
                        desc.drawMeta[3] = argsSlot;
                        desc.dispatch[0] = dispatchBase;
                        desc.dispatch[1] = info.levelIndex;
                        desc.dispatch[2] = maxRecords;
                        desc.dispatch[3] = flags;
                        vsmDraws.push_back(desc);
                        const auto [first, count] = sourceElementSpan(item);
                        vsmInitialArgs.insert(vsmInitialArgs.end(), {count, 0u, first, 0u, 0u});
                        vsmTotalInstances += item.instanceCount;
                        vsmTotalRecords = uint32_t(std::min<uint64_t>(uint64_t(vsmTotalRecords) + maxRecords, UINT32_MAX));
                        ++vsmArgsSlots;
                        DrawItem& row = job.vsmDrawItems.emplace_back(item);
                        row.instanceCount = maxRecords;
                        row.cache = nullptr;
                        if (const auto dit = deforms.find(&item); dit != deforms.end())
                            deforms[&row] = dit->second;
                        else if (const auto dit2 = deforms.find(drawn); dit2 != deforms.end())
                            deforms[&row] = dit2->second;
                        Planned& planned = batched.draws.emplace_back(Planned{&row, cachedDepth, pipeline, 0, 0, instanceBase});
                        planned.vsmRecordBase = recordBase;
                        planned.vsmArgsSlot = argsSlot;
                    }
                }
            }
        }
        for (int face = 0; face < passCount; ++face) {
        const shadows::AtlasPage* page = virtualMap && !compilation ? soloPages[face] : nullptr;
        const Matrix& view = page ? page->view.elements : shadow.cube ? shadow.faceViews[face] : shadow.view;
        ShadowPass& pass = shadowPasses.emplace_back();
        pass.lamp = lamp; pass.virtualLight = i;
        pass.view = view;
        pass.projection = page ? page->projection.elements : shadow.projection;
        pass.target = compilation ? nullptr : virtualMap ? virtualIt->second.map.view : shadow.cube ? cubeShadowMaps_[i].faces[face] : shadowMaps_[i].view;
        if (page) {
            const auto& atlas = virtualIt->second.atlas;
            const auto [x, y] = page->mover ? atlas.moverOrigin(page->level) : atlas.origin(page->slot);
            pass.x = x; pass.y = y; pass.size = page->mover ? atlas.options().moverMapSize + 2 * atlas.options().border : atlas.stride();
            pass.mover = page->mover;
            if (!page->mover) { pass.virtualLight = i; pass.virtualLevel = page->level; }
        }
        if (face > firstMoverFace) {
            int shared = firstMoverFace;
            if (cullMoverPages || moverLodActive)
                while (shared < face && selectedCasters[std::size_t(shared)] != selectedCasters[std::size_t(face)])
                    ++shared;
            if (shared < face) {
                const std::size_t sharedIdx = moverPassIdx[std::size_t(shared)];
                const bool lodDiffers = virtualMap && virtualIt->second.atlas.options().shadowLodBias &&
                    page->level != soloPages[std::size_t(shared)]->level;
                if (!lodDiffers && sharedIdx == kNoMoverPass) {
                    const auto& atlas = virtualIt->second.atlas;
                    auto& tableData = storages_["vsmTable" + std::to_string(i)].data;
                    const std::size_t moverFlagIdx =
                        (atlas.options().clipExtents.size() * 9 + std::size_t(atlas.pageCount()) + std::size_t(page->level)) * 4 + 3;
                    if (moverFlagIdx < tableData.size()) tableData[moverFlagIdx] = 0.0f;
                    shadowPasses.pop_back();
                    continue;
                }
                if (sharedIdx != kNoMoverPass) {
                    const auto& prevPass = shadowPasses[sharedIdx];
                    const bool hasGpuCull = std::any_of(prevPass.draws.begin(), prevPass.draws.end(),
                        [](const Planned& p) { return p.gpuCullArgsSlot != UINT32_MAX || p.cpuCullIds; });
                    if (!hasGpuCull && !lodDiffers) {
                        pass.draws = prevPass.draws;
                        moverPassIdx[std::size_t(face)] = shadowPasses.size() - 1;
                        continue;
                    }
                }
            }
        }
        // The error a coarser rung may have on this page: its texels in world units, along the window's
        // wider axis (see PageAtlas::update), times the budget the node allows.
        double lodBudget = 0.0;
        if (page && page->level > 0) {
            const auto& vsmOpts = virtualIt->second.atlas.options();
            if (vsmOpts.shadowLodBias) {
                const double texelSize = page->mover
                    ? (2.0 * vsmOpts.clipExtents[std::size_t(page->level)] / double(vsmOpts.moverMapSize))
                    : ((page->highU - page->lowU) / double(vsmOpts.pageTexels + 2 * vsmOpts.border));
                lodBudget = texelSize * vsmOpts.shadowLodTexels;
            }
        }
        const auto& spotAt = lights.direct[i].position;
        const Vector3 spotPos(spotAt[0], spotAt[1], spotAt[2]);
        const auto spotExt = mapExtent(i);
        const double spotEdge = isSpotLamp ? double(std::min(spotExt[0], spotExt[1])) : 0.0;
        const double spotProjY = isSpotLamp ? std::abs(shadow.projection[5]) : 0.0;
        const bool spotLodActive = isSpotLamp && spotEdge > 0.0 && spotProjY > 0.0;
        const Frustum* passCullFrustum = nullptr;
        std::optional<Frustum> ownPassFrustum;
        uint32_t passFrustumIdx = UINT32_MAX;
        uint64_t passGpuCullTag = 0;
        if (!compilation && cullInstances) {
            if (isSpotLamp && spotFrustums[i]) {
                passCullFrustum = &*spotFrustums[i];
                passGpuCullTag = 0;
            } else if (page && page->mover && cullMoverPages) {
                Matrix4 mv;
                mv.multiplyMatrices(page->projection, page->view);
                ownPassFrustum.emplace();
                ownPassFrustum->setFromProjectionMatrix(mv, CoordinateSystem::WebGPU, false);
                passCullFrustum = &*ownPassFrustum;
                passGpuCullTag = uint64_t(page->level) + 1;
            }
        } else if (!compilation && !lamp && !virtualMap && shadowInstanceCullEnabled()) {
            // A plain sun map holds only what its own box can reach, as a spotlight's does its cone.
            Matrix4 sProj, sView, mv;
            sProj.elements = shadow.projection;
            sView.elements = shadow.view;
            mv.multiplyMatrices(sProj, sView);
            ownPassFrustum.emplace();
            ownPassFrustum->setFromProjectionMatrix(mv, CoordinateSystem::WebGPU, false);
            passCullFrustum = &*ownPassFrustum;
        }
        // FM8: the page's casters as this loop resolves them, before they become rows.
        struct PageCaster {
            const DrawItem* item = nullptr;
            Program* program = nullptr;
            WGPURenderPipeline pipeline = nullptr;
            double instanceBase = 0;
            uint32_t gpuCullIdBase = 0;
            uint32_t gpuCullArgsSlot = UINT32_MAX;
            bool cpuCullIds = false;
        };
        std::vector<PageCaster> pageCasters;
        pageCasters.reserve(selectedCasters[std::size_t(face)].size());
        std::vector<uint32_t> flatInstances;  // FG1: the flat scan's instances of one caster on this page
        for (const DrawItem* drawn : selectedCasters[std::size_t(face)]) {
            const DrawItem* selected = drawn;
            constexpr uint32_t kMinShadowGpuCullInstances = 8;
            bool shadowGpuCulled = false;
            bool shadowCpuCulled = false;
            GpuCullLocal shadowGpuLocal{};
            if (useGpuInstanceCull && passCullFrustum && drawn->instanceCount >= kMinShadowGpuCullInstances &&
                (passFrustumIdx != UINT32_MAX || job.gpuCullFrustumCount < FrameJob::kMaxGpuCullFrustums) &&
                instanceBases.find(drawn) != instanceBases.end() &&
                gpuCullEligible(*drawn, shadowGpuLocal, false)) {
                shadowGpuCulled = true;
            }
            // FG1: an instanced caster draws, on a static page, only the instances that can reach it: the page's cell
            // of the level index, or - in the diagnostic flat scan, which keeps no index - the same range test run
            // over every instance. A caster none of whose instances reaches the page has no row.
            std::span<const uint32_t> pageInstances;
            bool trimmed = false;  // pageInstances names this caster's instances on the page
            // A spotlight or VSM mover page culls gpuJointRigs batches per rig on CPU using gpuCullIds,
            // preserving persistent matrix & bone indices without duplicating 20-float instance slices.
            if (!shadowGpuCulled && passCullFrustum && drawn->gpuJoints && !drawn->gpuJointRigs.empty() &&
                drawn->instanceMatrices && drawn->instanceCount == drawn->gpuJointRigs.size() &&
                drawn->instanceCount > 1 && !drawn->indirect && !drawn->morphGeometry && !displaced(drawn) &&
                !drawn->nodes->vertexNode && (!drawn->attributes || drawn->attributes->empty()) &&
                instanceBases.find(drawn) != instanceBases.end()) {
                flatInstances.clear();
                bool ok = true;
                const bool haveCachedBoxes = drawn->cache && drawn->cache->shadowInstanceBoxes.size() == drawn->instanceCount;
                Box3 rigBox;
                for (uint32_t n = 0; n < drawn->instanceCount; ++n) {
                    const Box3* boxPtr = nullptr;
                    if (haveCachedBoxes) {
                        boxPtr = &drawn->cache->shadowInstanceBoxes[n];
                    } else {
                        if (!drawn->gpuJoints->rigWorldBox(drawn->gpuJointRigs[n], planStamp, rigBox)) {
                            ok = false;
                            break;
                        }
                        boxPtr = &rigBox;
                    }
                    const Box3& box = *boxPtr;
                    if (!std::isfinite(box.min.x + box.min.y + box.min.z + box.max.x + box.max.y + box.max.z)) {
                        flatInstances.push_back(n);
                    } else if (frustumIntersectsBox(*passCullFrustum, box)) {
                        bool coveredByFiner = false;
                        if (page && page->mover && !moverCores.empty()) {
                            Box3 padded = box;
                            const double coordinates = std::max({1.0, std::abs(box.min.x), std::abs(box.min.y), std::abs(box.min.z),
                                std::abs(box.max.x), std::abs(box.max.y), std::abs(box.max.z)});
                            padded.expandByScalar(0.002 * coordinates);
                            coveredByFiner = inFinerMoverCore(page->level, padded);
                        }
                        if (!coveredByFiner) flatInstances.push_back(n);
                    }
                }
                if (ok) {
                    if (flatInstances.empty()) continue;
                    shadowCpuCulled = true;
                }
            }
            // A spotlight sees only part of a large rigid batch. Reuse the world boxes from the
            // lamp bounds pass and the same compact matrix/color rows as a virtual shadow page.
            if (!shadowGpuCulled && !shadowCpuCulled && isSpotLamp && cullInstances && drawn->instanceMatrices && drawn->instanceCount > 1 &&
                drawn->cache && drawn->shadowObject && !drawn->indirect && !drawn->gpuJoints &&
                !drawn->boneMatrices && !drawn->morphGeometry && !displaced(drawn) &&
                !drawn->nodes->vertexNode && (!drawn->attributes || drawn->attributes->empty()) &&
                drawn->cache->shadowInstanceBoxes.size() == drawn->instanceCount) {
                const auto& boxes = drawn->cache->shadowInstanceBoxes;
                // Keep batches separate so a LOD count change doesn't shift every later hint.
                if (spotBatch == job.spotPlaneHints.size()) job.spotPlaneHints.emplace_back();
                auto& hints = job.spotPlaneHints[spotBatch++];
                hints.resize(boxes.size());
                flatInstances.clear();
                for (uint32_t n = 0; n < drawn->instanceCount; ++n) {
                    const Box3& box = boxes[n];
                    if (!std::isfinite(box.min.x + box.min.y + box.min.z + box.max.x + box.max.y + box.max.z) ||
                        frustumIntersectsBox(*spotFrustums[i], box, &hints[n])) flatInstances.push_back(n);
                }
                if (flatInstances.empty()) continue;
                pageInstances = flatInstances;
                trimmed = true;
            } else if (page && !page->mover && instanceBoxes(drawn) != nullptr) {
                const auto& atlas = virtualIt->second.atlas;
                if (pageIndex) {
                    const LevelPages& level = levelPages[levelSlot.at(page->level)];
                    const auto cells = level.instances.find(drawn);
                    if (cells != level.instances.end()) {
                        const std::size_t cell = std::size_t(page->y) * std::size_t(atlas.tiles(page->level)) + std::size_t(page->x);
                        pageInstances = std::span<const uint32_t>(cells->second.list).subspan(
                            cells->second.first[cell], cells->second.first[cell + 1] - cells->second.first[cell]);
                        trimmed = true;
                    }
                } else {
                    flatInstances.clear();
                    const std::vector<Box3>& boxes = *instanceBoxes(drawn);
                    const auto grid = atlas.pageGrid(page->level);
                    const int lastTile = atlas.tiles(page->level) - 1;
                    for (std::size_t j = 0; j < boxes.size(); ++j) {
                        int x0, x1, y0, y1;
                        const Box3& box = boxes[j];
                        if (std::isfinite(box.min.x + box.min.y + box.min.z + box.max.x + box.max.y + box.max.z)) {
                            grid.range(box, x0, x1, y0, y1);
                        } else {
                            x0 = y0 = 0;
                            x1 = y1 = lastTile;
                        }
                        if (page->x >= x0 && page->x <= x1 && page->y >= y0 && page->y <= y1) flatInstances.push_back(uint32_t(j));
                    }
                    pageInstances = flatInstances;
                    trimmed = true;
                }
                if (trimmed && pageInstances.empty()) continue;
            }
            const bool vsmLod = page && page->level > 0 && lodBudget > 0.0;
            if ((vsmLod || spotLodActive) && drawn->drawRange.full() &&
                (drawn->shadowLodChain != nullptr || drawn->shadowObject ||
                 (drawn->topology == WGPUPrimitiveTopology_TriangleList && drawn->autoShadowLodChain != nullptr))) {
                // A settled static batch carries its own chain and the largest scale of the meshes it merged, so a
                // page picks a rung without the per-mesh lookup and the main draw's matrix; a plain caster reads
                // its chain by object id; otherwise fall back to its automatic shadow LOD chain.
                const shadows::ShadowLodChain* chain = drawn->shadowLodChain;
                if (chain == nullptr && drawn->shadowObject) {
                    const uint64_t objId = drawn->shadowObject->id();
                    if (virtualMap) {
                        const auto& lods = virtualIt->second.atlas.options().control->lods;
                        const auto lod = lods.find(objId);
                        chain = lod != lods.end() ? &lod->second : nullptr;
                    } else {
                        for (const auto& [vLight, vShadow] : virtualShadows_) {
                            (void)vLight;
                            const auto& lods = vShadow.atlas.options().control->lods;
                            if (lods.empty()) continue;
                            const auto lod = lods.find(objId);
                            if (lod != lods.end()) {
                                chain = &lod->second;
                                break;
                            }
                        }
                    }
                }
                if (chain == nullptr && drawn->topology == WGPUPrimitiveTopology_TriangleList)
                    chain = drawn->autoShadowLodChain;
                if (chain != nullptr) {
                    // The coarsest rung whose error this page's budget allows, and never finer
                    // than the rung the main pass draws (its index buffer is one of the chain's).
                    int shown = 0;
                    for (std::size_t r = 0; r < chain->rungs.size(); ++r)
                        if (chain->rungs[r]->index && chain->rungs[r]->index->store.get() == drawn->indices) shown = int(r) + 1;
                    if (shown < int(chain->rungs.size()) && shown < int(chain->errors.size())) {
                        double activeBudget = lodBudget;
                        if (!vsmLod) {
                            const auto boxDistSq = [&](const Box3& b) {
                                const double dx = std::max({b.min.x - spotPos.x, 0.0, spotPos.x - b.max.x});
                                const double dy = std::max({b.min.y - spotPos.y, 0.0, spotPos.y - b.max.y});
                                const double dz = std::max({b.min.z - spotPos.z, 0.0, spotPos.z - b.max.z});
                                return dx * dx + dy * dy + dz * dz;
                            };
                            double dist = 0.0;
                            if (drawn->instanceCount > 1 && drawn->cache &&
                                drawn->cache->shadowInstanceBoxes.size() == drawn->instanceCount) {
                                const double nearSq = shadow.near > 0.0 ? shadow.near * shadow.near : 0.0;
                                double minDistSq = std::numeric_limits<double>::infinity();
                                const auto& boxes = drawn->cache->shadowInstanceBoxes;
                                std::span<const uint32_t> activeSpotInstances =
                                    trimmed ? std::span<const uint32_t>(pageInstances)
                                            : (shadowCpuCulled && !flatInstances.empty()
                                                   ? std::span<const uint32_t>(flatInstances)
                                                   : std::span<const uint32_t>{});
                                if (!activeSpotInstances.empty()) {
                                    // `trimmed` or `shadowCpuCulled` holds spot-frustum survivors when `isSpotLamp`.
                                    const Frustum* spotFrustum = (!isSpotLamp && spotFrustums[i]) ? &*spotFrustums[i] : nullptr;
                                    for (const uint32_t idx : activeSpotInstances) {
                                        if (idx >= boxes.size()) continue;
                                        const Box3& ib = boxes[idx];
                                        const double d2 = boxDistSq(ib);
                                        if (d2 >= minDistSq) continue;
                                        if (spotFrustum && !frustumIntersectsBox(*spotFrustum, ib)) continue;
                                        minDistSq = d2;
                                        if (minDistSq <= nearSq) break;
                                    }
                                } else {
                                    const Frustum* spotFrustum = spotFrustums[i] ? &*spotFrustums[i] : nullptr;
                                    for (const Box3& ib : boxes) {
                                        const double d2 = boxDistSq(ib);
                                        if (d2 >= minDistSq) continue;
                                        if (spotFrustum && !frustumIntersectsBox(*spotFrustum, ib)) continue;
                                        minDistSq = d2;
                                        if (minDistSq <= nearSq) break;
                                    }
                                }
                                if (std::isfinite(minDistSq)) dist = std::sqrt(minDistSq);
                            } else {
                                const Box3& wb = (drawn->cache ? *drawn->cache : uncachedBounds)
                                                     .virtualShadowBounds(*drawn, planStamp)
                                                     .first;
                                dist = std::sqrt(boxDistSq(wb));
                            }
                            if (!(dist > 0.0)) dist = shadow.near > 0.0 ? shadow.near : 1.0;
                            activeBudget = (2.0 * dist / (spotProjY * spotEdge)) * 2.0;
                        }
                        double scale = drawn->shadowLodMaxScale;
                        if (scale <= 0.0) {
                            Matrix4 model; model.elements = drawn->matrixWorld;
                            scale = model.getMaxScaleOnAxis();
                        }
                        const int rung = shadows::shadowLodRung(chain->errors, shown, activeBudget, scale);
                        if (rung > 0 && std::size_t(rung) <= chain->rungs.size() && chain->rungs[std::size_t(rung - 1)]->index) {
                            auto& copy = job.shadowLodItems.emplace_back(*drawn);
                            copy.indices = chain->rungs[std::size_t(rung - 1)]->index->store.get();
                            const bool keepCache =
                                (drawn->topology != WGPUPrimitiveTopology_LineStrip &&
                                 drawn->topology != WGPUPrimitiveTopology_TriangleStrip) ||
                                (drawn->indices && copy.indices &&
                                 drawn->indices->scalar() == copy.indices->scalar());
                            if (!keepCache) copy.cache = nullptr;
                            if (const auto dit = deforms.find(drawn); dit != deforms.end())
                                deforms[&copy] = dit->second;
                            if (const auto iit = instanceBases.find(drawn); iit != instanceBases.end())
                                instanceBases[&copy] = iit->second;
                            selected = &copy;
                        }
                    }
                }
            }
            const DrawItem& item = *selected;
            DrawCache* cache = item.cache;
            const bool depthGpuCulled = shadowGpuCulled || shadowCpuCulled;
            DrawCache::DepthSlot* depthCache = cache ? (depthGpuCulled ? &cache->spotGpuDepth : &cache->depth) : nullptr;
            Program* cachedDepth = nullptr;
            bool masked = false, alphaHash = false;
            const DepthRowKey rowKey = depthRowKey(item);
            if (depthCache && depthCache->program && item.variantStamp != 0 && depthCache->stamp == item.variantStamp &&
                depthCache->key == rowKey) {
                // Nothing the variant reads has moved since this draw last resolved it: no variant to build.
                cachedDepth = static_cast<Program*>(depthCache->program);
                masked = depthCache->masked;
                alphaHash = cache->variant.alphaHash;
            } else {
                shader::VertexVariant variant = variantOf(item, depthGpuCulled);
                // shortcut: shadow coverage reads opacity/map; lower node and vertex alpha before admitting those casters.
                if (variant.alphaHash && (item.nodes->colorNode || item.nodes->opacityNode || variant.vertexColors == 4))
                    throw std::runtime_error("TN_NATIVE_SHADOW_ALPHA_UNSUPPORTED: alphaHash shadow supports material opacity and diffuse-map alpha only");
                masked = shadowMasked(*item.material, *item.nodes);
                alphaHash = variant.alphaHash;
                shader::VertexVariant depthVariant = variant;
                depthVariant.gpuCulled = depthGpuCulled;
                if (depthCache && depthCache->program) {
                    shader::VertexVariant cachedVariant = cache->variant;
                    cachedVariant.gpuCulled = depthGpuCulled;
                    if (cachedVariant == depthVariant && depthCache->masked == masked)
                        cachedDepth = static_cast<Program*>(depthCache->program);
                }
                if (!cachedDepth) {
                    cachedDepth = &depthProgram(depthVariant, masked);
                    if (depthCache) {
                        if (!cache->program) cache->variant = variant;  // a shadow-only draw has no main program to set it
                        depthCache->program = cachedDepth; depthCache->pipeline = nullptr; depthCache->targetKey = 0;
                        depthCache->masked = masked;
                    }
                }
                if (depthCache) { depthCache->stamp = item.variantStamp; depthCache->key = rowKey; }
            }
            const shader::StageModule* depthFragment = (masked || alphaHash) ? &cachedDepth->fragment : nullptr;
            Program& program = *cachedDepth;
            // material.shadowSide names the faces drawn; when null, three's _shadowSide: a front-sided
            // caster draws its back faces, a back-sided one its front faces, a double-sided one both.
            // A virtual page draws the front faces of a front-sided caster too, as Unreal's sun does:
            // the back face of a wall box is the room's own inner surface, and its depth leaks the sun
            // along every seam.
            const uint8_t derived = item.side == 2 ? 2 : item.side == 1 || virtualMap ? 0 : 1;
            const uint8_t faces = item.shadowSide != 255 ? item.shadowSide : derived;
            const WGPUCullMode cull =
                faces == 2 ? WGPUCullMode_None : faces == 0 ? WGPUCullMode_Back : WGPUCullMode_Front;
            PipelineTarget target{WGPUTextureFormat_Undefined, WGPUTextureFormat_Depth24Plus, cull};
            target.layout = program.pipelineLayout;
            target.frontFace = item.frontFace();
            target.skinIndex = skinIndexFormat(item);
            target.instanceStepMask = instanceStepMask(program.vertex, item);
            const bool lampBackFace = lampMap && faces == 1;  // a front-face or double-sided map holds the receiver's own surface: no bias
            if (lampBackFace) target.depthBias = -kLampBackFaceBias;
            if (compilation) {
                compilation->push_back(pipelines_->getAsync(program.vertex, depthFragment, target));
                // PRD-775 Phase 1: warm the batched page-record depth pipeline too, so the first granting frame
                // after startup finds it compiled. The batched variant is kept apart from the mover/lamp cache.
                if (gpuPages) {
                    shader::VertexVariant batchedVariant = variantOf(item);
                    batchedVariant.gpuCulled = false;
                    batchedVariant.vsmBatched = true;
                    batchedVariant.vsmClipDistances = vsmClipDistancesEnabled();
                    Program& batched = depthProgram(batchedVariant, masked);
                    PipelineTarget batchedTarget = target;
                    batchedTarget.layout = batched.pipelineLayout;
                    batchedTarget.instanceStepMask = instanceStepMask(batched.vertex, item);
                    const shader::StageModule* batchedFragment =
                        (masked || batchedVariant.alphaHash || batched.variant.vsmDiscards()) ? &batched.fragment : nullptr;
                    compilation->push_back(pipelines_->getAsync(batched.vertex, batchedFragment, batchedTarget));
                    if (cache) {
                        cache->vsmDepthProgram = &batched;
                        cache->vsmDepthPipeline = nullptr;
                        cache->vsmDepthTargetKey = 0;
                        cache->vsmDepthMasked = masked;
                        cache->vsmDepthStamp = item.variantStamp;
                        cache->vsmDepthKey = rowKey;
                    }
                }
                continue;
            }
            const uint64_t depthTargetKey = drawTargetKey(item, target) * 6 + (faces == 2 ? 0 : faces == 0 ? 1 : 2) + (lampBackFace ? 3 : 0);  // a virtual page and a lamp cull one caster differently
            WGPURenderPipeline pipeline;
            if (depthCache && depthCache->pipeline && depthCache->targetKey == depthTargetKey) {
                pipeline = static_cast<WGPURenderPipeline>(depthCache->pipeline);
            } else {
                bool deferred = false;
                pipeline = deferUncompiled_ ? pipelines_->getOrDefer(program.vertex, depthFragment, target, deferred)
                                            : pipelines_->get(program.vertex, depthFragment, target);
                if (deferred) { skipDeferredCaster(drawn); continue; }
                if (!pipeline) throw std::runtime_error("TN_NATIVE_PIPELINE_REFUSED: shadow depth program");
                if (depthCache) { depthCache->targetKey = depthTargetKey; depthCache->pipeline = pipeline; }
            }
            // PRD-775: warm the batched depth pipeline while an async-loaded caster renders as a mover so settling
            // onto static pages does not compile a late `vsmBatched` shader/pipeline.
            if (gpuPages && !compilation && page && page->mover && cache &&
                (!cache->vsmDepthProgram || cache->vsmDepthStamp != item.variantStamp || cache->vsmDepthKey != rowKey ||
                 !cache->vsmDepthPipeline)) {
                shader::VertexVariant batchedVariant = variantOf(item);
                batchedVariant.gpuCulled = false;
                batchedVariant.vsmBatched = true;
                batchedVariant.vsmClipDistances = vsmClipDistancesEnabled();
                Program& batched = depthProgram(batchedVariant, masked);
                const shader::StageModule* batchedFragment =
                    (masked || batchedVariant.alphaHash || batched.variant.vsmDiscards()) ? &batched.fragment : nullptr;
                PipelineTarget batchedTarget = target;
                batchedTarget.layout = batched.pipelineLayout;
                batchedTarget.instanceStepMask = instanceStepMask(batched.vertex, item);
                const uint64_t batchedTargetKey =
                    drawTargetKey(item, batchedTarget) * 6 + (faces == 2 ? 0 : faces == 0 ? 1 : 2);
                bool deferred = false;
                WGPURenderPipeline batchedPipeline = deferUncompiled_
                    ? pipelines_->getOrDefer(batched.vertex, batchedFragment, batchedTarget, deferred)
                    : pipelines_->get(batched.vertex, batchedFragment, batchedTarget);
                if (!deferred) {  // a warm-up: a deferred one is retried next frame, the mover draw above needs none of it
                    if (!batchedPipeline) throw std::runtime_error("TN_NATIVE_PIPELINE_REFUSED: shadow depth program");
                    cache->vsmDepthProgram = &batched;
                    cache->vsmDepthPipeline = batchedPipeline;
                    cache->vsmDepthTargetKey = batchedTargetKey;
                    cache->vsmDepthMasked = masked;
                    cache->vsmDepthStamp = item.variantStamp;
                    cache->vsmDepthKey = rowKey;
                }
            }
            // packed below, after the lamp cache decides which passes run
            const DrawItem* rowItem = &item;
            double rowBase = item.instanceMatrices ? instanceBases.at(drawn) : 0.0;
            if (trimmed && pageInstances.size() < item.instanceCount) {
                // FG1: the page's instances as a compacted copy of their 20 floats each at the end of the frame's
                // instance storage (as FM8's grouped rows put theirs), drawn by a row of that many instances. The
                // matrix, the colour and the item's own world matrix are the bytes the whole-caster row read.
                DrawItem& cut = job.shadowGroupItems.emplace_back(item);
                cut.instanceCount = uint32_t(pageInstances.size());
                if (const auto dit = deforms.find(&item); dit != deforms.end()) deforms[&cut] = dit->second;
                else if (const auto dit2 = deforms.find(drawn); dit2 != deforms.end()) deforms[&cut] = dit2->second;
                const std::size_t from = std::size_t(rowBase) * 4, at = instances.size();
                rowBase = double(at / 4);
                instanceBases[&cut] = rowBase;
                instances.resize(at + pageInstances.size() * 20);
                for (std::size_t n = 0; n < pageInstances.size(); ++n)
                    std::memcpy(&instances[at + n * 20], &instances[from + std::size_t(pageInstances[n]) * 20], 20 * sizeof(float));
                rowItem = &cut;
            }
            if (page && !page->mover) {
                waste::debugAdd(waste::counters().shadowPageRows);
                waste::debugAdd(waste::counters().shadowPageInstances, rowItem->instanceMatrices ? rowItem->instanceCount : 0);
            }
            uint32_t spotIdBase = 0;
            uint32_t spotArgsSlot = UINT32_MAX;
            if (shadowCpuCulled) {
                DrawItem& cut = job.shadowGroupItems.emplace_back(item);
                cut.instanceCount = uint32_t(flatInstances.size());
                if (const auto dit = deforms.find(&item); dit != deforms.end()) deforms[&cut] = dit->second;
                else if (const auto dit2 = deforms.find(drawn); dit2 != deforms.end()) deforms[&cut] = dit2->second;
                rowItem = &cut;
                spotIdBase = uint32_t(cpuCullIds.size());
                cpuCullIds.insert(cpuCullIds.end(), flatInstances.begin(), flatInstances.end());
            } else if (shadowGpuCulled) {
                if (passFrustumIdx == UINT32_MAX) {
                    passFrustumIdx = job.gpuCullFrustumCount++;
                    for (std::size_t p = 0; p < 6; ++p) {
                        const Plane& plane = passCullFrustum->planes[p];
                        job.gpuCullFrustum[passFrustumIdx * 24 + p * 4 + 0] = float(plane.normal.x);
                        job.gpuCullFrustum[passFrustumIdx * 24 + p * 4 + 1] = float(plane.normal.y);
                        job.gpuCullFrustum[passFrustumIdx * 24 + p * 4 + 2] = float(plane.normal.z);
                        job.gpuCullFrustum[passFrustumIdx * 24 + p * 4 + 3] = float(plane.constant);
                    }
                }
                const uint64_t lightKey = lights.direct[i].id ? lights.direct[i].id : uint64_t(i + 1);
                const uint64_t passKey = (lightKey * 0x9e3779b97f4a7c15ull) ^ (passGpuCullTag + 1);
                for (const auto& entry : shadowGpuCullSlots_) {
                    if (entry.passKey == passKey && entry.drawKey == item.key) {
                        spotArgsSlot = entry.slot;
                        break;
                    }
                }
                if (spotArgsSlot == UINT32_MAX) {
                    spotArgsSlot = gpuCullSlotTop_++;
                    shadowGpuCullSlots_.push_back({passKey, item.key, spotArgsSlot});
                }
                gpuCullSlotNext = std::max(gpuCullSlotNext, spotArgsSlot + 1);
                spotIdBase = gpuCullIdCursor;
                gpuCullIdCursor += item.instanceCount;
                GpuCullDrawDesc desc{};
                for (std::size_t e = 0; e < 16; ++e) desc.model[e] = float(item.matrixWorld[e]);
                desc.localSphere = {float(shadowGpuLocal.center.x), float(shadowGpuLocal.center.y),
                                    float(shadowGpuLocal.center.z), float(shadowGpuLocal.radius)};
                desc.margin = {shadowGpuLocal.hasBox ? float(shadowGpuLocal.halfExtents.x) : -1.0f,
                               float(shadowGpuLocal.halfExtents.y), float(shadowGpuLocal.halfExtents.z),
                               float(shadowGpuLocal.dispMargin)};
                desc.meta = {uint32_t(rowBase), item.instanceCount, spotIdBase, spotArgsSlot};
                desc.dispatch = {job.gpuCullTotalInstances, passFrustumIdx, 0u, 0u};
                job.gpuCullDraws.push_back(desc);
                job.gpuCullDrawRanges.push_back(sourceElementSpan(item));
                job.gpuCullTotalInstances += item.instanceCount;
            }
            pageCasters.push_back({rowItem, &program, pipeline, rowBase, spotIdBase, spotArgsSlot, shadowCpuCulled});
        }
        // FM8: a page drew one row per caster, so a crowd's 240 casters cost 720 rows under a three-level sun.
        // The casters this page selected that share a depth program, a material and their vertex buffers draw
        // as one instanced row. The members are exactly this page's selection — never a superset, because a
        // caster whose bounds miss the page's window must not write depth into it. A page that selects one
        // caster, or a caster a row cannot reproduce (a morph target, a node-graph position, a GPU-deformed
        // rig, a mirrored winding, an already instanced draw), keeps the plain row it had: no work is added.
        struct CasterGroup {
            Program* program = nullptr;
            WGPURenderPipeline pipeline = nullptr;
            const void* positions = nullptr; const void* indices = nullptr; const void* uvs = nullptr;
            const void* normals = nullptr; const void* colors = nullptr;
            const void* skinIndices = nullptr; const void* skinWeights = nullptr;
            const std::vector<DrawItem::CustomAttribute>* attributes = nullptr;
            // What a depth stage reads of the material: a masked or hashed caster's cut, its opacity and its
            // map's transform. The record copies the material, so two casters' pointers never match.
            const void* map = nullptr;
            float alphaTest = 0, opacity = 1, color[3] = {1, 1, 1};
            uint8_t side = 0, shadowSide = 255;
            bool skinned = false;
            std::vector<const DrawItem*> members;
        };
        // The other attributes a program reads are the record's, one list per object: equal contents mean the
        // same vertex sources (a caster with its own TSL attribute keeps its own row).
        const auto sameAttributes = [](const std::vector<DrawItem::CustomAttribute>& a,
                                       const std::vector<DrawItem::CustomAttribute>& b) {
            if (a.size() != b.size()) return false;
            for (std::size_t i = 0; i < a.size(); ++i)
                if (a[i].name != b[i].name || a[i].store != b[i].store || a[i].perInstance != b[i].perInstance)
                    return false;
            return true;
        };
        constexpr std::size_t kNoGroup = std::size_t(-1);
        std::vector<CasterGroup> groups;
        std::vector<std::size_t> groupOf(pageCasters.size(), kNoGroup);
        if ((page != nullptr || lampMap) && pageCasters.size() > 1 && shadowGroupsEnabled()) {
            // ponytail: a page with more groups than this is not a crowd, and the search below is linear in
            // them; past the bound every caster keeps its own row (no regression, bounded work).
            constexpr std::size_t kMaxGroupsPerPage = 64;
            const auto reproducible = [&](const PageCaster& caster) {
                const DrawItem& item = *caster.item;
                if (!item.drawRange.full() || item.morphGeometry || item.morphInfluences || item.positionNode) return false;
                if (item.nodes->shadowPositionNode() || item.nodes->vertexNode) return false;
                const bool gpuSingleRig = item.gpuJoints && item.gpuJointRigs.empty() && item.instanceCount == 1 &&
                                          item.instanceMatrices && item.instanceMatrices->count() >= 16;
                if (item.sprite || item.background) return false;
                if (!gpuSingleRig && (item.instanceMatrices || item.gpuJoints || item.boneStride)) return false;
                if (item.nodeTextures || item.nodeStorages || item.reflectors) return false;
                if (item.positions == nullptr) return false;
                if (item.boneMatrices && (item.skinnedRig == nullptr || item.skinnedRig->skeleton == nullptr ||
                                          item.skinnedRig->skeleton->bones.empty())) return false;
                // A rig with no palette this frame (an AutoLOD rung's copy) keeps its own row.
                if (item.boneMatrices && deforms.find(&item) == deforms.end()) return false;
                // A mirrored caster's front face is its own row's pipeline state, not its instance's.
                return item.frontFace() == WGPUFrontFace_CCW;
            };
            for (std::size_t c = 0; c < pageCasters.size(); ++c) {
                const PageCaster& caster = pageCasters[c];
                if (groups.size() >= kMaxGroupsPerPage || !reproducible(caster)) continue;
                const DrawItem& item = *caster.item;
                std::size_t at = kNoGroup;
                for (std::size_t g = 0; g < groups.size() && at == kNoGroup; ++g) {
                    const CasterGroup& group = groups[g];
                    if (group.program == caster.program && group.pipeline == caster.pipeline &&
                        group.positions == item.positions && group.indices == item.indices && group.uvs == item.uvs &&
                        group.normals == item.normals && group.colors == item.colors &&
                        group.skinIndices == item.skinIndices && group.skinWeights == item.skinWeights &&
                        sameAttributes(*group.attributes, *item.attributes) && group.map == item.map &&
                        group.alphaTest == item.material->alphaTest && group.opacity == item.material->opacity &&
                        group.color[0] == item.material->color[0] && group.color[1] == item.material->color[1] &&
                        group.color[2] == item.material->color[2] && group.side == item.side &&
                        group.shadowSide == item.shadowSide && group.skinned == (item.boneMatrices != nullptr)) at = g;
                }
                if (at == kNoGroup) {
                    at = groups.size();
                    CasterGroup group;
                    group.program = caster.program; group.pipeline = caster.pipeline;
                    group.positions = item.positions; group.indices = item.indices; group.uvs = item.uvs;
                    group.normals = item.normals; group.colors = item.colors;
                    group.skinIndices = item.skinIndices; group.skinWeights = item.skinWeights;
                    group.attributes = item.attributes; group.map = item.map;
                    group.alphaTest = item.material->alphaTest; group.opacity = item.material->opacity;
                    for (int k = 0; k < 3; ++k) group.color[k] = item.material->color[k];
                    group.side = item.side; group.shadowSide = item.shadowSide;
                    group.skinned = item.boneMatrices != nullptr;
                    groups.push_back(std::move(group));
                }
                groups[at].members.push_back(caster.item);
                groupOf[c] = at;
            }
            // A group of one adds a row and saves none.
            for (std::size_t c = 0; c < pageCasters.size(); ++c)
                if (groupOf[c] != kNoGroup && groups[groupOf[c]].members.size() < 2) groupOf[c] = kNoGroup;
        }
        std::vector<bool> emitted(groups.size(), false);
        for (std::size_t c = 0; c < pageCasters.size(); ++c) {
            const PageCaster& caster = pageCasters[c];
            if (groupOf[c] == kNoGroup) {
                Planned p{caster.item, caster.program, caster.pipeline, 0, 0, caster.instanceBase};
                p.gpuCullIdBase = caster.gpuCullIdBase;
                p.gpuCullArgsSlot = caster.gpuCullArgsSlot;
                p.cpuCullIds = caster.cpuCullIds;
                pass.draws.push_back(p);
                continue;
            }
            const std::size_t at = groupOf[c];
            if (emitted[at]) continue;
            emitted[at] = true;
            // One instanced row draws the group: the members' placements in the frame's `instances` storage,
            // and, for a skinned group, each member's own palette base and bind pair in `shadowSkin`. The
            // frame's bone palette holds one copy per rig, so every page that draws that rig reads it rather
            // than writing it again.
            std::vector<const DrawItem*>& recorded = job.shadowGroups.emplace_back(groups[at].members);
            DrawItem& row = job.shadowGroupItems.emplace_back(*recorded.front());
            ++job.shadowGroupRows;
            row.matrixWorld = Matrix4{}.elements;
            row.shadowGroup = true;
            row.instanceColors = nullptr;
            row.instanceCount = uint32_t(recorded.size());
            row.instanceMatrices = &shadowGroupInstances();
            row.bindMatrix = row.bindMatrixInverse = Matrix4{}.elements;
            row.boneStride = 0;
            row.gpuJoints.reset();
            row.gpuJointRigs.clear();
            row.skinIdentityBind = row.boneMatrices != nullptr &&
                std::all_of(recorded.begin(), recorded.end(), [](const DrawItem* member) {
                    return member->gpuJoints != nullptr ||
                        (isIdentityMatrix(member->bindMatrix) && isIdentityMatrix(member->bindMatrixInverse));
                });
            const double instanceBase = double(instances.size() / 4);  // the storage indexes in vec4s
            if (row.boneMatrices) {
                std::vector<float>& skin = storages_["shadowSkin"].data;
                const double skinBase = double(skin.size() / 4);
                for (const DrawItem* member : recorded) {
                    const auto deform = deforms.find(member);
                    if (deform == deforms.end())
                        throw std::runtime_error("TN_SHADOW_GROUP_PALETTE: a grouped caster has no palette this frame");
                    skin.insert(skin.end(), {float(deform->second.boneBase), 0.0f, 0.0f, 0.0f});
                    if (!row.skinIdentityBind) {
                        for (double e : member->bindMatrix) skin.push_back(float(e));
                        for (double e : member->bindMatrixInverse) skin.push_back(float(e));
                    }
                }
                deforms[&row].boneBase = skinBase;
            }
            for (const DrawItem* member : recorded) {
                if (member->gpuJoints && member->instanceMatrices && member->instanceMatrices->count() >= 16) {
                    const auto* m = reinterpret_cast<const float*>(member->instanceMatrices->data());
                    instances.insert(instances.end(), m, m + 16);
                } else {
                    for (double e : member->matrixWorld) instances.push_back(float(e));
                }
                instances.insert(instances.end(), {1.0f, 1.0f, 1.0f, 0.0f});  // no instance colour: a depth pass reads none
            }
            const bool masked = shadowMasked(*row.material, *row.nodes);
            const uint8_t derivedFaces = row.side == 2 ? 2 : row.side == 1 || virtualMap ? 0 : 1;
            const uint8_t faces = row.shadowSide != 255 ? row.shadowSide : derivedFaces;
            const bool lampBackFace = lampMap && faces == 1;
            // Every member resolved its own depth program and pipeline above, and the group holds only casters that
            // share both: the key names a pipeline this frame's rows already built, so a grouped page finds it
            // instead of a variant key string and a pipeline-table probe per page per frame.
            const ShadowGroupPipelineKey groupKey{groups[at].program, groups[at].pipeline, masked,
                                                  row.boneMatrices != nullptr, lampBackFace, faces, row.skinIdentityBind};
            const auto cachedGroup = shadowGroupPipelines_.find(groupKey);
            Program& program = cachedGroup != shadowGroupPipelines_.end() ? *cachedGroup->second.program
                                                                        : depthProgram(variantOf(row), masked);
            WGPURenderPipeline pipeline;
            if (cachedGroup != shadowGroupPipelines_.end()) {
                pipeline = cachedGroup->second.pipeline;
            } else {
                const WGPUCullMode cull =
                    faces == 2 ? WGPUCullMode_None : faces == 0 ? WGPUCullMode_Back : WGPUCullMode_Front;
                PipelineTarget target{WGPUTextureFormat_Undefined, WGPUTextureFormat_Depth24Plus, cull};
                target.layout = program.pipelineLayout;
                target.frontFace = row.frontFace();
                target.skinIndex = skinIndexFormat(row);
                target.instanceStepMask = instanceStepMask(program.vertex, row);
                if (lampBackFace) target.depthBias = -kLampBackFaceBias;
                const shader::StageModule* depthFragment = (masked || program.variant.alphaHash) ? &program.fragment : nullptr;
                pipeline = pipelines_->get(program.vertex, depthFragment, target);
                if (!pipeline) throw std::runtime_error("TN_NATIVE_PIPELINE_REFUSED: shadow depth program");
                shadowGroupPipelines_.emplace(groupKey, ShadowGroupPipelineEntry{&program, pipeline});
            }
            Planned& planned = pass.draws.emplace_back(Planned{&row, &program, pipeline, 0, 0, instanceBase});
            planned.members = recorded.data();
            planned.memberCount = uint32_t(recorded.size());
        }
        if (page && page->mover) {
            if (pass.draws.empty()) {
                const auto& atlas = virtualIt->second.atlas;
                auto& tableData = storages_["vsmTable" + std::to_string(i)].data;
                const std::size_t moverFlagIdx =
                    (atlas.options().clipExtents.size() * 9 + std::size_t(atlas.pageCount()) + std::size_t(page->level)) * 4 + 3;
                if (moverFlagIdx < tableData.size()) tableData[moverFlagIdx] = 0.0f;
                shadowPasses.pop_back();
            } else {
                moverPassIdx[std::size_t(face)] = shadowPasses.size() - 1;
            }
        }
        }
        // PRD-650: a lamp keeps last frame's map while nothing it draws changed: its cameras, its map
        // and each caster's matrix, geometry and cut. A GPU-deformed caster changes every frame. An
        // ordinary sun map keeps it too, as Unreal's cached whole-scene shadows do: valid while the
        // light's projection holds (UE 5.8.3: Engine/Source/Runtime/Engine/Public/SceneManagement.h:1011-1022,
        // Engine/Source/Runtime/Renderer/Private/ShadowSetup.cpp:3867-3882), dropped when a caster changes
        // (Engine/Source/Runtime/Renderer/Private/SceneCore.cpp:369-385). A virtual map caches its own pages.
        if (!virtualMap && !compilation) {
            // A requested map missing a caster whose pipeline still compiles stays asked for.
            mapRequests_[i] = deferredCaster ? 0 : shadow.request;
            uint64_t h = 0xcbf29ce484222325ull;
            // Each word goes through murmur3's finalizer first: FNV over whole words carries a sign or exponent bit only
            // upward, so two sign flips (a light or caster moved to its mirror image) cancelled and the stale map was kept.
            const auto mix = [&h](uint64_t v) {
                v ^= v >> 33; v *= 0xff51afd7ed558ccdull; v ^= v >> 33; v *= 0xc4ceb9fe1a85ec53ull; v ^= v >> 33;
                h = (h ^ v) * 0x100000001b3ull;
            };
            const auto mixMatrix = [&](const Matrix& m) { for (double e : m) mix(std::bit_cast<uint64_t>(e)); };
            const auto mixStore = [&](const BufferStore* b) { mix(reinterpret_cast<uintptr_t>(b)); if (b) { mix(b->version()); mix(b->epoch()); } };  // three uploads on needsUpdate, not on a write
            bool animated = false;
            mixMatrix(shadow.projection);
            if (shadow.cube) for (const Matrix& m : shadow.faceViews) mixMatrix(m); else mixMatrix(shadow.view);
            mix(mapExtent(i)[0]); mix(mapExtent(i)[1]);
            for (std::size_t k = firstPass; k < shadowPasses.size(); ++k) {
                mix(reinterpret_cast<uintptr_t>(shadowPasses[k].target));
                uint64_t drawsSum = 0;
                uint64_t drawCount = 0;
                for (const Planned& p : shadowPasses[k].draws) {
                    uint64_t dh = 0xcbf29ce484222325ull;
                    const auto mixDraw = [&dh](uint64_t v) {
                        v ^= v >> 33; v *= 0xff51afd7ed558ccdull; v ^= v >> 33; v *= 0xc4ceb9fe1a85ec53ull; v ^= v >> 33;
                        dh = (dh ^ v) * 0x100000001b3ull;
                    };
                    const auto mixDrawMatrix = [&](const Matrix& m) { for (double e : m) mixDraw(std::bit_cast<uint64_t>(e)); };
                    const auto mixDrawStore = [&](const BufferStore* b) {
                        mixDraw(reinterpret_cast<uintptr_t>(b));
                        if (b) { mixDraw(b->version()); mixDraw(b->epoch()); }
                    };
                    const auto mixItem = [&](const DrawItem& item) {
                        animated |= item.indirect || item.positionNode || item.nodes->shadowPositionNode() ||
                                    item.boneMatrices || item.morphGeometry || item.gpuJoints;
                        mixDraw(item.key); mixDrawMatrix(item.matrixWorld); mixDraw(item.instanceCount);
                        mixDraw(std::bit_cast<uint64_t>(item.drawRange.start));
                        mixDraw(std::bit_cast<uint64_t>(item.drawRange.count));
                        mixDrawStore(item.positions); mixDrawStore(item.indices); mixDrawStore(item.instanceMatrices); mixDrawStore(item.uvs);
                        mixDraw(reinterpret_cast<uintptr_t>(item.map)); mixDraw(item.map ? item.map->version() : 0);
                        mixDraw(std::bit_cast<uint32_t>(item.material->alphaTest)); mixDraw(std::bit_cast<uint32_t>(item.material->opacity));
                        if (item.nodeTextures)
                            for (const auto& [label, texture] : *item.nodeTextures) {
                                mixDraw(reinterpret_cast<uintptr_t>(texture)); mixDraw(texture ? texture->version() : 0);
                            }
                    };
                    mixDraw(reinterpret_cast<uintptr_t>(p.pipeline));
                    if (p.members != nullptr && p.memberCount > 0) {
                        mixDraw(p.memberCount);
                        for (uint32_t m = 0; m < p.memberCount; ++m) mixItem(*p.members[m]);
                    } else {
                        mixItem(*p.item);
                    }
                    dh ^= dh >> 33; dh *= 0xff51afd7ed558ccdull; dh ^= dh >> 33;
                    drawsSum += dh;
                    ++drawCount;
                }
                mix(drawsSum);
                mix(drawCount);
            }
            uint64_t& last = mapSignatures_[i];
            if (!animated && last == h) {
                shadowPasses.erase(shadowPasses.begin() + std::ptrdiff_t(firstPass), shadowPasses.end());
                job.gpuCullDraws.resize(prevGpuCullDraws);
                job.gpuCullDrawRanges.resize(prevGpuCullDraws);
                cpuCullIds.resize(prevCpuCullIds);
                job.gpuCullTotalInstances = prevGpuCullInstances;
                job.gpuCullFrustumCount = prevGpuCullFrustums;
                gpuCullIdCursor = prevGpuCullIdCursor;
                gpuCullSlotNext = prevGpuCullSlotNext;
                ++job.keptShadowMaps;
                continue;  // a cache hit packs and uploads nothing for this map
            }
            last = animated ? 0 : h;
        }
        // Pack only the passes that run: a kept map's casters never allocate, fill or upload a slice.
        for (std::size_t k = firstPass; k < shadowPasses.size(); ++k) {
            ShadowPass& kept = shadowPasses[k];
            // r185 draws a caster through the shadow camera, so TSL's camera accessors (a billboard's
            // positionNode) read that camera here: its world matrix is the view's inverse.
            Matrix4 shadowCamera;
            shadowCamera.elements = kept.view;
            shadowCamera.invert();
            const std::array<double, 3> shadowPosition{shadowCamera.elements[12], shadowCamera.elements[13], shadowCamera.elements[14]};
            bool passNeedsLights = false;
            if (sharedView && !kept.draws.empty()) {
                for (const Planned& p : kept.draws) {
                    if (p.program->viewLightCount > 0) {
                        passNeedsLights = true;
                        break;
                    }
                }
            }
            uint32_t shadowSliceIdx = 0;
            if (sharedView && !kept.draws.empty()) {
                ViewSliceData shadowSlice{};
                shadowSlice.view = kept.view;
                shadowSlice.projection = kept.projection;
                shadowSlice.cameraWorld = shadowCamera.elements;
                shadowSlice.cameraProjection = kept.projection;
                shadowSlice.cameraPosition = shadowPosition;
                shadowSlice.isShadow = true;
                if (passNeedsLights) {
                    shadowSliceIdx = uint32_t(viewSlices.size());
                    viewSlices.push_back(std::move(shadowSlice));
                } else {
                    shadowSliceIdx = uint32_t(shadowViewSlices.size());
                    shadowViewSlices.push_back(std::move(shadowSlice));
                }
            }
            for (Planned& planned : kept.draws) {
                const DrawItem& item = *planned.item;
                Program& program = *planned.program;
                const bool masked = shadowMasked(*item.material, *item.nodes);
                const bool fragmentBlock = masked || program.variant.alphaHash || program.variant.vsmDiscards();
                if (sharedView) {
                    maxViewLights = std::max(maxViewLights, program.viewLightCount);
                    planned.viewOffset = shadowSliceIdx;
                    planned.shadowViewSlice = !passNeedsLights;
                    const ShadowDrawKey dk{&item, &program, static_cast<uint64_t>(planned.instanceBase),
                                           planned.vsmRecordBase, planned.gpuCullIdBase};
                    if (const auto dup = shadowSliceOffsets.find(dk); dup != shadowSliceOffsets.end()) {
                        planned.vertexOffset = dup->second.first;
                        planned.fragmentOffset = dup->second.second;
                        continue;
                    }
                }
                const uint64_t vStride = aligned(program.vertex.uniformBlockSize);
                const uint64_t slotBytes = vStride + aligned(program.fragment.uniformBlockSize);
                const uint64_t v = frameUniforms_.size();
                frameUniforms_.resize(v + slotBytes, 0);
                const uint64_t f = v + vStride;
                if (fragmentBlock) {
                    const shader::StandardMaterial& m = *item.material;
                    const auto* fs = program.fragmentSlots;
                    put(frameUniforms_, f, fs[kDiffuse], std::array<double, 4>{m.color[0], m.color[1], m.color[2], m.opacity});
                    put(frameUniforms_, f, fs[kAlphaTest], std::array<double, 1>{m.alphaTest});
                    put(frameUniforms_, f, fs[kOpaque], std::array<double, 1>{0.0});
                    if (item.map) put(frameUniforms_, f, fs[kUvTransform], uvTransformOf(*item.map));
                    putNodes(frameUniforms_, f, program.fragmentNodeUniforms, *item.nodes, frameTime_, frameDelta_, lights);  // alphaTestNode's uniforms
                }
                put(frameUniforms_, v, program.vertexSlots[kModelMatrix], item.matrixWorld);
                if (item.instanceMatrices) put(frameUniforms_, v, program.vertexSlots[kInstanceBase], std::array<double, 1>{planned.instanceBase});
                if (planned.gpuCullArgsSlot != UINT32_MAX || planned.cpuCullIds)
                    put(frameUniforms_, v, program.vertexSlots[kGpuCullIdBase], std::array<double, 1>{double(planned.gpuCullIdBase)});
                if (program.variant.vsmBatched)
                    put(frameUniforms_, v, program.vertexSlots[kVsmRecordBase], std::array<double, 1>{double(planned.vsmRecordBase)});
                if (!sharedView) {
                    put(frameUniforms_, v, program.vertexSlots[kViewMatrix], kept.view);
                    put(frameUniforms_, v, program.vertexSlots[kProjectionMatrix], kept.projection);
                    put(frameUniforms_, v, program.vertexSlots[kCameraWorldMatrix], shadowCamera.elements);
                    put(frameUniforms_, v, program.vertexSlots[kCameraPosition], shadowPosition);
                    put(frameUniforms_, v, program.vertexSlots[kCameraProjectionMatrix], kept.projection);
                }
                putSkin(v, program.vertexSlots, item);
                putNodes(frameUniforms_, v, program.vertexNodeUniforms, *item.nodes, frameTime_, frameDelta_, lights);
                planned.vertexOffset = static_cast<uint32_t>(v);
                planned.fragmentOffset = static_cast<uint32_t>(fragmentBlock ? f : 0);
                if (sharedView) {
                    shadowSliceOffsets.emplace(
                        ShadowDrawKey{&item, &program, static_cast<uint64_t>(planned.instanceBase),
                                      planned.vsmRecordBase, planned.gpuCullIdBase},
                        std::pair{planned.vertexOffset, planned.fragmentOffset});
                }
            }
        }
        }

        job.spotPlaneHints.resize(spotBatch);
        addCpuStage(CpuShadowBuild, stageStarted);
        // PRD-775 Phase 1: the batched passes read the pages and records this prepares, through the renderer's own
        // `vsmGpuPages` and `vsmPageRecords` storages. A grow reallocates those handles, so the cached bind groups and
        // bundles go before any draw is encoded against them.
        if (!compilation && !vsmPages.empty()) {
            if (!gpuVsm_) gpuVsm_ = std::make_unique<shadows::GpuVsmResources>();
            shadows::VsmCullUniforms uniforms{};
            uniforms.totalDraws = uint32_t(vsmDraws.size());
            uniforms.totalInstances = vsmTotalInstances;
            uniforms.totalPages = uint32_t(vsmPages.size());
            uniforms.levelCount = uint32_t(vsmLevels.size());
            bool groupsGrew = false;
            FrameStorage& pageStorage = storages_["vsmGpuPages"];
            FrameStorage& recordStorage = storages_["vsmPageRecords"];
            if (!gpuVsm_->prepareBuffers(gpu_, device_, vsmDraws, uniforms, vsmLevels, vsmTileLookup, vsmPages,
                                         vsmInitialArgs, vsmArgsSlots, vsmTotalRecords, pageStorage.buffer,
                                         pageStorage.capacity, recordStorage.buffer, recordStorage.capacity,
                                         groupsGrew))
                throw std::runtime_error("TN_NATIVE_VSM_GPU_PAGES: the page records could not be prepared");
            if (groupsGrew) {
                rebuildGroups();
                pageStorage.uploadedBuffer = Handle{};
                recordStorage.uploadedBuffer = Handle{};
            }
            const WGPUBuffer args = gpuVsm_->argsBuffer();
            if (!vsmDraws.empty() && args == nullptr)
                throw std::runtime_error("TN_NATIVE_VSM_GPU_PAGES: the indirect records are unavailable");
            for (ShadowPass& pass : shadowPasses)
                if (pass.batchedVsm)
                    for (Planned& draw : pass.draws) {
                        draw.gpuIndirect = args;
                        draw.gpuIndirectOffset = uint64_t(draw.vsmArgsSlot) * 20;
                    }
            job.dispatchVsmCull = !vsmDraws.empty();
        }
    } else {
        job.spotPlaneHints.resize(0);
        addCpuStage(CpuShadowBuild, stageStarted);
    }
    // PRD-914 Phase 3 + Cut A1: once main and spotlight plans know every draw the GPU cull serves, build its shared
    // inputs and point each draw (main and spotlight) at its own five-word indirect record.
    uint32_t gpuCullIdEnd = 0;
    if (!compilation && !job.gpuCullDraws.empty()) {
        const uint32_t counts[4] = {uint32_t(job.gpuCullDraws.size()), job.gpuCullTotalInstances, 0u, 0u};
        std::memcpy(job.gpuCullFrustum.data() + FrameJob::kMaxGpuCullFrustums * 24, counts, sizeof counts);
        FrameStorage& ids = storages_["gpuCullIds"];
        uint32_t idEnd = 0, slotEnd = 0;
        for (const GpuCullDrawDesc& desc : job.gpuCullDraws) {
            idEnd = std::max(idEnd, desc.meta[2] + desc.meta[1]);
            slotEnd = std::max(slotEnd, desc.meta[3] + 1);
        }
        gpuCullIdEnd = idEnd;
        slotEnd = std::max(slotEnd, gpuCullPrevSlotEnd_);
        slotEnd = std::max(slotEnd, gpuCullSlotNext);
        const uint64_t idsBytes = uint64_t{idEnd + uint32_t(cpuCullIds.size())} * 4;
        if (idsBytes > ids.capacity) {
            gpuCullGroups_.clear();
            gpu_.destroy(ids.buffer);
            ids.capacity = std::max<uint64_t>(idsBytes * 2, 64 * 1024);
            ids.buffer = gpu_.createBuffer(ids.capacity,
                WGPUBufferUsage_Storage | WGPUBufferUsage_CopyDst | WGPUBufferUsage_CopySrc);
            ids.uploaded.clear();
            ids.uploadedBuffer = Handle{};
            rebuildGroups();
        }
        const uint64_t argsBytes = uint64_t{std::max(1u, slotEnd)} * 20;
        if (argsBytes > gpuCullArgsCap_) {
            gpuCullGroups_.clear();
            if (gpuCullArgsCap_) gpu_.destroy(gpuCullArgs_);
            gpuCullArgsCap_ = std::max<uint64_t>(argsBytes * 2, 64 * 1024);
            gpuCullArgs_ = gpu_.createBuffer(gpuCullArgsCap_, WGPUBufferUsage_Indirect | WGPUBufferUsage_Storage |
                WGPUBufferUsage_CopyDst | WGPUBufferUsage_CopySrc);
        }
        const uint64_t descBytes = uint64_t{job.gpuCullDraws.size()} * sizeof(GpuCullDrawDesc);
        if (descBytes > gpuCullDescsCap_) {
            gpuCullGroups_.clear();
            if (gpuCullDescsCap_) gpu_.destroy(gpuCullDescs_);
            gpuCullDescsCap_ = std::max<uint64_t>(descBytes * 2, 64 * 1024);
            gpuCullDescs_ = gpu_.createBuffer(gpuCullDescsCap_, WGPUBufferUsage_Storage | WGPUBufferUsage_CopyDst);
        }
        gpu_.writeBuffer(gpuCullDescs_, 0, job.gpuCullDraws.data(), job.gpuCullDraws.size() * sizeof(GpuCullDrawDesc));
        uint32_t writeSlotEnd = gpuCullPrevSlotEnd_;
        for (std::size_t k = 0; k < job.gpuCullDraws.size(); ++k)
            writeSlotEnd = std::max(writeSlotEnd, job.gpuCullDraws[k].meta[3] + 1);
        gpuCullArgsStage_.assign(std::size_t(writeSlotEnd) * 5, 0);
        uint32_t nextSlotEnd = 0;
        for (std::size_t k = 0; k < job.gpuCullDraws.size(); ++k) {
            const uint32_t slot = job.gpuCullDraws[k].meta[3];
            nextSlotEnd = std::max(nextSlotEnd, slot + 1);
            const auto [first, count] = job.gpuCullDrawRanges[k];
            uint32_t* dst = gpuCullArgsStage_.data() + std::size_t(slot) * 5;
            dst[0] = count;
            dst[1] = 0;
            dst[2] = first;
            dst[3] = 0;
            dst[4] = 0;
        }
        if (writeSlotEnd > 0)
            gpu_.writeBuffer(gpuCullArgs_, 0, gpuCullArgsStage_.data(), uint64_t(writeSlotEnd) * 20);
        gpuCullPrevSlotEnd_ = nextSlotEnd;
        if (job.gpuCullFrustumCount >= FrameJob::kMaxGpuCullFrustums) {
            gpu_.writeBuffer(gpuCullUniforms_, 0, job.gpuCullFrustum.data(), job.gpuCullFrustum.size() * sizeof(float));
        } else {
            const uint64_t frustumBytes = uint64_t(std::max(1u, job.gpuCullFrustumCount)) * 24 * sizeof(float);
            gpu_.writeBuffer(gpuCullUniforms_, 0, job.gpuCullFrustum.data(), frustumBytes);
            constexpr uint64_t countsOffset = uint64_t(FrameJob::kMaxGpuCullFrustums) * 24 * sizeof(float);
            gpu_.writeBuffer(gpuCullUniforms_, countsOffset, counts, sizeof counts);
        }
        const WGPUBuffer argsBuf = gpu_.buffer(gpuCullArgs_);
        for (std::size_t k = 0; k < gpuCullPlanDraws.size(); ++k) {
            Planned& draw = plan[gpuCullPlanDraws[k]];
            draw.gpuIndirect = argsBuf;
            draw.gpuIndirectOffset = uint64_t(job.gpuCullDraws[k].meta[3]) * 20;
        }
        for (ShadowPass& pass : shadowPasses) {
            for (Planned& draw : pass.draws) {
                if (draw.gpuCullArgsSlot == UINT32_MAX) continue;
                draw.gpuIndirect = argsBuf;
                draw.gpuIndirectOffset = uint64_t(draw.gpuCullArgsSlot) * 20;
            }
        }
    } else if (!compilation && gpuCullPrevSlotEnd_ > 0) {
        gpuCullArgsStage_.assign(std::size_t(gpuCullPrevSlotEnd_) * 5, 0);
        gpu_.writeBuffer(gpuCullArgs_, 0, gpuCullArgsStage_.data(), uint64_t(gpuCullPrevSlotEnd_) * 20);
        gpuCullPrevSlotEnd_ = 0;
    }
    if (!compilation && !cpuCullIds.empty()) {
        FrameStorage& ids = storages_["gpuCullIds"];
        const uint32_t cpuBase = gpuCullIdEnd;
        const uint64_t totalBytes = uint64_t{cpuBase + uint32_t(cpuCullIds.size())} * 4;
        if (totalBytes > ids.capacity) {
            gpuCullGroups_.clear();
            gpu_.destroy(ids.buffer);
            ids.capacity = std::max<uint64_t>(totalBytes * 2, 64 * 1024);
            ids.buffer = gpu_.createBuffer(ids.capacity,
                WGPUBufferUsage_Storage | WGPUBufferUsage_CopyDst | WGPUBufferUsage_CopySrc);
            ids.uploaded.clear();
            ids.uploadedBuffer = Handle{};
            rebuildGroups();
        }
        gpu_.writeBuffer(ids.buffer, uint64_t{cpuBase} * 4, cpuCullIds.data(), uint64_t{cpuCullIds.size()} * 4);
        if (cpuBase > 0) {
            const auto patchBase = [&](Planned& draw) {
                if (!draw.cpuCullIds) return;
                draw.gpuCullIdBase += cpuBase;
                put(frameUniforms_, draw.vertexOffset, draw.program->vertexSlots[kGpuCullIdBase],
                    std::array<double, 1>{double(draw.gpuCullIdBase)});
            };
            for (Planned& draw : plan) patchBase(draw);
            for (ShadowPass& pass : shadowPasses)
                for (Planned& draw : pass.draws) patchBase(draw);
        }
    }
    // PRD-775 Phase 3: each virtual light's GPU page manager maps this frame's virtual pages before the shadow
    // passes. It is the only writer of the table's page entries; the renderer's storage upload skips that range.
    if (!compilation) {
        const auto sameHandle = [](Handle a, Handle b) {
            return a.type == b.type && a.context == b.context && a.index == b.index && a.generation == b.generation;
        };
        for (auto& [i, shadow] : virtualShadows_) {
            auto& atlas = shadow.atlas;
            if (!atlas.gpuManaged() || !shadow.pagePool) continue;
            FrameStorage& tableStorage = storages_["vsmTable" + std::to_string(i)];
            if (shadow.pagePoolGeneration != atlas.poolGeneration() ||
                (shadow.pagePoolLastTable.type != 0 && !sameHandle(tableStorage.buffer, shadow.pagePoolLastTable))) {
                shadow.pagePool->requestReset();
                shadow.pagePoolGeneration = atlas.poolGeneration();
            }
            const auto& requests = atlas.frameRequests();
            bool anyActive = false;
            uint64_t reqHash = 0xcbf29ce484222325ull;
            for (const shadows::PlannedPageRequest& request : requests) {
                anyActive = anyActive || (request.flags != 0u);
                reqHash = (reqHash ^ request.id) * 0x100000001b3ull;
                reqHash = (reqHash ^ (uint64_t(request.tableEntry) | (uint64_t(request.flags) << 32))) * 0x100000001b3ull;
                reqHash = (reqHash ^ uint64_t(request.gpuPageIndex)) * 0x100000001b3ull;
            }
            if (!shadow.pagePool->resetPending() && !anyActive && shadow.pagePoolLastTable.type != 0 &&
                sameHandle(tableStorage.buffer, shadow.pagePoolLastTable) && reqHash == shadow.pagePoolLastReqHash &&
                requests.size() == shadow.pagePoolLastReqCount)
                continue;
            const auto indexIt = lightPageIndex.find(i);
            const std::vector<uint32_t>* pageIndex = indexIt != lightPageIndex.end() ? &indexIt->second : nullptr;
            std::vector<shadows::VsmPageRequest> pageRequests;
            pageRequests.reserve(requests.size());
            for (const shadows::PlannedPageRequest& request : requests) {
                shadows::VsmPageRequest out;
                out.pageIdLo = uint32_t(request.id & 0xFFFFFFFFu);
                out.pageIdHi = uint32_t(request.id >> 32);
                out.tableVec4Offset = request.tableEntry;
                if (request.gpuPageIndex != 0xFFFFFFFFu && pageIndex != nullptr &&
                    request.gpuPageIndex < pageIndex->size())
                    out.gpuPageIndex = (*pageIndex)[request.gpuPageIndex];
                out.requestFlags = request.flags;
                pageRequests.push_back(out);
            }
            shadows::VsmPoolUniforms uniforms;
            for (const ShadowPass& pass : shadowPasses)
                if (pass.batchedVsm && pass.virtualLight == i) {
                    uniforms.vsmPageOffset = pass.vsmPageOffset;
                    uniforms.hasVsmGpuPages = pass.vsmPageCount > 0 ? 1u : 0u;
                }
            uniforms.slotsPerAxis = uint32_t(atlas.slotsPerAxis());
            uniforms.stride = uint32_t(atlas.stride());
            uniforms.invEdge = float(1.0 / double(atlas.edge()));
            uniforms.receiverPlaneBias = atlas.options().receiverPlaneBias ? 1.0f : 0.0f;
            uniforms.frameNumber = float(atlas.frameNumber());
            const uint64_t headerBytes = uint64_t(atlas.options().clipExtents.size()) * 9 * 16;
            const uint64_t pageEndByte = headerBytes + uint64_t(atlas.pageCount()) * 16;
            if (!shadow.pagePool->prepare(gpu_, device_, pageRequests, uniforms, tableStorage.buffer, headerBytes,
                                          pageEndByte))
                throw std::runtime_error("TN_NATIVE_VSM_GPU_PAGES: the page table could not be prepared");
            shadow.pagePoolLastTable = tableStorage.buffer;
            shadow.pagePoolLastReqHash = reqHash;
            shadow.pagePoolLastReqCount = requests.size();
            job.vsmPageDispatches.push_back({shadow.pagePool.get(), i});
        }
    }
    // One buffer for the frame's uniforms, grown (and its bind groups rebuilt) when it is too small,
    // written once: a queue write, so it lands before this frame's commands and after the last's.
    // Transparent draws replayed into the motion target, appended once their bind groups are chosen.
    std::vector<std::pair<size_t, WGPURenderPipeline>> responsiveDraws;
    if (traa_) {
        const bool staticVelocity = staticVelocityEnabled();
        job.traaSeedFrame = traa_->needsSeed();
        for (const Planned& draw : plan) {
            if (!compilation) waste::debugAdd(waste::counters().velocityCandidates);
            const DrawItem& item = *draw.item;
            const auto& variant = draw.program->variant;
            // Alpha-tested and alpha-hashed draws need no coverage test here: the equal depth test keeps only the
            // fragments the main pass kept (UE 5.8.3 writes velocity for masked materials).
            const bool unsupported = item.morphGeometry || item.sprite || item.background ||
                item.positionNode || item.nodes->vertexNode || item.transparent;
            const auto markIncomplete = [&] {
                if (item.background || item.transparent || !item.colorWrite || !draw.pipeline) return;
                PipelineTarget incompleteTarget = colourTarget(item, *draw.program);
                incompleteTarget.color = WGPUTextureFormat_RGBA16Float;
                incompleteTarget.blend = 6;
                incompleteTarget.depthWrite = false;
                incompleteTarget.depthCompare = WGPUCompareFunction_Equal;
                if (compilation) {
                    compilation->push_back(
                        pipelines_->getAsync(draw.program->vertex, &draw.program->fragment, incompleteTarget));
                    return;
                }
                const auto incompletePipe =
                    pipelines_->get(draw.program->vertex, &draw.program->fragment, incompleteTarget);
                if (!incompletePipe) throw std::runtime_error("TN_TRAA_INCOMPLETE_PIPELINE_REFUSED");
                responsiveDraws.emplace_back(size_t(&draw - plan.data()), incompletePipe);
            };
            const auto skip = [&](const char* reason) {
                if (!compilation) waste::debugAdd(waste::counters().velocitySkipped);
                const std::string note = std::string("TN_TRAA_VELOCITY_SKIPPED: ") + reason +
                    "; camera motion only";
                if (std::find(diagnostics_.begin(), diagnostics_.end(), note) == diagnostics_.end()) diagnostics_.push_back(note);
            };
            // UE 5.8.3 Responsive AA (TemporalAA.usf:2277-2278): a transparent draw carries no motion of its own, so
            // upsampled history under it keeps the glow it leaves (a firefly over a hero). Its own program, replayed
            // into the motion target, scales the motion alpha by 1 - alpha: the resolve marks covered pixels
            // responsive. Full resolution reads no mark.
            if (item.transparent && item.colorWrite && inputWidth_ != width_ && draw.pipeline) {
                PipelineTarget target = colourTarget(item, *draw.program);
                target.color = WGPUTextureFormat_RGBA16Float;
                target.blend = 4;
                target.depthWrite = false;
                const auto pipeline = pipelines_->get(draw.program->vertex, &draw.program->fragment, target);
                if (!pipeline) throw std::runtime_error("TN_TRAA_RESPONSIVE_PIPELINE_REFUSED");
                responsiveDraws.emplace_back(size_t(&draw - plan.data()), pipeline);
                if (!compilation) waste::debugAdd(waste::counters().velocitySkipped);
                continue;
            }
            if (unsupported) { skip("unsupported vertex/coverage"); markIncomplete(); continue; }
            // The velocity program of a main program is a pure function of its variant and the shared-view flag, so a
            // record keeps it: a settled scene resolves no key string and scans no binding list per draw per frame.
            DrawCache* const cache = item.cache;
            Program* velocityProgram = nullptr;
            if (cache && cache->velocitySourceProgram == draw.program && cache->velocitySharedView == sharedView) {
                if (!cache->velocitySupported) { skip("storage/texture history"); markIncomplete(); continue; }
                velocityProgram = static_cast<Program*>(cache->velocityProgram);
            } else {
                const std::string key = "traa-velocity|" + variant.key() + (sharedView ? "|sv1" : "|sv0");
                if (!programs_.count(key)) {
                    auto source = shader::velocityPrograms(variant);
                    source.vertex.setInvariantPosition(true);
                    add(key, shader::buildStage(source.vertex, 0, sharedView), shader::buildStage(source.fragment, 1, sharedView));
                }
                velocityProgram = programs_.at(key).get();
                // GPU-written storage and sampled displacement have no retained previous contents.
                const bool supported = !std::any_of(velocityProgram->vertex.bindings.begin(), velocityProgram->vertex.bindings.end(),
                    [](const auto& binding) {
                        return binding.kind != shader::BindingKind::Uniform &&
                            !(binding.kind == shader::BindingKind::Storage && (binding.name == "s_instances" ||
                                binding.name == "s_boneMatrices" || binding.name == "s_traaPrevious_instances" ||
                                binding.name == "s_traaPrevious_boneMatrices" || binding.name == "s_gpuCullIds"));
                    });
                if (cache) {
                    cache->velocitySourceProgram = draw.program;
                    cache->velocitySharedView = sharedView;
                    cache->velocityProgram = velocityProgram;
                    cache->velocitySupported = supported;
                }
                if (!supported) { skip("storage/texture history"); markIncomplete(); continue; }
            }
            Program& velocity = *velocityProgram;
            // Built only where a pipeline is needed: a static draw keeps its record and asks for none.
            const auto velocityTarget = [&] {
                PipelineTarget target{WGPUTextureFormat_RGBA16Float, WGPUTextureFormat_Depth32Float,
                    item.side == 2 ? WGPUCullMode_None : item.side == 1 ? WGPUCullMode_Front : WGPUCullMode_Back};
                target.layout = velocity.pipelineLayout; target.depthWrite = false;
                target.sampleCount = sampleCount_;
                target.instanceStepMask = instanceStepMask(velocity.vertex, item);
                lineTopology(target, item);
                target.depthCompare = WGPUCompareFunction_Equal; target.frontFace = item.frontFace();
                target.skinIndex = skinIndexFormat(item);
                return target;
            };
            // Preparation compiles the velocity pipeline whether or not the draw would move, so the frame that moves it
            // never compiles. Nothing below (stamps, previous model, previous storage) is read to build it.
            if (compilation) {
                compilation->push_back(pipelines_->getAsync(velocity.vertex, &velocity.fragment, velocityTarget()));
                continue;
            }
            const BufferStore* instStore = item.instanceMatrices;
            // A draw's vertex stores are folded into one word instead of held as a vector: the stamps still detect any
            // edit, and the fold keeps the steady path free of allocations.
            // ponytail: 64-bit fold, not an exact stamp list; a collision reads as "unchanged" and costs one stale frame.
            uint64_t bufHash = 0x9e3779b97f4a7c15ull;
            uint32_t bufCount = 0;
            const auto mixU64 = [&](uint64_t v) {
                v += 0x9e3779b97f4a7c15ull;
                v = (v ^ (v >> 30)) * 0xbf58476d1ce4e5b9ull;
                v = (v ^ (v >> 27)) * 0x94d049bb133111ebull;
                v ^= (v >> 31);
                bufHash ^= v + 0x9e3779b97f4a7c15ull + (bufHash << 6) + (bufHash >> 2);
                ++bufCount;
            };
            // Instance matrices move freely: BufferStore epoch/writes/version stamps detect edits with zero CPU hashing.
            const uint32_t deformationInstanceCount = draw.cpuCullIds ? draw.cpuCullCapacity : item.instanceCount;
            mixU64(deformationInstanceCount);
            mixU64(reinterpret_cast<uintptr_t>(instStore));
            mixU64(instStore ? instStore->count() : 0);
            const auto remember = [&](BufferStore* store) {
                mixU64(reinterpret_cast<uintptr_t>(store));
                mixU64(store ? store->epoch() : 0);
                mixU64(store ? store->writes() : 0);
                mixU64(store ? store->version() : 0);
                mixU64(store ? store->count() : 0);
            };
            for (const auto& attribute : velocity.vertex.attributes) remember(vertexSourceOf(item, attribute));
            DeformationFrame current;
            current.program = &velocity;
            current.bufferHash = bufHash;
            current.bufferCount = bufCount;
            current.seenFrame = submitEpoch;
            current.instanceEpoch = instStore ? instStore->epoch() : 0;
            current.instanceWrites = instStore ? instStore->writes() : 0;
            current.instanceVersion = instStore ? instStore->version() : 0;
            current.instanceCount = deformationInstanceCount;
            current.instanceStore = instStore;
            current.instanceStoreCount = instStore ? instStore->count() : 0;
            if (instStore) {
                const auto it = instanceBases.find(&item);
                current.instanceBase = it != instanceBases.end() ? it->second : 0.0;
            }
            const auto prior = deformationFrames_.find(item.key);
            // A draw absent from the last submitted frame has no previous deformation: its kept record only speaks
            // for the frame it was seen in.
            const DeformationFrame* previous = !traa_->needsSeed() && prior != deformationFrames_.end() &&
                prior->second.program == &velocity && prior->second.seenFrame + 1 >= submitEpoch ? &prior->second : nullptr;
            const auto previousModel = traa_->previousModel(item.key, item.matrixWorld);
            const bool instanceStampSame = instStore && !item.indirect && previous &&
                previous->instanceCount == current.instanceCount &&
                previous->instanceStore == current.instanceStore &&
                previous->instanceStoreCount == current.instanceStoreCount &&
                previous->instanceEpoch == current.instanceEpoch &&
                previous->instanceWrites == current.instanceWrites &&
                previous->instanceVersion == current.instanceVersion &&
                previous->instanceBase == current.instanceBase;
            const bool instancesMoved = instStore && !item.indirect && (!previous || !instanceStampSame);
            const bool isDynamic =
                previousModel != item.matrixWorld || item.nodes->positionNode || item.boneMatrices || instancesMoved;
            const bool changedBuffers = previous &&
                (previous->bufferHash != bufHash || previous->bufferCount != bufCount);
            // PRD-914 Phase 1: static opaque draws reuse fillVelocity()'s camera reprojection directly without redrawing.
            // Nothing it would record differs from the record already kept, so the entry only notes the frame it was
            // seen: no copy, no insert, no allocation on a steady frame.
            if (!isDynamic && !staticVelocity && !changedBuffers) {
                // The note is an eviction hint only: a frame dropped before encode leaves the record it already had.
                if (previous) prior->second.seenFrame = submitEpoch;
                else job.deformationUpserts.emplace_back(item.key, std::move(current));
                continue;
            }
            // PRD-754: a slot of its own beside the draw's colour blocks, else appended in plan order.
            const uint64_t velocitySlot = useUniformSlots && draw.slot ? draw.slot * 0x9e3779b97f4a7c15ull + 0x5654u : 0;
            const auto offset = static_cast<uint32_t>(uniformBlocks(velocitySlot, aligned(velocity.vertex.uniformBlockSize)));
            // Copy by field name: the colour and velocity stages have different uniform layouts.
            for (const auto& field : velocity.vertex.uniforms) {
                const auto from = std::ranges::find(draw.program->vertex.uniforms, field.name, &shader::UniformField::name);
                if (from != draw.program->vertex.uniforms.end() && from->type == field.type && from->size == field.size)
                    std::memcpy(frameUniforms_.data() + offset + field.offset,
                        frameUniforms_.data() + draw.vertexOffset + from->offset, field.size);
            }
            putNodes(frameUniforms_, offset, velocity.vertex, *item.nodes, frameTime_, frameDelta_, lights);
            const std::array<double, 1> dynamic{isDynamic ? 1.0 : 0.0};
            for (const auto& field : velocity.vertex.uniforms) {
                if (field.name == "unjitteredProjection") put(frameUniforms_, offset, &field, unjitteredCamera.projectionMatrix);
                if (field.name == "previousModel") put(frameUniforms_, offset, &field, previousModel);
                if (field.name == "velocityDynamic") put(frameUniforms_, offset, &field, dynamic);
                if (field.name == "previousProjection") put(frameUniforms_, offset, &field, traa_->previousProjection());
                if (field.name == "previousView") put(frameUniforms_, offset, &field, traa_->previousView());
                const std::string_view prefix = shader::previousDeformationUniformPrefix;
                if (!field.name.starts_with(prefix)) continue;
                const std::string_view name = std::string_view(field.name).substr(prefix.size());
                const auto from = std::ranges::find(velocity.vertex.uniforms, name, &shader::UniformField::name);
                if (from == velocity.vertex.uniforms.end() || from->type != field.type || from->size != field.size)
                    throw std::runtime_error("TN_TRAA_PREVIOUS_UNIFORM: " + field.name);
                const auto* retained = previous && previous->uniforms.size() == velocity.vertex.uniformBlockSize
                    ? previous->uniforms.data() : frameUniforms_.data() + offset;
                std::memcpy(frameUniforms_.data() + offset + field.offset, retained + from->offset, field.size);
            }
            if (item.nodes->positionNode || item.boneMatrices || item.instanceMatrices)  // previous boneBase, instanceBase
                current.uniforms.assign(frameUniforms_.begin() + offset,
                    frameUniforms_.begin() + offset + velocity.vertex.uniformBlockSize);
            job.deformationUpserts.emplace_back(item.key, std::move(current));
            if (changedBuffers) { skip("changed vertex data"); markIncomplete(); continue; }
            // The previous palette and instances hold last frame's layout. A seeded frame copies this frame's there first, so
            // both positions match (and a copy that grows loses nothing). A draw new to an unseeded frame has no previous base,
            // and storage that outgrew or skipped its previous copy replaces it: both draw no velocity for one frame.
            const std::array<bool, 2> reads{item.boneMatrices != nullptr, item.instanceMatrices != nullptr};
            const std::array<uint64_t, 2> bytes{jointPrefix + bones.size() * 4, instances.size() * 4};
            bool notReady = false;
            for (std::size_t k = 0; k < reads.size(); ++k) {
                if (!reads[k]) continue;
                job.previousBytes[k] = std::max(job.previousBytes[k], bytes[k]);
                notReady = notReady || !previousStorageValid_[k] ||
                    bytes[k] > storages_[std::string("traaPrevious_") + kPreviousStorages[k]].capacity;
            }
            if (notReady && !traa_->needsSeed()) { skip("previous-frame storage outgrew or not seeded"); markIncomplete(); continue; }
            if (reads[0] || reads[1]) {
                if (!previous && !traa_->needsSeed()) { skip("draw without a previous frame"); markIncomplete(); continue; }
                job.previousSeed = job.previousSeed || traa_->needsSeed();
            }
            const auto pipeline = pipelines_->get(velocity.vertex, &velocity.fragment, velocityTarget());
            if (!pipeline) throw std::runtime_error("TN_TRAA_VELOCITY_PIPELINE_REFUSED");
            velocityPlan.push_back({&item, &velocity, pipeline, offset, 0});
            velocityPlan.back().slot = velocitySlot;
            velocityPlan.back().viewOffset = 0;
            // PRD-914 Phase 3: the motion pass draws the same survivors the colour pass did, from the same record.
            velocityPlan.back().gpuIndirect = draw.gpuIndirect;
            velocityPlan.back().gpuIndirectOffset = draw.gpuIndirectOffset;
            if (sharedView) maxViewLights = std::max(maxViewLights, velocity.viewLightCount);
        }
        // A post pass that reads "velocity" (motion blur) samples the target the temporal pass draws.
        if (!compilation && postEffects_ && postEffects_->reads("velocity")) postEffects_->input("velocity", traa_->velocityView());
    }
    // A normal-only frame keeps the small normal fragment: the merged one is the whole lit program.
    const auto normalFragment = [&](const Planned& draw) -> const shader::StageModule* {
        const DrawItem& item = *draw.item;
        // Standard and Physical programs lead their fragment block with metalness and roughness.
        // A material node that replaces either one has no such field: the draw writes no surface (alpha 0).
        const bool surface = (item.kind == MaterialKind::Standard || item.kind == MaterialKind::Physical) &&
                             !item.nodes->metalnessNode && !item.nodes->roughnessNode;
        auto& fragment = (surface ? surfaceFragments_ : normalFragments_)[item.flatShading ? 2 : size_t(item.side == 2)];
        if (fragment.wgsl.code.empty()) {
            shader::Program f{shader::Stage::Fragment};
            f.output("color", normalTarget(f, item.flatShading, item.side == 2, surface));
            fragment = shader::buildStage(f, 1);
            if (!fragment.wgsl.ok())
                throw std::runtime_error(surface ? "TN_NATIVE_SHADER_INVALID: post surface program" : "TN_NATIVE_SHADER_INVALID: post normal program");
        }
        // The normal fragment reads `normalView` at location 0, which the program's vertex stage must write there.
        if (!draw.program->hasNormalView)
            throw std::runtime_error("TN_POST_NORMAL_LAYOUT: normalView is not the vertex stage's first varying");
        if (item.flatShading && !draw.program->hasPositionView)
            throw std::runtime_error("TN_POST_NORMAL_LAYOUT: positionView is not the vertex stage's second varying");
        return &fragment;
    };
    const auto planAux = [&] {
        if (!auxMask && mrtSlots.empty() && !translucentPass) return;
        // The pass holds one attachment per named target the post graph reads, then one per custom MRT slot, and
        // writes no `color` of its own: they are the pass's whole colour-attachment list (aux_targets.h). The unified
        // base pass already checked its own limit (colour plus all of them).
        if (!unifiedAux && !auxTargetsFit(namedTargets, mrtSlots.size()))
            throw std::runtime_error("TN_NATIVE_MRT_UNSUPPORTED: " + std::to_string(namedTargets + mrtSlots.size()) +
                                     " colour attachments exceed the device limit " + std::to_string(kMaxColourTargets));
        for (const Planned& draw : plan) {
            const DrawItem& item = *draw.item;
            // A translucent draw composites its own colour over the frame, lit or not: the waterfall's sheet, a
            // glass dome, the sky dome's fade. The occlusion a screen-space effect gathers at that pixel belongs to the
            // opaque surface behind it, so the draw goes to its own target and the post graph restores it after the
            // occlusion (Unreal applies AO to the opaque lighting, before translucency). Its own program draws it,
            // unchanged, so the target holds exactly what the colour target took from it.
            if (item.transparent && translucentPass && item.colorWrite) {
                const PipelineTarget translucentTarget = [&] {
                    PipelineTarget target = colourTarget(item, *draw.program);
                    target.color = WGPUTextureFormat_RGBA16Float;
                    target.sampleCount = 1;  // drawn single-sampled against the colour pass's resolved depth, as the aux pass
                    target.depthWrite = false;
                    // It blends over what is behind it, so the depth it must beat is the opaque surface's: equal passes, and
                    // at 4x the bias pulls it nearer by the half-pixel depth slope the aux pass already corrects for.
                    target.depthCompare = item.depthTest ? WGPUCompareFunction_LessEqual : WGPUCompareFunction_Always;
                    if (sampleCount_ == 4 && item.depthTest) {
                        target.depthBias = -4; target.depthBiasSlopeScale = -1.5f;
                    }
                    return target;
                }();
                if (compilation) {
                    compilation->push_back(pipelines_->getAsync(draw.program->vertex, &draw.program->fragment, translucentTarget));
                } else {
                    const uint64_t translucentKey = [&] {
                        uint64_t h = drawTargetKey(item, translucentTarget);
                        const auto mix = [&h](uint64_t v) { h = (h ^ v) * 0x100000001b3ull; };
                        mix(reinterpret_cast<uintptr_t>(draw.program));
                        mix(item.material && item.material->alphaToCoverage);
                        return h;
                    }();
                    WGPURenderPipeline pipeline = nullptr;
                    if (item.cache && item.cache->translucentPipeline && item.cache->translucentTargetKey == translucentKey) {
                        pipeline = static_cast<WGPURenderPipeline>(item.cache->translucentPipeline);
                    } else {
                        pipeline = pipelines_->get(draw.program->vertex, &draw.program->fragment, translucentTarget);
                        if (!pipeline) throw std::runtime_error("TN_POST_TRANSLUCENT_PIPELINE_REFUSED");
                        if (item.cache) {
                            item.cache->translucentTargetKey = translucentKey;
                            item.cache->translucentPipeline = pipeline;
                        }
                    }
                    Planned sheet = draw;
                    sheet.pipeline = pipeline;
                    job.translucentPlan.push_back(sheet);
                }
            }
            // The unified base pass writes every post target itself; only the translucent plan above stays a pass.
            if (unifiedAux) continue;
            // A draw writes a custom MRT slot when it names one: three draws a transparent sea's or an unlit
            // quad's own output with the same fragment, and leaves the named targets as the opaque draws left them.
            const bool custom = !mrtSlots.empty() && item.nodes &&
                std::any_of(item.nodes->mrt.begin(), item.nodes->mrt.end(), [&](const shader::MrtOutput& slot) {
                    return std::binary_search(mrtSlots.begin(), mrtSlots.end(), slot.name);
                });
            // The sky and unlit materials write no view-space normal (their programs have no normalView).
            if (item.background || (item.kind == MaterialKind::Basic && !custom)) continue;
            // A draw that writes only custom slots leaves the named targets alone: a transparent sea or an unlit
            // quad has no surface for them. Named once a frame, not thrown: a transparent particle costs no frame.
            const bool customOnly = item.transparent || item.sprite || item.kind == MaterialKind::Basic;
            if (customOnly && !custom) {
                if (!normalPass) continue;
                const std::string reason = item.transparent ? "transparent" : "sprite";
                const std::string note = "TN_POST_NORMAL_SKIPPED: " + reason + " draws write no normal (depth-derived there)";
                if (std::find(diagnostics_.begin(), diagnostics_.end(), note) == diagnostics_.end()) diagnostics_.push_back(note);
                continue;
            }
            // three's normal target holds the material's own normal: three's setupNormal returns vec3(normalNode) for
            // a material that authors one, so that draw writes the target from its own lit fragment. The shared
            // geometry-normal pass covers every other draw. Only Standard and Physical read the authored node and
            // export `out.normal`; buildLit (Lambert, Phong) ignores it, so routing those through their own aux
            // fragment would pay for a program that writes the geometry normal anyway.
            const bool authoredNormal = item.nodes->normalNode != nullptr &&
                (item.kind == MaterialKind::Standard || item.kind == MaterialKind::Physical);
            const bool cut = alphaTested(*item.material, *item.nodes) || item.material->alphaHash;
            // The small normal-only fragment writes one colour output, so it fits a pass holding one target only
            // (aux_fragment.h): a frame with a custom MRT slot takes the merged fragment, which writes every target.
            const bool smallFits = smallNormalFragmentFits(auxMask == kAuxNormal, !mrtSlots.empty());
            const shader::StageModule* fragment = !customOnly && smallFits && !cut && !authoredNormal
                ? normalFragment(draw)
                : auxFragment(*draw.program, auxMask, mrtSlots, customOnly);
            if (!fragment && authoredNormal && smallFits && !cut) {
                // The builder could not re-run on this layout: the draw writes its geometric normal, named once a frame.
                const std::string note = "TN_POST_NORMAL_GEOMETRIC: a material normalNode reaches the post normal target as its geometric normal";
                if (std::find(diagnostics_.begin(), diagnostics_.end(), note) == diagnostics_.end()) diagnostics_.push_back(note);
                fragment = normalFragment(draw);
            }
            if (!fragment) {
                const std::string note = "TN_POST_AUX_SKIPPED: a draw's program has no post-target fragment on its own layout";
                if (std::find(diagnostics_.begin(), diagnostics_.end(), note) == diagnostics_.end()) diagnostics_.push_back(note);
                continue;
            }
            const auto auxTarget = [&] {
                PipelineTarget target{WGPUTextureFormat_RGBA16Float, WGPUTextureFormat_Depth32Float,
                    item.side == 2 ? WGPUCullMode_None : item.side == 1 ? WGPUCullMode_Front : WGPUCullMode_Back};
                size_t auxSlot = 0;
                const auto pushAuxFormat = [&](WGPUTextureFormat fmt) {
                    if (auxSlot == 0) target.color = fmt;
                    else target.moreColors[auxSlot - 1] = fmt;
                    ++auxSlot;
                };
                for (const uint8_t bit : {kAuxNormal, kAuxMaterial, kAuxAlbedo, kAuxEmissive, kAuxIndirect})
                    if (auxMask & bit)
                        pushAuxFormat(bit == kAuxMaterial ? WGPUTextureFormat_RG8Unorm : WGPUTextureFormat_RGBA16Float);
                for (std::size_t slot = 0; slot < mrtSlots.size(); ++slot) pushAuxFormat(WGPUTextureFormat_RGBA16Float);
                target.layout = draw.program->pipelineLayout; target.depthWrite = false;
                target.colorWrite = item.colorWrite;
                target.materialColorWrite = item.colorWrite;
                // A transparent draw leaves the named targets untouched: it writes only the custom slots (three's
                // transparent fragment writes its own MRT outputs, not another material's surface targets). After the
                // material's own mask, so a game that masks its sea keeps the named targets' values.
                if (customOnly) {
                    if (namedTargets > 0) target.colorWrite = false;
                    if (namedTargets > 1) target.moreWrites = uint8_t(0xffu << (namedTargets - 1));
                }
                target.depthCompare = auxDepthLessEqual(item.depthWrite, sampleCount_) ? WGPUCompareFunction_LessEqual
                                                                                      : WGPUCompareFunction_Equal;
                target.frontFace = item.frontFace();
                // At 4x the pass draws single-sampled against the colour pass's resolved depth, one sample taken at a
                // sample position, while this pass interpolates at the pixel centre: they differ by up to half a pixel of
                // depth slope, so Equal fails on every surface that is not square to the camera. Test LessEqual (aux_depth.h)
                // with the bias pulling this pass nearer by that slope instead: the nearest surface passes, a surface behind it does not.
                if (sampleCount_ == 4) {
                    target.depthBias = -4; target.depthBiasSlopeScale = -1.5f;
                }
                // ponytail: one depth bias for every aux draw, a transparent MRT draw included; a custom slot behind an
                // opaque silhouette can win by that slope. Split the bias by transparency if a proof ever shows it.
                target.skinIndex = skinIndexFormat(item);
                target.instanceStepMask = instanceStepMask(draw.program->vertex, item);
                lineTopology(target, item);
                return target;
            };
            if (compilation) {
                compilation->push_back(pipelines_->getAsync(draw.program->vertex, fragment, auxTarget()));
                continue;
            }
            const uint64_t auxKey = [&] {
                uint64_t h = 0xcbf29ce484222325ull;
                const auto mix = [&h](uint64_t v) { h = (h ^ v) * 0x100000001b3ull; };
                mix(reinterpret_cast<uintptr_t>(draw.program));
                mix(reinterpret_cast<uintptr_t>(fragment));
                mix(auxMask);
                mix(mrtSlots.size());
                mix(customOnly);
                mix(item.side);
                mix(item.colorWrite);
                mix(item.depthWrite);
                mix(item.frontFace() == WGPUFrontFace_CW);
                mix(static_cast<uint64_t>(item.topology));
                mix(item.indices ? item.indices->scalar() == Scalar::U32 : 0);
                mix(static_cast<uint64_t>(skinIndexFormat(item)));
                mix(instanceStepMask(draw.program->vertex, item));
                mix(sampleCount_);
                return h;
            }();
            WGPURenderPipeline pipeline = nullptr;
            if (item.cache && item.cache->auxPipeline && item.cache->auxTargetKey == auxKey) {
                pipeline = static_cast<WGPURenderPipeline>(item.cache->auxPipeline);
            } else {
                bool deferred = false;
                const PipelineTarget target = auxTarget();
                pipeline = deferUncompiled_ ? pipelines_->getOrDefer(draw.program->vertex, fragment, target, deferred)
                                            : pipelines_->get(draw.program->vertex, fragment, target);
                if (deferred) { incompleteInputs = true; continue; }
                if (!pipeline) throw std::runtime_error("TN_POST_AUX_PIPELINE_REFUSED");
                if (item.cache) {
                    item.cache->auxTargetKey = auxKey;
                    item.cache->auxPipeline = pipeline;
                }
            }
            Planned aux = draw;
            aux.pipeline = pipeline;
            job.auxPlan.push_back(aux);
        }
        if (compilation) return;
        const auto target = [&](bool read, WGPUTexture& texture, WGPUTextureView& view, WGPUTexture& msaaTexture,
                                WGPUTextureView& msaaView, std::initializer_list<const char*> inputs,
                                WGPUTextureFormat format = WGPUTextureFormat_RGBA16Float) {
            if (!read) return;
            if (!texture) {
                WGPUTextureDescriptor desc = {};
                desc.dimension = WGPUTextureDimension_2D; desc.size = {inputWidth_, inputHeight_, 1};
                desc.format = format; desc.mipLevelCount = 1; desc.sampleCount = 1;
                desc.usage = WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopySrc;
                texture = wgpuDeviceCreateTexture(device_, &desc);
                view = view2d(texture, format);
            }
            if (sampleCount_ == 4 && unifiedAux && !msaaTexture) {
                WGPUTextureDescriptor desc = {};
                desc.dimension = WGPUTextureDimension_2D; desc.size = {inputWidth_, inputHeight_, 1};
                desc.format = format; desc.mipLevelCount = 1; desc.sampleCount = 4;
                desc.usage = WGPUTextureUsage_RenderAttachment;
                msaaTexture = wgpuDeviceCreateTexture(device_, &desc);
                msaaView = view2d(msaaTexture, format);
            }
            for (const char* input : inputs) postEffects_->input(input, view);
        };
        target(normalPass, normalTexture_, normalView_, msaaNormalTexture_, msaaNormalView_, {"normal"});
        target(materialPass, materialTexture_, materialView_, msaaMaterialTexture_, msaaMaterialView_,
               {"metalness", "roughness"}, WGPUTextureFormat_RG8Unorm);
        target(albedoPass, albedoTexture_, albedoView_, msaaAlbedoTexture_, msaaAlbedoView_, {"albedo"});
        target(emissivePass, emissiveTexture_, emissiveView_, msaaEmissiveTexture_, msaaEmissiveView_, {"emissive"});
        target(indirectPass, indirectTexture_, indirectView_, msaaIndirectTexture_, msaaIndirectView_,
               {"indirectDiffuse"});
        if (translucentPass) {
            if (!translucentTexture_) {
                WGPUTextureDescriptor desc = {};
                desc.dimension = WGPUTextureDimension_2D; desc.size = {inputWidth_, inputHeight_, 1};
                desc.format = WGPUTextureFormat_RGBA16Float; desc.mipLevelCount = 1; desc.sampleCount = 1;
                desc.usage = WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopySrc;
                translucentTexture_ = wgpuDeviceCreateTexture(device_, &desc);
                translucentView_ = view2d(translucentTexture_, WGPUTextureFormat_RGBA16Float);
            }
            postEffects_->input("translucent", translucentView_);
        }
        // A custom MRT slot's target, allocated on first use at the scene's size and readable by the post graph under
        // the slot's own name (three's PassNode.getTextureNode(slot)).
        for (const auto& name : mrtSlots) {
            WGPUTextureView view = mrtViews_.count(name) ? mrtViews_.at(name) : nullptr;
            if (!view) {
                WGPUTextureDescriptor desc = {};
                desc.dimension = WGPUTextureDimension_2D; desc.size = {inputWidth_, inputHeight_, 1};
                desc.format = WGPUTextureFormat_RGBA16Float; desc.mipLevelCount = 1; desc.sampleCount = 1;
                desc.usage = WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopySrc;
                WGPUTexture texture = wgpuDeviceCreateTexture(device_, &desc);
                view = view2d(texture, WGPUTextureFormat_RGBA16Float);
                mrtTextures_[name] = texture;
                mrtViews_[name] = view;
            }
            if (sampleCount_ == 4 && unifiedAux && !msaaMrtTextures_[name]) {
                WGPUTextureDescriptor desc = {};
                desc.dimension = WGPUTextureDimension_2D; desc.size = {inputWidth_, inputHeight_, 1};
                desc.format = WGPUTextureFormat_RGBA16Float; desc.mipLevelCount = 1; desc.sampleCount = 4;
                desc.usage = WGPUTextureUsage_RenderAttachment;
                WGPUTexture msaaTex = wgpuDeviceCreateTexture(device_, &desc);
                msaaMrtTextures_[name] = msaaTex;
                msaaMrtViews_[name] = view2d(msaaTex, WGPUTextureFormat_RGBA16Float);
            }
            if (postEffects_) postEffects_->input(name, view);
        }
    };
    WGPURenderPipeline pageClear = nullptr;
    if (!virtualShadows_.empty()) {
        if (pageClearVertex_.wgsl.code.empty()) {
            shader::Program clear(shader::Stage::Vertex);
            const auto i = clear.builtin("vertexIndex");
            const auto zero = clear.construct(shader::Type::u32(), {clear.constant(int32_t(0))}), one = clear.construct(shader::Type::u32(), {clear.constant(int32_t(1))});
            const auto x = clear.select(clear.equal(i, one), clear.constant(3.0f), clear.constant(-1.0f));
            const auto y = clear.select(clear.equal(i, zero), clear.constant(3.0f), clear.constant(-1.0f));
            clear.output("position", clear.construct(shader::Type::vec(4), {x, y, clear.constant(1.0f), clear.constant(1.0f)}));
            pageClearVertex_ = shader::buildStage(clear, 0);
        }
        PipelineTarget target{WGPUTextureFormat_Undefined, WGPUTextureFormat_Depth24Plus, WGPUCullMode_None};
        target.depthCompare = WGPUCompareFunction_Always;
        if (compilation) {
            compilation->push_back(pipelines_->getAsync(pageClearVertex_, nullptr, target));
        } else {
            if (!pageClearPipeline_) {
                pageClearPipeline_ = pipelines_->get(pageClearVertex_, nullptr, target);
                if (!pageClearPipeline_) throw std::runtime_error("TN_NATIVE_PIPELINE_REFUSED: virtual page clear");
            }
            pageClear = pageClearPipeline_;
        }
    }
    if (compilation) {
        planAux();
        PipelineTarget target{outputFormat, WGPUTextureFormat_Undefined, WGPUCullMode_None};
        target.layout = outputPipelineLayout_;
        compilation->push_back(pipelines_->getAsync(outputVertex_, &outputFragment_, target));
        const auto texture = [&](const Texture* map) {
            if (map && !map->volume && !map->compressed() && map->hasImage() && map->generateMipmaps &&
                map->bytesPerTexel() == 4 &&
                std::max(map->width(), map->height()) > 1)
                copyPipeline(textureFormat(*map), 0, compilation);
        };
        for (const DrawItem& item : items) {
            texture(item.map); texture(item.normalMap); texture(item.envMap); texture(item.pmremMap);
            for (const Texture* map : item.pbrMaps) texture(map);
            if (item.nodeTextures) for (const auto& [name, map] : *item.nodeTextures) texture(map);
            if (item.background && item.map) {
                const auto conversion = shader::buildEquirectangularCube();
                const auto vs = shader::buildStage(conversion.vertex, 0), fs = shader::buildStage(conversion.fragment, 0);
                // Match backgroundCube's render attachment format even when its source is block-compressed.
                PipelineTarget cube{rgbaTextureFormat(*item.map), WGPUTextureFormat_Undefined, WGPUCullMode_None};
                compilation->push_back(pipelines_->getAsync(vs, &fs, cube));
            }
        }
        return id;
    }

    if (sharedView) {
        namespace vu = shader::view_uniforms;
        const uint64_t newSliceBytes = aligned(vu::kHeaderBytes + uint64_t(maxViewLights) * vu::kLightBytes);
        const uint64_t kShadowSliceBytes = aligned(vu::kHeaderBytes);
        const auto fillSlices = [&](const std::vector<ViewSliceData>& slices, uint64_t stride, std::vector<uint8_t>& out) {
            out.assign(slices.size() * stride, 0);
            for (std::size_t s = 0; s < slices.size(); ++s) {
                const ViewSliceData& vs = slices[s];
                std::span<uint8_t> slice(out.data() + s * stride, stride);
                vu::writeScalars(slice, vu::kViewMatrix, vs.view);
                vu::writeScalars(slice, vu::kProjectionMatrix, vs.projection);
                vu::writeMat3(slice, vu::kViewNormalMatrix, normalMatrix(vs.view));
                vu::writeScalars(slice, vu::kCameraWorldMatrix, vs.cameraWorld);
                vu::writeScalars(slice, vu::kCameraProjectionMatrix, vs.cameraProjection);
                vu::writeScalars(slice, vu::kUnjitteredProjection, vs.unjitteredProjection);
                vu::writeScalars(slice, vu::kPreviousProjection, vs.previousProjection);
                vu::writeScalars(slice, vu::kPreviousView, vs.previousView);
                vu::writeScalars(slice, vu::kCameraPosition, vs.cameraPosition);
                vu::writeScalars(slice, vu::kCameraNear, std::array<double, 1>{vs.nearPlane});
                vu::writeScalars(slice, vu::kCameraFar, std::array<double, 1>{vs.farPlane});
                const std::array<double, 2> screen{double(inputWidth_), double(inputHeight_)};
                vu::writeScalars(slice, vu::kScreenSize, screen);
                if (!vs.isShadow) {
                    vu::writeScalars(slice, vu::kShadowNoiseFrame, std::array<double, 1>{shadowNoiseFrame()});
                    vu::writeScalars(slice, vu::kViewMipBias, std::array<double, 1>{viewMipBias()});
                    vu::writeScalars(slice, vu::kHemisphereDirection, lights.hemisphereUp);
                    if (!vs.selective) {
                        vu::writeScalars(slice, vu::kHemisphereSky, lights.hemisphereSky);
                        vu::writeScalars(slice, vu::kHemisphereGround, lights.hemisphereGround);
                        vu::writeScalars(slice, vu::kAmbient, lights.ambient);
                    } else {
                        const auto listed = [&](uint64_t lightId) {
                            return std::find(vs.lightSelection.begin(), vs.lightSelection.end(), lightId) != vs.lightSelection.end();
                        };
                        std::array<double, 3> ambient{0, 0, 0};
                        for (const auto& [lightId, term] : lights.ambients)
                            if (listed(lightId)) for (int c = 0; c < 3; ++c) ambient[c] += term[c];
                        vu::writeScalars(slice, vu::kAmbient, ambient);
                        for (const auto& hemisphere : lights.hemispheres) {
                            if (!listed(hemisphere.id)) continue;
                            vu::writeScalars(slice, vu::kHemisphereSky, hemisphere.sky);
                            vu::writeScalars(slice, vu::kHemisphereGround, hemisphere.ground);
                            vu::writeScalars(slice, vu::kHemisphereDirection, hemisphere.up);
                            break;
                        }
                    }
                    for (std::size_t i = 0; i < lights.direct.size(); ++i) {
                        const DirectLight& l = lights.direct[i];
                        const uint32_t lb = vu::kHeaderBytes + uint32_t(i) * vu::kLightBytes;
                        vu::writeScalars(slice, lb + vu::kLightColor, l.color);
                        vu::writeScalars(slice, lb + vu::kLightDirection, rotate(vs.view, l.direction));
                        vu::writeScalars(slice, lb + vu::kLightAxis, rotate(vs.view, l.direction));
                        vu::writeScalars(slice, lb + vu::kLightPosition, transformPoint(vs.view, l.position));
                        vu::writeScalars(slice, lb + vu::kLightDistance, std::array<double, 1>{l.distance});
                        vu::writeScalars(slice, lb + vu::kLightDecay, std::array<double, 1>{l.decay});
                        vu::writeScalars(slice, lb + vu::kLightSourceRadius, std::array<double, 1>{l.sourceRadius});
                        vu::writeScalars(slice, lb + vu::kLightConeCos, std::array<double, 1>{l.coneCos});
                        vu::writeScalars(slice, lb + vu::kLightPenumbraCos, std::array<double, 1>{l.penumbraCos});
                        if (l.shadow && !skipShadows_) {
                            vu::writeScalars(slice, lb + vu::kLightShadowMatrix, l.shadow->matrix);
                            vu::writeScalars(slice, lb + vu::kLightShadowBias, std::array<double, 1>{l.shadow->bias});
                            vu::writeScalars(slice, lb + vu::kLightShadowNormalBias, std::array<double, 1>{l.shadow->normalBias});
                            vu::writeScalars(slice, lb + vu::kLightShadowRadius, std::array<double, 1>{l.shadow->radius});
                            vu::writeScalars(slice, lb + vu::kLightShadowMapSize,
                                             std::array<double, 2>{double(mapExtent(i)[0]), double(mapExtent(i)[1])});
                            vu::writeScalars(slice, lb + vu::kLightShadowIntensity, std::array<double, 1>{l.shadow->intensity});
                            vu::writeScalars(slice, lb + vu::kLightShadowNear, std::array<double, 1>{l.shadow->near});
                            vu::writeScalars(slice, lb + vu::kLightShadowFar, std::array<double, 1>{l.shadow->far});
                            if (const auto& soft = l.shadow->sourceRadiusFilter) {
                                vu::writeScalars(slice, lb + vu::kLightShadowSourceRadius,
                                                 std::array<double, 4>{(*soft)[0], l.shadow->tanHalfFov, (*soft)[1], (*soft)[2]});
                                vu::writeScalars(slice, lb + vu::kLightShadowPenumbraScale, std::array<double, 1>{(*soft)[3]});
                            }
                        }
                    }
                }
            }
        };
        fillSlices(viewSlices, newSliceBytes, viewUniforms_);
        // A frame without shadow slices (a render-target quad, an unshadowed scene) that held none before has no
        // shadow view bytes to write: no draw binds the shadow view group, which the first shadow slice creates.
        const bool shadowViews = !shadowViewSlices.empty() || !shadowViewUniforms_.empty() || !uploadedShadowViewUniforms_.empty();
        if (shadowViews) fillSlices(shadowViewSlices, kShadowSliceBytes, shadowViewUniforms_);
        const auto patchViewOffsets = [&](std::vector<Planned>& draws) {
            for (Planned& p : draws)
                p.viewOffset *= static_cast<uint32_t>(p.shadowViewSlice ? kShadowSliceBytes : newSliceBytes);
        };
        patchViewOffsets(plan);
        patchViewOffsets(velocityPlan);
        patchViewOffsets(job.auxPlan);
        patchViewOffsets(job.translucentPlan);
        for (ShadowPass& pass : shadowPasses) patchViewOffsets(pass.draws);
        const auto syncViewBuffer = [&](Handle& buffer, uint64_t& capacity, uint64_t& storedSliceBytes,
                                        WGPUBindGroup& group, const std::vector<uint8_t>& src,
                                        std::vector<uint8_t>& uploaded, uint64_t stride, uint64_t minCap) {
            if (src.size() > capacity || stride != storedSliceBytes || !group) {
                if (capacity != 0) gpu_.destroy(buffer);
                capacity = std::max<uint64_t>(src.size() * 2, minCap);
                storedSliceBytes = stride;
                buffer = gpu_.createBuffer(capacity, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst);
                uploaded.clear();
                dropBundles();
                if (group) wgpuBindGroupRelease(group);
                WGPUBindGroupEntry entry{};
                entry.binding = 0;
                entry.buffer = gpu_.buffer(buffer);
                entry.offset = 0;
                entry.size = storedSliceBytes;
                WGPUBindGroupDescriptor groupDesc{};
                groupDesc.layout = viewLayout_;
                groupDesc.entryCount = 1;
                groupDesc.entries = &entry;
                group = wgpuDeviceCreateBindGroup(device_, &groupDesc);
            }
            const uint64_t bytes = src.size();
            const uint64_t commonBytes = std::min<uint64_t>(uploaded.size(), bytes);
            if (bytes != 0 && uploaded.empty()) {
                gpu_.writeBuffer(buffer, 0, src.data(), bytes);
                uploaded = src;
                waste::debugAdd(waste::counters().uniformUploadBytes, bytes);
            } else if (bytes != 0) {
                uint64_t firstDirty = bytes;
                for (uint64_t at = 0; at < commonBytes; at += stride) {
                    if (!sameBytes(uploaded.data() + at, src.data() + at, stride)) {
                        firstDirty = at;
                        break;
                    }
                }
                if (firstDirty == bytes && bytes > commonBytes) firstDirty = commonBytes;
                if (firstDirty < bytes) {
                    const uint64_t writeBytes = bytes - firstDirty;
                    gpu_.writeBuffer(buffer, firstDirty, src.data() + firstDirty, writeBytes);
                    uploaded.resize(bytes);
                    std::memcpy(uploaded.data() + firstDirty, src.data() + firstDirty, writeBytes);
                    waste::debugAdd(waste::counters().uniformUploadBytes, writeBytes);
                } else if (uploaded.size() != bytes) {
                    uploaded.resize(bytes);
                }
            } else if (!uploaded.empty()) {
                uploaded.clear();
            }
        };
        syncViewBuffer(viewBuffer_, viewCapacity_, viewSliceBytes_, viewGroup_, viewUniforms_, uploadedViewUniforms_, newSliceBytes, 16 * 1024);
        if (shadowViews) syncViewBuffer(shadowViewBuffer_, shadowViewCapacity_, shadowViewSliceBytes_, shadowViewGroup_, shadowViewUniforms_, uploadedShadowViewUniforms_, kShadowSliceBytes, 8 * 1024);
    }

    if (frameUniforms_.size() > uniformCapacity_) {
        if (uniformCapacity_ != 0) gpu_.destroy(uniformBuffer_);
        uniformCapacity_ = std::max<uint64_t>(frameUniforms_.size() * 2, 64 * 1024);
        uniformBuffer_ = gpu_.createBuffer(uniformCapacity_, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst);
        uploadedUniforms_.clear();  // a new buffer has nothing of the old arena in it
        rebuildGroups();
    } else if (shadowMapsChanged_) {
        rebuildGroups();
    }
    shadowMapsChanged_ = false;
    // FM2: only the bytes that changed since the last upload cross to the GPU, so a frame whose slots did not move —
    // a still camera over still objects — sends nothing instead of the whole arena. A moving camera still rewrites
    // every slot, because each draw's block carries the view and the view-space light slab: only a second binding
    // for the frame's own slab takes that share out of every draw's block. The scan is per uniform block (a slot is
    // 256-byte aligned, so a slot that moved re-sends whole), and a mostly-dirty arena still makes one write, so
    // this never costs more calls than the single write it replaced. The arena is read once: a block scan that stops
    // as soon as the arena is mostly dirty answers what a whole-arena compare before it would have said.
    const uint64_t uniformBytes = frameUniforms_.size();
    // PRD-913 Phase 1 (debug only): what the dirty scan reads, and what reading it costs.
    const bool uniformScanTimed = waste::debugEnabled().load(std::memory_order_relaxed);
    const auto uniformScanStart =
        uniformScanTimed ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
    const uint64_t common = std::min<uint64_t>(uploadedUniforms_.size(), uniformBytes);
    const auto countUniformScan = [&](uint64_t scannedBytes) {
        waste::debugAdd(waste::counters().uniformMemcmpBytes, scannedBytes);
        waste::debugAdd(waste::counters().uniformMemcmpMicros,
            static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::nanoseconds>(
                std::chrono::steady_clock::now() - uniformScanStart).count()) / 1000);
    };
    if (uniformBytes != 0 && uploadedUniforms_.empty()) {
        gpu_.writeBuffer(uniformBuffer_, 0, frameUniforms_.data(), uniformBytes);  // a grown arena: all of it once
        uploadedUniforms_.assign(frameUniforms_.begin(), frameUniforms_.end());
        waste::debugAdd(waste::counters().uniformUploadBytes, uniformBytes);
    } else if (uniformBytes != 0) {
        constexpr uint64_t kUniformBlock = kUniformAlign;  // one block's granularity
        // Every block is kUniformAlign bytes, so a run's length is a multiple of 4, as writeBuffer requires.
        static_assert(kUniformAlign % 4 == 0);
        uniformDirtyRanges_.clear();
        uint64_t runStart = 0, runEnd = 0, dirty = uniformBytes > common ? (uniformBytes - common) : 0;
        const auto closeRun = [&] {
            if (runEnd != runStart) uniformDirtyRanges_.emplace_back(runStart, runEnd - runStart);
            runStart = runEnd = 0;
        };
        // The bytes past the last upload are new, so they are already dirty; a scan only pays while they are few.
        if (common > 0 && dirty * 2 < uniformBytes) {
            uint64_t scannedBytes = 0;
            for (uint64_t at = 0; at < common; at += kUniformBlock) {
                const uint64_t end = std::min(at + kUniformBlock, common);
                scannedBytes = end;
                if (!sameBytes(frameUniforms_.data() + at, uploadedUniforms_.data() + at, end - at)) {
                    if (runEnd == runStart) runStart = at;
                    runEnd = end;
                    dirty += end - at;
                    if (dirty * 2 >= uniformBytes) break;
                } else {
                    closeRun();
                }
            }
            closeRun();
            if (uniformScanTimed) countUniformScan(scannedBytes);  // the scan's cost stops at the compare loop, not at the writes
        } else if (uniformScanTimed && common > 0) {
            countUniformScan(common);
        }
        if (dirty * 2 >= uniformBytes) {  // mostly dirty: one write is cheaper than scanning & split calls
            gpu_.writeBuffer(uniformBuffer_, 0, frameUniforms_.data(), uniformBytes);
            uploadedUniforms_.assign(frameUniforms_.begin(), frameUniforms_.end());
            dirty = uniformBytes;
        } else if (uniformBytes != common || dirty != 0) {
            // Nothing to send only when the arena is the same size and every block matched: then no write, no
            // resize, and the scan above was the whole cost of the frame's uniform upload.
            if (uniformBytes > common) {
                if (!uniformDirtyRanges_.empty() &&
                    uniformDirtyRanges_.back().first + uniformDirtyRanges_.back().second == common) {
                    uniformDirtyRanges_.back().second += uniformBytes - common;
                } else {
                    uniformDirtyRanges_.emplace_back(common, uniformBytes - common);
                }
            }
            uploadedUniforms_.resize(uniformBytes);
            for (const auto& [offset, length] : uniformDirtyRanges_) {
                gpu_.writeBuffer(uniformBuffer_, offset, frameUniforms_.data() + offset, length);
                std::memcpy(uploadedUniforms_.data() + offset, frameUniforms_.data() + offset, length);
            }
        }
        waste::debugAdd(waste::counters().uniformUploadBytes, dirty);
    } else if (uniformScanTimed) {
        countUniformScan(uniformBytes);
    }
    job.uniformBytes = frameUniforms_.size() + (sharedView ? viewUniforms_.size() + shadowViewUniforms_.size() : 0);
    bool jointBufferMoved = false;
    bool instancesUploaded = false;
    // PRD-913 Phase 1 (debug only): the bytes the storage upload's same-bytes scan reads, and what reading them costs.
    const bool storageScanTimed = waste::debugEnabled().load(std::memory_order_relaxed);
    uint64_t storageScanNanos = 0, storageScanBytes = 0;
    for (auto& [name, storage] : storages_) {
        if (storage.data.empty() && !jointPrefix) continue;
        const uint64_t prefix = name == "boneMatrices" ? jointPrefix : 0;
        if (prefix + storage.data.size() * 4 > storage.capacity) {
            const Handle outgrown = storage.buffer;
            storage.capacity = std::max<uint64_t>((prefix + storage.data.size() * 4) * 2, 64 * 1024);
            jointBufferMoved = jointBufferMoved || (name == "boneMatrices" && jointPrefix);
            storage.buffer = gpu_.createBuffer(storage.capacity, WGPUBufferUsage_Storage | WGPUBufferUsage_CopyDst | WGPUBufferUsage_CopySrc);
            // The GPU moves the bytes it holds to the larger buffer, so only the new ones cross to it: a crowd or a field
            // that comes into view used to send every instance of the scene again in one frame.
            const Handle& last = storage.uploadedBuffer;
            const bool current = last.type == outgrown.type && last.context == outgrown.context &&
                                 last.index == outgrown.index && last.generation == outgrown.generation;
            if (current && storage.uploadedPrefix == prefix && gpu_.copyBuffer(outgrown, storage.buffer, prefix, storage.uploaded.size())) {
                storage.uploadedBuffer = storage.buffer;
            } else {
                storage.uploaded.clear();
                storage.uploadedBuffer = Handle{};
            }
            gpu_.destroy(outgrown);
            rebuildGroups();
        }
        if (storage.data.empty()) continue;
        const uint64_t bytes = storage.data.size() * 4;
        const auto* source = reinterpret_cast<const uint8_t*>(storage.data.data());
        const Handle& target = storage.buffer;
        const bool sameBuffer = storage.uploadedBuffer.type == target.type &&
                                storage.uploadedBuffer.context == target.context &&
                                storage.uploadedBuffer.index == target.index &&
                                storage.uploadedBuffer.generation == target.generation;
        // TR1: of the bytes the GPU already holds at this offset only the blocks that differ cross to it, and the bytes
        // past the old end are new; a buffer or offset that moved starts over with all of it. A draw whose bytes did not
        // change (a still crowd, a draw that kept its place in `instances`) sends nothing, whatever its neighbours do.
        const uint64_t held = sameBuffer && storage.uploadedPrefix == prefix ? std::min<uint64_t>(storage.uploaded.size(), bytes) : 0;
        constexpr uint64_t kStorageBlock = 256;  // a multiple of 4: writeBuffer takes whole words
        constexpr std::size_t kMaxWrites = 32, kMaxPaletteWrites = 32;
        auto& ranges = uniformDirtyRanges_;  // the uniform upload above is done with it
        ranges.clear();
        const auto dirty = [&](uint64_t at, uint64_t end) {
            if (!ranges.empty() && ranges.back().first + ranges.back().second == at) ranges.back().second = end - ranges.back().first;
            else ranges.emplace_back(at, end - at);
        };
        // `instances` scans only what this plan copied (a place whose stores did not move was left alone and already
        // matches the GPU) and the shadow rows past the places. A palette scans all it holds, one 4x4 at a time: a
        // crowd slot whose pose held kept its bytes, so only the moved slots cross (PRD-878).
        const bool instances = name == "instances";
        const bool boneBuffer = name == "boneMatrices";
        const uint64_t block = instances ? kStorageBlock : 16 * sizeof(float);
        bool mostlyDirty = false;
        if (persistentGpuScene && instances) {
            const uint64_t tail = std::min(instanceTop_ * 4, held);
            uint64_t dirtyBytes = (tail < held ? (held - tail) : 0) + (bytes > held ? (bytes - held) : 0);
            const auto addRange = [&](uint64_t offset, uint64_t len) {
                if (!ranges.empty() && offset <= ranges.back().first + ranges.back().second) {
                    const uint64_t backEnd = ranges.back().first + ranges.back().second;
                    const uint64_t nextEnd = std::max(backEnd, offset + len);
                    ranges.back().second = nextEnd - ranges.back().first;
                    return nextEnd - backEnd;
                }
                ranges.emplace_back(offset, len);
                return len;
            };
            std::sort(instanceDirectWrites_.begin(), instanceDirectWrites_.end());
            for (const auto& [offset, len] : instanceDirectWrites_) {
                if (offset >= held || len == 0) continue;
                const uint64_t clampedEnd = std::min(offset + len, held);
                dirtyBytes += addRange(offset, clampedEnd - offset);
            }
            mostlyDirty = dirtyBytes * 2 >= bytes;
            if (!mostlyDirty && !instanceDiffSpans_.empty()) {
                std::sort(instanceDiffSpans_.begin(), instanceDiffSpans_.end());
                for (const auto& [offset, len] : instanceDiffSpans_) {
                    if (offset >= held || len == 0) continue;
                    const uint64_t clampedEnd = std::min(offset + len, held);
                    for (uint64_t at = offset; at < clampedEnd; at += block) {
                        const uint64_t end = std::min(at + block, clampedEnd);
                        if (!sameBytes(source + at, storage.uploaded.data() + at, end - at)) {
                            dirty(at, end);
                            dirtyBytes += end - at;
                            if (dirtyBytes * 2 >= bytes) {
                                mostlyDirty = true;
                                break;
                            }
                        }
                    }
                    if (mostlyDirty) break;
                }
                if (!mostlyDirty && ranges.size() > 1) {
                    std::sort(ranges.begin(), ranges.end());
                    std::size_t merged = 0;
                    for (const auto& r : ranges) {
                        if (merged > 0 && r.first <= ranges[merged - 1].first + ranges[merged - 1].second) {
                            const uint64_t end = std::max(ranges[merged - 1].first + ranges[merged - 1].second, r.first + r.second);
                            ranges[merged - 1].second = end - ranges[merged - 1].first;
                        } else {
                            ranges[merged++] = r;
                        }
                    }
                    ranges.resize(merged);
                }
            }
            if (!mostlyDirty) {
                if (tail < held) addRange(tail, held - tail);
                if (bytes > held) addRange(held, bytes - held);
            }
        } else if (persistentGpuScene && boneBuffer) {
            const bool sameBoneHandle = lastBoneBuffer_.type == target.type &&
                                        lastBoneBuffer_.context == target.context &&
                                        lastBoneBuffer_.index == target.index &&
                                        lastBoneBuffer_.generation == target.generation;
            bool layoutMatches = sameBuffer && sameBoneHandle && lastBonePrefix_ == prefix &&
                                 storage.uploadedPrefix == prefix &&
                                 lastBonePlacements_.size() == bonePlacements_.size() && bytes == held;
            for (std::size_t bi = 0; layoutMatches && bi < bonePlacements_.size(); ++bi) {
                if (bonePlacements_[bi].ptr != lastBonePlacements_[bi].ptr ||
                    bonePlacements_[bi].offsetBytes != lastBonePlacements_[bi].offsetBytes ||
                    bonePlacements_[bi].sizeBytes != lastBonePlacements_[bi].sizeBytes)
                    layoutMatches = false;
            }
            constexpr uint64_t kBoneBytes = 16 * sizeof(float);
            uint64_t dirtyBytes = bytes > held ? (bytes - held) : 0;
            mostlyDirty = dirtyBytes * 2 >= bytes;
            if (!mostlyDirty && layoutMatches) {
                for (std::size_t bi = 0; bi < bonePlacements_.size(); ++bi) {
                    if (bonePlacements_[bi].version == 0 || bonePlacements_[bi].version != lastBonePlacements_[bi].version) {
                        const uint64_t rel = bonePlacements_[bi].offsetBytes - prefix;
                        const uint64_t end = std::min(rel + bonePlacements_[bi].sizeBytes, held);
                        for (uint64_t at = rel; at < end; at += kBoneBytes) {
                            const uint64_t chunkEnd = std::min(at + kBoneBytes, end);
                            if (!sameBytes(source + at, storage.uploaded.data() + at, chunkEnd - at)) {
                                dirty(at, chunkEnd);
                                dirtyBytes += chunkEnd - at;
                                if (dirtyBytes * 2 >= bytes) {
                                    mostlyDirty = true;
                                    break;
                                }
                            }
                        }
                        if (mostlyDirty) break;
                    }
                }
            } else if (!mostlyDirty) {
                for (uint64_t at = 0; at < held; at += kBoneBytes) {
                    const uint64_t chunkEnd = std::min(at + kBoneBytes, held);
                    if (!sameBytes(source + at, storage.uploaded.data() + at, chunkEnd - at)) {
                        dirty(at, chunkEnd);
                        dirtyBytes += chunkEnd - at;
                        if (dirtyBytes * 2 >= bytes) {
                            mostlyDirty = true;
                            break;
                        }
                    }
                }
                if (!mostlyDirty && bytes > held) dirty(held, bytes);
            }
        } else {
            auto& spans = instanceScan_;
            spans.clear();
            if (instances) {
                std::sort(instanceDirty_.begin(), instanceDirty_.end());
                for (const auto& [offset, count] : instanceDirty_) {
                    const uint64_t at = offset * 4, end = std::min((offset + count) * 4, held);
                    if (at >= end) continue;
                    if (!spans.empty() && at <= spans.back().second) spans.back().second = std::max(spans.back().second, end);
                    else spans.emplace_back(at, end);
                }
            }
            const uint64_t tail = instances ? std::min(instanceTop_ * 4, held) : 0;
            if (tail < held) spans.emplace_back(tail, held);
            uint64_t dirtyBytes = bytes > held ? (bytes - held) : 0;
            mostlyDirty = dirtyBytes * 2 >= bytes;
            for (const auto& [from, to] : spans) {
                if (mostlyDirty) break;
                const auto spanScanStart =
                    storageScanTimed ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
                uint64_t scannedTo = from;
                for (uint64_t at = from; at < to; at += block) {
                    const uint64_t end = std::min(at + block, to);
                    scannedTo = end;
                    if (!sameBytes(source + at, storage.uploaded.data() + at, end - at)) {
                        dirty(at, end);
                        dirtyBytes += end - at;
                        if (dirtyBytes * 2 >= bytes) {
                            mostlyDirty = true;
                            break;
                        }
                    }
                }
                if (storageScanTimed) {
                    storageScanNanos += static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::nanoseconds>(
                        std::chrono::steady_clock::now() - spanScanStart).count());
                    storageScanBytes += scannedTo - from;
                }
            }
            if (!mostlyDirty && bytes > held) dirty(held, bytes);
        }
        if (!mostlyDirty && ranges.empty()) {
            storage.uploaded.resize(bytes);  // it shrank: the bytes that remain are the ones the GPU holds
            instancesUploaded = instancesUploaded || instances;
            if (persistentGpuScene && boneBuffer) {
                lastBonePlacements_ = bonePlacements_;
                lastBoneBuffer_ = target;
                lastBonePrefix_ = prefix;
            }
            continue;
        }
        if (mostlyDirty) ranges.assign(1, {0, bytes});
        else coalesceDirtyRanges(ranges, instances ? kMaxWrites : kMaxPaletteWrites, dirtyGapScratch_);
        // PRD-775 Phase 3: never write the GPU-owned page entries. Split any range that straddles them.
        if (storage.gpuOwnedEndByte > storage.gpuOwnedStartByte) {
            const uint64_t gpuStart = std::min(storage.gpuOwnedStartByte, bytes);
            const uint64_t gpuEnd = std::min(storage.gpuOwnedEndByte, bytes);
            if (gpuStart < gpuEnd) {
                std::vector<std::pair<uint64_t, uint64_t>> trimmed;
                trimmed.reserve(ranges.size() + 1);
                for (const auto& [offset, length] : ranges) {
                    const uint64_t end = offset + length;
                    if (end <= gpuStart || offset >= gpuEnd) { trimmed.emplace_back(offset, length); continue; }
                    if (offset < gpuStart) trimmed.emplace_back(offset, gpuStart - offset);
                    if (end > gpuEnd) trimmed.emplace_back(gpuEnd, end - gpuEnd);
                }
                ranges = std::move(trimmed);
            }
        }
        storage.uploaded.resize(bytes);
        bool written = true;
        for (const auto& [offset, length] : ranges) {
            if (gpu_.writeBuffer(target, prefix + offset, source + offset, length) != GpuStatus::Ok) { written = false; break; }
            std::memcpy(storage.uploaded.data() + offset, source + offset, length);
        }
        if (written) {
            storage.uploadedBuffer = target;
            storage.uploadedPrefix = prefix;
            instancesUploaded = instancesUploaded || instances;
            if (persistentGpuScene && boneBuffer) {
                lastBonePlacements_ = bonePlacements_;
                lastBoneBuffer_ = target;
                lastBonePrefix_ = prefix;
            }
        } else {  // the copy no longer says what the GPU holds: the next frame sends all of it
            storage.uploaded.clear();
            storage.uploadedBuffer = Handle{};
            if (boneBuffer) {
                lastBonePlacements_.clear();
                lastBoneBuffer_ = Handle{};
            }
        }
    }
    if (storageScanTimed) {
        waste::debugAdd(waste::counters().storageSameBytesScanned, storageScanBytes);
        waste::debugAdd(waste::counters().storageSameBytesMicros, storageScanNanos / 1000);
    }

    if (instancesUploaded)  // the GPU holds what these places hold: the next plan may leave a place with this stamp alone
        for (auto& [slot, stamp] : instancePlanned_) slot->stamp = stamp, slot->stamped = true;
    if (jointPrefix && !compilation) {
        if (jointBufferMoved && !bindGpuJoints(gpuJoints_)) throw std::runtime_error("TN_GPU_JOINTS: output resize refused");
        // Culled rigs keep disjoint trailing slots; no Bone data is inspected or repacked.
        for (uint32_t rig = 0; rig < jointOutputs.size(); ++rig) if (jointOutputs[rig] == UINT32_MAX) {
            jointOutputs[rig] = jointWritten;
            jointWritten += gpuJoints_->topology[rig].count;
        }
        if (!gpuJointPass_ || !gpuJointPass_->remapOutputs(jointOutputs) ||
            gpu_.writeBuffer(gpuJointLocals_, 0, gpuJoints_->locals->data(), gpuJoints_->locals->size() * 4) != GpuStatus::Ok ||
            !gpuJointPass_->dispatch(encoder)) {
            gpuJoints_->revoke();
            throw std::runtime_error("TN_GPU_JOINTS: dispatch refused before submission");
        }
    }
    // Storage that outgrew its previous copy: the copy grows now, its draws skipped velocity this frame, and the copy after
    // the velocity pass fills it for the next.
    if (!compilation) job.instancesMutated = instanceCopies > 0 || instances.size() * 4 != previousStorageBytes_[1];
    for (std::size_t k = 0; k < kPreviousStorages.size(); ++k) {
        FrameStorage& previous = storages_.at(std::string("traaPrevious_") + kPreviousStorages[k]);
        if (job.previousBytes[k] <= previous.capacity) continue;
        gpu_.destroy(previous.buffer);
        previous.capacity = std::max<uint64_t>(job.previousBytes[k] * 2, 64 * 1024);
        previous.buffer = gpu_.createBuffer(previous.capacity,
            WGPUBufferUsage_Storage | WGPUBufferUsage_CopyDst | WGPUBufferUsage_CopySrc);
        rebuildGroups();
    }

    const auto graphKeyOf = [&](const DrawItem& item) {
        std::string key;
        if (item.nodeTextures)
            for (const auto& [label, texture] : *item.nodeTextures) {
                const MaterialTexture* gpu = materialTexture(*texture, false, false, false, true);
                key += "|" + label + "," + std::to_string(reinterpret_cast<uintptr_t>(gpu->view)) + "," +
                       std::to_string(reinterpret_cast<uintptr_t>(gpu->sampler));
            }
        return key;
    };
    // A vertex stage that samples graph textures (a positionNode's displacement map) binds them per
    // draw, in the main pass and the shadow passes alike; only resolve graphKey when vertexPerDraw holds.
    const auto vertexGroupOf = [&](const Planned& p) -> WGPUBindGroup {
        if (!probesOf(*p.program).vertexPerDraw) return nullptr;
        const std::string vertexKey =
            "vertex|" + std::to_string(reinterpret_cast<uintptr_t>(p.program)) + graphKeyOf(*p.item);
        const auto found = mapGroups_.find(vertexKey);
        if (found != mapGroups_.end()) return found->second;
        return mapGroups_.emplace(vertexKey, bindGroup(p.program->layouts[0], p.program->vertex, uniformBuffer_,
                                  lutView_, lutSampler_, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
                                  nullptr, nullptr, nullptr, p.item->nodeTextures)).first->second;
    };

    // A draw's fragment group depends on its program, its textures (identity and version, which the
    // descriptor derives from) and the group epoch (a rebuilt uniform buffer or dropped groups). Equal
    // keys mean the record's cached group can be bound without rebuilding it or its key string.
    const auto textureToken = [](const Texture* t) -> uint64_t {
        if (!t) return 0;
        uint64_t h = reinterpret_cast<uintptr_t>(t);
        return h ^ (uint64_t(t->version()) + 0x9e3779b97f4a7c15ull + (h << 6) + (h >> 2));
    };
    uint64_t postStamp = 0;  // postViewsStamp(), read once after the views refresh below, not per draw
    const auto drawGroupKey = [&](const Planned& p) {
        const DrawItem& item = *p.item;
        uint64_t h = 0xcbf29ce484222325ull;
        const auto mix = [&h](uint64_t v) { h = (h ^ v) * 0x100000001b3ull; };
        mix(reinterpret_cast<uintptr_t>(p.program));
        mix(textureToken(item.map)); mix(textureToken(item.normalMap));
        for (const Texture* t : item.pbrMaps) mix(textureToken(t));
        mix(textureToken(item.envMap)); mix(textureToken(item.pmremMap));
        if (item.reflectors)
            for (const GraphReflector& mirror : *item.reflectors) {
                mix(hashBytes(mirror.name.data(), mirror.name.size()));
                mix(reinterpret_cast<uintptr_t>(mirror.view));
                mix(reinterpret_cast<uintptr_t>(mirror.sampler));
            }
        mix(postStamp);  // a node may sample a post texture
        if (item.nodeTextures)
            for (const auto& [label, texture] : *item.nodeTextures) {
                mix(hashBytes(label.data(), label.size()));
                mix(textureToken(texture));
            }
        mix(reinterpret_cast<uintptr_t>(viewportColorView_));
        mix(reinterpret_cast<uintptr_t>(viewportDepthView_));
        mix(groupEpoch_);
        mix(viewEpoch_);
        return h;
    };

    // Refresh every view before selecting groups: a later upload invalidates groups of earlier draws.
    const auto loadTextures = [&](const DrawItem& item) {
        if (item.normalMap) materialTexture(*item.normalMap, !compilation, true);
        for (const Texture* texture : item.pbrMaps) if (texture) materialTexture(*texture, !compilation);
        if (item.map) {
            if (item.background) backgroundCube(*item.map);
            else materialTexture(*item.map, !compilation, false, maskedMap(item));
        }
        if (item.envMap) environment(*item.envMap);
        if (item.pmremMap) environment(*item.pmremMap);
        if (item.nodeTextures)
            for (const auto& [label, texture] : *item.nodeTextures) if (texture) materialTexture(*texture, false, false, false, true);
    };
    for (const Planned& p : plan) loadTextures(*p.item);
    for (const DrawItem* item : deferredDraws) if (item->instanceCount != 0) loadTextures(*item);
    // The post graph's textures are read after the plan; a render target's view that moves there would drop
    // the groups chosen below, so it moves here. A shadow draw's vertex group follows for the same reason.
    for (size_t i = 0; i < postTextureNodes_.size(); ++i) {
        const auto* source = static_cast<const Texture*>(postTextureNodes_[i]->textureObject().get());
        if (source != postTextures_[i].second) releaseOutputGroup();
        postTextures_[i].second = source;
    }
    for (const auto& texture : postTextures_) materialTexture(*texture.second);
    for (const ShadowPass& pass : shadowPasses)
        for (const Planned& draw : pass.draws)
            // A masked caster outside the view is in no main draw, so its textures load here or not before the choice.
            if (draw.item->material->alphaHash || probesOf(*draw.program).fragmentPerDraw) {
                if (draw.item->map) materialTexture(*draw.item->map, !compilation);
                if (draw.item->nodeTextures)
                    for (const auto& [label, texture] : *draw.item->nodeTextures) if (texture) materialTexture(*texture, false, false, false, true);
            }
    // Read before the first choice: a drop from here on leaves a chosen group released, and encodeFrame refuses it.
    const uint64_t groupsChosenAt = groupEpoch_;
    for (Planned& draw : velocityPlan) draw.vertexGroup = vertexGroupOf(draw);
    for (ShadowPass& pass : shadowPasses)
        for (Planned& draw : pass.draws) {
            draw.vertexGroup = vertexGroupOf(draw);
            if (!draw.item->material->alphaHash || !draw.item->map) continue;
            const MaterialTexture* map = materialTexture(*draw.item->map, !compilation);
            // Keyed by the views it binds, not by a string built from their addresses: a page redraws its casters
            // every frame, and three concatenations per draw per frame bought nothing the pointers do not.
            const DepthMapGroupKey key{draw.program, map->view, map->sampler, true};
            const auto found = depthMapGroups_.find(key);
            draw.mapGroup = found != depthMapGroups_.end() ? found->second :
                depthMapGroups_.emplace(key, bindGroup(draw.program->layouts[1], draw.program->fragment, uniformBuffer_,
                    lutView_, lutSampler_, map->view, map->sampler)).first->second;
        }

    postStamp = postViewsStamp();
    // A mapped draw's fragment group binds its own texture and sampler beside the frame's uniforms.
    // Created here, after the uniform buffer exists; cached per program and texture.
    for (Planned& p : plan) {
        const bool readsPbr = std::any_of(p.item->pbrMaps.begin(), p.item->pbrMaps.end(), [](const Texture* t) { return t; });
        const GraphTextures* graphTextures = p.item->nodeTextures;
        p.vertexGroup = vertexGroupOf(p);
        const DrawProbes probes = probesOf(*p.program);
        const bool viewport = probes.viewport;
        const bool postTexture = probes.postTexture;
        if (!p.item->map && !p.item->envMap && !p.item->normalMap && !readsPbr && !p.item->pmremMap &&
            !p.item->reflectors && !graphTextures && !viewport && !postTexture) continue;
        DrawCache* cache = p.item->cache;
        const uint64_t groupKey = drawGroupKey(p);
        if (cache && cache->mapGroup && cache->mapGroupKey == groupKey) {
            p.mapGroup = static_cast<WGPUBindGroup>(cache->mapGroup);
            continue;
        }
        std::string graphKey = graphKeyOf(*p.item);
        if (postTexture)
            graphKey += "|post," + std::to_string(postStamp);
        if (viewport)
            graphKey += "|viewport," + std::to_string(reinterpret_cast<uintptr_t>(viewportColorView_)) + "," +
                        std::to_string(reinterpret_cast<uintptr_t>(viewportDepthView_));
        const MaterialTexture* normal = p.item->normalMap ? materialTexture(*p.item->normalMap, !compilation, true) : nullptr;
        std::array<const MaterialTexture*, shader::kPbrMapCount> pbrTextures{};
        for (int k = 0; k < shader::kPbrMapCount; ++k)
            if (p.item->pbrMaps[k]) pbrTextures[k] = materialTexture(*p.item->pbrMaps[k], !compilation);
        const MaterialTexture* map =
            p.item->map && !p.item->background ? materialTexture(*p.item->map, !compilation, false, maskedMap(*p.item)) : nullptr;
        const BackgroundCube* cube = p.item->background && p.item->map ? &backgroundCube(*p.item->map) : nullptr;
        const EnvironmentGpu* env = p.item->envMap ? &environment(*p.item->envMap) : nullptr;
        const EnvironmentGpu* pmrem = p.item->pmremMap ? &environment(*p.item->pmremMap) : nullptr;
        const WGPUTextureView mapView = cube ? cube->view : map ? map->view : nullptr, envView = env ? env->view : nullptr;
        const WGPUSampler mapSampler = cube ? cube->sampler : map ? map->sampler : nullptr, envSampler = env ? env->sampler : nullptr;
        const std::string key = std::to_string(reinterpret_cast<uintptr_t>(p.program)) + "|" +
                                std::to_string(reinterpret_cast<uintptr_t>(mapView)) + "|" +
                                std::to_string(reinterpret_cast<uintptr_t>(mapSampler)) + "|" +
                                std::to_string(reinterpret_cast<uintptr_t>(envView)) + "|" +
                                std::to_string(reinterpret_cast<uintptr_t>(normal ? normal->view : nullptr)) + "|" +
                                std::to_string(reinterpret_cast<uintptr_t>(normal ? normal->sampler : nullptr)) + "|" +
                                std::to_string(reinterpret_cast<uintptr_t>(pmrem ? pmrem->view : nullptr)) + "|";
        std::string pbrKey;
        for (const MaterialTexture* texture : pbrTextures)
            pbrKey += "|" + std::to_string(reinterpret_cast<uintptr_t>(texture ? texture->view : nullptr)) + "," +
                      std::to_string(reinterpret_cast<uintptr_t>(texture ? texture->sampler : nullptr));
        pbrKey += graphKey;
        // Each mirror pass the draw samples is its own binding: its view and sampler pick the group.
        if (p.item->reflectors)
            for (const GraphReflector& mirror : *p.item->reflectors)
                pbrKey += "|" + mirror.name + "," + std::to_string(reinterpret_cast<uintptr_t>(mirror.view)) + "," +
                          std::to_string(reinterpret_cast<uintptr_t>(mirror.sampler));
        const auto found = mapGroups_.find(key + pbrKey);
        p.mapGroup = found != mapGroups_.end()
                         ? found->second
                         : mapGroups_.emplace(key + pbrKey, bindGroup(p.program->layouts[1], p.program->fragment, uniformBuffer_,
                                                             lutView_, lutSampler_, mapView, mapSampler, envView, envSampler,
                                                         normal ? normal->view : nullptr, normal ? normal->sampler : nullptr, &pbrTextures,
                                                         pmrem ? pmrem->view : nullptr, pmrem ? pmrem->sampler : nullptr,
                                                         p.item->reflectors, graphTextures))
                               .first->second;
        if (cache) { cache->mapGroupKey = groupKey; cache->mapGroup = p.mapGroup; }
    }
    // A masked caster's depth program samples the caster's map (PRD-651) and its node's own textures (an impostor's
    // atlas, PRD-858): its group binds them.
    for (ShadowPass& pass : shadowPasses)
        for (Planned& draw : pass.draws) {
            if ((!draw.item->map && !draw.item->nodeTextures) || !probesOf(*draw.program).fragmentPerDraw) continue;
            const MaterialTexture* map = draw.item->map ? materialTexture(*draw.item->map, !compilation) : nullptr;
            const WGPUTextureView mapView = map ? map->view : nullptr;
            const WGPUSampler mapSampler = map ? map->sampler : nullptr;
            if (!draw.item->nodeTextures || draw.item->nodeTextures->empty()) {
                // The group binds the caster's map and nothing else, so the views alone name it: no key string.
                const DepthMapGroupKey key{draw.program, mapView, mapSampler, false};
                const auto found = depthMapGroups_.find(key);
                draw.mapGroup = found != depthMapGroups_.end() ? found->second
                    : depthMapGroups_.emplace(key, bindGroup(draw.program->layouts[1], draw.program->fragment, uniformBuffer_,
                                                         lutView_, lutSampler_, mapView, mapSampler, nullptr, nullptr, nullptr,
                                                         nullptr, nullptr, nullptr, nullptr, nullptr, nullptr))
                          .first->second;
                continue;
            }
            const std::string key = "depth|" + std::to_string(reinterpret_cast<uintptr_t>(draw.program)) + "|" +
                                    std::to_string(reinterpret_cast<uintptr_t>(mapView)) + "|" +
                                    std::to_string(reinterpret_cast<uintptr_t>(mapSampler)) + graphKeyOf(*draw.item);
            const auto found = mapGroups_.find(key);
            draw.mapGroup = found != mapGroups_.end() ? found->second
                : mapGroups_.emplace(key, bindGroup(draw.program->layouts[1], draw.program->fragment, uniformBuffer_,
                                                    lutView_, lutSampler_, mapView, mapSampler, nullptr, nullptr, nullptr,
                                                    nullptr, nullptr, nullptr, nullptr, nullptr, draw.item->nodeTextures))
                      .first->second;
        }
    for (const auto& [index, pipeline] : responsiveDraws) {
        Planned responsive = plan[index];
        responsive.pipeline = pipeline;
        velocityPlan.push_back(responsive);
    }

    planAux();

    if (!compilation && gpuJoints_ && (!gpuJoints_->drawUse.empty() || Object3D::poseObserver)) {
        const auto markItem = [](const DrawItem& item) {
            if (!item.gpuJoints || !item.instanceCount) return;
            auto& use = item.gpuJoints->drawUse;
            const auto markRig = [&](uint32_t rig) {
                if (!use.empty()) use.at(rig) = 1;
                if (Object3D::poseObserver) {
                    const auto& topology = item.gpuJoints->topology.at(rig);
                    for (uint32_t i = 0; i < topology.count; ++i)
                        if (const auto bone = item.gpuJoints->bones.at(topology.inputBase + i).lock()) Object3D::poseObserver(*bone, 2);
                }
            };
            if (item.gpuJointRigs.empty()) markRig(item.gpuJointRig);
            else for (const auto rig : item.gpuJointRigs) markRig(rig);
        };
        const auto mark = [&](const Planned& p) {
            markItem(*p.item);
            if (p.members != nullptr && p.memberCount > 0)
                for (uint32_t m = 0; m < p.memberCount; ++m) markItem(*p.members[m]);
        };
        for (const auto& p : plan) mark(p);
        for (const auto& pass : shadowPasses) for (const auto& p : pass.draws) mark(p);
    }

    // The draws' stores are synced here, with the game thread's view of them: encodeFrame resolves
    // handles from the cache and never reads a store, which JavaScript may write meanwhile (PRD-613).
    // When stablePasses is on, bundleKeyOf below syncs every attribute, index and indirect store for
    // both main and shadow passes; only unstable shadow passes need the upfront sync here.
    // Validate every authored record before encoding any. An invalid list emits no GPU commands.
    const auto checkIndirect = [&](Planned& p) {
        if (p.gpuIndirect) return;
        const auto& item = *p.item;
        const auto bytes = geometry_->cache.resolved(*item.indirect).bytes;
        if (item.indirectOffset.valid(bytes, item.indices != nullptr)) {
            p.drawCount = static_cast<uint32_t>(item.indirectOffset.size());
        } else {
            p.drawCount = 0;
            std::fprintf(stderr, "TN_NATIVE_INDIRECT_OFFSET_INVALID: unaligned or out-of-bounds record\n");
        }
    };
    if (!features().stablePasses) {
        const auto syncSix = [&](const DrawItem& item) {
            for (BufferStore* store : {item.positions, item.normals, item.uvs, item.indices, item.skinIndices, item.skinWeights})
                if (store) geometry_->cache.sync(*store, store == item.indices ? WGPUBufferUsage_Index : WGPUBufferUsage_Vertex);
        };
        const auto syncNamed = [&](Planned& p) {
            const DrawItem& item = *p.item;
            // A GPU-filled indirect record (PRD-857) is a storage buffer the draw also reads as indirect args.
            if (item.indirect) {
                geometry_->cache.sync(*item.indirect, WGPUBufferUsage_Indirect);
                checkIndirect(p);
            }
            if (!item.colors && !item.instanceMatrices && !item.instanceColors && item.attributes->empty()) return;
            for (const shader::VertexAttribute& a : p.program->vertex.attributes)
                if (BufferStore* source = vertexSourceOf(item, a)) geometry_->cache.sync(*source, WGPUBufferUsage_Vertex);
        };
        for (ShadowPass& pass : shadowPasses)
            for (Planned& p : pass.draws) {
                syncSix(*p.item);
                syncNamed(p);
            }
    }
    // A bundle references buffers and offsets, not their contents. Matrix, colour, camera and
    // light writes therefore leave it valid; changed draw order, resources or counts rebuild it.
    // The aux and velocity passes replay their draws the same way, each from its own key.
    const auto bundleKeyOf = [&](std::vector<Planned>& draws, std::vector<uint64_t>& key,
                                 std::vector<uint32_t>* rows = nullptr, bool syncStores = true) {
        key.clear();
        key.reserve(draws.size() * 48);
        if (rows) {
            rows->clear();
            rows->reserve(draws.size());
        }
        for (Planned& p : draws) {
            if (rows) rows->push_back(static_cast<uint32_t>(key.size()));
            const DrawItem& item = *p.item;
            key.push_back(reinterpret_cast<uintptr_t>(p.pipeline));
            key.push_back(reinterpret_cast<uintptr_t>(p.vertexGroup ? p.vertexGroup : p.program->groups[0]));
            key.push_back(reinterpret_cast<uintptr_t>(p.mapGroup ? p.mapGroup : p.program->groups[1]));
            key.push_back(p.vertexOffset);
            key.push_back(p.fragmentOffset);
            key.push_back(item.instanceCount);
            key.push_back(reinterpret_cast<uintptr_t>(p.program->usesViewGroup ? (p.shadowViewSlice ? shadowViewGroup_ : viewGroup_) : nullptr));
            key.push_back(p.viewOffset);
            key.push_back(std::bit_cast<uint64_t>(item.drawRange.start));
            key.push_back(std::bit_cast<uint64_t>(item.drawRange.count));
            key.push_back(reinterpret_cast<uintptr_t>(p.prepass));
            const auto appendStore = [&](BufferStore* store) {
                const Handle handle = store
                    ? (syncStores ? geometry_->cache.sync(*store,
                                                         store == item.indices ? WGPUBufferUsage_Index : WGPUBufferUsage_Vertex)
                                  : geometry_->cache.syncIfMissing(*store,
                                                         store == item.indices ? WGPUBufferUsage_Index : WGPUBufferUsage_Vertex))
                    : Handle{};
                key.push_back(handle.type);
                key.push_back(handle.context);
                key.push_back(handle.index);
                key.push_back(handle.generation);
                key.push_back(store ? store->byteLength() : 0);
                key.push_back(store ? static_cast<uintptr_t>(store->scalar()) : 0);
            };
            appendStore(item.indices);
            for (const auto& attribute : p.program->vertex.attributes) appendStore(vertexSourceOf(item, attribute));
            if (item.indirect) {
                const Handle handle = syncStores
                    ? geometry_->cache.sync(*item.indirect, WGPUBufferUsage_Indirect)
                    : geometry_->cache.syncIfMissing(*item.indirect, WGPUBufferUsage_Indirect);
                key.push_back(handle.type);
                key.push_back(handle.context);
                key.push_back(handle.index);
                key.push_back(handle.generation);
                if (!p.gpuIndirect) {
                    checkIndirect(p);
                    key.push_back(p.drawCount);
                    for (uint32_t i = 0; i < p.drawCount; ++i)
                        key.push_back(static_cast<uint64_t>(item.indirectOffset[i]));
                }
            }
            // PRD-914 Phase 3: a GPU-culled draw records the cull's own record; a new buffer or offset is a new row.
            if (p.gpuIndirect) {
                key.push_back(reinterpret_cast<uintptr_t>(p.gpuIndirect));
                key.push_back(p.gpuIndirectOffset);
            }
        }
    };
    bundleKeyOf(plan, job.bundleKey, &job.bundleRows, true);
    // The translucent pass copied its draws before the main plan validated the records.
    for (auto& sheet : job.translucentPlan)
        if (sheet.item->indirect) checkIndirect(sheet);
    const bool trackAuxRows = !job.auxPlan.empty() || (auxRows_ && !auxRows_->rows.empty());
    if (trackAuxRows) bundleKeyOf(job.auxPlan, job.auxKey, &auxKeyRows_, false);
    else { job.auxKey.clear(); auxKeyRows_.clear(); }
    const bool trackVelocityRows = traa_ != nullptr || !velocityPlan.empty() || (velocityRows_ && !velocityRows_->rows.empty());
    if (trackVelocityRows) {
        bundleKeyOf(velocityPlan, job.velocityKey, &velocityKeyRows_, false);
        job.velocityKey.push_back(0);  // a trailing word, as the main (split) and aux (mask and slots) keys have
    } else {
        job.velocityKey.clear();
        velocityKeyRows_.clear();
    }
    job.shadowKeys.resize(features().stablePasses ? shadowPasses.size() : 0);
    for (std::size_t k = 0; k < job.shadowKeys.size(); ++k) bundleKeyOf(shadowPasses[k].draws, job.shadowKeys[k]);
    // Every store this frame draws is synced: whoever draws the one that went up names it for the freeze report.
    if (const void* asked = frameWork().unnamed(FrameWork::Kind::Geometry)) {
        const auto drawsIt = [&](const DrawItem& item) {
            for (const BufferStore* store : {item.positions, item.normals, item.uvs, item.indices, item.skinIndices, item.skinWeights,
                                             item.colors, item.instanceMatrices, item.instanceColors})
                if (store == asked) return true;
            return std::ranges::any_of(*item.attributes, [&](const auto& attribute) { return attribute.store == asked; });
        };
        const auto found = std::ranges::find_if(items, drawsIt);
        frameWork().name(FrameWork::Kind::Geometry, found == items.end() ? std::string_view{} : nameOf(*found));
    }
    if (const void* asked = frameWork().unnamed(FrameWork::Kind::Texture)) {
        const auto found = std::ranges::find_if(items, [&](const DrawItem& item) {
            return item.map == asked || item.normalMap == asked || std::ranges::find(item.pbrMaps, static_cast<const Texture*>(asked)) != item.pbrMaps.end();
        });
        frameWork().name(FrameWork::Kind::Texture, found == items.end() ? std::string_view{} : nameOf(*found));
    }
    // The pass's own layout: its named targets and its custom MRT slots, so a frame that adds a slot records
    // a bundle for the wider pass even when no row changed (aux_bundle_key.h).
    appendAuxBundleKey(job.auxKey, auxMask, mrtSlots.size());
    job.bundleKey.push_back(static_cast<std::size_t>(
        std::find_if(plan.begin(), plan.end(), [&](const Planned& p) { return probesOf(*p.program).viewport; }) -
        plan.begin()));
    // PRD-754: a pass as retained rows (UE 5.8.3: Engine/Source/Runtime/Renderer/Private/MeshDrawCommands.cpp keeps
    // cached draw commands across frames; only the visible set and instance counts change). A draw out of view keeps its
    // row with no instances, drawn through an indirect record, so the bundle holds while the visible set changes. Used
    // for the draws before the first order-bound one; `split` ends the rows.
    // `keyTail` is how many words of `key` the pass itself appends after the last draw's (the main key's split
    // index, the aux key's mask and custom-slot count, the velocity key's zero): a row's words are its draw's,
    // never the pass layout's, or a layout word shifts every row's span and the rows churn on a static scene.
    const auto retainRows = [&](MainRows& retained, const std::vector<Planned>& draws, std::vector<uint64_t>& key,
                                std::vector<uint32_t>& keyRows, std::size_t split, std::size_t keyTail, PassRows& out) {
        out = PassRows{};
        out.on = true;
        const double rowsStarted = meterMs();  // the rows are recording work: the meter counts them
        const uint64_t destroys = GpuResources::destroyRequests.load(std::memory_order_relaxed);
        const bool destroyed = destroys != retained.destroys;
        retained.destroys = destroys;
        // The same per-draw key word for word, instance counts too: no row, record or indirect count moves. The row
        // clock stands still, so a frame that changes nothing ages no row either.
        const bool stale = ++retained.age > MainRows::kHeldFrames && retained.drifted;
        if (!stale && !destroyed && retained.ordered && key == retained.planKey && keyRows == retained.planRows) {
            out = retained.last;
            key = {retained.generation, reinterpret_cast<uintptr_t>(out.indirect)};
            keyRows = {0};
            out.ms = meterMs() - rowsStarted;
            return;
        }
        ++retained.frame;
        // A draw resolves its row only when its key row changed (instances aside); the bundle's rows are rebuilt,
        // and the bundle re-recorded, only when a row changed, came or went.
        const auto words = [&](std::size_t k) {
            const auto end = k + 1 < draws.size() ? keyRows[k + 1] : key.size() - keyTail;
            return std::span<const uint64_t>(key.data() + keyRows[k], end - keyRows[k]);
        };
        const auto same = [](const std::vector<uint64_t>& was, std::span<const uint64_t> now) {
            if (was.size() != now.size()) return false;
            for (std::size_t w = 0; w < now.size(); ++w)
                if (w != 5 && was[w] != now[w]) return false;  // word 5 is the instance count: the indirect record's
            return true;
        };
        const auto spanOf = [&](const DrawItem& item) {
            if (!item.indices) return elementSpan(item, uint32_t(geometry_->cache.resolved(*item.positions).bytes / 12));
            const auto indices = geometry_->cache.resolved(*item.indices);
            return elementSpan(item, uint32_t(indices.bytes / (indices.scalar == Scalar::U32 ? 4 : 2)));
        };
        const auto fill = [&](MainRow& row, const Planned& p) {
            const DrawItem& item = *p.item;
            row.pipeline = p.pipeline;
            row.prepass = &retained == mainRows_.get() ? p.prepass : nullptr;
            row.prepassSolid = p.prepassSolid;
            row.vertexGroup = p.vertexGroup ? p.vertexGroup : p.program->groups[0];
            if (row.vertexGroup == nullptr && !p.program->vertex.bindings.empty())
                throw std::runtime_error("TN_NATIVE_BINDING_NULL: active draw has no vertex bind group");
            row.mapGroup = p.mapGroup ? p.mapGroup : p.program->groups[1];
            if (row.mapGroup == nullptr && !p.program->fragment.bindings.empty())
                throw std::runtime_error("TN_NATIVE_BINDING_NULL: active draw has no fragment bind group");
            row.viewGroup = p.program->usesViewGroup ? (p.shadowViewSlice ? shadowViewGroup_ : viewGroup_) : nullptr;
            row.vertexOffset = p.vertexOffset; row.fragmentOffset = p.fragmentOffset; row.viewOffset = p.viewOffset;
            row.vertexBlock = p.program->vertex.uniformBlockSize != 0;
            row.fragmentBlock = p.program->fragment.uniformBlockSize != 0;
            row.vertex.clear();
            // Slots as the encode loop counts them: the mat4's four columns share one.
            uint32_t slot = 0;
            const auto& vertexAttributes = p.program->vertex.attributes;
            for (size_t i = 0; i < vertexAttributes.size(); ++i) {
                const shader::VertexAttribute& a = vertexAttributes[i];
                if (shader::sharesMatrixSlot(vertexAttributes, i)) continue;
                BufferStore* source = vertexSourceOf(item, a);
                if (!source) throw std::runtime_error("TN_NATIVE_ATTRIBUTE_MISSING: " + a.name);
                const auto resolved = geometry_->cache.resolved(*source);
                row.vertex.push_back({slot++, geometry_->gpu.buffer(resolved.buffer), 0, resolved.bytes});
            }
            row.indirect = p.gpuIndirect ? p.gpuIndirect
                : item.indirect ? geometry_->gpu.buffer(geometry_->cache.resolved(*item.indirect).buffer) : nullptr;
            row.authored = item.indirect && !p.gpuIndirect;
            row.drawCount = p.drawCount;
            row.indirectOffsets = row.authored ? item.indirectOffset.list : nullptr;
            row.indirectOffset = row.authored && p.drawCount && !row.indirectOffsets
                ? static_cast<uint64_t>(item.indirectOffset.scalar) : p.gpuIndirectOffset;
            row.index = nullptr;
            if (item.indices) {
                const auto indices = geometry_->cache.resolved(*item.indices);
                const bool wide = indices.scalar == Scalar::U32;
                row.index = geometry_->gpu.buffer(indices.buffer);
                row.indexFormat = wide ? WGPUIndexFormat_Uint32 : WGPUIndexFormat_Uint16;
                row.indexSize = (indices.bytes + 3) & ~uint64_t{3};
            }
            const auto [first, count] = spanOf(item);
            row.first = first;
            row.count = count;
        };
        bool changed = false;
        const auto sameDraws = [&] {
            const auto& was = retained.planKey;
            if (!retained.ordered || was.size() != key.size() || retained.planRows != keyRows) return false;
            for (std::size_t k = 0; k < keyRows.size(); ++k) {
                const std::size_t from = keyRows[k], to = k + 1 < keyRows.size() ? keyRows[k + 1] : key.size() - keyTail;
                if (!std::equal(key.begin() + from, key.begin() + from + 5, was.begin() + from) ||
                    !std::equal(key.begin() + from + 6, key.begin() + to, was.begin() + from + 6)) return false;
            }
            return true;
        };
        const bool quiet = !destroyed && sameDraws();
        std::size_t looseAt = 0, afterAt = 0;
        const std::size_t rowsBefore = retained.rows.size();
        bool appended = true;  // the only change is rows first seen this frame
        if (quiet) for (std::size_t k = 0; k < draws.size(); ++k) {
            const DrawItem& item = *draws[k].item;
            MainRow& row = retained.at(retained.planSource[k]);
            row.instances = item.instanceCount;
            row.seen = retained.frame;
            out.draws += draws[k].drawCount;
            if (draws[k].prepass) out.prepassDraws += draws[k].drawCount;
            out.triangles += uint64_t{item.instanceCount} * (row.count / 3) * draws[k].drawCount;
            if (item.boneMatrices) {
                const auto count = draws[k].drawCount;
                out.skinned.draws += count;
                if (item.boneStride) {
                    out.skinned.batches += count;
                    out.skinned.instances += item.instanceCount * count;
                } else out.skinned.exactDraws += count;
            }
        }
        if (!quiet) {
            retained.lastSource.swap(retained.planSource);
            retained.planSource.assign(draws.size(), 0);
        }
        if (!quiet) for (std::size_t k = 0; k < draws.size(); ++k) {
            const Planned& p = draws[k];
            const DrawItem& item = *p.item;
            MainRow* row = nullptr;
            bool fresh = false;
            const bool tail = k >= split;
            if (tail) {  // counted here, recorded by the tail or viewport bundle
                if (afterAt == retained.after.size()) { retained.after.emplace_back(); fresh = true; }
                retained.planSource[k] = MainRows::kAfter | uint32_t(afterAt);
                row = &retained.after[afterAt++];
            } else if (p.slot) {
                // Last frame's row for this plan place when it is this draw's, else the slot's row.
                const uint32_t last = k < retained.lastSource.size() ? retained.lastSource[k] : MainRows::kLoose;
                uint32_t at = last;
                bool added = false;
                if (last & (MainRows::kLoose | MainRows::kAfter) || last >= retained.rows.size() ||
                    retained.rows[last].slot != p.slot) {
                    const auto found = retained.index.try_emplace(p.slot, uint32_t(retained.rows.size()));
                    added = found.second;
                    if (added) retained.rows.emplace_back();
                    at = found.first->second;
                }
                retained.planSource[k] = at;
                row = &retained.rows[at];
                fresh = added;
            } else {
                if (looseAt == retained.loose.size()) { retained.loose.emplace_back(); fresh = true; appended = false; }
                retained.planSource[k] = MainRows::kLoose | uint32_t(looseAt);
                row = &retained.loose[looseAt++];
            }
            const auto own = words(k);
            if (fresh || !same(row->words, own)) {
                if (tail) row->count = spanOf(item).count;  // its bundle has its own key: only three's Info reads the row
                else fill(*row, p);
                row->words.assign(own.begin(), own.end());
                changed |= !tail;
                appended &= tail || (fresh && p.slot);
            }
            if (!tail) {
                const auto before = row->order();
                row->background = item.background; row->renderOrder = item.renderOrder; row->slot = p.slot;
                if (row->order() != before) {
                    changed = true;
                    appended &= fresh && p.slot != 0;
                }
            }
            row->instances = item.instanceCount;
            row->seen = retained.frame;
            // three's Info.update, as encode counts a recorded draw
            out.draws += draws[k].drawCount;
            if (draws[k].prepass) out.prepassDraws += draws[k].drawCount;
            out.triangles += uint64_t{item.instanceCount} * (row->count / 3) * draws[k].drawCount;
            if (item.boneMatrices) {
                const auto count = draws[k].drawCount;
                out.skinned.draws += count;
                if (item.boneStride) {
                    out.skinned.batches += count;
                    out.skinned.instances += item.instanceCount * count;
                } else out.skinned.exactDraws += count;
            }
        }
        if (!quiet) {
            if (looseAt != retained.loose.size()) { retained.loose.resize(looseAt); changed = true; appended = false; }
            retained.after.resize(afterAt);
        }
        retained.planKey = key;
        retained.planRows = keyRows;
        // A row out of view keeps its place with no instances, until it ages out or any GPU resource is destroyed. A draw
        // with a record that the game fills leaves at once: only that stops it.
        bool moved = false;
        if (!quiet) for (uint32_t i = 0; i < retained.rows.size();) {
            MainRow& row = retained.rows[i];
            if (row.seen == retained.frame) { ++i; continue; }
            if (destroyed || row.authored || retained.frame - row.seen > kSlotFrames) {
                const uint64_t gone = row.slot;
                if (i + 1 != retained.rows.size()) {
                    row = std::move(retained.rows.back());
                    retained.index[row.slot] = i;
                    moved = true;
                }
                retained.rows.pop_back();
                retained.index.erase(gone);
                changed = true;
                appended = false;
                continue;
            }
            row.instances = 0;
            ++i;
        }
        if (moved)  // a kept row took an evicted row's place
            for (std::size_t k = 0; k < split; ++k)
                if (!(retained.planSource[k] & (MainRows::kLoose | MainRows::kAfter)))
                    retained.planSource[k] = retained.index.at(draws[k].slot);
        const std::size_t recordedRows = retained.ordered ? retained.ordered->size() : 0;
        const auto snapshot = [&](MainRow& row, std::vector<MainRow>& to) {
            auto words = std::move(row.words);  // the snapshot only records commands
            to.push_back(row);
            row.words = std::move(words);
        };
        // Rows first seen this frame follow the kept ones, so the kept rows' bundle records nothing (UE 5.8.3 caches a
        // mesh draw command when its primitive is added). A full sort waits until they outgrow a quarter of the rows.
        const std::size_t fresh = retained.rows.size() - rowsBefore;
        if (!stale && changed && appended && retained.ordered && fresh &&
            (retained.ordered->empty() || !(retained.rows[rowsBefore].order() < retained.ordered->back().order())) &&
            recordedRows + fresh - retained.sorted <= std::max<std::size_t>(8, retained.sorted / 4)) {
            const auto first = retained.source.size();
            for (uint32_t i = uint32_t(rowsBefore); i < retained.rows.size(); ++i) {  // in plan order already
                retained.place.push_back(uint32_t(retained.source.size()));
                retained.source.push_back(i);
            }
            auto ordered = std::make_shared<std::vector<MainRow>>(*retained.ordered);
            for (std::size_t at = first; at < retained.source.size(); ++at) snapshot(retained.rows[retained.source[at]], *ordered);
            retained.ordered = std::move(ordered);
            out.cause = RecordCount;
        } else if (stale || changed || !retained.ordered) {
            // This frame's depth order, then the rows out of view.
            std::vector<uint32_t>& source = retained.source;
            source.assign(retained.planSource.begin(), retained.planSource.begin() + std::ptrdiff_t(std::min(split, draws.size())));
            for (uint32_t i = 0; i < retained.rows.size(); ++i)
                if (retained.rows[i].seen != retained.frame) source.push_back(i);
            std::stable_sort(source.begin(), source.end(),
                             [&](uint32_t a, uint32_t b) { return retained.at(a).order() < retained.at(b).order(); });
            retained.place.assign(retained.rows.size(), 0);
            for (uint32_t at = 0; at < source.size(); ++at)
                if (!(source[at] & MainRows::kLoose)) retained.place[source[at]] = at;
            retained.age = 0;
            auto ordered = std::make_shared<std::vector<MainRow>>();
            ordered->reserve(source.size());
            for (uint32_t at : source) snapshot(retained.at(at), *ordered);
            retained.ordered = std::move(ordered);
            retained.sorted = source.size();
            ++retained.generation;
            out.cause = retained.ordered->size() != recordedRows ? RecordCount : changed ? RecordOther : RecordOrder;
        } else {
            out.cause = RecordNone;
        }
        if (!quiet || stale) {
            retained.drifted = false;
            uint32_t last = 0;
            for (std::size_t k = 0; k < std::min(split, draws.size()) && !retained.drifted; ++k)
                if (const uint32_t at = retained.planSource[k]; !(at & MainRows::kLoose)) {
                    retained.drifted = retained.place[at] < last;
                    last = retained.place[at];
                }
        }
        out.rows = retained.ordered;
        // One indirect record per row: count, instances, starting element, then zero base vertex and first instance.
        std::vector<uint32_t>& args = retained.args;
        bool uploaded = args.size() == retained.source.size() * 5;  // the GPU copy already holds these records
        if (!uploaded) args.assign(retained.source.size() * 5, 0);
        for (std::size_t at = 0; at < retained.source.size(); ++at) {
            const uint32_t from = retained.source[at];
            const MainRow& row = from & MainRows::kLoose ? retained.loose[from & ~MainRows::kLoose] : retained.rows[from];
            uploaded = uploaded && args[at * 5] == row.count && args[at * 5 + 1] == row.instances && args[at * 5 + 2] == row.first;
            args[at * 5] = row.count;
            args[at * 5 + 1] = row.instances;
            args[at * 5 + 2] = row.first;
        }
        const uint64_t bytes = std::max<uint64_t>(args.size() * 4, 20);
        if (bytes > retained.capacity) {
            if (retained.capacity) gpu_.destroy(retained.indirect);
            retained.capacity = std::max<uint64_t>(bytes * 2, 4096);
            retained.indirect = gpu_.createBuffer(retained.capacity, WGPUBufferUsage_Indirect | WGPUBufferUsage_CopyDst);
            uploaded = false;
        }
        out.indirect = gpu_.buffer(retained.indirect);
        if (!args.empty() && !uploaded) gpu_.writeBuffer(retained.indirect, 0, args.data(), args.size() * 4);
        // The key: which rows the bundle draws, and the indirect buffer it reads their counts from.
        key = {retained.generation, reinterpret_cast<uintptr_t>(out.indirect)};
        keyRows = {0};
        out.sorted = retained.sorted;
        out.deltaKey = {retained.generation, retained.ordered->size(), reinterpret_cast<uintptr_t>(out.indirect)};
        retained.last = out;
        retained.last.cause = RecordNone;
        out.ms = meterMs() - rowsStarted;
    };
    if (features().stableRows)
        for (auto* rows : {&mainRows_, &auxRows_, &velocityRows_})
            if (!*rows) *rows = std::make_unique<MainRows>();
    job.mainRows = job.auxRows = job.velocityRows = PassRows{};
    if (features().stablePasses && features().stableRows && !compilation && !prepassSplit()) {
        // The rows end at the first draw whose place in the order shows: a transparent one, or an opaque one that writes no
        // depth or no colour, or tests no depth (a sky dome). The draws from there on keep the plan's order.
        const auto orderBound = [](const Planned& p) {
            const DrawItem& i = *p.item;
            return i.transparent || (!i.background && !(i.depthWrite && i.depthTest && i.colorWrite));
        };
        // The draws after the viewport copy record their own bundle, keyed by their rows of the per-draw key.
        // The transparent draws record their own bundle too: their depth order moves with every camera turn, and keeping them
        // as rows cost more than recording them (608 of the web shooter's 717 draws).
        const std::size_t split = job.bundleKey.back();
        job.tail = std::min<std::size_t>(split, std::find_if(plan.begin(), plan.end(), orderBound) - plan.begin());
        const auto rowOf = [&](std::size_t k) { return k < plan.size() ? job.bundleRows[k] : job.bundleKey.size() - 1; };
        job.viewportKey.assign(job.bundleKey.begin() + rowOf(split), job.bundleKey.end() - 1);
        job.tailKey.assign(job.bundleKey.begin() + rowOf(job.tail), job.bundleKey.begin() + rowOf(split));
        retainRows(*mainRows_, plan, job.bundleKey, job.bundleRows, job.tail, 1, job.mainRows);
        const std::size_t auxKeyTail = kAuxBundleKeyWords;  // the aux key's mask and custom-slot count
        // The aux and velocity passes' transparent draws record their own bundle too, as the main pass's do.
        const auto retainTail = [&](MainRows& retained, const std::vector<Planned>& draws, std::vector<uint64_t>& key,
                                    std::vector<uint32_t>& keyRows, std::size_t keyTail, PassRows& out) {
            const std::size_t tail = std::find_if(draws.begin(), draws.end(), orderBound) - draws.begin();
            std::vector<uint64_t> tailKey(key.begin() + (tail < draws.size() ? keyRows[tail] : key.size() - keyTail),
                                          key.end() - keyTail);
            retainRows(retained, draws, key, keyRows, tail, keyTail, out);
            out.tail = tail;
            out.tailKey = std::move(tailKey);
        };
        if (trackAuxRows) retainTail(*auxRows_, job.auxPlan, job.auxKey, auxKeyRows_, auxKeyTail, job.auxRows);
        if (trackVelocityRows) retainTail(*velocityRows_, velocityPlan, job.velocityKey, velocityKeyRows_, 1, job.velocityRows);
    } else if (features().stableRows) {
        for (auto* rows : {&mainRows_, &auxRows_, &velocityRows_})
            if (*rows) (*rows)->clear();  // the next record may release what they hold
    }
    // A post pass's resolution scale and uniform nodes are the game's to write: read them now, encode uses the copy.
    if (postEffects_ && postEffects_->syncScales()) releaseOutputGroup();
    for (const auto& target : rttTargets_) {
        auto& state = *target.state;
        if (postEffects_->target(target.name, renderTargetView(*this, *state.target)))
            releaseOutputGroup();
    }

    if (postEffects_) postEffects_->captureUniforms();
    // Upload authored LUT textures while the game thread is idle, as for live uniforms.
    const bool newTextures = postTextureVersions_.size() != postTextures_.size();
    postTextureVersions_.resize(postTextures_.size());
    postTextureViews_.resize(postTextures_.size());
    for (size_t i = 0; i < postTextures_.size(); ++i) {
        const auto& [name, source] = postTextures_[i];
        const auto* texture = materialTexture(*source);
        if (newTextures || postTextureVersions_[i] != source->version() || postTextureViews_[i] != texture->view) releaseOutputGroup();
        postTextureVersions_[i] = source->version();
        postTextureViews_[i] = texture->view;
        if (postEffects_) postEffects_->input(name, texture->view, texture->sampler);
    }
    if (!postTextures_.empty() && !outputGroup_)
        outputGroup_ = bindGroup(outputLayout_, outputFragment_, outputUniforms_, postScene(), outputSampler_,
            nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, &postTextures_, &outputGroups_);
    if (post_)
        for (const auto& node : post_->live) postUniforms_[node->name] = node->values;
    for (const auto& node : shader::graph::uniformNodes(output_.customToneMapping)) postUniforms_[node->name] = node->values;
    for (const auto& field : outputFragment_.uniforms) {
        constexpr std::string_view prefix = "authoredLightShadowMatrix";
        if (field.name.starts_with(prefix)) {
            const auto& matrix = lights.shadowMatrix(std::stoull(field.name.substr(prefix.size())));
            postUniforms_[field.name] = std::vector<double>(matrix.begin(), matrix.end());
        }
    }
    postUniforms_["cameraNear"] = {static_cast<float>(camera.near)};
    postUniforms_["cameraFar"] = {static_cast<float>(camera.far)};
    job.encoder = encoder;
    job.color = color;
    job.depth = depth;
    job.timed = timed;
    job.debugTimestampRequested = debugTimestampRequested_;
    job.source = sourceFrame_;
    job.renderId = id;
    job.groupEpoch = groupsChosenAt;
    job.auxMask = unifiedAux ? 0 : auxMask;
    job.translucentActive = translucentPass;
    // Every frame but a canvas's plain one resolves its depth: its later passes test it or a post graph samples it.
    job.readsColor = colorRead_;
    job.readsDepth = !canvas_ || depthRead_ || post_ || postEffects_ || traa_ || translucentPass || job.auxMask ||
                     !job.auxMrt.empty();
    // At 4x the velocity pass draws into a multisampled attachment and resolves it; allocated on first
    // use, so a frame without it pays nothing.
    if (sampleCount_ == 4 && traa_ && !msaaAuxColor_) {
        WGPUTextureDescriptor desc = {};
        desc.dimension = WGPUTextureDimension_2D; desc.size = {inputWidth_, inputHeight_, 1};
        desc.format = WGPUTextureFormat_RGBA16Float; desc.mipLevelCount = 1; desc.sampleCount = 4;
        desc.usage = WGPUTextureUsage_RenderAttachment;
        msaaAuxColor_ = wgpuDeviceCreateTexture(device_, &desc);
        msaaAuxColorView_ = view2d(msaaAuxColor_, WGPUTextureFormat_RGBA16Float);
    }
    if (sampleCount_ == 4 && traa_ && !velocityCamera_) {
        WGPUTextureDescriptor desc = {};
        desc.dimension = WGPUTextureDimension_2D; desc.size = {inputWidth_, inputHeight_, 1};
        desc.format = WGPUTextureFormat_RGBA16Float; desc.mipLevelCount = 1; desc.sampleCount = 1;
        desc.usage = WGPUTextureUsage_CopyDst | WGPUTextureUsage_TextureBinding;
        velocityCamera_ = wgpuDeviceCreateTexture(device_, &desc);
        velocityCameraView_ = view2d(velocityCamera_, WGPUTextureFormat_RGBA16Float);
    }
    if (sampleCount_ == 4 && traa_ && !velocityPlan.empty()) {
        copyPipeline(WGPUTextureFormat_RGBA16Float, 0, compilation, WGPUTextureFormat_Depth32Float, sampleCount_);
    }
    job.camera = camera; job.lights = lights;
    job.pageClear = pageClear;
    // A tier change can replace every scene pipeline. Keep the last canvas and exposure
    // until the replacement draws in full. Unrelated background precaches do not block it.
    const bool primePost = switchingPost_ && acquire && !presentTarget;
    job.holdOutput = primePost && incompleteInputs;
    // Run the first complete replacement offscreen. Its history and shadowed colour
    // become inputs to the next frame, including when all pipelines were already warm.
    if (!primePost && !presentTarget && acquire) presentTarget = acquire();
    if (!compilation && !job.holdOutput) switchingPost_ = false;
    job.presentTarget = presentTarget;
    job.presentFormat = presentFormat;
    ++textures_->planned;
    pendingEncode_ = true;
    addCpuStage(CpuPrepare, prepareStarted);
    if (defer) return id;
    encodePending();
    return id;
}

bool Renderer::captureFastQuad(const Mesh& mesh, const Camera& camera, std::array<double, 4> clear, bool autoClear,
                               const std::vector<std::pair<const Texture*, WGPUTextureView>>& nodeTexViews) {
    fastQuad_ = FastQuadCache{};
    if (!canFastQuad() || !autoClear || keepColor_ || keepDepth_ || !job_ || job_->plan.size() != 1 ||
        !job_->shadowPasses.empty() || !job_->auxPlan.empty() || !job_->velocityPlan.empty() ||
        !job_->translucentPlan.empty() || !diagnostics_.empty() || mesh.parent != nullptr ||
        camera.parent != nullptr || !mesh.geometry || !mesh.material || !mesh.material->maps.empty())
        return false;
    const Planned& p = job_->plan[0];
    const DrawItem& item = *p.item;
    if (!p.program || !p.pipeline || item.indirect || item.boneMatrices || item.gpuJoints || item.morphGeometry ||
        item.instanceMatrices || item.nodeStorages || item.reflectors ||
        item.map || item.normalMap || item.envMap || item.pmremMap ||
        std::any_of(item.pbrMaps.begin(), item.pbrMaps.end(), [](const Texture* t) { return t != nullptr; }))
        return false;
    const DrawProbes probes = probesOf(*p.program);
    if (probes.viewport) return false;

    fastQuad_.mesh = &mesh;
    fastQuad_.meshId = mesh.id();
    fastQuad_.geometry = mesh.geometry.get();
    fastQuad_.geometryId = mesh.geometry->id;
    fastQuad_.geometryRevision = mesh.geometry->revision();
    fastQuad_.material = mesh.material.get();
    fastQuad_.materialId = mesh.material->id;
    fastQuad_.materialVersion = mesh.material->version();
    fastQuad_.camera = &camera;
    fastQuad_.cameraId = camera.id();
    fastQuad_.meshMatrix = mesh.matrixWorld.elements;
    fastQuad_.cameraWorldInverse = camera.matrixWorldInverse.elements;
    fastQuad_.cameraProjection = camera.projectionMatrix.elements;
    fastQuad_.sourceScene = sourceScene_;
    fastQuad_.sourceDepth = sourceDepth_;
    fastQuad_.sceneFormat = sceneFormat_;
    fastQuad_.width = inputWidth_;
    fastQuad_.height = inputHeight_;
    fastQuad_.sceneView = sceneView_;
    fastQuad_.depthView = depthView_;
    fastQuad_.clear = clear;
    fastQuad_.autoClear = autoClear;
    fastQuad_.groupEpoch = groupEpoch_;
    fastQuad_.texturesGeneration = textures_->generation;
    fastQuad_.probesPostTexture = probes.postTexture;
    fastQuad_.postStamp = probes.postTexture ? postViewsStamp() : 0;
    const Material& mat = *mesh.material;
    fastQuad_.diffuse = {static_cast<float>(mat.color.r), static_cast<float>(mat.color.g), static_cast<float>(mat.color.b)};
    fastQuad_.opacity = static_cast<float>(mat.opacity);
    fastQuad_.program = p.program;
    fastQuad_.pipeline = p.pipeline;
    fastQuad_.vertexGroup = p.vertexGroup ? p.vertexGroup : p.program->groups[0];
    fastQuad_.mapGroup = p.mapGroup ? p.mapGroup : p.program->groups[1];
    if ((fastQuad_.vertexGroup == nullptr && !p.program->vertex.bindings.empty()) ||
        (fastQuad_.mapGroup == nullptr && !p.program->fragment.bindings.empty()) ||
        (p.program->usesViewGroup && viewGroup_ == nullptr))
        return false;
    fastQuad_.vertexOffset = p.vertexOffset;
    fastQuad_.fragmentOffset = p.fragmentOffset;
    fastQuad_.viewOffset = p.viewOffset;
    fastQuad_.vertexBlock = p.program->vertex.uniformBlockSize != 0;
    fastQuad_.fragmentBlock = p.program->fragment.uniformBlockSize != 0;
    fastQuad_.usesViewGroup = p.program->usesViewGroup;

    uint32_t slot = 0;
    const auto& vertexAttributes = p.program->vertex.attributes;
    for (std::size_t i = 0; i < vertexAttributes.size(); ++i) {
        const shader::VertexAttribute& a = vertexAttributes[i];
        if (shader::sharesMatrixSlot(vertexAttributes, i)) continue;
        BufferStore* source = vertexSourceOf(item, a);
        if (!source) return false;
        const auto resolved = geometry_->cache.resolved(*source);
        const WGPUBuffer buf = geometry_->gpu.buffer(resolved.buffer);
        if (!buf) return false;
        fastQuad_.vertexStores.push_back({source, source->version(), slot++, buf, resolved.bytes});
    }
    if (item.indices) {
        const auto indices = geometry_->cache.resolved(*item.indices);
        const bool wide = indices.scalar == Scalar::U32;
        fastQuad_.indexStore = item.indices;
        fastQuad_.indexVersion = item.indices->version();
        fastQuad_.indexBuffer = geometry_->gpu.buffer(indices.buffer);
        if (!fastQuad_.indexBuffer) return false;
        fastQuad_.indexFormat = wide ? WGPUIndexFormat_Uint32 : WGPUIndexFormat_Uint16;
        fastQuad_.indexBytes = (indices.bytes + 3) & ~uint64_t{3};
        const auto [first, count] = elementSpan(item, uint32_t(indices.bytes / (wide ? 4 : 2)));
        fastQuad_.first = first;
        fastQuad_.count = count;
    } else {
        if (!item.positions) return false;
        const auto [first, count] = elementSpan(item, uint32_t(geometry_->cache.resolved(*item.positions).bytes / 12));
        fastQuad_.first = first;
        fastQuad_.count = count;
    }
    for (const auto& [tex, view] : nodeTexViews) {
        fastQuad_.nodeTextures.push_back({tex, tex ? tex->version() : 0, view, tex && !tex->renderTarget.expired()});
    }
    fastQuad_.vertexNodeUniforms = p.program->vertexNodeUniforms;
    fastQuad_.fragmentNodeUniforms = p.program->fragmentNodeUniforms;
    fastQuad_.baseUniforms = frameUniforms_;
    fastQuad_.valid = true;
    return true;
}

bool Renderer::encodeFastQuad(const Mesh& mesh, std::array<double, 4> clear) {
    if (!fastQuad_.valid || !canFastQuad()) return false;
    auto encState = targetEncoderState();
    if (encState && fastQuad_.encodedEpoch == encState->epoch) {
        encState->flush();
    }
    const uint64_t id = ++renderId_;
    const float now = std::chrono::duration<float>(std::chrono::steady_clock::now() - start_).count();
    frameDelta_ = frameTime_ == 0 ? 1.0f / 60.0f : std::max(0.0f, now - frameTime_);
    frameTime_ = now;
    diagnostics_.clear();

    if (!fastQuad_.vertexNodeUniforms.empty() || !fastQuad_.fragmentNodeUniforms.empty()) {
        static const LightState kEmptyLights{};
        frameUniforms_ = fastQuad_.baseUniforms;
        putNodesPair(frameUniforms_, fastQuad_.vertexOffset, fastQuad_.vertexNodeUniforms,
                     fastQuad_.fragmentOffset, fastQuad_.fragmentNodeUniforms, mesh.material->nodes,
                     frameTime_, frameDelta_, kEmptyLights);
        const uint64_t bytes = frameUniforms_.size();
        if (bytes > 0 && (uploadedUniforms_.size() != bytes ||
                          std::memcmp(frameUniforms_.data(), uploadedUniforms_.data(), bytes) != 0)) {
            if (bytes > uniformCapacity_) {
                fastQuad_.valid = false;
                return false;
            }
            gpu_.writeBuffer(uniformBuffer_, 0, frameUniforms_.data(), bytes);
            uploadedUniforms_.assign(frameUniforms_.begin(), frameUniforms_.end());
        }
    }

    WGPUCommandEncoder encoder = encState ? encState->ensure() : nullptr;
    bool ownEncoder = false;
    if (!encoder) {
        WGPUCommandEncoderDescriptor encDesc = {};
        encoder = wgpuDeviceCreateCommandEncoder(device_, &encDesc);
        ownEncoder = true;
    } else {
        fastQuad_.encodedEpoch = encState->epoch;
        if (gpu_.buffer(uniformBuffer_)) encState->noteRead(gpu_.buffer(uniformBuffer_));
        if (fastQuad_.usesViewGroup && gpu_.buffer(viewBuffer_)) encState->noteRead(gpu_.buffer(viewBuffer_));
        for (const auto& s : fastQuad_.vertexStores) encState->noteRead(s.buffer);
        if (fastQuad_.indexBuffer) encState->noteRead(fastQuad_.indexBuffer);
    }

    {
        FrameGpuTimer::Scope timerScope(passTimer_.get());
        WGPURenderPassColorAttachment color = {};
        color.view = sceneView_;
        color.loadOp = WGPULoadOp_Clear;
        color.storeOp = WGPUStoreOp_Store;
        color.clearValue = {clear[0], clear[1], clear[2], clear[3]};
#if defined(MYSTRAL_WEBGPU_DAWN)
        color.depthSlice = WGPU_DEPTH_SLICE_UNDEFINED;
#endif
        WGPURenderPassDepthStencilAttachment depth = {};
        depth.view = depthView_;
        depth.depthLoadOp = WGPULoadOp_Clear;
        depth.depthStoreOp = WGPUStoreOp_Store;
        depth.depthClearValue = 1.0f;
        WGPURenderPassDescriptor passDesc = {};
        passDesc.colorAttachmentCount = 1;
        passDesc.colorAttachments = &color;
        passDesc.depthStencilAttachment = &depth;
        WGPURenderPassEncoder pass = beginTimedRenderPass(encoder, &passDesc, 2, {"scene", inputWidth_, inputHeight_});
        wgpuRenderPassEncoderSetPipeline(pass, fastQuad_.pipeline);
        for (const auto& vb : fastQuad_.vertexStores) {
            wgpuRenderPassEncoderSetVertexBuffer(pass, vb.slot, vb.buffer, 0, vb.bytes);
        }
        wgpuRenderPassEncoderSetBindGroup(pass, 0, fastQuad_.vertexGroup, fastQuad_.vertexBlock ? 1 : 0,
                                        &fastQuad_.vertexOffset);
        wgpuRenderPassEncoderSetBindGroup(pass, 1, fastQuad_.mapGroup, fastQuad_.fragmentBlock ? 1 : 0,
                                        &fastQuad_.fragmentOffset);
        if (fastQuad_.usesViewGroup) {
            wgpuRenderPassEncoderSetBindGroup(pass, 2, viewGroup_, 1, &fastQuad_.viewOffset);
        }
        if (fastQuad_.indexBuffer) {
            wgpuRenderPassEncoderSetIndexBuffer(pass, fastQuad_.indexBuffer, fastQuad_.indexFormat, 0,
                                               fastQuad_.indexBytes);
            wgpuRenderPassEncoderDrawIndexed(pass, fastQuad_.count, 1, fastQuad_.first, 0, 0);
        } else {
            wgpuRenderPassEncoderDraw(pass, fastQuad_.count, 1, fastQuad_.first, 0);
        }
        wgpuRenderPassEncoderEnd(pass);
        wgpuRenderPassEncoderRelease(pass);
    }

    if (ownEncoder) {
        WGPUCommandBufferDescriptor commandDesc = {};
        submit(wgpuCommandEncoderFinish(encoder, &commandDesc));
        wgpuCommandEncoderRelease(encoder);
    }

    lastFrame_ = FrameStats{};
    lastFrame_.draws = 1;
    lastFrame_.triangles = fastQuad_.count / 3;
    lastFrame_.uniformBytes = frameUniforms_.size() + (sharedViewEnabled() ? viewUniforms_.size() : 0);
    lastFrame_.renderId = id;
    lastFrame_.sceneId = fastQuad_.meshId;
    lastFrame_.cameraId = fastQuad_.cameraId;
    {
        std::lock_guard lock(frameMailMutex_);
        frameMail_ = lastFrame_;
    }
    return true;
}

}  // namespace tn::engine
