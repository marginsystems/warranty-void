#!/usr/bin/env python3
"""
WARRANTY VOID — Sculpted Multi-Part Monster Builder (Blender 4.4).
Builds and exports two animated-ready GLB characters into public/models/:
  1. librarian.glb — The Librarian: gaunt robed archive phantom with open-tome head,
     glowing brass spectacles, scarlet ribbon tongue, glowing collar lantern ember,
     and elongated skeletal shushing arm.
  2. gary.glb — Gary "The Walker": 2.4m tall hollow rib-caged contractor horror with
     gaping teeth, pinhole glinting eyes, crooked hi-vis safety vest, lanyard, and
     red-bar "HELLO MY NAME IS" badge, articulated for hilarious frozen poses.

Convention: Built in Blender Z-up facing +Y (so on glTF Y-up export, character faces -Z?
Wait: Blender +Y -> glTF -Z; Blender -Y -> glTF +Z! Let's build facing -Y in Blender so
in Three.js Y-up, the character faces +Z cleanly (matching Three.js lookAt / rotation.y!).
"""
import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector, noise

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "models"


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, hex_rgb, roughness=0.65, metallic=0.0, emission_hex=None, emission_strength=0.0):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]

    def hex_to_lin(h):
        srgb = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
        return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]

    lin = hex_to_lin(hex_rgb)
    bsdf.inputs["Base Color"].default_value = (*lin, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission_hex and emission_strength > 0.0:
        elin = hex_to_lin(emission_hex)
        bsdf.inputs["Emission Color"].default_value = (*elin, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def bm_to_obj(bm, mat, name="part"):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def xform(loc, rot=None, scale=(1.0, 1.0, 1.0)):
    r = Euler(rot or (0.0, 0.0, 0.0), "XYZ").to_matrix().to_4x4()
    return Matrix.Translation(Vector(loc)) @ r @ Matrix.Diagonal((*scale, 1.0))


def aim_z(direction):
    d = Vector(direction)
    if d.length < 1e-6:
        return Matrix.Identity(4)
    return Vector((0.0, 0.0, 1.0)).rotation_difference(d.normalized()).to_matrix().to_4x4()


def ellipsoid(center, radii, mat, rot=None, seg=18, rings=12):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1.0)
    bm.transform(xform(center, rot, radii))
    return bm_to_obj(bm, mat)


def sphere(center, r, mat, seg=14, rings=10):
    return ellipsoid(center, (r, r, r), mat, None, seg, rings)


def box(center, size, mat, rot=None, bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
    bm.transform(xform(center, rot))
    return bm_to_obj(bm, mat)


def limb(start, end, r1, r2, mat, seg=12, round_ends=True):
    s = Vector(start)
    e = Vector(end)
    d = e - s
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r1, radius2=r2, depth=d.length)
    bm.transform(Matrix.Translation((s + e) * 0.5) @ aim_z(d))
    if round_ends:
        for pt, rad in ((s, r1), (e, r2)):
            cap = bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=6, radius=rad)
            bmesh.ops.transform(bm, matrix=Matrix.Translation(pt) @ aim_z(d), verts=cap["verts"])
    return bm_to_obj(bm, mat)


def spike(base, direction, r, length, mat):
    d = Vector(direction).normalized()
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=8, radius1=r, radius2=r * 0.12, depth=length)
    bm.transform(Matrix.Translation(Vector(base) + d * (length * 0.5)) @ aim_z(d))
    return bm_to_obj(bm, mat)


def ring(center, major, minor, mat, rot=None, scale=(1.0, 1.0, 1.0), major_seg=28, minor_seg=8):
    bm = bmesh.new()
    grid = []
    for i in range(major_seg):
        u = math.tau * i / major_seg
        loop = []
        for j in range(minor_seg):
            v = math.tau * j / minor_seg
            rr = major + minor * math.cos(v)
            loop.append(bm.verts.new((rr * math.cos(u), rr * math.sin(u), minor * math.sin(v))))
        grid.append(loop)
    for i in range(major_seg):
        a = grid[i]
        b = grid[(i + 1) % major_seg]
        for j in range(minor_seg):
            k = (j + 1) % minor_seg
            bm.faces.new((a[j], b[j], b[k], a[k]))
    bm.transform(xform(center, rot, scale))
    return bm_to_obj(bm, mat)


def disc(center, radius, thickness, mat, rot=None):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=22, radius1=radius, radius2=radius, depth=thickness)
    bm.transform(xform(center, rot))
    return bm_to_obj(bm, mat)


def pleated_skirt(r_bot, r_top, height, mat, pleats=18):
    bm = bmesh.new()
    count = pleats * 2
    rows = 8
    grid = []
    for row in range(rows + 1):
        t = row / rows
        ring_v = []
        for i in range(count):
            ang = math.tau * i / count
            fold = 1.0 - 0.12 * (1.0 - t) * (i % 2)
            # Subtle tattered irregularity at bottom hem
            tat = 0.03 * math.sin(ang * 5.0 + 0.7) * (1.0 - t)
            r = (r_top + (r_bot - r_top) * ((1.0 - t) ** 1.32)) * fold
            ring_v.append(bm.verts.new((r * math.cos(ang), r * math.sin(ang), max(0.0, height * t + tat))))
        grid.append(ring_v)
    for row in range(rows):
        for i in range(count):
            j = (i + 1) % count
            bm.faces.new((grid[row][i], grid[row][j], grid[row + 1][j], grid[row + 1][i]))
    bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.012)
    return bm_to_obj(bm, mat)


def voxel_fuse(parts, mat, voxel=0.022, lumps=0.004, decimate=0.45):
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    rem = obj.modifiers.new("Remesh", "REMESH")
    rem.mode = "VOXEL"
    rem.voxel_size = voxel
    bpy.ops.object.modifier_apply(modifier=rem.name)
    sm = obj.modifiers.new("Smooth", "SMOOTH")
    sm.factor = 0.65
    sm.iterations = 6
    bpy.ops.object.modifier_apply(modifier=sm.name)
    if lumps > 0:
        for v in obj.data.vertices:
            b = noise.noise(v.co * 10.0) + 0.4 * noise.noise(v.co * 24.0)
            v.co += v.normal * lumps * b
    if decimate < 0.99:
        dec = obj.modifiers.new("Dec", "DECIMATE")
        dec.ratio = decimate
        bpy.ops.object.modifier_apply(modifier=dec.name)
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    return obj


def join_part(name, parts, pivot, parent=None):
    """Join parts into one mesh whose object origin sits at `pivot` (local space relative to parent)."""
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    obj.data.name = name
    # Shift vertices so local origin is at pivot
    obj.data.transform(Matrix.Translation(-Vector(pivot)))
    for poly in obj.data.polygons:
        poly.use_smooth = True
    obj.location = Vector(pivot)
    if parent is not None:
        obj.parent = parent
        obj.location = Vector(pivot) - parent.location
    return obj


def export_glb(filepath: Path):
    filepath.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=str(filepath),
        export_format="GLB",
        use_selection=True,
        export_apply=False,  # preserve parent-child pivot hierarchy for Three.js procedural animation!
        export_texcoords=False,
        export_normals=True,
        export_materials="EXPORT",
        export_yup=True,
    )
    print(f"[Monsters] Exported {filepath.name} ({filepath.stat().st_size // 1024} KB)")


def build_librarian():
    """
    Built facing -Y in Blender so in Three.js Y-up it faces +Z cleanly!
    Left/Right: X < 0 is viewer-left (character's right), X > 0 is character's left.
    """
    clear_scene()
    dress = make_mat("Lib_Dress", "151A1D", roughness=0.88)
    cardigan = make_mat("Lib_Cardigan", "2E231C", roughness=0.82)
    belt = make_mat("Lib_Belt", "18120F", roughness=0.50)
    brass = make_mat("Lib_Brass", "C89C46", roughness=0.28, metallic=0.92)
    skin = make_mat("Lib_Skin", "C9C0AE", roughness=0.68)
    cover = make_mat("Lib_BookCover", "561518", roughness=0.62)
    paper = make_mat("Lib_Paper", "E2DAC2", roughness=0.86)
    ink = make_mat("Lib_Ink", "1E1915", roughness=0.90)
    ribbon = make_mat("Lib_Ribbon", "9E161E", roughness=0.55, emission_hex="660D12", emission_strength=0.4)
    lens = make_mat("Lib_SpectacleLens", "B8FFA2", roughness=0.12, emission_hex="9CFF7A", emission_strength=3.6)
    ember = make_mat("Lib_CollarEmber", "FF9A3C", roughness=0.2, emission_hex="FF8424", emission_strength=4.2)

    root = bpy.data.objects.new("LibrarianRoot", None)
    bpy.context.scene.collection.objects.link(root)

    # 1. Body (Pleated Victorian Skirt + Cardigan Torso + Victorian Collar + Glowing Collar Lantern Ember)
    torso_flesh = voxel_fuse([
        ellipsoid((0.0, 0.0, 1.66), (0.19, 0.13, 0.30), cardigan),
        ellipsoid((0.0, 0.03, 1.88), (0.26, 0.12, 0.11), cardigan),
        sphere((-0.25, 0.02, 1.90), 0.072, cardigan),
        sphere((0.25, 0.02, 1.90), 0.072, cardigan),
    ], cardigan, voxel=0.024, lumps=0.003, decimate=0.45)

    body_parts = [
        pleated_skirt(0.52, 0.13, 1.48, dress, pleats=18),
        torso_flesh,
        ring((0.0, 0.0, 1.46), 0.135, 0.024, belt),
        box((0.0, -0.145, 1.46), (0.065, 0.022, 0.052), brass, bevel=0.004),  # brass waist buckle
        # High ruffled lace collar surrounding neck + subtle warm amber ember glow inside collar
        ring((0.0, 0.0, 1.98), 0.105, 0.028, dress),
        sphere((0.0, -0.055, 1.96), 0.045, ember, seg=12, rings=8),
        limb((0.0, 0.0, 1.94), (0.0, 0.0, 2.20), 0.034, 0.029, skin),
    ]
    body_obj = join_part("Body", body_parts, (0.0, 0.0, 0.0), parent=root)

    # 2. Head: Open Folio Leather Book facing -Y with splayed parchment pages, ink lines, brass spectacles, bookmark tongue
    head_pivot = (0.0, 0.0, 2.18)
    hinge = Vector((0.0, 0.065, 2.46))
    lean = math.radians(22.0)
    head_parts = [
        box((0.0, 0.082, 2.46), (0.075, 0.034, 0.54), cover, bevel=0.005),  # spine at +Y (back)
        # Gold spine ridges
        box((0.0, 0.098, 2.62), (0.078, 0.008, 0.016), brass),
        box((0.0, 0.098, 2.46), (0.078, 0.008, 0.016), brass),
        box((0.0, 0.098, 2.30), (0.078, 0.008, 0.016), brass),
    ]
    for side in (-1.0, 1.0):
        # along goes sideways (±X) and slightly forward (-Y)
        along = Vector((side * math.cos(lean), -math.sin(lean), 0.0))
        # facing points forward (-Y) and slightly inward
        facing = Vector((-side * math.sin(lean), -math.cos(lean), 0.0))
        turn = (0.0, 0.0, -side * lean)
        head_parts.append(box(hinge + along * 0.17, (0.34, 0.022, 0.52), cover, turn, bevel=0.004))
        head_parts.append(box(hinge + along * 0.16 + facing * 0.032, (0.31, 0.044, 0.47), paper, turn, bevel=0.003))
        for ln in range(8):
            w = 0.22 if ln % 4 != 3 else 0.13
            head_parts.append(box(
                hinge + along * (0.05 + w * 0.5) + facing * 0.056 + Vector((0.0, 0.0, 0.185 - 0.05 * ln)),
                (w, 0.005, 0.012), ink, turn
            ))
        # Glowing brass round spectacles resting across the open book!
        head_parts.append(ring((side * 0.082, -0.095, 2.57), 0.062, 0.008, brass, rot=(math.radians(90.0), 0.0, 0.0), major_seg=24))
        head_parts.append(disc((side * 0.082, -0.092, 2.57), 0.057, 0.007, lens, rot=(math.radians(90.0), 0.0, 0.0)))
        head_parts.append(limb((side * 0.144, -0.095, 2.57), (side * 0.195, 0.01, 2.57), 0.005, 0.005, brass, seg=6))
    # Bridge of spectacles
    head_parts.append(limb((-0.02, -0.095, 2.575), (0.02, -0.095, 2.575), 0.006, 0.006, brass, seg=6))
    # Scarlet satin bookmark hanging down like a creepy tongue
    head_parts.append(box((0.0, -0.035, 2.18), (0.038, 0.007, 0.22), ribbon, rot=(math.radians(14.0), 0.0, 0.0)))
    join_part("Head", head_parts, head_pivot, parent=body_obj)

    # 3. Hanging Left Arm (X = +0.25) — hangs down past knees with spidery elongated fingers
    arm_l_pivot = (0.25, 0.0, 1.90)
    ax, ay, az = arm_l_pivot
    arm_l = [
        limb((ax, ay, az - 0.02), (ax + 0.02, ay - 0.01, az - 0.50), 0.036, 0.026, cardigan),
        limb((ax + 0.02, ay - 0.01, az - 0.50), (ax + 0.01, ay - 0.06, az - 1.02), 0.025, 0.018, skin),
        ellipsoid((ax + 0.01, ay - 0.065, az - 1.09), (0.034, 0.019, 0.068), skin),
    ]
    for fx in (-0.026, -0.009, 0.009, 0.026):
        arm_l.append(limb((ax + 0.01 + fx, ay - 0.065, az - 1.14), (ax + 0.01 + fx * 1.65, ay - 0.095, az - 1.46 + abs(fx) * 1.4), 0.008, 0.003, skin, seg=8))
    join_part("ArmL", arm_l, arm_l_pivot, parent=body_obj)

    # 4. Shushing Right Arm (X = -0.25) — bent upward with giant bony shushing finger right in front of the book!
    shush_pivot = (-0.25, 0.0, 1.90)
    sx, sy, sz = shush_pivot
    shush_parts = [
        limb((sx, sy, sz - 0.02), (sx - 0.02, sy - 0.25, sz - 0.24), 0.036, 0.026, cardigan),
        limb((sx - 0.02, sy - 0.25, sz - 0.24), (sx + 0.21, sy - 0.19, sz + 0.24), 0.025, 0.018, skin),
        ellipsoid((sx + 0.22, sy - 0.185, sz + 0.29), (0.032, 0.030, 0.044), skin),
        # Elongated index finger shushing straight upward!
        limb((sx + 0.23, sy - 0.18, sz + 0.32), (sx + 0.245, sy - 0.155, sz + 0.62), 0.010, 0.0035, skin, seg=8),
        # Curled remaining fingers
        ellipsoid((sx + 0.20, sy - 0.17, sz + 0.28), (0.025, 0.024, 0.032), skin),
    ]
    join_part("ShushArm", shush_parts, shush_pivot, parent=body_obj)

    # 5. Orbiting Floating Pages Ring around her hem
    pages_parts = []
    for pi in range(6):
        ang = math.tau * pi / 6.0
        r = 0.62 + (pi % 2) * 0.12
        pz = 0.42 + (pi % 3) * 0.32
        pages_parts.append(box(
            (math.cos(ang) * r, math.sin(ang) * r, pz),
            (0.16, 0.005, 0.22),
            paper,
            rot=(0.25 * math.sin(ang), 0.35 * math.cos(ang), ang + 0.4),
        ))
    join_part("FloatingPages", pages_parts, (0.0, 0.0, 0.0), parent=root)

    export_glb(OUT_DIR / "librarian.glb")


def build_gary():
    """
    Gary "The Walker" — 2.40m pale hollow gaunt contractor mannequin horror,
    facing -Y in Blender (faces +Z in Three.js), with crooked hi-vis yellow safety vest,
    contractor badge ("HELLO MY NAME IS"), ribcage, gaping toothy mouth, and articulated limbs!
    """
    clear_scene()
    skin = make_mat("Gary_Skin", "C2BAAA", roughness=0.62)
    dark = make_mat("Gary_Dark", "060405", roughness=0.90)
    glint = make_mat("Gary_Glint", "FFF6DE", roughness=0.10, emission_hex="FFF0C8", emission_strength=5.5)
    tooth = make_mat("Gary_Tooth", "D4CAA8", roughness=0.45)
    hivis = make_mat("Gary_HiVis", "D6E620", roughness=0.72, emission_hex="98A812", emission_strength=0.25)
    stripe = make_mat("Gary_Reflect", "E8EEF5", roughness=0.22, metallic=0.65, emission_hex="C4D6E8", emission_strength=0.45)
    tag_w = make_mat("Gary_TagWhite", "F0ECE0", roughness=0.55, emission_hex="E8E2D0", emission_strength=0.35)
    tag_r = make_mat("Gary_TagRed", "A81A1A", roughness=0.50, emission_hex="881414", emission_strength=0.30)
    lanyard = make_mat("Gary_Lanyard", "203A6B", roughness=0.75)

    root = bpy.data.objects.new("GaryRoot", None)
    bpy.context.scene.collection.objects.link(root)

    # 1. Torso & Pelvis (voxel-fused skeletal ribcage + hunched spine + crooked hi-vis vest + lanyard + badge)
    torso_flesh = [
        ellipsoid((0.0, 0.02, 1.26), (0.15, 0.09, 0.09), skin),  # pelvis
        ellipsoid((0.0, 0.04, 1.50), (0.095, 0.072, 0.18), skin),  # hollow waist
        ellipsoid((0.0, 0.02, 1.84), (0.195, 0.12, 0.22), skin),  # ribcage mass
        limb((0.0, 0.04, 2.04), (0.0, 0.0, 2.24), 0.036, 0.032, skin),  # neck
    ]
    # Spine bumps & ribs
    for y_off, z_off in ((0.08, 1.32), (0.11, 1.46), (0.125, 1.60), (0.125, 1.74), (0.11, 1.88), (0.08, 2.00)):
        torso_flesh.append(sphere((0.0, y_off, z_off), 0.048, skin))
    for k in range(5):
        w = 0.20 * (0.82 + 0.18 * math.sin(math.pi * (k + 0.5) / 5.0))
        torso_flesh.append(ring((0.0, 0.02, 1.70 + 0.06 * k), w, 0.017, skin, rot=(math.radians(-10.0), 0.0, 0.0), scale=(1.0, 0.65, 1.0)))
    for side in (-1.0, 1.0):
        torso_flesh.append(sphere((side * 0.25, 0.02, 2.00), 0.058, skin))
        torso_flesh.append(limb((side * 0.05, 0.01, 2.04), (side * 0.25, 0.02, 2.01), 0.028, 0.028, skin))

    fused_torso = voxel_fuse(torso_flesh, skin, voxel=0.022, lumps=0.004, decimate=0.45)

    # Crooked Hi-Vis Safety Vest flaps + reflective strips + Lanyard + "HELLO MY NAME IS" Badge
    vest_tilt = (0.0, math.radians(7.0), 0.0)
    torso_parts = [
        fused_torso,
        # Vest side panels (slightly crooked!)
        box((-0.115, -0.095, 1.80), (0.14, 0.035, 0.42), hivis, rot=(0.0, math.radians(6.0), math.radians(-10.0)), bevel=0.008),
        box((0.115, -0.092, 1.78), (0.14, 0.035, 0.42), hivis, rot=(0.0, math.radians(6.0), math.radians(10.0)), bevel=0.008),
        box((0.0, 0.135, 1.80), (0.34, 0.035, 0.42), hivis, rot=vest_tilt, bevel=0.008),
        # Reflective silver safety stripes on vest
        box((-0.115, -0.114, 1.74), (0.135, 0.008, 0.042), stripe, rot=(0.0, math.radians(6.0), math.radians(-10.0))),
        box((0.115, -0.111, 1.72), (0.135, 0.008, 0.042), stripe, rot=(0.0, math.radians(6.0), math.radians(10.0))),
        box((0.0, 0.154, 1.74), (0.33, 0.008, 0.042), stripe, rot=vest_tilt),
        # Contractor Lanyard & Name Tag ("HELLO MY NAME IS")
        limb((-0.055, -0.03, 2.05), (0.01, -0.135, 1.66), 0.008, 0.008, lanyard, seg=6),
        limb((0.055, -0.03, 2.05), (0.01, -0.135, 1.66), 0.008, 0.008, lanyard, seg=6),
        box((0.01, -0.142, 1.60), (0.10, 0.014, 0.072), tag_w, rot=(0.0, math.radians(-8.0), 0.0)),
        box((0.01, -0.145, 1.624), (0.10, 0.014, 0.024), tag_r, rot=(0.0, math.radians(-8.0), 0.0)),
        # Chest sticker badge too
        box((-0.09, -0.122, 1.91), (0.09, 0.010, 0.048), tag_w, rot=(0.0, math.radians(5.0), 0.0)),
        box((-0.09, -0.124, 1.926), (0.09, 0.010, 0.018), tag_r, rot=(0.0, math.radians(5.0), 0.0)),
    ]
    torso_obj = join_part("Torso", torso_parts, (0.0, 0.0, 1.26), parent=root)

    # 2. Head (Skull + hollow sockets + white glinting pinpoints + gaping jaw with teeth)
    head_pivot = (0.0, 0.0, 2.22)
    skull_parts = [
        ellipsoid((0.0, -0.01, 2.43), (0.105, 0.125, 0.155), skin),
        ellipsoid((0.0, -0.042, 2.36), (0.082, 0.085, 0.09), skin),
        ellipsoid((0.0, -0.055, 2.24), (0.064, 0.062, 0.052), skin),
    ]
    for side in (-1.0, 1.0):
        skull_parts.append(limb((side * 0.07, 0.0, 2.35), (side * 0.052, -0.045, 2.25), 0.024, 0.020, skin))
    fused_skull = voxel_fuse(skull_parts, skin, voxel=0.016, lumps=0.0025, decimate=0.5)
    head_parts = [
        fused_skull,
        ellipsoid((0.0, -0.082, 2.30), (0.046, 0.042, 0.065), dark),  # gaping mouth cavity
    ]
    for side in (-1.0, 1.0):
        head_parts.append(sphere((side * 0.048, -0.105, 2.45), 0.034, dark, seg=14, rings=10))
        head_parts.append(sphere((side * 0.048, -0.136, 2.448), 0.0085, glint, seg=8, rings=6))
    for tx in (-0.036, -0.018, 0.0, 0.018, 0.036):
        head_parts.append(spike((tx, -0.108 + abs(tx) * 0.45, 2.33), (0.0, 0.0, -1.0), 0.008, 0.034, tooth))
    join_part("Head", head_parts, head_pivot, parent=torso_obj)

    # 3. Articulated Left & Right Arms (extra-long fingers!)
    for side, name in ((-1.0, "ArmR"), (1.0, "ArmL")):
        piv = (side * 0.25, 0.02, 2.00)
        px, py, pz = piv
        arm_flesh = voxel_fuse([
            limb((px, py, pz - 0.02), (px, py, pz - 0.50), 0.035, 0.028, skin),
            sphere((px, py, pz - 0.53), 0.042, skin),
            limb((px, py, pz - 0.55), (px, py - 0.03, pz - 1.08), 0.030, 0.022, skin),
            sphere((px, py - 0.035, pz - 1.11), 0.030, skin),
            ellipsoid((px, py - 0.04, pz - 1.18), (0.044, 0.022, 0.072), skin),
        ], skin, voxel=0.015, lumps=0.002, decimate=0.5)
        arm_parts = [arm_flesh]
        # Thumb + 4 absurdly long splayed fingers
        arm_parts.append(limb((px - side * 0.04, py - 0.045, pz - 1.15), (px - side * 0.11, py - 0.09, pz - 1.33), 0.011, 0.004, skin, seg=8))
        for i, fx in enumerate((-0.033, -0.011, 0.011, 0.033)):
            arm_parts.append(limb((px + fx, py - 0.04, pz - 1.23), (px + fx * 1.95, py - 0.08 - 0.01 * i, pz - 1.54 + abs(fx) * 1.3), 0.011, 0.004, skin, seg=8))
        join_part(name, arm_parts, piv, parent=torso_obj)

    # 4. Articulated Left & Right Legs (pivoted at hips for mid-stride / tiptoe frozen poses!)
    for side, name in ((-1.0, "LegR"), (1.0, "LegL")):
        piv = (side * 0.12, 0.01, 1.24)
        px, py, pz = piv
        leg_flesh = voxel_fuse([
            sphere((px, py, pz), 0.068, skin),
            limb((px, py, pz - 0.04), (px, py - 0.03, 0.64), 0.056, 0.040, skin),
            sphere((px, py - 0.035, 0.62), 0.052, skin),
            limb((px, py - 0.03, 0.60), (px, py, 0.06), 0.038, 0.028, skin),
            ellipsoid((px, py - 0.085, 0.035), (0.052, 0.155, 0.036), skin),
        ], skin, voxel=0.018, lumps=0.002, decimate=0.5)
        join_part(name, [leg_flesh], piv, parent=root)

    export_glb(OUT_DIR / "gary.glb")


if __name__ == "__main__":
    build_librarian()
    build_gary()
    print("[Monsters] Both custom sculpted GLBs built successfully!")
