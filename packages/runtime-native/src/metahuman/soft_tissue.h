#pragma once

#include "mhr_solver.h"

namespace mystral::metahuman::soft_tissue {

// Two cage rows: root xyz, normal xyz, height, shear modulus, damping,
// gravity, support, inferior support, then 27 rest vertices (xyz).
// State per cage: 27 goals, then 27 interleaved position and velocity pairs.
// Pose rows: timestep, quaternion xyzw, translation xyz. Reset takes one
// pose and settles it for 50 steps; the input state is ignored in that case.
std::vector<double> step(mhr::Buffer<double> cages, mhr::Buffer<double> state,
                         mhr::Buffer<double> poses, bool reset);

} // namespace mystral::metahuman::soft_tissue
