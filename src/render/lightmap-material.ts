import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ArchiveManifest } from '../sim/types.ts';

const EXTERIOR_WALL_SLAB_RE = /^Arch_(?:West|East|North|South)Wall_(?:Below|Above|Pier(?:_\d+|End)|Wainscot)$/;

/**
 * Identifies the 38 perimeter/floor/ceiling/rug/hazard boundary slabs in archive.glb
 * that can never cast interior shadows from the player's flashlight.
 */
export function isNonShadowCastingArchiveSlab(name: string): boolean {
  return (
    name === 'Arch_Floor' ||
    name === 'Arch_Ceiling' ||
    name === 'Arch_CentralRunner' ||
    name === 'Arch_StudyRug' ||
    name === 'Arch_ShutterBack' ||
    name.startsWith('Arch_HazardStrip_') ||
    EXTERIOR_WALL_SLAB_RE.test(name)
  );
}

/**
 * Identifies cube-built watertight Arch_* and Book_* materials that safely use FrontSide culling
 * (preserving DoubleSide on open-shell Poly Haven props, furniture, and foliage).
 */
export function isWatertightArchiveMaterial(matName: string): boolean {
  return matName.startsWith('Arch_') || matName.startsWith('Book_');
}

export interface StaticMergeStats {
  readonly sourceMeshes: number;
  readonly mergedMeshes: number;
  readonly removedMeshes: number;
  readonly disposedGeometries: number;
}

function getGeometryAttributeSignature(geo: THREE.BufferGeometry): string {
  const keys = Object.keys(geo.attributes).sort();
  return keys
    .map((k) => {
      const attr = geo.attributes[k];
      const ctor = attr.array.constructor.name;
      return `${k}:${attr.itemSize}:${attr.normalized ? 1 : 0}:${ctor}`;
    })
    .join(',');
}

function isVisibleWithinRoot(obj: THREE.Object3D, root: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur && cur !== root) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

/**
 * Merges static single-material meshes within `root` grouped by
 * (material, castShadow, receiveShadow, renderOrder, attribute signature), baking transforms
 * relative to `root` and disposing merged source geometries cleanly.
 */
export function mergeStaticMeshesByMaterial(
  root: THREE.Object3D,
  shouldMerge?: (mesh: THREE.Mesh) => boolean,
): StaticMergeStats {
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  const relMatrix = new THREE.Matrix4();

  interface MergeItem {
    mesh: THREE.Mesh;
    relMatrix: THREE.Matrix4;
  }
  interface MergeBucket {
    material: THREE.Material;
    castShadow: boolean;
    receiveShadow: boolean;
    renderOrder: number;
    items: MergeItem[];
  }

  const buckets = new Map<string, MergeBucket>();
  const candidates: THREE.Mesh[] = [];

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (!isVisibleWithinRoot(obj, root)) return;
    if (obj instanceof THREE.SkinnedMesh || obj instanceof THREE.InstancedMesh) return;
    if (Array.isArray(obj.material)) return;
    if (obj.morphTargetInfluences && obj.morphTargetInfluences.length > 0) return;
    if (!obj.geometry || !obj.geometry.attributes.position) return;
    if (
      Object.values(obj.geometry.attributes).some(
        (attr) => attr instanceof THREE.InterleavedBufferAttribute,
      )
    ) {
      return;
    }
    if (shouldMerge && !shouldMerge(obj)) return;
    candidates.push(obj);
  });

  for (const mesh of candidates) {
    relMatrix.multiplyMatrices(invRoot, mesh.matrixWorld);
    // Preserve winding on any mirrored/negative-scale transforms by skipping merge
    if (relMatrix.determinant() <= 0) continue;

    const mat = mesh.material as THREE.Material;
    const attrSig = getGeometryAttributeSignature(mesh.geometry);
    const key = `${mat.uuid}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}|${mesh.renderOrder}|${attrSig}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        material: mat,
        castShadow: mesh.castShadow,
        receiveShadow: mesh.receiveShadow,
        renderOrder: mesh.renderOrder,
        items: [],
      };
      buckets.set(key, bucket);
    }
    bucket.items.push({ mesh, relMatrix: relMatrix.clone() });
  }

  let sourceMeshes = 0;
  let mergedMeshes = 0;
  let removedMeshes = 0;
  const mergedSourceMeshes: THREE.Mesh[] = [];
  const mergedSourceSet = new Set<THREE.Object3D>();
  const candidateDisposeGeos = new Set<THREE.BufferGeometry>();
  const touchedParents = new Set<THREE.Object3D>();

  for (const bucket of buckets.values()) {
    if (bucket.items.length < 2) continue;

    const anyNonIndexed = bucket.items.some((item) => item.mesh.geometry.index === null);
    const bakedGeos: THREE.BufferGeometry[] = [];
    for (const item of bucket.items) {
      let g = item.mesh.geometry.clone();
      if (anyNonIndexed && g.index !== null) {
        const nonIdx = g.toNonIndexed();
        g.dispose();
        g = nonIdx;
      }
      g.applyMatrix4(item.relMatrix);
      bakedGeos.push(g);
    }

    const mergedGeo = mergeGeometries(bakedGeos, false);
    for (const g of bakedGeos) {
      g.dispose();
    }
    if (!mergedGeo) continue;

    mergedGeo.computeBoundingBox();
    mergedGeo.computeBoundingSphere();

    const firstMatName = bucket.material.name || 'Static';
    const mergedMesh = new THREE.Mesh(mergedGeo, bucket.material);
    mergedMesh.name = `Merged_${firstMatName}_${bucket.castShadow ? 'cs' : 'nc'}_${bucket.receiveShadow ? 'rs' : 'nr'}`;
    mergedMesh.castShadow = bucket.castShadow;
    mergedMesh.receiveShadow = bucket.receiveShadow;
    mergedMesh.renderOrder = bucket.renderOrder;
    root.add(mergedMesh);
    mergedMeshes += 1;

    for (const item of bucket.items) {
      sourceMeshes += 1;
      mergedSourceMeshes.push(item.mesh);
      mergedSourceSet.add(item.mesh);
      candidateDisposeGeos.add(item.mesh.geometry);
    }
  }

  // Re-parent any non-merged child nodes onto `root` (preserving world transforms) before removing merged source meshes
  for (const mesh of mergedSourceMeshes) {
    for (const child of [...mesh.children]) {
      if (!mergedSourceSet.has(child)) {
        root.attach(child);
      }
    }
  }

  for (const mesh of mergedSourceMeshes) {
    const parent = mesh.parent;
    if (parent) {
      parent.remove(mesh);
      removedMeshes += 1;
      if (parent !== root) touchedParents.add(parent);
    }
  }

  // Prune empty intermediate wrapper groups left behind after removing merged child meshes
  for (const parent of touchedParents) {
    let cur: THREE.Object3D | null = parent;
    while (cur && cur !== root && cur.children.length === 0) {
      const nextParent: THREE.Object3D | null = cur.parent;
      nextParent?.remove(cur);
      cur = nextParent;
    }
  }

  // Dispose source geometries that are no longer referenced by any remaining mesh in `root`
  const stillReferenced = new Set<THREE.BufferGeometry>();
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      stillReferenced.add(obj.geometry);
    }
  });
  let disposedGeometries = 0;
  for (const geo of candidateDisposeGeos) {
    if (!stillReferenced.has(geo)) {
      geo.dispose();
      disposedGeometries += 1;
    }
  }

  return { sourceMeshes, mergedMeshes, removedMeshes, disposedGeometries };
}

function isMergeableStaticArchiveMesh(mesh: THREE.Mesh): boolean {
  const name = mesh.name;
  const parentName = mesh.parent?.name ?? '';
  if (
    name.startsWith('LampBulb_') ||
    name.includes('ExitSignGlow') ||
    parentName.startsWith('LampBulb_') ||
    parentName.includes('ExitSignGlow')
  ) {
    return false;
  }
  if (name.startsWith('Arch_') || name.startsWith('WindowGlass')) {
    return true;
  }
  if (
    (name.startsWith('Prop_shelf_') && name.includes('_books_')) ||
    (parentName.startsWith('Prop_shelf_') && parentName.includes('_books_'))
  ) {
    return true;
  }
  return false;
}

/**
 * Merges low-poly static archive geometry (Arch_*, Prop_shelf_*_books_*, WindowGlass_*)
 * by (material, castShadow, receiveShadow) while preserving uv1 lightmaps, high-poly prop
 * frustum culling, and separate LampBulb_* / ExitSignGlow nodes.
 * Must run AFTER applyCyclesLightmapsToArchive and applyArchiveLightmapBounce.
 */
export function mergeStaticArchiveGeometry(root: THREE.Object3D): StaticMergeStats {
  return mergeStaticMeshesByMaterial(root, isMergeableStaticArchiveMesh);
}

/**
 * Bakes local and world matrices once and disables per-frame matrix recomposition on all
 * static nodes in `root`, skipping any animated nodes listed in `dynamicObjects`.
 */
export function freezeStaticTransforms(
  root: THREE.Object3D,
  dynamicObjects?: ReadonlySet<THREE.Object3D>,
): void {
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (dynamicObjects?.has(obj)) return;
    obj.updateMatrix();
    obj.matrixAutoUpdate = false;
  });
}

/**
 * Patches Three.js MeshStandardMaterials with Cycles HDR multi-bounce night-horror GI lightmaps:
 * - Oppressive horror lightmap scaling (deep midnight shadow corridors so the narrow flashlight
 *   beam becomes your lifeline!)
 * - Darkens & desaturates bright wood/book materials into weathered gothic mahogany & aged leather
 * - SINGLE shared customProgramCacheKey across all lightmapped materials -> ZERO duplicate
 *   shader compilation & ZERO runtime stalls!
 */
export function patchCyclesLightmapMaterial(
  mat: THREE.MeshStandardMaterial,
  lightMap: THREE.Texture,
  lightmapScale: number,
  lowPowerSoftwareGl = false,
): void {
  mat.lightMap = lightMap;
  // Oppressive horror GI level: silhouettes stay barely readable in moonlit rooms while book-stack
  // corridors drop into deep scary shadow until cut by your flashlight beam!
  mat.lightMapIntensity = lightmapScale * Math.PI * 0.44;
  mat.envMapIntensity = mat.name.includes('Parquet') ? 0.34 : mat.name.includes('Brass') ? 0.85 : 0.28;

  // Stain bright blond Poly Haven shelves & colorful toy-like book spines down into dark antique gothic archive patina!
  const hsl = { h: 0, s: 0, l: 0 };
  mat.color.getHSL(hsl);
  if (mat.name.toLowerCase().includes('book') || mat.name.toLowerCase().includes('shelf') || mat.name.toLowerCase().includes('wood')) {
    mat.color.setHSL(hsl.h, hsl.s * 0.48, hsl.l * 0.50);
  } else {
    mat.color.setHSL(hsl.h, hsl.s * 0.62, hsl.l * 0.66);
  }

  for (const tex of [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap]) {
    if (tex) {
      tex.anisotropy = 8;
    }
  }

  if (mat.roughnessMap && mat.roughness > 0.98) {
    mat.roughness = 0.94;
  }

  const prevCompile = mat.onBeforeCompile;
  // CRITICAL: Shared key across all archive materials so WebGL2 compiles ONE program instead of 40!
  mat.customProgramCacheKey = () => (lowPowerSoftwareGl ? 'wv_cycles_horror_lm_v3_sw' : 'wv_cycles_horror_lm_v3');
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);

    if (!lowPowerSoftwareGl) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vArchiveWorldPos;')
        .replace(
          '#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nvArchiveWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;',
        );

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vArchiveWorldPos;')
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          // Subtle damp aged wood/stone floor gloss patches catching the sweeping flashlight beam!
          float dampPatch = smoothstep(0.18, 0.84, sin(vArchiveWorldPos.x * 1.35 + vArchiveWorldPos.z * 0.95) * cos(vArchiveWorldPos.z * 1.65 - vArchiveWorldPos.x * 0.72));
          float lowFloor = 1.0 - smoothstep(0.0, 0.35, vArchiveWorldPos.y);
          roughnessFactor = clamp(roughnessFactor * mix(1.0, 0.58, dampPatch * lowFloor * 0.85), 0.18, 0.98);
          `,
        );
    }

    const needle = '#include <lights_fragment_maps>';
    if (shader.fragmentShader.includes(needle)) {
      const patinaGlsl = lowPowerSoftwareGl
        ? ''
        : `
          // Subtle aged dust-and-grime patina darkening near floor baseboards & upper ceiling corners
          float cornerDark = mix(0.76, 1.0, smoothstep(0.0, 0.45, vArchiveWorldPos.y))
                           * mix(0.82, 1.0, smoothstep(3.9, 3.0, vArchiveWorldPos.y));
          diffuseColor.rgb *= cornerDark;
        `;
      shader.fragmentShader = shader.fragmentShader.replace(
        needle,
        `
        #include <lights_fragment_maps>
        #ifdef USE_LIGHTMAP
          // Zero uniform diffuse IBL so Cycles shadows stay pitch-deep and oppressive
          iblIrradiance = vec3( 0.0 );
          ${patinaGlsl}
          vec3 cyclesDiffuse = lightMapIrradiance * RECIPROCAL_PI;
          float lmLum = dot( cyclesDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) );
          float localVis = clamp( pow( lmLum * 1.15 + 0.025, 0.65 ), 0.03, 1.0 );
          float dotNV_lm = saturate( dot( geometryNormal, geometryViewDir ) );
          float specOcc = computeSpecularOcclusion( dotNV_lm, localVis, material.roughness );
          float metalLift = mix( specOcc, mix( specOcc, 1.0, 0.42 ), material.metalness );
          radiance *= clamp( metalLift * ( 0.45 + 0.55 * clamp( lmLum, 0.0, 1.4 ) ), 0.03, 1.15 );
        #endif
        `,
      );
    }
  };
  mat.needsUpdate = true;
}

export async function loadCyclesLightMaps(
  manifest: ArchiveManifest,
  maxAnisotropy: number,
): Promise<Record<string, THREE.Texture>> {
  const loader = new THREE.TextureLoader();
  const entries = Object.entries(manifest.lightmaps);
  const out: Record<string, THREE.Texture> = {};

  await Promise.all(
    entries.map(async ([name, url]) => {
      const tex = await loader.loadAsync(url);
      tex.flipY = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.channel = 1;
      tex.anisotropy = Math.min(8, maxAnisotropy);
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
      out[name] = tex;
    }),
  );

  return out;
}

export interface PatchedArchiveRefs {
  exitSignMat: THREE.MeshBasicMaterial | null;
  lampBulbs: Array<{ mat: THREE.MeshBasicMaterial; pos: THREE.Vector3 }>;
}

export function applyCyclesLightmapsToArchive(
  root: THREE.Object3D,
  manifest: ArchiveManifest,
  lightmaps: Record<string, THREE.Texture>,
  lowPowerSoftwareGl = false,
): PatchedArchiveRefs {
  const clonedCache = new Map<string, THREE.Material>();
  let sharedWindowGlassMat: THREE.Material | null = null;
  let exitSignMat: THREE.MeshBasicMaterial | null = null;
  const lampBulbs: Array<{ mat: THREE.MeshBasicMaterial; pos: THREE.Vector3 }> = [];

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const name = obj.name;

    // Cold moonlit gothic casement glass panes (single shared material across all 10 panes).
    // All 10 panes sit on the convex exterior perimeter of the room, so renderOrder = -1 guarantees
    // they always blend behind interior transparent effects (mist, motes, cobwebs, shafts) and in
    // front of exterior rain (renderOrder = -2) even after merging into one draw call.
    if (name.startsWith('WindowGlass')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.renderOrder = -1;
      if (!sharedWindowGlassMat) {
        sharedWindowGlassMat = lowPowerSoftwareGl
          ? new THREE.MeshBasicMaterial({
              name: 'WindowGlass',
              color: new THREE.Color(0x233856),
              transparent: true,
              opacity: 0.34,
              depthWrite: false,
            })
          : new THREE.MeshPhysicalMaterial({
              name: 'WindowGlass',
              color: new THREE.Color(0x3a567d),
              emissive: new THREE.Color(0x0c1a36),
              emissiveIntensity: 0.65,
              roughness: 0.12,
              metalness: 0.05,
              transparent: true,
              opacity: 0.34,
              envMapIntensity: 1.0,
              depthWrite: false,
            });
      }
      obj.material = sharedWindowGlassMat;
      return;
    }

    // Flickering antique banker reading lamp bulbs (dim & sputter when monster stalks nearby!)
    if (name.startsWith('LampBulb_')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.4, 1.55, 0.68),
      });
      obj.material = mat;
      const wp = new THREE.Vector3();
      obj.getWorldPosition(wp);
      lampBulbs.push({ mat, pos: wp });
      return;
    }

    // Exit Sign Glow Panel (eerie red emergency glow -> green when unlocked!)
    if (name.includes('ExitSignGlow')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      exitSignMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.8, 0.25, 0.14),
      });
      obj.material = exitSignMat;
      return;
    }

    obj.castShadow = !isNonShadowCastingArchiveSlab(name);
    obj.receiveShadow = true;

    let atlasName = manifest.meshAtlasMap[name];
    if (!atlasName) {
      const base = name.replace(/_\d+$/, '');
      atlasName = manifest.meshAtlasMap[base];
    }
    if (!atlasName && obj.parent) {
      atlasName = manifest.meshAtlasMap[obj.parent.name];
    }

    const lmTex = atlasName ? lightmaps[atlasName] : undefined;
    if (!lmTex || !obj.geometry.attributes.uv1) {
      if (lowPowerSoftwareGl) {
        const toSwMat = (m: THREE.Material): THREE.Material => {
          if (!(m instanceof THREE.MeshStandardMaterial)) return m;
          const key = `sw_nolm::${m.uuid}`;
          const cached = clonedCache.get(key);
          if (cached) return cached;
          const lm = new THREE.MeshLambertMaterial({
            name: m.name,
            color: m.color.clone(),
            map: m.map,
            emissive: m.emissive.clone(),
            emissiveIntensity: m.emissiveIntensity,
            side: isWatertightArchiveMaterial(m.name) ? THREE.FrontSide : m.side,
          });
          clonedCache.set(key, lm);
          return lm;
        };
        obj.material = Array.isArray(obj.material) ? obj.material.map(toSwMat) : toSwMat(obj.material);
      } else {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial) {
            m.envMapIntensity = 0.35;
            if (isWatertightArchiveMaterial(m.name)) {
              m.side = THREE.FrontSide;
            }
          }
        }
      }
      return;
    }

    const applyMat = (srcMat: THREE.Material): THREE.Material => {
      if (!(srcMat instanceof THREE.MeshStandardMaterial)) return srcMat;
      const cacheKey = `${srcMat.uuid}::${atlasName}`;
      const existing = clonedCache.get(cacheKey);
      if (existing) return existing;

      if (lowPowerSoftwareGl) {
        // Software CPU rasterizers use lightweight Lambert + Cycles baked lightmaps (~2 shaders instead of ~20 GGX PBR programs!)
        const col = srcMat.color.clone();
        const hsl = { h: 0, s: 0, l: 0 };
        col.getHSL(hsl);
        const lowName = srcMat.name.toLowerCase();
        if (lowName.includes('book') || lowName.includes('shelf') || lowName.includes('wood')) {
          col.setHSL(hsl.h, hsl.s * 0.48, hsl.l * 0.50);
        } else {
          col.setHSL(hsl.h, hsl.s * 0.62, hsl.l * 0.66);
        }
        const swMat = new THREE.MeshLambertMaterial({
          name: srcMat.name,
          color: col,
          map: srcMat.map,
          lightMap: lmTex,
          lightMapIntensity: manifest.lightmapScale * Math.PI * 0.44,
          side: isWatertightArchiveMaterial(srcMat.name) ? THREE.FrontSide : srcMat.side,
        });
        clonedCache.set(cacheKey, swMat);
        return swMat;
      }

      const mat = srcMat.clone();
      if (isWatertightArchiveMaterial(srcMat.name)) {
        mat.side = THREE.FrontSide;
      }
      patchCyclesLightmapMaterial(mat, lmTex, manifest.lightmapScale, false);
      clonedCache.set(cacheKey, mat);
      return mat;
    };

    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map(applyMat);
    } else {
      obj.material = applyMat(obj.material);
    }
  });

  return { exitSignMat, lampBulbs };
}
