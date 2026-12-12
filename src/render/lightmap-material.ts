import * as THREE from 'three';
import type { ArchiveManifest } from '../sim/types.ts';

/**
 * Patches Three.js MeshStandardMaterials with Cycles HDR multi-bounce night-horror GI lightmaps:
 * - Zeroes uniform diffuse IBL so deep shadows stay atmospheric and moody (never washed out).
 * - Preserves live real-time Flashlight SpotLight + Fuse PointLights + indoor specular reflections
 *   with Frostbite specular occlusion grounded by local baked irradiance.
 */
export function patchCyclesLightmapMaterial(
  mat: THREE.MeshStandardMaterial,
  lightMap: THREE.Texture,
  lightmapScale: number,
): void {
  // Cycles DIFFUSE pass stores (irradiance / PI); Three.js divides lightMap by PI.
  // Scale cleanly so moonlight blue bounce & warm amber reading pools remain legible in dark corridors!
  mat.lightMap = lightMap;
  mat.lightMapIntensity = lightmapScale * Math.PI * 1.48;
  mat.envMapIntensity = mat.name.includes('Parquet') ? 0.55 : mat.name.includes('Brass') ? 1.15 : 0.72;

  for (const tex of [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap]) {
    if (tex) {
      tex.anisotropy = 8;
    }
  }

  if (mat.roughnessMap && mat.roughness > 0.98) {
    mat.roughness = 0.94;
  }

  const prevCompile = mat.onBeforeCompile;
  mat.customProgramCacheKey = () => `wv_cycles_lm_v1_${mat.name}`;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);

    const needle = '#include <lights_fragment_maps>';
    if (shader.fragmentShader.includes(needle)) {
      shader.fragmentShader = shader.fragmentShader.replace(
        needle,
        `
        #include <lights_fragment_maps>
        #ifdef USE_LIGHTMAP
          // Zero uniform diffuse IBL so Cycles baked moonlight + warm lamps drive all static GI,
          // while dynamic Three.js flashlight SpotLight adds cleanly in direct lighting!
          iblIrradiance = vec3( 0.0 );

          vec3 cyclesDiffuse = lightMapIrradiance * RECIPROCAL_PI;
          float lmLum = dot( cyclesDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) );
          float localVis = clamp( pow( lmLum * 1.35 + 0.06, 0.55 ), 0.08, 1.0 );
          float dotNV_lm = saturate( dot( geometryNormal, geometryViewDir ) );
          float specOcc = computeSpecularOcclusion( dotNV_lm, localVis, material.roughness );
          float metalLift = mix( specOcc, mix( specOcc, 1.0, 0.50 ), material.metalness );
          radiance *= clamp( metalLift * ( 0.65 + 0.55 * clamp( lmLum, 0.0, 1.5 ) ), 0.06, 1.30 );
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
      // Blender save_render writes top-down; glTF flips V -> flipY = false aligns 1:1
      tex.flipY = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.channel = 1; // TEXCOORD_1 (UVMap_LM)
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
}

export function applyCyclesLightmapsToArchive(
  root: THREE.Object3D,
  manifest: ArchiveManifest,
  lightmaps: Record<string, THREE.Texture>,
): PatchedArchiveRefs {
  const clonedCache = new Map<string, THREE.Material>();
  let exitSignMat: THREE.MeshBasicMaterial | null = null;

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const name = obj.name;

    // Moonlit gothic casement glass panes
    if (name.startsWith('WindowGlass')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.material = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0x6e98cf),
        emissive: new THREE.Color(0x1e3866),
        emissiveIntensity: 0.75,
        roughness: 0.08,
        metalness: 0.05,
        transparent: true,
        opacity: 0.28,
        envMapIntensity: 1.5,
        depthWrite: false,
      });
      return;
    }

    // Glowing banker's reading lamp bulbs (triggers selective bloom!)
    if (name.startsWith('LampBulb_')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.material = new THREE.MeshBasicMaterial({
        color: new THREE.Color(3.4, 2.3, 1.05),
      });
      return;
    }

    // Exit Sign Glow Panel (transitions red -> green when shutter unlocks!)
    if (name.includes('ExitSignGlow')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      exitSignMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(3.2, 0.35, 0.2),
      });
      obj.material = exitSignMat;
      return;
    }

    obj.castShadow = true;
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
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial) {
          m.envMapIntensity = 0.75;
        }
      }
      return;
    }

    const applyMat = (srcMat: THREE.Material): THREE.Material => {
      if (!(srcMat instanceof THREE.MeshStandardMaterial)) return srcMat;
      const cacheKey = `${srcMat.uuid}::${atlasName}`;
      const existing = clonedCache.get(cacheKey);
      if (existing) return existing;

      const mat = srcMat.clone();
      patchCyclesLightmapMaterial(mat, lmTex, manifest.lightmapScale);
      clonedCache.set(cacheKey, mat);
      return mat;
    };

    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map(applyMat);
    } else {
      obj.material = applyMat(obj.material);
    }
  });

  return { exitSignMat };
}
