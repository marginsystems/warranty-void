import * as THREE from 'three';
import { REMIX } from '../remix.config.ts';
import type { WarrantyVoidSim } from '../sim/game-sim.ts';
import type { LayoutData } from '../sim/types.ts';
import { applyArchiveDynamicBounce } from './archive-bounce.ts';
import { freezeStaticTransforms, mergeStaticMeshesByMaterial } from './lightmap-material.ts';
import {
  canvasToDataTexture,
  createArchivePortraitTexture,
  createBrassPlaqueTexture,
  createBreakerPanelPbr,
  createLibraryDamaskPbr,
  createWalnutWoodPbr,
} from './pbr-textures.ts';

interface ConfettiParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  avx: number;
  avy: number;
  avz: number;
  settled: boolean;
  life: number;
  maxLife: number;
}

interface SoundRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
  maxRadius: number;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
}

interface MusicNoteSprite {
  sprite: THREE.Sprite;
  phase: number;
  baseX: number;
  baseY: number;
  baseZ: number;
}

function createWarrantyCardTexture(title: string): THREE.DataTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ead9b3';
  ctx.fillRect(0, 0, 256, 160);
  ctx.strokeStyle = '#6c5234';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 240, 144);
  ctx.fillStyle = '#a81e1e';
  ctx.font = 'bold 26px "Courier New", monospace';
  ctx.fillText('WARRANTY VOID', 22, 48);
  ctx.fillStyle = '#282018';
  ctx.font = 'bold 18px "Courier New", monospace';
  ctx.fillText(title.slice(0, 20), 22, 92);
  ctx.font = '14px "Courier New", monospace';
  ctx.fillText('NO REFUNDS / AS-IS', 22, 128);
  return canvasToDataTexture(c, ctx, true, 1, 1, true);
}

function createMusicNoteTexture(glyph: string): THREE.DataTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 64, 64);
  ctx.font = 'bold 46px serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = '#3dff9a';
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#c8ffe2';
  ctx.fillText(glyph, 32, 34);
  return canvasToDataTexture(c, ctx, true, 1, 1, true);
}

/**
 * Dynamic & Architectural Hero World Objects:
 * - Museum-grade Central Reading Hall centerpiece wall (damask paneling, mahogany wainscoting,
 *   gilded Victorian Archivist oil portrait, brass dedication plaque, flickering antique wall sconces!)
 * - Dark mahogany library aisle endcaps + brass Dewey index plaques on tall book stacks!
 * - Industrial 60A painted-steel Exit Shutter Breaker Panel with copper fuse clips & spark flashes!
 * - Corrugated Steel Exit Shutter, 5 glowing Ceramic Fuses, 4 Warranty Cards,
 *   Reception Phone with animated floating musical note particles, 3D Instanced Confetti & Dust Motes.
 */
export class WorldDynamicObjects {
  readonly group = new THREE.Group();

  private readonly shutterDoor: THREE.Group;
  private readonly shutterBaseY: number;
  private readonly breakerLeds: THREE.MeshStandardMaterial[] = [];
  private readonly breakerFuses: THREE.Mesh[] = [];
  private readonly breakerLever: THREE.Group;
  private readonly breakerLight: THREE.PointLight;
  private readonly breakerSparkLight: THREE.PointLight | null;
  private readonly breakerPos = new THREE.Vector3();
  private sparkFlashTimer = 0;
  private readonly sparkPool: SparkParticle[] = [];
  private readonly sconceLights: THREE.PointLight[] = [];

  // Fuse geometry roots are detached from their permanently-visible PointLights -> ZERO WebGL shader recompiles on pickup!
  private readonly fuseMeshes = new Map<string, { root: THREE.Group; light: THREE.PointLight | null }>();
  private readonly tapeDecks = new Map<
    string,
    { root: THREE.Group; reelL: THREE.Mesh; reelR: THREE.Mesh; ledMat: THREE.MeshStandardMaterial }
  >();
  private readonly projectileMeshes = new Map<number, THREE.Group>();
  private readonly activeProjectileIds = new Set<number>();
  private readonly projectileDudLeds = new WeakMap<THREE.Group, THREE.Object3D>();
  private readonly chickenMeshPool: THREE.Group[] = [];
  private readonly grenadeMeshPool: THREE.Group[] = [];

  private readonly phoneRingMesh: THREE.Mesh;
  private readonly phoneLight: THREE.PointLight | null;
  private readonly musicNotes: MusicNoteSprite[] = [];

  // Confetti InstancedMesh
  private readonly confettiMesh: THREE.InstancedMesh;
  private readonly confettiParticles: ConfettiParticle[] = [];
  private readonly confettiMax = 360;
  private confettiDirty = false;
  private readonly dummy = new THREE.Object3D();

  // Blast flash sphere
  private readonly blastSphere: THREE.Mesh;
  private readonly blastMat: THREE.MeshBasicMaterial;
  private blastTimer = 0;

  // Pooled acoustic floor rings (zero runtime material allocations!)
  private readonly soundRingPool: SoundRing[] = [];
  private soundRingCursor = 0;
  private readonly ringGeo = new THREE.RingGeometry(0.84, 1.0, 32);

  // Floating atmospheric dust motes + creeping floor mist + moonlight shafts + phantom shadow apparition
  private readonly dustPoints: THREE.Points;
  private readonly rainLines: THREE.LineSegments;
  private readonly rainPosAttr: THREE.BufferAttribute;
  private readonly rainDropCount = 130;
  private readonly exitBeaconMat: THREE.MeshStandardMaterial;
  private readonly mistSprites: Array<{ sprite: THREE.Sprite; baseX: number; baseZ: number; phase: number; speed: number }> = [];
  private readonly moonShaftMats: THREE.MeshBasicMaterial[] = [];
  private readonly sconceGlobeMats: THREE.MeshStandardMaterial[] = [];
  private readonly phantomGroup: THREE.Group;
  private phantomTimer = 0;
  private phantomDuration = 0.42;
  private readonly phantomStart = new THREE.Vector3();
  private readonly phantomEnd = new THREE.Vector3();
  private readonly lowPowerSoftwareGl: boolean;

  constructor(layout: LayoutData, lowPowerSoftwareGl = false) {
    this.lowPowerSoftwareGl = lowPowerSoftwareGl;
    this.ringGeo.rotateX(-Math.PI * 0.5);

    const walnutPbr = createWalnutWoodPbr();
    const matMahogany = new THREE.MeshStandardMaterial({
      map: walnutPbr.map,
      bumpMap: walnutPbr.bumpMap,
      bumpScale: 0.008,
      roughnessMap: walnutPbr.roughnessMap,
      color: new THREE.Color(0x5b3b28),
      roughness: 0.56,
      metalness: 0.06,
    });
    const matBrass = new THREE.MeshStandardMaterial({
      color: 0xc99c42,
      roughness: 0.28,
      metalness: 0.90,
    });
    const matCopper = new THREE.MeshStandardMaterial({
      color: 0xd47b46,
      roughness: 0.25,
      metalness: 0.92,
    });

    // -------------------------------------------------------------
    // 0A. HERO CENTRAL READING HALL CENTERPIECE WALL (Z = -3.61)
    //     Replaces blank grey wall behind The Librarian & Gary with museum-grade architecture!
    // -------------------------------------------------------------
    this.buildHeroCentralWall(matMahogany, matBrass, lowPowerSoftwareGl);

    // -------------------------------------------------------------
    // 0B. LIBRARY BOOKSTACK ENDCAPS & BRASS DEWEY PLAQUES
    //     Dresses exposed blond-wood end panels (e.g. shelf_nw in West Stacks corridor!)
    // -------------------------------------------------------------
    this.buildBookstackEndcaps(layout, matMahogany, matBrass);

    // -------------------------------------------------------------
    // 1. MOVABLE CORRUGATED STEEL EXIT SHUTTER
    // -------------------------------------------------------------
    const sh = layout.exitShutter;
    this.shutterDoor = new THREE.Group();
    this.shutterBaseY = 0;
    const matSteel = new THREE.MeshStandardMaterial({ color: 0x30353c, roughness: 0.44, metalness: 0.80 });
    const matRib = new THREE.MeshStandardMaterial({ color: 0x22262c, roughness: 0.52, metalness: 0.76 });
    const matHazard = new THREE.MeshStandardMaterial({ color: 0xd9a014, roughness: 0.45, metalness: 0.15 });

    const slab = new THREE.Mesh(new THREE.BoxGeometry(sh.width, sh.height, 0.08), matSteel);
    slab.position.set(0, sh.height * 0.5, 0);
    slab.castShadow = true;
    slab.receiveShadow = true;
    this.shutterDoor.add(slab);

    const slatsGroup = new THREE.Group();
    for (let i = 0; i < 11; i++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(sh.width - 0.04, 0.055, 0.105), matRib);
      slat.position.set(0, 0.24 + i * 0.23, 0);
      slatsGroup.add(slat);
    }
    mergeStaticMeshesByMaterial(slatsGroup);
    for (const child of [...slatsGroup.children]) {
      this.shutterDoor.add(child);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(sh.width - 0.06, 0.14, 0.12), matHazard);
    bar.position.set(0, 0.09, 0);
    this.shutterDoor.add(bar);

    this.shutterDoor.position.set(sh.x, this.shutterBaseY, sh.z - 0.08);
    this.group.add(this.shutterDoor);

    // Industrial caged Emergency Exit Beacon mounted above the South Steel Shutter
    const beaconGroup = new THREE.Group();
    beaconGroup.position.set(sh.x, sh.height + 0.16, sh.z - 0.16);
    const beaconBase = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.10, 0.06, 14), matSteel);
    beaconGroup.add(beaconBase);
    this.exitBeaconMat = new THREE.MeshStandardMaterial({
      color: 0xff2820,
      emissive: new THREE.Color(0xff1e14),
      emissiveIntensity: 3.4,
      roughness: 0.18,
    });
    const beaconDome = new THREE.Mesh(new THREE.SphereGeometry(0.068, 14, 10), this.exitBeaconMat);
    beaconDome.scale.set(1.0, 1.25, 1.0);
    beaconDome.position.y = -0.06;
    beaconGroup.add(beaconDome);
    const cageRing = new THREE.Mesh(new THREE.TorusGeometry(0.078, 0.006, 6, 16), matBrass);
    cageRing.rotation.x = Math.PI * 0.5;
    cageRing.position.y = -0.06;
    beaconGroup.add(cageRing);
    this.group.add(beaconGroup);

    // -------------------------------------------------------------
    // 2. INDUSTRIAL 60A WEATHRED-STEEL 5-SLOT BREAKER PANEL
    // -------------------------------------------------------------
    const bp = layout.breakerPanel;
    const bpGroup = new THREE.Group();
    bpGroup.position.set(bp.x, bp.y, bp.z - 0.10);
    this.breakerPos.set(bp.x, bp.y + 0.05, bp.z - 0.22);

    const breakerPbr = createBreakerPanelPbr();
    const matBreakerFace = new THREE.MeshStandardMaterial({
      map: breakerPbr.map,
      bumpMap: breakerPbr.bumpMap,
      bumpScale: 0.012,
      roughnessMap: breakerPbr.roughnessMap,
      roughness: 0.54,
      metalness: 0.68,
    });
    // Faceplate flush over cabinet front (facing -Z toward player!)
    const faceplate = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.96, 0.03), matBreakerFace);
    faceplate.position.set(0, 0, 0.005);
    faceplate.receiveShadow = true;
    bpGroup.add(faceplate);

    const matPorcelain = new THREE.MeshStandardMaterial({ color: 0x161414, roughness: 0.32, metalness: 0.12 });
    const matFuseLit = new THREE.MeshStandardMaterial({
      color: 0xffe4a0,
      emissive: new THREE.Color(0xff9c24),
      emissiveIntensity: 3.1,
      roughness: 0.2,
    });

    const bpStaticGroup = new THREE.Group();
    for (let i = 0; i < 5; i++) {
      const sx = -0.245 + i * 0.122;
      // Industrial bezel + Red -> Emerald Green LED indicator!
      const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.005, 8, 16), matSteel);
      bezel.position.set(sx, 0.23, -0.015);
      bpStaticGroup.add(bezel);

      const ledMat = new THREE.MeshStandardMaterial({
        color: 0xff2620,
        emissive: new THREE.Color(0xff1e18),
        emissiveIntensity: 3.4,
        roughness: 0.2,
      });
      this.breakerLeds.push(ledMat);
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.020, 12, 8), ledMat);
      led.position.set(sx, 0.23, -0.020);
      bpGroup.add(led);

      // Recessed dark porcelain fuse cradle + upper & lower copper spring clips!
      const cradle = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.21, 0.045), matPorcelain);
      cradle.position.set(sx, 0.02, -0.014);
      bpStaticGroup.add(cradle);

      for (const cy of [-0.075, 0.075]) {
        const clip = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.026, 0.036), matCopper);
        clip.position.set(sx, 0.02 + cy, -0.032);
        bpStaticGroup.add(clip);
      }

      // Physical installed ceramic fuse cartridge (with brass end caps!)
      const fuseMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 0.145, 14), matFuseLit);
      fuseMesh.position.set(sx, 0.02, -0.038);
      fuseMesh.visible = false;
      bpGroup.add(fuseMesh);
      this.breakerFuses.push(fuseMesh);
    }
    mergeStaticMeshesByMaterial(bpStaticGroup);
    for (const child of [...bpStaticGroup.children]) {
      bpGroup.add(child);
    }

    // Chunky Master Exit Lever on right side of breaker cabinet
    this.breakerLever = new THREE.Group();
    this.breakerLever.position.set(0.41, -0.14, -0.01);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.28, 8), matBrass);
    arm.position.set(0, 0.14, -0.04);
    this.breakerLever.add(arm);
    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, 0.12, 10),
      new THREE.MeshStandardMaterial({ color: 0xb81f18, roughness: 0.45 }),
    );
    handle.rotation.z = Math.PI * 0.5;
    handle.position.set(0.055, 0.27, -0.04);
    this.breakerLever.add(handle);
    this.breakerLever.rotation.x = 2.35;
    bpGroup.add(this.breakerLever);

    this.breakerLight = new THREE.PointLight(0xff2c1a, 1.9, 4.8, 1.8);
    this.breakerLight.position.set(0, 0.22, -0.36);
    bpGroup.add(this.breakerLight);

    // Momentary electric spark flash light when a fuse slots in! (Omitted on CPU software rasterizers to cut light loop cost!)
    if (!lowPowerSoftwareGl) {
      this.breakerSparkLight = new THREE.PointLight(0x88e8ff, 0, 5.0, 2.0);
      this.breakerSparkLight.position.set(0, 0.04, -0.26);
      bpGroup.add(this.breakerSparkLight);
    } else {
      this.breakerSparkLight = null;
    }
    this.group.add(bpGroup);

    // -------------------------------------------------------------
    // 3. 5 COLLECTIBLE GLOWING CERAMIC FUSE CARTRIDGES
    // -------------------------------------------------------------
    const fuseGlassMat = new THREE.MeshStandardMaterial({
      color: 0xffd680,
      emissive: new THREE.Color(0xff9820),
      emissiveIntensity: 3.4,
      roughness: 0.18,
    });
    for (const f of layout.fuses) {
      const fRoot = new THREE.Group();
      fRoot.position.set(f.x, f.y + 0.09, f.z);

      const core = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.19, 14), fuseGlassMat);
      core.rotation.z = Math.PI * 0.35;
      fRoot.add(core);
      for (const endY of [-0.105, 0.105]) {
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.040, 0.040, 0.036, 14), matBrass);
        cap.position.set(-Math.sin(Math.PI * 0.35) * endY, Math.cos(Math.PI * 0.35) * endY, 0);
        cap.rotation.z = Math.PI * 0.35;
        fRoot.add(cap);
      }

      // CRITICAL FIX: Attach PointLight directly to this.group (NOT fRoot) so hiding fRoot on pickup
      // NEVER changes NUM_POINT_LIGHTS and NEVER triggers a WebGL2 shader recompile freeze!
      let pt: THREE.PointLight | null = null;
      if (!lowPowerSoftwareGl) {
        pt = new THREE.PointLight(0xff9828, 1.55, 3.8, 2.0);
        pt.position.set(f.x, f.y + 0.27, f.z);
        this.group.add(pt);
      }

      this.group.add(fRoot);
      this.fuseMeshes.set(f.id, { root: fRoot, light: pt });
    }

    // Pre-allocate breaker spark pool (14 meshes) -> ZERO allocations/shader compiles on fuse install!
    const sparkGeo = new THREE.BoxGeometry(0.018, 0.018, 0.018);
    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xb8f4ff });
    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(sparkGeo, sparkMat);
      m.visible = false;
      this.group.add(m);
      this.sparkPool.push({ mesh: m, vx: 0, vy: 0, vz: 0, age: 1, maxAge: 0.25 });
    }

    // Pre-allocate acoustic ring pool (8 rings) -> ZERO runtime material allocations!
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffcc40,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.ringGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.soundRingPool.push({ mesh, mat, age: 1, maxAge: 0.85, maxRadius: 3.0 });
    }

    // Pre-allocate projectile mesh pools (1 rubber chicken + 2 dud grenades) -> ZERO first-throw hitch!
    for (let i = 0; i < 2; i++) {
      const ch = this.createProjectileMesh('rubber_chicken');
      ch.visible = false;
      this.group.add(ch);
      this.chickenMeshPool.push(ch);

      const gr = this.createProjectileMesh('dud_grenade');
      gr.visible = false;
      this.group.add(gr);
      this.grenadeMeshPool.push(gr);
    }

    // -------------------------------------------------------------
    // 4. 4 VINTAGE DICTAPHONE EVIDENCE TAPE RECORDERS & WARRANTY DOSSIERS
    // -------------------------------------------------------------
    const matBakelite = new THREE.MeshStandardMaterial({ color: 0x1a1715, roughness: 0.42, metalness: 0.14 });
    const matReel = new THREE.MeshStandardMaterial({ color: 0xcaa04e, roughness: 0.28, metalness: 0.88 });
    const matTapeHub = new THREE.MeshStandardMaterial({ color: 0x100c0b, roughness: 0.72, metalness: 0.05 });

    for (const c of layout.warrantyCards) {
      const deckRoot = new THREE.Group();
      deckRoot.position.set(c.x, c.y + 0.004, c.z);
      deckRoot.rotation.y = 0.28;

      // Stamped manilla warranty dossier tucked right beside the tape recorder
      const cardMat = new THREE.MeshStandardMaterial({
        map: createWarrantyCardTexture(c.item),
        roughness: 0.65,
        emissive: new THREE.Color(0x282014),
        emissiveIntensity: 0.42,
      });
      const cardMesh = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.006, 0.14), cardMat);
      cardMesh.position.set(-0.08, 0.004, 0.03);
      cardMesh.rotation.y = -0.18;
      deckRoot.add(cardMesh);

      // Sculpted vintage Bakelite-and-brass microcassette dictaphone deck!
      const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.044, 0.115), matBakelite);
      chassis.position.set(0.08, 0.022, -0.02);
      chassis.castShadow = true;
      deckRoot.add(chassis);

      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.164, 0.008, 0.119), matBrass);
      trim.position.set(0.08, 0.044, -0.02);
      deckRoot.add(trim);

      // Dual animated spinning metallic tape reels!
      const reelGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.009, 14);
      const reelL = new THREE.Mesh(reelGeo, matReel);
      reelL.position.set(0.052, 0.052, -0.026);
      const hubL = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.011, 0.005), matTapeHub);
      reelL.add(hubL);
      deckRoot.add(reelL);

      const reelR = new THREE.Mesh(reelGeo, matReel);
      reelR.position.set(0.108, 0.052, -0.026);
      const hubR = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.011, 0.005), matTapeHub);
      reelR.add(hubR);
      deckRoot.add(reelR);

      // Blinking glowing amber-red standby recording LED (unmistakable visual beacon in dark aisles!)
      const ledMat = new THREE.MeshStandardMaterial({
        color: 0xff5a2a,
        emissive: new THREE.Color(0xff4218),
        emissiveIntensity: 3.8,
        roughness: 0.2,
      });
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.009, 10, 8), ledMat);
      led.position.set(0.145, 0.050, 0.024);
      deckRoot.add(led);

      this.group.add(deckRoot);
      this.tapeDecks.set(c.id, { root: deckRoot, reelL, reelR, ledMat });
    }

    // -------------------------------------------------------------
    // 5. RECEPTION DESK PHONE HOLD-MUSIC RING & FLOATING MUSICAL NOTES
    // -------------------------------------------------------------
    const ph = layout.deskPhone;
    const phoneRingMat = new THREE.MeshBasicMaterial({
      color: 0x5effa2,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
    });
    this.phoneRingMesh = new THREE.Mesh(new THREE.RingGeometry(0.14, 0.19, 24), phoneRingMat);
    this.phoneRingMesh.rotation.x = -Math.PI * 0.5;
    this.phoneRingMesh.position.set(ph.x, ph.y + 0.18, ph.z);
    this.phoneRingMesh.visible = false;
    this.group.add(this.phoneRingMesh);

    if (!lowPowerSoftwareGl) {
      this.phoneLight = new THREE.PointLight(0x4aff94, 0.0, 4.5, 1.8);
      this.phoneLight.position.set(ph.x, ph.y + 0.35, ph.z);
      this.group.add(this.phoneLight);
    } else {
      this.phoneLight = null;
    }

    const noteTex1 = createMusicNoteTexture('♪');
    const noteTex2 = createMusicNoteTexture('♫');
    for (let i = 0; i < 6; i++) {
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: i % 2 === 0 ? noteTex1 : noteTex2,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
        }),
      );
      sp.scale.set(0.22, 0.22, 1);
      sp.visible = false;
      this.group.add(sp);
      this.musicNotes.push({
        sprite: sp,
        phase: (i / 6) * Math.PI * 2,
        baseX: ph.x + (Math.random() - 0.5) * 0.35,
        baseY: ph.y + 0.22,
        baseZ: ph.z + (Math.random() - 0.5) * 0.35,
      });
    }

    // -------------------------------------------------------------
    // 6. 3D INSTANCED CONFETTI SYSTEM
    // -------------------------------------------------------------
    const confGeo = new THREE.PlaneGeometry(0.054, 0.032);
    const confMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.28,
      metalness: 0.25,
      side: THREE.DoubleSide,
      emissive: new THREE.Color(0x141414),
      emissiveIntensity: 0.22,
    });
    this.confettiMesh = new THREE.InstancedMesh(confGeo, confMat, this.confettiMax);
    this.confettiMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.confettiMesh.frustumCulled = false;
    this.confettiMesh.count = 0;
    this.confettiMesh.visible = false;

    const palette = REMIX.weapons.confettiColors;
    const tmpCol = new THREE.Color();
    for (let i = 0; i < this.confettiMax; i++) {
      tmpCol.setHex(palette[i % palette.length]);
      this.confettiMesh.setColorAt(i, tmpCol);
    }
    if (this.confettiMesh.instanceColor) this.confettiMesh.instanceColor.needsUpdate = true;
    this.group.add(this.confettiMesh);

    // -------------------------------------------------------------
    // 7. DUD GRENADE BLAST SHOCKWAVE SPHERE
    // -------------------------------------------------------------
    this.blastMat = new THREE.MeshBasicMaterial({
      color: 0xfff5d4,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.blastSphere = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), this.blastMat);
    this.blastSphere.visible = false;
    this.group.add(this.blastSphere);

    // -------------------------------------------------------------
    // 8. FLOATING MOONLIGHT DUST MOTES (SOFT CIRCULAR BOKEH)
    // -------------------------------------------------------------
    const moteCount = 320;
    const motePos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      motePos[i * 3] = (Math.random() - 0.5) * 22.0;
      motePos[i * 3 + 1] = 0.25 + Math.random() * 3.2;
      motePos[i * 3 + 2] = (Math.random() - 0.5) * 16.5;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));

    const moteCanvas = document.createElement('canvas');
    moteCanvas.width = 32;
    moteCanvas.height = 32;
    const mCtx = moteCanvas.getContext('2d')!;
    const grad = mCtx.createRadialGradient(16, 16, 1, 16, 16, 15);
    grad.addColorStop(0, 'rgba(220, 236, 255, 0.95)');
    grad.addColorStop(0.45, 'rgba(180, 212, 255, 0.45)');
    grad.addColorStop(1, 'rgba(140, 185, 255, 0.0)');
    mCtx.fillStyle = grad;
    mCtx.fillRect(0, 0, 32, 32);
    const moteTex = canvasToDataTexture(moteCanvas, mCtx, false, 1, 1, true);

    const moteMat = new THREE.PointsMaterial({
      color: 0xb8b2a2,
      map: moteTex,
      size: 0.038,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(moteGeo, moteMat);
    this.group.add(this.dustPoints);

    // 8B. Midnight Exterior Rain Streaks outside North Gothic Windows & South Exit Threshold (1 draw call!)
    const rainVerts = new Float32Array(this.rainDropCount * 2 * 3);
    for (let i = 0; i < this.rainDropCount; i++) {
      const isSouth = i >= 72;
      const rx = isSouth ? (Math.random() - 0.5) * 9.0 : (Math.random() - 0.5) * 16.0;
      const ry = Math.random() * 4.4;
      const rz = isSouth ? 9.25 + Math.random() * 4.2 : -9.25 - Math.random() * 1.4;
      const base = i * 6;
      rainVerts[base] = rx;
      rainVerts[base + 1] = ry;
      rainVerts[base + 2] = rz;
      rainVerts[base + 3] = rx - 0.06;
      rainVerts[base + 4] = ry - 0.36;
      rainVerts[base + 5] = rz;
    }
    const rainGeo = new THREE.BufferGeometry();
    this.rainPosAttr = new THREE.BufferAttribute(rainVerts, 3);
    this.rainPosAttr.setUsage(THREE.DynamicDrawUsage);
    rainGeo.setAttribute('position', this.rainPosAttr);
    const rainMat = new THREE.LineBasicMaterial({
      color: 0x8fb4e8,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, rainMat);
    this.rainLines.frustumCulled = false;
    // Exterior storm rain sits outside the perimeter glass (renderOrder = -1), so always draw it first
    this.rainLines.renderOrder = -2;
    this.group.add(this.rainLines);

    // -------------------------------------------------------------
    // 9. CREEPING GOTHIC FLOOR MIST, COBWEBS, CLAW SCRATCHES & MOONLIGHT SHAFTS
    // -------------------------------------------------------------
    this.buildGothicHorrorAtmosphere(layout);

    // Phantom hallway dart silhouette (tall pitch-black shadow that darts briefly across a doorway during fakeouts!)
    this.phantomGroup = new THREE.Group();
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x020204,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    const pBody = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.34, 1.95, 10), shadowMat);
    pBody.position.y = 1.02;
    const pHead = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), shadowMat);
    pHead.scale.set(0.85, 1.25, 0.9);
    pHead.position.y = 2.18;
    this.phantomGroup.add(pBody, pHead);
    this.phantomGroup.visible = false;
    this.group.add(this.phantomGroup);

    if (!this.lowPowerSoftwareGl) {
      applyArchiveDynamicBounce(this.group);
    }

    // Freeze all static world object & light transforms; keep animated/interactive roots dynamic
    const dynamicObjects = new Set<THREE.Object3D>([
      this.shutterDoor,
      this.breakerLever,
      this.phoneRingMesh,
      this.blastSphere,
      this.dustPoints,
      this.phantomGroup,
    ]);
    for (const entry of this.fuseMeshes.values()) dynamicObjects.add(entry.root);
    for (const deck of this.tapeDecks.values()) {
      dynamicObjects.add(deck.reelL);
      dynamicObjects.add(deck.reelR);
    }
    for (const n of this.musicNotes) dynamicObjects.add(n.sprite);
    for (const sp of this.sparkPool) dynamicObjects.add(sp.mesh);
    for (const r of this.soundRingPool) dynamicObjects.add(r.mesh);
    for (const ch of this.chickenMeshPool) dynamicObjects.add(ch);
    for (const gr of this.grenadeMeshPool) dynamicObjects.add(gr);
    for (const ms of this.mistSprites) dynamicObjects.add(ms.sprite);

    freezeStaticTransforms(this.group, dynamicObjects);
  }

  private buildGothicHorrorAtmosphere(layout: LayoutData): void {
    // 9A. Soft drifting ankle-height gothic floor mist sprites (16 soft radial wisps)
    const mistCanvas = document.createElement('canvas');
    mistCanvas.width = 128;
    mistCanvas.height = 128;
    const mc = mistCanvas.getContext('2d')!;
    const mg = mc.createRadialGradient(64, 64, 6, 64, 64, 62);
    mg.addColorStop(0.0, 'rgba(130, 152, 184, 0.34)');
    mg.addColorStop(0.45, 'rgba(92, 110, 138, 0.16)');
    mg.addColorStop(1.0, 'rgba(50, 62, 82, 0.0)');
    mc.fillStyle = mg;
    mc.fillRect(0, 0, 128, 128);
    const mistTex = canvasToDataTexture(mistCanvas, mc, false, 1, 1, true);

    const mistSpots: Array<[number, number]> = [
      [-8.0, -1.8], [-4.5, 0.5], [0.0, 0.6], [4.5, 0.5], [8.0, -1.8], [0.0, 5.8],
    ];
    for (let i = 0; i < mistSpots.length; i++) {
      const [mx, mz] = mistSpots[i];
      const mat = new THREE.SpriteMaterial({
        map: mistTex,
        color: 0x8ea4c2,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.position.set(mx, 0.34 + (i % 2) * 0.08, mz);
      sp.scale.set(2.5, 0.92, 1);
      this.group.add(sp);
      this.mistSprites.push({
        sprite: sp,
        baseX: mx,
        baseZ: mz,
        phase: i * 1.17,
        speed: 0.22 + (i % 3) * 0.05,
      });
    }

    // 9B. Lit Delicate Dusty Cobweb Corner Wisps (only shimmer faintly when your flashlight sweeps high!)
    const webCanvas = document.createElement('canvas');
    webCanvas.width = 256;
    webCanvas.height = 256;
    const wc = webCanvas.getContext('2d')!;
    wc.clearRect(0, 0, 256, 256);
    // Soft dusty cobweb corner haze
    const wg = wc.createRadialGradient(18, 18, 8, 24, 24, 195);
    wg.addColorStop(0.0, 'rgba(185, 190, 200, 0.32)');
    wg.addColorStop(0.45, 'rgba(160, 168, 180, 0.14)');
    wg.addColorStop(1.0, 'rgba(140, 148, 160, 0.0)');
    wc.fillStyle = wg;
    wc.fillRect(0, 0, 256, 256);
    wc.strokeStyle = 'rgba(200, 206, 214, 0.34)';
    wc.lineWidth = 0.9;
    for (let s = 0; s < 11; s++) {
      const ang = (s / 10) * Math.PI * 0.50;
      const len = 155 + Math.sin(s * 2.7) * 45;
      wc.beginPath();
      wc.moveTo(0, 0);
      wc.quadraticCurveTo(Math.cos(ang + 0.05) * len * 0.5, Math.sin(ang + 0.05) * len * 0.5, Math.cos(ang) * len, Math.sin(ang) * len);
      wc.stroke();
    }
    for (let r = 24; r < 165; r += 22) {
      wc.beginPath();
      for (let s = 0; s <= 10; s++) {
        const ang = (s / 10) * Math.PI * 0.50;
        const sag = r * (0.94 + 0.09 * Math.sin(s * 3.1 + r * 0.1));
        const x = Math.cos(ang) * sag;
        const y = Math.sin(ang) * sag;
        if (s === 0) wc.moveTo(x, y);
        else wc.lineTo(x, y);
      }
      wc.stroke();
    }
    const webTex = canvasToDataTexture(webCanvas, wc, false, 1, 1, true);
    // Lambert reacts cleanly to the player's flashlight without full 12-light GGX PBR overhead on alpha quads!
    const webMat = new THREE.MeshLambertMaterial({
      map: webTex,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const shelves = layout.obstacles.filter((o) => o.kind === 'shelf');
    // Share one PlaneGeometry across cobwebs while keeping each transparent plane separate for accurate depth sorting
    const cobwebGeo = new THREE.PlaneGeometry(0.68, 0.68);
    for (const s of shelves) {
      const web = new THREE.Mesh(cobwebGeo, webMat);
      web.position.set(
        s.x + (s.x < 0 ? s.sx * 0.5 + 0.28 : -s.sx * 0.5 - 0.28),
        s.h - 0.24,
        s.z - s.sz * 0.5 + 0.08,
      );
      if (s.x > 0) web.rotation.y = Math.PI;
      this.group.add(web);
    }

    // 9C. Flashlight-Revealed Jagged Wood Claw Gouges & Dried Blood Splinters (flush on mahogany endcaps!)
    const scratchCanvas = document.createElement('canvas');
    scratchCanvas.width = 256;
    scratchCanvas.height = 256;
    const sc = scratchCanvas.getContext('2d')!;
    sc.clearRect(0, 0, 256, 256);
    for (let k = 0; k < 4; k++) {
      const x0 = 62 + k * 24 + (k % 2) * 7;
      const y0 = 38 + k * 11;
      const x1 = x0 + 38 + (k % 3) * 8;
      const y1 = 198 + k * 6;
      // Dark splintered wood groove
      sc.strokeStyle = 'rgba(18, 9, 6, 0.88)';
      sc.lineWidth = 4.2 - k * 0.4;
      sc.lineCap = 'round';
      sc.beginPath();
      sc.moveTo(x0, y0);
      sc.bezierCurveTo(x0 + 12, y0 + 55, x1 - 14, y1 - 50, x1, y1);
      sc.stroke();
      // Subtle dried rusted-blood smudge along claw edge (only visible under direct flashlight!)
      sc.strokeStyle = 'rgba(68, 12, 10, 0.55)';
      sc.lineWidth = 1.6;
      sc.beginPath();
      sc.moveTo(x0 + 2, y0 + 8);
      sc.bezierCurveTo(x0 + 14, y0 + 60, x1 - 12, y1 - 48, x1 + 1, y1 - 12);
      sc.stroke();
    }
    const scratchTex = canvasToDataTexture(scratchCanvas, sc, false, 1, 1, true);
    const scratchMat = new THREE.MeshLambertMaterial({
      map: scratchTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    // Share one PlaneGeometry across claw scratches while keeping each transparent decal separately sorted
    const scratchGeo = new THREE.PlaneGeometry(0.56, 0.56);
    for (const s of shelves) {
      if (s.id === 'shelf_nw' || s.id === 'shelf_ne') {
        const m = new THREE.Mesh(scratchGeo, scratchMat);
        // Flush on south mahogany endcap face (capGroup at z + sz*0.5 + 0.015, board thickness 0.032 -> front at +0.033)
        m.position.set(s.x, 1.34, s.z + s.sz * 0.5 + 0.034);
        this.group.add(m);
      }
    }

    // 9D. Three Slanting Cold-Blue Volumetric Moonlight Shafts through North Gothic Windows (flare on Lightning!)
    const shaftCanvas = document.createElement('canvas');
    shaftCanvas.width = 128;
    shaftCanvas.height = 256;
    const shc = shaftCanvas.getContext('2d')!;
    const shg = shc.createLinearGradient(0, 0, 0, 256);
    shg.addColorStop(0.0, 'rgba(130, 178, 255, 0.0)');
    shg.addColorStop(0.18, 'rgba(130, 178, 255, 0.52)');
    shg.addColorStop(0.75, 'rgba(90, 138, 215, 0.16)');
    shg.addColorStop(1.0, 'rgba(60, 100, 175, 0.0)');
    shc.fillStyle = shg;
    shc.fillRect(0, 0, 128, 256);
    // Soft horizontal falloff so edges never look sharp
    shc.globalCompositeOperation = 'destination-in';
    const hGrad = shc.createLinearGradient(0, 0, 128, 0);
    hGrad.addColorStop(0.0, 'rgba(255,255,255,0)');
    hGrad.addColorStop(0.28, 'rgba(255,255,255,1)');
    hGrad.addColorStop(0.72, 'rgba(255,255,255,1)');
    hGrad.addColorStop(1.0, 'rgba(255,255,255,0)');
    shc.fillStyle = hGrad;
    shc.fillRect(0, 0, 128, 256);
    const shaftTex = canvasToDataTexture(shaftCanvas, shc, false, 1, 1, true);
    const sMat = new THREE.MeshBasicMaterial({
      map: shaftTex,
      color: 0x6f9fe8,
      transparent: true,
      opacity: 0.065,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      depthWrite: false,
    });
    this.moonShaftMats.push(sMat);
    const shaftGroup = new THREE.Group();
    for (const wx of [-4.2, 0.0, 4.2]) {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 4.6), sMat);
      plane.position.set(wx, 1.95, -7.2);
      plane.rotation.x = 0.52;
      shaftGroup.add(plane);
    }
    mergeStaticMeshesByMaterial(shaftGroup);
    for (const child of [...shaftGroup.children]) {
      this.group.add(child);
    }

    // 9E. Flashlight-Revealed Contractor #401–#408 Chalk & Dried-Blood Wall Warnings (Environmental Storytelling!)
    const warnings: Array<{
      line1: string;
      line2: string;
      x: number;
      y: number;
      z: number;
      rotY: number;
      blood?: boolean;
    }> = [
      {
        line1: 'READ SECTION 4(B)',
        line2: 'EVERY WEAPON IS BROKEN — USE THE NOISE',
        x: -3.45,
        y: 1.40,
        z: 3.81,
        rotY: 0,
        blood: true,
      },
      {
        line1: 'DIAL THE DESK PHONE',
        line2: 'EVEN THE DEAD HATE HOLD MUSIC  — #408',
        x: 3.45,
        y: 1.40,
        z: 3.81,
        rotY: 0,
      },
      {
        line1: 'SHE HEARS THE FLASHLIGHT',
        line2: 'CROUCH [C] IN THE DARK — CONFETTI WORKS',
        x: -5.21,
        y: 1.58,
        z: -5.0,
        rotY: -Math.PI * 0.5,
        blood: true,
      },
      {
        line1: "DON'T BLINK",
        line2: '404 MOVES THE SECOND YOU LOOK AWAY',
        x: 5.21,
        y: 1.56,
        z: -5.0,
        rotY: Math.PI * 0.5,
        blood: true,
      },
    ];

    for (const w of warnings) {
      const wc2 = document.createElement('canvas');
      wc2.width = 512;
      wc2.height = 192;
      const ctx = wc2.getContext('2d')!;
      ctx.clearRect(0, 0, 512, 192);
      // Subtle scratched distress frame
      ctx.save();
      ctx.translate(256, 96);
      ctx.rotate(-0.035);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const mainCol = w.blood ? 'rgba(128, 22, 18, 0.84)' : 'rgba(214, 202, 174, 0.72)';
      const subCol = w.blood ? 'rgba(112, 20, 16, 0.76)' : 'rgba(198, 184, 152, 0.66)';

      // Rough double-pass hand-scrawled chalk/blood stroke
      ctx.font = '900 34px "Courier New", monospace';
      ctx.fillStyle = mainCol;
      ctx.fillText(w.line1, 0, -20);
      ctx.fillStyle = 'rgba(20, 8, 6, 0.25)';
      ctx.fillText(w.line1, 2, -18);

      // Jagged frantic underline
      ctx.strokeStyle = mainCol;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-195, 6);
      ctx.quadraticCurveTo(-40, 2, 195, 9);
      ctx.stroke();

      ctx.font = '700 17px "Courier New", monospace';
      ctx.fillStyle = subCol;
      ctx.fillText(w.line2, 0, 36);
      ctx.restore();

      const wTex = canvasToDataTexture(wc2, ctx, true, 1, 1, true);
      const wMat = new THREE.MeshLambertMaterial({
        map: wTex,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      });
      const wMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 0.66), wMat);
      wMesh.position.set(w.x, w.y, w.z);
      wMesh.rotation.y = w.rotY;
      this.group.add(wMesh);
    }
  }

  /** Spawns a brief 0.42s darting shadow apparition across a nearby corridor for psychological fakeouts! */
  triggerPhantomDart(x: number, z: number, dirX: number, dirZ: number): void {
    this.phantomStart.set(x - dirX * 1.15, 0, z - dirZ * 1.15);
    this.phantomEnd.set(x + dirX * 1.45, 0, z + dirZ * 1.45);
    this.phantomTimer = this.phantomDuration;
    this.phantomGroup.position.copy(this.phantomStart);
    this.phantomGroup.visible = true;
  }

  private buildHeroCentralWall(
    matMahogany: THREE.MeshStandardMaterial,
    matBrass: THREE.MeshStandardMaterial,
    lowPowerSoftwareGl = false,
  ): void {
    const wallGroup = new THREE.Group();
    // South face of wall_study_c is at Z = -3.8 + 0.18 = -3.62 -> dress proudly at Z = -3.595!
    wallGroup.position.set(0, 0, -3.595);

    const damaskPbr = createLibraryDamaskPbr();
    const matDamask = new THREE.MeshStandardMaterial({
      map: damaskPbr.map,
      bumpMap: damaskPbr.bumpMap,
      bumpScale: 0.008,
      roughness: 0.82,
      metalness: 0.08,
    });

    // Rich dark olive-slate damask heritage wall panel behind the portrait
    const upperWall = new THREE.Mesh(new THREE.BoxGeometry(4.56, 2.55, 0.03), matDamask);
    upperWall.position.set(0, 2.38, 0);
    upperWall.receiveShadow = true;
    wallGroup.add(upperWall);

    // Carved mahogany lower wainscoting + 3 recessed decorative wood coffers + chair rail & crown!
    const wainBase = new THREE.Mesh(new THREE.BoxGeometry(4.62, 1.12, 0.055), matMahogany);
    wainBase.position.set(0, 0.56, 0.01);
    wainBase.receiveShadow = true;
    wallGroup.add(wainBase);

    for (const px of [-1.42, 0, 1.42]) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.72, 0.035), matMahogany);
      panel.position.set(px, 0.58, 0.038);
      wallGroup.add(panel);
    }

    const chairRail = new THREE.Mesh(new THREE.BoxGeometry(4.68, 0.09, 0.11), matMahogany);
    chairRail.position.set(0, 1.14, 0.04);
    wallGroup.add(chairRail);

    const crown = new THREE.Mesh(new THREE.BoxGeometry(4.68, 0.16, 0.14), matMahogany);
    crown.position.set(0, 3.64, 0.05);
    wallGroup.add(crown);

    // Fluted vertical mahogany architectural pilasters framing left & right edges
    for (const sx of [-2.18, 2.18]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.68, 0.12), matMahogany);
      pil.position.set(sx, 1.84, 0.045);
      wallGroup.add(pil);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.12, 0.16), matBrass);
      cap.position.set(sx, 3.52, 0.06);
      wallGroup.add(cap);
    }

    // Grand Gilded Antique Archivist Oil Portrait!
    const portraitTex = createArchivePortraitTexture();
    const matPortrait = new THREE.MeshStandardMaterial({
      map: portraitTex,
      roughness: 0.45,
      metalness: 0.06,
    });
    const frameOuter = new THREE.Mesh(new THREE.BoxGeometry(1.30, 1.58, 0.075), matBrass);
    frameOuter.position.set(0, 2.26, 0.04);
    wallGroup.add(frameOuter);

    const frameInner = new THREE.Mesh(new THREE.BoxGeometry(1.14, 1.42, 0.085), matMahogany);
    frameInner.position.set(0, 2.26, 0.042);
    wallGroup.add(frameInner);

    const canvasMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.06, 1.34), matPortrait);
    canvasMesh.position.set(0, 2.26, 0.088);
    wallGroup.add(canvasMesh);

    // Engraved Brass Archive Dedication Plaque underneath Portrait!
    const plaqueTex = createBrassPlaqueTexture('MUNICIPAL ARCHIVE', 'SILENCE IS MANDATORY');
    const plaqueMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 0.22, 0.025),
      new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.34, metalness: 0.85 }),
    );
    plaqueMesh.position.set(0, 1.33, 0.032);
    wallGroup.add(plaqueMesh);

    // Two Antique Brass Wall Sconces flanking the portrait with warm frosted amber globes!
    const matGlobe = new THREE.MeshStandardMaterial({
      color: 0xffe4aa,
      emissive: new THREE.Color(0xff9a34),
      emissiveIntensity: 3.4,
      roughness: 0.22,
    });
    this.sconceGlobeMats.push(matGlobe);
    for (const sx of [-1.42, 1.42]) {
      const backplate = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.025, 16), matBrass);
      backplate.rotation.x = Math.PI * 0.5;
      backplate.position.set(sx, 2.24, 0.025);
      wallGroup.add(backplate);

      const sconceArm = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 10), matBrass);
      sconceArm.rotation.x = Math.PI * 0.5;
      sconceArm.position.set(sx, 2.22, 0.10);
      wallGroup.add(sconceArm);

      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.022, 0.055, 14), matBrass);
      cup.position.set(sx, 2.25, 0.165);
      wallGroup.add(cup);

      const globe = new THREE.Mesh(new THREE.SphereGeometry(0.072, 14, 10), matGlobe);
      globe.scale.set(0.92, 1.28, 0.92);
      globe.position.set(sx, 2.35, 0.165);
      wallGroup.add(globe);

      if (!lowPowerSoftwareGl) {
        const sLight = new THREE.PointLight(0xff9b3c, 2.2, 5.2, 1.85);
        sLight.position.set(sx, 2.38, 0.34);
        wallGroup.add(sLight);
        this.sconceLights.push(sLight);
      }
    }

    mergeStaticMeshesByMaterial(wallGroup);
    this.group.add(wallGroup);
  }

  private buildBookstackEndcaps(
    layout: LayoutData,
    matMahogany: THREE.MeshStandardMaterial,
    matBrass: THREE.MeshStandardMaterial,
  ): void {
    const shelves = layout.obstacles.filter((o) => o.kind === 'shelf');
    const labels: Record<string, [string, string]> = {
      shelf_nw: ['WEST STACKS A–C', 'RESTRICTED FOLIOS'],
      shelf_mw_outer: ['STACKS D–F', 'MUNICIPAL DEEDS'],
      shelf_mw_inner: ['STACKS G–I', 'TAX LEDGERS 1894'],
      shelf_ne: ['EAST STACKS J–L', 'CORONER ARCHIVES'],
      shelf_me_inner: ['STACKS M–O', 'PUBLIC RECORDS'],
      shelf_me_outer: ['STACKS P–Z', 'UNCLAIMED CLAIMS'],
    };

    const endcapsGroup = new THREE.Group();
    for (const s of shelves) {
      const [l1, l2] = labels[s.id] || ['ARCHIVE STACKS', 'DO NOT DISTURB'];
      const plaqueTex = createBrassPlaqueTexture(l1, l2);
      const plaqueMat = new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.32, metalness: 0.86 });

      // Dress BOTH exposed North & South narrow end panels of each tall double bookcase!
      for (const sideZ of [-1, 1]) {
        const capGroup = new THREE.Group();
        capGroup.position.set(s.x, 0, s.z + sideZ * (s.sz * 0.5 + 0.015));
        if (sideZ < 0) capGroup.rotation.y = Math.PI;

        // Rich dark mahogany framed endcap board hiding the light-wood back-to-back seam!
        const board = new THREE.Mesh(new THREE.BoxGeometry(s.sx + 0.04, s.h, 0.032), matMahogany);
        board.position.set(0, s.h * 0.5, 0);
        board.castShadow = true;
        board.receiveShadow = true;
        capGroup.add(board);

        // Recessed upper & lower decorative trim stiles + crown cornice
        const topCrown = new THREE.Mesh(new THREE.BoxGeometry(s.sx + 0.10, 0.11, 0.08), matMahogany);
        topCrown.position.set(0, s.h - 0.04, 0.02);
        capGroup.add(topCrown);

        const baseKick = new THREE.Mesh(new THREE.BoxGeometry(s.sx + 0.08, 0.14, 0.06), matMahogany);
        baseKick.position.set(0, 0.07, 0.015);
        capGroup.add(baseKick);

        for (const sx of [-s.sx * 0.46, s.sx * 0.46]) {
          const stile = new THREE.Mesh(new THREE.BoxGeometry(0.06, s.h - 0.16, 0.045), matMahogany);
          stile.position.set(sx, s.h * 0.5, 0.01);
          capGroup.add(stile);
        }

        // Gleaming Brass Dewey Archive Section Index Plaque!
        const plaqueBack = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.20, 0.020), matBrass);
        plaqueBack.position.set(0, 1.72, 0.022);
        capGroup.add(plaqueBack);
        const plaqueFace = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.15), plaqueMat);
        plaqueFace.position.set(0, 1.72, 0.034);
        capGroup.add(plaqueFace);

        endcapsGroup.add(capGroup);
      }
    }
    mergeStaticMeshesByMaterial(endcapsGroup);
    this.group.add(endcapsGroup);
  }

  triggerBreakerSpark(slotIndex: number): void {
    this.sparkFlashTimer = 0.28;
    const sx = this.breakerPos.x - 0.245 + Math.max(0, Math.min(4, slotIndex)) * 0.122;
    const sy = this.breakerPos.y;
    const sz = this.breakerPos.z;

    for (const sp of this.sparkPool) {
      sp.mesh.position.set(sx, sy, sz);
      sp.mesh.scale.setScalar(1);
      sp.mesh.visible = true;
      sp.vx = (Math.random() - 0.5) * 2.4;
      sp.vy = 0.5 + Math.random() * 2.2;
      sp.vz = -(0.6 + Math.random() * 2.0);
      sp.age = 0;
      sp.maxAge = 0.22 + Math.random() * 0.22;
    }
  }

  spawnConfettiBurst(origin: THREE.Vector3, forward: THREE.Vector3, count = 160): void {
    const right = new THREE.Vector3(-forward.z, 0, forward.x).normalize();
    const up = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i < count; i++) {
      const spreadR = (Math.random() - 0.5) * 4.2;
      const spreadU = (Math.random() - 0.35) * 2.8;
      const spd = 2.4 + Math.random() * 5.2;
      const vel = forward
        .clone()
        .multiplyScalar(spd)
        .addScaledVector(right, spreadR)
        .addScaledVector(up, spreadU + 1.0);

      const p: ConfettiParticle = {
        x: origin.x + (Math.random() - 0.5) * 0.14,
        y: origin.y + (Math.random() - 0.5) * 0.14,
        z: origin.z + (Math.random() - 0.5) * 0.14,
        vx: vel.x,
        vy: vel.y,
        vz: vel.z,
        rx: Math.random() * Math.PI * 2,
        ry: Math.random() * Math.PI * 2,
        rz: Math.random() * Math.PI * 2,
        avx: (Math.random() - 0.5) * 14,
        avy: (Math.random() - 0.5) * 14,
        avz: (Math.random() - 0.5) * 14,
        settled: false,
        life: 0,
        maxLife: 22.0 + Math.random() * 8.0,
      };

      if (this.confettiParticles.length >= this.confettiMax) {
        this.confettiParticles.shift();
      }
      this.confettiParticles.push(p);
    }
    if (count > 0) {
      this.confettiDirty = true;
    }
  }

  spawnSoundRing(x: number, z: number, colorHex: number, maxRadius = 3.2): void {
    const r = this.soundRingPool[this.soundRingCursor % this.soundRingPool.length];
    this.soundRingCursor++;
    r.mat.color.setHex(colorHex);
    r.mat.opacity = 0.42;
    r.mesh.position.set(x, 0.04, z);
    r.mesh.scale.setScalar(0.15);
    r.mesh.visible = true;
    r.age = 0;
    r.maxAge = 0.78;
    r.maxRadius = maxRadius;
  }

  triggerBlast(x: number, y: number, z: number): void {
    this.blastSphere.position.set(x, y + 0.35, z);
    this.blastSphere.visible = true;
    this.blastTimer = 0.55;
  }

  private createProjectileMesh(kind: 'rubber_chicken' | 'dud_grenade'): THREE.Group {
    const g = new THREE.Group();
    if (kind === 'rubber_chicken') {
      const matY = new THREE.MeshStandardMaterial({
        color: 0xffd21e,
        roughness: 0.34,
        emissive: new THREE.Color(0x553b00),
        emissiveIntensity: 0.45,
      });
      const matR = new THREE.MeshStandardMaterial({ color: 0xd92626, roughness: 0.45 });
      const matB = new THREE.MeshStandardMaterial({ color: 0xff6b14, roughness: 0.42 });

      const body = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), matY);
      body.scale.set(0.85, 1.25, 0.9);
      g.add(body);
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.045, 0.22, 10), matY);
      neck.position.set(0, 0.14, 0);
      g.add(neck);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), matY);
      head.position.set(0, 0.26, 0);
      g.add(head);
      const comb = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.05, 0.07), matR);
      comb.position.set(0, 0.31, 0);
      g.add(comb);
      const beak = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.08, 8), matB);
      beak.rotation.x = Math.PI * 0.5;
      beak.position.set(0, 0.25, 0.075);
      g.add(beak);
    } else {
      const matO = new THREE.MeshStandardMaterial({ color: 0x455234, roughness: 0.58, metalness: 0.28 });
      const matY = new THREE.MeshStandardMaterial({ color: 0xdfb21e, roughness: 0.48 });
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), matO);
      body.scale.set(0.9, 1.2, 0.9);
      g.add(body);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.028, 12), matY);
      g.add(band);
      const led = new THREE.Mesh(
        new THREE.SphereGeometry(0.022, 8, 6),
        new THREE.MeshBasicMaterial({ color: 0xff2818 }),
      );
      led.name = 'DudLed';
      led.position.set(0, 0.10, 0);
      led.visible = false;
      g.add(led);
      this.projectileDudLeds.set(g, led);
    }
    freezeStaticTransforms(g, new Set<THREE.Object3D>([g]));
    return g;
  }

  update(
    sim: WarrantyVoidSim,
    exitSignMat: THREE.MeshBasicMaterial | null,
    lampBulbs: Array<{ mat: THREE.MeshBasicMaterial; pos: THREE.Vector3 }>,
    time: number,
    dt: number,
    lightningIntensity = 0,
    shutterOverride: number | null = null,
  ): void {
    // 0. Horror proximity electrical flickering + SUPERNATURAL BLACKOUT LIGHT-KILLING!
    const mx = sim.monster.x;
    const mz = sim.monster.z;
    const blackout = sim.blackoutTimer > 0;
    const hallMonsterDist = Math.hypot(mx, mz + 3.5);
    const hallFlicker = blackout
      ? Math.sin(time * 72.0) > 0.88
        ? 0.16
        : 0.015
      : hallMonsterDist < 8.5
        ? Math.sin(time * 43.0) * Math.sin(time * 19.3) > -0.22
          ? 0.22 + 0.78 * (hallMonsterDist / 8.5)
          : 0.04
        : 1.0;
    for (let i = 0; i < this.sconceLights.length; i++) {
      this.sconceLights[i].intensity =
        (1.15 + Math.sin(time * 7.2 + i * 2.1) * 0.16 + Math.sin(time * 19.0 + i) * 0.06) * hallFlicker;
    }
    for (const gm of this.sconceGlobeMats) {
      gm.emissiveIntensity = 3.2 * hallFlicker;
    }

    for (let i = 0; i < lampBulbs.length; i++) {
      const lb = lampBulbs[i];
      const d = Math.hypot(lb.pos.x - mx, lb.pos.z - mz);
      let f = 1.0;
      if (blackout) {
        f = Math.sin(time * 63.0 + i * 4.1) > 0.90 ? 0.18 : 0.015;
      } else if (d < 7.5) {
        const sputter = Math.sin(time * 49.0 + i * 3.1) * Math.sin(time * 23.0 + i);
        f = sputter > -0.15 ? 0.25 + 0.75 * (d / 7.5) : 0.03;
      }
      lb.mat.color.setRGB(2.4 * f, 1.55 * f, 0.68 * f);
    }

    // Midnight lightning flash illuminating north-window volumetric moonlight shafts! (Zero extra directional light cost!)
    for (let i = 0; i < this.moonShaftMats.length; i++) {
      this.moonShaftMats[i].opacity = (blackout ? 0.095 : 0.055) + lightningIntensity * 0.26;
    }

    // Phantom hallway silhouette dart update
    if (this.phantomTimer > 0) {
      this.phantomTimer = Math.max(0, this.phantomTimer - dt);
      const t = 1 - this.phantomTimer / this.phantomDuration;
      this.phantomGroup.position.lerpVectors(this.phantomStart, this.phantomEnd, t);
      if (this.phantomTimer <= 0) {
        this.phantomGroup.visible = false;
      }
    }

    // 1. Exit Shutter lift animation + Red -> Emerald Green EXIT sign & overhead Emergency Beacon
    const shH = sim.layout.exitShutter.height;
    const effShutter = shutterOverride !== null ? shutterOverride : sim.shutterProgress;
    this.shutterDoor.position.y = this.shutterBaseY + effShutter * (shH - 0.12);
    const beaconPulse = 0.55 + 0.45 * Math.sin(time * (sim.shutterOpen ? 10.5 : 3.4));
    if (sim.shutterOpen) {
      this.exitBeaconMat.color.setHex(0x38ff8c);
      this.exitBeaconMat.emissive.setHex(0x1fe66e);
      this.exitBeaconMat.emissiveIntensity = 2.6 + beaconPulse * 2.4;
    } else {
      this.exitBeaconMat.color.setHex(0xff2820);
      this.exitBeaconMat.emissive.setHex(0xd81812);
      this.exitBeaconMat.emissiveIntensity = (blackout ? 0.2 : 1.4 + beaconPulse * 1.4);
    }
    if (exitSignMat) {
      if (sim.shutterOpen) {
        exitSignMat.color.setRGB(0.28, 3.2, 0.72);
      } else {
        exitSignMat.color.setRGB(3.2, 0.35, 0.20);
      }
    }

    // 2. Breaker Panel 5 LEDs, installed fuse cartridges, master lever & spark bursts!
    const installed = sim.stats.fusesInstalled;
    for (let i = 0; i < 5; i++) {
      const lit = i < installed;
      const mat = this.breakerLeds[i];
      if (lit) {
        mat.color.setHex(0x2eff78);
        mat.emissive.setHex(0x1ee666);
      } else {
        mat.color.setHex(0xff2620);
        mat.emissive.setHex(0xff1e18);
      }
      this.breakerFuses[i].visible = lit;
    }
    const targetLeverX = sim.shutterOpen ? 0.35 : 2.35;
    this.breakerLever.rotation.x += (targetLeverX - this.breakerLever.rotation.x) * Math.min(1, dt * 8.0);
    this.breakerLight.color.setHex(sim.shutterOpen ? 0x2eff78 : 0xff2c1a);

    if (this.sparkFlashTimer > 0) {
      this.sparkFlashTimer = Math.max(0, this.sparkFlashTimer - dt);
      if (this.breakerSparkLight) this.breakerSparkLight.intensity = (this.sparkFlashTimer / 0.28) * 14.0;
    } else {
      if (this.breakerSparkLight) this.breakerSparkLight.intensity = 0;
    }
    for (const sp of this.sparkPool) {
      if (!sp.mesh.visible) continue;
      sp.age += dt;
      if (sp.age >= sp.maxAge) {
        sp.mesh.visible = false;
      } else {
        sp.vy -= 9.8 * dt;
        sp.mesh.position.x += sp.vx * dt;
        sp.mesh.position.y += sp.vy * dt;
        sp.mesh.position.z += sp.vz * dt;
        sp.mesh.scale.setScalar(1 - sp.age / sp.maxAge);
      }
    }

    // 3. Fuses floating bob & warm electric flicker (PointLight stays ALWAYS visible; intensity=0 when picked up!)
    for (const f of sim.fuses) {
      const entry = this.fuseMeshes.get(f.id);
      if (!entry) continue;
      entry.root.visible = !f.collected;
      if (!f.collected) {
        entry.root.position.y = f.y + 0.11 + Math.sin(time * 3.1 + f.x) * 0.025;
        entry.root.rotation.y = time * 1.4 + f.z;
        if (entry.light) entry.light.intensity = 1.45 + Math.sin(time * 15.0 + f.x * 3.0) * 0.30;
      } else {
        if (entry.light) entry.light.intensity = 0;
      }
    }

    // 4. Vintage Dictaphone Evidence Tape Recorders (blinking amber LED + spinning reels until collected!)
    for (const c of sim.warrantyCards) {
      const deck = this.tapeDecks.get(c.id);
      if (!deck) continue;
      if (!c.collected) {
        deck.reelL.rotation.y = time * 1.8;
        deck.reelR.rotation.y = time * 1.8;
        const blink = Math.sin(time * 4.5 + c.x) > -0.25 ? 4.2 : 0.45;
        deck.ledMat.color.setHex(0xff5a2a);
        deck.ledMat.emissive.setHex(0xff4218);
        deck.ledMat.emissiveIntensity = blink;
      } else {
        // Remains physically grounded on the desk with steady calm emerald "logged" LED!
        deck.ledMat.color.setHex(0x28c86a);
        deck.ledMat.emissive.setHex(0x168a44);
        deck.ledMat.emissiveIntensity = 0.85;
      }
    }

    // 5. Desk Phone Hold Music pulse + rising floating animated musical note sprites!
    const phoneOn = sim.phoneActiveTimer > 0;
    this.phoneRingMesh.visible = phoneOn;
    if (phoneOn) {
      const p = (time * 1.8) % 1.0;
      this.phoneRingMesh.scale.setScalar(0.8 + p * 2.4);
      (this.phoneRingMesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.8;
      if (this.phoneLight) this.phoneLight.intensity = 1.6 + Math.sin(time * 9.0) * 0.6;

      for (const n of this.musicNotes) {
        n.sprite.visible = true;
        const cycle = (time * 0.55 + n.phase / (Math.PI * 2)) % 1.0;
        n.sprite.position.set(
          n.baseX + Math.sin(time * 2.8 + n.phase) * 0.16,
          n.baseY + cycle * 1.15,
          n.baseZ + Math.cos(time * 2.4 + n.phase) * 0.16,
        );
        (n.sprite.material as THREE.SpriteMaterial).opacity = Math.sin(cycle * Math.PI) * 0.92;
      }
    } else {
      if (this.phoneLight) this.phoneLight.intensity = 0;
      for (const n of this.musicNotes) n.sprite.visible = false;
    }

    // 6. Sync Thrown Rubber Chicken & Dud Grenade Projectiles from pre-allocated pools (ZERO runtime compiles!)
    if (sim.projectiles.length > 0 || this.projectileMeshes.size > 0) {
      this.activeProjectileIds.clear();
      for (const pr of sim.projectiles) {
        if (pr.pickedUp || pr.detonated) continue;
        this.activeProjectileIds.add(pr.id);
        let mesh = this.projectileMeshes.get(pr.id);
        if (!mesh) {
          const pool = pr.kind === 'rubber_chicken' ? this.chickenMeshPool : this.grenadeMeshPool;
          const freeMesh = pool.find((m) => !m.visible);
          if (freeMesh) {
            mesh = freeMesh;
          } else {
            mesh = this.createProjectileMesh(pr.kind);
            if (!this.lowPowerSoftwareGl) {
              applyArchiveDynamicBounce(mesh);
            }
            this.group.add(mesh);
          }
          mesh.visible = true;
          this.projectileMeshes.set(pr.id, mesh);
        }
        mesh.position.set(pr.x, pr.y, pr.z);
        mesh.rotation.set(pr.rx, pr.ry, pr.rz);
        if (pr.kind === 'dud_grenade') {
          const led = this.projectileDudLeds.get(mesh);
          if (led) {
            led.visible = pr.fuseTimer <= 5.2 && Math.sin(time * 22.0) > 0;
          }
        }
      }
      for (const [id, mesh] of this.projectileMeshes.entries()) {
        if (!this.activeProjectileIds.has(id)) {
          mesh.visible = false;
          this.projectileMeshes.delete(id);
        }
      }
    }

    // 7. Step 3D Instanced Confetti Fluttering onto Parquet Floor (0 uploads & 0 draw calls when empty/settled!)
    if (this.confettiParticles.length === 0) {
      if (this.confettiMesh.count !== 0 || this.confettiMesh.visible) {
        this.confettiMesh.count = 0;
        this.confettiMesh.visible = false;
      }
      this.confettiDirty = false;
    } else {
      let movedOrRemoved = this.confettiDirty;
      for (let i = this.confettiParticles.length - 1; i >= 0; i--) {
        const p = this.confettiParticles[i];
        p.life += dt;
        if (p.life >= p.maxLife) {
          this.confettiParticles.splice(i, 1);
          movedOrRemoved = true;
          continue;
        }
        if (!p.settled) {
          p.vx *= Math.pow(0.18, dt);
          p.vz *= Math.pow(0.18, dt);
          p.vy = Math.max(-0.95, p.vy - 3.6 * dt);
          p.x += (p.vx + Math.sin(time * 6.5 + i) * 0.25) * dt;
          p.y += p.vy * dt;
          p.z += (p.vz + Math.cos(time * 5.8 + i * 1.3) * 0.25) * dt;
          p.rx += p.avx * dt;
          p.ry += p.avy * dt;
          p.rz += p.avz * dt;
          if (p.y <= 0.018) {
            p.y = 0.018 + (i % 7) * 0.0012;
            p.rx = -Math.PI * 0.5;
            p.rz = 0;
            p.settled = true;
          }
          movedOrRemoved = true;
        }
      }
      this.confettiDirty = false;

      const activeCount = this.confettiParticles.length;
      this.confettiMesh.count = activeCount;
      this.confettiMesh.visible = activeCount > 0;

      if (movedOrRemoved && activeCount > 0) {
        for (let i = 0; i < activeCount; i++) {
          const p = this.confettiParticles[i];
          this.dummy.position.set(p.x, p.y, p.z);
          this.dummy.rotation.set(p.rx, p.ry, p.rz);
          this.dummy.scale.set(1, 1, 1);
          this.dummy.updateMatrix();
          this.confettiMesh.setMatrixAt(i, this.dummy.matrix);
        }
        this.confettiMesh.instanceMatrix.needsUpdate = true;
      }
    }

    // 8. Expanding Blast Shockwave
    if (this.blastTimer > 0) {
      this.blastTimer = Math.max(0, this.blastTimer - dt);
      const t = 1 - this.blastTimer / 0.55;
      this.blastSphere.scale.setScalar(0.5 + t * 6.5);
      this.blastMat.opacity = (1 - t) * 0.72;
      if (this.blastTimer <= 0) this.blastSphere.visible = false;
    }

    // 9. Pooled Floor Acoustic Rings (zero runtime material allocation/dispose!)
    for (const r of this.soundRingPool) {
      if (!r.mesh.visible) continue;
      r.age += dt;
      if (r.age >= r.maxAge) {
        r.mesh.visible = false;
      } else {
        const t = r.age / r.maxAge;
        r.mesh.scale.setScalar(0.15 + t * r.maxRadius);
        r.mat.opacity = (1 - t) * 0.42;
      }
    }

    // 10. Gentle Atmospheric Dust Mote, Exterior Storm Rain Streaks & Creeping Floor Mist Drift
    this.dustPoints.position.y = Math.sin(time * 0.35) * 0.08;
    this.dustPoints.rotation.y = time * 0.006;

    const rArr = this.rainPosAttr.array as Float32Array;
    const fall = dt * 7.8;
    for (let i = 0; i < this.rainDropCount; i++) {
      const base = i * 6;
      rArr[base + 1] -= fall;
      rArr[base + 4] -= fall;
      if (rArr[base + 1] < 0.05) {
        const ny = 4.1 + Math.random() * 0.6;
        rArr[base + 1] = ny;
        rArr[base + 4] = ny - 0.36;
      }
    }
    this.rainPosAttr.needsUpdate = true;
    (this.rainLines.material as THREE.LineBasicMaterial).opacity = 0.22 + lightningIntensity * 0.45;

    for (const ms of this.mistSprites) {
      ms.sprite.position.x = ms.baseX + Math.sin(time * ms.speed + ms.phase) * 0.65;
      ms.sprite.position.z = ms.baseZ + Math.cos(time * ms.speed * 0.8 + ms.phase) * 0.55;
      (ms.sprite.material as THREE.SpriteMaterial).opacity =
        (blackout ? 0.20 : 0.13) + Math.sin(time * 0.9 + ms.phase) * 0.03 + lightningIntensity * 0.10;
    }
  }
}
