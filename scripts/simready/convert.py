"""One NVIDIA SimReady OpenUSD package to a static GLB (PRD-1053).

    blender -b --python-exit-code 1 -P scripts/simready/convert.py -- <entry.usd> <out.glb>

A SimReady stage places its meshes through instances. Blender keeps the instanced mesh as an unplaced
prototype beside the placed copies, and its glTF exporter writes both. So only the placed instances are
copied into a fresh scene, each with its evaluated world matrix, and that scene alone is exported.
"""

import sys

import bpy

entry, out = sys.argv[sys.argv.index("--") + 1 :]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.usd_import(
    filepath=entry, import_usd_preview=True, import_guide=False, import_proxy=False, import_render=True
)
prototypes = {
    member.name
    for holder in bpy.data.objects
    if holder.instance_collection
    for member in holder.instance_collection.all_objects
}
bpy.context.view_layer.update()
placed = [
    (instance.object.original, instance.matrix_world.copy())
    for instance in bpy.context.evaluated_depsgraph_get().object_instances
    if instance.object.type == "MESH"
    and (instance.is_instance or instance.object.original.name not in prototypes)
]
if not placed:
    raise SystemExit("the stage places no mesh")
scene = bpy.data.scenes.new("simready")
for source, matrix in placed:
    copy = bpy.data.objects.new(source.name, source.data)
    copy.matrix_world = matrix
    scene.collection.objects.link(copy)
bpy.context.window.scene = scene
# `displayColor` is a viewport tint. As COLOR_0 it would multiply the material's own color.
bpy.ops.export_scene.gltf(
    filepath=out, export_format="GLB", export_yup=True, use_active_scene=True, export_vertex_color="NONE"
)
