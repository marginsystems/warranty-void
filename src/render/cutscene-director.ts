import * as THREE from 'three';
import type { WarrantyVoidSim } from '../sim/game-sim.ts';
import type { MonsterKind } from '../sim/types.ts';

export type CutsceneKind = 'intro_librarian' | 'intro_gary' | 'shutter_breach' | 'escape_epilogue';

export type CutsceneCue =
  | 'lightning'
  | 'neck_crack'
  | 'spot_sting'
  | 'blink'
  | 'shutter_slam'
  | 'flashlight_click';

export interface CutsceneFrameOutput {
  active: boolean;
  kind: CutsceneKind | null;
  elapsed: number;
  duration: number;
  letterbox: number;
  chapterKicker: string;
  chapterTitle: string;
  chapterAlpha: number;
  lightningOverride: number;
  blinkOverride: number;
  shutterOverride: number | null;
  exposureOverride: number;
  showFlashlight: boolean;
  cues: CutsceneCue[];
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

function titleEnvelope(elapsed: number, start: number, end: number): number {
  if (elapsed < start || elapsed > end) return 0;
  const fadeIn = clamp01((elapsed - start) / 0.75);
  const fadeOut = clamp01((end - elapsed) / 0.85);
  return Math.min(fadeIn, fadeOut);
}

/**
 * In-Engine 3D Cutscene Choreography Director for WARRANTY VOID v2.0 (Director's Cut):
 * - Opening Intro Cutscenes (`intro_librarian`, `intro_gary`) with seamless 1st-person handoff
 * - Mid-Game Climax (`shutter_breach`) when 5th fuse powers the South Exit Shutter
 * - Escape Victory Ending (`escape_epilogue`) pushing outside under the steel shutter as it slams shut!
 * - Skippable at any instant (`[SPACE]` / `[ENTER]` / Skip button), with safe monster state restoration.
 */
export class CutsceneDirector {
  private kind: CutsceneKind | null = null;
  private elapsed = 0;
  private duration = 0;
  private firedCues = new Set<string>();
  private savedPlayerPos = new THREE.Vector3();
  private savedPlayerYaw = 0;
  private savedPlayerPitch = 0;
  private savedMonsterPos = new THREE.Vector3();
  private savedMonsterYaw = 0;
  private onCompleteCb: ((kind: CutsceneKind) => void) | null = null;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();

  isActive(): boolean {
    return this.kind !== null;
  }

  getKind(): CutsceneKind | null {
    return this.kind;
  }

  start(kind: CutsceneKind, sim: WarrantyVoidSim, onComplete?: (finishedKind: CutsceneKind) => void): void {
    this.kind = kind;
    this.elapsed = 0;
    this.firedCues.clear();
    this.onCompleteCb = onComplete ?? null;

    this.savedPlayerPos.set(sim.player.x, sim.player.y, sim.player.z);
    this.savedPlayerYaw = sim.player.yaw;
    this.savedPlayerPitch = sim.player.pitch;
    this.savedMonsterPos.set(sim.monster.x, 0, sim.monster.z);
    this.savedMonsterYaw = sim.monster.yaw;

    if (kind === 'intro_librarian') {
      this.duration = 14.6;
      sim.monster.kind = 'librarian';
      sim.monster.x = 0.92;
      sim.monster.z = -1.65;
      sim.monster.yaw = -0.35;
      sim.monster.librarianState = 'PATROL';
      sim.monster.lurkPauseTimer = 5.0;
      sim.monster.twitchSign = -1;
      sim.monster.speed = 0;
    } else if (kind === 'intro_gary') {
      this.duration = 13.4;
      sim.monster.kind = 'gary';
      sim.monster.x = -8.0;
      sim.monster.z = -3.4;
      sim.monster.yaw = 0.0;
      sim.monster.garyState = 'FROZEN_POSE';
      sim.monster.garyPose = 'JAZZ_HANDS';
      sim.monster.speed = 0;
    } else if (kind === 'shutter_breach') {
      this.duration = 3.8;
    } else if (kind === 'escape_epilogue') {
      this.duration = 11.4;
      // Place monster looming inside the Foyer Archway bathed in distant storm flashes!
      sim.monster.x = 0.08;
      sim.monster.z = 3.55;
      sim.monster.yaw = 0.0;
      if (sim.monsterKind === 'librarian') {
        sim.monster.librarianState = 'SHUSH';
        sim.monster.shushProgress = 0.92;
      } else {
        sim.monster.garyState = 'FROZEN_POSE';
        sim.monster.garyPose = 'REACHING_SHELF';
      }
      sim.monster.speed = 0;
    }
  }

  /** Instantly skips active cutscene and restores fair gameplay positioning cleanly. */
  skip(sim: WarrantyVoidSim, camera: THREE.PerspectiveCamera): void {
    if (!this.kind) return;
    const finished = this.kind;
    this.finish(finished, sim, camera);
  }

  cancel(): void {
    this.kind = null;
    this.onCompleteCb = null;
    this.firedCues.clear();
  }

  private finish(finished: CutsceneKind, sim: WarrantyVoidSim, camera: THREE.PerspectiveCamera): void {
    this.kind = null;
    const cb = this.onCompleteCb;
    this.onCompleteCb = null;

    // Restore fair monster spawn on intro cutscenes so player is NEVER spawn-camped!
    if (finished === 'intro_librarian' || finished === 'intro_gary') {
      const mKind: MonsterKind = finished === 'intro_librarian' ? 'librarian' : 'gary';
      const spawn = sim.layout.monsterSpawns[mKind];
      sim.monster.x = spawn.x;
      sim.monster.z = spawn.z;
      sim.monster.yaw = 0;
      sim.monster.lurkPauseTimer = 0;
      sim.monster.librarianState = 'PATROL';
      sim.monster.garyState = 'STALK';
      sim.monster.twitchImpulse = 0;
      camera.position.set(sim.player.x, sim.player.y, sim.player.z);
      camera.rotation.set(sim.player.pitch, sim.player.yaw, 0, 'YXZ');
      camera.fov = 68;
      camera.updateProjectionMatrix();
    } else if (finished === 'shutter_breach') {
      camera.position.set(this.savedPlayerPos.x, this.savedPlayerPos.y, this.savedPlayerPos.z);
      camera.rotation.set(this.savedPlayerPitch, this.savedPlayerYaw, 0, 'YXZ');
      camera.fov = 68;
      camera.updateProjectionMatrix();
    }

    if (cb) cb(finished);
  }

  private fireOnce(key: string, cue: CutsceneCue, out: CutsceneCue[]): void {
    if (!this.firedCues.has(key)) {
      this.firedCues.add(key);
      out.push(cue);
    }
  }

  update(dt: number, camera: THREE.PerspectiveCamera, sim: WarrantyVoidSim): CutsceneFrameOutput {
    if (!this.kind) {
      return {
        active: false,
        kind: null,
        elapsed: 0,
        duration: 0,
        letterbox: 0,
        chapterKicker: '',
        chapterTitle: '',
        chapterAlpha: 0,
        lightningOverride: 0,
        blinkOverride: 0,
        shutterOverride: null,
        exposureOverride: 1.12,
        showFlashlight: false,
        cues: [],
      };
    }

    this.elapsed += dt;
    const t = this.elapsed;
    const kind = this.kind;
    const cues: CutsceneCue[] = [];

    let lightningOverride = 0;
    let blinkOverride = 0;
    let shutterOverride: number | null = null;
    let exposureOverride = 1.24;
    let showFlashlight = false;
    let chapterKicker = '';
    let chapterTitle = '';
    let chapterAlpha = 0;

    // Subtle organic cinema handheld breathing float
    const swayX = Math.sin(t * 1.15) * 0.025;
    const swayY = Math.cos(t * 1.45) * 0.018;

    if (kind === 'intro_librarian') {
      chapterKicker = 'CHAPTER I // GRAND MUNICIPAL ARCHIVE';
      chapterTitle = 'SECTION 4(B)';
      chapterAlpha = titleEnvelope(t, 0.55, 4.4);

      if (t < 4.8) {
        // Shot 1: Slow gothic glide down the Reading Hall toward the Archivist Portrait & flickering sconces
        const k = easeInOutCubic(t / 4.8);
        this.tmpA.set(-1.55, 2.02, 1.85);
        this.tmpB.set(-0.25, 1.82, -0.35);
        this.tmpPos.lerpVectors(this.tmpA, this.tmpB, k);
        this.tmpLook.set(0.0, 2.05, -3.55);
        camera.fov = 58 + k * 4;
      } else if (t < 9.8) {
        // Shot 2: Lightning illuminates The Librarian crane-peeking out of the shadows & violently snapping her neck!
        const k = easeInOutCubic((t - 4.8) / 5.0);
        this.tmpA.set(-0.25, 1.82, -0.35);
        this.tmpB.set(-0.45, 1.78, 1.45);
        this.tmpPos.lerpVectors(this.tmpA, this.tmpB, k);
        this.tmpLook.set(0.82, 1.98, -1.65);
        camera.fov = 62 - k * 5;

        if (t >= 5.15 && t < 5.95) {
          this.fireOnce('lib_lightning', 'lightning', cues);
          lightningOverride = Math.sin(((t - 5.15) / 0.8) * Math.PI);
        }
        if (t >= 6.8) {
          this.fireOnce('lib_shush_pose', 'spot_sting', cues);
          sim.monster.librarianState = 'SHUSH';
          sim.monster.shushProgress = clamp01((t - 6.8) / 1.1);
          sim.monster.lurkPauseTimer = 0;
        }
        if (t >= 8.25) {
          this.fireOnce('lib_neck', 'neck_crack', cues);
          sim.monster.twitchImpulse = Math.max(0, 1.0 - (t - 8.25) * 2.2);
          sim.monster.twitchSign = 1;
        }
        exposureOverride = 1.32;
      } else {
        // Shot 3: Seamless reverse dolly past the Foyer Archway & red Breaker Panel directly into Player Spawn eyes!
        const k = easeInOutCubic((t - 9.8) / 4.8);
        this.tmpA.set(-0.45, 1.78, 1.45);
        this.tmpB.set(sim.player.x, sim.player.y, sim.player.z);
        this.tmpPos.lerpVectors(this.tmpA, this.tmpB, k);
        // Sweep gaze briefly toward the glowing red Breaker Panel on the left, then settle straight North!
        const breakerPeek = Math.sin(k * Math.PI);
        this.tmpLook.set(
          -1.65 * breakerPeek,
          1.58 - 0.1 * breakerPeek,
          sim.player.z - 6.0 + 3.2 * breakerPeek,
        );
        camera.fov = 57 + k * 11;
        if (t >= 13.4) {
          this.fireOnce('lib_fl_on', 'flashlight_click', cues);
          showFlashlight = true;
        }
      }
      camera.position.set(this.tmpPos.x + swayX, this.tmpPos.y + swayY, this.tmpPos.z);
      camera.lookAt(this.tmpLook);
      camera.updateProjectionMatrix();
    } else if (kind === 'intro_gary') {
      chapterKicker = 'CHAPTER II // NIGHT SHIFT ARCHIVE';
      chapterTitle = 'CONTRACTOR 404';
      chapterAlpha = titleEnvelope(t, 0.55, 4.3);

      if (t < 8.8) {
        // Shot 1 & 2: Creeping down the West Stacks aisle toward Gary frozen mid-lunge — BLINK -> HE'S 2.6M CLOSER!!
        const k = easeInOutCubic(t / 8.8);
        this.tmpA.set(-8.0, 1.82, 2.85);
        this.tmpB.set(-8.0, 1.66, 0.55);
        this.tmpPos.lerpVectors(this.tmpA, this.tmpB, k);
        this.tmpLook.set(-8.0, 1.72, sim.monster.z);
        camera.fov = 60 - k * 4;

        if (t >= 3.8 && t < 4.55) {
          this.fireOnce('gary_light', 'lightning', cues);
          lightningOverride = Math.sin(((t - 3.8) / 0.75) * Math.PI);
        }
        // Involuntary blink at 6.35s..6.95s — while lids are shut, Gary snaps 2.4m CLOSER in REACHING_SHELF pose!
        if (t >= 6.35 && t < 6.95) {
          this.fireOnce('gary_blink', 'blink', cues);
          blinkOverride = Math.sin(((t - 6.35) / 0.6) * Math.PI);
        }
        if (t >= 6.62) {
          sim.monster.z = -1.15;
          sim.monster.garyPose = 'REACHING_SHELF';
        }
        if (t >= 6.95) {
          this.fireOnce('gary_sting', 'spot_sting', cues);
          exposureOverride = 1.38;
        }
      } else {
        // Shot 3: Whip-glide cleanly into Foyer Spawn eyes as flashlight clicks on!
        const k = easeOutCubic((t - 8.8) / 4.6);
        this.tmpA.set(-4.2, 1.72, 4.6);
        this.tmpB.set(sim.player.x, sim.player.y, sim.player.z);
        this.tmpPos.lerpVectors(this.tmpA, this.tmpB, k);
        this.tmpLook.set(0.0, 1.60, sim.player.z - 6.5);
        camera.fov = 58 + k * 10;
        if (t >= 12.2) {
          this.fireOnce('gary_fl_on', 'flashlight_click', cues);
          showFlashlight = true;
        }
      }
      camera.position.set(this.tmpPos.x + swayX, this.tmpPos.y + swayY, this.tmpPos.z);
      camera.lookAt(this.tmpLook);
      camera.updateProjectionMatrix();
    } else if (kind === 'shutter_breach') {
      chapterKicker = 'FINAL ACT // RELAYS ENERGIZED';
      chapterTitle = 'BREACH & ESCAPE';
      chapterAlpha = titleEnvelope(t, 0.25, 3.2);
      // Dramatic whip-pan from Breaker Panel to the rumbling rising South Exit Shutter!
      const k = easeInOutCubic(Math.min(1, t / 2.2));
      this.tmpA.set(-2.05, 1.55, 6.75);
      this.tmpB.set(-0.35, 1.58, 5.95);
      this.tmpPos.lerpVectors(this.tmpA, this.tmpB, k);
      this.tmpLook.set(-1.6 * (1 - k), 1.45 + 0.35 * k, 8.82);
      const shake = (1 - k * 0.5) * 0.022;
      camera.position.set(
        this.tmpPos.x + Math.sin(t * 48) * shake,
        this.tmpPos.y + Math.cos(t * 43) * shake,
        this.tmpPos.z,
      );
      camera.lookAt(this.tmpLook);
      camera.fov = 62 + k * 6;
      camera.updateProjectionMatrix();
      // Gently lift the shutter in real-time during the breach shot
      sim.shutterProgress = Math.min(1, Math.max(sim.shutterProgress, t / 2.9));
      exposureOverride = 1.28;
    } else if (kind === 'escape_epilogue') {
      chapterKicker = 'EPILOGUE // FORM 1099-B';
      chapterTitle = 'PAID IN FULL';
      chapterAlpha = titleEnvelope(t, 5.2, 10.6);

      if (t < 4.8) {
        // Shot 1: From the glowing emerald South Exit threshold looking NORTH back at the monster stranded in the Archway!
        const k = easeInOutCubic(t / 4.8);
        this.tmpPos.set(0.18 - k * 0.28, 1.62 + k * 0.06, 7.65 + k * 0.55);
        this.tmpLook.set(0.05, 1.72, 3.2);
        shutterOverride = 1.0;
        camera.fov = 64 - k * 8;
        if (t >= 2.2 && t < 2.95) {
          this.fireOnce('epilogue_light1', 'lightning', cues);
          lightningOverride = Math.sin(((t - 2.2) / 0.75) * Math.PI);
        }
      } else {
        // Shot 2: Hero wide inside the emerald-lit Foyer watching the Steel Exit Shutter SLAM SHUT beside the 5-green Breaker Panel & EXIT Beacon!
        const k = clamp01((t - 4.8) / 6.6);
        this.tmpPos.set(0.62 + k * 0.48, 1.56 + k * 0.10, 5.35 - k * 0.55);
        this.tmpLook.set(-0.68, 1.62, 8.76);
        camera.fov = 60 - k * 4;

        const slamT = clamp01((t - 5.15) / 1.45);
        if (t >= 5.15) {
          this.fireOnce('epilogue_slam', 'shutter_slam', cues);
        }
        shutterOverride = 1.0 - easeInOutCubic(slamT);

        if (t >= 5.35 && t < 6.0) {
          this.fireOnce('epilogue_light2', 'lightning', cues);
          lightningOverride = Math.sin(((t - 5.35) / 0.65) * Math.PI) * 0.85;
        }
      }
      camera.position.set(this.tmpPos.x + swayX, this.tmpPos.y + swayY, this.tmpPos.z);
      camera.lookAt(this.tmpLook);
      camera.updateProjectionMatrix();
      exposureOverride = 1.38;
    }

    const fadeIn = clamp01(t / 0.55);
    const fadeOut = clamp01((this.duration - t) / 0.6);
    const letterbox = Math.min(fadeIn, fadeOut);

    if (this.elapsed >= this.duration) {
      this.finish(kind, sim, camera);
      return {
        active: false,
        kind: null,
        elapsed: 0,
        duration: 0,
        letterbox: 0,
        chapterKicker: '',
        chapterTitle: '',
        chapterAlpha: 0,
        lightningOverride: 0,
        blinkOverride: 0,
        shutterOverride: null,
        exposureOverride: 1.12,
        showFlashlight: false,
        cues,
      };
    }

    return {
      active: true,
      kind,
      elapsed: t,
      duration: this.duration,
      letterbox,
      chapterKicker,
      chapterTitle,
      chapterAlpha,
      lightningOverride,
      blinkOverride,
      shutterOverride,
      exposureOverride,
      showFlashlight,
      cues,
    };
  }
}
