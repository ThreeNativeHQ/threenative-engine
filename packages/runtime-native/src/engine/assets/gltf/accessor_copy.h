#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace tn::engine::gltf {

// Loader has already validated the source view, count and destination size.
// Quantized positions/normals often have six-byte items; dispatch once rather
// than making a variable-sized memcpy call for every vertex.
template<std::size_t Bytes>
inline void copyFixedAccessorItems(std::byte* out, const uint8_t* src, std::size_t count, std::size_t stride) {
    for (std::size_t i = 0; i < count; ++i)
        std::memcpy(out + i * Bytes, src + i * stride, Bytes);
}

inline void copyAccessorItems(std::byte* out, const uint8_t* src, std::size_t count,
                              std::size_t stride, std::size_t itemBytes) {
    if (stride == itemBytes) {
        std::memcpy(out, src, count * itemBytes);
        return;
    }
    switch (itemBytes) {
        case 2: return copyFixedAccessorItems<2>(out, src, count, stride);
        case 4: return copyFixedAccessorItems<4>(out, src, count, stride);
        case 6: return copyFixedAccessorItems<6>(out, src, count, stride);
        case 8: return copyFixedAccessorItems<8>(out, src, count, stride);
        case 12: return copyFixedAccessorItems<12>(out, src, count, stride);
        case 16: return copyFixedAccessorItems<16>(out, src, count, stride);
        default:
            for (std::size_t i = 0; i < count; ++i)
                std::memcpy(out + i * itemBytes, src + i * stride, itemBytes);
    }
}

}  // namespace tn::engine::gltf
