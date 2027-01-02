"""One NVIDIA SimReady OpenUSD package to a static GLB (PRD-1053).

    blender -b --python-exit-code 1 -P scripts/simready/convert.py -- <entry.usd> <out.glb>

A SimReady stage places its meshes through instances. Blender keeps the instanced mesh as an unplaced
prototype beside the placed copies, and its glTF exporter writes both. So only the placed instances are
copied into a fresh scene, each with its evaluated world matrix, and that scene alone is exported.
"""

import sys

import bpy
from pxr import Usd, UsdShade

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
# NVIDIA keeps glass in its own OmniGlass shader and leaves the UsdPreviewSurface that Blender reads opaque.
GLASS_ALPHA = 0.3
stage = Usd.Stage.Open(entry)  # keep the reference: the prims expire with it
glass = {
    prim.GetName()
    for prim in stage.Traverse(Usd.TraverseInstanceProxies(Usd.PrimAllPrimsPredicate))
    if prim.IsA(UsdShade.Material)
    and (
        prim.GetName().startswith("m_trans__")
        or "visually_transparent" in (prim.GetAttribute("omni:simready:nonvisual:attributes").Get() or [])
        or any("OmniGlass" in str(child.GetAttribute("info:mdl:sourceAsset").Get()) for child in prim.GetChildren())
    )
}
for material in bpy.data.materials:
    if material.name.rsplit(".", 1)[0] not in glass and material.name not in glass:
        continue
    for node in material.node_tree.nodes if material.node_tree else []:
        alpha = node.inputs.get("Alpha") if node.type == "BSDF_PRINCIPLED" else None
        if alpha and not alpha.is_linked and alpha.default_value == 1:
            alpha.default_value = GLASS_ALPHA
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
