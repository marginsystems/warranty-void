import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  ARCHIVE_BOUNCE_SCENE,
  ARCHIVE_OVERHEAD_ARCH_HEADERS,
  buildArchiveBounceBlockers,
  buildArchiveBounceScene,
} from '../src/render/archive-bounce-scene.ts';
import {
  ARCHIVE_BOUNCE_UNIFORMS,
  ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS,
  createArchiveBounceController,
  patchArchiveDynamicBounceMaterial,
  patchArchiveLightmapBounceMaterial,
} from '../src/render/archive-bounce.ts';
import { patchCyclesLightmapMaterial } from '../src/render/lightmap-material.ts';
import { patchHorrorSculptMaterial } from '../src/render/monster-rig.ts';
import { buildColliders, LAYOUT } from '../src/sim/layout.ts';
import {
  bakeBounceLight,
  sampleBounceVolume,
  type BounceScene,
} from '../src/three-kit/bounce-light/index.ts';
import {
  BOUNCE_THREE,
  createBounceUniforms,
  patchBounceShader,
} from '../src/three-kit/bounce-light/three-adapter.ts';

function extractFragmentSamplers(fragSrc: string): string[] {
  const matches = fragSrc.matchAll(
    /uniform\s+(?:(?:highp|mediump|lowp)\s+)?sampler\w+\s+([A-Za-z0-9_,\s]+);/g,
  );
  const names: string[] = [];
  for (const match of matches) {
    for (const part of match[1].split(',')) {
      const trimmed = part.trim();
      if (trimmed) names.push(trimmed);
    }
  }
  return names;
}

test('Three.js standard shader contains all bounce-light anchors and patches idempotently', () => {
  const uniforms = createBounceUniforms();
  const shader = {
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    uniforms: {} as Record<string, THREE.IUniform<unknown>>,
  };

  assert.ok(shader.vertexShader.includes(BOUNCE_THREE.vertexCommon));
  assert.ok(shader.vertexShader.includes(BOUNCE_THREE.vertexProject));
  assert.ok(shader.fragmentShader.includes(BOUNCE_THREE.fragmentCommon));
  assert.ok(shader.fragmentShader.includes(BOUNCE_THREE.fragmentTotalDiffuse));

  patchBounceShader(shader, uniforms);
  assert.ok(shader.vertexShader.includes('varying vec3 vBounceWorld;'));
  assert.ok(shader.vertexShader.includes('#ifdef USE_INSTANCING'));
  assert.ok(shader.fragmentShader.includes('sampleBounceVolumeGpu('));
  assert.equal(shader.uniforms.uBounceIrradiance, uniforms.uBounceIrradiance);
  assert.equal(shader.uniforms.uBounceStrength, uniforms.uBounceStrength);

  const patchedOnce = shader.fragmentShader;
  patchBounceShader(shader, uniforms);
  assert.equal(shader.fragmentShader, patchedOnce);
});

test('cache-key and onBeforeCompile chaining with patchHorrorSculptMaterial and patchCyclesLightmapMaterial', () => {
  // 1. Monster horror sculpt material -> dynamic bounce
  const monsterMat = new THREE.MeshStandardMaterial({ name: 'Lib_Skin' });
  patchHorrorSculptMaterial(monsterMat, 'lib_skin', false);
  patchArchiveDynamicBounceMaterial(monsterMat);
  assert.equal(monsterMat.customProgramCacheKey(), 'wv_nightmare_sculpt_v5_lib_skin|bounce-light');
  patchArchiveDynamicBounceMaterial(monsterMat);
  assert.equal(monsterMat.customProgramCacheKey(), 'wv_nightmare_sculpt_v5_lib_skin|bounce-light');

  const monsterShader = {
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    uniforms: {} as Record<string, THREE.IUniform<unknown>>,
  };
  monsterMat.onBeforeCompile(
    monsterShader as THREE.WebGLProgramParametersWithUniforms,
    {} as THREE.WebGLRenderer,
  );
  assert.ok(monsterShader.fragmentShader.includes('wvNoise3('));
  assert.ok(monsterShader.fragmentShader.includes('sampleBounceVolumeGpu('));
  assert.equal(monsterShader.uniforms.uBounceStrength, ARCHIVE_BOUNCE_UNIFORMS.uBounceStrength);
  assert.ok(ARCHIVE_BOUNCE_UNIFORMS.uBounceFadeGains.value.z > 0);

  // 2. Cycles lightmapped archive surface -> specular-only lightmap bounce (zero diffuse double-count)
  const archMat = new THREE.MeshStandardMaterial({ name: 'Arch_Parquet' });
  const lmTex = new THREE.Texture();
  patchCyclesLightmapMaterial(archMat, lmTex, 3.4, false);
  patchArchiveLightmapBounceMaterial(archMat);
  assert.equal(archMat.customProgramCacheKey(), 'wv_cycles_horror_lm_v3|bounce-light');
  patchArchiveLightmapBounceMaterial(archMat);
  assert.equal(archMat.customProgramCacheKey(), 'wv_cycles_horror_lm_v3|bounce-light');

  const archShader = {
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    uniforms: {} as Record<string, THREE.IUniform<unknown>>,
  };
  archMat.onBeforeCompile(
    archShader as THREE.WebGLProgramParametersWithUniforms,
    {} as THREE.WebGLRenderer,
  );
  assert.ok(archShader.fragmentShader.includes('vArchiveWorldPos'));
  assert.ok(archShader.fragmentShader.includes('computeSpecularOcclusion'));
  assert.ok(archShader.fragmentShader.includes('sampleBounceVolumeGpu('));
  assert.equal(archShader.uniforms.uBounceStrength, ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS.uBounceStrength);
  assert.equal(ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS.uBounceFadeGains.value.z, 0);
  assert.ok(ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS.uBounceSpecGains.value.x > 0);
});

test('solid interior partitions, bookstacks, and overhead arch headers prevent light bleed', () => {
  const blockers = buildArchiveBounceBlockers(LAYOUT);
  const colliderCount = buildColliders(LAYOUT).length;
  assert.equal(ARCHIVE_OVERHEAD_ARCH_HEADERS.length, 5);
  assert.equal(blockers.length, colliderCount + ARCHIVE_OVERHEAD_ARCH_HEADERS.length);

  const baseSettings = buildArchiveBounceScene(LAYOUT).settings!;
  const makeIsolatedScene = (lightPos: readonly [number, number, number]): BounceScene => ({
    lights: [
      {
        kind: 'point',
        position: lightPos,
        color: [1.0, 0.72, 0.36],
        power: 3.0,
        reach: 8.0,
      },
    ],
    blockers,
    settings: {
      ...baseSettings,
      includeAutoBounce: false,
    },
  });

  // 1. Interior partition wall_foyer_l (x in [-6.6, -2.2], z in [3.42, 3.78], h = 3.8)
  const foyerWallVol = bakeBounceLight(makeIsolatedScene([-4.4, 1.5, 2.2]));
  const foyerHallSide = sampleBounceVolume(foyerWallVol, -4.4, 1.5, 2.8, 0, 0, -1);
  const foyerBlockedSide = sampleBounceVolume(foyerWallVol, -4.4, 1.5, 4.6, 0, 0, -1);
  assert.ok(foyerHallSide.irradiance[0] > 0.4, `expected lit hall side, got ${foyerHallSide.irradiance}`);
  assert.ok(
    foyerBlockedSide.irradiance[0] < 0.005,
    `expected zero bleed across wall_foyer_l, got ${foyerBlockedSide.irradiance}`,
  );

  // 2. Interior partition wall_study_c (x in [-2.3, 2.3], z in [-3.98, -3.62], h = 3.8)
  const studyWallVol = bakeBounceLight(makeIsolatedScene([0.0, 1.5, -2.4]));
  const studyHallSide = sampleBounceVolume(studyWallVol, 0.0, 1.5, -3.0, 0, 0, 1);
  const studyBlockedSide = sampleBounceVolume(studyWallVol, 0.0, 1.5, -4.8, 0, 0, 1);
  assert.ok(studyHallSide.irradiance[0] > 0.4, `expected lit hall side, got ${studyHallSide.irradiance}`);
  assert.ok(
    studyBlockedSide.irradiance[0] < 0.005,
    `expected zero bleed across wall_study_c, got ${studyBlockedSide.irradiance}`,
  );

  // 3. Double-sided bookstack shelf_mw_inner (x in [-6.98, -6.02], z in [-1.05, 1.85], h = 2.35)
  const shelfVol = bakeBounceLight(makeIsolatedScene([-5.1, 1.15, 0.4]));
  const shelfEastSide = sampleBounceVolume(shelfVol, -5.5, 1.15, 0.4, 1, 0, 0);
  const shelfBlockedWestSide = sampleBounceVolume(shelfVol, -7.6, 1.15, 0.4, 1, 0, 0);
  assert.ok(shelfEastSide.irradiance[0] > 0.4, `expected lit east side of shelf, got ${shelfEastSide.irradiance}`);
  assert.ok(
    shelfBlockedWestSide.irradiance[0] < 0.005,
    `expected zero bleed across shelf_mw_inner, got ${shelfBlockedWestSide.irradiance}`,
  );

  // 4. Overhead arch header Arch_StudyDoorLHeader (x in [-5.0, -2.3], y in [3.02, 3.80], z in [-4.01, -3.59])
  // Blocks high layer y = 3.05 across the doorway header while lower doorway y = 1.15 remains open.
  const headerVol = bakeBounceLight(makeIsolatedScene([-3.65, 3.25, -2.8]));
  const headerHighBlocked = sampleBounceVolume(headerVol, -3.65, 3.05, -4.6, 0, 0, 1);
  const doorwayLowOpen = sampleBounceVolume(headerVol, -3.65, 1.15, -4.6, 0, 0, 1);
  assert.ok(
    headerHighBlocked.irradiance[0] < 0.005,
    `expected zero bleed through Arch_StudyDoorLHeader at y=3.05, got ${headerHighBlocked.irradiance}`,
  );
  assert.ok(
    doorwayLowOpen.irradiance[0] > 0.05,
    `expected light to pass beneath Arch_StudyDoorLHeader at y=1.15, got ${doorwayLowOpen.irradiance}`,
  );
});

test('archive bounce scene illuminates distinct room zones within memory budget', () => {
  const scene = buildArchiveBounceScene(LAYOUT);
  assert.equal(scene.lights.length, 20);
  assert.ok(scene.blockers.length === 30);

  const volume = bakeBounceLight(scene);
  assert.ok(volume.stats.pageCount > 0);
  assert.ok(volume.stats.patchCount > 0);
  assert.equal(volume.stats.innerCells, ARCHIVE_BOUNCE_SCENE.innerCells);
  assert.ok(
    volume.stats.textureBytes <= ARCHIVE_BOUNCE_SCENE.maxMemoryBytes,
    `textureBytes ${volume.stats.textureBytes} exceeded budget ${ARCHIVE_BOUNCE_SCENE.maxMemoryBytes}`,
  );

  // 1. Reading Hall warm tungsten lamp + chandelier zone
  const readingHall = sampleBounceVolume(volume, 0.0, 1.5, -0.3, 0, 1, 0);
  assert.ok(
    readingHall.irradiance[0] > 0.4 &&
      readingHall.irradiance[0] > readingHall.irradiance[1] &&
      readingHall.irradiance[1] > readingHall.irradiance[2],
    `expected warm tungsten Reading Hall irradiance, got ${readingHall.irradiance}`,
  );

  // 2. Reception desk dictaphone zone under lamp_reception
  const receptionDesk = sampleBounceVolume(volume, 4.75, 1.05, 6.2, 0, 1, 0);
  assert.ok(
    receptionDesk.irradiance[0] > 0.4 &&
      receptionDesk.irradiance[0] > receptionDesk.irradiance[2] * 1.6,
    `expected warm amber bounce at reception desk, got ${receptionDesk.irradiance}`,
  );

  // 3. Foyer crimson EXIT sign & breaker indicator zone
  const exitZone = sampleBounceVolume(volume, 0.0, 2.2, 7.6, 0, 0, -1);
  assert.ok(
    exitZone.irradiance[0] > 0.35 &&
      exitZone.irradiance[0] > exitZone.irradiance[1] * 2.5 &&
      exitZone.irradiance[0] > exitZone.irradiance[2] * 3.0,
    `expected crimson EXIT bounce in foyer, got ${exitZone.irradiance}`,
  );

  const breakerZone = sampleBounceVolume(volume, -2.35, 1.5, 7.6, 0, 0, -1);
  assert.ok(
    breakerZone.irradiance[0] > 0.35 &&
      breakerZone.irradiance[0] > breakerZone.irradiance[2] * 2.0,
    `expected red breaker bounce in foyer, got ${breakerZone.irradiance}`,
  );

  // 4. Cool blue moonlight near West casement window
  const westWindow = sampleBounceVolume(volume, -11.0, 1.8, -5.6, -1, 0, 0);
  assert.ok(
    westWindow.irradiance[2] > 0.35 &&
      westWindow.irradiance[2] > westWindow.irradiance[1] &&
      westWindow.irradiance[1] > westWindow.irradiance[0],
    `expected cool blue moonlight near west window, got ${westWindow.irradiance}`,
  );
});

test('patched archive, monster, and dynamic PBR materials stay within 16 WebGL2 fragment samplers', () => {
  const baseStandardSamplers = new Set(extractFragmentSamplers(THREE.ShaderLib.standard.fragmentShader));
  const tex = () => new THREE.Texture();

  // Scene-level samplers in Warranty Void: envMap (1) + spotShadowMap[1] (1) + spotLightMap[1] (1) = 3.
  const SCENE_SAMPLERS = 3;
  const countMaterialSamplers = (mat: THREE.MeshStandardMaterial): number => {
    let count = 0;
    for (const slot of [
      mat.map,
      mat.normalMap,
      mat.bumpMap,
      mat.roughnessMap,
      mat.metalnessMap,
      mat.aoMap,
      mat.emissiveMap,
      mat.lightMap,
    ]) {
      if (slot) count += 1;
    }
    return count;
  };

  // Worst-case lightmapped archive.glb material (map + normalMap + roughnessMap + metalnessMap + lightMap)
  const archMat = new THREE.MeshStandardMaterial({
    name: 'Arch_Parquet',
    map: tex(),
    normalMap: tex(),
    roughnessMap: tex(),
    metalnessMap: tex(),
  });
  patchCyclesLightmapMaterial(archMat, tex(), 3.4, false);
  patchArchiveLightmapBounceMaterial(archMat);

  // Monster sculpt material
  const monsterMat = new THREE.MeshStandardMaterial({ name: 'Lib_Skin' });
  patchHorrorSculptMaterial(monsterMat, 'lib_skin', false);
  patchArchiveDynamicBounceMaterial(monsterMat);

  // Procedural dynamic PBR material (viewmodels / hero wall / breaker panel)
  const propMat = new THREE.MeshStandardMaterial({
    name: 'BreakerFace',
    map: tex(),
    bumpMap: tex(),
    roughnessMap: tex(),
  });
  patchArchiveDynamicBounceMaterial(propMat);

  for (const mat of [archMat, monsterMat, propMat]) {
    const shader = {
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
      uniforms: {} as Record<string, THREE.IUniform<unknown>>,
    };
    mat.onBeforeCompile(
      shader as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );
    const customSamplers = extractFragmentSamplers(shader.fragmentShader).filter(
      (name) => !baseStandardSamplers.has(name),
    );
    const totalSamplers = SCENE_SAMPLERS + countMaterialSamplers(mat) + customSamplers.length;
    assert.ok(
      totalSamplers <= 16,
      `${mat.name} exceeded 16 WebGL2 fragment samplers (${totalSamplers}): ${customSamplers.join(', ')}`,
    );
  }
});

test('archive bounce controller runs sliced fallback, eases arrival, toggles without reset, scales blackout, and disposes cleanly', async () => {
  const scene = buildArchiveBounceScene(LAYOUT);
  const controller = createArchiveBounceController(scene, { useWorker: false });
  const stats = await controller.ready;
  assert.ok(stats !== null);
  assert.ok(stats.pageCount > 0);
  assert.ok(stats.textureBytes <= ARCHIVE_BOUNCE_SCENE.maxMemoryBytes);

  // Start of 0.65 s arrival ramp
  controller.update(1.0);
  assert.equal(ARCHIVE_BOUNCE_UNIFORMS.uBounceStrength.value, 0);
  assert.equal(ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS.uBounceStrength.value, 0);

  // Midway through arrival ramp
  controller.update(1.325);
  assert.ok(
    ARCHIVE_BOUNCE_UNIFORMS.uBounceStrength.value > 0.25 &&
      ARCHIVE_BOUNCE_UNIFORMS.uBounceStrength.value < 0.75,
  );
  assert.equal(
    ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS.uBounceStrength.value,
    ARCHIVE_BOUNCE_UNIFORMS.uBounceStrength.value,
  );

  // Arrival complete
  controller.update(2.0);
  assert.equal(ARCHIVE_BOUNCE_UNIFORMS.uBounceStrength.value, 1);
  assert.equal(ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS.uBounceStrength.value, 1);

  // Disable -> instant 0, re-enable -> instant 1 without resetting arrival
  controller.setEnabled(false);
  assert.equal(ARCHIVE_BOUNCE_UNIFORMS.uBounceStrength.value, 0);
  controller.update(2.1);
  assert.equal(ARCHIVE_BOUNCE_UNIFORMS.uBounceStrength.value, 0);

  controller.setEnabled(true);
  assert.equal(ARCHIVE_BOUNCE_UNIFORMS.uBounceStrength.value, 1);
  assert.equal(ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS.uBounceStrength.value, 1);
  controller.update(2.116);
  assert.equal(ARCHIVE_BOUNCE_UNIFORMS.uBounceStrength.value, 1);

  // Blackout attenuation via update() and setBlackoutFactor()
  controller.update(2.2, 0.25);
  assert.equal(ARCHIVE_BOUNCE_UNIFORMS.uBounceStrength.value, 0.25);
  assert.equal(ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS.uBounceStrength.value, 0.25);
  assert.equal(controller.stats()?.blackoutFactor, 0.25);

  controller.setBlackoutFactor(1.0);
  assert.equal(ARCHIVE_BOUNCE_UNIFORMS.uBounceStrength.value, 1.0);
  assert.equal(ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS.uBounceStrength.value, 1.0);

  // Clean dispose
  controller.dispose();
  assert.equal(ARCHIVE_BOUNCE_UNIFORMS.uBounceStrength.value, 0);
  assert.equal(ARCHIVE_LIGHTMAP_BOUNCE_UNIFORMS.uBounceStrength.value, 0);
  assert.equal(controller.stats(), null);
});
