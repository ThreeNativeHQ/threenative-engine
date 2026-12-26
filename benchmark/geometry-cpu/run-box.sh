#!/usr/bin/env bash
set -euo pipefail
output=${1:?new output directory required}
cpu=${2:?one logical CPU required}
mkdir "$output"
output=$(cd "$output" && pwd)
src=packages/runtime-native/src
base=338ad73dce64e8fe334bb8654f2f40da80b57f3b
git show "$base:$src/engine/foundation/math/Primitives.cpp" > "$output/base-primitives.cpp"
common=(-std=c++20 -O3 -ffp-contract=off -ffunction-sections -fdata-sections
    "-I$src" "-I$src/engine/foundation/math"
    benchmark/geometry-cpu/box-bench.cpp
    "$src"/engine/foundation/math/{Vector,Matrix,Quaternion,Euler,Color,ieee754}.cpp
    -Wl,--gc-sections)
g++ "${common[@]}" "$output/base-primitives.cpp" -o "$output/base"
g++ "${common[@]}" "$src/engine/foundation/math/Primitives.cpp" -o "$output/candidate"
python3 benchmark/geometry-cpu/paired-box.py "$output" "$cpu"
