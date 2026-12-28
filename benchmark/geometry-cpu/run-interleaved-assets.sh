#!/usr/bin/env bash
set -euo pipefail
out=${1:?fresh output directory}
cpu=${2:?logical CPU}
mkdir "$out"
out=$(cd "$out" && pwd)
python3 benchmark/geometry-cpu/prep-interleaved-assets.py packages/terrain/starter-assets/fir_tree_01/fir-c-lod2.glb "$out/tree.bin"
python3 benchmark/geometry-cpu/prep-interleaved-assets.py packages/create-threenative/template-assets/assets/mannequin.glb "$out/rig.bin"
g++ -std=c++20 -O3 -ffp-contract=off -Ipackages/runtime-native/src benchmark/geometry-cpu/interleaved-asset-bench.cpp -o "$out/bench"
"$out/bench" oracle
python3 benchmark/geometry-cpu/paired-interleaved-assets.py "$out" "$cpu"
