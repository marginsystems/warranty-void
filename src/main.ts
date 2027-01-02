import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { ArchiveAudioEngine } from './audio/archive-audio.ts';
import { reportContractorScore, reportEscapeSpeedrun, resetScoreReporter } from './game/owa-bridge.ts';
import { CutsceneDirector, type CutsceneFrameOutput } from './render/cutscene-director.ts';
import {
  applyArchiveLightmapBounce,
  createArchiveBounceController,
  type ArchiveBounceController,
} from './render/archive-bounce.ts';
import { buildArchiveBounceScene } from './render/archive-bounce-scene.ts';
import {
  applyCyclesLightmapsToArchive,
  freezeStaticTransforms,
  loadCyclesLightMaps,
  mergeStaticArchiveGeometry,
} from './render/lightmap-material.ts';
import {
  detectIsPhone,
  getShadowMapSize,
  getTargetPixelRatio,
  portraitFov,
  setCameraFovIfChanged,
} from './render/mobile-tier.ts';
import { MonsterVisualRig } from './render/monster-rig.ts';
import { clearPbrTextureCache } from './render/pbr-textures.ts';
import { createHorrorPostPipeline } from './render/post-pipeline.ts';
import {
  createRenderLoopController,
  disposeRendererAndContext,
  disposeSceneResources,
} from './render/webgl-lifecycle.ts';
import { REMIX } from './remix.config.ts';
import { FirstPersonViewmodels } from './render/viewmodels.ts';
import { WorldDynamicObjects } from './render/world-objects.ts';
import { WarrantyVoidSim } from './sim/game-sim.ts';
import { LAYOUT } from './sim/layout.ts';
import type { ArchiveManifest, MonsterKind, SimEvent, WeaponId } from './sim/types.ts';
import { CARD_TO_TAPE_ID, EVIDENCE_TAPE_META, type VoiceLineId } from './story/story-script.ts';
import { ContractorHud } from './ui/contractor-hud.ts';
import { TouchControls, clampLookPitch, isTouchFirstDevice } from './ui/touch-controls.ts';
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

  // Start network downloads immediately (before first-paint RAF & synchronous procedural PBR generation!)
  // so manifest, GLBs, HDR, and chained Cycles lightmaps stream in parallel instead of waterfalling.
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath('./draco/');
  const gltfLoader = new GLTFLoader();
  gltfLoader.setDRACOLoader(dracoLoader);

  const manifestPromise: Promise<ArchiveManifest> = fetch('./archive_manifest.json').then((res) => {
    if (!res.ok) throw new Error(`archive_manifest.json HTTP ${res.status}`);
    return res.json() as Promise<ArchiveManifest>;
  });
  const archiveGlbPromise = gltfLoader.loadAsync('./models/archive.glb');
  const libGlbPromise = gltfLoader.loadAsync('./models/librarian.glb');
  const garyGlbPromise = gltfLoader.loadAsync('./models/gary.glb');
  const lightmapsPromise = manifestPromise.then((manifest) => loadCyclesLightMaps(manifest, 8));

  // Prevent unhandled rejection noise while synchronous setup runs; real errors are awaited in try/catch below.
  const suppressEarlyRejection = () => {};
  manifestPromise.catch(suppressEarlyRejection);
  archiveGlbPromise.catch(suppressEarlyRejection);
  libGlbPromise.catch(suppressEarlyRejection);
  garyGlbPromise.catch(suppressEarlyRejection);
  lightmapsPromise.catch(suppressEarlyRejection);

  // 0. Mount title HUD immediately & yield one paint frame so first-paint NEVER sits blank while WebGL/textures init!
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  const audio = new ArchiveAudioEngine();
  const cutscene = new CutsceneDirector();
  const touchFirst = isTouchFirstDevice();
  if (touchFirst) {
    document.body.classList.add('wv-touch-ui');
  }
  let touchControls: TouchControls | null = null;
  let jumpscareTimer = 0;
  let deathSignoffPending = false;
  let requestLock = () => {};
  let startShift = (_kind: MonsterKind, _withIntro = false) => {};
  let skipActiveCutscene = () => {};
  let selectWeaponAction = (_weapon: WeaponId) => {};

  const hud = new ContractorHud(
    app,
    {
      onStartShift: (kind, withIntro) => startShift(kind, withIntro),
      onResume: () => {
        if (sim.mode === 'paused') {
          sim.mode = 'playing';
          requestLock();
        }
      },
      onRestart: () => startShift(sim.monsterKind, false),
      onToggleMute: () => {
        const m = audio.toggleMute();
        hud.setMuted(m);
      },
      onReturnTitle: () => {
        audio.stopHoldMusic();
        audio.stopVoice(false);
        cutscene.cancel();
        touchControls?.reset();
        jumpscareTimer = 0;
        deathSignoffPending = false;
        sim.reset(sim.monsterKind, 'title');
        document.exitPointerLock?.();
      },
      onPlayOtherChapter: (nextKind: MonsterKind) => startShift(nextKind, true),
      onSkipCutscene: () => skipActiveCutscene(),
      onReplayTape: (voiceId: VoiceLineId) => {
        audio.ensureStarted();
        audio.playVoiceLine(voiceId, { interrupt: true });
      },
      onSelectWeapon: (weapon: WeaponId) => selectWeaponAction(weapon),
    },
    { touchFirst },
  );
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

  // 1. Renderer (WebGL2 + PCF Shadows + AgX Horror Finishing Pass)
  // 100% of frames render through EffectComposer's depth-backed render target, so drop unused default depth/stencil!
  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
  // Detect software CPU rasterizers (SwiftShader/llvmpipe) to auto-select smooth lightweight render tier
  const gl = renderer.getContext();
  const dbgExt = gl.getExtension('WEBGL_debug_renderer_info');
  const glVendorStr = dbgExt ? String(gl.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '');
  const isSoftwareGl = /swiftshader|llvmpipe|software|mesa offscreen/i.test(glVendorStr);
  // Start HDR fetch right after software-GL check (still before synchronous PBR texture generation) so
  // hardware GPUs stream HDR in parallel while SwiftShader/llvmpipe skips downloading it altogether.
  const envHdrPromise: Promise<THREE.DataTexture | null> = isSoftwareGl
    ? Promise.resolve(null)
    : new HDRLoader().loadAsync('./hdr/env_archive.hdr');
  envHdrPromise.catch(suppressEarlyRejection);
  const isPhone = detectIsPhone();
  const computePixelRatio = () => getTargetPixelRatio(window.devicePixelRatio || 1, isPhone, isSoftwareGl);
  const initialPixelRatio = computePixelRatio();
  const shadowMapSize = getShadowMapSize(isPhone);

  renderer.setPixelRatio(initialPixelRatio);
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
  scene.fog = new THREE.FogExp2(REMIX.look.fogColor, REMIX.look.fogDensity);

  const initialAspect = window.innerWidth / window.innerHeight;
  const camera = new THREE.PerspectiveCamera(portraitFov(68, initialAspect), initialAspect, 0.06, 48);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  // Ultra-dim cold midnight ambient strictly so dynamic geometry silhouettes barely exist in pitch black
  const hemi = new THREE.HemisphereLight(0x283a5c, 0x090708, 0.055);
  scene.add(hemi);

  // 3. Core Subsystems
  const post = createHorrorPostPipeline(renderer, scene, camera, isSoftwareGl, {
    isPhone,
    pixelRatio: initialPixelRatio,
  });
  const viewmodels = new FirstPersonViewmodels(camera, scene, isSoftwareGl, shadowMapSize);
  const worldObjects = new WorldDynamicObjects(LAYOUT, isSoftwareGl);
  const monsterRig = new MonsterVisualRig(isSoftwareGl);
  scene.add(worldObjects.group);
  scene.add(monsterRig.group);
  let bounce: ArchiveBounceController | null = null;
  let envRT: THREE.WebGLRenderTarget | null = null;
  let lastNow = performance.now();
  let lastSwRender = -1000;
  const swGl2 =
    isSoftwareGl && typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext ? gl : null;
  let swFence: WebGLSync | null = null;
  let elapsedClock = 0;

  let runFrame = (_now: number): void => {};
  const onResize = (): void => {
    if (lifecycle.isDisposed()) return;
    const pr = computePixelRatio();
    const nextAspect = window.innerWidth / window.innerHeight;
    camera.aspect = nextAspect;
    if (!cutscene.isActive() && jumpscareTimer <= 0 && sim.mode !== 'playing') {
      camera.fov = portraitFov(68, nextAspect);
    }
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    post.setSize(window.innerWidth, window.innerHeight, pr);
  };
  const onVisibilityChange = (): void => {
    if (document.hidden) {
      touchControls?.reset();
    }
    lifecycle.handleVisibilityChange();
  };
  const onContextLost = (event: Event): void => {
    lifecycle.handleContextLost(event);
  };
  const onContextRestored = (): void => {
    lifecycle.handleContextRestored();
  };
  const onPageHide = (event: PageTransitionEvent): void => {
    lifecycle.handlePageHide(event);
  };
  const onBeforeUnload = (): void => {
    lifecycle.disposeAll();
  };

  const lifecycle = createRenderLoopController({
    onFrame: (now) => runFrame(now),
    onResetClock: () => {
      lastNow = performance.now();
    },
    onSuspendAudio: () => {
      touchControls?.reset();
      audio.suspend();
    },
    onResumeAudio: () => {
      audio.resume();
    },
    onContextLost: () => {
      swFence = null;
      touchControls?.reset();
    },
    onDispose: () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost, false);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored, false);

      touchControls?.dispose();
      touchControls = null;
      document.body.classList.remove('wv-touch-ui');

      if (swFence && swGl2) {
        try {
          swGl2.deleteSync(swFence);
        } catch {
          // Ignore sync cleanup error when context is already gone
        }
        swFence = null;
      }

      cutscene.cancel();
      bounce?.dispose();
      bounce = null;
      post.dispose();
      audio.dispose();
      envRT?.dispose();
      envRT = null;
      disposeSceneResources(scene);
      clearPbrTextureCache();
      disposeRendererAndContext(renderer);
    },
  });

  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', onVisibilityChange);
  renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
  renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('beforeunload', onBeforeUnload);

  let exitSignMat: THREE.MeshBasicMaterial | null = null;
  let lampBulbs: Array<{ mat: THREE.MeshBasicMaterial; pos: THREE.Vector3 }> = [];
  let flashWhiteout = 0;
  let blinkShutter = 0;
  let titlePanAngle = 0;
  let strafeTilt = 0;
  let pickupDip = 0;
  let smackKick = 0;
  let crouchSmooth = 0;
  const spokenFuseMilestones = new Set<number>();
  const spokenReactiveLines = new Set<VoiceLineId>();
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
    if (touchFirst) return;
    try {
      const maybePromise = renderer.domElement.requestPointerLock?.() as Promise<void> | undefined;
      maybePromise?.catch?.(() => {
        // Headless or browser restriction: fallback drag/arrow look still works!
      });
    } catch {
      // Headless or browser restriction: fallback drag/arrow look still works!
    }
  };

  skipActiveCutscene = () => {
    if (!cutscene.isActive()) return;
    const activeKind = cutscene.getKind();
    cutscene.skip(sim, camera);
    if (activeKind === 'intro_librarian' || activeKind === 'intro_gary' || activeKind === 'shutter_breach') {
      audio.stopVoice(true);
      yaw = sim.player.yaw;
      pitch = sim.player.pitch;
      requestLock();
    }
  };

  startShift = (kind: MonsterKind, withIntro = false) => {
    if (!assetsReady) return;
    audio.setActiveChapter(kind);
    audio.ensureStarted();
    audio.stopHoldMusic();
    audio.stopVoice(false);
    audio.resetShiftCooldowns();
    cutscene.cancel();
    touchControls?.reset();
    resetScoreReporter();
    sim.reset(kind, 'playing');
    spokenFuseMilestones.clear();
    spokenReactiveLines.clear();
    hud.clearTransient();
    yaw = sim.player.yaw;
    pitch = 0;
    flashWhiteout = 0;
    blinkShutter = 0;
    strafeTilt = 0;
    pickupDip = 0;
    smackKick = 0;
    crouchSmooth = 0;
    jumpscareTimer = 0;
    deathSignoffPending = false;
    lastBatterySputterSound = -10;
    setCameraFovIfChanged(camera, portraitFov(68, camera.aspect));

    if (withIntro) {
      const introKind = kind === 'librarian' ? 'intro_librarian' : 'intro_gary';
      const voiceId: VoiceLineId = kind === 'librarian' ? 'mara_intro_librarian' : 'mara_intro_gary';
      cutscene.start(introKind, sim, () => {
        yaw = sim.player.yaw;
        pitch = 0;
        requestLock();
      });
      audio.playVoiceLine(voiceId, { interrupt: true });
    } else {
      requestLock();
      hud.showCaption(
        REMIX[kind].startText,
        4.2,
      );
    }
  };

  document.addEventListener('pointerlockchange', () => {
    pointerLocked = document.pointerLockElement === renderer.domElement;
  });

  if (!touchFirst) {
    let dragging = false;
    renderer.domElement.addEventListener('mousedown', (e) => {
      if (sim.mode !== 'playing' || cutscene.isActive()) return;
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
      if (sim.mode !== 'playing' || cutscene.isActive()) return;
      if (!pointerLocked && !dragging) return;
      const sens = 0.0022;
      yaw -= e.movementX * sens;
      pitch = Math.max(-1.34, Math.min(1.34, pitch - e.movementY * sens));
    });
  }

  const selectWeaponWithAudio = (w: WeaponId) => {
    if (sim.player.equippedWeapon !== w) {
      sim.selectWeapon(w);
      audio.playWeaponSwitch(w);
    }
  };
  selectWeaponAction = selectWeaponWithAudio;

  const triggerReactiveMara = (id: VoiceLineId) => {
    if (spokenReactiveLines.has(id) || audio.isVoiceActive() || cutscene.isActive()) return;
    spokenReactiveLines.add(id);
    audio.playVoiceLine(id, { interrupt: false });
  };

  window.addEventListener(
    'wheel',
    (e) => {
      if (sim.mode !== 'playing' || cutscene.isActive()) return;
      const idx = WEAPON_ORDER.indexOf(sim.player.equippedWeapon);
      const next = (idx + (e.deltaY > 0 ? 1 : -1) + WEAPON_ORDER.length) % WEAPON_ORDER.length;
      selectWeaponWithAudio(WEAPON_ORDER[next]);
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
          audio.playMonsterStep(r.relX, r.dist, Boolean(ev.sprinting), sim.time);
          break;
        }
        case 'monster_neck_crack': {
          const r = relOf(ev.x ?? sim.monster.x, ev.z ?? sim.monster.z);
          audio.playNeckCrack(r.relX, r.dist);
          break;
        }
        case 'monster_spot': {
          const r = relOf(ev.x ?? sim.monster.x, ev.z ?? sim.monster.z);
          audio.playHorrorSpotSting(r.dist, sim.time, r.relX);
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
          smackKick = 1.0;
          worldObjects.spawnSoundRing(ev.x ?? p.x, ev.z ?? p.z, 0xffcc40, 2.8);
          triggerReactiveMara('mara_flashlight_smack');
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
          hud.showCaption(`[${prox} "${REMIX.librarian.noiseText}" — ${zone}]`, 2.0);
          break;
        }
        case 'gary_freeze': {
          const r = relOf(ev.x ?? sim.monster.x, ev.z ?? sim.monster.z);
          audio.playGaryFreezeSting(r.dist, sim.time, r.relX);
          break;
        }
        case 'gary_vanish': {
          const r = relOf(ev.x ?? sim.monster.x, ev.z ?? sim.monster.z);
          audio.playGaryVanish(r.relX, r.dist);
          break;
        }
        case 'gary_ambush_reveal': {
          const r = relOf(ev.x ?? sim.monster.x, ev.z ?? sim.monster.z);
          audio.playGaryAmbushReveal(r.relX, r.dist, sim.time);
          break;
        }
        case 'gary_shift': {
          const r = relOf(ev.x ?? sim.monster.x, ev.z ?? sim.monster.z);
          audio.playGaryShift(r.relX, r.dist, ev.label ?? 'scrape', sim.time);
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
          triggerReactiveMara('mara_first_phone');
          break;
        case 'phone_end':
          audio.stopHoldMusic();
          break;
        case 'fuse_pickup':
          audio.playFuseChime(false);
          pickupDip = 1.0;
          hud.showBonusToast(`+100 FUSE (${sim.stats.fusesCollected}/5)`, 2.0);
          reportContractorScore(sim.stats.score);
          break;
        case 'fuse_install': {
          audio.playFuseChime(true);
          pickupDip = 0.85;
          worldObjects.triggerBreakerSpark(sim.stats.fusesInstalled - 1);
          hud.showBonusToast(`+${ev.points} BREAKER FUSE`, 2.2);
          reportContractorScore(sim.stats.score);

          // Trigger Mara's voiced story progression calls on Fuses 1..4!
          const count = sim.stats.fusesInstalled;
          if (count >= 1 && count <= 4 && !spokenFuseMilestones.has(count)) {
            spokenFuseMilestones.add(count);
            const fuseVoices: Record<number, VoiceLineId> = {
              1: 'mara_fuse_1',
              2: 'mara_fuse_2',
              3: 'mara_fuse_3',
              4: 'mara_fuse_4',
            };
            audio.playVoiceLine(fuseVoices[count], { interrupt: false });
            // Dramatic voltage-spike blackout flicker right as Mara says "whoa, voltage spike!" on Fuse 2!
            if (count === 2) {
              sim.blackoutTimer = Math.max(sim.blackoutTimer, 2.7);
              sim.flashlightSurgeTimer = 0.65;
              audio.playBlackoutSurge();
            }
          }
          break;
        }
        case 'shutter_open':
          audio.playShutterOpen();
          cutscene.start('shutter_breach', sim);
          audio.playVoiceLine('mara_shutter_open', { interrupt: true });
          break;
        case 'card_pickup': {
          pickupDip = 0.75;
          const tapeVoice = ev.cardId ? CARD_TO_TAPE_ID[ev.cardId] : undefined;
          const tapeMeta = ev.cardId ? EVIDENCE_TAPE_META[ev.cardId] : undefined;
          if (tapeVoice) {
            audio.playVoiceLine(tapeVoice, { interrupt: true });
            hud.showBonusToast(`+75 ${tapeMeta ? tapeMeta.tapeNum : 'EVIDENCE TAPE'}`, 2.4);
          } else {
            audio.playFuseChime(false);
            hud.showBonusToast('+75 WARRANTY CARD', 2.0);
            hud.showCaption(ev.label || 'Warranty Void.', 3.8);
          }
          reportContractorScore(sim.stats.score);
          break;
        }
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
          audio.stopVoice(false);
          cutscene.cancel();
          touchControls?.reset();
          document.exitPointerLock?.();
          if (sim.stats.caughtByMonster) {
            // Visceral 0.95s monster face-lunge jumpscare + ElevenLabs shriek before Mara's radio sign-off!
            jumpscareTimer = JUMPSCARE_DUR;
            deathSignoffPending = true;
            audio.playJumpscare();
            // Snap monster straight facing the player for maximum close-up terror!
            sim.monster.yaw = Math.atan2(sim.player.x - sim.monster.x, sim.player.z - sim.monster.z);
          } else {
            audio.playVoiceLine('mara_death_signoff', { interrupt: true });
          }
          reportContractorScore(sim.stats.score);
          break;
        case 'player_escaped':
          audio.stopHoldMusic();
          touchControls?.reset();
          document.exitPointerLock?.();
          cutscene.start('escape_epilogue', sim);
          audio.playVoiceLine('mara_escape_epilogue', { interrupt: true });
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
      triggerReactiveMara('mara_first_confetti');
    } else if (res.kind === 'rubber_chicken') {
      triggerReactiveMara('mara_first_chicken');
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

    if (cutscene.isActive() && (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape')) {
      skipActiveCutscene();
      return;
    }

    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (sim.mode === 'playing') {
        sim.mode = 'paused';
        touchControls?.reset();
        document.exitPointerLock?.();
      } else if (sim.mode === 'paused') {
        sim.mode = 'playing';
        requestLock();
      }
      return;
    }

    if (e.code === 'KeyR' && (sim.mode === 'playing' || sim.mode === 'dead' || sim.mode === 'won' || sim.mode === 'paused')) {
      startShift(sim.monsterKind, false);
      return;
    }

    if (sim.mode !== 'playing' || cutscene.isActive()) return;

    if (e.code === 'Digit1') selectWeaponWithAudio('flag_pistol');
    if (e.code === 'Digit2') selectWeaponWithAudio('confetti_shotgun');
    if (e.code === 'Digit3') selectWeaponWithAudio('rubber_chicken');
    if (e.code === 'Digit4') selectWeaponWithAudio('dud_grenade');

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

  // Mount touch-only upright portrait controls strictly on touch-first devices
  if (touchFirst) {
    touchControls = new TouchControls(app, renderer.domElement, {
      onInteract: () => {
        if (sim.mode !== 'playing' || cutscene.isActive()) return;
        const evs: SimEvent[] = [];
        sim.interact(evs);
        handleEvents(evs);
      },
      onFlashlight: () => {
        if (sim.mode !== 'playing' || cutscene.isActive()) return;
        const evs: SimEvent[] = [];
        sim.smackFlashlight(evs);
        handleEvents(evs);
      },
      onUseItem: () => {
        if (sim.mode !== 'playing' || cutscene.isActive()) return;
        fireActiveWeapon();
      },
      onPause: () => {
        if (sim.mode !== 'playing' || cutscene.isActive()) return;
        sim.mode = 'paused';
        touchControls?.reset();
        document.exitPointerLock?.();
      },
      onSkipCutscene: () => skipActiveCutscene(),
      isCutsceneActive: () => cutscene.isActive(),
      onTouchActivity: () => audio.ensureStarted(),
    });
  }

  const disposePreloadedAssets = () => {
    dracoLoader.dispose();
    void envHdrPromise.then((hdr) => hdr?.dispose()).catch(suppressEarlyRejection);
    void lightmapsPromise
      .then((lms) => {
        for (const tex of Object.values(lms)) tex.dispose();
      })
      .catch(suppressEarlyRejection);
    void archiveGlbPromise.then((g) => disposeSceneResources(g.scene)).catch(suppressEarlyRejection);
    void libGlbPromise.then((g) => disposeSceneResources(g.scene)).catch(suppressEarlyRejection);
    void garyGlbPromise.then((g) => disposeSceneResources(g.scene)).catch(suppressEarlyRejection);
  };

  // 5. Await pre-started Cycles-Baked Archive GLB + 3 Lightmaps + Specular HDR + Nightmare Monsters!
  try {
    hud.setReady(false, 'LOADING ARCHIVE...');
    const manifest = await manifestPromise;
    if (lifecycle.isDisposed()) {
      disposePreloadedAssets();
      return;
    }
    if (!isSoftwareGl) {
      bounce = createArchiveBounceController(buildArchiveBounceScene(LAYOUT, manifest.lampBulbs));
    }

    const [archiveGltf, lightmaps, envHdr] = await Promise.all([
      archiveGlbPromise,
      lightmapsPromise,
      envHdrPromise,
      monsterRig.load(gltfLoader, { libGltf: libGlbPromise, garyGltf: garyGlbPromise }),
    ]);
    if (lifecycle.isDisposed()) {
      envHdr?.dispose();
      dracoLoader.dispose();
      for (const tex of Object.values(lightmaps)) {
        tex.dispose();
      }
      disposeSceneResources(archiveGltf.scene);
      disposeSceneResources(monsterRig.group);
      return;
    }
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    for (const tex of Object.values(lightmaps)) {
      tex.anisotropy = maxAniso;
    }
    // Stream ElevenLabs horror/ambient SFX & voiceovers right after 3D visual assets land (zero boot contention!)
    void audio.preloadBuffers();
    audio.preloadVoiceBuffers();

    if (envHdr) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      envRT = pmrem.fromEquirectangular(envHdr);
      scene.environment = envRT.texture;
      envHdr.dispose();
      pmrem.dispose();
    }
    dracoLoader.dispose();

    const refs = applyCyclesLightmapsToArchive(archiveGltf.scene, manifest, lightmaps, isSoftwareGl);
    if (!isSoftwareGl) {
      applyArchiveLightmapBounce(archiveGltf.scene);
    }
    // Run static archive geometry merge AFTER name-based lightmap and bounce passes!
    mergeStaticArchiveGeometry(archiveGltf.scene);
    freezeStaticTransforms(archiveGltf.scene);
    exitSignMat = refs.exitSignMat;
    lampBulbs = refs.lampBulbs;
    scene.add(archiveGltf.scene);

    // Paint the title scene immediately (no blocking secondary compile pass during boot!)
    monsterRig.setActiveKind('librarian');

    assetsReady = true;
    hud.setReady(true);
  } catch (err) {
    disposePreloadedAssets();
    bounce?.dispose();
    bounce = null;
    console.error('[WARRANTY VOID] Asset load failed:', err);
    hud.setReady(false, 'LOAD ERROR — CHECK CONSOLE');
    return;
  }

  // Expose QA staging hook for Playwright Chrome Metal verification & pickup-freeze stress testing
  (window as unknown as Record<string, unknown>).__WARRANTY_VOID__ = {
    sim,
    isReady: () => assetsReady,
    getBounceStats: () => bounce?.stats() ?? null,
    setBounceEnabled: (on: boolean) => {
      bounce?.setEnabled(on);
    },
    startShift: (kind: MonsterKind = 'librarian', withIntro = false) => startShift(kind, withIntro),
    skipCutscene: () => skipActiveCutscene(),
    isCutsceneActive: () => cutscene.isActive(),
    setHudHidden: (hidden: boolean) => {
      hud.root.style.display = hidden ? 'none' : '';
    },
    stageShot: (
      preset:
        | 'hall'
        | 'confetti_monster'
        | 'breaker'
        | 'death'
        | 'win'
        | 'gary_jazz'
        | 'jumpscare'
        | 'gary_jumpscare'
        | 'cover'
        | 'intro'
        | 'comms_tape'
        | 'epilogue'
        | 'wall_warning'
        | 'pause_codex',
    ) => {
      hud.root.style.display = '';
      cutscene.cancel();
      audio.stopVoice(false);
      jumpscareTimer = 0;
      deathSignoffPending = false;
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
        hud.showCaption(`[CLOSE "${REMIX.librarian.noiseText}" — READING HALL]`, 5.0);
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
      } else if (preset === 'gary_jumpscare') {
        startShift('gary');
        sim.player.x = 0.0;
        sim.player.z = 1.1;
        sim.monster.x = 0.0;
        sim.monster.z = 0.0;
        sim.monster.yaw = 0.0;
        sim.monster.vanishTimer = 0;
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
        startShift('librarian', false);
        sim.stats.fusesInstalled = 5;
        sim.stats.fusesCollected = 5;
        sim.stats.weaponsFired = 9;
        sim.stats.successfulDecoys = 5;
        sim.stats.cardsCollected = 3;
        sim.warrantyCards[0].collected = true;
        sim.warrantyCards[1].collected = true;
        sim.warrantyCards[3].collected = true;
        sim.stats.flashlightSmacks = 0;
        sim.stats.screams = 1;
        sim.stats.elapsedSec = 184;
        sim.stats.score = 3989;
        sim.mode = 'won';
      } else if (preset === 'intro') {
        startShift('librarian', true);
        // Fast-forward slightly into the dramatic Chapter I title + Reading Hall glide!
        cutscene.update(2.2, camera, sim);
      } else if (preset === 'comms_tape') {
        startShift('librarian', false);
        // Position player looking closely at the Vintage Dictaphone Tape Deck on the Reception Desk!
        sim.player.x = 4.35;
        sim.player.z = 7.45;
        yaw = -0.32;
        pitch = -0.34;
        sim.player.yaw = yaw;
        sim.player.pitch = pitch;
        sim.monster.x = -7.0;
        sim.monster.z = -5.0;
        audio.playVoiceLine('vance_tape_1', { interrupt: true });
      } else if (preset === 'epilogue') {
        startShift('librarian', false);
        sim.stats.fusesInstalled = 5;
        sim.shutterOpen = true;
        sim.shutterProgress = 1.0;
        sim.mode = 'won';
        cutscene.start('escape_epilogue', sim);
        audio.playVoiceLine('mara_escape_epilogue', { interrupt: true });
        cutscene.update(6.0, camera, sim);
      } else if (preset === 'wall_warning') {
        startShift('librarian', false);
        // Aim flashlight straight at the Foyer archway wall scrawled with "READ SECTION 4(B)"!
        sim.player.x = -3.35;
        sim.player.z = 5.75;
        yaw = 0.04;
        pitch = -0.10;
        sim.player.yaw = yaw;
        sim.player.pitch = pitch;
        sim.player.crouching = true;
        sim.player.equippedWeapon = 'confetti_shotgun';
        sim.monster.x = 7.5;
        sim.monster.z = -5.5;
        audio.playVoiceLine('mara_first_confetti', { interrupt: true });
      } else if (preset === 'pause_codex') {
        startShift('librarian', false);
        sim.warrantyCards[0].collected = true;
        sim.warrantyCards[1].collected = true;
        sim.stats.cardsCollected = 2;
        sim.mode = 'paused';
      }
    },
  };

  // 6. Main 60+ FPS Animation Loop (single-RAF managed by lifecycle controller)
  lastNow = performance.now();

  function tick(now: number): void {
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
    let csOut: CutsceneFrameOutput | null = null;
    const rawMonsterDist = Math.hypot(sim.player.x - sim.monster.x, sim.player.z - sim.monster.z);
    // When Gary vanishes into the dark, heartbeat/breathing drops into eerie silence until he reappears behind you!
    const monsterDist = sim.monster.kind === 'gary' && sim.monster.vanishTimer > 0 ? 28.0 : rawMonsterDist;
    const rawDanger =
      sim.mode === 'playing' && !cutscene.isActive()
        ? THREE.MathUtils.clamp(1 - (monsterDist - 1.5) / 10.5, 0, 1)
        : 0.08;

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

      if (jumpscareTimer <= 0 && deathSignoffPending) {
        deathSignoffPending = false;
        audio.playVoiceLine('mara_death_signoff', { interrupt: true });
      }
    } else if (cutscene.isActive()) {
      csOut = cutscene.update(dt, camera, sim);
      for (const cue of csOut.cues) {
        if (cue === 'lightning') audio.playDistantThunder();
        else if (cue === 'neck_crack') audio.playNeckCrack(0.3, 3.0);
        else if (cue === 'spot_sting') audio.playHorrorSpotSting(3.2, elapsedClock);
        else if (cue === 'blink') audio.playLightFlickerBuzz(0, 1.5);
        else if (cue === 'shutter_slam') audio.playShutterOpen();
        else if (cue === 'flashlight_click') audio.playFlashlightSmack();
      }
      monsterRig.update(sim.monster, elapsedClock, dt, 0, true);
    } else if (sim.mode === 'playing') {
      if (keys.has('ArrowLeft')) yaw += 2.0 * dt;
      if (keys.has('ArrowRight')) yaw -= 2.0 * dt;

      if (touchControls) {
        const look = touchControls.consumeLookDelta();
        if (look.yawDelta !== 0 || look.pitchDelta !== 0) {
          yaw += look.yawDelta;
          pitch = clampLookPitch(pitch + look.pitchDelta);
        }
      }

      const keyFwd = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      const keyRgt = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
      const touchState = touchControls?.getState();
      const useStick = Boolean(touchState && (touchState.forward !== 0 || touchState.right !== 0));
      const fwd = useStick && touchState ? touchState.forward : keyFwd;
      const rgt = useStick && touchState ? touchState.right : keyRgt;
      const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight') || Boolean(touchState?.sprint);
      const crouch = keys.has('KeyC') || keys.has('ControlLeft') || keys.has('ControlRight') || Boolean(touchState?.crouch);

      const events = sim.step(dt, { forward: fwd, right: rgt, yaw, pitch, sprint, crouch });
      handleEvents(events);

      // Electrical buzz warning right as flashlight starts sputtering out!
      if (sim.player.flashlightOn && sim.player.flashlightBattery <= 3.1 && sim.time - lastBatterySputterSound > 4.0) {
        lastBatterySputterSound = sim.time;
        audio.playLightFlickerBuzz(0, 1.0);
      }

      // Adrenaline tunnel-vision FOV tightening, sprint FOV push, proximity heartbeat thump, strafe roll, & tactile kicks
      const sprintBoost = sim.player.sprinting && sim.player.speed > 2.2 ? 4.2 : 0;
      const hbThump = rawDanger > 0.25 ? Math.pow(Math.max(0, Math.sin(elapsedClock * (4.2 + rawDanger * 6.5))), 8) * rawDanger * 1.45 : 0;
      const targetFov = portraitFov(68 + sprintBoost - rawDanger * 6.5 - hbThump, camera.aspect);
      if (Math.abs(camera.fov - targetFov) > 0.04) {
        const nextFov = camera.fov + (targetFov - camera.fov) * Math.min(1, dt * 6.5);
        setCameraFovIfChanged(camera, nextFov);
      }

      const targetStrafeTilt = -rgt * (sim.player.crouching ? 0.011 : 0.022);
      strafeTilt += (targetStrafeTilt - strafeTilt) * Math.min(1, dt * 10.0);
      crouchSmooth += ((sim.player.crouching ? 1 : 0) - crouchSmooth) * Math.min(1, dt * 8.0);
      pickupDip = Math.max(0, pickupDip - dt * 4.5);
      smackKick = Math.max(0, smackKick - dt * 6.2);
      const dipY = -Math.sin(pickupDip * Math.PI) * 0.055;
      const smackRoll = Math.sin(smackKick * Math.PI) * 0.055;
      const smackPitch = Math.sin(smackKick * Math.PI) * 0.028;

      const bobAmt = Math.min(1, sim.player.speed / 4.0) * (sim.player.sprinting ? 0.055 : 0.032);
      const breathRate = 2.0 + rawDanger * 4.5;
      const breathSway = Math.sin(elapsedClock * breathRate) * (0.004 + rawDanger * 0.008);
      const bobY = Math.sin(sim.player.bobPhase) * bobAmt + breathSway + dipY;
      const bobRoll =
        Math.cos(sim.player.bobPhase * 0.5) * bobAmt * 0.45 +
        strafeTilt +
        smackRoll +
        Math.sin(elapsedClock * 18.0) * rawDanger * rawDanger * 0.012;
      camera.position.set(sim.player.x, sim.player.y + bobY, sim.player.z);
      camera.rotation.set(sim.player.pitch + smackPitch, sim.player.yaw, bobRoll, 'YXZ');

      monsterRig.update(sim.monster, elapsedClock, dt, 0);
    } else if (sim.mode === 'title') {
      setCameraFovIfChanged(camera, portraitFov(68, camera.aspect));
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

    const inCutscene = Boolean(csOut && csOut.active);
    const titleStormPulse =
      sim.mode === 'title' && Math.sin(elapsedClock * 0.42) > 0.985
        ? Math.max(0, (Math.sin(elapsedClock * 0.42) - 0.985) / 0.015) * 0.42
        : 0;
    const effLightning = Math.max(sim.lightningIntensity, csOut?.lightningOverride ?? 0, titleStormPulse);

    // Modulate cold midnight HemisphereLight during lightning flashes (ZERO extra directional-light shader cost!)
    hemi.intensity = 0.055 + effLightning * 0.85;
    hemi.color.setHex(effLightning > 0.05 ? 0x9ec4ff : 0x283a5c);

    // Update First-Person Viewmodels & Dynamic World Objects
    const showFp =
      (sim.mode === 'playing' && jumpscareTimer <= 0 && !inCutscene) || Boolean(csOut && csOut.showFlashlight);
    const surgeDip = sim.flashlightSurgeTimer > 0 ? Math.min(1, sim.flashlightSurgeTimer / 0.5) : 0;
    viewmodels.update(sim.player, elapsedClock, dt, showFp, rawDanger, surgeDip);
    worldObjects.update(sim, exitSignMat, lampBulbs, elapsedClock, dt, effLightning, csOut?.shutterOverride ?? null);
    bounce?.update(elapsedClock, sim.blackoutTimer > 0 ? 0.25 : 1.0);

    const pulse = 0.72 + 0.28 * Math.sin(elapsedClock * (3.8 + rawDanger * 10.0));
    const danger = Math.min(1, rawDanger * pulse + scareAmount * 0.75);

    const targetBlink = Math.max(sim.player.blinkTimer > 0 ? 1.0 : 0.0, csOut?.blinkOverride ?? 0);
    blinkShutter += (targetBlink - blinkShutter) * Math.min(1, dt * 26.0);
    flashWhiteout = Math.max(0, flashWhiteout - dt * 1.6);

    // Spatial relative X of monster & proximity to north storm windows / open south doorway
    const pRightX = Math.cos(sim.player.yaw);
    const pRightZ = -Math.sin(sim.player.yaw);
    const monsterRelX = (sim.monster.x - sim.player.x) * pRightX + (sim.monster.z - sim.player.z) * pRightZ;
    const nearNorthWin = THREE.MathUtils.clamp((-sim.player.z - 2.0) / 6.5, 0, 1);
    const nearSouthExit = sim.shutterOpen ? THREE.MathUtils.clamp((sim.player.z - 5.5) / 3.5, 0, 1) : 0;
    const nearWindows01 = Math.max(nearNorthWin, nearSouthExit);
    audio.updateAmbient(
      dt,
      rawDanger,
      monsterDist,
      monsterRelX,
      sim.mode === 'playing' && !inCutscene,
      nearWindows01,
      inCutscene,
    );

    const prompt = sim.mode === 'playing' && !inCutscene ? sim.getNearestInteractable() : null;
    const transmission = audio.getActiveTransmission();
    hud.update(sim, prompt, dt, jumpscareTimer > 0, csOut, transmission);
    if (touchControls) {
      const showTouch = sim.mode === 'playing' && jumpscareTimer <= 0 && !inCutscene;
      touchControls.setVisible(showTouch);
      if (showTouch) {
        touchControls.setInteractAvailable(prompt !== null);
        touchControls.setFlashlightCritical(!sim.player.flashlightOn || sim.player.flashlightBattery <= 4.0);
      }
    }

    post.render({
      time: elapsedClock,
      danger,
      scare: scareAmount,
      blink: blinkShutter,
      flash: flashWhiteout,
      lightning: effLightning,
      crouch: sim.mode === 'playing' && !inCutscene ? crouchSmooth : 0,
      exposure:
        jumpscareTimer > 0
          ? 1.42
          : inCutscene && csOut
            ? csOut.exposureOverride
            : sim.mode === 'title'
              ? 1.32
              : REMIX.look.brightness,
    });
    if (swGl2) {
      swFence = swGl2.fenceSync(swGl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
      swGl2.flush();
    }
  }

  runFrame = tick;
  lifecycle.start();
}

void boot();
