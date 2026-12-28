#!/usr/bin/env bash
set -euo pipefail
out=${1:?fresh output directory required}
cpu=${2:?one logical CPU required}
dawn=${3:?pinned Dawn package directory required}
mkdir "$out"
out=$(cd "$out" && pwd)
src=packages/runtime-native/src
base=d7f5c07677977483e14fe58b57d48b415c41c15e
mkdir -p "$out/base-include/engine/renderer"
# Quoted sibling includes in renderer_internal.h still resolve through the actual source directory.
git show "$base:$src/engine/renderer/renderer_internal.h" > "$out/base-include/engine/renderer/renderer_internal.h"
common=(-std=c++20 -O3 -ffp-contract=off -ffunction-sections -fdata-sections -pthread
    -DMYSTRAL_WEBGPU_DAWN -I"$dawn/include" -I"$src" -I"$src/engine/renderer" -Ipackages/runtime-native/include
    benchmark/geometry-cpu/node-stages-bench.cpp "$src/engine/shader/graph/graph.cpp"
    "$src/engine/shader/ir.cpp" "$src/engine/shader/package.cpp" -Wl,--gc-sections)
g++ -I"$out/base-include" "${common[@]}" -o "$out/base"
g++ -DTN_PAIRED_NODE_STAGES "${common[@]}" -o "$out/candidate"
if "$out/base" 1 1 oracle; then echo "Baseline unexpectedly passed reduced comparisons" >&2; exit 1; fi
"$out/candidate" 1 1 oracle
python3 benchmark/geometry-cpu/paired-node-stages.py "$out" "$cpu"
