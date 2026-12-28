#!/usr/bin/env bash
set -euo pipefail
output=${1:?new output directory required}
cpu=${2:?one logical CPU required}
mkdir "$output"
output=$(cd "$output" && pwd)
src=packages/runtime-native/src
base=5a7261174393fa59895cc71671d3919be33dd1f1
mkdir -p "$output/baseline-include/engine/scene" "$output/objs"
git show "$base:$src/engine/renderer/render_database.cpp" > "$output/base-render-database.cpp"
python3 - "$output" <<'PY'
import pathlib
import sys
out = pathlib.Path(sys.argv[1])
source = (out / 'base-render-database.cpp').read_text()
start = source.index('        auto collect =', source.index('RenderDatabase::lightsUnder'))
end = source.index('\n    }', start)
body = source[start:end].replace('last.lights', 'lights_')
(out / 'baseline-include/engine/scene/light_walk.h').write_text('''#pragma once
#include "engine/scene/object3d.h"
namespace tn::engine {
class LightWalk {
    Object3D::SubtreeKey key_ = Object3D::kNoSubtree;
    std::vector<Object3D*> lights_;
public:
    const std::vector<Object3D*>& collect(Object3D& root) {
        if (key_ == root.subtreeKey()) return lights_;
        key_ = root.subtreeKey(); lights_.clear();
''' + body + '''
        return lights_;
    }
};
}
''')
PY
flags=(-std=c++20 -O3 -ffp-contract=off -ffunction-sections -fdata-sections -pthread "-I$src" -Ipackages/runtime-native/include)
for f in "$src"/engine/foundation/{handles,buffers,reachability,members,job_pool}.cpp "$src"/engine/foundation/math/{Vector,Matrix,Quaternion,Euler,Color,Primitives,ieee754}.cpp "$src"/engine/scene/{object3d,camera,nodes,geometry,geometries,curves,shape_utils,material,lights,static_transform,pose_history,raycaster}.cpp; do
    g++ "${flags[@]}" -c "$f" -o "$output/objs/$(basename "$f" .cpp).o"
done
g++ -I"$output/baseline-include" "${flags[@]}" benchmark/geometry-cpu/light-walk-bench.cpp "$output/objs/"*.o -Wl,--gc-sections -o "$output/base"
g++ "${flags[@]}" benchmark/geometry-cpu/light-walk-bench.cpp "$output/objs/"*.o -Wl,--gc-sections -o "$output/candidate"
"$output/base"
"$output/candidate"
python3 benchmark/geometry-cpu/paired-light-walk.py "$output" "$cpu"
