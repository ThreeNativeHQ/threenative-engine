#pragma once

#include "mhr_solver.h"

namespace mystral::metahuman::extremities {

// Point records hold xyz and the normalized axial station. Rotation records run distal
// first and hold pivot xyz, station and the three signed angles in radians.
std::vector<double> articulate(mhr::Buffer<double> points, mhr::Buffer<double> axes, mhr::Buffer<double> rotations);

// Groups encode five toe vertex lists, up to three extra plantar lists, then five
// indexed toe surfaces. Each list is prefixed by its length.
struct ContactFrame {
    std::vector<float> positions, pressure;
};
ContactFrame contact(mhr::Buffer<float> positions, mhr::Buffer<float> pressure, mhr::Buffer<uint32_t> groups,
                     mhr::Buffer<uint8_t> pins, double softness, double compression, bool grounded, double floor);

} // namespace mystral::metahuman::extremities
