export const PHONE_PIXEL_RATIO_CAP = 1.25;
export const DESKTOP_PIXEL_RATIO_CAP = 2;
export const SOFTWARE_GL_PIXEL_RATIO = 0.5;

export const PHONE_SHADOW_MAP_SIZE = 512;
export const DESKTOP_SHADOW_MAP_SIZE = 1024;

export const PHONE_VIEWPORT_MAX_SHORT_SIDE = 540;
export const PHONE_VIEWPORT_MAX_LONG_SIDE = 1024;

export const PORTRAIT_FOV_MAX = 84;
export const FOV_UPDATE_EPSILON = 1e-4;

export interface MediaQueryLike {
  readonly matches: boolean;
}

export interface PointerEnv {
  readonly matchMedia?: ((query: string) => MediaQueryLike) | undefined;
  readonly maxTouchPoints?: number | undefined;
}

export interface MobileTierEnv extends PointerEnv {
  readonly innerWidth?: number | undefined;
  readonly innerHeight?: number | undefined;
  readonly devicePixelRatio?: number | undefined;
}

export interface RenderResolution {
  readonly width: number;
  readonly height: number;
}

export interface MobileRenderTier {
  readonly isPhone: boolean;
  readonly pixelRatio: number;
  readonly shadowMapSize: number;
}

function getDefaultMatchMedia(): ((query: string) => MediaQueryLike) | undefined {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return (query: string) => window.matchMedia(query);
  }
  return undefined;
}

function getDefaultMaxTouchPoints(): number {
  if (typeof navigator !== 'undefined' && typeof navigator.maxTouchPoints === 'number') {
    return navigator.maxTouchPoints;
  }
  return 0;
}

/**
 * Detects whether the primary pointer is coarse (touch-first phone/tablet).
 * Respects fine-pointer desktop touchscreens so mouse-driven laptops stay on desktop tier.
 */
export function isCoarsePointer(env?: PointerEnv): boolean {
  const matchMedia = env && 'matchMedia' in env ? env.matchMedia : getDefaultMatchMedia();
  if (typeof matchMedia === 'function') {
    if (matchMedia('(pointer: coarse)').matches) return true;
    if (matchMedia('(pointer: fine)').matches) return false;
  }
  const maxTouchPoints = env && 'maxTouchPoints' in env ? (env.maxTouchPoints ?? 0) : getDefaultMaxTouchPoints();
  return Number.isFinite(maxTouchPoints) && maxTouchPoints > 0;
}

/**
 * Pure phone viewport check supporting both portrait and landscape phone orientations.
 * When `coarsePointer` is explicitly `false`, narrow desktop browser windows return `false`.
 */
export function isPhoneViewport(width: number, height: number, coarsePointer?: boolean): boolean {
  if (coarsePointer === false) return false;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return false;
  }
  const shortSide = Math.min(width, height);
  const longSide = Math.max(width, height);
  return shortSide <= PHONE_VIEWPORT_MAX_SHORT_SIDE && longSide <= PHONE_VIEWPORT_MAX_LONG_SIDE;
}

/**
 * Combines coarse-pointer detection and phone viewport bounds.
 */
export function detectIsPhone(env?: MobileTierEnv): boolean {
  const width =
    env && 'innerWidth' in env
      ? (env.innerWidth ?? 0)
      : typeof window !== 'undefined'
        ? window.innerWidth
        : 0;
  const height =
    env && 'innerHeight' in env
      ? (env.innerHeight ?? 0)
      : typeof window !== 'undefined'
        ? window.innerHeight
        : 0;
  return isPhoneViewport(width, height, isCoarsePointer(env));
}

/**
 * Computes the effective renderer pixel ratio:
 * - 0.5 on CPU software WebGL rasterizers
 * - capped at 1.25 on phones
 * - capped at 2 on desktop
 */
export function getTargetPixelRatio(
  devicePixelRatio: number,
  isPhone: boolean,
  isSoftwareGl = false,
): number {
  if (isSoftwareGl) return SOFTWARE_GL_PIXEL_RATIO;
  const safeDpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const cap = isPhone ? PHONE_PIXEL_RATIO_CAP : DESKTOP_PIXEL_RATIO_CAP;
  return Math.min(safeDpr, cap);
}

/**
 * Returns the flashlight shadow map size: 512 on phones, 1024 on desktop.
 */
export function getShadowMapSize(isPhone: boolean): number {
  return isPhone ? PHONE_SHADOW_MAP_SIZE : DESKTOP_SHADOW_MAP_SIZE;
}

/**
 * Computes UnrealBloomPass working resolution:
 * - half dimensions on phones
 * - full dimensions on desktop
 * - clamped to a minimum of 2x2 so bloom mip chains never hit 0px
 */
export function getBloomResolution(
  width: number,
  height: number,
  pixelRatio: number,
  isPhone: boolean,
): RenderResolution {
  const safeW = Number.isFinite(width) && width > 0 ? width : 2;
  const safeH = Number.isFinite(height) && height > 0 ? height : 2;
  const safePr = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  const scale = isPhone ? 0.5 : 1;
  return {
    width: Math.max(2, Math.floor(safeW * safePr * scale)),
    height: Math.max(2, Math.floor(safeH * safePr * scale)),
  };
}

/**
 * Resolves the complete render tier snapshot at boot.
 */
export function resolveMobileRenderTier(
  isSoftwareGl = false,
  env?: MobileTierEnv,
): MobileRenderTier {
  const isPhone = detectIsPhone(env);
  const rawDpr =
    env && 'devicePixelRatio' in env
      ? (env.devicePixelRatio ?? 1)
      : typeof window !== 'undefined'
        ? window.devicePixelRatio || 1
        : 1;
  return {
    isPhone,
    pixelRatio: getTargetPixelRatio(rawDpr, isPhone, isSoftwareGl),
    shadowMapSize: getShadowMapSize(isPhone),
  };
}

/**
 * Computes portrait-scaled vertical FOV (degrees):
 * - Returns `baseFov` unchanged when `aspect >= 1` or when aspect/baseFov are non-finite/non-positive.
 * - Smoothly widens vertical FOV when `aspect < 1` (capped at `PORTRAIT_FOV_MAX` = 84 degrees)
 *   to preserve comfortable horizontal sightlines on upright phones.
 */
export function portraitFov(baseFov: number, aspect: number): number {
  if (!Number.isFinite(baseFov) || baseFov <= 0) return baseFov;
  if (!Number.isFinite(aspect) || aspect <= 0 || aspect >= 1) return baseFov;
  const halfRad = (baseFov * Math.PI) / 360;
  const widened = (2 * Math.atan(Math.tan(halfRad) / Math.sqrt(aspect)) * 180) / Math.PI;
  return Math.min(PORTRAIT_FOV_MAX, Math.max(baseFov, widened));
}

export interface PerspectiveCameraLike {
  fov: number;
  updateProjectionMatrix(): void;
}

/**
 * Updates `camera.fov` and calls `camera.updateProjectionMatrix()` only when the
 * new FOV differs from `camera.fov` by more than `epsilon` (default `1e-4`).
 */
export function setCameraFovIfChanged(
  camera: PerspectiveCameraLike,
  nextFov: number,
  epsilon = FOV_UPDATE_EPSILON,
): boolean {
  if (!Number.isFinite(nextFov) || Math.abs(camera.fov - nextFov) <= epsilon) {
    return false;
  }
  camera.fov = nextFov;
  camera.updateProjectionMatrix();
  return true;
}
