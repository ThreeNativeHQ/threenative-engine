#!/usr/bin/env bash
# From repository root; output directory must not exist.
set -euo pipefail
output=${1:?new output directory required}
cpu=${2:?one logical CPU required}
mkdir "$output"
output=$(cd "$output" && pwd)
src=packages/runtime-native/src
baseline=a334b38be45e53aad0dccfbe30500ffaab12af82
git show "$baseline:$src/engine/scene/raycaster.cpp" > "$output/base-raycast.cpp"
common=(-std=c++20 -O3 -ffp-contract=off -ffunction-sections -fdata-sections
    "-I$src" "-I$src/engine/scene" -Ipackages/runtime-native/include
    benchmark/geometry-cpu/bvh-bench.cpp "$src/engine/foundation/buffers.cpp"
    "$src"/engine/foundation/math/{Vector,Matrix,Quaternion,Euler,Color,Primitives,ieee754}.cpp
    "$src/engine/scene/geometry.cpp" -Wl,--gc-sections)
g++ "${common[@]}" "-DTN_BVH_SOURCE=\"$output/base-raycast.cpp\"" -o "$output/baseline"
g++ "${common[@]}" '-DTN_BVH_SOURCE="engine/scene/raycaster.cpp"' -o "$output/candidate"
python3 benchmark/geometry-cpu/paired-bvh.py "$output" "$cpu"
