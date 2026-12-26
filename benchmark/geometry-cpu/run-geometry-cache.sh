#!/usr/bin/env bash
set -euo pipefail
output=${1:?new output directory required}
cpu=${2:?one logical CPU required}
dawn=${3:?pinned Dawn installation root required}
dawn=$(cd "$dawn" && pwd)
mkdir "$output"
output=$(cd "$output" && pwd)
src=packages/runtime-native/src
base=20008939383127ca2611780219e77841be34a17c
mkdir -p "$output/base-include/engine/renderer"
for file in geometry_cache.h geometry_cache.cpp; do
    git show "$base:$src/engine/renderer/$file" > "$output/base-include/engine/renderer/$file"
done
python3 - "$output" <<'PY'
import pathlib
import sys
s = pathlib.Path('packages/runtime-native/tests/native-engine/renderer_caches_test.cpp').read_text()
a = s.index('struct CompileDevice')
b = s.index('\nvoid pipelines()', a)
(pathlib.Path(sys.argv[1]) / 'device.inc').write_text(s[a:b])
PY
flags=(-std=c++20 -O3 -ffp-contract=off -ffunction-sections -fdata-sections -pthread -DMYSTRAL_WEBGPU_DAWN "-I$src" -Ipackages/runtime-native/include "-I$dawn/include" "-I$output")
common=(benchmark/geometry-cpu/geometry-cache-bench.cpp "$src"/engine/renderer/gpu_resources.cpp "$src"/engine/foundation/{handles,buffers}.cpp -Wl,--gc-sections "$dawn/lib64/libwebgpu_dawn.a" -ldl)
g++ -I"$output/base-include" "${flags[@]}" "$output/base-include/engine/renderer/geometry_cache.cpp" "${common[@]}" -o "$output/base-final"
g++ "${flags[@]}" "$src/engine/renderer/geometry_cache.cpp" "${common[@]}" -o "$output/grow-final"
python3 benchmark/geometry-cpu/paired-geometry-cache.py "$output" "$cpu"
