#!/usr/bin/env python3
"""
WARRANTY VOID — Nightmare Horror Monster Rig Builder (Blender 4.4).
Sculpts and exports two genuinely terrifying, hierarchically articulated horror GLBs into public/models/:

  1. librarian.glb — THE LIBRARIAN (2.52m gaunt Victorian nightmare archivist):
     - Multi-joint hierarchy: Body -> Neck -> Head -> Jaw (unhinges wide on SHUSH/JUMPSCARE!),
       ArmL_Upper -> ArmL_Fore (spidery multi-joint claws),
       ShushArm_Upper -> ShushArm_Fore (elongated gnarled shushing finger), FloatingPages.
     - Emaciated pale necrotic skull bound across the eyes with a grimy tattered linen blindfold,
       crowned behind by a massive split rotting black-leather grimoire with jagged parchment wings,
       hinged toothy jaw, ragged asymmetrical Victorian funeral shroud & hunched skeletal spine.

  2. gary.glb — GARY "THE WALKER" (2.56m uncanny-valley emaciated horror):
     - Multi-joint hierarchy: Torso -> Head -> Jaw, ArmL_Upper -> ArmL_Fore,
       ArmR_Upper -> ArmR_Fore, LegL_Upper -> LegL_Lower, LegR_Upper -> LegR_Lower.
     - High-res voxel-sculpted gaunt anatomical ribcage, sunken belly, hunched spine, elongated
       hollow-eyed skull with deep sunken pitch-black sockets & gaping jagged jaw, crooked grimy
       stained reflective vest & lanyard.

Convention: Built in Blender Z-up facing -Y so glTF Y-up export faces +Z cleanly in Three.js!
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


def make_mat(name, hex_rgb, roughness=0.75, metallic=0.0, emission_hex=None, emission_strength=0.0):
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
    if d.length < 1e-5:
        return sphere(start, r1, mat, seg=seg)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r1, radius2=r2, depth=d.length)
    bm.transform(Matrix.Translation((s + e) * 0.5) @ aim_z(d))
    if round_ends:
        for pt, rad in ((s, r1), (e, r2)):
            cap = bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=6, radius=rad)
            bmesh.ops.transform(bm, matrix=Matrix.Translation(pt) @ aim_z(d), verts=cap["verts"])
    return bm_to_obj(bm, mat)


def tooth(base, direction, r, length, mat):
    d = Vector(direction).normalized()
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=7, radius1=r, radius2=r * 0.14, depth=length)
    bm.transform(Matrix.Translation(Vector(base) + d * (length * 0.5)) @ aim_z(d))
    return bm_to_obj(bm, mat)


def ring(center, major, minor, mat, rot=None, scale=(1.0, 1.0, 1.0), major_seg=24, minor_seg=8):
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


def tattered_shroud(r_bot, r_top, height, mat, folds=22):
    """Ragged, deeply creased asymmetrical Victorian mourning shroud with torn jagged bottom tatters."""
    bm = bmesh.new()
    count = folds * 2
    rows = 14
    grid = []
    for row in range(rows + 1):
        t = row / rows
        ring_v = []
        for i in range(count):
            ang = math.tau * i / count
            # Irregular organic drapery folds + jagged hanging tatters near bottom
            deep_fold = 1.0 - 0.16 * (1.0 - t) * (0.5 + 0.5 * math.sin(ang * folds + math.sin(ang * 3.0)))
            sway_x = 0.03 * math.sin(t * 4.0) * (1.0 - t)
            sway_y = 0.05 * (1.0 - t)  # trails slightly backward (+Y)
            tatter_cut = (0.14 * abs(math.sin(ang * 7.0 + 0.4)) + 0.06 * math.sin(ang * 13.0)) * ((1.0 - t) ** 2.2)
            r = (r_top + (r_bot - r_top) * ((1.0 - t) ** 1.28)) * deep_fold
            z = max(0.01, height * t + tatter_cut)
            ring_v.append(bm.verts.new((r * math.cos(ang) + sway_x, r * math.sin(ang) + sway_y, z)))
        grid.append(ring_v)
    for row in range(rows):
        for i in range(count):
            j = (i + 1) % count
            bm.faces.new((grid[row][i], grid[row][j], grid[row + 1][j], grid[row + 1][i]))
    bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.014)
    return bm_to_obj(bm, mat)


def voxel_fuse(parts, mat, voxel=0.016, lumps=0.004, decimate=0.42, smooth_iters=5):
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
    sm.factor = 0.6
    sm.iterations = smooth_iters
    bpy.ops.object.modifier_apply(modifier=sm.name)
    if lumps > 0:
        for v in obj.data.vertices:
            b = noise.noise(v.co * 13.0) + 0.45 * noise.noise(v.co * 29.0)
            v.co += v.normal * lumps * b
    if decimate < 0.99:
        dec = obj.modifiers.new("Dec", "DECIMATE")
        dec.ratio = decimate
        bpy.ops.object.modifier_apply(modifier=dec.name)
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    return obj


def join_part(name, parts, pivot, parent=None, parent_world_pivot=(0.0, 0.0, 0.0)):
    """Join parts into one mesh whose object origin sits at `pivot` (world space).
    Sets local location = pivot - parent_world_pivot for exact hierarchical rigging!"""
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    obj.data.name = name
    obj.data.transform(Matrix.Translation(-Vector(pivot)))
    for poly in obj.data.polygons:
        poly.use_smooth = True
    if parent is not None:
        obj.parent = parent
        obj.location = Vector(pivot) - Vector(parent_world_pivot)
    else:
        obj.location = Vector(pivot)
    return obj


def build_clawed_hand(wrist_pt, dir_vec, side_sign, mat_skin, mat_nail, long_index=False):
    """Builds a gnarled skeletal hand with 5 crooked multi-jointed needle-clawed fingers."""
    w = Vector(wrist_pt)
    d = Vector(dir_vec).normalized()
    # Orthonormal basis around finger direction
    ref = Vector((0.0, 0.0, 1.0)) if abs(d.z) < 0.85 else Vector((1.0, 0.0, 0.0))
    side = d.cross(ref).normalized() * side_sign
    palm_norm = side.cross(d).normalized()

    parts = [
        ellipsoid(w + d * 0.055, (0.036, 0.022, 0.058), mat_skin),
    ]
    # 5 gnarled crooked fingers curving inward like talons!
    for idx, (s_off, base_len, curl) in enumerate([
        (-0.034, 0.11, 0.42),  # thumb
        (-0.022, 0.28 if long_index else 0.19, 0.08 if long_index else 0.34),  # index
        (-0.005, 0.21, 0.42),  # middle
        (0.012, 0.19, 0.46),   # ring
        (0.028, 0.15, 0.52),   # pinky
    ]):
        knuckle = w + d * (0.04 if idx == 0 else 0.095) + side * s_off
        mid_dir = (d + side * (s_off * 2.2) + palm_norm * (curl * 0.25)).normalized()
        mid = knuckle + mid_dir * (base_len * 0.56)
        tip_dir = (d + palm_norm * curl + side * (s_off * 0.8)).normalized()
        tip = mid + tip_dir * (base_len * 0.48)
        parts.append(limb(knuckle, mid, 0.0085, 0.0065, mat_skin, seg=7))
        parts.append(limb(mid, tip, 0.0062, 0.0032, mat_skin, seg=7))
        parts.append(tooth(tip, tip_dir, 0.0032, 0.032, mat_nail))
    return parts


def export_glb(filepath: Path):
    filepath.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=str(filepath),
        export_format="GLB",
        use_selection=True,
        export_apply=False,
        export_texcoords=False,
        export_normals=True,
        export_materials="EXPORT",
        export_yup=True,
    )
    print(f"[Monsters] Exported {filepath.name} ({filepath.stat().st_size // 1024} KB)")


def build_librarian():
    """
    THE LIBRARIAN — 2.52m gaunt Victorian nightmare phantom.
    Faces -Y in Blender (+Z in Three.js).
    """
    clear_scene()
    shroud = make_mat("Lib_Dress", "0D0E11", roughness=0.95)
    cardigan = make_mat("Lib_Cardigan", "1A1412", roughness=0.92)
    belt = make_mat("Lib_Belt", "14100D", roughness=0.62)
    iron = make_mat("Lib_Brass", "4A3B28", roughness=0.48, metallic=0.88)
    skin = make_mat("Lib_Skin", "9D9584", roughness=0.82)
    nail = make_mat("Lib_Nail", "1F1815", roughness=0.38)
    blindfold = make_mat("Lib_Blindfold", "8F836E", roughness=0.94)
    blood = make_mat("Lib_Ribbon", "3D090B", roughness=0.45)
    cover = make_mat("Lib_BookCover", "260B0C", roughness=0.76)
    paper = make_mat("Lib_Paper", "9E9276", roughness=0.92)
    dark_void = make_mat("Lib_DarkVoid", "040304", roughness=0.98)
    teeth = make_mat("Lib_Teeth", "8C826B", roughness=0.42)
    # Faint dead wet pinpoint eye glint under blindfold edge (NOT neon headlights!)
    eye_glint = make_mat("Lib_EyeGlint", "D8D6C5", roughness=0.05, emission_hex="9AA68C", emission_strength=0.9)

    root = bpy.data.objects.new("LibrarianRoot", None)
    bpy.context.scene.collection.objects.link(root)

    # 1. BODY: Ragged Victorian mourning shroud + hunched emaciated skeletal spine & collarbones
    torso_parts = [
        ellipsoid((0.0, 0.02, 1.66), (0.16, 0.11, 0.28), cardigan),
        ellipsoid((0.0, 0.08, 1.92), (0.24, 0.12, 0.11), cardigan, rot=(math.radians(18), 0, 0)),  # hunched upper back
        sphere((-0.26, 0.02, 1.94), 0.068, cardigan),
        sphere((0.26, 0.02, 1.94), 0.068, cardigan),
        # Exposed bony sternum & sharp protruding clavicles
        limb((-0.22, -0.04, 1.96), (0.0, -0.09, 1.93), 0.015, 0.018, skin, seg=8),
        limb((0.22, -0.04, 1.96), (0.0, -0.09, 1.93), 0.015, 0.018, skin, seg=8),
        # Crooked spinal vertebrae lumps along back
        *[sphere((0.0, 0.13 + i * 0.008, 1.56 + i * 0.075), 0.024, cardigan, seg=8, rings=6) for i in range(6)],
    ]
    torso_sculpt = voxel_fuse(torso_parts, cardigan, voxel=0.018, lumps=0.005, decimate=0.45)

    # Torn Victorian shawl hanging jaggedly over shoulders
    shawl = tattered_shroud(0.46, 0.16, 0.56, shroud, folds=14)
    shawl.location = Vector((0.0, 0.02, 1.46))

    body_parts = [
        tattered_shroud(0.56, 0.125, 1.50, shroud, folds=22),
        shawl,
        torso_sculpt,
        ring((0.0, 0.01, 1.46), 0.135, 0.022, belt),
        box((0.0, -0.135, 1.46), (0.07, 0.02, 0.06), iron, bevel=0.004),
        # Rusty iron chain & dangling archive key ring at her left hip
        ring((0.15, -0.06, 1.38), 0.045, 0.006, iron, rot=(0.3, 1.2, 0.0)),
        limb((0.16, -0.06, 1.36), (0.18, -0.05, 1.18), 0.006, 0.004, iron, seg=6),
        # Long gaunt tendon-lined neck jutting slightly forward (-Y)
        limb((0.0, 0.04, 1.95), (0.0, -0.04, 2.22), 0.040, 0.030, skin, seg=12),
        limb((-0.026, 0.02, 1.96), (-0.016, -0.05, 2.20), 0.011, 0.009, skin, seg=8),
        limb((0.026, 0.02, 1.96), (0.016, -0.05, 2.20), 0.011, 0.009, skin, seg=8),
    ]
    body_pivot = (0.0, 0.0, 0.0)
    body_obj = join_part("Body", body_parts, body_pivot, parent=root, parent_world_pivot=(0, 0, 0))

    # 2. HEAD: Gaunt necrotic blindfolded cranium + cracked-open rotting grimoire halo behind her skull!
    head_pivot = (0.0, -0.04, 2.22)
    skull_raw = [
        ellipsoid((0.0, -0.04, 2.40), (0.105, 0.132, 0.155), skin, seg=20, rings=14),  # cranium
        ellipsoid((-0.072, -0.125, 2.34), (0.036, 0.032, 0.038), skin),  # gaunt left cheekbone
        ellipsoid((0.072, -0.125, 2.34), (0.036, 0.032, 0.038), skin),   # gaunt right cheekbone
        ellipsoid((0.0, -0.142, 2.39), (0.088, 0.028, 0.024), skin),     # brow ridge
        ellipsoid((0.0, -0.145, 2.29), (0.068, 0.042, 0.042), skin),     # upper maxilla
    ]
    skull = voxel_fuse(skull_raw, skin, voxel=0.012, lumps=0.0035, decimate=0.48)

    head_parts = [
        skull,
        # Pitch-black deep mouth interior behind upper teeth (visible when Jaw unhinges!)
        ellipsoid((0.0, -0.125, 2.26), (0.054, 0.052, 0.058), dark_void),
        # Deep hollow nostrils
        sphere((-0.014, -0.172, 2.34), 0.010, dark_void, seg=8, rings=6),
        sphere((0.014, -0.172, 2.34), 0.010, dark_void, seg=8, rings=6),
        # Grimy tattered blindfold wrapped tightly over her sunken eyes + rust wire pin
        ellipsoid((0.0, -0.055, 2.39), (0.116, 0.136, 0.048), blindfold, rot=(0.06, 0.04, -0.05)),
        # Dark dried blood seepage stains over blindfold eye sockets
        ellipsoid((-0.042, -0.178, 2.385), (0.028, 0.014, 0.024), blood),
        ellipsoid((0.042, -0.178, 2.392), (0.028, 0.014, 0.022), blood),
        # Tiny uncanny wet pinpoint eye glints peeking just beneath the frayed blindfold edge
        sphere((-0.038, -0.184, 2.372), 0.0065, eye_glint, seg=8, rings=6),
        sphere((0.038, -0.184, 2.376), 0.0065, eye_glint, seg=8, rings=6),
        # Hanging ragged blindfold tail fluttering down back of neck
        box((0.04, 0.10, 2.26), (0.065, 0.012, 0.28), blindfold, rot=(0.22, 0.0, 0.14)),
        box((-0.03, 0.11, 2.22), (0.055, 0.012, 0.34), blindfold, rot=(0.30, 0.0, -0.18)),
    ]

    # Upper row of jagged thin discolored teeth!
    for i in range(9):
        ang = -0.68 + i * (1.36 / 8.0)
        tx = math.sin(ang) * 0.058
        ty = -0.125 - math.cos(ang) * 0.056
        t_len = 0.026 + (i % 3) * 0.006
        head_parts.append(tooth((tx, ty, 2.268), (0.0, -0.12, -1.0), 0.0055, t_len, teeth))

    # Cracked-open ancient rotting black-leather grimoire crowning behind her skull like dark jagged wings!
    hinge = Vector((0.0, 0.075, 2.48))
    lean = math.radians(34.0)
    head_parts.append(box((0.0, 0.095, 2.48), (0.075, 0.038, 0.56), cover, bevel=0.004))
    for rz in (2.66, 2.48, 2.30):
        head_parts.append(box((0.0, 0.115, rz), (0.082, 0.010, 0.018), iron))
    for side in (-1.0, 1.0):
        along = Vector((side * math.cos(lean), -math.sin(lean), 0.0))
        facing = Vector((-side * math.sin(lean), -math.cos(lean), 0.0))
        turn = (0.08, 0.0, -side * lean)
        head_parts.append(box(hinge + along * 0.21, (0.38, 0.022, 0.54), cover, turn, bevel=0.004))
        # Splayed jagged yellowed parchment page sheets fanning out
        for p_idx in range(3):
            p_turn = (0.08, 0.0, -side * (lean + p_idx * 0.10))
            head_parts.append(box(
                hinge + along * (0.19 - p_idx * 0.01) + facing * (0.028 + p_idx * 0.018),
                (0.34, 0.008, 0.49 - p_idx * 0.02),
                paper,
                p_turn,
            ))
        # Tarnished rusted corner clasps & iron wire stitching the tome to her skull
        head_parts.append(limb((side * 0.09, -0.02, 2.44), hinge + along * 0.14 + Vector((0, 0, 0.02)), 0.004, 0.004, iron, seg=6))

    head_obj = join_part("Head", head_parts, head_pivot, parent=body_obj, parent_world_pivot=body_pivot)

    # 2B. ARTICULATED HINGED LOWER JAW (Unlocks terrifying unhinging scream / shush animation!)
    jaw_pivot = (0.0, -0.085, 2.265)
    jaw_raw = [
        ellipsoid((0.0, -0.142, 2.215), (0.056, 0.058, 0.044), skin),
        limb((-0.055, -0.095, 2.265), (-0.045, -0.145, 2.215), 0.016, 0.014, skin, seg=8),
        limb((0.055, -0.095, 2.265), (0.045, -0.145, 2.215), 0.016, 0.014, skin, seg=8),
    ]
    jaw_sculpt = voxel_fuse(jaw_raw, skin, voxel=0.011, lumps=0.002, decimate=0.5)
    jaw_parts = [jaw_sculpt]
    for i in range(8):
        ang = -0.62 + i * (1.24 / 7.0)
        tx = math.sin(ang) * 0.052
        ty = -0.128 - math.cos(ang) * 0.050
        t_len = 0.024 + ((i + 1) % 3) * 0.005
        jaw_parts.append(tooth((tx, ty, 2.238), (0.0, -0.10, 1.0), 0.005, t_len, teeth))
    join_part("Jaw", jaw_parts, jaw_pivot, parent=head_obj, parent_world_pivot=head_pivot)

    # 3. ARTICULATED LEFT ARM (ArmL_Upper -> ArmL_Fore with spidery claws!)
    armL_shoulder = (0.26, 0.02, 1.94)
    armL_elbow = (0.31, 0.04, 1.44)
    armL_wrist = (0.28, -0.10, 0.92)
    armL_upper_parts = [
        limb(armL_shoulder, armL_elbow, 0.040, 0.024, cardigan, seg=10),
        sphere(armL_elbow, 0.028, skin, seg=10, rings=8),
    ]
    armL_upper = join_part("ArmL", armL_upper_parts, armL_shoulder, parent=body_obj, parent_world_pivot=body_pivot)

    armL_fore_parts = [
        limb(armL_elbow, armL_wrist, 0.022, 0.014, skin, seg=10),
        *build_clawed_hand(armL_wrist, (Vector(armL_wrist) - Vector(armL_elbow)).normalized(), 1.0, skin, nail, long_index=False),
    ]
    join_part("ArmL_Fore", armL_fore_parts, armL_elbow, parent=armL_upper, parent_world_pivot=armL_shoulder)

    # 4. ARTICULATED RIGHT SHUSHING ARM (ShushArm -> ShushArm_Fore with elongated bone shush finger!)
    armR_shoulder = (-0.26, 0.02, 1.94)
    armR_elbow = (-0.31, -0.16, 1.54)
    armR_wrist = (-0.12, -0.26, 1.96)
    shush_upper_parts = [
        limb(armR_shoulder, armR_elbow, 0.040, 0.024, cardigan, seg=10),
        sphere(armR_elbow, 0.028, skin, seg=10, rings=8),
    ]
    shush_upper = join_part("ShushArm", shush_upper_parts, armR_shoulder, parent=body_obj, parent_world_pivot=body_pivot)

    shush_fore_parts = [
        limb(armR_elbow, armR_wrist, 0.022, 0.015, skin, seg=10),
        *build_clawed_hand(armR_wrist, (0.25, -0.15, 0.95), -1.0, skin, nail, long_index=True),
    ]
    join_part("ShushArm_Fore", shush_fore_parts, armR_elbow, parent=shush_upper, parent_world_pivot=armR_shoulder)

    # 5. Subtle slow-orbiting tattered yellowed manuscript sheets
    pages_parts = []
    for pi in range(5):
        ang = math.tau * pi / 5.0
        r = 0.64 + (pi % 2) * 0.14
        pz = 0.45 + (pi % 3) * 0.34
        pages_parts.append(box(
            (math.cos(ang) * r, math.sin(ang) * r, pz),
            (0.15, 0.004, 0.21),
            paper,
            rot=(0.35 * math.sin(ang), 0.45 * math.cos(ang), ang + 0.5),
        ))
    join_part("FloatingPages", pages_parts, (0.0, 0.0, 0.0), parent=root, parent_world_pivot=(0, 0, 0))

    export_glb(OUT_DIR / "librarian.glb")


def build_gary():
    """
    GARY "THE WALKER" — 2.56m uncanny-valley emaciated horror with anatomical ribcage,
    deep pitch-black hollow eyes, gaping unhinging jaw, 2-segment crooked limbs, and grimy stained vest.
    """
    clear_scene()
    skin = make_mat("Gary_Skin", "9A9180", roughness=0.88)
    dark = make_mat("Gary_Dark", "030203", roughness=0.98)
    teeth = make_mat("Gary_Teeth", "827864", roughness=0.45)
    # Faint pinprick pupils buried deep inside pitch-black orbital pits
    pinhole = make_mat("Gary_EyeGlint", "CCD4CC", roughness=0.05, emission_hex="9AA8A0", emission_strength=0.85)
    # Grimy, mud-and-rust-stained muted reflective contractor vest (creepy, NOT cartoon neon!)
    hivis = make_mat("Gary_HiVis", "6E6624", roughness=0.86)
    reflect = make_mat("Gary_Reflect", "7D858A", roughness=0.35, metallic=0.65)
    lanyard = make_mat("Gary_Lanyard", "3A1212", roughness=0.82)
    nail = make_mat("Gary_Nail", "1C1614", roughness=0.42)

    root = bpy.data.objects.new("GaryRoot", None)
    bpy.context.scene.collection.objects.link(root)

    # 1. TORSO: Sculpted emaciated ribcage, protruding sternum & clavicles, concave sunken abdomen, hunched spine!
    torso_pivot = (0.0, 0.0, 1.32)
    torso_raw = [
        ellipsoid((0.0, 0.02, 1.34), (0.145, 0.095, 0.09), skin),  # gaunt pelvis
        limb((0.0, 0.03, 1.38), (0.0, 0.04, 1.88), 0.056, 0.072, skin, seg=12),  # sunken abdominal column
        ellipsoid((0.0, 0.01, 1.86), (0.185, 0.118, 0.21), skin),  # upper ribcage mass
        # Hunched collarbones & sharp jutting shoulder blades
        limb((-0.24, 0.01, 2.04), (0.0, -0.08, 2.01), 0.022, 0.020, skin, seg=8),
        limb((0.24, 0.01, 2.04), (0.0, -0.08, 2.01), 0.022, 0.020, skin, seg=8),
        sphere((-0.25, 0.02, 2.03), 0.062, skin),
        sphere((0.25, 0.02, 2.03), 0.062, skin),
        # Prominent anatomical ribs wrapping around gaunt chest
        *[ring((0.0, 0.0, 1.68 + r * 0.062), 0.14 + r * 0.008, 0.017, skin, scale=(1.18, 0.72, 1.0)) for r in range(5)],
        # Protruding spinal vertebrae ridge on back
        *[sphere((0.0, 0.12, 1.46 + i * 0.072), 0.022, skin, seg=8, rings=6) for i in range(8)],
        # Long crooked emaciated neck jutting forward
        limb((0.0, 0.04, 2.02), (0.0, -0.05, 2.28), 0.044, 0.034, skin, seg=12),
        limb((-0.028, 0.02, 2.03), (-0.018, -0.05, 2.25), 0.012, 0.010, skin, seg=8),
        limb((0.028, 0.02, 2.03), (0.018, -0.05, 2.25), 0.012, 0.010, skin, seg=8),
    ]
    torso_sculpt = voxel_fuse(torso_raw, skin, voxel=0.016, lumps=0.0045, decimate=0.44)

    # Crooked filthy contractor hi-vis vest torn open in front so emaciated ribs peek through!
    vest_parts = [
        box((-0.145, -0.095, 1.84), (0.125, 0.026, 0.40), hivis, rot=(0.04, 0.0, 0.14), bevel=0.005),
        box((0.145, -0.095, 1.82), (0.125, 0.026, 0.40), hivis, rot=(-0.03, 0.0, -0.16), bevel=0.005),
        box((0.0, 0.115, 1.83), (0.37, 0.028, 0.42), hivis, bevel=0.005),
        # Tarnished silver reflective stripes
        box((-0.145, -0.110, 1.76), (0.12, 0.008, 0.042), reflect, rot=(0.04, 0.0, 0.14)),
        box((0.145, -0.110, 1.74), (0.12, 0.008, 0.042), reflect, rot=(-0.03, 0.0, -0.16)),
        box((0.0, 0.132, 1.75), (0.375, 0.008, 0.042), reflect),
        # Frayed contractor lanyard loop hanging down center
        limb((-0.055, -0.04, 2.03), (-0.012, -0.135, 1.72), 0.006, 0.006, lanyard, seg=6),
        limb((0.055, -0.04, 2.03), (0.012, -0.135, 1.72), 0.006, 0.006, lanyard, seg=6),
    ]
    torso_obj = join_part("Torso", [torso_sculpt, *vest_parts], torso_pivot, parent=root, parent_world_pivot=(0, 0, 0))

    # 2. HEAD + ARTICULATED JAW: Stretched gaunt skull, hollow dark pits, pinhole pupils, gaping jagged mouth!
    head_pivot = (0.0, -0.05, 2.28)
    head_raw = [
        ellipsoid((0.0, -0.05, 2.46), (0.112, 0.136, 0.175), skin, seg=20, rings=14),
        ellipsoid((-0.082, -0.142, 2.40), (0.036, 0.030, 0.038), skin),  # sharp gaunt cheekbones
        ellipsoid((0.082, -0.142, 2.40), (0.036, 0.030, 0.038), skin),
        ellipsoid((0.0, -0.154, 2.48), (0.095, 0.034, 0.028), skin),     # heavy sunken brow
        ellipsoid((0.0, -0.148, 2.34), (0.072, 0.044, 0.042), skin),     # upper palate
    ]
    head_sculpt = voxel_fuse(head_raw, skin, voxel=0.012, lumps=0.004, decimate=0.48)

    head_parts = [
        head_sculpt,
        # Deep hollow pitch-black orbital pits
        ellipsoid((-0.048, -0.175, 2.445), (0.034, 0.026, 0.040), dark),
        ellipsoid((0.048, -0.175, 2.448), (0.034, 0.026, 0.040), dark),
        # Uncanny tiny wet pinhole glints deep inside orbital pits
        sphere((-0.048, -0.194, 2.444), 0.0065, pinhole, seg=8, rings=6),
        sphere((0.048, -0.194, 2.448), 0.0065, pinhole, seg=8, rings=6),
        # Hollow skeletal nose slits
        sphere((-0.012, -0.184, 2.392), 0.009, dark, seg=8, rings=6),
        sphere((0.012, -0.184, 2.392), 0.009, dark, seg=8, rings=6),
        # Pitch-black cavernous mouth void
        ellipsoid((0.0, -0.136, 2.31), (0.058, 0.058, 0.068), dark),
    ]
    for i in range(9):
        ang = -0.72 + i * (1.44 / 8.0)
        tx = math.sin(ang) * 0.062
        ty = -0.132 - math.cos(ang) * 0.058
        head_parts.append(tooth((tx, ty, 2.326), (0.0, -0.12, -1.0), 0.0055, 0.028 + (i % 2) * 0.007, teeth))
    head_obj = join_part("Head", head_parts, head_pivot, parent=torso_obj, parent_world_pivot=torso_pivot)

    jaw_pivot = (0.0, -0.09, 2.31)
    jaw_raw = [
        ellipsoid((0.0, -0.152, 2.25), (0.060, 0.064, 0.048), skin),
        limb((-0.060, -0.10, 2.31), (-0.048, -0.155, 2.25), 0.017, 0.014, skin, seg=8),
        limb((0.060, -0.10, 2.31), (0.048, -0.155, 2.25), 0.017, 0.014, skin, seg=8),
    ]
    jaw_sculpt = voxel_fuse(jaw_raw, skin, voxel=0.011, lumps=0.0025, decimate=0.5)
    jaw_parts = [jaw_sculpt]
    for i in range(8):
        ang = -0.66 + i * (1.32 / 7.0)
        tx = math.sin(ang) * 0.056
        ty = -0.136 - math.cos(ang) * 0.054
        jaw_parts.append(tooth((tx, ty, 2.28), (0.0, -0.10, 1.0), 0.005, 0.026 + (i % 2) * 0.006, teeth))
    join_part("Jaw", jaw_parts, jaw_pivot, parent=head_obj, parent_world_pivot=head_pivot)

    # 3. TWO-SEGMENT CROOKED ARMS WITH SPIDERY CLAWED HANDS
    for name, sx in (("ArmL", 0.25), ("ArmR", -0.25)):
        side_sign = 1.0 if sx > 0 else -1.0
        sh = (sx, 0.02, 2.02)
        el = (sx + side_sign * 0.06, 0.04, 1.48)
        wr = (sx + side_sign * 0.02, -0.12, 0.90)
        u_parts = [
            limb(sh, el, 0.036, 0.024, skin, seg=10),
            sphere(el, 0.030, skin, seg=10, rings=8),
        ]
        u_obj = join_part(name, u_parts, sh, parent=torso_obj, parent_world_pivot=torso_pivot)

        f_parts = [
            limb(el, wr, 0.023, 0.016, skin, seg=10),
            *build_clawed_hand(wr, (Vector(wr) - Vector(el)).normalized(), side_sign, skin, nail, long_index=False),
        ]
        join_part(f"{name}_Fore", f_parts, el, parent=u_obj, parent_world_pivot=sh)

    # 4. TWO-SEGMENT LANKY LEGS WITH KNOBBY KNEES & LONG BONY FEET
    for name, lx in (("LegL", 0.125), ("LegR", -0.125)):
        hip = (lx, 0.01, 1.30)
        knee = (lx * 1.05, -0.05, 0.68)
        ankle = (lx * 1.02, 0.02, 0.06)
        u_parts = [
            limb(hip, knee, 0.052, 0.034, skin, seg=10),
            sphere(knee, 0.038, skin, seg=10, rings=8),
        ]
        u_obj = join_part(name, u_parts, hip, parent=root, parent_world_pivot=(0, 0, 0))

        l_parts = [
            limb(knee, ankle, 0.032, 0.022, skin, seg=10),
            ellipsoid((lx * 1.02, -0.075, 0.032), (0.042, 0.13, 0.028), skin),
        ]
        join_part(f"{name}_Lower", l_parts, knee, parent=u_obj, parent_world_pivot=hip)

    export_glb(OUT_DIR / "gary.glb")


if __name__ == "__main__":
    build_librarian()
    build_gary()
    print("[Monsters] Nightmare horror rigs ready!")
