import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { ArchiveAudioEngine } from '../src/audio/archive-audio.ts';
import {
  applyArchiveDynamicBounce,
  applyArchiveLightmapBounce,
} from '../src/render/archive-bounce.ts';
import {
  applyCyclesLightmapsToArchive,
  freezeStaticTransforms,
  isNonShadowCastingArchiveSlab,
  isWatertightArchiveMaterial,
  mergeStaticArchiveGeometry,
} from '../src/render/lightmap-material.ts';
import {
  clearPbrTextureCache,
  createArchivePortraitTexture,
  createBluedSteelPbr,
  createBrassPlaqueTexture,
  createBreakerPanelPbr,
  createDudGrenadePbr,
  createGaryNameTagTexture,
  createKnurledMetalPbr,
  createLatexRubberPbr,
  createLibraryDamaskPbr,
  createSafetyYellowHazardPbr,
  createWalnutWoodPbr,
  createWovenBangFlagPbr,
} from '../src/render/pbr-textures.ts';
import { createHorrorPostPipeline } from '../src/render/post-pipeline.ts';
import { FirstPersonViewmodels } from '../src/render/viewmodels.ts';
import { WorldDynamicObjects } from '../src/render/world-objects.ts';
import { WarrantyVoidSim } from '../src/sim/game-sim.ts';
import { LAYOUT } from '../src/sim/layout.ts';
import type { ArchiveManifest } from '../src/sim/types.ts';

interface FakeCanvasRecord {
  width: number;
  height: number;
  initialWidth: number;
  initialHeight: number;
}

function parseHexColor(style: string): [number, number, number, number] | null {
  const m = style.trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff, 255];
}

function withMockCanvasDocument<T>(fn: (canvases: FakeCanvasRecord[]) => T): T {
  const canvases: FakeCanvasRecord[] = [];
  const prevDoc = (globalThis as { document?: unknown }).document;
  const prevImage = (globalThis as { Image?: unknown }).Image;

  (globalThis as { Image?: unknown }).Image = class MockImage {
    src = '';
    onload: (() => void) | null = null;
  };

  (globalThis as { document?: unknown }).document = {
    createElement(tag: string) {
      assert.equal(tag, 'canvas');
      let w = 0;
      let h = 0;
      let lastFill: [number, number, number, number] = [0, 0, 0, 255];
      let hasFilled = false;
      const rec: FakeCanvasRecord = { width: 0, height: 0, initialWidth: 0, initialHeight: 0 };
      canvases.push(rec);

      const noop = () => {};
      const fakeGradient = { addColorStop: noop };
      const ctx = {
        get fillStyle(): string {
          return '';
        },
        set fillStyle(val: unknown) {
          if (typeof val === 'string') {
            const parsed = parseHexColor(val);
            if (parsed) lastFill = parsed;
          }
        },
        strokeStyle: '',
        lineWidth: 1,
        lineCap: 'butt',
        font: '',
        textAlign: 'left',
        textBaseline: 'alphabetic',
        shadowColor: '',
        shadowBlur: 0,
        globalCompositeOperation: 'source-over',
        fillRect: () => {
          hasFilled = true;
        },
        clearRect: noop,
        strokeRect: noop,
        beginPath: noop,
        closePath: noop,
        moveTo: noop,
        lineTo: noop,
        bezierCurveTo: noop,
        quadraticCurveTo: noop,
        arc: noop,
        ellipse: noop,
        rect: noop,
        clip: noop,
        fill: noop,
        stroke: noop,
        fillText: noop,
        setLineDash: noop,
        save: noop,
        restore: noop,
        translate: noop,
        rotate: noop,
        createLinearGradient: () => fakeGradient,
        createRadialGradient: () => fakeGradient,
        getImageData(_x: number, _y: number, iw: number, ih: number) {
          const data = new Uint8ClampedArray(iw * ih * 4);
          if (hasFilled) {
            for (let i = 0; i < iw * ih; i++) {
              const o = i * 4;
              data[o] = lastFill[0];
              data[o + 1] = lastFill[1];
              data[o + 2] = lastFill[2];
              data[o + 3] = lastFill[3];
            }
          }
          return { data, width: iw, height: ih };
        },
      };

      return {
        get width() {
          return w;
        },
        set width(val: number) {
          w = val;
          rec.width = val;
          if (val > 0 && rec.initialWidth === 0) rec.initialWidth = val;
        },
        get height() {
          return h;
        },
        set height(val: number) {
          h = val;
          rec.height = val;
          if (val > 0 && rec.initialHeight === 0) rec.initialHeight = val;
        },
        getContext(kind: string) {
          assert.equal(kind, '2d');
          return ctx;
        },
      };
    },
  };

  try {
    return fn(canvases);
  } finally {
    if (prevDoc === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDoc;
    }
    if (prevImage === undefined) {
      delete (globalThis as { Image?: unknown }).Image;
    } else {
      (globalThis as { Image?: unknown }).Image = prevImage;
    }
  }
}

function countTriangles(root: THREE.Object3D): number {
  let total = 0;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    if (obj.geometry.index) {
      total += obj.geometry.index.count / 3;
    } else if (obj.geometry.attributes.position) {
      total += obj.geometry.attributes.position.count / 3;
    }
  });
  return total;
}

function makeLightmappedBox(name: string, mat: THREE.Material, x: number, uv1Offset: number): THREE.Mesh {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const uv = geo.attributes.uv;
  const uv1Arr = new Float32Array(uv.count * 2);
  for (let i = 0; i < uv.count; i++) {
    uv1Arr[i * 2] = uv.getX(i) * 0.25 + uv1Offset;
    uv1Arr[i * 2 + 1] = uv.getY(i) * 0.25 + uv1Offset;
  }
  geo.setAttribute('uv1', new THREE.BufferAttribute(uv1Arr, 2));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.position.set(x, 0, 0);
  return mesh;
}

function extractFragmentSamplers(fragSrc: string): string[] {
  const matches = fragSrc.matchAll(
    /uniform\s+(?:(?:highp|mediump|lowp)\s+)?sampler\w+\s+([A-Za-z0-9_,\s]+);/g,
  );
  const names: string[] = [];
  for (const match of matches) {
    for (const part of match[1]!.split(',')) {
      const trimmed = part.trim();
      if (trimmed) names.push(trimmed);
    }
  }
  return names;
}

test('real archive.glb metadata matches exact 38 non-shadow slabs and watertight Arch_*/Book_* FrontSide materials', () => {
  const root = new URL('../', import.meta.url);
  const buf = readFileSync(new URL('public/models/archive.glb', root));
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen)) as {
    materials: Array<{ name: string }>;
    nodes: Array<{ name?: string; mesh?: number }>;
  };

  const meshNodes = gltf.nodes.filter((n) => n.mesh !== undefined && typeof n.name === 'string');
  const nonShadowSlabs = meshNodes.filter((n) => isNonShadowCastingArchiveSlab(n.name!));
  assert.equal(nonShadowSlabs.length, 38, `Expected exactly 38 non-shadow boundary slabs, got ${nonShadowSlabs.length}`);

  // Interior walls and window mullions must still cast shadows
  assert.equal(isNonShadowCastingArchiveSlab('Arch_wall_foyer_l'), false);
  assert.equal(isNonShadowCastingArchiveSlab('Arch_WestWall_WinMulV_0'), false);
  assert.equal(isNonShadowCastingArchiveSlab('Arch_BeamX_0'), false);

  // Watertight materials: only Arch_* and Book_* (never Poly Haven open shells/leaves/encyclopedias)
  const watertight = gltf.materials.filter((m) => isWatertightArchiveMaterial(m.name)).map((m) => m.name);
  assert.ok(watertight.includes('Arch_Parquet'));
  assert.ok(watertight.includes('Arch_Plaster'));
  assert.ok(watertight.includes('Arch_Mahogany'));
  assert.ok(watertight.includes('Book_Crimson'));
  assert.ok(watertight.includes('Book_Leather'));
  assert.ok(!watertight.includes('potted_plant_02_leaves'));
  assert.ok(!watertight.includes('wooden_display_shelves_01'));
  assert.ok(!watertight.includes('book_encyclopedia_set_01_cover'));
  assert.ok(!watertight.includes('Chandelier_03'));
});

test('static archive merge preserves triangles, uv1 lightmaps, shared WindowGlass, LampBulb_/ExitSignGlow refs, and bounce ordering', () => {
  const root = new THREE.Group();
  const matPlaster = new THREE.MeshStandardMaterial({ name: 'Arch_Plaster', side: THREE.DoubleSide });
  const matMahogany = new THREE.MeshStandardMaterial({ name: 'Arch_Mahogany', side: THREE.DoubleSide });
  const matBookRed = new THREE.MeshStandardMaterial({ name: 'Book_Crimson', side: THREE.DoubleSide });
  const matFernLeaves = new THREE.MeshStandardMaterial({ name: 'potted_plant_02_leaves', side: THREE.DoubleSide });
  const matGlassRaw = new THREE.MeshStandardMaterial({ name: 'WindowGlass', side: THREE.DoubleSide });

  const disposedGeos = new Set<THREE.BufferGeometry>();
  const trackGeo = (m: THREE.Mesh) => {
    const geo = m.geometry;
    const origDispose = geo.dispose.bind(geo);
    geo.dispose = () => {
      disposedGeos.add(geo);
      origDispose();
    };
    return m;
  };

  // Non-shadow exterior wall slabs (2 same-material -> merge into 1 with castShadow=false)
  const extWallA = trackGeo(makeLightmappedBox('Arch_WestWall_Below', matPlaster, -12, 0.1));
  const extWallB = trackGeo(makeLightmappedBox('Arch_EastWall_Below', matPlaster, 12, 0.2));
  // Shadow-casting interior walls (2 same-material -> merge into 1 with castShadow=true)
  const intWallA = trackGeo(makeLightmappedBox('Arch_wall_foyer_l', matPlaster, -4, 0.3));
  const intWallB = trackGeo(makeLightmappedBox('Arch_wall_foyer_r', matPlaster, 4, 0.4));
  // Shadow-casting mahogany beams (2 same-material -> merge into 1), with a non-merged child attached to beamB
  const beamA = trackGeo(makeLightmappedBox('Arch_BeamX_0', matMahogany, 0, 0.5));
  const beamB = trackGeo(makeLightmappedBox('Arch_BeamX_4', matMahogany, 4, 0.6));
  const attachedLight = new THREE.PointLight(0xffaa44, 1.0, 4.0);
  attachedLight.name = 'BeamChildLight';
  attachedLight.position.set(0.5, -0.25, 0.75);
  beamB.add(attachedLight);

  // Multi-primitive shelf books group (like glTF exports)
  const booksGroupA = new THREE.Group();
  booksGroupA.name = 'Prop_shelf_nw_books_0_0';
  const bkA = trackGeo(makeLightmappedBox('Prop_shelf_nw_books_0_0_1', matBookRed, -6, 0.15));
  booksGroupA.add(bkA);

  const booksGroupB = new THREE.Group();
  booksGroupB.name = 'Prop_shelf_ne_books_0_0';
  const bkB = trackGeo(makeLightmappedBox('Prop_shelf_ne_books_0_0_1', matBookRed, 6, 0.25));
  booksGroupB.add(bkB);

  // 10 WindowGlass panes (no uv1)
  const glassPanes: THREE.Mesh[] = [];
  for (let i = 0; i < 10; i++) {
    const pane = trackGeo(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.02), matGlassRaw));
    pane.name = `WindowGlass_Arch_WestWall_${i}`;
    pane.position.set(-12, 1.5, i);
    glassPanes.push(pane);
    root.add(pane);
  }

  // LampBulb + ExitSignGlow (must stay separate!)
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 4), new THREE.MeshStandardMaterial({ name: 'MatBulb_1' }));
  bulb.name = 'LampBulb_lamp_reading_w';
  bulb.position.set(-2.4, 1.4, -1.0);

  const exitSign = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.2, 0.03), new THREE.MeshStandardMaterial({ name: 'Arch_ExitSign' }));
  exitSign.name = 'Prop_ExitSignGlow';
  exitSign.position.set(0, 3.2, 8.8);

  // High-poly Poly Haven prop (must NOT be merged and must stay DoubleSide!)
  const fernA = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), matFernLeaves);
  fernA.name = 'Prop_Fern_0';
  fernA.geometry.setAttribute('uv1', fernA.geometry.attributes.uv.clone());
  const fernB = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), matFernLeaves);
  fernB.name = 'Prop_Fern_1';
  fernB.geometry.setAttribute('uv1', fernB.geometry.attributes.uv.clone());

  // Hidden ancestor group containing a mergeable mesh: must NOT be promoted into a visible merged mesh!
  const hiddenGroup = new THREE.Group();
  hiddenGroup.visible = false;
  const hiddenBeam = makeLightmappedBox('Arch_BeamX_Hidden', matMahogany, 8, 0.7);
  hiddenGroup.add(hiddenBeam);

  root.add(extWallA, extWallB, intWallA, intWallB, beamA, beamB, hiddenGroup, booksGroupA, booksGroupB, bulb, exitSign, fernA, fernB);

  const manifest: ArchiveManifest = {
    lightmapScale: 3.4,
    lightmaps: { arch: './a', props: './p' },
    meshAtlasMap: {
      Arch_WestWall_Below: 'arch',
      Arch_EastWall_Below: 'arch',
      Arch_wall_foyer_l: 'arch',
      Arch_wall_foyer_r: 'arch',
      Arch_BeamX_0: 'arch',
      Arch_BeamX_4: 'arch',
      Arch_BeamX_Hidden: 'arch',
      Prop_shelf_nw_books_0_0: 'props',
      Prop_shelf_ne_books_0_0: 'props',
      Prop_Fern_0: 'props',
      Prop_Fern_1: 'props',
    },
    lampBulbs: [],
  };
  const lightmaps = { arch: new THREE.Texture(), props: new THREE.Texture() };

  const trisBefore = countTriangles(root);

  // Sequence matching main.ts: lightmaps -> bounce -> merge -> freeze
  const refs = applyCyclesLightmapsToArchive(root, manifest, lightmaps, false);

  // All 10 WindowGlass panes share ONE single material instance
  const glassMat = glassPanes[0]!.material;
  for (const pane of glassPanes) {
    assert.equal(pane.material, glassMat, 'All 10 WindowGlass panes must share one material');
    assert.equal(pane.castShadow, false);
    assert.equal(pane.receiveShadow, false);
  }
  assert.equal(extWallA.castShadow, false);
  assert.equal(intWallA.castShadow, true);
  assert.equal((intWallA.material as THREE.Material).side, THREE.FrontSide);
  assert.equal((bkA.material as THREE.Material).side, THREE.FrontSide);
  assert.equal((fernA.material as THREE.Material).side, THREE.DoubleSide);

  // Bounce runs BEFORE merge so WindowGlass is excluded by name while archive surfaces are patched
  applyArchiveLightmapBounce(root);
  assert.equal(
    (glassMat as THREE.MeshPhysicalMaterial).customProgramCacheKey().includes('bounce-light'),
    false,
    'WindowGlass must NOT receive archive bounce shader patch',
  );
  assert.equal(
    (intWallA.material as THREE.MeshStandardMaterial).customProgramCacheKey().includes('bounce-light'),
    true,
    'Lightmapped archive wall must receive archive bounce shader patch',
  );

  // Now merge static archive geometry & freeze static transforms
  const stats = mergeStaticArchiveGeometry(root);
  freezeStaticTransforms(root);

  assert.equal(countTriangles(root), trisBefore, 'Merged archive must preserve exact triangle count');
  assert.equal(stats.sourceMeshes, 18, '2 ext walls + 2 int walls + 2 beams + 2 books + 10 glass = 18 merged sources');
  assert.equal(stats.mergedMeshes, 5, '5 distinct (material, castShadow, receiveShadow) buckets');
  assert.equal(stats.disposedGeometries, 18, 'All 18 source geometries must be disposed after merge');
  assert.equal(disposedGeos.size, 18);

  // LampBulb_, ExitSignGlow, high-poly ferns, and non-merged children of merged source meshes remain intact
  assert.ok(root.getObjectByName('LampBulb_lamp_reading_w') === bulb);
  assert.ok(root.getObjectByName('Prop_ExitSignGlow') === exitSign);
  assert.ok(root.getObjectByName('Prop_Fern_0') === fernA);
  assert.ok(root.getObjectByName('Prop_Fern_1') === fernB);
  assert.ok(root.getObjectByName('BeamChildLight') === attachedLight, 'Non-merged child of merged mesh must be preserved');
  const childWorld = new THREE.Vector3();
  attachedLight.getWorldPosition(childWorld);
  assert.ok(
    Math.abs(childWorld.x - 4.5) < 1e-6 &&
      Math.abs(childWorld.y - -0.25) < 1e-6 &&
      Math.abs(childWorld.z - 0.75) < 1e-6,
    `Reparented child must keep exact world transform, got ${childWorld.toArray().join(', ')}`,
  );
  assert.equal(refs.lampBulbs.length, 1);
  assert.equal(refs.lampBulbs[0]!.mat, bulb.material);
  assert.equal(refs.exitSignMat, exitSign.material);

  // Hidden ancestor mesh stays under hiddenGroup and is NOT merged into visible geometry
  assert.equal(hiddenBeam.parent, hiddenGroup, 'Mesh beneath invisible ancestor must not be merged into visible root');
  assert.equal(hiddenGroup.visible, false);

  // Merged lightmapped meshes preserve uv1 attribute & expected shadow flags
  const mergedMeshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Mesh && o.name.startsWith('Merged_')) mergedMeshes.push(o);
  });
  assert.equal(mergedMeshes.length, 5);
  const mergedGlass = mergedMeshes.find((m) => m.material === glassMat);
  assert.ok(mergedGlass, 'All 10 WindowGlass panes should merge into 1 mesh');
  assert.equal(
    mergedGlass.renderOrder,
    -1,
    'Merged perimeter WindowGlass must use renderOrder=-1 so it always draws behind interior mist/transparents',
  );
  for (const m of mergedMeshes) {
    if (m !== mergedGlass) {
      assert.ok(m.geometry.attributes.uv1, `Merged lightmapped mesh ${m.name} must preserve uv1`);
    }
  }

  // Every node in static archive has matrixAutoUpdate === false
  root.traverse((o) => {
    assert.equal(o.matrixAutoUpdate, false, `Static archive node ${o.name} must have matrixAutoUpdate=false`);
  });
});

test('WorldDynamicObjects merges static sub-meshes, freezes static transforms, skips idle/settled confetti uploads, and caches DudLed', () => {
  withMockCanvasDocument((canvases) => {
    clearPbrTextureCache();
    const world = new WorldDynamicObjects(LAYOUT, false);
    const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
    sim.reset('librarian', 'playing');

    // All temporary procedural canvases must have their backing stores zeroed
    assert.ok(canvases.length > 0);
    for (const c of canvases) {
      assert.equal(c.width, 0, 'Canvas backing store width must be zeroed after DataTexture extraction');
      assert.equal(c.height, 0, 'Canvas backing store height must be zeroed after DataTexture extraction');
    }

    // Shutter door merged its 11 slats into 1 child mesh (slab + slats + hazard bar = 3 meshes total!)
    const priv = world as unknown as {
      shutterDoor: THREE.Group;
      breakerLever: THREE.Group;
      confettiMesh: THREE.InstancedMesh;
      confettiParticles: Array<{ settled: boolean; life: number; maxLife: number }>;
      activeProjectileIds: Set<number>;
      projectileDudLeds: WeakMap<THREE.Group, THREE.Object3D>;
      grenadeMeshPool: THREE.Group[];
      fuseMeshes: Map<string, { root: THREE.Group; light: THREE.PointLight | null }>;
      tapeDecks: Map<string, { root: THREE.Group; reelL: THREE.Mesh; reelR: THREE.Mesh }>;
      phoneRingMesh: THREE.Mesh;
      musicNotes: Array<{ sprite: THREE.Sprite }>;
      sparkPool: Array<{ mesh: THREE.Mesh }>;
      soundRingPool: Array<{ mesh: THREE.Mesh }>;
      blastSphere: THREE.Mesh;
      dustPoints: THREE.Points;
      rainLines: THREE.LineSegments;
      mistSprites: Array<{ sprite: THREE.Sprite }>;
      phantomGroup: THREE.Group;
    };

    assert.equal(priv.shutterDoor.children.length, 3, 'ShutterDoor should have slab + 1 merged slats mesh + hazard bar');
    assert.equal(priv.rainLines.renderOrder, -2, 'Exterior rainLines must draw before perimeter WindowGlass (-1)');
    for (const ms of priv.mistSprites) {
      assert.equal(ms.sprite.renderOrder, 0, 'Interior mist sprites must draw after perimeter WindowGlass (-1)');
    }

    // Dynamic roots stay matrixAutoUpdate=true while static objects & lights stay false
    assert.equal(world.group.matrixAutoUpdate, false);
    assert.equal(priv.shutterDoor.matrixAutoUpdate, true);
    assert.equal(priv.breakerLever.matrixAutoUpdate, true);
    assert.equal(priv.phoneRingMesh.matrixAutoUpdate, true);
    assert.equal(priv.blastSphere.matrixAutoUpdate, true);
    assert.equal(priv.dustPoints.matrixAutoUpdate, true);
    assert.equal(priv.phantomGroup.matrixAutoUpdate, true);
    assert.equal(priv.confettiMesh.matrixAutoUpdate, false);
    for (const child of priv.shutterDoor.children) {
      assert.equal(child.matrixAutoUpdate, false, 'Static shutter child meshes should have matrixAutoUpdate=false');
    }
    for (const f of priv.fuseMeshes.values()) {
      assert.equal(f.root.matrixAutoUpdate, true);
      if (f.light) assert.equal(f.light.matrixAutoUpdate, false);
    }
    for (const d of priv.tapeDecks.values()) {
      assert.equal(d.root.matrixAutoUpdate, false);
      assert.equal(d.reelL.matrixAutoUpdate, true);
      assert.equal(d.reelR.matrixAutoUpdate, true);
    }
    for (const gr of priv.grenadeMeshPool) {
      assert.equal(gr.matrixAutoUpdate, true);
      assert.ok(priv.projectileDudLeds.get(gr), 'DudLed must be cached on grenade creation');
    }

    // Idle confetti: count === 0, visible === false, and 0 GPU uploads across update frames!
    assert.equal(priv.confettiMesh.count, 0);
    assert.equal(priv.confettiMesh.visible, false);
    const vIdle0 = priv.confettiMesh.instanceMatrix.version;
    for (let i = 0; i < 10; i++) {
      world.update(sim, null, [], i * 0.016, 0.016);
    }
    assert.equal(priv.confettiMesh.instanceMatrix.version, vIdle0, 'Idle confetti must perform 0 GPU uploads');
    assert.equal(priv.confettiMesh.count, 0);
    assert.equal(priv.confettiMesh.visible, false);

    // Spawn confetti burst -> uploads while fluttering, then 0 uploads once settled!
    world.spawnConfettiBurst(new THREE.Vector3(0, 1.2, 0), new THREE.Vector3(0, 0, -1), 40);
    world.update(sim, null, [], 1.0, 0.016);
    assert.equal(priv.confettiMesh.count, 40);
    assert.equal(priv.confettiMesh.visible, true);
    assert.ok(priv.confettiMesh.instanceMatrix.version > vIdle0, 'Active fluttering confetti must upload matrices');

    // Force all particles settled -> next frames must perform 0 GPU uploads!
    for (const p of priv.confettiParticles) {
      p.settled = true;
    }
    const vSettled = priv.confettiMesh.instanceMatrix.version;
    for (let i = 0; i < 10; i++) {
      world.update(sim, null, [], 2.0 + i * 0.016, 0.016);
    }
    assert.equal(priv.confettiMesh.instanceMatrix.version, vSettled, 'Settled confetti must perform 0 GPU uploads');
    assert.equal(priv.confettiMesh.count, 40);
    assert.equal(priv.confettiMesh.visible, true);

    // Expire all confetti -> returns to count=0, visible=false, 0 GPU uploads!
    for (const p of priv.confettiParticles) {
      p.life = p.maxLife;
    }
    world.update(sim, null, [], 3.0, 0.016);
    assert.equal(priv.confettiMesh.count, 0);
    assert.equal(priv.confettiMesh.visible, false);
    const vEmpty = priv.confettiMesh.instanceMatrix.version;
    world.update(sim, null, [], 3.016, 0.016);
    assert.equal(priv.confettiMesh.instanceMatrix.version, vEmpty);

    // Grenade projectile sync updates cached DudLed cleanly without throwing
    sim.selectWeapon('dud_grenade');
    sim.useEquippedWeapon([]);
    sim.projectiles[0]!.fuseTimer = 3.0;
    const setBefore = priv.activeProjectileIds;
    world.update(sim, null, [], 4.0, 0.016);
    assert.equal(priv.activeProjectileIds, setBefore, 'activeProjectileIds Set must be reused across frames');
    clearPbrTextureCache();
  });
});

test('FirstPersonViewmodels reuses shared foil materials, freezes static children, and skips holstered/hidden Flag Pistol cloth uploads', () => {
  withMockCanvasDocument(() => {
    clearPbrTextureCache();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.06, 48);
    scene.add(camera);
    const vm = new FirstPersonViewmodels(camera, scene, false);

    const priv = vm as unknown as {
      weaponGroups: Record<'flag_pistol' | 'confetti_shotgun' | 'rubber_chicken' | 'dud_grenade', THREE.Group>;
      flagRodGroup: THREE.Group;
      flagFrontGeo: THREE.PlaneGeometry;
      flagBackGeo: THREE.PlaneGeometry;
      chickenNeckGroup: THREE.Group;
      grenadeRing: THREE.Mesh;
    };

    // Dynamic nodes keep matrixAutoUpdate=true; static children & fixed lights are frozen
    assert.equal(vm.root.matrixAutoUpdate, false);
    assert.equal(vm.spotLight.matrixAutoUpdate, false);
    assert.equal(vm.fillLight.matrixAutoUpdate, false);
    assert.equal(vm.leftHand.matrixAutoUpdate, true);
    assert.equal(vm.rightHand.matrixAutoUpdate, true);
    assert.equal(vm.spotTarget.matrixAutoUpdate, true);
    assert.equal(priv.flagRodGroup.matrixAutoUpdate, true);
    assert.equal(priv.chickenNeckGroup.matrixAutoUpdate, true);
    assert.equal(priv.grenadeRing.matrixAutoUpdate, true);

    // Confetti shotgun shares 6 foil materials instead of 14 duplicates
    const shotgunMats = new Set<THREE.Material>();
    priv.weaponGroups.confetti_shotgun.traverse((o) => {
      if (o instanceof THREE.Mesh && !Array.isArray(o.material)) {
        shotgunMats.add(o.material);
      }
    });
    // matSteel, matWalnut, matBrass, matRubber, boreMat + 6 foilMats = 11 unique materials (down from 19)
    assert.equal(shotgunMats.size, 11, `Expected 11 unique materials on confetti shotgun, got ${shotgunMats.size}`);

    const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
    sim.reset('librarian', 'playing');
    sim.player.equippedWeapon = 'flag_pistol';
    sim.player.flagExtended = true;

    // Visible & equipped Flag Pistol -> cloth vertices deform and upload
    const frontPos = priv.flagFrontGeo.attributes.position as THREE.BufferAttribute;
    const backPos = priv.flagBackGeo.attributes.position as THREE.BufferAttribute;
    const vFront0 = frontPos.version;
    const vBack0 = backPos.version;
    vm.update(sim.player, 1.0, 0.1, true, 0, 0);
    assert.ok(frontPos.version > vFront0, 'Active Flag Pistol must deform cloth');
    assert.ok(backPos.version > vBack0);

    // Switch away to Confetti Shotgun (Flag Pistol holstered!) -> ZERO cloth vertex uploads!
    sim.player.equippedWeapon = 'confetti_shotgun';
    const vFrontHolster = frontPos.version;
    const vBackHolster = backPos.version;
    for (let i = 0; i < 10; i++) {
      vm.update(sim.player, 2.0 + i * 0.016, 0.016, true, 0, 0);
    }
    assert.equal(
      frontPos.version,
      vFrontHolster,
      'Holstered Flag Pistol must skip cloth vertex updates',
    );
    assert.equal(backPos.version, vBackHolster);

    // Equipped Flag Pistol while viewmodels hidden (visible=false) -> ZERO cloth vertex uploads!
    sim.player.equippedWeapon = 'flag_pistol';
    for (let i = 0; i < 5; i++) {
      vm.update(sim.player, 3.0 + i * 0.016, 0.016, false, 0, 0);
    }
    assert.equal(
      frontPos.version,
      vFrontHolster,
      'Hidden viewmodels must skip Flag Pistol cloth vertex updates',
    );
    clearPbrTextureCache();
  });
});

test('WarrantyVoidSim.stepConfettiZones prunes expired zones in-place without allocating a new array', () => {
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  sim.reset('librarian', 'playing');
  sim.time = 10;
  sim.confettiZones.push(
    { id: 1, x: 0, z: 0, expiresAt: 8 },
    { id: 2, x: 1, z: 1, expiresAt: 15 },
    { id: 3, x: 2, z: 2, expiresAt: 9 },
    { id: 4, x: 3, z: 3, expiresAt: 20 },
  );
  const arrRef = sim.confettiZones;
  sim.step(0.016, { forward: 0, right: 0, yaw: 0, pitch: 0, sprint: false, crouch: false });
  assert.equal(sim.confettiZones, arrRef, 'confettiZones must be pruned in-place');
  assert.equal(sim.confettiZones.length, 2);
  assert.equal(sim.confettiZones[0]!.x, 1);
  assert.equal(sim.confettiZones[1]!.x, 3);
});

test('procedural PBR textures pack bump+roughness into RGFormat/RedFormat DataTextures, release canvases, clear cache, and stay <=16 samplers', () => {
  withMockCanvasDocument((canvases) => {
    clearPbrTextureCache();

    const knurl = createKnurledMetalPbr();
    const hazard = createSafetyYellowHazardPbr();
    const steel = createBluedSteelPbr();
    const walnut1 = createWalnutWoodPbr();
    const walnut2 = createWalnutWoodPbr();
    const latex = createLatexRubberPbr();
    const breaker = createBreakerPanelPbr();
    const grenade = createDudGrenadePbr();
    const flag = createWovenBangFlagPbr();
    const damask = createLibraryDamaskPbr();
    const portrait = createArchivePortraitTexture();
    const plaque = createBrassPlaqueTexture('ARCHIVE', 'SILENCE');
    const nameTag = createGaryNameTagTexture();

    // Cached walnut returns same instance until cleared
    assert.equal(walnut1, walnut2);

    // Paired bump + roughness share a single RGFormat DataTexture
    for (const set of [knurl, hazard, steel, walnut1, latex, breaker]) {
      assert.ok(set.map instanceof THREE.DataTexture);
      assert.equal(set.map.format, THREE.RGBAFormat);
      assert.equal(set.map.flipY, true);
      assert.equal(set.map.generateMipmaps, true);
      assert.equal(set.map.minFilter, THREE.LinearMipmapLinearFilter);
      assert.equal(set.map.magFilter, THREE.LinearFilter);
      assert.ok(set.bumpMap instanceof THREE.DataTexture);
      assert.equal(set.bumpMap, set.roughnessMap, 'Paired bump & roughness must share one RGFormat texture');
      assert.equal(set.bumpMap.format, THREE.RGFormat);
      assert.equal(set.bumpMap.flipY, true);
      assert.equal(set.bumpMap.generateMipmaps, true);
    }

    // Standalone bump maps use 1-channel RedFormat DataTexture
    for (const set of [grenade, flag, damask]) {
      assert.ok(set.map instanceof THREE.DataTexture);
      assert.equal(set.map.format, THREE.RGBAFormat);
      assert.ok(set.bumpMap instanceof THREE.DataTexture);
      assert.equal(set.bumpMap.format, THREE.RedFormat);
      assert.equal(set.roughnessMap, undefined);
      assert.equal(set.bumpMap.flipY, true);
    }

    // Standalone albedo textures are RGBA DataTextures with flipY=true
    for (const tex of [portrait, plaque, nameTag]) {
      assert.ok(tex instanceof THREE.DataTexture);
      assert.equal(tex.format, THREE.RGBAFormat);
      assert.equal(tex.flipY, true);
      assert.equal(tex.colorSpace, THREE.SRGBColorSpace);
    }

    // Every created <canvas> backing store was released (0x0)
    assert.ok(canvases.length >= 25);
    for (const c of canvases) {
      assert.ok(c.initialWidth > 0 && c.initialHeight > 0);
      assert.equal(c.width, 0);
      assert.equal(c.height, 0);
    }

    // Check WebGL2 fragment sampler count <= 16 on packed RGFormat material + dynamic bounce
    const baseStandardSamplers = new Set(extractFragmentSamplers(THREE.ShaderLib.standard.fragmentShader));
    const breakerMat = new THREE.MeshStandardMaterial({
      name: 'BreakerFacePacked',
      map: breaker.map,
      bumpMap: breaker.bumpMap,
      roughnessMap: breaker.roughnessMap,
    });
    applyArchiveDynamicBounce(new THREE.Mesh(new THREE.BoxGeometry(), breakerMat));
    const shader = {
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
      uniforms: {} as Record<string, THREE.IUniform<unknown>>,
    };
    breakerMat.onBeforeCompile(
      shader as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );
    const customSamplers = extractFragmentSamplers(shader.fragmentShader).filter(
      (name) => !baseStandardSamplers.has(name),
    );
    // 3 scene samplers + 3 material slots (map, bumpMap, roughnessMap) + custom bounce samplers <= 16
    assert.ok(3 + 3 + customSamplers.length <= 16, `Sampler cap exceeded: ${3 + 3 + customSamplers.length}`);

    // clearPbrTextureCache disposes cached walnut textures and forces fresh allocation next time
    let disposedCount = 0;
    const origMapDispose = walnut1.map.dispose.bind(walnut1.map);
    const origBrDispose = walnut1.bumpMap.dispose.bind(walnut1.bumpMap);
    walnut1.map.dispose = () => {
      disposedCount += 1;
      origMapDispose();
    };
    walnut1.bumpMap.dispose = () => {
      disposedCount += 1;
      origBrDispose();
    };
    clearPbrTextureCache();
    assert.equal(disposedCount, 2, 'clearPbrTextureCache must dispose map and shared RG bump/roughness once each');
    const walnut3 = createWalnutWoodPbr();
    assert.notEqual(walnut3, walnut1);
    clearPbrTextureCache();
  });
});

test('ArchiveAudioEngine bounds fetch/decode concurrency, evicts raw buffers without slice(), and clears all maps in dispose()', async () => {
  const prevFetch = globalThis.fetch;
  let activeFetches = 0;
  let maxConcurrentFetches = 0;

  globalThis.fetch = (async () => {
    activeFetches += 1;
    maxConcurrentFetches = Math.max(maxConcurrentFetches, activeFetches);
    await new Promise((r) => setTimeout(r, 2));
    activeFetches -= 1;
    return {
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(16),
    } as unknown as Response;
  }) as typeof fetch;

  try {
    const audio = new ArchiveAudioEngine();
    await audio.preloadBuffers();
    assert.ok(maxConcurrentFetches <= 4, `Expected fetch concurrency <= 4, got ${maxConcurrentFetches}`);
    assert.ok(maxConcurrentFetches >= 2, `Expected parallel fetches up to 4, got ${maxConcurrentFetches}`);

    const priv = audio as unknown as {
      ctx: unknown;
      noiseBuffer: unknown;
      rawBuffers: Map<string, ArrayBuffer>;
      decodedBuffers: Map<string, AudioBuffer>;
      rawVoiceBuffers: Map<string, ArrayBuffer>;
      decodedVoiceBuffers: Map<string, AudioBuffer>;
      decodeAllBuffers: () => void;
      ensureVoiceDecoded: (id: 'mara_intro_librarian') => Promise<AudioBuffer | null>;
    };
    assert.equal(priv.rawBuffers.size, 34);

    // Track exact ArrayBuffer identities passed to decodeAudioData (must NOT be .slice(0) clones!)
    const originalRawSet = new Set<ArrayBuffer>(priv.rawBuffers.values());
    let activeDecodes = 0;
    let maxConcurrentDecodes = 0;
    let sliceUsedCount = 0;
    const decodeOrder: string[] = [];
    const bufToKey = new Map<ArrayBuffer, string>();
    for (const [k, ab] of priv.rawBuffers.entries()) {
      bufToKey.set(ab, k);
    }

    const fakeVoiceAb = new ArrayBuffer(32);
    priv.rawVoiceBuffers.set('mara_intro_librarian', fakeVoiceAb);
    originalRawSet.add(fakeVoiceAb);

    const fakeCtx = {
      state: 'running',
      async decodeAudioData(ab: ArrayBuffer) {
        if (!originalRawSet.has(ab)) sliceUsedCount += 1;
        const key = bufToKey.get(ab);
        if (key) decodeOrder.push(key);
        activeDecodes += 1;
        maxConcurrentDecodes = Math.max(maxConcurrentDecodes, activeDecodes);
        await new Promise((r) => setTimeout(r, 2));
        activeDecodes -= 1;
        return { duration: 1.0 } as unknown as AudioBuffer;
      },
      close() {
        return Promise.resolve();
      },
    };
    priv.ctx = fakeCtx;
    priv.noiseBuffer = { duration: 2.0 };

    priv.decodeAllBuffers();
    const voiceDecoded = await priv.ensureVoiceDecoded('mara_intro_librarian');
    assert.ok(voiceDecoded);
    assert.equal(priv.rawVoiceBuffers.size, 0, 'rawVoiceBuffers must evict entry immediately on decode');
    assert.equal(priv.decodedVoiceBuffers.size, 1);

    // Wait for bounded SFX decode queue to drain
    const deadline = Date.now() + 2000;
    while (priv.decodedBuffers.size < 34 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 5));
    }

    assert.equal(priv.decodedBuffers.size, 34);
    assert.equal(priv.rawBuffers.size, 0, 'rawBuffers must be completely evicted once decoded');
    assert.equal(sliceUsedCount, 0, 'decodeAudioData must receive raw ArrayBuffers directly without .slice(0)');
    assert.ok(maxConcurrentDecodes <= 3, `Expected decode concurrency <= 3, got ${maxConcurrentDecodes}`);

    // First 4 decoded SFX must be the 4 looping beds!
    assert.deepEqual(
      new Set(decodeOrder.slice(0, 4)),
      new Set(['ambience', 'rainAmbience', 'heartbeat', 'breath']),
      `Looping beds must decode first, got ${decodeOrder.slice(0, 6).join(', ')}`,
    );

    // dispose() clears all 4 maps + noiseBuffer + ctx
    audio.dispose();
    assert.equal(priv.rawBuffers.size, 0);
    assert.equal(priv.decodedBuffers.size, 0);
    assert.equal(priv.rawVoiceBuffers.size, 0);
    assert.equal(priv.decodedVoiceBuffers.size, 0);
    assert.equal(priv.noiseBuffer, null);
    assert.equal(priv.ctx, null);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('HorrorFilmPass disables depthTest/depthWrite, main.ts drops default depth/stencil & sequences boot/merge, and index.html preloads core assets', () => {
  withMockCanvasDocument(() => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.06, 48);
    const stubRenderer = {
      getSize(target: THREE.Vector2) {
        return target.set(1280, 720);
      },
      getPixelRatio() {
        return 1;
      },
      setRenderTarget() {},
      getRenderTarget() {
        return null;
      },
    } as unknown as THREE.WebGLRenderer;

    const post = createHorrorPostPipeline(stubRenderer, scene, camera, false, { isPhone: false, pixelRatio: 1 });
    assert.equal(post.filmPass.material.depthTest, false);
    assert.equal(post.filmPass.material.depthWrite, false);
    post.dispose();
  });

  const root = new URL('../', import.meta.url);
  const indexHtml = readFileSync(new URL('index.html', root), 'utf8');
  assert.match(indexHtml, /<link\s+rel="preload"\s+href="\.\/archive_manifest\.json"\s+as="fetch"\s+crossorigin\s*\/>/);
  assert.match(indexHtml, /<link\s+rel="preload"\s+href="\.\/models\/archive\.glb"\s+as="fetch"\s+crossorigin\s*\/>/);

  const mainSrc = readFileSync(new URL('src/main.ts', root), 'utf8');
  // Default framebuffer drops unused depth & stencil buffers
  assert.match(mainSrc, /new THREE\.WebGLRenderer\(\{[\s\S]*?depth:\s*false[\s\S]*?stencil:\s*false/);
  // Cold-boot network fetches kick off before FirstPersonViewmodels & WorldDynamicObjects construction,
  // while HDR fetch stays gated on !isSoftwareGl (still before viewmodel/world PBR generation!)
  const manifestFetchIdx = mainSrc.indexOf("fetch('./archive_manifest.json')");
  const archiveGlbIdx = mainSrc.indexOf("gltfLoader.loadAsync('./models/archive.glb')");
  const swGlIdx = mainSrc.indexOf('const isSoftwareGl =');
  const hdrFetchIdx = mainSrc.indexOf("new HDRLoader().loadAsync('./hdr/env_archive.hdr')");
  const viewmodelsCtorIdx = mainSrc.indexOf('new FirstPersonViewmodels(');
  const worldObjectsCtorIdx = mainSrc.indexOf('new WorldDynamicObjects(');
  assert.ok(manifestFetchIdx > 0 && manifestFetchIdx < viewmodelsCtorIdx);
  assert.ok(archiveGlbIdx > 0 && archiveGlbIdx < worldObjectsCtorIdx);
  assert.ok(swGlIdx > 0 && hdrFetchIdx > swGlIdx && hdrFetchIdx < viewmodelsCtorIdx);
  assert.match(mainSrc, /isSoftwareGl\s*\?\s*Promise\.resolve\(null\)\s*:\s*new HDRLoader\(\)\.loadAsync\('\.\/hdr\/env_archive\.hdr'\)/);
  // Static archive merge runs strictly AFTER applyArchiveLightmapBounce
  const bounceIdx = mainSrc.indexOf('applyArchiveLightmapBounce(archiveGltf.scene)');
  const mergeIdx = mainSrc.indexOf('mergeStaticArchiveGeometry(archiveGltf.scene)');
  const freezeIdx = mainSrc.indexOf('freezeStaticTransforms(archiveGltf.scene)');
  assert.ok(bounceIdx > 0 && mergeIdx > bounceIdx && freezeIdx > mergeIdx);
  // Teardown clears cached procedural PBR textures
  assert.ok(mainSrc.includes('clearPbrTextureCache()'));
});
