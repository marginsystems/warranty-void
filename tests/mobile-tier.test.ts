import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  DESKTOP_PIXEL_RATIO_CAP,
  DESKTOP_SHADOW_MAP_SIZE,
  PHONE_PIXEL_RATIO_CAP,
  PHONE_SHADOW_MAP_SIZE,
  SOFTWARE_GL_PIXEL_RATIO,
  detectIsPhone,
  getBloomResolution,
  getShadowMapSize,
  getTargetPixelRatio,
  isCoarsePointer,
  isPhoneViewport,
  resolveMobileRenderTier,
} from '../src/render/mobile-tier.ts';
import {
  applyPhoneSmaaRenderTargetType,
  createHorrorPostPipeline,
} from '../src/render/post-pipeline.ts';

function withMockImage<T>(fn: () => T): T {
  const g = globalThis as unknown as { Image?: unknown };
  const prevImage = g.Image;
  g.Image = class MockImage {
    src = '';
    onload: (() => void) | null = null;
  };
  try {
    return fn();
  } finally {
    if (prevImage === undefined) {
      delete g.Image;
    } else {
      g.Image = prevImage;
    }
  }
}

function createStubRenderer(width: number, height: number, pixelRatio: number): THREE.WebGLRenderer {
  return {
    getSize(target: THREE.Vector2): THREE.Vector2 {
      return target.set(width, height);
    },
    getPixelRatio(): number {
      return pixelRatio;
    },
    setRenderTarget(): void {},
    getRenderTarget(): null {
      return null;
    },
  } as unknown as THREE.WebGLRenderer;
}

test('isCoarsePointer distinguishes phones, fine-pointer touch laptops, and desktop mice', () => {
  // Touch-first phone
  assert.equal(
    isCoarsePointer({
      matchMedia: (q) => ({ matches: q === '(pointer: coarse)' }),
      maxTouchPoints: 5,
    }),
    true,
  );

  // Fine-pointer touchscreen laptop (e.g. Surface/Chromebook with mouse/trackpad) stays desktop
  assert.equal(
    isCoarsePointer({
      matchMedia: (q) => ({ matches: q === '(pointer: fine)' }),
      maxTouchPoints: 10,
    }),
    false,
  );

  // Desktop without touch
  assert.equal(
    isCoarsePointer({
      matchMedia: (q) => ({ matches: q === '(pointer: fine)' }),
      maxTouchPoints: 0,
    }),
    false,
  );

  // Fallback when matchMedia is unavailable
  assert.equal(isCoarsePointer({ matchMedia: undefined, maxTouchPoints: 5 }), true);
  assert.equal(isCoarsePointer({ matchMedia: undefined, maxTouchPoints: 0 }), false);
});

test('isPhoneViewport and detectIsPhone cover portrait/landscape phones while excluding tablets and desktops', () => {
  // Portrait and landscape phones
  assert.equal(isPhoneViewport(390, 844, true), true);
  assert.equal(isPhoneViewport(844, 390, true), true);
  assert.equal(isPhoneViewport(430, 932, true), true);
  assert.equal(isPhoneViewport(932, 430, true), true);

  // Narrow desktop window with fine mouse pointer is NOT a phone
  assert.equal(isPhoneViewport(390, 844, false), false);

  // Tablets and desktop viewports are NOT phones even with touch
  assert.equal(isPhoneViewport(744, 1133, true), false);
  assert.equal(isPhoneViewport(1024, 768, true), false);
  assert.equal(isPhoneViewport(1280, 720, false), false);

  // Invalid or collapsed dimensions
  assert.equal(isPhoneViewport(0, 844, true), false);
  assert.equal(isPhoneViewport(390, -10, true), false);
  assert.equal(isPhoneViewport(Number.NaN, 844, true), false);

  // Combined detectIsPhone
  assert.equal(
    detectIsPhone({
      innerWidth: 390,
      innerHeight: 844,
      matchMedia: (q) => ({ matches: q === '(pointer: coarse)' }),
      maxTouchPoints: 5,
    }),
    true,
  );
  assert.equal(
    detectIsPhone({
      innerWidth: 390,
      innerHeight: 844,
      matchMedia: (q) => ({ matches: q === '(pointer: fine)' }),
      maxTouchPoints: 0,
    }),
    false,
  );
});

test('getTargetPixelRatio, getShadowMapSize, and resolveMobileRenderTier apply phone, desktop, and software GL tiers', () => {
  // Phone DPR cap (1.25)
  assert.equal(getTargetPixelRatio(3, true, false), PHONE_PIXEL_RATIO_CAP);
  assert.equal(getTargetPixelRatio(2, true, false), PHONE_PIXEL_RATIO_CAP);
  assert.equal(getTargetPixelRatio(1, true, false), 1);
  assert.equal(getTargetPixelRatio(0, true, false), 1);
  assert.equal(getTargetPixelRatio(Number.NaN, true, false), 1);

  // Desktop DPR cap (2)
  assert.equal(getTargetPixelRatio(3, false, false), DESKTOP_PIXEL_RATIO_CAP);
  assert.equal(getTargetPixelRatio(2, false, false), 2);
  assert.equal(getTargetPixelRatio(1.5, false, false), 1.5);
  assert.equal(getTargetPixelRatio(1, false, false), 1);

  // Software GL always 0.5 regardless of phone/desktop or DPR
  assert.equal(getTargetPixelRatio(3, true, true), SOFTWARE_GL_PIXEL_RATIO);
  assert.equal(getTargetPixelRatio(2, false, true), SOFTWARE_GL_PIXEL_RATIO);

  // Shadow map size
  assert.equal(getShadowMapSize(true), PHONE_SHADOW_MAP_SIZE);
  assert.equal(getShadowMapSize(false), DESKTOP_SHADOW_MAP_SIZE);

  // End-to-end tier resolver
  const phoneTier = resolveMobileRenderTier(false, {
    innerWidth: 390,
    innerHeight: 844,
    devicePixelRatio: 3,
    matchMedia: (q) => ({ matches: q === '(pointer: coarse)' }),
    maxTouchPoints: 5,
  });
  assert.deepEqual(phoneTier, {
    isPhone: true,
    pixelRatio: 1.25,
    shadowMapSize: 512,
  });

  const desktopTier = resolveMobileRenderTier(false, {
    innerWidth: 1440,
    innerHeight: 900,
    devicePixelRatio: 3,
    matchMedia: (q) => ({ matches: q === '(pointer: fine)' }),
    maxTouchPoints: 0,
  });
  assert.deepEqual(desktopTier, {
    isPhone: false,
    pixelRatio: 2,
    shadowMapSize: 1024,
  });

  const swTier = resolveMobileRenderTier(true, {
    innerWidth: 390,
    innerHeight: 844,
    devicePixelRatio: 3,
    matchMedia: (q) => ({ matches: q === '(pointer: coarse)' }),
    maxTouchPoints: 5,
  });
  assert.deepEqual(swTier, {
    isPhone: true,
    pixelRatio: 0.5,
    shadowMapSize: 512,
  });
});

test('getBloomResolution computes half dimensions on phones, full dimensions on desktop, and enforces 2x2 minimum', () => {
  // Desktop full resolution
  assert.deepEqual(getBloomResolution(1280, 720, 2, false), { width: 2560, height: 1440 });
  assert.deepEqual(getBloomResolution(1920, 1080, 1, false), { width: 1920, height: 1080 });

  // Phone half resolution (portrait & landscape at 1.25 DPR)
  assert.deepEqual(getBloomResolution(390, 844, 1.25, true), { width: 243, height: 527 });
  assert.deepEqual(getBloomResolution(844, 390, 1.25, true), { width: 527, height: 243 });

  // Minimum 2x2 clamp for tiny or invalid dimensions
  assert.deepEqual(getBloomResolution(2, 2, 1, true), { width: 2, height: 2 });
  assert.deepEqual(getBloomResolution(1, 1, 0.5, true), { width: 2, height: 2 });
  assert.deepEqual(getBloomResolution(0, 0, 1, true), { width: 2, height: 2 });
  assert.deepEqual(getBloomResolution(Number.NaN, -5, 1, false), { width: 2, height: 2 });
});

test('createHorrorPostPipeline applies phone DPR cap, 8-bit SMAA RTs, and half-res bloom at boot AND across resize', () => {
  withMockImage(() => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(68, 390 / 844, 0.06, 48);
    const renderer = createStubRenderer(390, 844, 1.25);

    const phonePost = createHorrorPostPipeline(renderer, scene, camera, false, {
      isPhone: true,
      pixelRatio: 1.25,
    });

    // Boot-time composer RT immediately uses phone DPR 1.25 (390 * 1.25 = 487.5, 844 * 1.25 = 1055)
    assert.equal(phonePost.composer.renderTarget1.width, 390 * 1.25);
    assert.equal(phonePost.composer.renderTarget1.height, 844 * 1.25);
    assert.equal(phonePost.composer.renderTarget1.texture.type, THREE.HalfFloatType);

    // Boot-time SMAA internal RTs are downgraded to 8-bit UnsignedByteType on phones
    assert.ok(phonePost.smaaPass !== null);
    const smaaInternal = phonePost.smaaPass as unknown as {
      _edgesRT?: THREE.WebGLRenderTarget;
      _weightsRT?: THREE.WebGLRenderTarget;
    };
    assert.ok(smaaInternal._edgesRT && smaaInternal._weightsRT, 'Expected Three.js SMAAPass _edgesRT and _weightsRT');
    assert.equal(smaaInternal._edgesRT.texture.type, THREE.UnsignedByteType);
    assert.equal(smaaInternal._weightsRT.texture.type, THREE.UnsignedByteType);

    // Boot-time bloom passes half composer size (243x527 vs desktop 487x1055) to UnrealBloomPass,
    // which internally halves mip0 (renderTargetBright) to 122x264 (half of desktop bloom's 244x528, 1/4 composer).
    assert.ok(phonePost.bloomPass !== null);
    const bootBloom = getBloomResolution(390, 844, 1.25, true);
    assert.deepEqual(bootBloom, { width: 243, height: 527 });
    assert.equal(phonePost.bloomPass.renderTargetBright.width, 122);
    assert.equal(phonePost.bloomPass.renderTargetBright.height, 264);

    // Resize (e.g. phone rotated to landscape 844x390) MUST NOT undo half-res bloom or 8-bit SMAA RTs
    phonePost.setSize(844, 390, 3); // Raw DPR 3 still caps at 1.25
    assert.equal(phonePost.composer.renderTarget1.width, 844 * 1.25);
    assert.equal(phonePost.composer.renderTarget1.height, 390 * 1.25);

    const resizedBloom = getBloomResolution(844, 390, 1.25, true);
    assert.deepEqual(resizedBloom, { width: 527, height: 243 });
    assert.equal(phonePost.bloomPass.renderTargetBright.width, 264);
    assert.equal(phonePost.bloomPass.renderTargetBright.height, 122);
    assert.equal(smaaInternal._edgesRT.texture.type, THREE.UnsignedByteType);
    assert.equal(smaaInternal._weightsRT.texture.type, THREE.UnsignedByteType);

    phonePost.dispose();
  });
});

test('createHorrorPostPipeline preserves desktop full-res bloom, 16-bit SMAA RTs, and software GL fast path', () => {
  withMockImage(() => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(68, 1280 / 720, 0.06, 48);
    const desktopRenderer = createStubRenderer(1280, 720, 2);

    const desktopPost = createHorrorPostPipeline(desktopRenderer, scene, camera, false, {
      isPhone: false,
      pixelRatio: 2,
    });

    assert.equal(desktopPost.composer.renderTarget1.width, 2560);
    assert.equal(desktopPost.composer.renderTarget1.height, 1440);
    assert.ok(desktopPost.bloomPass !== null);
    assert.equal(desktopPost.bloomPass.renderTargetBright.width, 1280);
    assert.equal(desktopPost.bloomPass.renderTargetBright.height, 720);

    // Pinned three@0.186.1 SMAAPass creates _edgesRT and _weightsRT with type: HalfFloatType
    // (node_modules/three/examples/jsm/postprocessing/SMAAPass.js:36-46); desktop preserves 16-bit RTs.
    assert.ok(desktopPost.smaaPass !== null);
    const smaaInternal = desktopPost.smaaPass as unknown as {
      _edgesRT?: THREE.WebGLRenderTarget;
      _weightsRT?: THREE.WebGLRenderTarget;
    };
    assert.equal(smaaInternal._edgesRT?.texture.type, THREE.HalfFloatType);
    assert.equal(smaaInternal._weightsRT?.texture.type, THREE.HalfFloatType);

    // Desktop resize keeps full-res bloom
    desktopPost.setSize(1920, 1080, 1.5);
    assert.equal(desktopPost.bloomPass.renderTargetBright.width, 1440);
    assert.equal(desktopPost.bloomPass.renderTargetBright.height, 810);

    // Direct helper test confirms SMAA RT downgrade returns both targets
    const downgraded = applyPhoneSmaaRenderTargetType(desktopPost.smaaPass);
    assert.equal(downgraded.edgesRT?.texture.type, THREE.UnsignedByteType);
    assert.equal(downgraded.weightsRT?.texture.type, THREE.UnsignedByteType);

    desktopPost.dispose();

    // Software GL disables bloom and SMAA and stays at 0.5 pixel ratio
    const swRenderer = createStubRenderer(1280, 720, 0.5);
    const swPost = createHorrorPostPipeline(swRenderer, scene, camera, true, {
      isPhone: true,
      pixelRatio: 1.25,
    });
    assert.equal(swPost.bloomPass, null);
    assert.equal(swPost.smaaPass, null);
    assert.equal(swPost.composer.renderTarget1.width, 640);
    assert.equal(swPost.composer.renderTarget1.height, 360);
    assert.equal(swPost.composer.renderTarget1.texture.type, THREE.UnsignedByteType);
    swPost.dispose();
  });
});
