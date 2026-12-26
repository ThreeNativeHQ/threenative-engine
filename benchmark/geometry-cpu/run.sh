#!/usr/bin/env bash
# Run from the repository root. The output directory must be a new directory.
set -euo pipefail
base=${1:?baseline commit required}
output=${2:?new output directory required}
cpu=${3:?one logical CPU required}
mkdir "$output"
output=$(cd "$output" && pwd)
src=packages/runtime-native/src
git show "$base:$src/engine/scene/geometry.cpp" > "$output/base-geometry.cpp"
common=(-std=c++20 -O3 -ffp-contract=off -ffunction-sections -fdata-sections
    "-I$src" "-I$src/engine/scene" -Ipackages/runtime-native/include
    benchmark/geometry-cpu/bench.cpp "$src/engine/foundation/buffers.cpp"
    "$src"/engine/foundation/math/{Vector,Matrix,Quaternion,Euler,Color,Primitives,ieee754}.cpp
    -Wl,--gc-sections)
g++ "${common[@]}" "$output/base-geometry.cpp" -o "$output/base"
g++ "${common[@]}" "$src/engine/scene/geometry.cpp" -o "$output/candidate"
sha256sum "$output/base" "$output/candidate" > "$output/binaries.sha256"
g++ --version > "$output/compiler.txt"
cat /proc/loadavg > "$output/load-before.txt"
for mode in read merge; do
  for i in 1 2 3; do taskset -c "$cpu" "$output/base" "$mode" 8 > "$output/$mode-aa-$i.log"; done
  for i in 1 2 3 4 5; do
    if (( i % 2 )); then arms=(base candidate); else arms=(candidate base); fi
    for arm in "${arms[@]}"; do
      taskset -c "$cpu" "$output/$arm" "$mode" 8 > "$output/$mode-$i-$arm.log"
    done
  done
done
cat /proc/loadavg > "$output/load-after.txt"
python3 - "$output" <<'PY'
from pathlib import Path
from statistics import median
import sys
directory=Path(sys.argv[1])
def load(name):
    rows=[row.split() for row in (directory/name).read_text().splitlines()]
    assert len(rows)==8
    return median(float(row[1]) for row in rows), [row[2] for row in rows]
for mode in ("read","merge"):
    aa=[load(f"{mode}-aa-{i}.log")[0] for i in range(1,4)]
    base=[]; candidate=[]
    for i in range(1,6):
        before, before_hash=load(f"{mode}-{i}-base.log")
        after, after_hash=load(f"{mode}-{i}-candidate.log")
        assert before_hash==after_hash and len(set(before_hash))==1
        base.append(before);candidate.append(after)
    print(mode, "AA ms", aa, "noise ms", max(aa)-min(aa))
    print("base ms", base, "candidate ms", candidate)
    print("speedup", median(base)/median(candidate), "matching output checksums")
PY
