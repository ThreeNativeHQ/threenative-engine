#!/usr/bin/env bash
set -euo pipefail
output=${1:?new output directory required}
cpu=${2:?one logical CPU required}
mkdir "$output"
output=$(cd "$output" && pwd)
src=packages/runtime-native/src
base=e696191a4578849f8780e1472fe31a3a30de9d84
git show "$base:$src/engine/foundation/math/Primitives.cpp" > "$output/base-primitives.cpp"
common=(-std=c++20 -O3 -ffp-contract=off -ffunction-sections -fdata-sections
    "-I$src" "-I$src/engine/foundation/math"
    benchmark/geometry-cpu/cull-bench.cpp
    "$src"/engine/foundation/math/{Vector,Matrix,Quaternion,Euler,Color,ieee754}.cpp
    -Wl,--gc-sections)
g++ "${common[@]}" "$output/base-primitives.cpp" -o "$output/cull-base2"
g++ "${common[@]}" "$src/engine/foundation/math/Primitives.cpp" -o "$output/cull-candidate2"
python3 benchmark/geometry-cpu/paired-cull.py "$output" "$cpu"
