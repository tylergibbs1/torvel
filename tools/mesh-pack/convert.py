"""Converts the third-party industrial meshes (NVIDIA SimReady Assets, CC BY 4.0) to the 3D view's mesh pack.

Run inside Blender (5.2 or newer; it reads USD and writes meshopt-compressed glTF, so nothing else is needed):

    python3 -I tools/mesh-pack/fetch.py <source-dir>
    BLENDER=/Applications/Blender.app/Contents/MacOS/Blender pnpm gen:mesh-pack <source-dir> [<out-dir>]

<source-dir> holds one folder per asset as downloaded from huggingface.co/datasets/nvidia/simready-assets
(`<asset>/simready_usd/sm_<asset>_01.usd[a]` with its payloads, and `<asset>/.metadata/LICENSE.txt`).
The source files are data: Blender parses them, nothing in them is run. An asset whose licence file is not
CC BY 4.0 is skipped.

Each asset becomes one GLB with no textures and no UVs: the view draws every surface in its matte clay, so
a texture would never be shown. What a texture says is kept as two surface roles, picked per material from
its name and its texture's mean colour: "shade" (tyres, bare metal, dark trim) and "body". Meshes are
welded, decimated to a triangle budget that fits how many of them the view draws, given smooth-by-angle
normals, centred on x/z with their base at y = 0, and written as plain glTF. Meshopt compression halves
the pack (0.3 MB instead of 0.7 MB) but its decoder compiles WebAssembly, which the app's Content
Security Policy does not allow; at this size the saving is not worth loosening it.

Get the source with tools/mesh-pack/fetch.py (pinned dataset revision, sha256-checked).
"""

import json
import os
import sys

import bpy

# asset folder -> (output name, triangle budget). Budgets: entities are drawn by the thousand, vehicles
# by the dozen, fixtures once per block. Only meshes the view draws are converted; the other approved
# assets (docs/audits/3d-realism.md lists them with their converted sizes) are added here when a view
# needs them.
ASSETS = {
    "warehouse_klt_small_a01": ("tote", 240),
    "box_cardboard_a01": ("carton", 60),
    "pallet_block_a01": ("pallet", 600),
    "vehicle_forklift_orange_a01": ("forklift", 10000),
}

SHADE_LUMINANCE = 0.06  # linear mean albedo below this reads as dark trim


def licence_ok(folder):
    path = os.path.join(folder, ".metadata", "LICENSE.txt")
    if not os.path.isfile(path):
        return False
    with open(path, encoding="utf-8", errors="replace") as f:
        head = f.read(4096)
    return "Attribution 4.0 International" in head and "NonCommercial" not in head and "NoDerivatives" not in head


def root_usd(folder):
    base = os.path.join(folder, "simready_usd")
    for name in sorted(os.listdir(base)):
        if name.startswith("sm_") and name.endswith(("_01.usd", "_01.usda")):
            return os.path.join(base, name)
    raise FileNotFoundError(f"no root USD in {base}")


def mean_albedo(material):
    """Linear mean base colour of a material: its base-colour texture's mean, or the plain value."""
    if not material or not material.use_nodes:
        return (0.5, 0.5, 0.5)
    for node in material.node_tree.nodes:
        if node.type != "BSDF_PRINCIPLED":
            continue
        socket = node.inputs["Base Color"]
        if not socket.is_linked:
            return tuple(socket.default_value[:3])
        tex = socket.links[0].from_node
        image = getattr(tex, "image", None)
        if image is None:
            return (0.5, 0.5, 0.5)
        path = bpy.path.abspath(image.filepath).replace("<UDIM>", "1001")
        if not os.path.isfile(path):
            return (0.5, 0.5, 0.5)
        img = bpy.data.images.load(path, check_existing=True)
        img.colorspace_settings.name = "sRGB"
        img.scale(16, 16)
        px = list(img.pixels)
        n = len(px) // 4
        rgb = [sum(px[i * 4 + c] for i in range(n)) / n for c in range(3)]
        return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb)
    return (0.5, 0.5, 0.5)


def role_of(material):
    """"shade" for rubber and bare metal (by the material's name), else for a dark mean albedo."""
    name = material.name.lower() if material else ""
    if "rubber" in name or ("metal" in name and "painted" not in name):
        return "shade"
    r, g, b = mean_albedo(material)
    return "shade" if 0.2126 * r + 0.7152 * g + 0.0722 * b < SHADE_LUMINANCE else "body"


def role_materials():
    out = {}
    for role, colour in (("body", (0.6, 0.6, 0.6, 1)), ("shade", (0.08, 0.08, 0.08, 1))):
        m = bpy.data.materials.new(role)
        m.use_nodes = True
        m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = colour
        out[role] = m
    return out


def convert(folder, out_path, budget):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.wm.usd_import(
        filepath=root_usd(folder),
        import_cameras=False,
        import_lights=False,
        import_curves=False,
        import_volumes=False,
        import_points=False,
        import_skeletons=False,
        import_blendshapes=False,
        import_guide=False,
        import_proxy=False,
        import_render=True,
        support_scene_instancing=False,
        import_textures_mode="IMPORT_NONE",
        create_world_material=False,
        apply_unit_conversion_scale=True,
    )
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    roles = role_materials()
    for o in meshes:
        o.data = o.data.copy()
        for slot in o.material_slots:
            slot.material = roles[role_of(slot.material)]
        if not o.material_slots:
            o.data.materials.append(roles["body"])
    for o in bpy.context.scene.objects:
        o.select_set(o.type == "MESH")
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    for o in [o for o in bpy.context.scene.objects if o != obj]:
        bpy.data.objects.remove(o, do_unlink=True)
    mesh = obj.data
    for uv in list(mesh.uv_layers):
        mesh.uv_layers.remove(uv)
    for attr in list(mesh.color_attributes):
        mesh.color_attributes.remove(attr)

    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=0.0005)
    bpy.ops.mesh.delete_loose()
    bpy.ops.object.mode_set(mode="OBJECT")
    before = sum(len(p.vertices) - 2 for p in mesh.polygons)
    if before > budget:
        # Flat panels first (planar dissolve), then edge collapse to the budget.
        flat = obj.modifiers.new("planar", "DECIMATE")
        flat.decimate_type = "DISSOLVE"
        flat.angle_limit = 0.035
        bpy.ops.object.modifier_apply(modifier=flat.name)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.quads_convert_to_tris()
        bpy.ops.object.mode_set(mode="OBJECT")
        now = len(mesh.polygons)
    if before > budget and now > budget:
        mod = obj.modifiers.new("decimate", "DECIMATE")
        mod.ratio = budget / now
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.ops.object.shade_smooth_by_angle(angle=0.6)

    # Base on the floor, centred on the vertical axis (Blender is z-up; the exporter turns it to y-up).
    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    zs = [v.co.z for v in mesh.vertices]
    shift = ((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, min(zs))
    for v in mesh.vertices:
        v.co.x -= shift[0]
        v.co.y -= shift[1]
        v.co.z -= shift[2]
    after = sum(len(p.vertices) - 2 for p in mesh.polygons)

    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_copyright="NVIDIA SimReady Assets, CC BY 4.0; converted and modified",
        export_texcoords=False,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_vertex_color="NONE",
        export_attributes=False,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_skins=False,
        export_morph=False,
        export_extras=False,
        export_yup=True,
        export_apply=True,
        export_meshopt_compression_enable=False,
    )
    size = (max(xs) - min(xs), max(zs) - min(zs), max(ys) - min(ys))
    return {"triangles": [before, after], "size": [round(s, 3) for s in size], "bytes": os.path.getsize(out_path)}


def main():
    args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if not args:
        raise SystemExit("usage: blender -b --python convert.py -- <source-dir> [<out-dir>]")
    src = os.path.abspath(args[0])
    here = os.path.dirname(os.path.abspath(__file__))
    out = os.path.abspath(args[1]) if len(args) > 1 else os.path.join(here, "..", "..", "apps", "web", "src", "workspace", "three", "assets")
    os.makedirs(out, exist_ok=True)
    report = {}
    for asset, (name, budget) in ASSETS.items():
        folder = os.path.join(src, asset)
        if not licence_ok(folder):
            print(f"SKIP {asset}: no CC BY 4.0 licence file")
            continue
        report[name] = {"asset": asset, **convert(folder, os.path.join(out, f"{name}.glb"), budget)}
        r = report[name]
        print(f"{name:22} {r['triangles'][0]:>8} -> {r['triangles'][1]:>5} tris {r['bytes']:>8} B  size {r['size']}")
    with open(os.path.join(src, "conversion-report.json"), "w") as f:
        json.dump(report, f, indent=1)
    print(f"total {sum(r['bytes'] for r in report.values())} B in {len(report)} files")


main()
