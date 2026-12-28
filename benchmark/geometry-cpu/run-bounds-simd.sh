#!/usr/bin/env bash
set -euo pipefail
out=${1:?fresh result directory}
cpu=${2:?logical CPU}
mkdir "$out"
out=$(cd "$out" && pwd)
src=packages/runtime-native/src
base=870f376b2a5bf90c5f385bfef2854cb2593c8b4a
git show "$base:$src/engine/scene/geometry.cpp" > "$out/base-geometry.cpp"
flags=(-std=c++20 -O3 -ffp-contract=off -ffunction-sections -fdata-sections -I"$src" -I"$src/engine/scene" -Ipackages/runtime-native/include)
deps=("$src/engine/foundation/buffers.cpp" "$src"/engine/foundation/math/{Vector,Matrix,Quaternion,Euler,Color,Primitives,ieee754}.cpp -Wl,--gc-sections)
g++ "${flags[@]}" benchmark/geometry-cpu/bounds-simd-bench.cpp "${deps[@]}" "$out/base-geometry.cpp" -o "$out/base"
g++ "${flags[@]}" benchmark/geometry-cpu/bounds-simd-bench.cpp "${deps[@]}" "$src/engine/scene/geometry.cpp" -o "$out/candidate"
python3 benchmark/geometry-cpu/paired-bounds-simd.py "$out" "$cpu"
