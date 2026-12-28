#include "engine/scene/sprite_batch.h"

#include <algorithm>
#include <cmath>

namespace tn::engine {
namespace {

constexpr std::size_t kRecordFields = 9;

void writeSprite(const float* record, std::size_t at, const double* camera, std::span<const double> light, double columns,
                 double rows, std::span<float> matrices, std::span<float> cells, std::span<float> lights) {
    const double x = record[0], y = record[1], z = record[2];
    const double width = record[3], height = record[4];
    const double frame = record[5], shade = record[6], alpha = record[7], rotation = record[8];
    const double c = std::cos(rotation), s = std::sin(rotation);
    const double* right = camera;
    const double* up = camera + 3;
    const double* back = camera + 6;
    float* m = matrices.data() + at * 16;
    m[3] = m[7] = m[11] = 0.0f;
    for (int k = 0; k < 3; ++k) {
        m[k] = static_cast<float>((right[k] * c + up[k] * s) * width);
        m[4 + k] = static_cast<float>((up[k] * c - right[k] * s) * height);
        m[8 + k] = static_cast<float>(back[k]);
    }
    m[12] = static_cast<float>(x);
    m[13] = static_cast<float>(y);
    m[14] = static_cast<float>(z);
    m[15] = 1.0f;
    float* cell = cells.data() + at * 4;
    const double cellIndex = std::floor(frame);
    cell[0] = static_cast<float>(std::fmod(cellIndex, columns));
    cell[1] = static_cast<float>(rows - 1.0 - std::floor(cellIndex / columns));
    cell[2] = static_cast<float>(shade);
    cell[3] = static_cast<float>(alpha);
    if (!lights.empty() && light.size() >= 2) {
        float* turn = lights.data() + at * 3;
        turn[0] = static_cast<float>(light[0] * c + light[1] * s);
        turn[1] = static_cast<float>(light[1] * c - light[0] * s);
        turn[2] = static_cast<float>(std::min(width, height));
    }
}

}  // namespace

std::size_t fillSprites(std::span<const float> records, std::size_t count, double columns, double rows, bool sorted,
                        std::span<const double> camera, std::span<const double> light, std::span<float> matrices,
                        std::span<float> cells, std::span<float> lights, SpriteBatchScratch& scratch) {
    if (camera.size() < 12) return 0;
    if (!lights.empty() && light.size() < 2) return 0;
    std::size_t limit = std::min({count, records.size() / kRecordFields, matrices.size() / 16, cells.size() / 4});
    if (!lights.empty()) limit = std::min(limit, lights.size() / 3);
    if (limit == 0) return 0;
    if (!sorted) {
        for (std::size_t i = 0; i < limit; ++i)
            writeSprite(records.data() + i * kRecordFields, i, camera.data(), light, columns, rows, matrices, cells,
                        lights);
        return limit;
    }
    if (scratch.shelf.size() < limit) scratch.shelf.resize(limit);
    scratch.room.fill(0);
    const double eyeX = camera[9], eyeY = camera[10], eyeZ = camera[11];
    const double backX = camera[6], backY = camera[7], backZ = camera[8];
    for (std::size_t i = 0; i < limit; ++i) {
        const float* record = records.data() + i * kRecordFields;
        const double deep = (eyeX - record[0]) * backX + (eyeY - record[1]) * backY + (eyeZ - record[2]) * backZ;
        const double value = 127.0 - std::min(127.0, 8.0 * std::sqrt(std::max(0.0, deep)));
        const std::uint8_t bin = static_cast<std::uint8_t>(value);
        scratch.shelf[i] = bin;
        ++scratch.room[bin + 1];
    }
    for (std::size_t i = 1; i < scratch.room.size(); ++i) scratch.room[i] += scratch.room[i - 1];
    for (std::size_t i = 0; i < limit; ++i) {
        const std::size_t to = scratch.room[scratch.shelf[i]]++;
        writeSprite(records.data() + i * kRecordFields, to, camera.data(), light, columns, rows, matrices, cells,
                    lights);
    }
    return limit;
}

}  // namespace tn::engine
