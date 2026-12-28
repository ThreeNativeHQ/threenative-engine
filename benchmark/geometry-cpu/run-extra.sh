#!/usr/bin/env bash
# From the repo root; output path must not exist.
set -euo pipefail
output=${1:?new output directory required}
cpu=${2:?one logical CPU required}
mkdir "$output"
output=$(cd "$output" && pwd)
base=adc1dede9f775f0b7adb2805b4e2769a069f7294
src=packages/runtime-native/src
git show "$base:$src/engine/scene/geometry.cpp" > "$output/base-geometry.cpp"
common=(-std=c++20 -O3 -ffp-contract=off -ffunction-sections -fdata-sections
    "-I$src" "-I$src/engine/scene" -Ipackages/runtime-native/include
    benchmark/geometry-cpu/bench.cpp "$src/engine/foundation/buffers.cpp"
    "$src"/engine/foundation/math/{Vector,Matrix,Quaternion,Euler,Color,Primitives,ieee754}.cpp
    -Wl,--gc-sections)
g++ "${common[@]}" "$output/base-geometry.cpp" -o "$output/baseline"
g++ "${common[@]}" "$src/engine/scene/geometry.cpp" -o "$output/candidate"
python3 benchmark/geometry-cpu/paired-extra.py "$output" "$cpu"
