#pragma once

// PRD-1048 phase 3: SpriteBatch3D's fill kernel. Core writes plain sprite records; this builds the
// camera-facing instance matrices, atlas cells and per-sprite lighting, sorting far to near when
// asked, exactly as the reference atlas upload did in JavaScript.

#include <array>
#include <cstddef>
#include <cstdint>
#include <span>
#include <vector>

namespace tn::engine {

/** Scratch the sprite fill keeps between calls: one shelf bin per record and the 128-bin counts. */
struct SpriteBatchScratch {
    std::vector<std::uint8_t> shelf;
    std::array<std::uint16_t, 129> room{};
};

/**
 * Fill a sprite batch in place. `records` holds nine numbers per sprite: x, y, z, width, height,
 * frame, shade, alpha and rotation. `camera` is twelve numbers: right xyz, up xyz, back xyz and eye
 * xyz, all in world space. `light` is two numbers, dot(light, right) and dot(light, up), or empty
 * when the batch has no light. `matrices`, `cells` and `lights` (16, 4 and 3 floats per sprite)
 * receive the result; `lights` may be empty. Answers how many sprites were written.
 */
std::size_t fillSprites(std::span<const float> records, std::size_t count, double columns, double rows, bool sorted,
                        std::span<const double> camera, std::span<const double> light, std::span<float> matrices,
                        std::span<float> cells, std::span<float> lights, SpriteBatchScratch& scratch);

}  // namespace tn::engine
