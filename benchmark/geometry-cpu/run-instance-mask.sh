#!/usr/bin/env bash
set -euo pipefail
out=${1:?fresh result directory}
cpu=${2:?logical CPU}
dawn=${3:?pinned Dawn directory}
mkdir "$out"
out=$(cd "$out" && pwd)
src=packages/runtime-native/src
mkdir -p "$out/base-include/engine/renderer"
git show "3bc485fbf609bb6e184cd91209fb6c7f9e0df500:$src/engine/renderer/renderer_internal.h" >"$out/base-include/engine/renderer/renderer_internal.h"
flags=(-std=c++20 -O3 -ffp-contract=off -ffunction-sections -fdata-sections -pthread -DMYSTRAL_WEBGPU_DAWN -I"$dawn/include" -I"$src" -I"$src/engine/renderer" -Ipackages/runtime-native/include benchmark/geometry-cpu/instance-mask-bench.cpp -Wl,--gc-sections)
g++ -I"$out/base-include" "${flags[@]}" -o "$out/base"
g++ "${flags[@]}" -o "$out/candidate"
"$out/base" 1 0 oracle
"$out/candidate" 1 0 oracle
python3 benchmark/geometry-cpu/paired-instance-mask.py "$out" "$cpu"
