#!/usr/bin/env bash
set -euo pipefail
output=${1:?new output directory required}
cpu=${2:?one logical CPU required}
mkdir "$output"
output=$(cd "$output" && pwd)
src=packages/runtime-native/src
base=fe9cde59254eec27a9a2f2f3a84a4ff8b2acf44a
mkdir -p "$output/baseline-include/engine/scene" "$output/objs"
git show "$base:$src/engine/scene/projected_cull.h" > "$output/baseline-include/engine/scene/projected_cull.h"
git show "$base:$src/engine/scene/projected_cull.cpp" > "$output/base-cull.cpp"
flags=(-std=c++20 -O3 -ffp-contract=off -ffunction-sections -fdata-sections -pthread "-I$src" -Ipackages/runtime-native/include)
for f in "$src"/engine/foundation/{handles,buffers,reachability,members,job_pool}.cpp "$src"/engine/foundation/math/{Vector,Matrix,Quaternion,Euler,Color,Primitives,ieee754}.cpp "$src"/engine/scene/{object3d,camera,nodes,geometry,geometries,curves,shape_utils,material,lights,static_transform,pose_history,raycaster}.cpp; do
  g++ "${flags[@]}" -c "$f" -o "$output/objs/$(basename "$f" .cpp).o"
done
g++ "-I$output/baseline-include" "${flags[@]}" -c "$output/base-cull.cpp" -o "$output/base-cull.o"
g++ "-I$output/baseline-include" "${flags[@]}" -c benchmark/geometry-cpu/streaming-cull-bench.cpp -o "$output/base-bench.o"
g++ "${flags[@]}" -c "$src/engine/scene/projected_cull.cpp" -o "$output/candidate-cull.o"
g++ "${flags[@]}" -c benchmark/geometry-cpu/streaming-cull-bench.cpp -o "$output/candidate-bench.o"
for arm in base candidate; do
  g++ -pthread -Wl,--gc-sections "$output/objs/"*.o "$output/$arm-cull.o" "$output/$arm-bench.o" -o "$output/$arm"
done
python3 benchmark/geometry-cpu/paired-streaming-cull.py "$output" "$cpu"
