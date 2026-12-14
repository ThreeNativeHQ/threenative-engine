#include "engine/renderer/shadows/shadow_lod_auto.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <limits>
#include <memory>
#include <unordered_set>
#include <utility>
#include <vector>

#include "engine/scene/geometry.h"

namespace tn::engine::shadows {
namespace {

constexpr uint64_t kMinAutoLodIndices = 6144;
constexpr std::size_t kMinRungIndices = 192;
constexpr double kMinReductionRatio = 0.72;
constexpr std::array<double, 3> kGridFractions = {0.018, 0.042, 0.085};

struct CellKey {
    int32_t x = 0;
    int32_t y = 0;
    int32_t z = 0;
    uint16_t bone = 0;

    bool operator<(const CellKey& other) const {
        if (x != other.x) return x < other.x;
        if (y != other.y) return y < other.y;
        if (z != other.z) return z < other.z;
        return bone < other.bone;
    }

    bool operator==(const CellKey& other) const = default;
};

struct ClusterVert {
    CellKey key{};
    uint32_t vert = 0;
};

struct TriKey {
    uint32_t a = 0;
    uint32_t b = 0;
    uint32_t c = 0;

    bool operator==(const TriKey& other) const = default;
};

struct TriKeyHash {
    std::size_t operator()(const TriKey& t) const noexcept {
        uint64_t h = uint64_t(t.a) * 0x9e3779b97f4a7c15ull;
        h ^= uint64_t(t.b) * 0xbf58476d1ce4e5b9ull + 0x9e3779b97f4a7c15ull + (h << 6) + (h >> 2);
        h ^= uint64_t(t.c) * 0x94d049bb133111ebull + 0x9e3779b97f4a7c15ull + (h << 6) + (h >> 2);
        return static_cast<std::size_t>(h);
    }
};

TriKey canonicalTri(uint32_t a, uint32_t b, uint32_t c) {
    if (b < a && b < c) return {b, c, a};
    if (c < a && c < b) return {c, a, b};
    return {a, b, c};
}

}  // namespace

ShadowLodChain buildAutoShadowLodChain(const BufferGeometry& geometry,
                                       const BufferAttribute* skinIndex,
                                       const BufferAttribute* skinWeight) {
    if (!geometry.drawRange.full() || !geometry.morphPositions.empty() || !geometry.index ||
        !geometry.index->store) {
        return {};
    }
    const uint64_t indexCount = geometry.index->count();
    if (indexCount < kMinAutoLodIndices || (indexCount % 3) != 0) return {};

    const auto posAttr = geometry.getAttribute("position");
    if (!posAttr || !posAttr->store || posAttr->store->scalar() != Scalar::F32 ||
        posAttr->itemSize < 3) {
        return {};
    }
    const uint64_t posCount64 = posAttr->count();
    if (posCount64 == 0 || posCount64 > uint64_t(std::numeric_limits<uint32_t>::max())) return {};
    const uint32_t posCount = static_cast<uint32_t>(posCount64);
    const std::size_t posStride = static_cast<std::size_t>(posAttr->itemSize);
    const uint64_t requiredBytes = ((posCount64 - 1) * posStride + 3) * sizeof(float);
    if (posAttr->store->byteLength() < requiredBytes) return {};

    const auto* posData = reinterpret_cast<const float*>(std::as_const(*posAttr->store).data());
    double minX = std::numeric_limits<double>::infinity();
    double minY = std::numeric_limits<double>::infinity();
    double minZ = std::numeric_limits<double>::infinity();
    double maxX = -std::numeric_limits<double>::infinity();
    double maxY = -std::numeric_limits<double>::infinity();
    double maxZ = -std::numeric_limits<double>::infinity();
    for (uint32_t v = 0; v < posCount; ++v) {
        const float* p = posData + std::size_t(v) * posStride;
        const double x = p[0], y = p[1], z = p[2];
        if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(z)) return {};
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;
    }
    const double dx = maxX - minX, dy = maxY - minY, dz = maxZ - minZ;
    const double diag = std::sqrt(dx * dx + dy * dy + dz * dz);
    if (!(diag > 1e-6) || !std::isfinite(diag)) return {};

    std::vector<uint32_t> srcIndices(static_cast<std::size_t>(indexCount));
    const auto& idxStore = *geometry.index->store;
    const std::byte* idxBytes = std::as_const(idxStore).data();
    if (idxStore.scalar() == Scalar::U16 &&
        idxStore.byteLength() >= indexCount * sizeof(uint16_t)) {
        const auto* u16 = reinterpret_cast<const uint16_t*>(idxBytes);
        for (uint64_t i = 0; i < indexCount; ++i) {
            if (u16[i] >= posCount) return {};
            srcIndices[static_cast<std::size_t>(i)] = u16[i];
        }
    } else if (idxStore.scalar() == Scalar::U32 &&
               idxStore.byteLength() >= indexCount * sizeof(uint32_t)) {
        const auto* u32 = reinterpret_cast<const uint32_t*>(idxBytes);
        for (uint64_t i = 0; i < indexCount; ++i) {
            if (u32[i] >= posCount) return {};
            srcIndices[static_cast<std::size_t>(i)] = u32[i];
        }
    } else {
        for (uint64_t i = 0; i < indexCount; ++i) {
            const double raw = geometry.index->raw(i);
            if (!std::isfinite(raw) || raw < 0.0 || raw >= double(posCount)) return {};
            srcIndices[static_cast<std::size_t>(i)] = static_cast<uint32_t>(raw);
        }
    }

    std::vector<uint8_t> used(posCount, 0);
    for (const uint32_t idx : srcIndices) used[idx] = 1;

    std::vector<uint16_t> dominantBone;
    if (skinIndex != nullptr && skinWeight != nullptr && skinIndex->store && skinWeight->store &&
        skinIndex->count() >= posCount && skinWeight->count() >= posCount &&
        skinIndex->itemSize > 0 && skinWeight->itemSize > 0) {
        dominantBone.assign(posCount, 0);
        const int comps = std::min(skinIndex->itemSize, skinWeight->itemSize);
        for (uint32_t v = 0; v < posCount; ++v) {
            if (!used[v]) continue;
            double bestW = -1.0;
            uint16_t bestB = 0;
            for (int c = 0; c < comps; ++c) {
                const double w = skinWeight->getComponent(v, c);
                if (std::isfinite(w) && w > bestW) {
                    const double b = skinIndex->getComponent(v, c);
                    bestW = w;
                    if (std::isfinite(b) && b >= 0.0 && b <= 65535.0) {
                        bestB = static_cast<uint16_t>(std::llround(b));
                    } else {
                        bestB = 0;
                    }
                }
            }
            dominantBone[v] = bestB;
        }
    }

    ShadowLodChain chain;
    std::vector<ClusterVert> clusterVerts;
    std::vector<uint32_t> rep(posCount, 0);
    std::vector<uint32_t> newIndices;
    std::unordered_set<TriKey, TriKeyHash> seenTris;
    std::size_t prevCount = srcIndices.size();
    double prevErr = 0.0;

    for (const double frac : kGridFractions) {
        const double h = frac * diag;
        if (!(h > 0.0)) continue;
        const double invH = 1.0 / h;
        clusterVerts.clear();
        clusterVerts.reserve(posCount);
        for (uint32_t v = 0; v < posCount; ++v) {
            if (!used[v]) continue;
            const float* p = posData + std::size_t(v) * posStride;
            const int32_t cx = static_cast<int32_t>(std::floor((double(p[0]) - minX) * invH));
            const int32_t cy = static_cast<int32_t>(std::floor((double(p[1]) - minY) * invH));
            const int32_t cz = static_cast<int32_t>(std::floor((double(p[2]) - minZ) * invH));
            const uint16_t bone = dominantBone.empty() ? 0 : dominantBone[v];
            clusterVerts.push_back({{cx, cy, cz, bone}, v});
        }
        std::sort(clusterVerts.begin(), clusterVerts.end(),
                  [](const ClusterVert& a, const ClusterVert& b) {
                      if (a.key < b.key) return true;
                      if (b.key < a.key) return false;
                      return a.vert < b.vert;
                  });

        for (std::size_t start = 0; start < clusterVerts.size();) {
            std::size_t end = start + 1;
            while (end < clusterVerts.size() && clusterVerts[end].key == clusterVerts[start].key) ++end;
            double sx = 0.0, sy = 0.0, sz = 0.0;
            for (std::size_t k = start; k < end; ++k) {
                const float* p = posData + std::size_t(clusterVerts[k].vert) * posStride;
                sx += p[0];
                sy += p[1];
                sz += p[2];
            }
            const double invCount = 1.0 / double(end - start);
            const double cx = sx * invCount, cy = sy * invCount, cz = sz * invCount;
            uint32_t bestVert = clusterVerts[start].vert;
            double bestDistSq = std::numeric_limits<double>::infinity();
            for (std::size_t k = start; k < end; ++k) {
                const uint32_t v = clusterVerts[k].vert;
                const float* p = posData + std::size_t(v) * posStride;
                const double ux = double(p[0]) - cx;
                const double uy = double(p[1]) - cy;
                const double uz = double(p[2]) - cz;
                const double d2 = ux * ux + uy * uy + uz * uz;
                if (d2 < bestDistSq) {
                    bestDistSq = d2;
                    bestVert = v;
                }
            }
            for (std::size_t k = start; k < end; ++k) rep[clusterVerts[k].vert] = bestVert;
            start = end;
        }

        double maxErrSq = 0.0;
        for (const auto& cv : clusterVerts) {
            const uint32_t v = cv.vert;
            const uint32_t r = rep[v];
            if (r == v) continue;
            const float* pv = posData + std::size_t(v) * posStride;
            const float* pr = posData + std::size_t(r) * posStride;
            const double ux = double(pv[0]) - double(pr[0]);
            const double uy = double(pv[1]) - double(pr[1]);
            const double uz = double(pv[2]) - double(pr[2]);
            const double d2 = ux * ux + uy * uy + uz * uz;
            if (d2 > maxErrSq) maxErrSq = d2;
        }
        const double maxErr = std::sqrt(maxErrSq);
        if (!(maxErr > prevErr)) continue;

        newIndices.clear();
        newIndices.reserve(prevCount / 2);
        seenTris.clear();
        for (std::size_t i = 0; i < srcIndices.size(); i += 3) {
            const uint32_t r0 = rep[srcIndices[i]];
            const uint32_t r1 = rep[srcIndices[i + 1]];
            const uint32_t r2 = rep[srcIndices[i + 2]];
            if (r0 == r1 || r1 == r2 || r2 == r0) continue;
            if (seenTris.insert(canonicalTri(r0, r1, r2)).second) {
                newIndices.push_back(r0);
                newIndices.push_back(r1);
                newIndices.push_back(r2);
            }
        }
        const std::size_t maxAllowed = static_cast<std::size_t>(std::floor(double(prevCount) * kMinReductionRatio));
        if (newIndices.size() < kMinRungIndices || newIndices.size() > maxAllowed) continue;

        auto rung = std::make_shared<BufferGeometry>();
        rung->attributes = geometry.attributes;
        rung->morphTargetsRelative = geometry.morphTargetsRelative;
        rung->boundingBox = geometry.boundingBox;
        rung->boundingSphere = geometry.boundingSphere;
        rung->setIndex(BufferAttribute::fromIndices(newIndices));
        prevCount = newIndices.size();
        prevErr = maxErr;
        chain.rungs.push_back(std::move(rung));
        chain.errors.push_back(maxErr);
    }

    return chain;
}

}  // namespace tn::engine::shadows
