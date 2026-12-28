#!/usr/bin/env bash
set -euo pipefail
output=${1:?new output directory required}
cpu=${2:?one logical CPU required}
mkdir "$output"
output=$(cd "$output" && pwd)
src=packages/runtime-native/src
base=be4c0dbb82df97e3499d121c1f09a2230550d199
mkdir -p "$output/baseline-include/engine/"{shader,renderer}
for path in shader/position_node.h renderer/material_uniforms.h; do
  git show "$base:$src/engine/$path" > "$output/baseline-include/engine/$path"
done
common=(-std=c++20 -O3 -ffp-contract=off -ffunction-sections -fdata-sections
    "-I$src" -Ipackages/runtime-native/include
    benchmark/geometry-cpu/uniform-bench.cpp
    "$src/engine/shader/graph/graph.cpp" "$src/engine/shader/ir.cpp" "$src/engine/shader/package.cpp"
    -Wl,--gc-sections)
g++ "-I$output/baseline-include" "${common[@]}" -o "$output/base"
g++ "${common[@]}" -o "$output/candidate"
python3 benchmark/geometry-cpu/paired-uniform.py "$output" "$cpu"
