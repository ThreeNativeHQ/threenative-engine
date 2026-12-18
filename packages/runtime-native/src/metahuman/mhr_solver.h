#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <vector>

namespace mystral::metahuman::mhr {

constexpr size_t jointCount = 127;
constexpr size_t parameterCount = 204;
constexpr size_t hiddenCount = 3000;
constexpr size_t stateWidth = jointCount * 11;
constexpr size_t maxVertices = 73'639;

// JS owns these bytes. Load by value so the solver can read unaligned views
// without assuming any C++ object lifetime or aliasing guarantees.
template <typename T> class Buffer {
  public:
    Buffer(const void* bytes, size_t length) : bytes_(static_cast<const uint8_t*>(bytes)), length_(length) {}
    size_t size() const { return length_ / sizeof(T); }
    bool valid() const { return length_ % sizeof(T) == 0; }

    T operator[](size_t index) const {
        T value;
        std::memcpy(&value, bytes_ + index * sizeof(T), sizeof(T));
        return value;
    }

  private:
    const uint8_t* bytes_;
    size_t length_;
};

struct Sparse {
    Buffer<uint16_t> rows, columns;
    Buffer<float> values;
};

struct Shapes {
    Buffer<float> scales;
    Buffer<uint32_t> offsets, ranges;
    Buffer<int16_t> values;
};

std::vector<double> state(Buffer<float> params, Buffer<int16_t> parents, Buffer<float> offsets, Buffer<float> preRot,
                          const Sparse& transform, const Sparse& network, double headScale, bool correctives);

std::vector<float> blend(Buffer<float> base, const Shapes& shapes, Buffer<float> identity, Buffer<double> expression);

std::vector<float> skin(Buffer<float> input, Buffer<double> joints, Buffer<double> rotations, Buffer<double> scales,
                        Buffer<float> inverse, Buffer<float> weights, Buffer<uint8_t> ids, Buffer<double> hidden,
                        const Shapes& pose);

} // namespace mystral::metahuman::mhr
