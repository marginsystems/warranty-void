#!/usr/bin/env python3
"""
WARRANTY VOID — Grand Municipal Archive / Library Wing (24m x 18m x 3.8m)
Blender 4.4 Cycles Metal GPU Builder & HDR Lightmap Baker.

Reads exact walls, bookshelves, study tables, lamps, exit shutter, breaker panel,
and reception phone coordinates from src/sim/layout-data.json so visual geometry,
collision AABBs, and A* navigation waypoints match 100.00% identically!

Optimizations for Open Web Arcade (<35 MB zipped target):
  - Imports each Poly Haven glTF ONCE into a template cache and duplicates mesh data
    for repeated bookshelves, tables, chairs, lamps, and book stacks -> shared textures!
  - Downscales packed diffuse/arm/normal textures cleanly (1024px arch, 512px props)
    before exporting archive.glb with JPEG q78 -> super sharp & compact (~8–13 MB)!
  - Bakes 3x 2048x2048 HDR WebP Cycles lightmaps (lm_arch, lm_furniture, lm_props)
    capturing multi-bounce blue-silver moonlight + warm 2600K banker's lamp pools +
    chandelier candle bounce + red exit sconce!
  - Renders 512x256 360-degree Cycles indoor reflection probe (env_archive.hdr).
"""
import argparse
import json
import math
import subprocess
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "assets_raw"
PUBLIC = ROOT / "public"
LAYOUT_PATH = ROOT / "src" / "sim" / "layout-data.json"
PREVIEW_DIR = ROOT / "blender" / "previews"

# Night horror archive HDR lightmap range:
# 3.4 gives high bit-precision in dark moonlit shadows while preserving warm tungsten lamp pools!
LIGHTMAP_SCALE = 3.4


def t2b(x, y, z):
    """Three.js Y-up (x, y, z) -> Blender Z-up (x, -z, y)."""
    return Vector((float(x), float(-z), float(y)))


def b2t(v):
    """Blender Z-up (x, y, z) -> Three.js Y-up [x, z, -y]."""
    return [round(float(v[0]), 4), round(float(v[2]), 4), round(float(-v[1]), 4)]


def setup_cycles_metal(samples=80, denoise=True):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.get_devices()
    has_metal = False
    for d in prefs.devices:
        use = (d.type == 'METAL')
        d.use = use
        if use:
            has_metal = True
    scene.cycles.device = 'GPU' if has_metal else 'CPU'
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.02
    scene.cycles.use_denoising = denoise
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    scene.cycles.denoising_input_passes = 'RGB_ALBEDO_NORMAL'
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 2
    scene.cycles.transparent_max_bounces = 4
    scene.cycles.sample_clamp_indirect = 6.0
    scene.view_settings.view_transform = 'AgX'
    try:
        scene.view_settings.look = 'AgX - Punchy'
    except Exception:
        scene.view_settings.look = 'None'
    scene.view_settings.exposure = 0.0
    print(f"[Cycles] device={scene.cycles.device} samples={samples} denoise={denoise}")


def make_tinted_pbr_mat(name, tex_dir, uv_scale=(1.0, 1.0), rough_mult=1.0, normal_str=0.8, tint=(1.0, 1.0, 1.0)):
    """Create a glTF-compatible PBR material with baked tint/roughness image variants (cached in /tmp)."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    tc = nt.nodes.new('ShaderNodeTexCoord')
    mp = nt.nodes.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (uv_scale[0], uv_scale[1], 1.0)
    nt.links.new(tc.outputs['UV'], mp.inputs['Vector'])

    cache_dir = Path("/tmp/warranty_void_tex_cache")
    cache_dir.mkdir(parents=True, exist_ok=True)

    def find_tex(prefix):
        for ext in ('jpg', 'png', 'webp'):
            p = tex_dir / f"{prefix}.{ext}"
            if p.exists():
                return p
        return None

    def load_adjusted(src_path, tag, is_non_color, max_dim=1024, tint_rgb=None, r_mult=None):
        out_p = cache_dir / f"{tex_dir.name}_{src_path.stem}_{tag}_{max_dim}.jpg"
        if not out_p.exists():
            im = bpy.data.images.load(str(src_path), check_existing=False)
            w, h = im.size
            if max(w, h) > max_dim:
                scale = max_dim / max(w, h)
                im.scale(max(16, int(w * scale)), max(16, int(h * scale)))
                w, h = im.size
            arr = np.empty(w * h * 4, dtype=np.float32)
            im.pixels.foreach_get(arr)
            arr = arr.reshape((h, w, 4))
            if tint_rgb is not None:
                arr[:, :, 0] *= tint_rgb[0]
                arr[:, :, 1] *= tint_rgb[1]
                arr[:, :, 2] *= tint_rgb[2]
                arr[:, :, :3] = np.clip(arr[:, :, :3], 0.0, 1.0)
            if r_mult is not None:
                arr[:, :, 1] = np.clip(arr[:, :, 1] * r_mult, 0.08, 1.0)
            out_im = bpy.data.images.new(f"Tmp_{tag}", width=w, height=h, alpha=False, float_buffer=False)
            out_im.colorspace_settings.name = 'Non-Color' if is_non_color else 'sRGB'
            out_im.pixels.foreach_set(arr.ravel())
            out_im.filepath_raw = str(out_p)
            out_im.file_format = 'JPEG'
            out_im.save()
            bpy.data.images.remove(out_im)
            bpy.data.images.remove(im)
        img = bpy.data.images.load(str(out_p), check_existing=True)
        img.colorspace_settings.name = 'Non-Color' if is_non_color else 'sRGB'
        return img

    diff_p = find_tex('Diffuse')
    if diff_p:
        tag = f"t{int(tint[0]*100)}_{int(tint[1]*100)}_{int(tint[2]*100)}"
        img = load_adjusted(diff_p, tag, False, max_dim=1024, tint_rgb=tint)
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = img
        nt.links.new(mp.outputs['Vector'], tex.inputs['Vector'])
        nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])

    arm_p = find_tex('arm')
    if arm_p:
        tag = f"r{int(rough_mult*100)}"
        img = load_adjusted(arm_p, tag, True, max_dim=512, r_mult=rough_mult)
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = img
        nt.links.new(mp.outputs['Vector'], tex.inputs['Vector'])
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(tex.outputs['Color'], sep.inputs['Color'])
        nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
        nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])

    nor_p = find_tex('nor_gl')
    if nor_p:
        img = load_adjusted(nor_p, "nor", True, max_dim=512)
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = img
        nt.links.new(mp.outputs['Vector'], tex.inputs['Vector'])
        nmap = nt.nodes.new('ShaderNodeNormalMap')
        nmap.inputs['Strength'].default_value = normal_str
        nt.links.new(tex.outputs['Color'], nmap.inputs['Color'])
        nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])

    return mat


def make_solid_mat(name, rgba, rough=0.55, metal=0.0, emis=None, emis_str=0.0):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = rgba
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    if emis and emis_str > 0.0:
        bsdf.inputs['Emission Color'].default_value = (*emis, 1.0)
        bsdf.inputs['Emission Strength'].default_value = emis_str
    return mat


def make_box(name, size_xyz_bl, loc_bl, mat, bevel=0.005, uv_density=0.65, col=None):
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    (col or bpy.context.scene.collection).objects.link(obj)

    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size_xyz_bl), verts=bm.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1, affect='EDGES', clamp_overlap=True)

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * uv_density, co.y * uv_density
            elif ax >= ay:
                u, v = co.y * uv_density, co.z * uv_density
            else:
                u, v = co.x * uv_density, co.z * uv_density
            loop[uv_layer].uv = (u, v)

    bm.to_mesh(mesh)
    bm.free()
    obj.data.materials.append(mat)
    # Apply world translation directly to vertices so lightmap area packing is uniform (no view_layer lag!)
    obj.data.transform(Matrix.Translation(Vector(loc_bl)))
    obj.location = Vector((0, 0, 0))
    return obj


class PolyHavenTemplateCache:
    """Imports each Poly Haven glTF ONCE, normalizes pivot, resizes textures, and clones fast instances."""

    def __init__(self):
        self.templates = {}

    def get_template(self, asset_id, keep_subnames=None, decimate_ratio=1.0, ground_mode='bottom'):
        key = (asset_id, tuple(keep_subnames) if keep_subnames else None, round(decimate_ratio, 2), ground_mode)
        if key in self.templates:
            return self.templates[key]

        model_dir = RAW / "models" / asset_id
        gltfs = list(model_dir.glob("*.gltf"))
        if not gltfs:
            raise FileNotFoundError(f"No glTF for {asset_id}")

        before = set(bpy.context.scene.objects)
        bpy.ops.import_scene.gltf(filepath=str(gltfs[0]))
        added = [o for o in bpy.context.scene.objects if o not in before]

        meshes = [o for o in added if o.type == 'MESH']
        if keep_subnames is not None:
            kept = []
            for o in meshes:
                if any(k in o.name for k in keep_subnames):
                    kept.append(o)
                else:
                    bpy.data.objects.remove(o, do_unlink=True)
            meshes = kept

        for o in meshes:
            wm = o.matrix_world.copy()
            o.parent = None
            o.matrix_world = wm

        for o in list(added):
            if o in bpy.data.objects.values() and o.type != 'MESH':
                bpy.data.objects.remove(o, do_unlink=True)

        bpy.ops.object.select_all(action='DESELECT')
        for o in meshes:
            o.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]
        if len(meshes) > 1:
            bpy.ops.object.join()
        obj = bpy.context.view_layer.objects.active
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

        if decimate_ratio < 0.99:
            mod = obj.modifiers.new("Dec", 'DECIMATE')
            mod.ratio = decimate_ratio
            bpy.ops.object.modifier_apply(modifier=mod.name)

        verts = [v.co for v in obj.data.vertices]
        min_x = min(v.x for v in verts); max_x = max(v.x for v in verts)
        min_y = min(v.y for v in verts); max_y = max(v.y for v in verts)
        min_z = min(v.z for v in verts); max_z = max(v.z for v in verts)
        cx = (min_x + max_x) * 0.5
        cy = (min_y + max_y) * 0.5
        cz = min_z if ground_mode == 'bottom' else (max_z if ground_mode == 'top' else (min_z + max_z) * 0.5)
        shift = Vector((-cx, -cy, -cz))
        for v in obj.data.vertices:
            v.co = v.co + shift
        obj.data.update()

        dims = Vector((max_x - min_x, max_y - min_y, max_z - min_z))
        # Unlink template from scene so only real instances are baked/exported
        for c in list(obj.users_collection):
            c.objects.unlink(obj)

        self.templates[key] = (obj.data, dims)
        bpy.data.objects.remove(obj, do_unlink=True)
        return self.templates[key]

    def spawn(self, asset_id, instance_name, loc_bl, rot_z_deg=0.0, scale=(1.0, 1.0, 1.0),
              keep=None, dec=1.0, gmode='bottom', col=None):
        tpl_mesh, dims = self.get_template(asset_id, keep, dec, gmode)
        mesh = tpl_mesh.copy()
        mesh.name = f"Mesh_{instance_name}"
        obj = bpy.data.objects.new(instance_name, mesh)
        (col or bpy.context.scene.collection).objects.link(obj)

        if isinstance(scale, (int, float)):
            sx = sy = sz = float(scale)
        else:
            sx, sy, sz = float(scale[0]), float(scale[1]), float(scale[2])

        rot_m = Euler((0.0, 0.0, math.radians(rot_z_deg)), 'XYZ').to_matrix().to_4x4()
        scale_m = Euler((0, 0, 0)).to_matrix().to_4x4()
        scale_m[0][0], scale_m[1][1], scale_m[2][2] = sx, sy, sz
        mat = rot_m @ scale_m
        for v in obj.data.vertices:
            v.co = (mat @ v.co) + Vector(loc_bl)
        obj.data.update()

        wverts = [v.co for v in obj.data.vertices]
        bounds = {
            "min": Vector((min(v.x for v in wverts), min(v.y for v in wverts), min(v.z for v in wverts))),
            "max": Vector((max(v.x for v in wverts), max(v.y for v in wverts), max(v.z for v in wverts))),
        }
        return obj, bounds


def build_windowed_wall(prefix, axis, fixed_coord, span_min, span_max, wall_t, room_h, win_centers, win_w, win_z0, win_z1,
                        mat_wall, mat_wainscot, mat_trim, mat_glass, col_arch, col_glass, arch_objs):
    """
    Build an exterior wall along X (axis='X', fixed Y) or Y (axis='Y', fixed X) with recessed tall casement windows!
    """
    def add_a(o):
        arch_objs.append(o)
        return o

    # Sort window spans
    wins = sorted([(c - win_w * 0.5, c + win_w * 0.5) for c in win_centers])
    win_h = win_z1 - win_z0
    top_h = room_h - win_z1

    def box_along(name, a0, a1, z0, z1, thick, off_inward, mat, bev=0.005):
        la = a1 - a0
        ca = (a0 + a1) * 0.5
        lz = z1 - z0
        cz = (z0 + z1) * 0.5
        if axis == 'X':
            size = (la, thick, lz)
            loc = (ca, fixed_coord + off_inward, cz)
        else:
            size = (thick, la, lz)
            loc = (fixed_coord + off_inward, ca, cz)
        return make_box(name, size, loc, mat, bevel=bev, uv_density=0.55, col=col_arch)

    # Full lower wall below windows & upper wall above windows
    add_a(box_along(f"{prefix}_Below", span_min, span_max, 0.0, win_z0, wall_t, 0.0, mat_wall))
    add_a(box_along(f"{prefix}_Above", span_min, span_max, win_z1, room_h, wall_t, 0.0, mat_wall))

    # Solid piers between windows
    cursor = span_min
    for wi, (w0, w1) in enumerate(wins):
        if w0 > cursor + 0.05:
            add_a(box_along(f"{prefix}_Pier_{wi}", cursor, w0, win_z0, win_z1, wall_t, 0.0, mat_wall))
        cursor = w1
    if span_max > cursor + 0.05:
        add_a(box_along(f"{prefix}_PierEnd", cursor, span_max, win_z0, win_z1, wall_t, 0.0, mat_wall))

    # Rich dark mahogany wainscoting along lower interior wall (below windows)
    inward_sign = -1.0 if fixed_coord > 0 else 1.0
    inward_face = inward_sign * (wall_t * 0.5 - 0.015)
    add_a(box_along(f"{prefix}_Wainscot", span_min + 0.2, span_max - 0.2, 0.0, win_z0 - 0.02, 0.035, inward_face, mat_wainscot, bev=0.004))

    # Tall gothic-inspired casement window frames, deep sills, mullions & subtle moonlight glass
    for wi, (w0, w1) in enumerate(wins):
        wc = (w0 + w1) * 0.5
        ft = 0.075
        # Sill
        add_a(box_along(f"{prefix}_WinSill_{wi}", w0 - 0.08, w1 + 0.08, win_z0 - 0.02, win_z0 + 0.04, wall_t + 0.09, inward_sign * 0.03, mat_trim, bev=0.006))
        # Outer frame
        add_a(box_along(f"{prefix}_WinTop_{wi}", w0, w1, win_z1 - ft, win_z1, 0.11, 0.0, mat_trim, bev=0.004))
        add_a(box_along(f"{prefix}_WinL_{wi}", w0, w0 + ft, win_z0, win_z1, 0.11, 0.0, mat_trim, bev=0.004))
        add_a(box_along(f"{prefix}_WinR_{wi}", w1 - ft, w1, win_z0, win_z1, 0.11, 0.0, mat_trim, bev=0.004))
        # Vertical & 2 horizontal mullions (casts classic horror moonlit window-pane shadows!)
        add_a(box_along(f"{prefix}_WinMulV_{wi}", wc - 0.028, wc + 0.028, win_z0 + 0.04, win_z1 - 0.05, 0.07, 0.0, mat_trim, bev=0.003))
        for mi, frac in enumerate((0.35, 0.68)):
            mz = win_z0 + win_h * frac
            add_a(box_along(f"{prefix}_WinMulH_{wi}_{mi}", w0 + 0.05, w1 - 0.05, mz - 0.022, mz + 0.022, 0.06, 0.0, mat_trim, bev=0.003))
        # Reflective glass pane (no shadow casting so moonlight pours sharply through!)
        if axis == 'X':
            g_size = (win_w - 0.10, 0.012, win_h - 0.10)
            g_loc = (wc, fixed_coord, (win_z0 + win_z1) * 0.5)
        else:
            g_size = (0.012, win_w - 0.10, win_h - 0.10)
            g_loc = (fixed_coord, wc, (win_z0 + win_z1) * 0.5)
        g_obj = make_box(f"WindowGlass_{prefix}_{wi}", g_size, g_loc, mat_glass, bevel=0.0, col=col_glass)
        g_obj.visible_shadow = False


def build_archive(layout, cache, col_arch, col_furn, col_props, col_glass, manifest):
    W = layout["room"]["width"]
    D = layout["room"]["depth"]
    H = layout["room"]["height"]
    hw, hd = W * 0.5, D * 0.5
    WALL_T = 0.36

    # Materials (moody grand antique municipal archive palette!)
    mat_floor = make_tinted_pbr_mat(
        "Arch_Parquet", RAW / "textures" / "herringbone_parquet",
        uv_scale=(0.52, 0.52), rough_mult=0.68, normal_str=0.85, tint=(0.66, 0.54, 0.44),
    )
    mat_wall = make_tinted_pbr_mat(
        "Arch_Plaster", RAW / "textures" / "beige_wall_001",
        uv_scale=(0.40, 0.40), rough_mult=1.0, normal_str=0.60, tint=(0.56, 0.54, 0.50),
    )
    mat_ceiling = make_tinted_pbr_mat(
        "Arch_Ceiling", RAW / "textures" / "white_plaster_02",
        uv_scale=(0.35, 0.35), rough_mult=1.0, normal_str=0.35, tint=(0.48, 0.48, 0.50),
    )
    mat_wood_dark = make_tinted_pbr_mat(
        "Arch_Mahogany", RAW / "textures" / "fine_grained_wood",
        uv_scale=(0.65, 0.65), rough_mult=0.62, normal_str=0.55, tint=(0.30, 0.20, 0.14),
    )
    mat_rug = make_tinted_pbr_mat(
        "Arch_RunnerRug", RAW / "textures" / "quatrefoil_jacquard_fabric",
        uv_scale=(1.4, 1.4), rough_mult=0.95, normal_str=0.80, tint=(0.48, 0.16, 0.16),
    )
    mat_brass = make_solid_mat("Arch_Brass", (0.76, 0.58, 0.26, 1.0), rough=0.28, metal=0.92)
    mat_steel = make_solid_mat("Arch_ShutterSteel", (0.20, 0.22, 0.25, 1.0), rough=0.42, metal=0.82)
    mat_hazard_y = make_solid_mat("Arch_HazardYellow", (0.86, 0.66, 0.08, 1.0), rough=0.48, metal=0.1)
    mat_hazard_b = make_solid_mat("Arch_HazardBlack", (0.04, 0.04, 0.05, 1.0), rough=0.55, metal=0.1)
    mat_breaker = make_solid_mat("Arch_BreakerBox", (0.14, 0.17, 0.16, 1.0), rough=0.45, metal=0.72)
    mat_phone = make_solid_mat("Arch_RotaryPhone", (0.07, 0.07, 0.08, 1.0), rough=0.25, metal=0.12)
    mat_exit_glow = make_solid_mat("Arch_ExitSign", (0.95, 0.16, 0.10, 1.0), rough=0.3, emis=(1.0, 0.14, 0.08), emis_str=6.0)
    mat_glass = make_solid_mat("WindowGlass", (0.68, 0.82, 1.0, 1.0), rough=0.04, metal=0.0)
    mat_glass.node_tree.nodes['Principled BSDF'].inputs['Alpha'].default_value = 0.18

    arch_objs = []
    furn_objs = []
    prop_objs = []

    def add_arch(obj):
        arch_objs.append(obj)
        return obj

    # 1. Floor, Ceiling & Grand Coffered Ceiling Beams
    add_arch(make_box("Arch_Floor", (W + WALL_T * 2, D + WALL_T * 2, 0.16), (0, 0, -0.08), mat_floor, 0.0, 0.5, col_arch))
    add_arch(make_box("Arch_Ceiling", (W + WALL_T * 2, D + WALL_T * 2, 0.18), (0, 0, H + 0.09), mat_ceiling, 0.0, 0.4, col_arch))

    # Rich dark timber coffered ceiling beams across the Reading Hall & Foyer (adds huge vertical realism!)
    for bx in (-8.0, -4.0, 0.0, 4.0, 8.0):
        add_arch(make_box(f"Arch_BeamX_{bx:.0f}", (0.28, D, 0.24), (bx, 0.0, H - 0.12), mat_wood_dark, 0.008, 0.5, col_arch))
    for by in (-4.0, 0.0, 4.0):
        add_arch(make_box(f"Arch_BeamY_{by:.0f}", (W, 0.28, 0.24), (0.0, by, H - 0.12), mat_wood_dark, 0.008, 0.5, col_arch))

    # Crimson runner carpet down the grand central aisle + Director's Study rug
    add_arch(make_box("Arch_CentralRunner", (2.10, 11.4, 0.014), (0.0, -1.6, 0.007), mat_rug, 0.004, 0.8, col_arch))
    add_arch(make_box("Arch_StudyRug", (4.6, 3.4, 0.014), (0.0, 6.4, 0.007), mat_rug, 0.004, 0.8, col_arch))

    # 2. Exterior Perimeter Walls with Tall Moonlit Casement Windows
    # Remember Blender Y = -Three.js Z!
    # West wall: X = -12, Blender Y = +5.6, +1.2, -5.8 (Three.js Z = -5.6, -1.2, +5.8)
    west_wins_y = [5.6, 1.2, -5.8]
    east_wins_y = [5.6, 1.2, -5.8]
    north_wins_x = [-8.2, 8.2]  # North wall is Blender Y = +9.0 (Three.js Z = -9.0)
    south_wins_x = [-8.2, 8.2]  # South wall is Blender Y = -9.0 (Three.js Z = +9.0), flanks Exit Shutter

    build_windowed_wall("Arch_WestWall", 'Y', -hw - WALL_T * 0.5, -hd - WALL_T, hd + WALL_T, WALL_T, H,
                        west_wins_y, 2.2, 0.72, 3.25, mat_wall, mat_wood_dark, mat_wood_dark, mat_glass, col_arch, col_glass, arch_objs)
    build_windowed_wall("Arch_EastWall", 'Y', hw + WALL_T * 0.5, -hd - WALL_T, hd + WALL_T, WALL_T, H,
                        east_wins_y, 2.2, 0.72, 3.25, mat_wall, mat_wood_dark, mat_wood_dark, mat_glass, col_arch, col_glass, arch_objs)
    build_windowed_wall("Arch_NorthWall", 'X', hd + WALL_T * 0.5, -hw - WALL_T, hw + WALL_T, WALL_T, H,
                        north_wins_x, 2.3, 0.72, 3.25, mat_wall, mat_wood_dark, mat_wood_dark, mat_glass, col_arch, col_glass, arch_objs)
    build_windowed_wall("Arch_SouthWall", 'X', -hd - WALL_T * 0.5, -hw - WALL_T, hw + WALL_T, WALL_T, H,
                        south_wins_x, 2.1, 1.45, 3.25, mat_wall, mat_wood_dark, mat_wood_dark, mat_glass, col_arch, col_glass, arch_objs)

    # 3. Interior Partition Walls (EXACT from layout-data.json!) + Wainscoting + Pilasters + Grand Arch Headers
    for w in layout["walls"]:
        loc = t2b(w["x"], w["h"] * 0.5, w["z"])
        size = (w["sx"], w["sz"], w["h"])
        add_arch(make_box(f"Arch_{w['id']}", size, loc, mat_wall, 0.008, 0.5, col_arch))
        # Dark wood wainscoting band around lower 0.95m of every interior wall
        add_arch(make_box(f"Arch_{w['id']}_Wain", (w["sx"] + 0.04, w["sz"] + 0.04, 0.96), t2b(w["x"], 0.48, w["z"]), mat_wood_dark, 0.006, 0.6, col_arch))
        # Baseboard & chair rail trim
        add_arch(make_box(f"Arch_{w['id']}_Rail", (w["sx"] + 0.07, w["sz"] + 0.07, 0.065), t2b(w["x"], 0.97, w["z"]), mat_wood_dark, 0.005, 0.6, col_arch))

    # Decorative Overhead Arch Lintels above Foyer Grand Archway & Study Doorways (Y = 3.05..3.80, well above player & monsters!)
    add_arch(make_box("Arch_FoyerGrandHeader", (4.4, 0.44, 0.72), t2b(0.0, 3.44, 3.6), mat_wood_dark, 0.01, 0.5, col_arch))
    add_arch(make_box("Arch_FoyerWestHeader", (5.4, 0.44, 0.68), t2b(-9.3, 3.46, 3.6), mat_wood_dark, 0.01, 0.5, col_arch))
    add_arch(make_box("Arch_FoyerEastHeader", (5.4, 0.44, 0.68), t2b(9.3, 3.46, 3.6), mat_wood_dark, 0.01, 0.5, col_arch))
    add_arch(make_box("Arch_StudyDoorLHeader", (2.7, 0.42, 0.78), t2b(-3.65, 3.41, -3.8), mat_wood_dark, 0.01, 0.5, col_arch))
    add_arch(make_box("Arch_StudyDoorRHeader", (2.7, 0.42, 0.78), t2b(3.65, 3.41, -3.8), mat_wood_dark, 0.01, 0.5, col_arch))

    # 4. Industrial Steel Exit Shutter (South Wall X=0, Z=+8.85 -> Blender Y=-8.85) + Overhead Red EXIT Sign
    sh = layout["exitShutter"]
    sh_y = -sh["z"]
    # Heavy steel frame pilasters & roller hood housing
    add_arch(make_box("Arch_ShutterFrameL", (0.20, 0.24, sh["height"] + 0.2), (-sh["width"] * 0.5 - 0.10, sh_y + 0.08, (sh["height"] + 0.2) * 0.5), mat_steel, 0.008, 0.5, col_arch))
    add_arch(make_box("Arch_ShutterFrameR", (0.20, 0.24, sh["height"] + 0.2), (sh["width"] * 0.5 + 0.10, sh_y + 0.08, (sh["height"] + 0.2) * 0.5), mat_steel, 0.008, 0.5, col_arch))
    add_arch(make_box("Arch_ShutterHood", (sh["width"] + 0.52, 0.38, 0.36), (0.0, sh_y + 0.12, sh["height"] + 0.18), mat_steel, 0.012, 0.5, col_arch))
    # Corrugated horizontal slats (exported as named ShutterDoor group? We also animate shutter opening dynamically in Three.js, so keep static frame in GLB and build movable corrugated shutter in Three.js or keep backing recess here!)
    # Recessed dark exterior stairwell behind shutter (visible when shutter lifts on WIN!)
    add_arch(make_box("Arch_ShutterBack", (sh["width"], 0.06, sh["height"]), (0.0, sh_y - 0.05, sh["height"] * 0.5), mat_hazard_b, 0.0, 0.5, col_arch))
    # Hazard threshold plate on floor in front of Exit Shutter
    for si in range(7):
        sx = -sh["width"] * 0.43 + si * (sh["width"] * 0.86 / 6.0)
        m = mat_hazard_y if si % 2 == 0 else mat_hazard_b
        add_arch(make_box(f"Arch_HazardStrip_{si}", (0.38, 0.32, 0.014), (sx, sh_y + 0.30, 0.007), m, 0.002, 1.0, col_arch))
    # Glowing Red EXIT Sign above Shutter Hood
    add_arch(make_box("Arch_ExitSignBox", (0.76, 0.14, 0.24), (0.0, sh_y + 0.22, sh["height"] + 0.54), mat_breaker, 0.006, 1.0, col_arch))
    add_arch(make_box("Prop_ExitSignGlow", (0.64, 0.03, 0.15), (0.0, sh_y + 0.29, sh["height"] + 0.54), mat_exit_glow, 0.002, 1.0, col_arch))

    # 5. Industrial 5-Slot Breaker Panel Housing on South Wall (X=-2.35, Z=+8.78)
    bp = layout["breakerPanel"]
    bp_bl = t2b(bp["x"], bp["y"], bp["z"])
    add_arch(make_box("Arch_BreakerCabinet", (0.74, 0.18, 0.96), bp_bl, mat_breaker, 0.012, 1.0, col_arch))
    add_arch(make_box("Arch_BreakerConduit", (0.06, 0.06, 2.0), (bp_bl.x, bp_bl.y - 0.04, bp_bl.z + 1.45), mat_steel, 0.004, 1.0, col_arch))
    # Horizontal conduit over to exit shutter hood
    add_arch(make_box("Arch_BreakerPipeH", (2.4, 0.055, 0.055), (bp_bl.x + 1.2, bp_bl.y - 0.04, sh["height"] + 0.22), mat_steel, 0.004, 1.0, col_arch))

    # ================================================================
    # 6. FURNITURE & TALL BOOK STACKS (EXACT layout-data.json!)
    # ================================================================
    lamp_bulbs = []

    # Bookshelf leather-bound book materials (lean geometry, rich municipal library colors!)
    mat_bk_red = make_solid_mat("Book_Crimson", (0.36, 0.08, 0.08, 1.0), rough=0.68)
    mat_bk_grn = make_solid_mat("Book_Forest", (0.08, 0.22, 0.14, 1.0), rough=0.72)
    mat_bk_nav = make_solid_mat("Book_Navy", (0.09, 0.13, 0.26, 1.0), rough=0.70)
    mat_bk_tan = make_solid_mat("Book_Leather", (0.34, 0.22, 0.11, 1.0), rough=0.65)
    book_mats = [mat_bk_red, mat_bk_grn, mat_bk_nav, mat_bk_tan]

    def make_shelf_book_row(name, cx, cy, z_bottom, length_y, depth_x, seed):
        """Lightweight multi-material leather book row (~120 tris) for tall library stacks."""
        mesh = bpy.data.meshes.new(name)
        obj = bpy.data.objects.new(name, mesh)
        col_props.objects.link(obj)
        for m in book_mats:
            obj.data.materials.append(m)
        bm = bmesh.new()
        uv_layer = bm.loops.layers.uv.new("UVMap")
        y_cur = cy - length_y * 0.44
        y_end = cy + length_y * 0.44
        idx = 0
        while y_cur < y_end - 0.05:
            h_rng = ((seed * 31 + idx * 17) % 100) / 100.0
            bw = 0.036 + 0.022 * (((seed * 13 + idx * 7) % 10) / 10.0)
            bh = 0.22 + 0.09 * h_rng
            bd = depth_x * (0.72 + 0.18 * (((seed * 19 + idx * 11) % 10) / 10.0))
            if y_cur + bw > y_end:
                break
            ret = bmesh.ops.create_cube(bm, size=1.0)
            verts = ret['verts']
            bmesh.ops.scale(bm, vec=Vector((bd, bw * 0.92, bh)), verts=verts)
            bmesh.ops.translate(bm, vec=Vector((cx, y_cur + bw * 0.5, z_bottom + bh * 0.5)), verts=verts)
            mat_i = (seed + idx * 3) % len(book_mats)
            vset = set(verts)
            for f in bm.faces:
                if all(v in vset for v in f.verts):
                    f.material_index = mat_i
                    for lp in f.loops:
                        lp[uv_layer].uv = (lp.vert.co.y * 2.0, lp.vert.co.z * 2.0)
            y_cur += bw + 0.005
            idx += 1
        bm.to_mesh(mesh)
        bm.free()
        return obj

    for obs in layout["obstacles"]:
        oid = obs["id"]
        kind = obs["kind"]
        loc_bl = t2b(obs["x"], 0.0, obs["z"])

        if kind == "shelf":
            _, dims = cache.get_template("wooden_display_shelves_01", decimate_ratio=0.35)
            half_x = obs["sx"] * 0.25
            half_y = obs["sz"] * 0.25
            sx_fit = (obs["sx"] * 0.49) / max(dims.x, 0.1)
            sy_fit = (obs["sz"] * 0.49) / max(dims.y, 0.1)
            sz_fit = obs["h"] / max(dims.z, 0.1)
            for ix, dx in enumerate((-half_x, half_x)):
                rot = 0.0 if ix == 0 else 180.0
                for iy, dy in enumerate((-half_y, half_y)):
                    o, b = cache.spawn(
                        "wooden_display_shelves_01", f"Furn_{oid}_{ix}_{iy}",
                        (loc_bl.x + dx, loc_bl.y + dy, 0.0),
                        rot_z_deg=rot, scale=(sx_fit, sy_fit, sz_fit), dec=0.35, col=col_furn
                    )
                    furn_objs.append(o)
                    # Stock 3 shelves per bay with crisp low-poly leather-bound books (joined into 1 clean mesh per bay)!
                    bay_books = []
                    for ti, tz in enumerate((0.55, 1.15, 1.72)):
                        bay_books.append(make_shelf_book_row(
                            f"Prop_{oid}_row_{ix}_{iy}_{ti}",
                            loc_bl.x + dx, loc_bl.y + dy, tz,
                            obs["sz"] * 0.46, obs["sx"] * 0.36,
                            seed=(abs(hash(oid)) + ix * 7 + iy * 13 + ti * 29) % 997,
                        ))
                    bpy.ops.object.select_all(action='DESELECT')
                    for bobj in bay_books:
                        bobj.select_set(True)
                    bpy.context.view_layer.objects.active = bay_books[0]
                    bpy.ops.object.join()
                    joined_bk = bpy.context.view_layer.objects.active
                    joined_bk.name = f"Prop_{oid}_books_{ix}_{iy}"
                    prop_objs.append(joined_bk)

        elif kind == "table":
            _, dims = cache.get_template("wooden_table_02")
            # Rotate 90 deg so table length runs along Z (Blender Y)
            # When rotated 90 deg, local X maps to world Y (sz), local Y maps to world X (sx)
            sx_fit = obs["sz"] / max(dims.x, 0.1)
            sy_fit = obs["sx"] / max(dims.y, 0.1)
            sz_fit = obs["h"] / max(dims.z, 0.1)
            o, b = cache.spawn(
                "wooden_table_02", f"Furn_{oid}",
                loc_bl, rot_z_deg=90.0, scale=(sx_fit, sy_fit, sz_fit), col=col_furn
            )
            furn_objs.append(o)
            top_z = b["max"].z
            # Add encyclopedias on table
            bk, _ = cache.spawn("book_encyclopedia_set_01", f"Prop_{oid}_books", (loc_bl.x, loc_bl.y + 0.55, top_z), rot_z_deg=12.0, scale=0.78, dec=0.12, col=col_props)
            prop_objs.append(bk)
            # Add two neatly tucked reading chairs on the outer side of the table
            chair_side = -0.62 if obs["x"] < 0 else 0.62
            chair_rot = -90.0 if obs["x"] < 0 else 90.0
            for ci, cy_off in enumerate((-0.55, 0.55)):
                ch, _ = cache.spawn("dining_chair_02", f"Furn_{oid}_chair_{ci}", (loc_bl.x + chair_side, loc_bl.y + cy_off, 0.0), rot_z_deg=chair_rot + (ci * 8 - 4), scale=0.95, dec=0.35, col=col_furn)
                furn_objs.append(ch)

        elif kind == "desk":
            _, dims = cache.get_template("wooden_table_02")
            sx_fit = obs["sx"] / max(dims.x, 0.1)
            sy_fit = obs["sz"] / max(dims.y, 0.1)
            sz_fit = obs["h"] / max(dims.z, 0.1)
            o, b = cache.spawn("wooden_table_02", f"Furn_{oid}", loc_bl, rot_z_deg=0.0, scale=(sx_fit, sy_fit, sz_fit), col=col_furn)
            furn_objs.append(o)
            top_z = b["max"].z
            # Executive chair behind desk
            chair_y = loc_bl.y + 0.78 if oid == "desk_director" else loc_bl.y - 0.72
            chair_rot = 180.0 if oid == "desk_director" else 0.0
            ch, _ = cache.spawn("dining_chair_02", f"Furn_{oid}_chair", (loc_bl.x, chair_y, 0.0), rot_z_deg=chair_rot, scale=1.0, dec=0.35, col=col_furn)
            furn_objs.append(ch)
            # Books & vintage alarm clock on desk
            bk, _ = cache.spawn("book_encyclopedia_set_01", f"Prop_{oid}_books", (loc_bl.x - 0.68, loc_bl.y + 0.15, top_z), rot_z_deg=18.0, scale=0.78, dec=0.12, col=col_props)
            prop_objs.append(bk)
            clk, _ = cache.spawn("alarm_clock_01", f"Prop_{oid}_clock", (loc_bl.x + 0.45, loc_bl.y + 0.22, top_z), rot_z_deg=160.0, scale=1.0, dec=0.35, col=col_props)
            prop_objs.append(clk)

        elif kind == "console":
            _, dims = cache.get_template("ClassicConsole_01")
            rot = float(obs.get("rotY", 0))
            if abs(rot) > 45.0:
                sx_fit = obs["sz"] / max(dims.x, 0.1)
                sy_fit = obs["sx"] / max(dims.y, 0.1)
            else:
                sx_fit = obs["sx"] / max(dims.x, 0.1)
                sy_fit = obs["sz"] / max(dims.y, 0.1)
            sz_fit = obs["h"] / max(dims.z, 0.1)
            o, b = cache.spawn("ClassicConsole_01", f"Furn_{oid}", loc_bl, rot_z_deg=rot, scale=(sx_fit, sy_fit, sz_fit), dec=0.35, col=col_furn)
            furn_objs.append(o)
            top_z = b["max"].z
            if oid == "console_study_n":
                # Iconic creepy marble busts flanking the Director's ornate mirror!
                for bi, bx in enumerate((-0.52, 0.52)):
                    mb, _ = cache.spawn("marble_bust_01", f"Prop_StudyBust_{bi}", (loc_bl.x + bx, loc_bl.y, top_z), rot_z_deg=180.0 + (bi * 20 - 10), scale=0.92, dec=0.25, col=col_props)
                    prop_objs.append(mb)
            elif oid in ("console_west_aisle", "console_east_aisle"):
                bk, _ = cache.spawn("book_encyclopedia_set_01", f"Prop_{oid}_bk", (loc_bl.x, loc_bl.y + 0.42, top_z), rot_z_deg=rot, scale=0.65, dec=0.12, col=col_props)
                prop_objs.append(bk)

    # 7. Banker's Reading Lamps (from layout-data.json) + Exact Emissive Bulbs
    for lp in layout["lamps"]:
        base_bl = t2b(lp["x"], lp["tableY"], lp["z"])
        lobj, lb = cache.spawn("desk_lamp_arm_01", f"Prop_{lp['id']}", (base_bl.x, base_bl.y, base_bl.z - 0.015), rot_z_deg=-28.0, scale=0.84, dec=0.35, col=col_props)
        prop_objs.append(lobj)
        # Find exact bulb position tucked inside top shade!
        shade_verts = [v.co for v in lobj.data.vertices if v.co.z > lb["max"].z - 0.15]
        if shade_verts:
            bpos = Vector((
                sum(v.x for v in shade_verts) / len(shade_verts),
                sum(v.y for v in shade_verts) / len(shade_verts),
                sum(v.z for v in shade_verts) / len(shade_verts) - 0.035,
            ))
        else:
            bpos = Vector((base_bl.x, base_bl.y, base_bl.z + 0.55))
        lamp_bulbs.append((lp["id"], bpos, lp["color"], lp["energy"]))

        # Glowing emissive bulb sphere
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=0.022, location=bpos)
        bulb = bpy.context.active_object
        bulb.name = f"LampBulb_{lp['id']}"
        bmat = make_solid_mat(f"MatBulb_{lp['id']}", (1.0, 0.88, 0.68, 1.0), rough=0.1, emis=(1.0, 0.72, 0.35), emis_str=14.0)
        bulb.data.materials.append(bmat)
        for c in list(bulb.users_collection):
            c.objects.unlink(bulb)
        col_props.objects.link(bulb)

    # 8. Signature Archive Landmarks: Grand Chandelier, Ornate Mirror, Gilded Portraits, Reception Rotary Phone, Lounge Chairs & Potted Ferns!
    ch, _ = cache.spawn("Chandelier_03", "Furn_GrandChandelier", t2b(0.0, H - 0.02, -0.3), rot_z_deg=0.0, scale=1.18, dec=0.28, gmode='top', col=col_furn)
    furn_objs.append(ch)

    # Ornate gilded mirror above Director's North Console
    mir, _ = cache.spawn("ornate_mirror_01", "Prop_DirectorMirror", t2b(0.0, 1.85, -8.92), rot_z_deg=180.0, scale=1.28, dec=0.32, gmode='center', col=col_props)
    prop_objs.append(mir)

    # Gilded oil portraits on interior foyer & study partition walls
    frame_spots = [
        ("Prop_FrameFoyerL", t2b(-4.4, 2.02, 3.82), 180.0, 1.35),
        ("Prop_FrameFoyerR", t2b(4.4, 2.02, 3.82), 180.0, 1.35),
        ("Prop_FrameHallCenter", t2b(0.0, 2.05, -3.58), 180.0, 1.55),
        ("Prop_FrameStudyBack", t2b(0.0, 2.05, -4.02), 0.0, 1.30),
    ]
    for fname, floc, frot, fsc in frame_spots:
        fr, _ = cache.spawn("fancy_picture_frame_01", fname, floc, rot_z_deg=frot, scale=fsc, dec=0.32, gmode='center', col=col_props)
        prop_objs.append(fr)

    # Creepy marble busts flanking the Grand Foyer Archway on timber pedestals!
    for side, sname in ((-1.0, "L"), (1.0, "R")):
        ped_loc = t2b(side * 2.55, 0.55, 4.18)
        add_arch(make_box(f"Arch_Pedestal_{sname}", (0.48, 0.48, 1.10), ped_loc, mat_wood_dark, 0.008, 0.7, col_arch))
        mb, _ = cache.spawn("marble_bust_01", f"Prop_ArchBust_{sname}", t2b(side * 2.55, 1.10, 4.18), rot_z_deg=180.0 - side * 22.0, scale=0.88, dec=0.25, col=col_props)
        prop_objs.append(mb)

    # Vintage leather armchairs & sofa in Director's Study corners + Reception corner ferns
    sofa, _ = cache.spawn("sofa_02", "Furn_StudySofa", t2b(-3.4, 0.0, -8.1), rot_z_deg=180.0, scale=0.92, dec=0.25, col=col_furn)
    furn_objs.append(sofa)
    lch, _ = cache.spawn("mid_century_lounge_chair", "Furn_StudyChair", t2b(3.4, 0.0, -8.0), rot_z_deg=145.0, scale=0.95, dec=0.28, col=col_furn)
    furn_objs.append(lch)
    for pi, (px, pz) in enumerate(((-10.8, 7.8), (10.8, 7.8), (-10.9, -7.8), (10.9, -7.8))):
        pl, _ = cache.spawn("potted_plant_02", f"Prop_Fern_{pi}", t2b(px, 0.0, pz), rot_z_deg=pi * 65.0, scale=1.15, dec=0.12, col=col_props)
        prop_objs.append(pl)

    # Sculpted Vintage Contractor Support Rotary Desk Phone on Reception Desk!
    ph = layout["deskPhone"]
    ph_bl = t2b(ph["x"], ph["y"], ph["z"])
    prop_objs.append(make_box("Prop_PhoneBase", (0.20, 0.22, 0.095), (ph_bl.x, ph_bl.y, ph_bl.z + 0.048), mat_phone, 0.015, 1.0, col_props))
    prop_objs.append(make_box("Prop_PhoneHandset", (0.26, 0.055, 0.048), (ph_bl.x, ph_bl.y - 0.03, ph_bl.z + 0.125), mat_phone, 0.014, 1.0, col_props))
    prop_objs.append(make_box("Prop_PhoneDial", (0.09, 0.09, 0.018), (ph_bl.x, ph_bl.y + 0.055, ph_bl.z + 0.095), mat_brass, 0.004, 1.0, col_props))

    manifest["lampBulbs"] = [
        {"id": lid, "pos": b2t(bpos), "color": col, "energy": en}
        for lid, bpos, col, en in lamp_bulbs
    ]

    return arch_objs, furn_objs, prop_objs, lamp_bulbs


def setup_night_lighting(layout, lamp_bulbs):
    scene = bpy.context.scene
    W = layout["room"]["width"]
    D = layout["room"]["depth"]
    H = layout["room"]["height"]
    hw, hd = W * 0.5, D * 0.5

    # 1. Moody Midnight Blue-Silver World (readable silhouettes in dark corners, NOT pitch black!)
    world = bpy.data.worlds.new("ArchiveNightWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputWorld')
    bg = nt.nodes.new('ShaderNodeBackground')
    bg.inputs['Color'].default_value = (0.055, 0.088, 0.175, 1.0)
    bg.inputs['Strength'].default_value = 1.05
    nt.links.new(bg.outputs['Background'], out.inputs['Surface'])

    # 2. Cool Silver-Blue Moonlight SUN slicing diagonally through West & North windows!
    moon_d = bpy.data.lights.new("Moon_Silver", type='SUN')
    moon_d.energy = 3.8
    moon_d.color = (0.52, 0.72, 1.0)
    moon_d.angle = math.radians(2.4)
    moon_o = bpy.data.objects.new("Moon_Silver", moon_d)
    scene.collection.objects.link(moon_o)
    # Shine from West-North-West downward into the Reading Hall & Book Stacks
    moon_to = Vector((-0.72, 0.42, 0.55)).normalized()
    moon_o.rotation_euler = moon_to.to_track_quat('Z', 'Y').to_euler()

    # 3. Soft Moonlit Window Portal Area Lights outside ALL 10 exterior windows (lush blue bounce!)
    def add_portal(name, loc, rot_euler, sx, sy, energy):
        ld = bpy.data.lights.new(name, type='AREA')
        ld.shape = 'RECTANGLE'
        ld.size = sx
        ld.size_y = sy
        ld.energy = energy
        ld.color = (0.48, 0.70, 1.0)
        lo = bpy.data.objects.new(name, ld)
        scene.collection.objects.link(lo)
        lo.location = Vector(loc)
        lo.rotation_euler = Euler(rot_euler, 'XYZ')

    # West windows pointing +X into West stacks
    for i, wy in enumerate((5.6, 1.2, -5.8)):
        add_portal(f"MoonPort_W{i}", (-hw - 0.52, wy, 1.98), (math.radians(78), 0.0, math.radians(-90)), 2.1, 2.4, 72.0)
    # East windows pointing -X into East stacks
    for i, wy in enumerate((5.6, 1.2, -5.8)):
        add_portal(f"MoonPort_E{i}", (hw + 0.52, wy, 1.98), (math.radians(78), 0.0, math.radians(90)), 2.1, 2.4, 62.0)
    # North windows pointing -Y into Director's Study & back corridor
    for i, wx in enumerate((-8.2, 8.2)):
        add_portal(f"MoonPort_N{i}", (wx, hd + 0.52, 1.98), (math.radians(-78), 0.0, 0.0), 2.2, 2.4, 68.0)
    # South transom windows pointing +Y into Reception Foyer
    for i, wx in enumerate((-8.2, 8.2)):
        add_portal(f"MoonPort_S{i}", (wx, -hd - 0.52, 2.35), (math.radians(82), 0.0, 0.0), 2.0, 1.7, 50.0)

    # 4. Warm 2600K Tungsten Pools from the 5 Banker's Reading Lamps!
    for lid, bpos, color, energy in lamp_bulbs:
        ld = bpy.data.lights.new(f"Light_{lid}", type='POINT')
        ld.energy = float(energy) * 1.15
        ld.color = tuple(color)
        ld.shadow_soft_size = 0.08
        lo = bpy.data.objects.new(f"Light_{lid}", ld)
        scene.collection.objects.link(lo)
        lo.location = bpos

    # 5. Overhead Central Reading Hall Chandelier Warm Candle Glow
    ch_d = bpy.data.lights.new("Light_Chandelier", type='POINT')
    ch_d.energy = 85.0
    ch_d.color = (1.0, 0.72, 0.38)
    ch_d.shadow_soft_size = 0.32
    ch_o = bpy.data.objects.new("Light_Chandelier", ch_d)
    scene.collection.objects.link(ch_o)
    ch_o.location = t2b(0.0, 2.68, -0.3)

    # 6. Ominous Crimson Emergency Sconce above Exit Shutter & Breaker Panel
    ex_d = bpy.data.lights.new("Light_ExitRed", type='POINT')
    ex_d.energy = 26.0
    ex_d.color = (1.0, 0.16, 0.10)
    ex_d.shadow_soft_size = 0.16
    ex_o = bpy.data.objects.new("Light_ExitRed", ex_d)
    scene.collection.objects.link(ex_o)
    ex_o.location = t2b(0.0, 3.15, 8.35)

    # Decimate hero props slightly & ensure clean export size (<15 MB)
    # Also boost ambient night readability subtly so deep corners stay moody yet legible!
    for idx, (fx, fz) in enumerate(((-8.0, 0.4), (8.0, 0.4), (0.0, 6.2), (0.0, -6.5), (-8.5, -5.2), (8.5, -5.2))):
        fd = bpy.data.lights.new(f"Fill_Night_{idx}", type='POINT')
        fd.energy = 24.0
        fd.color = (0.40, 0.56, 0.86)
        fd.shadow_soft_size = 1.0
        fo = bpy.data.objects.new(f"Fill_Night_{idx}", fd)
        scene.collection.objects.link(fo)
        fo.location = t2b(fx, 3.30, fz)


def render_indoor_probe(out_hdr_path):
    scene = bpy.context.scene
    scene.render.resolution_x = 512
    scene.render.resolution_y = 256
    scene.render.image_settings.file_format = 'HDR'
    scene.cycles.samples = 48

    cam_d = bpy.data.cameras.new("ProbeCam")
    cam_d.type = 'PANO'
    cam_d.panorama_type = 'EQUIRECTANGULAR'
    cam_o = bpy.data.objects.new("ProbeCam", cam_d)
    scene.collection.objects.link(cam_o)
    cam_o.location = t2b(0.0, 1.75, 0.5)
    cam_o.rotation_euler = Euler((math.radians(90.0), 0.0, 0.0), 'XYZ')
    scene.camera = cam_o

    out_hdr_path.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(out_hdr_path)
    bpy.ops.render.render(write_still=True)
    print(f"[Probe] Rendered 360 HDR probe ({out_hdr_path.stat().st_size // 1024} KB)")
    bpy.data.objects.remove(cam_o, do_unlink=True)


def render_preview(name, pos_t, target_t, fov=64):
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
    scene.render.image_settings.file_format = 'PNG'
    scene.cycles.samples = 48

    cam_d = bpy.data.cameras.new("PrevCam")
    cam_o = bpy.data.objects.new("PrevCam", cam_d)
    scene.collection.objects.link(cam_o)
    scene.camera = cam_o

    b_pos = t2b(*pos_t)
    b_tgt = t2b(*target_t)
    cam_o.location = b_pos
    cam_o.rotation_euler = (b_tgt - b_pos).normalized().to_track_quat('-Z', 'Y').to_euler()
    cam_d.lens_unit = 'FOV'
    cam_d.angle = math.radians(fov)

    out_p = PREVIEW_DIR / f"{name}.png"
    scene.render.filepath = str(out_p)
    bpy.ops.render.render(write_still=True)
    print(f"[Preview] Saved {out_p}")
    bpy.data.objects.remove(cam_o, do_unlink=True)


def ensure_lightmap_uvs(objs, uv_name="UVMap_LM", margin=0.003):
    for o in objs:
        if len(o.data.uv_layers) == 0:
            o.data.uv_layers.new(name="UVMap")
        lm_uv = o.data.uv_layers[uv_name] if uv_name in o.data.uv_layers else o.data.uv_layers.new(name=uv_name)
        o.data.uv_layers.active = lm_uv

    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(
        angle_limit=math.radians(66.0),
        margin_method='SCALED',
        island_margin=0.002,
        area_weight=1.0,
        correct_aspect=True,
        scale_to_bounds=False,
    )
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(
        udim_source='CLOSEST_UDIM',
        rotate=True,
        rotate_method='ANY',
        scale=True,
        merge_overlap=False,
        margin_method='SCALED',
        margin=margin,
    )
    bpy.ops.object.mode_set(mode='OBJECT')

    for o in objs:
        o.data.uv_layers[0].active_render = True
        o.data.uv_layers.active = o.data.uv_layers[uv_name]


def bake_atlas_combined(objs, img_name, size, samples, uv_name="UVMap_LM"):
    """Join temp copies into ONE mesh for fast Metal GPU direct+indirect Cycles DIFFUSE baking."""
    scene = bpy.context.scene
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.bake.use_pass_direct = True
    scene.render.bake.use_pass_indirect = True
    scene.render.bake.use_pass_color = False
    scene.render.bake.margin = 10
    scene.render.bake.margin_type = 'EXTEND'
    scene.render.bake.use_clear = True

    dups = []
    orig_hide = []
    for o in objs:
        orig_hide.append((o, o.hide_render))
        dup = o.copy()
        dup.data = o.data.copy()
        bpy.context.scene.collection.objects.link(dup)
        dups.append(dup)
        o.hide_render = True

    bpy.ops.object.select_all(action='DESELECT')
    for d in dups:
        d.select_set(True)
    bpy.context.view_layer.objects.active = dups[0]
    if len(dups) > 1:
        bpy.ops.object.join()
    bake_obj = bpy.context.view_layer.objects.active
    bake_obj.name = f"TmpBake_{img_name}"
    bake_obj.data.uv_layers[0].active_render = True
    bake_obj.data.uv_layers.active = bake_obj.data.uv_layers[uv_name]

    img = bpy.data.images.new(img_name, width=size, height=size, alpha=False, float_buffer=True)
    img.colorspace_settings.name = 'Linear Rec.709'

    temp_nodes = []
    seen_mats = set()
    for slot in bake_obj.material_slots:
        mat = slot.material
        if not mat or not mat.use_nodes or mat in seen_mats:
            continue
        seen_mats.add(mat)
        nt = mat.node_tree
        node = nt.nodes.new('ShaderNodeTexImage')
        node.image = img
        for n in nt.nodes:
            n.select = False
        node.select = True
        nt.nodes.active = node
        temp_nodes.append((nt, node))

    bpy.ops.object.select_all(action='DESELECT')
    bake_obj.select_set(True)
    bpy.context.view_layer.objects.active = bake_obj
    bpy.ops.object.bake(type='DIFFUSE')

    arr = np.empty(size * size * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    arr = arr.reshape((size, size, 4))[:, :, :3].copy()

    for nt, node in temp_nodes:
        nt.nodes.remove(node)
    bpy.data.images.remove(img)
    md = bake_obj.data
    bpy.data.objects.remove(bake_obj, do_unlink=True)
    bpy.data.meshes.remove(md, do_unlink=True)
    for o, h in orig_hide:
        o.hide_render = h

    return arr


def save_lightmap_webp(linear_rgb, out_webp_path):
    h, w, _ = linear_rgb.shape
    scaled = np.clip(np.maximum(0.0, linear_rgb) / LIGHTMAP_SCALE, 0.0, 1.0)
    p50 = float(np.percentile(linear_rgb, 50))
    p95 = float(np.percentile(linear_rgb, 95))
    p99 = float(np.percentile(linear_rgb, 99))
    print(f"    [{out_webp_path.name}] irradiance p50={p50:.3f} p95={p95:.3f} p99={p99:.3f} (scale={LIGHTMAP_SCALE})")

    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[:, :, :3] = scaled

    tmp_img = bpy.data.images.new("TmpLM", width=w, height=h, alpha=False, float_buffer=False)
    tmp_img.colorspace_settings.name = 'sRGB'
    tmp_img.pixels.foreach_set(rgba.ravel())

    tmp_png = out_webp_path.with_suffix(".png")
    out_webp_path.parent.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    old_vt, old_lk, old_ex = scene.view_settings.view_transform, scene.view_settings.look, scene.view_settings.exposure
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    scene.view_settings.exposure = 0.0
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.image_settings.color_depth = '8'
    tmp_img.save_render(str(tmp_png), scene=scene)
    scene.view_settings.view_transform, scene.view_settings.look, scene.view_settings.exposure = old_vt, old_lk, old_ex
    bpy.data.images.remove(tmp_img)

    subprocess.run(["/opt/homebrew/bin/cwebp", "-quiet", "-q", "92", "-m", "5", str(tmp_png), "-o", str(out_webp_path)], check=True)
    tmp_png.unlink(missing_ok=True)
    print(f"    Saved {out_webp_path.name} ({out_webp_path.stat().st_size // 1024} KB)")


def downscale_images_for_export(max_prop_dim=512, max_arch_dim=1024):
    """Ensure exported GLB stays crisp AND cleanly under 15 MB for fast OWA loads."""
    for img in list(bpy.data.images):
        if img.size[0] == 0 or img.size[1] == 0:
            continue
        w, h = img.size
        is_arch = any(k in img.name.lower() for k in ("parquet", "beige_wall", "plaster", "fine_grained", "jacquard"))
        limit = max_arch_dim if is_arch else max_prop_dim
        if max(w, h) > limit:
            scale = limit / max(w, h)
            try:
                img.scale(max(16, int(w * scale)), max(16, int(h * scale)))
                img.pack()
            except Exception as e:
                print(f"  [Warn] could not scale {img.name}: {e}")


def export_archive_glb(out_glb_path):
    out_glb_path.parent.mkdir(parents=True, exist_ok=True)
    downscale_images_for_export(max_prop_dim=512, max_arch_dim=1024)

    bpy.ops.object.select_all(action='DESELECT')
    for o in bpy.context.scene.objects:
        if o.type == 'MESH':
            if len(o.data.uv_layers) >= 1:
                o.data.uv_layers[0].active_render = True
            o.select_set(True)

    bpy.ops.export_scene.gltf(
        filepath=str(out_glb_path),
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials='EXPORT',
        export_image_format='JPEG',
        export_image_quality=72,
        export_draco_mesh_compression_enable=False,
        export_cameras=False,
        export_lights=False,
        export_yup=True,
    )
    print(f"[Export] Wrote {out_glb_path} ({out_glb_path.stat().st_size / (1024*1024):.2f} MB)")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--skip-previews", action="store_true")
    parser.add_argument("--atlas-size", type=int, default=2048)
    args = parser.parse_args(argv)

    layout = json.loads(LAYOUT_PATH.read_text())

    bpy.ops.wm.read_factory_settings(use_empty=True)
    setup_cycles_metal(samples=96, denoise=True)

    col_arch = bpy.data.collections.new("Architecture")
    col_furn = bpy.data.collections.new("Furniture")
    col_props = bpy.data.collections.new("Props")
    col_glass = bpy.data.collections.new("Glass")
    for c in (col_arch, col_furn, col_props, col_glass):
        bpy.context.scene.collection.children.link(c)

    manifest = {
        "lightmapScale": LIGHTMAP_SCALE,
        "lightmaps": {},
        "meshAtlasMap": {},
    }

    cache = PolyHavenTemplateCache()
    print("[1/4] Building Grand Municipal Archive architecture & Poly Haven props...")
    arch_objs, furn_objs, prop_objs, lamp_bulbs = build_archive(layout, cache, col_arch, col_furn, col_props, col_glass, manifest)

    print("[2/4] Configuring moody moonlight + banker lamp Cycles lighting rig...")
    setup_night_lighting(layout, lamp_bulbs)

    if not args.skip_previews:
        print("[3/4] Rendering 2 Cycles beauty previews...")
        render_preview("archive_foyer_to_hall", (0.0, 1.72, 6.8), (0.0, 1.55, -2.5), fov=66)
        render_preview("archive_west_stacks", (-8.0, 1.65, 2.2), (-8.5, 1.45, -5.5), fov=66)

    print("[4/4] Baking 360 HDR probe, 3x 2048px Cycles HDR lightmaps & exporting archive.glb...")
    render_indoor_probe(PUBLIC / "hdr" / "env_archive.hdr")

    groups = {
        "arch": [o for o in arch_objs if not o.name.startswith("Prop_ExitSignGlow")],
        "furniture": furn_objs,
        "props": [o for o in prop_objs if not o.name.startswith("LampBulb_")],
    }
    for gname, objs in groups.items():
        if not objs:
            continue
        g_size = args.atlas_size
        print(f"  [Bake] Atlas '{gname}': {len(objs)} meshes @ {g_size}x{g_size}...")
        ensure_lightmap_uvs(objs, uv_name="UVMap_LM", margin=0.0025 if gname != "arch" else 0.0035)
        for o in objs:
            manifest["meshAtlasMap"][o.name] = gname
        baked = bake_atlas_combined(objs, f"LM_{gname}", g_size, samples=96 if gname != "props" else 72)
        out_p = PUBLIC / "textures" / f"lm_{gname}.webp"
        save_lightmap_webp(baked, out_p)
        manifest["lightmaps"][gname] = f"./textures/lm_{gname}.webp"

    export_archive_glb(PUBLIC / "models" / "archive.glb")
    manifest_p = PUBLIC / "archive_manifest.json"
    manifest_p.write_text(json.dumps(manifest, indent=2))
    print(f"[Manifest] Wrote {manifest_p}")


if __name__ == "__main__":
    main()
