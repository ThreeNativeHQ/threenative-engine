#pragma once

#include "mhr_solver.h"

namespace mystral::metahuman::rig {

using mhr::Buffer;

// Driver: joint, radius, Z-twist flag, target count, cutoff, normalize flag.
// Controls and target quaternions are concatenated in driver order. Coefficients
// index the nine translation, ZYX Euler and scale channels per joint.
std::vector<double> correctives(Buffer<double> rotations, Buffer<double> drivers, Buffer<uint16_t> controls,
                                Buffer<double> targets, Buffer<uint16_t> rows, Buffer<uint16_t> columns,
                                Buffer<double> coefficients, size_t jointCount);

// Parent indices precede children; -1 denotes a top-level joint. Joint rows are
// local metres XYZ, quaternion XYZW, clavicle flag. Hinge rows are axis XYZ,
// min/max radians and bind XYZW. Goal rows are world XYZ, hasRotation, world XYZW.
// Returns iterations, max error in metres, and local XYZW for every input joint.
std::vector<double> pbik(Buffer<int16_t> parents, Buffer<double> joints, Buffer<uint16_t> hingeIds,
                         Buffer<double> hinges, Buffer<uint16_t> effectorIds, Buffer<double> goals, size_t root,
                         double tolerance);

} // namespace mystral::metahuman::rig
