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

  // 1. Renderer (WebGL2 + PCFSoft Shadows + AgX handled in post-pipeline)
  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping; // AgX applied cleanly in HorrorPostPipeline
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'wv-canvas';
  app.appendChild(renderer.domElement);

  // 2. Scene & Camera
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x060a14);
  scene.fog = new THREE.FogExp2(0x070c18, 0.032);

  const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.06, 60);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  // Subtle moonlight hemisphere bounce ONLY for un-lightmapped dynamic meshes (keeps Cycles shadows deep!)
  const hemi = new THREE.HemisphereLight(0x4b6a9c, 0x181310, 0.28);
  scene.add(hemi);

  // 3. Core Subsystems
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  const audio = new ArchiveAudioEngine();
  const post = createHorrorPostPipeline(renderer, scene, camera);
  const viewmodels = new FirstPersonViewmodels(camera, scene);
  const worldObjects = new WorldDynamicObjects(LAYOUT);
  const monsterRig = new MonsterVisualRig();
  scene.add(worldObjects.group);
  scene.add(monsterRig.group);

  let exitSignMat: THREE.MeshBasicMaterial | null = null;
  let flashWhiteout = 0;
  let blinkShutter = 0;
  let titlePanAngle = 0;

  // 4. Input State
  const keys = new Set<string>();
  let yaw = sim.player.yaw;
  let pitch = 0;
  let pointerLocked = false;
  let assetsReady = false;

  const requestLock = () => {
    try {
      renderer.domElement.requestPointerLock?.();
    } catch {
      // Headless or browser restriction — fallback arrow/drag look still works!
    }
  };

  const startShift = (kind: MonsterKind) => {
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
    requestLock();
    hud.showCaption(
      kind === 'librarian'
        ? 'DISPATCH: Nearest ceramic fuse detected on the Foyer West Console (to your left). Quiet — she shushes first.'
        : 'DISPATCH: Nearest ceramic fuse detected on the Foyer West Console (to your left). Keep your eyes on Gary!',
      5.0,
    );
  };

  const hud = new ContractorHud(app, {
    onStartShift: startShift,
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
      sim.reset(sim.monsterKind, 'title');
      document.exitPointerLock?.();
    },
  });

  // Pointer Lock & Fallback Mouse Drag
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

  window.addEventListener('wheel', (e) => {
    if (sim.mode !== 'playing') return;
    const idx = WEAPON_ORDER.indexOf(sim.player.equippedWeapon);
    const next = (idx + (e.deltaY > 0 ? 1 : -1) + WEAPON_ORDER.length) % WEAPON_ORDER.length;
    sim.selectWeapon(WEAPON_ORDER[next]);
  }, { passive: true });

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
        case 'flashlight_smack':
          audio.playFlashlightSmack();
          worldObjects.spawnSoundRing(ev.x ?? p.x, ev.z ?? p.z, 0xffcc40, 2.8);
          hud.showCaption('SMACK! Battery jolted back to life. (Very loud.)', 2.0);
          break;
        case 'flashlight_die':
          audio.playFlashlightDie();
          hud.showCaption('Flashlight died! Press [F] to smack it!', 2.8);
          break;
        case 'shush': {
          const mx = ev.x ?? sim.monster.x;
          const mz = ev.z ?? sim.monster.z;
          const r = relOf(mx, mz);
          audio.playLibrarianShush(r.relX, r.dist);
          worldObjects.spawnSoundRing(mx, mz, 0xff5a36, 3.6);
          const zone = getArchiveZoneName(mx, mz);
          const prox = r.dist > 8.5 ? 'DISTANT' : 'NEARBY';
          hud.showCaption(`[${prox} "SHHHHHHH!" — ${zone}]`, 2.2);
          break;
        }
        case 'gary_freeze': {
          const r = relOf(ev.x, ev.z);
          audio.playGaryFreezeSting(r.dist);
          if (ev.label === 'JAZZ_HANDS') {
            hud.showCaption('Gary froze mid-jazz-hands.', 1.7);
          } else if (ev.label === 'TIPTOE_SNEAK') {
            hud.showCaption('Gary froze mid-tiptoe.', 1.5);
          }
          break;
        }
        case 'gary_excuse': {
          const zone = getArchiveZoneName(ev.x ?? sim.monster.x, ev.z ?? sim.monster.z);
          hud.showCaption(`[POLITE WHISPER: "...excuse me..." — ${zone}]`, 2.5);
          break;
        }
        case 'chicken_bounce': {
          const r = relOf(ev.x, ev.z);
          audio.playChickenSquawk(r.relX, r.dist);
          worldObjects.spawnSoundRing(ev.x ?? p.x, ev.z ?? p.z, 0xffdf2b, 2.6);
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
          hud.showCaption('KABOOM!! The surplus dud grenade finally went off!', 3.2);
          break;
        case 'phone_start':
          audio.startHoldMusic(() => relOf(LAYOUT.deskPhone.x, LAYOUT.deskPhone.z));
          worldObjects.spawnSoundRing(LAYOUT.deskPhone.x, LAYOUT.deskPhone.z, 0x4dff94, 4.2);
          hud.showCaption('[ELEVATOR HOLD MUSIC — RECEPTION DESK] ♪ "Your claim is important to us..."', 4.0);
          break;
        case 'phone_end':
          audio.stopHoldMusic();
          break;
        case 'fuse_pickup':
          audio.playFuseChime(false);
          hud.showBonusToast(`+100 FUSE RECOVERED (${sim.stats.fusesCollected}/5)`, 2.2);
          hud.showCaption(`Picked up ceramic fuse from ${ev.label}. Bring it to the South Exit Breaker Panel!`, 3.0);
          reportContractorScore(sim.stats.score);
          break;
        case 'fuse_install':
          audio.playFuseChime(true);
          worldObjects.triggerBreakerSpark(sim.stats.fusesInstalled - 1);
          hud.showBonusToast(`+${ev.points} BREAKER FUSE INSTALLED!`, 2.5);
          reportContractorScore(sim.stats.score);
          break;
        case 'shutter_open':
          audio.playShutterOpen();
          hud.showCaption('ALL 5 FUSES POWERED! Steel Exit Shutter rising — GET OUT!', 4.2);
          break;
        case 'card_pickup':
          audio.playFuseChime(false);
          hud.showBonusToast('+75 WARRANTY CARD', 2.2);
          hud.showCaption(ev.label || 'Warranty Void.', 4.5);
          reportContractorScore(sim.stats.score);
          break;
        case 'decoy_bonus':
          hud.showBonusToast(ev.label || 'DECOY BONUS!', 2.6);
          reportContractorScore(sim.stats.score);
          break;
        case 'player_blink':
          hud.showCaption('You blinked!', 1.0);
          break;
        case 'player_scream':
          audio.playScream();
          hud.showCaption('INVOLUNTARY CONTRACTOR YELP! (You alerted the archive!)', 2.4);
          break;
        case 'player_caught':
          audio.stopHoldMusic();
          document.exitPointerLock?.();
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
        hud.showCaption('No chicken in hand — go pick it up with [E]!', 2.0);
      } else if (res.kind === 'dud_grenade' && res.extra === 'empty') {
        hud.showCaption('Out of surplus dud grenades.', 1.8);
      }
      return;
    }

    if (res.kind === 'flag_pistol') {
      const pop = res.extra === 'pop';
      audio.playFlagPistol(pop);
      if (pop) {
        worldObjects.spawnSoundRing(sim.player.x, sim.player.z, 0xff4040, 3.0);
        hud.showCaption('CLICK-BOING! A bright red "BANG!" flag pops out.', 2.2);
      } else {
        hud.showCaption('Wound the "BANG!" flag back into the barrel.', 1.6);
      }
    } else if (res.kind === 'confetti_shotgun') {
      audio.playConfettiShotgun();
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
      const origin = camera.position.clone().addScaledVector(fwd, 0.62);
      origin.y -= 0.14;
      worldObjects.spawnConfettiBurst(origin, fwd, 165);
      worldObjects.spawnSoundRing(sim.player.x + fwd.x * 2.2, sim.player.z + fwd.z * 2.2, 0xff52b8, 3.6);
      hud.showCaption('POP! Confetti. And a small paper party horn noise.', 2.6);
    } else if (res.kind === 'rubber_chicken') {
      hud.showCaption('Hurled the Tactical Rubber Chicken down the hall!', 2.0);
    } else if (res.kind === 'dud_grenade') {
      hud.showCaption('Threw Surplus Dud Grenade... nothing happened. (Yet.)', 2.8);
    }
  };

  window.addEventListener('keydown', (e) => {
    // Prevent page scroll on gameplay keys
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }

    keys.add(e.code);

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
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    post.setSize(window.innerWidth, window.innerHeight, pr);
  });

  // 5. Async Load Cycles-Baked Archive GLB + 3 Lightmaps + Specular HDR + Sculpted Monsters!
  try {
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath('./draco/');
    const gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(dracoLoader);
    const hdrLoader = new HDRLoader();
    const pmrem = new THREE.PMREMGenerator(renderer);

    hud.setReady(false, 'LOADING CYCLES ARCHIVE...');
    const manifestRes = await fetch('./archive_manifest.json');
    const manifest = (await manifestRes.json()) as ArchiveManifest;

    const [archiveGltf, lightmaps, envHdr] = await Promise.all([
      gltfLoader.loadAsync('./models/archive.glb'),
      loadCyclesLightMaps(manifest, renderer.capabilities.getMaxAnisotropy()),
      hdrLoader.loadAsync('./hdr/env_archive.hdr'),
      monsterRig.load(gltfLoader),
    ]);

    const envRT = pmrem.fromEquirectangular(envHdr);
    scene.environment = envRT.texture;
    envHdr.dispose();
    pmrem.dispose();
    dracoLoader.dispose();

    const refs = applyCyclesLightmapsToArchive(archiveGltf.scene, manifest, lightmaps);
    exitSignMat = refs.exitSignMat;
    scene.add(archiveGltf.scene);

    assetsReady = true;
    hud.setReady(true);
  } catch (err) {
    console.error('[WARRANTY VOID] Asset load failed:', err);
    hud.setReady(false, 'LOAD ERROR — CHECK CONSOLE');
    return;
  }

  // Expose QA staging hook for Playwright Chrome Metal verification
  (window as unknown as Record<string, unknown>).__WARRANTY_VOID__ = {
    sim,
    isReady: () => assetsReady,
    startShift: (kind: MonsterKind = 'librarian') => startShift(kind),
    setHudHidden: (hidden: boolean) => {
      hud.root.style.display = hidden ? 'none' : '';
    },
    stageShot: (preset: 'hall' | 'confetti_monster' | 'breaker' | 'death' | 'win' | 'gary_jazz' | 'cover') => {
      hud.root.style.display = '';
      if (preset === 'cover') {
        startShift('librarian');
        hud.root.style.display = 'none';
        sim.player.x = -0.35;
        sim.player.z = 3.25;
        yaw = -0.10;
        pitch = 0.08;
        sim.player.yaw = yaw;
        sim.player.pitch = pitch;
        sim.player.equippedWeapon = 'confetti_shotgun';
        sim.monster.x = 0.10;
        sim.monster.z = -0.55;
        sim.monster.yaw = -0.12;
        sim.monster.librarianState = 'SHUSH';
        sim.monster.shushProgress = 0.90;
        sim.monster.stateTimer = 5.0;
        camera.position.set(sim.player.x, sim.player.y, sim.player.z);
        camera.rotation.set(pitch, yaw, 0, 'YXZ');
        camera.updateMatrixWorld();
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
        const origin = camera.position.clone().addScaledVector(fwd, 0.90);
        origin.y -= 0.18;
        worldObjects.spawnConfettiBurst(origin, fwd, 150);
      } else if (preset === 'hall') {
        startShift('librarian');
        sim.player.x = -8.0;
        sim.player.z = 2.6;
        yaw = 0.04;
        pitch = -0.04;
        sim.player.yaw = yaw;
        sim.player.pitch = pitch;
        sim.player.equippedWeapon = 'flag_pistol';
        sim.player.flagExtended = true;
        sim.monster.x = -8.0;
        sim.monster.z = -5.8;
        hud.showCaption('West Book Stacks — Flag Pistol ready. Something just moved down the aisle...', 5.0);
      } else if (preset === 'confetti_monster') {
        startShift('librarian');
        sim.player.x = 0.0;
        sim.player.z = 3.1;
        yaw = 0.0;
        pitch = 0.08;
        sim.player.yaw = yaw;
        sim.player.pitch = pitch;
        sim.player.equippedWeapon = 'confetti_shotgun';
        sim.monster.x = 0.0;
        sim.monster.z = -0.55;
        sim.monster.yaw = 0.0; // faces +Z straight at player!
        sim.monster.librarianState = 'SHUSH';
        sim.monster.shushProgress = 0.85;
        sim.monster.stateTimer = 4.0;
        // Fire dazzling 3D confetti burst around the Librarian while keeping her open-book head & glowing spectacles razor-clear!
        camera.position.set(sim.player.x, sim.player.y, sim.player.z);
        camera.rotation.set(pitch, yaw, 0, 'YXZ');
        camera.updateMatrixWorld();
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
        const origin = camera.position.clone().addScaledVector(fwd, 0.85);
        origin.y -= 0.16;
        worldObjects.spawnConfettiBurst(origin, fwd, 175);
        worldObjects.spawnSoundRing(0.0, -0.55, 0xff52b8, 2.8);
        sim.stats.fusesInstalled = 2;
        sim.stats.score = 650;
        hud.showBonusToast('CONFETTI BAIT +150', 5.0);
        hud.showCaption('POP! Confetti. And a small paper party horn noise.', 5.0);
      } else if (preset === 'gary_jazz') {
        startShift('gary');
        sim.player.x = 0.0;
        sim.player.z = 3.0;
        yaw = 0.0;
        pitch = 0.05;
        sim.player.yaw = yaw;
        sim.player.pitch = pitch;
        sim.player.equippedWeapon = 'rubber_chicken';
        sim.monster.x = 0.0;
        sim.monster.z = -0.3;
        sim.monster.yaw = 0.0;
        sim.monster.garyState = 'FROZEN_POSE';
        sim.monster.garyPose = 'JAZZ_HANDS';
        hud.showCaption('Gary froze mid-jazz-hands.', 5.0);
      } else if (preset === 'breaker') {
        startShift('librarian');
        sim.player.x = -1.95;
        sim.player.z = 6.65;
        yaw = Math.PI + 0.14; // look South toward Exit Shutter & Breaker Panel (within interact range!)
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
  let elapsedClock = 0;

  function tick(now: number): void {
    requestAnimationFrame(tick);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
    lastNow = now;
    elapsedClock += dt;

    if (sim.mode === 'playing') {
      // Optional keyboard yaw turning for accessibility / trackpad users
      if (keys.has('ArrowLeft')) yaw += 2.0 * dt;
      if (keys.has('ArrowRight')) yaw -= 2.0 * dt;

      const fwd = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      const rgt = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
      const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
      const crouch = keys.has('KeyC') || keys.has('ControlLeft') || keys.has('ControlRight');

      const events = sim.step(dt, { forward: fwd, right: rgt, yaw, pitch, sprint, crouch });
      handleEvents(events);

      // Update camera to player eye + subtle walk head-bob
      const bobAmt = Math.min(1, sim.player.speed / 4.0) * (sim.player.sprinting ? 0.055 : 0.032);
      const bobY = Math.sin(sim.player.bobPhase) * bobAmt;
      const bobRoll = Math.cos(sim.player.bobPhase * 0.5) * bobAmt * 0.45;
      camera.position.set(sim.player.x, sim.player.y + bobY, sim.player.z);
      camera.rotation.set(sim.player.pitch, sim.player.yaw, bobRoll, 'YXZ');
    } else if (sim.mode === 'title') {
      // Dramatic live beauty-pan inside the Cycles-baked Central Reading Hall (banker lamps, chandelier, moonlight, & Librarian silhouette!)
      titlePanAngle += dt * 0.12;
      const camX = -0.8 + Math.sin(titlePanAngle) * 1.1;
      const camZ = 3.15 + Math.cos(titlePanAngle * 0.6) * 0.45;
      camera.position.set(camX, 1.78, camZ);
      camera.lookAt(1.05, 1.48, -1.65);
      // Pose The Librarian ominously on the right side of the frame beneath the chandelier & warm desk lamp!
      sim.monster.kind = 'librarian';
      sim.monster.x = 1.05;
      sim.monster.z = -1.35;
      sim.monster.yaw = -0.38;
      sim.monster.librarianState = 'SHUSH';
      sim.monster.shushProgress = 0.72;
      sim.monster.speed = 0;
    }

    // Update 3D Visual Rigs
    viewmodels.update(sim.player, elapsedClock, dt, sim.mode === 'playing');
    monsterRig.update(sim.monster, elapsedClock, dt);
    worldObjects.update(sim, exitSignMat, elapsedClock, dt);

    // Proximity Horror Danger & Eyelid Blink Shutter & Flashbang Decay
    const monsterDist = Math.hypot(sim.player.x - sim.monster.x, sim.player.z - sim.monster.z);
    const rawDanger = sim.mode === 'playing' ? THREE.MathUtils.clamp(1 - (monsterDist - 1.5) / 9.5, 0, 1) : 0.08;
    const pulse = 0.78 + 0.22 * Math.sin(elapsedClock * (3.5 + rawDanger * 9.0));
    const danger = rawDanger * pulse;

    const targetBlink = sim.player.blinkTimer > 0 ? 1.0 : 0.0;
    blinkShutter += (targetBlink - blinkShutter) * Math.min(1, dt * 24.0);
    flashWhiteout = Math.max(0, flashWhiteout - dt * 1.6);

    audio.updateAmbient(dt, rawDanger, monsterDist);

    const prompt = sim.mode === 'playing' ? sim.getNearestInteractable() : null;
    hud.update(sim, prompt, dt);

    post.render({
      time: elapsedClock,
      danger,
      blink: blinkShutter,
      flash: flashWhiteout,
      exposure: sim.mode === 'title' ? 1.44 : 1.36,
    });
  }

  requestAnimationFrame(tick);
}

void boot();
