import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { ArchiveAudioEngine } from './audio/archive-audio.ts';
import { reportContractorScore, reportEscapeSpeedrun, resetScoreReporter } from './game/owa-bridge.ts';
import { applyCyclesLightmapsToArchive, loadCyclesLightMaps } from './render/lightmap-material.ts';
import { MonsterVisualRig } from './render/monster-rig.ts';
import { createHorrorPostPipeline } from './render/post-pipeline.ts';
import { FirstPersonViewmodels } from './render/viewmodels.ts';
import { WorldDynamicObjects } from './render/world-objects.ts';
import { WarrantyVoidSim } from './sim/game-sim.ts';
import { LAYOUT } from './sim/layout.ts';
import type { ArchiveManifest, MonsterKind, SimEvent, WeaponId } from './sim/types.ts';
import { ContractorHud } from './ui/contractor-hud.ts';
import './ui/styles.css';

const WEAPON_ORDER: WeaponId[] = ['flag_pistol', 'confetti_shotgun', 'rubber_chicken', 'dud_grenade'];

function getArchiveZoneName(x: number, z: number): string {
  if (z > 3.6) return 'RECEPTION FOYER';
  if (z < -3.8 && Math.abs(x) < 5.2) return "DIRECTOR'S STUDY";
  if (x < -4.5) return 'WEST STACKS';
  if (x > 4.5) return 'EAST STACKS';
  return 'READING HALL';
}

async function boot(): Promise<void> {
  const app = document.getElementById('app')!;

  // 0. Mount title HUD immediately & yield one paint frame so first-paint NEVER sits blank while WebGL/textures init!
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  const audio = new ArchiveAudioEngine();
  let jumpscareTimer = 0;
  let requestLock = () => {};
  let startShift = (_kind: MonsterKind) => {};

  const hud = new ContractorHud(app, {
    onStartShift: (kind) => startShift(kind),
    onResume: () => {
      if (sim.mode === 'paused') {
        sim.mode = 'playing';
        requestLock();
      }
    },
    onRestart: () => startShift(sim.monsterKind),
    onToggleMute: () => {
      const m = audio.toggleMute();
      hud.setMuted(m);
    },
    onReturnTitle: () => {
      audio.stopHoldMusic();
      jumpscareTimer = 0;
      sim.reset(sim.monsterKind, 'title');
      document.exitPointerLock?.();
    },
  });
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

  // 1. Renderer (WebGL2 + PCF Shadows + AgX Horror Finishing Pass)
  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    powerPreference: 'high-performance',
  });
  // Detect software CPU rasterizers (SwiftShader/llvmpipe) to auto-select smooth lightweight render tier
  const gl = renderer.getContext();
  const dbgExt = gl.getExtension('WEBGL_debug_renderer_info');
  const glVendorStr = dbgExt ? String(gl.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '');
  const isSoftwareGl = /swiftshader|llvmpipe|software|mesa offscreen/i.test(glVendorStr);
  const getTargetPixelRatio = () => (isSoftwareGl ? 0.5 : Math.min(window.devicePixelRatio || 1, 2));

  renderer.setPixelRatio(getTargetPixelRatio());
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'wv-canvas';
  app.prepend(renderer.domElement);

  // 2. Oppressive Claustrophobic Horror Scene & Fog (corridors swallow into pitch-black abyss beyond ~10m!)
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x020408);
  scene.fog = new THREE.FogExp2(0x030509, 0.102);

  const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.06, 48);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  // Ultra-dim cold midnight ambient strictly so dynamic geometry silhouettes barely exist in pitch black
  const hemi = new THREE.HemisphereLight(0x283a5c, 0x090708, 0.055);
  scene.add(hemi);

  // 3. Core Subsystems
  const post = createHorrorPostPipeline(renderer, scene, camera, isSoftwareGl);
  const viewmodels = new FirstPersonViewmodels(camera, scene);
  const worldObjects = new WorldDynamicObjects(LAYOUT, isSoftwareGl);
  const monsterRig = new MonsterVisualRig(isSoftwareGl);
  scene.add(worldObjects.group);
  scene.add(monsterRig.group);

  let exitSignMat: THREE.MeshBasicMaterial | null = null;
  let lampBulbs: Array<{ mat: THREE.MeshBasicMaterial; pos: THREE.Vector3 }> = [];
  let flashWhiteout = 0;
  let blinkShutter = 0;
  let titlePanAngle = 0;
  const JUMPSCARE_DUR = 0.95;
  const tmpFacePos = new THREE.Vector3();
  const tmpCamPos = new THREE.Vector3();
  let lastBatterySputterSound = -10;

  // 4. Input State
  const keys = new Set<string>();
  let yaw = sim.player.yaw;
  let pitch = 0;
  let pointerLocked = false;
  let assetsReady = false;

  requestLock = () => {
    try {
      renderer.domElement.requestPointerLock?.();
    } catch {
      // Headless or browser restriction — fallback drag/arrow look still works!
    }
  };

  startShift = (kind: MonsterKind) => {
    if (!assetsReady) return;
    audio.ensureStarted();
    audio.stopHoldMusic();
    resetScoreReporter();
    sim.reset(kind, 'playing');
    hud.clearTransient();
    yaw = sim.player.yaw;
    pitch = 0;
    flashWhiteout = 0;
    blinkShutter = 0;
    jumpscareTimer = 0;
    lastBatterySputterSound = -10;
    camera.fov = 68;
    camera.updateProjectionMatrix();
    requestLock();
    hud.showCaption(
      kind === 'librarian'
        ? 'DISPATCH: 5 fuses to power the exit shutter. First fuse is on the Foyer console to your left.'
        : 'DISPATCH: 5 fuses to power the exit shutter. Do not take your eyes off Gary.',
      4.2,
    );
  };

  document.addEventListener('pointerlockchange', () => {
    pointerLocked = document.pointerLockElement === renderer.domElement;
  });

  let dragging = false;
  renderer.domElement.addEventListener('mousedown', (e) => {
    if (sim.mode !== 'playing') return;
    audio.ensureStarted();
    if (!pointerLocked) {
      requestLock();
      dragging = true;
    }
    if (e.button === 0) {
      fireActiveWeapon();
    }
  });
  window.addEventListener('mouseup', () => {
    dragging = false;
  });

  window.addEventListener('mousemove', (e) => {
    if (sim.mode !== 'playing') return;
    if (!pointerLocked && !dragging) return;
    const sens = 0.0022;
    yaw -= e.movementX * sens;
    pitch = Math.max(-1.34, Math.min(1.34, pitch - e.movementY * sens));
  });

  window.addEventListener(
    'wheel',
    (e) => {
      if (sim.mode !== 'playing') return;
      const idx = WEAPON_ORDER.indexOf(sim.player.equippedWeapon);
      const next = (idx + (e.deltaY > 0 ? 1 : -1) + WEAPON_ORDER.length) % WEAPON_ORDER.length;
      sim.selectWeapon(WEAPON_ORDER[next]);
    },
    { passive: true },
  );

  const handleEvents = (events: SimEvent[]) => {
    const p = sim.player;
    const rightX = Math.cos(p.yaw);
    const rightZ = -Math.sin(p.yaw);
    const relOf = (x = p.x, z = p.z) => {
      const dx = x - p.x;
      const dz = z - p.z;
      return { relX: dx * rightX + dz * rightZ, dist: Math.hypot(dx, dz) };
    };

    for (const ev of events) {
      switch (ev.type) {
        case 'noise':
          if (ev.kind === 'footstep' || ev.kind === 'sprint') {
            audio.playFootstep(ev.kind === 'sprint');
          }
          break;
        case 'monster_step': {
          const r = relOf(ev.x ?? sim.monster.x, ev.z ?? sim.monster.z);
          audio.playMonsterStep(r.relX, r.dist, Boolean(ev.sprinting));
          break;
        }
        case 'monster_neck_crack': {
          const r = relOf(ev.x ?? sim.monster.x, ev.z ?? sim.monster.z);
          audio.playNeckCrack(r.relX, r.dist);
          break;
        }
        case 'monster_spot': {
          const r = relOf(ev.x ?? sim.monster.x, ev.z ?? sim.monster.z);
          audio.playHorrorSpotSting(r.dist, sim.time);
          break;
        }
        case 'blackout_surge': {
          audio.playBlackoutSurge();
          break;
        }
        case 'lightning_flash': {
          audio.playDistantThunder();
          break;
        }
        case 'hallway_fakeout': {
          const r = relOf(ev.x ?? p.x, ev.z ?? p.z);
          if (ev.label === 'phantom_whisper') {
            audio.playPhantomBehindEar(r.relX);
          } else if (ev.label === 'book_slam') {
            audio.playBookSlam(r.relX, r.dist);
          } else if (ev.label === 'claw_scrape') {
            audio.playCrawlScrape(r.relX, r.dist);
          } else if (ev.label === 'shadow_dart') {
            const sign = ev.radius ?? 1;
            worldObjects.triggerPhantomDart(ev.x ?? p.x, ev.z ?? p.z, rightX * sign, rightZ * sign);
            audio.playLightFlickerBuzz(r.relX, r.dist);
          }
          break;
        }
        case 'flashlight_smack':
          audio.playFlashlightSmack();
          worldObjects.spawnSoundRing(ev.x ?? p.x, ev.z ?? p.z, 0xffcc40, 2.8);
          break;
        case 'flashlight_die':
          audio.playFlashlightDie();
          hud.showCaption('Flashlight dead — [F] to smack it.', 2.2);
          break;
        case 'shush': {
          const mx = ev.x ?? sim.monster.x;
          const mz = ev.z ?? sim.monster.z;
          const r = relOf(mx, mz);
          audio.playLibrarianShush(r.relX, r.dist);
          audio.playLightFlickerBuzz(r.relX, r.dist);
          worldObjects.spawnSoundRing(mx, mz, 0xcc2418, 3.6);
          const zone = getArchiveZoneName(mx, mz);
          const prox = r.dist > 8.5 ? 'DISTANT' : 'CLOSE';
          hud.showCaption(`[${prox} "SHHHHHHH..." — ${zone}]`, 2.0);
          break;
        }
        case 'gary_freeze': {
          const r = relOf(ev.x, ev.z);
          audio.playGaryFreezeSting(r.dist);
          break;
        }
        case 'gary_excuse': {
          const mx = ev.x ?? sim.monster.x;
          const mz = ev.z ?? sim.monster.z;
          const r = relOf(mx, mz);
          audio.playGaryExcuseWhisper(r.relX, r.dist);
          break;
        }
        case 'chicken_bounce': {
          const r = relOf(ev.x, ev.z);
          audio.playChickenSquawk(r.relX, r.dist);
          worldObjects.spawnSoundRing(ev.x ?? p.x, ev.z ?? p.z, 0xffdf2b, 2.4);
          break;
        }
        case 'grenade_clink': {
          const r = relOf(ev.x, ev.z);
          audio.playGrenadeClink(r.relX, r.dist);
          break;
        }
        case 'grenade_tick': {
          const r = relOf(ev.x, ev.z);
          audio.playGrenadeTick(r.relX, r.dist);
          break;
        }
        case 'grenade_blast':
          audio.playGrenadeBlast();
          flashWhiteout = 0.92;
          worldObjects.triggerBlast(ev.x ?? p.x, ev.y ?? 0.2, ev.z ?? p.z);
          break;
        case 'phone_start':
          audio.startHoldMusic(() => relOf(LAYOUT.deskPhone.x, LAYOUT.deskPhone.z));
          worldObjects.spawnSoundRing(LAYOUT.deskPhone.x, LAYOUT.deskPhone.z, 0x4dff94, 4.0);
          hud.showCaption('♪ "Your claim is important to us. Please hold..."', 3.4);
          break;
        case 'phone_end':
          audio.stopHoldMusic();
          break;
        case 'fuse_pickup':
          audio.playFuseChime(false);
          hud.showBonusToast(`+100 FUSE (${sim.stats.fusesCollected}/5)`, 2.0);
          reportContractorScore(sim.stats.score);
          break;
        case 'fuse_install':
          audio.playFuseChime(true);
          worldObjects.triggerBreakerSpark(sim.stats.fusesInstalled - 1);
          hud.showBonusToast(`+${ev.points} BREAKER FUSE`, 2.2);
          reportContractorScore(sim.stats.score);
          break;
        case 'shutter_open':
          audio.playShutterOpen();
          hud.showCaption('EXIT SHUTTER RISING — RUN TO THE SOUTH FOYER!', 4.0);
          break;
        case 'card_pickup':
          audio.playFuseChime(false);
          hud.showBonusToast('+75 WARRANTY CARD', 2.0);
          hud.showCaption(ev.label || 'Warranty Void.', 3.8);
          reportContractorScore(sim.stats.score);
          break;
        case 'decoy_bonus':
          hud.showBonusToast(ev.label || 'DECOY BONUS!', 2.4);
          reportContractorScore(sim.stats.score);
          break;
        case 'player_blink':
          audio.playLightFlickerBuzz(0, 1.5);
          break;
        case 'player_scream':
          audio.playScream();
          break;
        case 'player_caught':
          audio.stopHoldMusic();
          document.exitPointerLock?.();
          if (sim.stats.caughtByMonster) {
            // Visceral 0.95s monster face-lunge jumpscare + ElevenLabs shriek before dry HR death screen!
            jumpscareTimer = JUMPSCARE_DUR;
            audio.playJumpscare();
            // Snap monster straight facing the player for maximum close-up terror!
            sim.monster.yaw = Math.atan2(sim.player.x - sim.monster.x, sim.player.z - sim.monster.z);
          }
          reportContractorScore(sim.stats.score);
          break;
        case 'player_escaped':
          audio.stopHoldMusic();
          document.exitPointerLock?.();
          reportContractorScore(sim.stats.score);
          reportEscapeSpeedrun(sim.stats.elapsedSec);
          break;
      }
    }
  };

  const fireActiveWeapon = () => {
    const evs: SimEvent[] = [];
    const res = sim.useEquippedWeapon(evs);
    handleEvents(evs);
    if (!res.fired) {
      if (res.kind === 'rubber_chicken' && res.extra === 'empty') {
        hud.showCaption('Retrieve chicken with [E].', 1.6);
      } else if (res.kind === 'dud_grenade' && res.extra === 'empty') {
        hud.showCaption('Out of surplus grenades.', 1.6);
      }
      return;
    }

    if (res.kind === 'flag_pistol') {
      const pop = res.extra === 'pop';
      audio.playFlagPistol(pop);
      if (pop) {
        worldObjects.spawnSoundRing(sim.player.x, sim.player.z, 0xff4040, 2.8);
      }
    } else if (res.kind === 'confetti_shotgun') {
      audio.playConfettiShotgun();
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
      const origin = camera.position.clone().addScaledVector(fwd, 0.62);
      origin.y -= 0.14;
      worldObjects.spawnConfettiBurst(origin, fwd, 165);
      worldObjects.spawnSoundRing(sim.player.x + fwd.x * 2.2, sim.player.z + fwd.z * 2.2, 0xff52b8, 3.4);
    }
  };

  window.addEventListener('keydown', (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }

    keys.add(e.code);
    if (e.repeat) return;

    if (e.code === 'KeyM') {
      const m = audio.toggleMute();
      hud.setMuted(m);
      return;
    }

    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (sim.mode === 'playing') {
        sim.mode = 'paused';
        document.exitPointerLock?.();
      } else if (sim.mode === 'paused') {
        sim.mode = 'playing';
        requestLock();
      }
      return;
    }

    if (e.code === 'KeyR' && (sim.mode === 'playing' || sim.mode === 'dead' || sim.mode === 'won' || sim.mode === 'paused')) {
      startShift(sim.monsterKind);
      return;
    }

    if (sim.mode !== 'playing') return;

    if (e.code === 'Digit1') sim.selectWeapon('flag_pistol');
    if (e.code === 'Digit2') sim.selectWeapon('confetti_shotgun');
    if (e.code === 'Digit3') sim.selectWeapon('rubber_chicken');
    if (e.code === 'Digit4') sim.selectWeapon('dud_grenade');

    if (e.code === 'KeyF') {
      const evs: SimEvent[] = [];
      sim.smackFlashlight(evs);
      handleEvents(evs);
    }

    if (e.code === 'KeyE') {
      const evs: SimEvent[] = [];
      sim.interact(evs);
      handleEvents(evs);
    }

    if (e.code === 'Space') {
      fireActiveWeapon();
    }
  });

  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
  });

  window.addEventListener('resize', () => {
    const pr = getTargetPixelRatio();
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    post.setSize(window.innerWidth, window.innerHeight, pr);
  });

  // 5. Async Load Cycles-Baked Archive GLB + 3 Lightmaps + Specular HDR + Nightmare Monsters + 24 ElevenLabs Horror SFX!
  try {
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath('./draco/');
    const gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(dracoLoader);

    hud.setReady(false, 'LOADING ARCHIVE...');
    const manifestRes = await fetch('./archive_manifest.json');
    const manifest = (await manifestRes.json()) as ArchiveManifest;

    const envPromise = isSoftwareGl ? Promise.resolve(null) : new HDRLoader().loadAsync('./hdr/env_archive.hdr');
    const [archiveGltf, lightmaps, envHdr] = await Promise.all([
      gltfLoader.loadAsync('./models/archive.glb'),
      loadCyclesLightMaps(manifest, renderer.capabilities.getMaxAnisotropy()),
      envPromise,
      monsterRig.load(gltfLoader),
    ]);
    // Stream all 24 ElevenLabs horror SFX right after 3D visual assets land (zero bandwidth contention on boot!)
    void audio.preloadBuffers();

    if (envHdr) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envRT = pmrem.fromEquirectangular(envHdr);
      scene.environment = envRT.texture;
      envHdr.dispose();
      pmrem.dispose();
    }
    dracoLoader.dispose();

    const refs = applyCyclesLightmapsToArchive(archiveGltf.scene, manifest, lightmaps, isSoftwareGl);
    exitSignMat = refs.exitSignMat;
    lampBulbs = refs.lampBulbs;
    scene.add(archiveGltf.scene);

    // Paint the title scene immediately (no blocking secondary compile pass during boot!)
    monsterRig.setActiveKind('librarian');

    assetsReady = true;
    hud.setReady(true);
  } catch (err) {
    console.error('[WARRANTY VOID] Asset load failed:', err);
    hud.setReady(false, 'LOAD ERROR — CHECK CONSOLE');
    return;
  }

  // Expose QA staging hook for Playwright Chrome Metal verification & pickup-freeze stress testing
  (window as unknown as Record<string, unknown>).__WARRANTY_VOID__ = {
    sim,
    isReady: () => assetsReady,
    startShift: (kind: MonsterKind = 'librarian') => startShift(kind),
    setHudHidden: (hidden: boolean) => {
      hud.root.style.display = hidden ? 'none' : '';
    },
    stageShot: (
      preset: 'hall' | 'confetti_monster' | 'breaker' | 'death' | 'win' | 'gary_jazz' | 'jumpscare' | 'cover',
    ) => {
      hud.root.style.display = '';
      jumpscareTimer = 0;
      if (preset === 'cover') {
        startShift('librarian');
        hud.root.style.display = 'none';
        sim.player.x = -0.25;
        sim.player.z = 2.65;
        yaw = -0.06;
        pitch = 0.14;
        sim.player.yaw = yaw;
        sim.player.pitch = pitch;
        sim.player.equippedWeapon = 'confetti_shotgun';
        sim.monster.x = 0.05;
        sim.monster.z = -0.35;
        sim.monster.yaw = -0.08;
        sim.monster.librarianState = 'SHUSH';
        sim.monster.shushProgress = 0.95;
        sim.monster.twitchImpulse = 0.6;
        sim.monster.twitchSign = 1;
        sim.monster.stateTimer = 5.0;
        camera.position.set(sim.player.x, sim.player.y, sim.player.z);
        camera.rotation.set(pitch, yaw, 0, 'YXZ');
        camera.updateMatrixWorld();
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
        const origin = camera.position.clone().addScaledVector(fwd, 0.85);
        origin.y -= 0.18;
        worldObjects.spawnConfettiBurst(origin, fwd, 130);
      } else if (preset === 'hall') {
        startShift('librarian');
        sim.player.x = -8.0;
        sim.player.z = 2.6;
        yaw = 0.04;
        pitch = 0.02;
        sim.player.yaw = yaw;
        sim.player.pitch = pitch;
        sim.player.equippedWeapon = 'flag_pistol';
        sim.player.flagExtended = true;
        sim.monster.x = -8.0;
        sim.monster.z = -4.2;
        sim.monster.yaw = 0.0;
        sim.monster.librarianState = 'PATROL';
        sim.monster.lurkPauseTimer = 2.0;
        sim.monster.twitchImpulse = 0.8;
        hud.clearTransient();
      } else if (preset === 'confetti_monster') {
        startShift('librarian');
        sim.player.x = 0.0;
        sim.player.z = 2.65;
        yaw = 0.0;
        pitch = 0.14;
        sim.player.yaw = yaw;
        sim.player.pitch = pitch;
        sim.player.equippedWeapon = 'confetti_shotgun';
        sim.monster.x = 0.0;
        sim.monster.z = -0.35;
        sim.monster.yaw = 0.0;
        sim.monster.librarianState = 'SHUSH';
        sim.monster.shushProgress = 0.95;
        sim.monster.stateTimer = 4.0;
        camera.position.set(sim.player.x, sim.player.y, sim.player.z);
        camera.rotation.set(pitch, yaw, 0, 'YXZ');
        camera.updateMatrixWorld();
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
        const origin = camera.position.clone().addScaledVector(fwd, 0.85);
        origin.y -= 0.18;
        worldObjects.spawnConfettiBurst(origin, fwd, 145);
        sim.stats.fusesInstalled = 2;
        sim.stats.score = 650;
        hud.showBonusToast('CONFETTI BAIT +150', 5.0);
        hud.showCaption('[CLOSE "SHHHHHHH..." — READING HALL]', 5.0);
      } else if (preset === 'gary_jazz') {
        startShift('gary');
        sim.player.x = 0.0;
        sim.player.z = 2.35;
        yaw = 0.0;
        pitch = 0.14;
        sim.player.yaw = yaw;
        sim.player.pitch = pitch;
        sim.player.equippedWeapon = 'rubber_chicken';
        sim.monster.x = 0.0;
        sim.monster.z = -0.25;
        sim.monster.yaw = 0.0;
        sim.monster.garyState = 'FROZEN_POSE';
        sim.monster.garyPose = 'JAZZ_HANDS';
        hud.clearTransient();
      } else if (preset === 'jumpscare') {
        startShift('librarian');
        sim.player.x = 0.0;
        sim.player.z = 1.1;
        sim.monster.x = 0.0;
        sim.monster.z = 0.0;
        sim.monster.yaw = 0.0;
        sim.stats.caughtByMonster = true;
        sim.mode = 'dead';
        jumpscareTimer = 0.65;
      } else if (preset === 'breaker') {
        startShift('librarian');
        sim.player.x = -1.95;
        sim.player.z = 6.65;
        yaw = Math.PI + 0.14;
        pitch = -0.04;
        sim.player.yaw = yaw;
        sim.player.pitch = pitch;
        sim.stats.fusesInstalled = 3;
        sim.player.fusesHeld = 1;
        sim.stats.score = 850;
        sim.player.equippedWeapon = 'rubber_chicken';
        sim.monster.x = 8.5;
        sim.monster.z = -6.0;
        hud.clearTransient();
        worldObjects.triggerBreakerSpark(2);
      } else if (preset === 'death') {
        startShift('librarian');
        sim.stats.fusesInstalled = 3;
        sim.stats.fusesCollected = 4;
        sim.stats.weaponsFired = 7;
        sim.stats.successfulDecoys = 3;
        sim.stats.score = 1325;
        sim.stats.elapsedSec = 148;
        sim.stats.causeOfDeath = 'Trusted the Confetti Shotgun';
        sim.stats.caughtByMonster = false;
        sim.mode = 'dead';
      } else if (preset === 'win') {
        startShift('librarian');
        sim.stats.fusesInstalled = 5;
        sim.stats.fusesCollected = 5;
        sim.stats.weaponsFired = 9;
        sim.stats.successfulDecoys = 5;
        sim.stats.cardsCollected = 3;
        sim.stats.flashlightSmacks = 0;
        sim.stats.screams = 1;
        sim.stats.elapsedSec = 184;
        sim.stats.score = 3989;
        sim.mode = 'won';
      }
    },
  };

  // 6. Main 60+ FPS Animation Loop
  let lastNow = performance.now();
  let lastSwRender = -1000;
  const swGl2 = isSoftwareGl && typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext ? gl : null;
  let swFence: WebGLSync | null = null;
  let elapsedClock = 0;

  function tick(now: number): void {
    requestAnimationFrame(tick);
    // On CPU software rasterizers (SwiftShader/llvmpipe), never queue Frame N+1 until Frame N
    // actually finishes rasterizing (non-blocking 0ns WebGL2 fenceSync -> max 1 frame in flight,
    // zero GPU-process backlog, instant compositor responsiveness!). Hardware GPUs bypass completely.
    if (isSoftwareGl) {
      if (swFence && swGl2) {
        const status = swGl2.clientWaitSync(swFence, 0, 0);
        if (status === swGl2.TIMEOUT_EXPIRED) return;
        swGl2.deleteSync(swFence);
        swFence = null;
        // Yield one compositor VSync right after software frame completion so the browser
        // can present cleanly without back-to-back CPU GPU-process saturation!
        lastSwRender = now;
        return;
      } else if (now - lastSwRender < (swGl2 ? 32 : 450)) {
        return;
      }
      lastSwRender = now;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
    lastNow = now;
    elapsedClock += dt;

    let scareAmount = 0;
    const monsterDist = Math.hypot(sim.player.x - sim.monster.x, sim.player.z - sim.monster.z);
    const rawDanger = sim.mode === 'playing' ? THREE.MathUtils.clamp(1 - (monsterDist - 1.5) / 10.5, 0, 1) : 0.08;

    if (jumpscareTimer > 0) {
      jumpscareTimer = Math.max(0, jumpscareTimer - dt);
      scareAmount = Math.min(1, jumpscareTimer / JUMPSCARE_DUR + 0.25);

      // Update monster into full lunging screaming jumpscare pose first!
      monsterRig.update(sim.monster, elapsedClock, dt, scareAmount);
      monsterRig.getFaceWorldPosition(tmpFacePos);

      // Lock camera directly in front of the monster's unhinging skull with violent trauma shake!
      const faceDirX = Math.sin(sim.monster.yaw);
      const faceDirZ = Math.cos(sim.monster.yaw);
      const shake = 0.055 * scareAmount;
      tmpCamPos.set(
        tmpFacePos.x + faceDirX * 0.72 + Math.sin(elapsedClock * 73.0) * shake,
        tmpFacePos.y - 0.08 + Math.cos(elapsedClock * 61.0) * shake,
        tmpFacePos.z + faceDirZ * 0.72 + Math.sin(elapsedClock * 53.0) * shake,
      );
      camera.position.copy(tmpCamPos);
      camera.lookAt(tmpFacePos);
      camera.rotation.z += Math.sin(elapsedClock * 85.0) * 0.16 * scareAmount;
      camera.fov = 56;
      camera.updateProjectionMatrix();
    } else if (sim.mode === 'playing') {
      if (keys.has('ArrowLeft')) yaw += 2.0 * dt;
      if (keys.has('ArrowRight')) yaw -= 2.0 * dt;

      const fwd = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      const rgt = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
      const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
      const crouch = keys.has('KeyC') || keys.has('ControlLeft') || keys.has('ControlRight');

      const events = sim.step(dt, { forward: fwd, right: rgt, yaw, pitch, sprint, crouch });
      handleEvents(events);

      // Electrical buzz warning right as flashlight starts sputtering out!
      if (sim.player.flashlightOn && sim.player.flashlightBattery <= 3.1 && sim.time - lastBatterySputterSound > 4.0) {
        lastBatterySputterSound = sim.time;
        audio.playLightFlickerBuzz(0, 1.0);
      }

      // Adrenaline tunnel-vision FOV tightening & panicked breathing camera sway
      const targetFov = 68 - rawDanger * 6.5;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 5.0);
        camera.updateProjectionMatrix();
      }

      const bobAmt = Math.min(1, sim.player.speed / 4.0) * (sim.player.sprinting ? 0.055 : 0.032);
      const breathRate = 2.0 + rawDanger * 4.5;
      const breathSway = Math.sin(elapsedClock * breathRate) * (0.004 + rawDanger * 0.008);
      const bobY = Math.sin(sim.player.bobPhase) * bobAmt + breathSway;
      const bobRoll = Math.cos(sim.player.bobPhase * 0.5) * bobAmt * 0.45 + Math.sin(elapsedClock * 18.0) * rawDanger * rawDanger * 0.012;
      camera.position.set(sim.player.x, sim.player.y + bobY, sim.player.z);
      camera.rotation.set(sim.player.pitch, sim.player.yaw, bobRoll, 'YXZ');

      monsterRig.update(sim.monster, elapsedClock, dt, 0);
    } else if (sim.mode === 'title') {
      // Moody low-lit dread beauty-pan inside the darkened Reading Hall with The Librarian looming in shadow!
      titlePanAngle += dt * 0.11;
      const camX = -0.65 + Math.sin(titlePanAngle) * 0.85;
      const camZ = 2.85 + Math.cos(titlePanAngle * 0.6) * 0.35;
      camera.position.set(camX, 1.72, camZ);
      camera.lookAt(0.85, 1.76, -1.25);
      sim.monster.kind = 'librarian';
      sim.monster.x = 0.85;
      sim.monster.z = -1.25;
      sim.monster.yaw = -0.42;
      sim.monster.librarianState = 'SHUSH';
      sim.monster.shushProgress = 0.82;
      sim.monster.twitchImpulse = Math.sin(elapsedClock * 1.4) > 0.92 ? 0.65 : 0;
      sim.monster.twitchSign = 1;
      sim.monster.speed = 0;
      monsterRig.update(sim.monster, elapsedClock, dt, 0, true);
    } else {
      monsterRig.update(sim.monster, elapsedClock, dt, 0);
    }

    // Modulate cold midnight HemisphereLight during lightning flashes (ZERO extra directional-light shader cost!)
    hemi.intensity = 0.055 + sim.lightningIntensity * 0.85;
    hemi.color.setHex(sim.lightningIntensity > 0.05 ? 0x9ec4ff : 0x283a5c);

    // Update First-Person Viewmodels & Dynamic World Objects
    const showFp = sim.mode === 'playing' && jumpscareTimer <= 0;
    const surgeDip = sim.flashlightSurgeTimer > 0 ? Math.min(1, sim.flashlightSurgeTimer / 0.5) : 0;
    viewmodels.update(sim.player, elapsedClock, dt, showFp, rawDanger, surgeDip);
    worldObjects.update(sim, exitSignMat, lampBulbs, elapsedClock, dt, sim.lightningIntensity);

    const pulse = 0.72 + 0.28 * Math.sin(elapsedClock * (3.8 + rawDanger * 10.0));
    const danger = Math.min(1, rawDanger * pulse + scareAmount * 0.75);

    const targetBlink = sim.player.blinkTimer > 0 ? 1.0 : 0.0;
    blinkShutter += (targetBlink - blinkShutter) * Math.min(1, dt * 26.0);
    flashWhiteout = Math.max(0, flashWhiteout - dt * 1.6);

    // Spatial relative X of monster for wet guttural proximity breathing!
    const pRightX = Math.cos(sim.player.yaw);
    const pRightZ = -Math.sin(sim.player.yaw);
    const monsterRelX = (sim.monster.x - sim.player.x) * pRightX + (sim.monster.z - sim.player.z) * pRightZ;
    audio.updateAmbient(dt, rawDanger, monsterDist, monsterRelX, sim.mode === 'playing');

    const prompt = sim.mode === 'playing' ? sim.getNearestInteractable() : null;
    hud.update(sim, prompt, dt, jumpscareTimer > 0);

    post.render({
      time: elapsedClock,
      danger,
      scare: scareAmount,
      blink: blinkShutter,
      flash: flashWhiteout,
      lightning: sim.lightningIntensity,
      exposure: jumpscareTimer > 0 ? 1.42 : sim.mode === 'title' ? 1.32 : 1.12,
    });
    if (swGl2) {
      swFence = swGl2.fenceSync(swGl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
      swGl2.flush();
    }
  }

  requestAnimationFrame(tick);
}

void boot();
