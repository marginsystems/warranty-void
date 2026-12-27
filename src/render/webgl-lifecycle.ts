import * as THREE from 'three';

export interface RenderLoopControllerOptions {
  readonly onFrame: (now: number) => void;
  readonly onResetClock?: () => void;
  readonly onSuspendAudio?: () => void;
  readonly onResumeAudio?: () => void;
  readonly onContextLost?: () => void;
  readonly onContextRestored?: () => void;
  readonly onDispose?: () => void;
  readonly requestFrame?: (cb: (now: number) => void) => number;
  readonly cancelFrame?: (id: number) => void;
  readonly isDocumentHidden?: () => boolean;
}

export interface RenderLoopController {
  start(): boolean;
  handleVisibilityChange(hidden?: boolean): void;
  handleContextLost(event?: { preventDefault?: () => void }): void;
  handleContextRestored(): void;
  handlePageHide(event?: { persisted?: boolean }): void;
  disposeAll(): void;
  isDisposed(): boolean;
  isContextLost(): boolean;
  hasPendingFrame(): boolean;
  getRafId(): number | null;
}

/**
 * Single-RAF render loop coordinator with hidden-tab pause, WebGL context-loss recovery,
 * and idempotent teardown. Guarantees at most one RAF callback is ever queued at a time.
 */
export function createRenderLoopController(
  options: RenderLoopControllerOptions,
): RenderLoopController {
  const requestFrame =
    options.requestFrame ?? ((cb: (now: number) => void) => requestAnimationFrame(cb));
  const cancelFrame = options.cancelFrame ?? ((id: number) => cancelAnimationFrame(id));
  const isDocumentHidden =
    options.isDocumentHidden ?? (() => typeof document !== 'undefined' && Boolean(document.hidden));

  let rafId: number | null = null;
  let contextLost = false;
  let disposed = false;
  let started = false;

  const cancelPending = (): void => {
    if (rafId !== null) {
      cancelFrame(rafId);
      rafId = null;
    }
  };

  const canRun = (): boolean => !disposed && !contextLost && !isDocumentHidden();

  const handleFrame = (now: number): void => {
    rafId = null;
    if (!canRun()) return;
    options.onFrame(now);
    if (canRun() && rafId === null) {
      rafId = requestFrame(handleFrame);
    }
  };

  const schedule = (): boolean => {
    if (!started || !canRun() || rafId !== null) return false;
    rafId = requestFrame(handleFrame);
    return true;
  };

  const disposeAll = (): void => {
    if (disposed) return;
    disposed = true;
    cancelPending();
    options.onDispose?.();
  };

  return {
    start(): boolean {
      if (disposed) return false;
      started = true;
      return schedule();
    },

    handleVisibilityChange(hidden?: boolean): void {
      if (disposed) return;
      const isHidden = hidden ?? isDocumentHidden();
      if (isHidden) {
        cancelPending();
        options.onSuspendAudio?.();
        return;
      }
      options.onResumeAudio?.();
      if (!contextLost && started) {
        options.onResetClock?.();
        schedule();
      }
    },

    handleContextLost(event?: { preventDefault?: () => void }): void {
      event?.preventDefault?.();
      if (disposed) return;
      contextLost = true;
      cancelPending();
      options.onContextLost?.();
    },

    handleContextRestored(): void {
      if (disposed) return;
      contextLost = false;
      options.onContextRestored?.();
      if (!isDocumentHidden() && started) {
        options.onResetClock?.();
        schedule();
      }
    },

    handlePageHide(event?: { persisted?: boolean }): void {
      if (event?.persisted) return;
      disposeAll();
    },

    disposeAll,

    isDisposed(): boolean {
      return disposed;
    },

    isContextLost(): boolean {
      return contextLost;
    },

    hasPendingFrame(): boolean {
      return rafId !== null;
    },

    getRafId(): number | null {
      return rafId;
    },
  };
}

export interface SceneDisposalStats {
  readonly geometries: number;
  readonly materials: number;
  readonly textures: number;
  readonly lights: number;
}

/**
 * Traverses a Three.js scene graph, deduplicating and disposing every geometry,
 * material, texture (including ShaderMaterial uniform textures, SpotLight gobos,
 * and scene environment/background textures), light shadow maps, and InstancedMesh.
 */
export function disposeSceneResources(root: THREE.Object3D): SceneDisposalStats {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const lights = new Set<THREE.Light>();
  const instancedMeshes = new Set<THREE.InstancedMesh>();

  const collectTexture = (value: unknown): void => {
    if (value instanceof THREE.Texture) {
      textures.add(value);
    }
  };

  const collectMaterial = (mat: THREE.Material): void => {
    if (materials.has(mat)) return;
    materials.add(mat);
    for (const value of Object.values(mat)) {
      collectTexture(value);
    }
    if (mat instanceof THREE.ShaderMaterial && mat.uniforms) {
      for (const uniform of Object.values(mat.uniforms)) {
        if (uniform && typeof uniform === 'object' && 'value' in uniform) {
          const val = (uniform as { value: unknown }).value;
          if (Array.isArray(val)) {
            for (const item of val) collectTexture(item);
          } else {
            collectTexture(val);
          }
        }
      }
    }
  };

  root.traverse((obj) => {
    if (obj instanceof THREE.Light) {
      lights.add(obj);
      if (obj instanceof THREE.SpotLight) {
        collectTexture(obj.map);
      }
    }
    const maybeGeo = (obj as { geometry?: unknown }).geometry;
    if (maybeGeo instanceof THREE.BufferGeometry) {
      geometries.add(maybeGeo);
    }
    const maybeMat = (obj as { material?: unknown }).material;
    if (Array.isArray(maybeMat)) {
      for (const mat of maybeMat) {
        if (mat instanceof THREE.Material) collectMaterial(mat);
      }
    } else if (maybeMat instanceof THREE.Material) {
      collectMaterial(maybeMat);
    }
    if (obj instanceof THREE.InstancedMesh) {
      instancedMeshes.add(obj);
    }
  });

  if (root instanceof THREE.Scene) {
    collectTexture(root.environment);
    collectTexture(root.background);
  }

  for (const tex of textures) {
    tex.dispose();
  }
  for (const mat of materials) {
    mat.dispose();
  }
  for (const geo of geometries) {
    geo.dispose();
  }
  for (const light of lights) {
    light.dispose();
  }
  for (const inst of instancedMeshes) {
    inst.dispose();
  }

  if (root instanceof THREE.Scene) {
    if (root.environment instanceof THREE.Texture) {
      root.environment = null;
    }
    if (root.background instanceof THREE.Texture) {
      root.background = null;
    }
  }

  return {
    geometries: geometries.size,
    materials: materials.size,
    textures: textures.size,
    lights: lights.size,
  };
}

export interface DisposableRendererLike {
  dispose?: () => void;
  getContext?: () => { getExtension?: (name: string) => unknown } | null | undefined;
}

/**
 * Safely disposes the Three.js WebGLRenderer and releases the underlying WebGL context.
 */
export function disposeRendererAndContext(renderer: DisposableRendererLike): void {
  try {
    renderer.dispose?.();
    (
      renderer.getContext?.()?.getExtension?.('WEBGL_lose_context') as
        | { loseContext?: () => void }
        | null
        | undefined
    )?.loseContext?.();
  } catch {
    // Context may already be lost or unavailable during teardown
  }
}
