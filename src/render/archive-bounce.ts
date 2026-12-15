import * as THREE from 'three';
import {
  createBounceArrival,
  type BounceScene,
  type BounceStats,
} from '../three-kit/bounce-light/index.ts';
import {
  clearBounceVolume,
  createBounceUniforms,
  installBounceVolume,
  patchStandardMaterial,
  setBounceStrength,
  setBounceWetness,
  type BounceGpuVolume,
  type BounceUniforms,
} from '../three-kit/bounce-light/three-adapter.ts';
import {
  bakeBounceLightAsync,
  type BounceBakeAsyncOptions,
} from '../three-kit/bounce-light/worker-client.ts';

export const ARCHIVE_BOUNCE_CONFIG = {
  arrivalSeconds: 0.65,
  // Unbaked dynamic/procedural PBR meshes (monsters, viewmodels, hero wall, endcaps, props, confetti)
  dynamic: {
    diffuseGain: 2.05,
    ambientFloor: 0.11,
    specularGain: 0.88,
    wetSpecularBoost: 1.3,
    wetRoadSheen: 0.0,
    clearcoatGain: 0.6,
    wetness: 0.2,
  },
  // Cycles-lightmapped archive.glb surfaces: specular-only (zero diffuse gain so Cycles shadows stay pitch-deep)
  lightmapped: {
    diffuseGain: 0.0,
    ambientFloor: 0.0,
    specularGain: 0.62,
    wetSpecularBoost: 1.35,
    wetRoadSheen: 0.36,
    clearcoatGain: 0.38,
    wetness: 0.38,
  },
} as const;

export const ARCHIVE_BOUNCE_UNIFORMS: BounceUniforms = createBounceUniforms({
  diffuseGain: ARCHIVE_BOUNCE_CONFIG.dynamic.diffuseGain,
  ambientFloor: ARCHIVE_BOUNCE_CONFIG.dynamic.ambientFloor,
  specularGain: ARCHIVE_BOUNCE_CONFIG.dynamic.specularGain,
  wetSpecularBoost: ARCHIVE_BOUNCE_CONFIG.dynamic.wetSpecularBoost,
  wetRoadSheen: ARCHIVE_BOUNCE_CONFIG.dynamic.wetRoadSheen,
  clearcoatGain: ARCHIVE_BOUNCE_CONFIG.dynamic.clearcoatGain,
});

export const ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS: BounceUniforms = createBounceUniforms({
  diffuseGain: ARCHIVE_BOUNCE_CONFIG.lightmapped.diffuseGain,
  ambientFloor: ARCHIVE_BOUNCE_CONFIG.lightmapped.ambientFloor,
  specularGain: ARCHIVE_BOUNCE_CONFIG.lightmapped.specularGain,
  wetSpecularBoost: ARCHIVE_BOUNCE_CONFIG.lightmapped.wetSpecularBoost,
  wetRoadSheen: ARCHIVE_BOUNCE_CONFIG.lightmapped.wetRoadSheen,
  clearcoatGain: ARCHIVE_BOUNCE_CONFIG.lightmapped.clearcoatGain,
});

function syncSharedVolumeUniforms(target: BounceUniforms, source: BounceUniforms): void {
  target.uBounceIrradiance.value = source.uBounceIrradiance.value;
  target.uBounceDirection.value = source.uBounceDirection.value;
  target.uBouncePages.value = source.uBouncePages.value;
  target.uBounceGround.value = source.uBounceGround.value;
  target.uBouncePageGrid.value.copy(source.uBouncePageGrid.value);
  target.uBounceAtlas.value.copy(source.uBounceAtlas.value);
  target.uBounceParams.value.copy(source.uBounceParams.value);
  target.uBounceHeights.value.copy(source.uBounceHeights.value);
  target.uBounceFadeGains.value.x = source.uBounceFadeGains.value.x;
  target.uBounceFadeGains.value.y = source.uBounceFadeGains.value.y;
  target.uBounceGroundArea.value.copy(source.uBounceGroundArea.value);
  target.uBounceGroundScale.value.copy(source.uBounceGroundScale.value);
  target.uBounceGroundOn.value = source.uBounceGroundOn.value;
  target.uBounceStrength.value = source.uBounceStrength.value;
}

function setAllArchiveStrength(strength: number): void {
  setBounceStrength(ARCHIVE_BOUNCE_UNIFORMS, strength);
  setBounceStrength(ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS, strength);
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function patchArchiveDynamicBounceMaterial(
  material: THREE.MeshStandardMaterial,
): THREE.MeshStandardMaterial {
  const prevCompile = material.onBeforeCompile;
  patchStandardMaterial(material, ARCHIVE_BOUNCE_UNIFORMS);
  if (material.onBeforeCompile !== prevCompile) {
    material.needsUpdate = true;
  }
  return material;
}

export function patchArchiveLightmapBounceMaterial(
  material: THREE.MeshStandardMaterial,
): THREE.MeshStandardMaterial {
  const prevCompile = material.onBeforeCompile;
  patchStandardMaterial(material, ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS);
  if (material.onBeforeCompile !== prevCompile) {
    material.needsUpdate = true;
  }
  return material;
}

export interface ApplyArchiveBounceOptions {
  readonly excludeNames?: readonly string[];
}

export function applyArchiveDynamicBounce(
  root: THREE.Object3D,
  options?: ApplyArchiveBounceOptions,
): void {
  const excludes = options?.excludeNames ?? [];
  root.traverse((obj: THREE.Object3D): void => {
    if (!(obj instanceof THREE.Mesh)) return;
    const held: unknown = obj.material;
    const mats: readonly unknown[] = Array.isArray(held) ? held : [held];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      if (excludes.length > 0 && excludes.some((tag) => mat.name.includes(tag))) continue;
      patchArchiveDynamicBounceMaterial(mat);
    }
  });
}

export function applyArchiveLightmapBounce(root: THREE.Object3D): void {
  root.traverse((obj: THREE.Object3D): void => {
    if (!(obj instanceof THREE.Mesh)) return;
    const name = obj.name;
    if (name.startsWith('WindowGlass') || name.startsWith('LampBulb_') || name.includes('ExitSignGlow')) {
      return;
    }
    const held: unknown = obj.material;
    const mats: readonly unknown[] = Array.isArray(held) ? held : [held];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      if (mat.lightMap !== null) {
        patchArchiveLightmapBounceMaterial(mat);
      } else {
        patchArchiveDynamicBounceMaterial(mat);
      }
    }
  });
}

export interface ArchiveBounceStats extends BounceStats {
  readonly strength: number;
  readonly lightmapStrength: number;
  readonly enabled: boolean;
  readonly blackoutFactor: number;
}

export interface ArchiveBounceController {
  readonly ready: Promise<BounceStats | null>;
  update(timeSec: number, blackoutFactor?: number): void;
  setEnabled(on: boolean): void;
  setBlackoutFactor(factor: number): void;
  stats(): ArchiveBounceStats | null;
  dispose(): void;
}

let activeOwner: symbol | null = null;
let activeGpu: BounceGpuVolume | null = null;

export function createArchiveBounceController(
  scene: BounceScene,
  options?: Pick<BounceBakeAsyncOptions, 'useWorker' | 'createWorker'>,
): ArchiveBounceController {
  const owner = Symbol('archive-bounce');
  activeOwner = owner;
  clearBounceVolume(ARCHIVE_BOUNCE_UNIFORMS, activeGpu);
  clearBounceVolume(ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS, null);
  activeGpu = null;

  const abort = new AbortController();
  const arrival = createBounceArrival({ seconds: ARCHIVE_BOUNCE_CONFIG.arrivalSeconds });
  const token = arrival.begin();
  let installedStats: BounceStats | null = null;
  let disposed = false;
  let enabled = true;
  let blackoutFactor = 1.0;

  const applyEffectiveStrength = (): void => {
    if (!enabled || !arrival.isReady()) {
      setAllArchiveStrength(0);
      return;
    }
    setAllArchiveStrength(arrival.currentStrength() * blackoutFactor);
  };

  const ready: Promise<BounceStats | null> = bakeBounceLightAsync(scene, {
    signal: abort.signal,
    ...(options?.useWorker === undefined ? {} : { useWorker: options.useWorker }),
    ...(options?.createWorker === undefined ? {} : { createWorker: options.createWorker }),
  })
    .then((volume): BounceStats | null => {
      if (disposed || activeOwner !== owner || volume === null) return null;
      activeGpu = installBounceVolume(ARCHIVE_BOUNCE_UNIFORMS, volume, activeGpu);
      syncSharedVolumeUniforms(ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS, ARCHIVE_BOUNCE_UNIFORMS);
      setBounceWetness(ARCHIVE_BOUNCE_UNIFORMS, ARCHIVE_BOUNCE_CONFIG.dynamic.wetness);
      setBounceWetness(ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS, ARCHIVE_BOUNCE_CONFIG.lightmapped.wetness);
      arrival.markReady(token);
      installedStats = volume.stats;
      return volume.stats;
    })
    .catch((): null => null);

  return {
    ready,
    update(timeSec: number, nextBlackout?: number): void {
      if (nextBlackout !== undefined) {
        blackoutFactor = clamp01(nextBlackout);
      }
      if (disposed || activeOwner !== owner || !arrival.isReady()) return;
      arrival.update(1, timeSec);
      applyEffectiveStrength();
    },
    setEnabled(on: boolean): void {
      enabled = on;
      if (disposed || activeOwner !== owner) return;
      applyEffectiveStrength();
    },
    setBlackoutFactor(factor: number): void {
      blackoutFactor = clamp01(factor);
      if (disposed || activeOwner !== owner) return;
      applyEffectiveStrength();
    },
    stats(): ArchiveBounceStats | null {
      if (installedStats === null) return null;
      return {
        ...installedStats,
        strength: ARCHIVE_BOUNCE_UNIFORMS.uBounceStrength.value,
        lightmapStrength: ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS.uBounceStrength.value,
        enabled,
        blackoutFactor,
      };
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      abort.abort();
      arrival.reset();
      if (activeOwner !== owner) return;
      activeOwner = null;
      clearBounceVolume(ARCHIVE_BOUNCE_UNIFORMS, activeGpu);
      clearBounceVolume(ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS, null);
      activeGpu = null;
      installedStats = null;
    },
  };
}
