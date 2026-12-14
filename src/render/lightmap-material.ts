import * as THREE from 'three';
import type { ArchiveManifest } from '../sim/types.ts';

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
  let exitSignMat: THREE.MeshBasicMaterial | null = null;
  const lampBulbs: Array<{ mat: THREE.MeshBasicMaterial; pos: THREE.Vector3 }> = [];

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const name = obj.name;

    // Cold moonlit gothic casement glass panes
    if (name.startsWith('WindowGlass')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.material = lowPowerSoftwareGl
        ? new THREE.MeshBasicMaterial({
            color: new THREE.Color(0x233856),
            transparent: true,
            opacity: 0.34,
            depthWrite: false,
          })
        : new THREE.MeshPhysicalMaterial({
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
      if (lowPowerSoftwareGl) {
        const toSwMat = (m: THREE.Material): THREE.Material => {
          if (!(m instanceof THREE.MeshStandardMaterial)) return m;
          const key = `sw_nolm::${m.uuid}`;
          const cached = clonedCache.get(key);
          if (cached) return cached;
          const lm = new THREE.MeshLambertMaterial({
            color: m.color.clone(),
            map: m.map,
            emissive: m.emissive.clone(),
            emissiveIntensity: m.emissiveIntensity,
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
          color: col,
          map: srcMat.map,
          lightMap: lmTex,
          lightMapIntensity: manifest.lightmapScale * Math.PI * 0.44,
        });
        clonedCache.set(cacheKey, swMat);
        return swMat;
      }

      const mat = srcMat.clone();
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
