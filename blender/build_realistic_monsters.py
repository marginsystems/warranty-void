#!/usr/bin/env python3
"""
WARRANTY VOID v2.2 - Photorealistic Anatomical Horror Monster Rig Builder (Blender 4.4).

Uses CC BY 4.0 MRI-derived human skeletal anatomy (BodyParts3D © The Database Center for
Life Science, modified by open-anatomy-3d) pinned at commit c050aa7b1bc56ceed668199b01ea017341928d7b:
  - Source GLB: https://raw.githubusercontent.com/MervinR07/open-anatomy-3d/c050aa7b1bc56ceed668199b01ea017341928d7b/packages/open-anatomy-3d/models/anatomy-male.glb
    SHA-256: 25248bef02f0ca43eedbd25231f8b6f9681865a57016f9d5e352d407407336c7
  - Catalog JSON: https://raw.githubusercontent.com/MervinR07/open-anatomy-3d/c050aa7b1bc56ceed668199b01ea017341928d7b/packages/open-anatomy-3d/catalog.json
    SHA-256: 485cbdca2d5bdb19fc233151672780996394e956da75442a50f79cd593d03657

Prerequisites before running:
  mkdir -p /tmp/anatomy-src
  curl -fsSL -o /tmp/anatomy-src/anatomy-male.glb <Source GLB URL above>
  curl -fsSL -o /tmp/anatomy-src/catalog.json <Catalog JSON URL above>
  npx --yes @gltf-transform/cli copy /tmp/anatomy-src/anatomy-male.glb /tmp/anatomy-src/anatomy-male-raw.glb
  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python blender/build_realistic_monsters.py

Exports Draco-compressed GLBs using Blender 4.4's built-in glTF 2.0 Draco exporter
(export_draco_mesh_compression_enable=True, decoded at runtime by Three.js DRACOLoader
using public/draco/draco_decoder.wasm):
  1. public/models/gary.glb      - GARY "THE WALKER" (~2.49m gaunt undead skeletal horror)
  2. public/models/librarian.glb - THE LIBRARIAN (~2.52m blindfolded skeletal Victorian archivist)

Convention: Built in Blender Z-up facing -Y so glTF Y-up export faces +Z cleanly in Three.js.
"""
import hashlib
import json
import math
import os
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector, noise

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "models"
ANATOMY_SRC_DIR = Path(os.environ.get("ANATOMY_SRC_DIR", "/tmp/anatomy-src"))
ANATOMY_SRC_GLB = ANATOMY_SRC_DIR / "anatomy-male.glb"
ANATOMY_GLB = ANATOMY_SRC_DIR / "anatomy-male-raw.glb"
CATALOG_JSON = ANATOMY_SRC_DIR / "catalog.json"
PREVIEW_DIR = Path("/tmp/monster-previews")

EXPECTED_SHA256 = {
    "anatomy-male.glb": "25248bef02f0ca43eedbd25231f8b6f9681865a57016f9d5e352d407407336c7",
    "catalog.json": "485cbdca2d5bdb19fc233151672780996394e956da75442a50f79cd593d03657",
}
_INPUTS_VERIFIED = False


def verify_sha256(filepath: Path, expected_hex: str) -> None:
    if not filepath.is_file():
        raise FileNotFoundError(
            f"Missing required anatomy source file: {filepath}. See docstring for pinned download instructions."
        )
    digest = hashlib.sha256()
    with filepath.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            digest.update(chunk)
    actual = digest.hexdigest()
    if actual != expected_hex:
        raise ValueError(
            f"SHA-256 mismatch for {filepath.name}: expected {expected_hex}, got {actual}"
        )


def verify_anatomy_inputs() -> None:
    """Verify pinned CC BY 4.0 MRI source checksums before loading anchors or importing meshes."""
    global _INPUTS_VERIFIED
    if _INPUTS_VERIFIED:
        return
    verify_sha256(CATALOG_JSON, EXPECTED_SHA256["catalog.json"])
    verify_sha256(ANATOMY_SRC_GLB, EXPECTED_SHA256["anatomy-male.glb"])
    if not ANATOMY_GLB.is_file():
        raise FileNotFoundError(
            f"Missing meshopt-decoded GLB: {ANATOMY_GLB}. Run: npx --yes @gltf-transform/cli copy {ANATOMY_SRC_GLB} {ANATOMY_GLB}"
        )
    if ANATOMY_GLB.stat().st_mtime < ANATOMY_SRC_GLB.stat().st_mtime:
        raise ValueError(
            f"Decoded GLB {ANATOMY_GLB} is older than {ANATOMY_SRC_GLB}; re-run @gltf-transform/cli copy."
        )
    _INPUTS_VERIFIED = True


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def load_joint_anchors():
    """Return catalog joint anchors converted from glTF Y-up [x,y,z] -> Blender Z-up [x,-z,y]."""
    verify_anatomy_inputs()
    data = json.loads(CATALOG_JSON.read_text())
    anchors = {}
    for entry in data:
        if entry.get("system") == "joints" and "anchor" in entry:
            x, y, z = entry["anchor"]
            anchors[entry["key"]] = Vector((x, -z, y))
    return anchors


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


def ellipsoid(center, radii, mat, rot=None, seg=16, rings=10):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1.0)
    bm.transform(xform(center, rot, radii))
    return bm_to_obj(bm, mat)


def sphere(center, r, mat, seg=12, rings=8):
    return ellipsoid(center, (r, r, r), mat, None, seg, rings)


def box(center, size, mat, rot=None, bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=2, affect="EDGES", clamp_overlap=True)
    bm.transform(xform(center, rot))
    return bm_to_obj(bm, mat)


def limb(start, end, r1, r2, mat, seg=10, round_ends=True):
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


def ring(center, major, minor, mat, rot=None, scale=(1.0, 1.0, 1.0), major_seg=22, minor_seg=8):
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


def import_anatomy_parts(keep_names):
    """Import raw MRI anatomy GLB, bake world transforms into meshes, and drop unused parts."""
    verify_anatomy_inputs()
    bpy.ops.import_scene.gltf(filepath=str(ANATOMY_GLB))
    bpy.context.view_layer.update()

    kept = {}
    to_remove = []
    for obj in list(bpy.data.objects):
        if obj.type == "MESH" and obj.name in keep_names:
            mw = obj.matrix_world.copy()
            obj.parent = None
            obj.matrix_world = Matrix.Identity(4)
            obj.data.transform(mw)
            obj.data.materials.clear()
            kept[obj.name] = obj
        else:
            to_remove.append(obj)

    for obj in to_remove:
        bpy.data.objects.remove(obj, do_unlink=True)

    return kept


def transform_mesh_obj(obj, matrix):
    obj.data.transform(matrix)
    obj.data.update()


def set_material(obj, mat):
    obj.data.materials.clear()
    obj.data.materials.append(mat)


def weld_and_decimate(obj, target_tris, weld_dist=0.0035, smooth_iters=0):
    """Weld anatomical bone suture seams first so decimation NEVER tears cracks across the skull/pelvis!"""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    if weld_dist > 0.0:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld_dist)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

    cur = len(obj.data.polygons)
    if cur > target_tris and cur > 0:
        ratio = max(0.04, min(0.99, float(target_tris) / float(cur)))
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        dec = obj.modifiers.new("Dec", "DECIMATE")
        dec.decimate_type = "COLLAPSE"
        dec.use_collapse_triangulate = True
        dec.ratio = ratio
        bpy.ops.object.modifier_apply(modifier=dec.name)

    if smooth_iters > 0:
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        sm = obj.modifiers.new("Smooth", "SMOOTH")
        sm.factor = 0.28
        sm.iterations = smooth_iters
        bpy.ops.object.modifier_apply(modifier=sm.name)

    return obj


def split_teeth_upper_lower(teeth_obj, split_z=1.537):
    """Split anatomical teeth+gums into upper jaw and lower jaw connected islands."""
    bm = bmesh.new()
    bm.from_mesh(teeth_obj.data)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    visited = set()
    upper_verts = set()
    lower_verts = set()
    for v in bm.verts:
        if v.index in visited:
            continue
        stack = [v]
        visited.add(v.index)
        comp = []
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.link_edges:
                ov = e.other_vert(cur)
                if ov.index not in visited:
                    visited.add(ov.index)
                    stack.append(ov)
        mean_z = sum(c.co.z for c in comp) / len(comp)
        if mean_z >= split_z:
            upper_verts.update(c.index for c in comp)
        else:
            lower_verts.update(c.index for c in comp)

    def extract_subset(keep_indices, name):
        sub = bm.copy()
        del_v = [v for v in sub.verts if v.index not in keep_indices]
        if del_v:
            bmesh.ops.delete(sub, geom=del_v, context="VERTS")
        mesh = bpy.data.meshes.new(name)
        sub.to_mesh(mesh)
        sub.free()
        o = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(o)
        return o

    upper = extract_subset(upper_verts, "teeth_upper")
    lower = extract_subset(lower_verts, "teeth_lower")
    bm.free()
    bpy.data.objects.remove(teeth_obj, do_unlink=True)
    return upper, lower


def organic_tendon_cord(p0, p1, r_mid, mat, sag=0.008, seg=7, steps=7):
    """Clean, solid, slightly wavy dried tendon strand linking real bones (no flat polygon shards!)."""
    a = Vector(p0)
    b = Vector(p1)
    d = b - a
    if d.length < 1e-4:
        return sphere(p0, r_mid, mat)
    ref = Vector((1.0, 0.0, 0.0)) if abs(d.normalized().x) < 0.8 else Vector((0.0, 1.0, 0.0))
    u = d.cross(ref).normalized()
    v = d.cross(u).normalized()

    bm = bmesh.new()
    rings = []
    for s in range(steps + 1):
        t = s / steps
        center = a.lerp(b, t)
        # Taper thin in middle like stretched dried sinew, flare at bone attachments
        rad = r_mid * (1.35 - 0.65 * math.sin(t * math.pi))
        wiggle = math.sin(t * math.pi) * sag
        center = center + u * (wiggle * 0.7) + v * (wiggle * 0.4)
        ring_v = []
        for i in range(seg):
            ang = math.tau * i / seg
            r_loc = rad * (1.0 + 0.16 * math.sin(ang * 3.0 + t * 5.0))
            pt = center + (u * math.cos(ang) + v * math.sin(ang)) * r_loc
            ring_v.append(bm.verts.new(pt))
        rings.append(ring_v)
    for s in range(steps):
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new((rings[s][i], rings[s][j], rings[s + 1][j], rings[s + 1][i]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm_to_obj(bm, mat, "tendon")


def elongate_hand(hand_obj, wrist_pt, stretch_z=1.24, spread_x=1.08):
    """Elongate skeletal fingers slightly downward from the wrist for eerie predatory silhouette."""
    w = Vector(wrist_pt)
    for v in hand_obj.data.vertices:
        d = v.co - w
        if d.z < 0.0:
            v.co.z = w.z + d.z * stretch_z
            v.co.x = w.x + d.x * spread_x
    hand_obj.data.update()


def victorian_draped_gown(r_bot, r_waist, r_chest, z_bot, z_waist, z_top, mat, folds=26):
    """Seamless high-fold Victorian burial gown draping naturally from collar/shoulders to ragged floor hem."""
    bm = bmesh.new()
    count = folds * 2
    rows = 24
    grid = []
    for row in range(rows + 1):
        t = row / rows
        z = z_bot + (z_top - z_bot) * t
        # Smooth hourglass Victorian silhouette: wide floor hem -> cinched waist -> fitted bust/shoulders -> narrow collar
        if z <= z_waist:
            u = (z - z_bot) / max(1e-4, z_waist - z_bot)
            base_r = r_waist + (r_bot - r_waist) * ((1.0 - u) ** 1.35)
            y_oval = 0.88 + 0.10 * (1.0 - u)
            x_oval = 1.0
        else:
            u = (z - z_waist) / max(1e-4, z_top - z_waist)
            # Swells gently across ribcage then tapers into high gothic collar!
            chest_curve = math.sin(u * math.pi * 0.86)
            base_r = r_waist + (r_chest - r_waist) * chest_curve
            y_oval = 0.72
            x_oval = 1.15 - 0.30 * (u ** 2.2)

        ring_v = []
        for i in range(count):
            ang = math.tau * i / count
            fold_amp = 0.13 * ((1.0 - t) ** 1.15) + 0.025
            fold = 1.0 - fold_amp * (0.5 + 0.5 * math.sin(ang * folds + 0.45 * math.sin(ang * 3.0 + t * 2.0)))
            fold *= 1.0 + 0.04 * math.sin(ang * 7.0 - t * 3.5)
            # Subtle frayed ragged hemline near floor (gentle organic wear, NOT harsh sawtooth!)
            tatter = (0.065 * abs(math.sin(ang * 9.0 + 0.3)) + 0.03 * math.sin(ang * 17.0)) * ((1.0 - t) ** 3.2)
            # Slight backward funeral train trail (+Y)
            trail_y = 0.065 * ((1.0 - t) ** 1.6)
            x = base_r * x_oval * fold * math.cos(ang)
            y = base_r * y_oval * fold * math.sin(ang) + trail_y
            zz = max(0.01, z + tatter)
            ring_v.append(bm.verts.new((x, y, zz)))
        grid.append(ring_v)

    for row in range(rows):
        for i in range(count):
            j = (i + 1) % count
            bm.faces.new((grid[row][i], grid[row][j], grid[row + 1][j], grid[row + 1][i]))
    bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.008)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm_to_obj(bm, mat, "VictorianGown")


def victorian_shoulder_mantle(z_bot, z_top, r_bot, r_top, mat, folds=22):
    """Soft, organically slumped Victorian mourning shawl curving over narrow shoulders without hard boxy edges."""
    bm = bmesh.new()
    count = folds * 2
    rows = 14
    grid = []
    for row in range(rows + 1):
        t = row / rows
        ring_v = []
        # Smooth bell-shaped dome curving gently inward at the collar (t -> 1) so shoulders slump naturally!
        dome = math.sin((1.0 - t) * math.pi * 0.52) ** 0.72
        for i in range(count):
            ang = math.tau * i / count
            x_scale = 1.28 - 0.24 * (t ** 1.8)
            y_scale = 0.80 + 0.06 * (1.0 - t)
            ripple = 1.0 + 0.065 * (1.0 - t) * math.sin(ang * folds + 0.5 * math.sin(ang * 5.0))
            hem_drop = -0.065 * (1.0 - t) * (0.5 + 0.5 * math.sin(ang * 2.0 + 1.5))
            hem_fray = 0.028 * abs(math.sin(ang * 11.0 + 0.6)) * ((1.0 - t) ** 2.6)
            r = r_top + (r_bot - r_top) * dome
            x = r * x_scale * ripple * math.cos(ang)
            y = r * y_scale * ripple * math.sin(ang) + 0.022 * (1.0 - t)
            z = z_bot + (z_top - z_bot) * t + hem_drop + hem_fray
            ring_v.append(bm.verts.new((x, y, z)))
        grid.append(ring_v)

    for row in range(rows):
        for i in range(count):
            j = (i + 1) % count
            bm.faces.new((grid[row][i], grid[row][j], grid[row + 1][j], grid[row + 1][i]))
    bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.006)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm_to_obj(bm, mat, "ShoulderMantle")


def tattered_sleeve(start, end, r_top, r_bot, mat, seg=14, rows=10):
    """Fitted, softly rounded torn cloth Victorian upper-arm sleeve tapering cleanly to skeletal elbow."""
    s = Vector(start)
    e = Vector(end)
    d = e - s
    length = d.length
    m = Matrix.Translation(s) @ aim_z(d)
    bm = bmesh.new()
    grid = []
    for r in range(rows + 1):
        t = r / rows
        row_v = []
        # Rounded cap taper at very top (t=0) so sleeve merges smoothly into slumped shoulder instead of flat rim!
        cap_taper = math.sin(min(1.0, t / 0.16) * math.pi * 0.5) if t < 0.16 else 1.0
        for i in range(seg):
            ang = math.tau * i / seg
            rad = (r_top * (1.0 - t) + r_bot * t) * (0.35 + 0.65 * cap_taper) * (1.0 + 0.07 * math.sin(ang * 5.0 + t * 4.0))
            jagged = 0.036 * abs(math.sin(ang * 5.0 + 0.7)) * (t ** 2.5)
            local = Vector((rad * math.cos(ang), rad * math.sin(ang), max(0.0, t * length - jagged)))
            row_v.append(bm.verts.new(m @ local))
        grid.append(row_v)
    for r in range(rows):
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new((grid[r][i], grid[r][j], grid[r + 1][j], grid[r + 1][i]))
    bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.005)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm_to_obj(bm, mat, "TatteredSleeve")


def curved_torn_vest(rib_center, rx, ry, z_bot, z_top, mat_vest, mat_reflect, mat_lanyard):
    """
    Build a thin, deeply wrinkled, grime-weathered open-front contractor hi-vis vest contoured snugly
    over the real anatomical ribcage & flat clavicle straps (zero thick sausage cylinders!).
    """
    cx, cy = rib_center
    parts = []

    def vest_shell(ang_start, ang_end, mat, r_pad=0.0, z0=z_bot, z1=z_top, seg_u=32, seg_v=14, torn_bottom=True):
        bm = bmesh.new()
        grid = []
        for iv in range(seg_v + 1):
            tv = iv / seg_v
            row = []
            for iu in range(seg_u + 1):
                tu = iu / seg_u
                ang = ang_start + (ang_end - ang_start) * tu
                # Snug anatomical torso contour: narrows slightly near lower ribs, fits cleanly over chest
                taper = 0.88 + 0.14 * math.sin(tv * math.pi * 0.82)
                # Natural organic cloth wrinkles via 3D Perlin noise
                p_sample = Vector((math.cos(ang) * 3.0, math.sin(ang) * 3.0, tv * 4.0))
                wrinkle = 0.0085 * noise.noise(p_sample) + 0.004 * math.sin(ang * 11.0 + tv * 6.0)
                tear_z = (0.055 * abs(math.sin(ang * 7.0 + 0.4)) * ((1.0 - tv) ** 2.6)) if torn_bottom else 0.0
                # Taper top corners smoothly down into V-neck front opening
                front_cut = 0.0
                if torn_bottom:
                    edge_dist = min(tu, 1.0 - tu)
                    if edge_dist < 0.16 and tv > 0.65:
                        front_cut = -0.095 * ((tv - 0.65) / 0.35) * ((0.16 - edge_dist) / 0.16)
                x = cx + (rx * taper + r_pad + wrinkle) * math.cos(ang)
                y = cy + (ry * taper + r_pad + wrinkle) * math.sin(ang)
                z = z0 + (z1 - z0) * tv + tear_z + front_cut
                row.append(bm.verts.new((x, y, z)))
            grid.append(row)
        for iv in range(seg_v):
            for iu in range(seg_u):
                bm.faces.new((grid[iv][iu], grid[iv][iu + 1], grid[iv + 1][iu + 1], grid[iv + 1][iu]))
        bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.0045)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        return bm_to_obj(bm, mat, "VestPanel")

    # Wide ragged open front gap (-0.70*pi to -0.30*pi) showing off real anatomical sternum & ribs!
    a0 = -0.30 * math.pi
    a1 = 1.30 * math.pi
    parts.append(vest_shell(a0, a1, mat_vest, r_pad=0.011, z0=z_bot, z1=z_top, seg_u=32, seg_v=14, torn_bottom=True))

    # Flat contoured cloth shoulder straps hugging directly over clavicles (NOT round tubes!)
    for side in (-1.0, 1.0):
        bm = bmesh.new()
        seg_len = 10
        seg_w = 4
        grid = []
        x_mid = cx + side * (rx * 0.72)
        for il in range(seg_len + 1):
            tl = il / seg_len
            # Arch cleanly from front chest (-ry*0.72) over clavicle peak (z_top + 0.048) to back (+ry*0.78)
            y_pos = cy + (-ry * 0.72) * (1.0 - tl) + (ry * 0.78) * tl
            z_pos = z_top - 0.02 + 0.072 * math.sin(tl * math.pi)
            row = []
            for iw in range(seg_w + 1):
                tw = (iw / seg_w) - 0.5
                x_pos = x_mid + tw * 0.068
                z_drop = -0.008 * abs(tw)
                row.append(bm.verts.new((x_pos, y_pos, z_pos + z_drop)))
            grid.append(row)
        for il in range(seg_len):
            for iw in range(seg_w):
                bm.faces.new((grid[il][iw], grid[il][iw + 1], grid[il + 1][iw + 1], grid[il + 1][iw]))
        bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.0045)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        parts.append(bm_to_obj(bm, mat_vest, "VestStrap"))

    # Worn dull silver reflective safety stripe hugging cloth closely
    stripe_z0 = z_bot + (z_top - z_bot) * 0.28
    stripe_z1 = stripe_z0 + 0.044
    parts.append(vest_shell(a0 + 0.04, a1 - 0.04, mat_reflect, r_pad=0.016, z0=stripe_z0, z1=stripe_z1, seg_u=28, seg_v=3, torn_bottom=False))

    # Thin frayed dark crimson lanyard ribbon hanging down around bare neck vertebrae
    parts.append(organic_tendon_cord((cx - 0.045, cy + 0.01, z_top + 0.052), (cx - 0.008, cy - ry - 0.016, z_top - 0.22), 0.0038, mat_lanyard, sag=0.003))
    parts.append(organic_tendon_cord((cx + 0.045, cy + 0.01, z_top + 0.052), (cx + 0.008, cy - ry - 0.016, z_top - 0.22), 0.0038, mat_lanyard, sag=0.003))

    return parts


def sculpted_blindfold(head_center, rx, ry, rz, mat_blindfold):
    """
    Build a thin, tightly-creased, layered linen cloth blindfold wrapped asymmetrically across the real skull's
    orbital bridge - NO protruding red blobs (dried blood seepage is rendered directly in the cloth shader!).
    """
    cx, cy, cz = head_center
    bm = bmesh.new()
    seg_u = 36
    seg_v = 10
    grid = []
    for iv in range(seg_v + 1):
        tv = iv / seg_v
        row = []
        for iu in range(seg_u):
            ang = math.tau * iu / seg_u
            tilt = 0.012 * math.sin(ang - 0.35)
            # Layered cloth bandage fold ridges wrapping horizontally around cranium
            bandage_fold = 0.0042 * math.sin(tv * math.pi * 6.0 + ang * 1.5)
            wrinkle = 0.0032 * noise.noise(Vector((math.cos(ang) * 4.0, math.sin(ang) * 4.0, tv * 3.0)))
            fray = 0.006 * abs(math.sin(ang * 13.0)) * (1.0 if iv in (0, seg_v) else 0.0)
            # Follow real skull cranium oval (slightly narrower in front -Y, slightly recessed over eye sockets!)
            socket_dip = -0.006 * math.exp(-((abs(abs(ang - (-math.pi * 0.5)) - 0.34)) ** 2) / 0.04) if math.sin(ang) < -0.5 else 0.0
            front_fit = 0.006 * max(0.0, -math.sin(ang)) + socket_dip
            x = cx + (rx + bandage_fold + wrinkle) * math.cos(ang)
            y = cy + (ry + front_fit + bandage_fold + wrinkle) * math.sin(ang)
            z = cz + (tv - 0.5) * (2.0 * rz) + tilt + (fray if iv == seg_v else -fray)
            row.append(bm.verts.new((x, y, z)))
        grid.append(row)
    for iv in range(seg_v):
        for iu in range(seg_u):
            ju = (iu + 1) % seg_u
            bm.faces.new((grid[iv][iu], grid[iv][ju], grid[iv + 1][ju], grid[iv + 1][iu]))
    bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.0045)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    wrap = bm_to_obj(bm, mat_blindfold, "BlindfoldWrap")

    # Fluttering frayed linen tails knotted at back of skull (+Y)
    tail1 = box((cx + 0.032, cy + ry + 0.020, cz - 0.14), (0.046, 0.006, 0.27), mat_blindfold, rot=(0.24, 0.0, 0.14))
    tail2 = box((cx - 0.026, cy + ry + 0.024, cz - 0.17), (0.040, 0.006, 0.33), mat_blindfold, rot=(0.30, 0.0, -0.17))
    return [wrap, tail1, tail2]


def curved_grimoire_page(hinge, side, lean, w, h, curve_amt, z_off, y_off, mat):
    """Build a gently curved, weathered open parchment page fanning behind The Librarian's skull."""
    bm = bmesh.new()
    nu, nv = 8, 8
    along = Vector((side * math.cos(lean), -math.sin(lean), 0.0))
    facing = Vector((-side * math.sin(lean), -math.cos(lean), 0.0))
    grid = []
    for iv in range(nv + 1):
        tv = iv / nv
        row = []
        for iu in range(nu + 1):
            tu = iu / nu
            # Natural arched open-book page wave + frayed outer corner curl
            arch = math.sin(tu * math.pi) * curve_amt + (tu ** 2) * 0.015 * math.sin(tv * 7.0)
            ragged = 0.012 * abs(math.sin(tv * 9.0 + side)) * (tu ** 3)
            pos = (
                hinge
                + along * (0.025 + tu * (w - ragged))
                + facing * (y_off + arch)
                + Vector((0.0, 0.0, z_off + (tv - 0.5) * h))
            )
            row.append(bm.verts.new(pos))
        grid.append(row)
    for iv in range(nv):
        for iu in range(nu):
            bm.faces.new((grid[iv][iu], grid[iv][iu + 1], grid[iv + 1][iu + 1], grid[iv + 1][iu]))
    bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.004)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm_to_obj(bm, mat, "GrimoirePage")


def join_part(name, parts, pivot, parent=None, parent_world_pivot=(0.0, 0.0, 0.0)):
    """Join parts into one mesh whose object origin sits at `pivot` (world space)."""
    parts = [p for p in parts if p is not None and len(p.data.polygons) > 0]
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


def total_scene_tris():
    return sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")


def export_glb(filepath: Path):
    filepath.parent.mkdir(parents=True, exist_ok=True)
    tris = total_scene_tris()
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
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
    )
    print(f"[Monsters] Exported {filepath.name}: {tris} tris, {filepath.stat().st_size // 1024} KB (Draco)")


def render_preview(prefix, head_z, body_mid_z):
    """Render dramatic horror-lit front full-body + head close-up PNGs for immediate visual QA."""
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = 768
    scene.render.resolution_y = 768
    scene.render.film_transparent = False

    world = bpy.data.worlds.new("PrevWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.012, 0.015, 0.020, 1.0)
    bg.inputs["Strength"].default_value = 0.75
    scene.world = world

    key_data = bpy.data.lights.new("Key", type="AREA")
    key_data.energy = 105.0
    key_data.size = 0.75
    key_data.color = (1.0, 0.93, 0.82)
    key = bpy.data.objects.new("Key", key_data)
    key.location = (-0.85, -2.2, body_mid_z + 0.45)
    bpy.context.scene.collection.objects.link(key)

    rim_data = bpy.data.lights.new("Rim", type="POINT")
    rim_data.energy = 80.0
    rim_data.color = (0.50, 0.68, 1.0)
    rim = bpy.data.objects.new("Rim", rim_data)
    rim.location = (1.1, 1.4, head_z + 0.4)
    bpy.context.scene.collection.objects.link(rim)

    cam_data = bpy.data.cameras.new("Cam")
    cam_data.lens = 50.0
    cam = bpy.data.objects.new("Cam", cam_data)
    bpy.context.scene.collection.objects.link(cam)
    scene.camera = cam

    def aim_obj(obj, target):
        d = Vector(target) - obj.location
        obj.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()

    aim_obj(key, (0.0, 0.0, body_mid_z + 0.2))

    cam.location = (-0.55, -3.55, body_mid_z + 0.15)
    aim_obj(cam, (0.0, 0.0, body_mid_z))
    scene.render.filepath = str(PREVIEW_DIR / f"{prefix}_full.png")
    bpy.ops.render.render(write_still=True)

    cam_data.lens = 65.0
    cam.location = (-0.22, -1.18, head_z - 0.06)
    aim_obj(cam, (0.0, -0.04, head_z - 0.08))
    scene.render.filepath = str(PREVIEW_DIR / f"{prefix}_head.png")
    bpy.ops.render.render(write_still=True)

    for o in (key, rim, cam):
        bpy.data.objects.remove(o, do_unlink=True)


def build_gary():
    """
    GARY "THE WALKER" - ~2.49m realistic MRI anatomical skeleton with welded seamless skull,
    organic dried tendon strands, deep shadowed orbital sockets with subtle recessed pinpoints,
    unhinging mandible with split real teeth, and weathered torn hi-vis contractor vest.
    """
    clear_scene()
    anchors = load_joint_anchors()

    bone = make_mat("Gary_Skin", "918773", roughness=0.88)
    sinew = make_mat("Gary_Sinew", "281212", roughness=0.52)
    dark = make_mat("Gary_Dark", "020102", roughness=0.99)
    teeth_mat = make_mat("Gary_Teeth", "83775E", roughness=0.44)
    pinhole = make_mat("Gary_EyeGlint", "C8D4CA", roughness=0.05, emission_hex="8FA69A", emission_strength=0.80)
    hivis = make_mat("Gary_HiVis", "524B1A", roughness=0.90)
    reflect = make_mat("Gary_Reflect", "6E767B", roughness=0.46, metallic=0.55)
    lanyard = make_mat("Gary_Lanyard", "3A1111", roughness=0.86)

    keep = {
        "skull", "mandible", "teeth",
        "spine_cervical", "spine_thoracic", "spine_lumbar",
        "ribs_l", "ribs_r", "sternum", "pelvis",
        "clavicle_l", "clavicle_r", "scapula_l", "scapula_r",
        "humerus_l", "humerus_r", "forearm_l", "forearm_r", "hand_l", "hand_r",
        "femur_l", "femur_r", "patella_l", "patella_r", "lower_leg_l", "lower_leg_r", "foot_l", "foot_r",
    }
    parts = import_anatomy_parts(keep)
    upper_teeth, lower_teeth = split_teeth_upper_lower(parts.pop("teeth"), split_z=1.537)
    parts["teeth_upper"] = upper_teeth
    parts["teeth_lower"] = lower_teeth

    SX, SY, SZ = 1.24, 1.26, 1.46
    Z_OFF = -0.0077 * SZ
    scale_mat = Matrix.Translation((0.0, 0.0, Z_OFF)) @ Matrix.Diagonal((SX, SY, SZ, 1.0))

    def s_pt(v):
        return Vector((v.x * SX, v.y * SY, v.z * SZ + Z_OFF))

    for obj in parts.values():
        transform_mesh_obj(obj, scale_mat)

    # Weld sutures FIRST, then decimate cleanly (~26k tris total, crisp seamless cranium!)
    tri_budgets = {
        "skull": (9200, 0.0045, 1),
        "mandible": (1600, 0.0030, 1),
        "teeth_upper": (1100, 0.0010, 0),
        "teeth_lower": (1000, 0.0010, 0),
        "ribs_l": (2200, 0.0020, 0),
        "ribs_r": (2200, 0.0020, 0),
        "spine_thoracic": (1400, 0.0025, 0),
        "spine_lumbar": (1000, 0.0025, 0),
        "spine_cervical": (800, 0.0020, 0),
        "pelvis": (1300, 0.0035, 1),
        "sternum": (550, 0.0020, 0),
        "scapula_l": (550, 0.0025, 0),
        "scapula_r": (550, 0.0025, 0),
        "clavicle_l": (260, 0.0020, 0),
        "clavicle_r": (260, 0.0020, 0),
        "humerus_l": (450, 0.0020, 0),
        "humerus_r": (450, 0.0020, 0),
        "forearm_l": (360, 0.0020, 0),
        "forearm_r": (360, 0.0020, 0),
        "hand_l": (950, 0.0015, 0),
        "hand_r": (950, 0.0015, 0),
        "femur_l": (500, 0.0020, 0),
        "femur_r": (500, 0.0020, 0),
        "patella_l": (160, 0.0015, 0),
        "patella_r": (160, 0.0015, 0),
        "lower_leg_l": (480, 0.0020, 0),
        "lower_leg_r": (480, 0.0020, 0),
        "foot_l": (850, 0.0015, 0),
        "foot_r": (850, 0.0015, 0),
    }
    for k, (budget, weld_d, sm_it) in tri_budgets.items():
        weld_and_decimate(parts[k], budget, weld_dist=weld_d, smooth_iters=sm_it)
        set_material(parts[k], teeth_mat if "teeth" in k else bone)

    # Elongate bony hands subtly for predatory skeletal reach
    elongate_hand(parts["hand_l"], s_pt(anchors["wrist_l"]), stretch_z=1.22, spread_x=1.08)
    elongate_hand(parts["hand_r"], s_pt(anchors["wrist_r"]), stretch_z=1.22, spread_x=1.08)

    # Pure hollow anatomical ribcage & bare spine (flashlight shines cleanly through the bare ribs!)
    sinew_cords = []

    hip_l = s_pt(anchors["hip_l"])
    hip_r = s_pt(anchors["hip_r"])
    knee_l = s_pt(anchors["knee_l"])
    knee_r = s_pt(anchors["knee_r"])
    sh_l = s_pt(anchors["shoulder_l"])
    sh_r = s_pt(anchors["shoulder_r"])
    el_l = s_pt(anchors["elbow_l"])
    el_r = s_pt(anchors["elbow_r"])

    torso_pivot = (0.0, (hip_l.y + hip_r.y) * 0.5, (hip_l.z + hip_r.z) * 0.5)
    head_pivot = s_pt(Vector((0.0, 0.036, 1.546)))
    jaw_pivot = s_pt(Vector((0.0, 0.004, 1.568)))

    root = bpy.data.objects.new("GaryRoot", None)
    bpy.context.scene.collection.objects.link(root)

    # 1. TORSO + TORN OPEN WEATHERED CONTRACTOR VEST
    vest_parts = curved_torn_vest(
        rib_center=(0.0, 0.002),
        rx=0.145 * SX,
        ry=0.106 * SY,
        z_bot=1.10 * SZ + Z_OFF,
        z_top=1.395 * SZ + Z_OFF,
        mat_vest=hivis,
        mat_reflect=reflect,
        mat_lanyard=lanyard,
    )
    torso_mesh_list = [
        parts["pelvis"], parts["spine_lumbar"], parts["spine_thoracic"], parts["spine_cervical"],
        parts["ribs_l"], parts["ribs_r"], parts["sternum"],
        parts["clavicle_l"], parts["clavicle_r"], parts["scapula_l"], parts["scapula_r"],
        *sinew_cords,
        *vest_parts,
    ]
    torso_obj = join_part("Torso", torso_mesh_list, torso_pivot, parent=root, parent_world_pivot=(0, 0, 0))

    # 2. HEAD: Seamless welded MRI skull + real upper teeth + DEEP recessed obsidian socket backing + ultra-tiny glints!
    eye_x = 0.0295 * SX
    eye_y = -0.051 * SY  # centered inside anatomical bone orbit depth
    eye_z = 1.599 * SZ + Z_OFF
    head_parts = [
        parts["skull"],
        parts["teeth_upper"],
        # Single recessed pitch-black endocranial & orbital liner seated inside the skull cavity
        ellipsoid((0.0, 0.014 * SY, 1.616 * SZ + Z_OFF), (0.056 * SX, 0.068 * SY, 0.064 * SZ), dark),
        ellipsoid((0.0, -0.028 * SY, 1.558 * SZ + Z_OFF), (0.034 * SX, 0.028 * SY, 0.026 * SZ), dark),
        # Subtle recessed cold pinpoint glints deep inside the hollow bone eye sockets
        sphere((eye_x, eye_y, eye_z), 0.0027, pinhole, seg=8, rings=6),
        sphere((-eye_x, eye_y, eye_z), 0.0027, pinhole, seg=8, rings=6),
    ]
    head_obj = join_part("Head", head_parts, head_pivot, parent=torso_obj, parent_world_pivot=torso_pivot)

    # 3. ARTICULATED LOWER JAW: Welded MRI mandible + real lower teeth hinged at TMJ condyle!
    join_part("Jaw", [parts["mandible"], parts["teeth_lower"]], jaw_pivot, parent=head_obj, parent_world_pivot=head_pivot)

    # 4. ARTICULATED SKELETAL ARMS
    armL = join_part("ArmL", [parts["humerus_l"]], sh_l, parent=torso_obj, parent_world_pivot=torso_pivot)
    join_part("ArmL_Fore", [parts["forearm_l"], parts["hand_l"]], el_l, parent=armL, parent_world_pivot=sh_l)

    armR = join_part("ArmR", [parts["humerus_r"]], sh_r, parent=torso_obj, parent_world_pivot=torso_pivot)
    join_part("ArmR_Fore", [parts["forearm_r"], parts["hand_r"]], el_r, parent=armR, parent_world_pivot=sh_r)

    # 5. ARTICULATED SKELETAL LEGS
    legL = join_part("LegL", [parts["femur_l"], parts["patella_l"]], hip_l, parent=root, parent_world_pivot=(0, 0, 0))
    join_part("LegL_Lower", [parts["lower_leg_l"], parts["foot_l"]], knee_l, parent=legL, parent_world_pivot=hip_l)

    legR = join_part("LegR", [parts["femur_r"], parts["patella_r"]], hip_r, parent=root, parent_world_pivot=(0, 0, 0))
    join_part("LegR_Lower", [parts["lower_leg_r"], parts["foot_r"]], knee_r, parent=legR, parent_world_pivot=hip_r)

    print(f"[Gary] Pivots: torso_z={torso_pivot[2]:.3f}, head_z={head_pivot[2]:.3f}, jaw_z={jaw_pivot[2]:.3f}")
    export_glb(OUT_DIR / "gary.glb")
    render_preview("gary", head_z=head_pivot[2] + 0.14, body_mid_z=1.35)


def build_librarian():
    """
    THE LIBRARIAN - ~2.52m Victorian nightmare archivist with seamless welded MRI skull,
    real articulated mandible & teeth, creased frayed linen blindfold (blood seepage via shader),
    high-fold draped Victorian mourning gown & mantle, exposed real clavicles/cervical spine,
    real skeletal forearms emerging from tattered sleeves, and curved rotting grimoire halo.
    """
    clear_scene()
    anchors = load_joint_anchors()

    shroud = make_mat("Lib_Dress", "0D0E11", roughness=0.95)
    cardigan = make_mat("Lib_Cardigan", "1A1412", roughness=0.92)
    belt = make_mat("Lib_Belt", "14100D", roughness=0.62)
    iron = make_mat("Lib_Brass", "4A3B28", roughness=0.48, metallic=0.88)
    skin = make_mat("Lib_Skin", "948B78", roughness=0.84)
    sinew = make_mat("Lib_Sinew", "281212", roughness=0.52)
    blindfold = make_mat("Lib_Blindfold", "8A7E66", roughness=0.94)
    cover = make_mat("Lib_BookCover", "240B0C", roughness=0.78)
    paper = make_mat("Lib_Paper", "9A8D70", roughness=0.92)
    dark_void = make_mat("Lib_DarkVoid", "020102", roughness=0.99)
    teeth_mat = make_mat("Lib_Teeth", "84785E", roughness=0.44)
    eye_glint = make_mat("Lib_EyeGlint", "D0D4C4", roughness=0.04, emission_hex="96A48C", emission_strength=0.90)

    keep = {
        "skull", "mandible", "teeth",
        "spine_cervical", "clavicle_l", "clavicle_r", "sternum",
        "humerus_l", "humerus_r", "forearm_l", "forearm_r", "hand_l", "hand_r",
    }
    parts = import_anatomy_parts(keep)
    upper_teeth, lower_teeth = split_teeth_upper_lower(parts.pop("teeth"), split_z=1.537)
    parts["teeth_upper"] = upper_teeth
    parts["teeth_lower"] = lower_teeth

    SX, SY, SZ = 1.24, 1.26, 1.48
    Z_OFF = -0.015
    scale_mat = Matrix.Translation((0.0, 0.0, Z_OFF)) @ Matrix.Diagonal((SX, SY, SZ, 1.0))

    def s_pt(v):
        return Vector((v.x * SX, v.y * SY, v.z * SZ + Z_OFF))

    for obj in parts.values():
        transform_mesh_obj(obj, scale_mat)

    tri_budgets = {
        "skull": (9000, 0.0045, 1),
        "mandible": (1600, 0.0030, 1),
        "teeth_upper": (1050, 0.0010, 0),
        "teeth_lower": (950, 0.0010, 0),
        "spine_cervical": (800, 0.0020, 0),
        "sternum": (500, 0.0020, 0),
        "clavicle_l": (260, 0.0020, 0),
        "clavicle_r": (260, 0.0020, 0),
        "humerus_l": (420, 0.0020, 0),
        "humerus_r": (420, 0.0020, 0),
        "forearm_l": (420, 0.0020, 0),
        "forearm_r": (420, 0.0020, 0),
        "hand_l": (1000, 0.0015, 0),
        "hand_r": (1000, 0.0015, 0),
    }
    for k, (budget, weld_d, sm_it) in tri_budgets.items():
        weld_and_decimate(parts[k], budget, weld_dist=weld_d, smooth_iters=sm_it)
        set_material(parts[k], teeth_mat if "teeth" in k else skin)

    elongate_hand(parts["hand_l"], s_pt(anchors["wrist_l"]), stretch_z=1.26, spread_x=1.08)
    elongate_hand(parts["hand_r"], s_pt(anchors["wrist_r"]), stretch_z=1.30, spread_x=1.06)

    neck_tendons = []

    sh_l = s_pt(anchors["shoulder_l"])
    sh_r = s_pt(anchors["shoulder_r"])
    el_l = s_pt(anchors["elbow_l"])
    el_r = s_pt(anchors["elbow_r"])
    head_pivot = s_pt(Vector((0.0, 0.036, 1.546)))
    jaw_pivot = s_pt(Vector((0.0, 0.004, 1.568)))

    root = bpy.data.objects.new("LibrarianRoot", None)
    bpy.context.scene.collection.objects.link(root)

    # 1. BODY: High-fold seamless Victorian mourning gown + softly slumped shoulder mantle + belt + real exposed clavicles/neck
    gown = victorian_draped_gown(
        r_bot=0.58, r_waist=0.145, r_chest=0.185,
        z_bot=0.0, z_waist=1.50, z_top=2.01,
        mat=shroud, folds=26,
    )
    mantle = victorian_shoulder_mantle(
        z_bot=1.58, z_top=2.07, r_bot=0.33, r_top=0.115,
        mat=cardigan, folds=22,
    )

    body_parts = [
        gown,
        mantle,
        # Subtle hunched shoulder mass beneath capelet
        ellipsoid((0.0, 0.055, 2.00), (0.20, 0.11, 0.12), cardigan, rot=(math.radians(16), 0, 0)),
        ring((0.0, 0.005, 1.50), 0.155, 0.020, belt, scale=(1.02, 0.88, 1.0)),
        box((0.0, -0.140, 1.50), (0.068, 0.020, 0.058), iron, bevel=0.004),
        # Rusted iron chain & dangling archive key ring at left hip
        ring((0.155, -0.05, 1.41), 0.044, 0.0055, iron, rot=(0.3, 1.2, 0.0)),
        limb((0.165, -0.05, 1.39), (0.185, -0.04, 1.19), 0.0055, 0.0038, iron, seg=6),
        # Real anatomical exposed collarbones, upper sternum, cervical spine & dried tendons
        parts["clavicle_l"],
        parts["clavicle_r"],
        parts["sternum"],
        parts["spine_cervical"],
        *neck_tendons,
    ]
    body_pivot = (0.0, 0.0, 0.0)
    body_obj = join_part("Body", body_parts, body_pivot, parent=root, parent_world_pivot=(0, 0, 0))

    # 2. HEAD: Welded MRI Skull + real upper teeth + creased frayed linen blindfold + curved rotting grimoire halo!
    eye_x = 0.0315 * SX
    eye_y = -0.058 * SY
    eye_z = 1.594 * SZ + Z_OFF
    skull_ctr = s_pt(Vector((0.0, 0.010, 1.608)))

    bf_parts = sculpted_blindfold(
        head_center=(0.0, skull_ctr.y - 0.016, eye_z + 0.014),
        rx=0.082 * SX,
        ry=0.102 * SY,
        rz=0.038,
        mat_blindfold=blindfold,
    )

    head_parts = [
        parts["skull"],
        parts["teeth_upper"],
        # Pitch-black cranial/oral backing
        ellipsoid((0.0, 0.014 * SY, 1.616 * SZ + Z_OFF), (0.056 * SX, 0.068 * SY, 0.064 * SZ), dark_void),
        ellipsoid((0.0, -0.028 * SY, 1.558 * SZ + Z_OFF), (0.034 * SX, 0.028 * SY, 0.026 * SZ), dark_void),
        *bf_parts,
        # Tiny uncanny wet pinpoint eye glints peeking subtly from deep shadow beneath the frayed lower blindfold edge
        sphere((eye_x, eye_y - 0.018, eye_z - 0.024), 0.0034, eye_glint, seg=8, rings=6),
        sphere((-eye_x, eye_y - 0.018, eye_z - 0.022), 0.0034, eye_glint, seg=8, rings=6),
    ]

    # Cracked-open ancient rotting black-leather grimoire with curved arched parchment pages behind her skull!
    hinge = Vector((0.0, 0.155, skull_ctr.z + 0.04))
    lean = math.radians(36.0)
    head_parts.append(box((0.0, 0.175, skull_ctr.z + 0.04), (0.068, 0.034, 0.52), cover, bevel=0.004))
    for rz in (-0.17, 0.0, 0.17):
        head_parts.append(box((0.0, 0.194, skull_ctr.z + 0.04 + rz), (0.074, 0.009, 0.016), iron))
    for side in (-1.0, 1.0):
        along = Vector((side * math.cos(lean), -math.sin(lean), 0.0))
        turn = (0.06, 0.0, -side * lean)
        head_parts.append(box(hinge + along * 0.20, (0.36, 0.018, 0.50), cover, turn, bevel=0.004))
        for p_idx in range(3):
            head_parts.append(curved_grimoire_page(
                hinge=hinge,
                side=side,
                lean=lean + p_idx * 0.08,
                w=0.33 - p_idx * 0.015,
                h=0.45 - p_idx * 0.02,
                curve_amt=0.022 + p_idx * 0.014,
                z_off=0.0,
                y_off=0.018 + p_idx * 0.014,
                mat=paper,
            ))
        # Rusted iron wire stapling the rotting tome to her temporal bone
        head_parts.append(limb((side * 0.092, 0.02, skull_ctr.z + 0.02), hinge + along * 0.14, 0.0038, 0.0038, iron, seg=6))

    head_obj = join_part("Head", head_parts, head_pivot, parent=body_obj, parent_world_pivot=body_pivot)

    # 3. ARTICULATED LOWER JAW: Welded MRI mandible + real lower teeth!
    join_part("Jaw", [parts["mandible"], parts["teeth_lower"]], jaw_pivot, parent=head_obj, parent_world_pivot=head_pivot)

    # 4. ARTICULATED LEFT ARM: Tattered Victorian sleeve over real humerus -> bare skeletal forearm & hand!
    armL_sleeve = tattered_sleeve(sh_l + Vector((0, 0, 0.02)), el_l + Vector((0, 0, 0.03)), 0.060, 0.040, cardigan)
    armL = join_part("ArmL", [parts["humerus_l"], armL_sleeve], sh_l, parent=body_obj, parent_world_pivot=body_pivot)
    join_part("ArmL_Fore", [parts["forearm_l"], parts["hand_l"]], el_l, parent=armL, parent_world_pivot=sh_l)

    # 5. ARTICULATED RIGHT SHUSHING ARM
    armR_sleeve = tattered_sleeve(sh_r + Vector((0, 0, 0.02)), el_r + Vector((0, 0, 0.03)), 0.060, 0.040, cardigan)
    armR = join_part("ShushArm", [parts["humerus_r"], armR_sleeve], sh_r, parent=body_obj, parent_world_pivot=body_pivot)
    join_part("ShushArm_Fore", [parts["forearm_r"], parts["hand_r"]], el_r, parent=armR, parent_world_pivot=sh_r)

    # 6. Orbiting yellowed archival manuscript sheets
    pages_parts = []
    for pi in range(5):
        ang = math.tau * pi / 5.0
        r = 0.64 + (pi % 2) * 0.14
        pz = 0.48 + (pi % 3) * 0.34
        pages_parts.append(box(
            (math.cos(ang) * r, math.sin(ang) * r, pz),
            (0.15, 0.004, 0.21),
            paper,
            rot=(0.35 * math.sin(ang), 0.45 * math.cos(ang), ang + 0.5),
        ))
    join_part("FloatingPages", pages_parts, (0.0, 0.0, 0.0), parent=root, parent_world_pivot=(0, 0, 0))

    print(f"[Librarian] Pivots: head_z={head_pivot[2]:.3f}, jaw_z={jaw_pivot[2]:.3f}, sh_l={tuple(round(x,3) for x in sh_l)}")
    export_glb(OUT_DIR / "librarian.glb")
    render_preview("librarian", head_z=head_pivot[2] + 0.14, body_mid_z=1.35)


if __name__ == "__main__":
    build_gary()
    build_librarian()
    print("[Monsters] Photorealistic anatomical horror rigs built!")
