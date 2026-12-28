#include "engine/renderer/shadows/shadow_lod_auto.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <limits>
#include <memory>
#include <utility>
#include <vector>

#include "engine/foundation/job_pool.h"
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

    bool operator==(const CellKey& other) const = default;
};

struct CellKeyHash {
    std::size_t operator()(const CellKey& k) const noexcept {
        uint64_t h = (uint64_t(uint32_t(k.x)) << 32 | uint32_t(k.y)) * 0x9e3779b97f4a7c15ull;
        h ^= (uint64_t(uint32_t(k.z)) << 16 | k.bone) * 0xbf58476d1ce4e5b9ull + (h << 6) + (h >> 2);
        return static_cast<std::size_t>(h ^ (h >> 32));
    }
};

struct Cluster {
    double x = 0.0, y = 0.0, z = 0.0;  // the sum of its vertices, then their mean
    double bestDistSq = std::numeric_limits<double>::infinity();
    uint32_t count = 0;
    uint32_t best = 0;
};

/** One grid size: the triangles left when one vertex stands for its cell, and the farthest any vertex moves. */
struct Clustering {
    std::vector<uint32_t> indices;
    double maxErr = 0.0;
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

/**
 * Keys in the order they were first added, found through one flat table. Every vertex and triangle of a caster
 * asks once per grid on the load's own thread, where a node per key of std::unordered_map was most of the cost.
 */
template <class Key, class Hash>
class FirstSeen {
public:
    /** The key's place in that order, and whether this call added it. */
    std::pair<uint32_t, bool> add(const Key& key) {
        if (keys_.size() * 2 >= slots_.size()) grow();
        uint32_t& slot = find(key);
        if (slot != 0) return {slot - 1, false};
        keys_.push_back(key);
        slot = uint32_t(keys_.size());
        return {slot - 1, true};
    }

private:
    uint32_t& find(const Key& key) {
        const std::size_t mask = slots_.size() - 1;
        const uint64_t hash = Hash{}(key);
        std::size_t at = std::size_t(hash ^ (hash >> 29)) & mask;
        while (slots_[at] != 0 && !(keys_[slots_[at] - 1] == key)) at = (at + 1) & mask;
        return slots_[at];
    }
    void grow() {
        slots_.assign(std::max<std::size_t>(1024, slots_.size() * 4), 0);
        for (std::size_t i = 0; i < keys_.size(); ++i) find(keys_[i]) = uint32_t(i + 1);
    }
    std::vector<Key> keys_;
    std::vector<uint32_t> slots_;  // 0 is free, else the key's place + 1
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

    // Each grid size reads only the source, so the pool runs them side by side. Vertices join their cell in
    // vertex order, which keeps every sum and every tie the same on any thread.
    std::array<Clustering, kGridFractions.size()> grids;
    JobPool::shared().forEach(uint32_t(grids.size()), [&](uint32_t g) {
        const double invH = 1.0 / (kGridFractions[g] * diag);
        FirstSeen<CellKey, CellKeyHash> cells;
        std::vector<Cluster> clusters;
        std::vector<uint32_t> clusterOf(posCount, 0);
        for (uint32_t v = 0; v < posCount; ++v) {
            if (!used[v]) continue;
            const float* p = posData + std::size_t(v) * posStride;
            const CellKey key{static_cast<int32_t>(std::floor((double(p[0]) - minX) * invH)),
                              static_cast<int32_t>(std::floor((double(p[1]) - minY) * invH)),
                              static_cast<int32_t>(std::floor((double(p[2]) - minZ) * invH)),
                              dominantBone.empty() ? uint16_t(0) : dominantBone[v]};
            const auto [cell, added] = cells.add(key);
            if (added) clusters.emplace_back();
            Cluster& cluster = clusters[clusterOf[v] = cell];
            cluster.x += p[0];
            cluster.y += p[1];
            cluster.z += p[2];
            ++cluster.count;
        }
        for (Cluster& cluster : clusters) {
            const double invCount = 1.0 / double(cluster.count);
            cluster.x *= invCount;
            cluster.y *= invCount;
            cluster.z *= invCount;
        }
        const auto distSq = [&](uint32_t v, double x, double y, double z) {
            const float* p = posData + std::size_t(v) * posStride;
            const double ux = double(p[0]) - x, uy = double(p[1]) - y, uz = double(p[2]) - z;
            return ux * ux + uy * uy + uz * uz;
        };
        for (uint32_t v = 0; v < posCount; ++v) {
            if (!used[v]) continue;
            Cluster& cluster = clusters[clusterOf[v]];
            const double d2 = distSq(v, cluster.x, cluster.y, cluster.z);
            if (d2 < cluster.bestDistSq) {
                cluster.bestDistSq = d2;
                cluster.best = v;
            }
        }
        std::vector<uint32_t> rep(posCount, 0);
        double maxErrSq = 0.0;
        for (uint32_t v = 0; v < posCount; ++v) {
            if (!used[v]) continue;
            rep[v] = clusters[clusterOf[v]].best;
            const float* r = posData + std::size_t(rep[v]) * posStride;
            maxErrSq = std::max(maxErrSq, distSq(v, r[0], r[1], r[2]));
        }
        grids[g].maxErr = std::sqrt(maxErrSq);
        std::vector<uint32_t>& newIndices = grids[g].indices;
        FirstSeen<TriKey, TriKeyHash> seenTris;
        for (std::size_t i = 0; i < srcIndices.size(); i += 3) {
            const uint32_t r0 = rep[srcIndices[i]];
            const uint32_t r1 = rep[srcIndices[i + 1]];
            const uint32_t r2 = rep[srcIndices[i + 2]];
            if (r0 == r1 || r1 == r2 || r2 == r0) continue;
            if (seenTris.add(canonicalTri(r0, r1, r2)).second) {
                newIndices.push_back(r0);
                newIndices.push_back(r1);
                newIndices.push_back(r2);
            }
        }
    });

    ShadowLodChain chain;
    std::size_t prevCount = srcIndices.size();
    double prevErr = 0.0;

    for (const auto& [newIndices, maxErr] : grids) {
        if (!(maxErr > prevErr)) continue;

        const std::size_t maxAllowed = static_cast<std::size_t>(std::floor(double(prevCount) * kMinReductionRatio));
        if (newIndices.size() < kMinRungIndices || newIndices.size() > maxAllowed) continue;

        auto rung = std::make_shared<BufferGeometry>();
        rung->attributes = geometry.attributes;
        rung->attributeOrder = geometry.attributeOrder;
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
