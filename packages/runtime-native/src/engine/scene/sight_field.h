#pragma once

// Core's SightField (PRD-1048 phase 4): line of sight over live terrain grids and static boxes. One query is one call.
// packages/core/src/sight-field.ts holds the twin for plain three.js; both answer the same in doubles.

#include "engine/scene/geometry.h"

#include <cstdint>
#include <memory>
#include <span>
#include <vector>

namespace tn::engine {

/** One sorted axis of a plane grid, with core planeGrid's cell search. */
struct SightAxis {
    std::vector<float> values;
    std::vector<uint32_t> bins;
    double origin = 0, scale = 0;

    /** False when the axis does not increase strictly. */
    bool build(const float* data, size_t offset, size_t step, size_t cells);
    [[nodiscard]] size_t locate(double value) const;
};

class SightField {
public:
    enum Answer { Blocked = 0, Clear = 1, Ask = 2 };
    static constexpr size_t kBoxNumbers = 8, kGroundNumbers = 6, kAreaNumbers = 4;

    /** x, z, halfX, halfZ, sin, cos, top, group for each box. False: a number is not usable. */
    bool setBoxes(std::span<const double> rows);
    /** One number per group; 0 hides its boxes. */
    void setGroups(std::span<const double> shown);
    /**
     * Columns, rows, minX, maxX, minZ, maxZ for each position attribute, and minX, maxX, minZ, maxZ for each area
     * that only the caller can answer. Heights are read live. False: an attribute is no packed plane.
     */
    bool setGround(std::vector<std::shared_ptr<BufferAttribute>> positions, std::span<const double> grounds,
                   std::span<const double> special, double floor);
    /** Ask: nothing here blocks, but a part of the line needs a height that only the caller has. */
    [[nodiscard]] Answer clear(double ax, double ay, double az, double bx, double by, double bz, double steps);

private:
    struct Box {
        double x, z, w, h, s, c, top;
        uint32_t group;
        uint32_t seen = 0;
    };
    struct Area {
        double minX, maxX, minZ, maxZ;
        [[nodiscard]] bool holds(double x, double z) const { return x >= minX && x <= maxX && z >= minZ && z <= maxZ; }
    };
    struct Ground {
        std::shared_ptr<BufferAttribute> positions;
        const float* data = nullptr;  // resolved once per query
        size_t stride = 0;
        SightAxis x, z;
        Area area;
        [[nodiscard]] double height(double px, double pz) const;
    };
    /** False when only the caller knows the height. */
    bool heightAt(double x, double z, double& height) const;
    [[nodiscard]] size_t cellOf(double value, double origin, size_t cells) const;

    std::vector<Box> boxes_;
    std::vector<uint32_t> cellStart_, cellBoxes_;  // the boxes of cell i: cellBoxes_[cellStart_[i] .. cellStart_[i + 1])
    double cell_ = 8, originX_ = 0, originZ_ = 0;
    size_t cols_ = 0, rows_ = 0;
    uint32_t query_ = 0;
    std::vector<uint8_t> hidden_;
    std::vector<Ground> grounds_;
    std::vector<Area> special_;
    double floor_ = 0;
    bool hasGround_ = false;
};

}  // namespace tn::engine
