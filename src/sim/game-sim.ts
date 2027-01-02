import { buildColliders, hasLineOfSight, LAYOUT, resolveCircleCollisions } from './layout.ts';
import { NavGrid } from './nav.ts';
import { stepProjectile } from './physics.ts';
import { REMIX } from '../remix.config.ts';
import { EVIDENCE_TAPE_META } from '../story/story-script.ts';
import type {
  AABB2D,
  ConfettiZone,
  FuseItemState,
  GameModeState,
  GameStats,
  GaryPose,
  LayoutData,
  MonsterKind,
  MonsterSimState,
  NoiseEvent,
  NoiseKind,
  ProjectileBody,
  SimEvent,
  Vec2,
  WarrantyCardState,
  WeaponId,
} from './types.ts';

export interface PlayerInput {
  forward: number; // -1..1
  right: number; // -1..1
  yaw: number; // radians, 0 = looking North (-Z), +yaw = turning left (+CCW)
  pitch: number; // radians
  sprint: boolean;
  crouch: boolean;
}

export interface PlayerSimState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouching: boolean;
  sprinting: boolean;
  speed: number;
  bobPhase: number;
  radius: number;
  flashlightOn: boolean;
  flashlightBattery: number; // 0..28s
  flashlightMaxBattery: number;
  flashlightFlicker: number; // 0..1 brightness multiplier
  smackAnim: number; // 0..1 decaying
  smackCooldown: number;
  equippedWeapon: WeaponId;
  flagExtended: boolean;
  weaponAnim: number; // 0..1 recoil/throw/wind
  weaponCooldown: number;
  hasChicken: boolean;
  grenadeAmmo: number;
  fusesHeld: number;
  composure: number; // 0..1
  blinkTimer: number; // >0 means eyelids shut
  screamCooldown: number;
}

export interface InteractPrompt {
  kind: 'fuse' | 'breaker' | 'phone' | 'chicken' | 'card' | 'exit';
  id: string;
  label: string;
  x: number;
  y: number;
  z: number;
}

const GARY_POSES: readonly GaryPose[] = [
  'TIPTOE_SNEAK',
  'JAZZ_HANDS',
  'REACHING_SHELF',
  'MID_STRIDE',
  'POLITE_WAVE',
];

export const NOISE_RADII: Record<NoiseKind, { radius: number; priority: number }> = {
  footstep: { radius: REMIX.noise.walk, priority: 1 },
  sprint: { radius: REMIX.noise.sprint, priority: 2 },
  flashlight_smack: { radius: REMIX.noise.flashlightSmack, priority: 3 },
  flag_pistol: { radius: REMIX.noise.flagPistol, priority: 3 },
  confetti_shotgun: { radius: REMIX.noise.confetti, priority: 4 },
  chicken_bounce: { radius: REMIX.noise.chickenBounce, priority: 4 },
  hold_music: { radius: REMIX.noise.holdMusic, priority: 5 },
  grenade_clink: { radius: 7.5, priority: 2 },
  grenade_blast: { radius: REMIX.noise.grenadeBlast, priority: 5 },
  involuntary_scream: { radius: REMIX.noise.scream, priority: 4 },
  fuse_install: { radius: REMIX.noise.fuseInstall, priority: 2 },
};

export class WarrantyVoidSim {
  readonly layout: LayoutData;
  readonly colliders: AABB2D[];
  readonly nav: NavGrid;

  mode: GameModeState = 'title';
  monsterKind: MonsterKind = 'librarian';
  time = 0;

  player!: PlayerSimState;
  monster!: MonsterSimState;
  fuses: FuseItemState[] = [];
  warrantyCards: WarrantyCardState[] = [];
  projectiles: ProjectileBody[] = [];
  confettiZones: ConfettiZone[] = [];
  stats!: GameStats;

  shutterOpen = false;
  shutterProgress = 0; // 0..1 sliding open
  blackoutTimer = 0; // >0 means monster killed wing lighting into pitch blackout!
  flashlightSurgeTimer = 0; // >0 means temporary electromagnetic interference dip on flashlight
  lightningIntensity = 0; // 0..1 midnight storm flash outside north gothic windows
  private blackoutCooldown = 14.0;
  private fakeoutCooldown = 15.0;
  private lightningCooldown = 19.0;
  private lightningPhase = 0;
  phoneActiveTimer = 0;
  phoneCooldown = 0;
  phonePulseTimer = 0;
  phoneDecoyAwarded = false;
  confettiDecoyIds = new Set<number>();
  chickenDecoyAwarded = false;

  recentNoises: NoiseEvent[] = [];
  private nextId = 1;
  private stepAccum = 0;
  private monsterStepAccum = 0;
  private monsterFootstepDist = 0;
  private monsterStepCooldown = 0;
  private monsterTwitchTimer = 2.8;
  private rngState = 1337;
  private repathTimer = 0;

  constructor(layout: LayoutData = LAYOUT, monsterKind: MonsterKind = 'librarian') {
    this.layout = layout;
    this.colliders = buildColliders(layout);
    this.nav = new NavGrid(layout, this.colliders, 0.44, 0.5);
    this.reset(monsterKind, 'title');
  }

  private rand(): number {
    // Deterministic LCG for reproducible unit tests & seeded grenade fuses
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 0xffffffff;
  }

  setSeed(seed: number): void {
    this.rngState = seed >>> 0;
  }

  reset(monsterKind: MonsterKind = this.monsterKind, startMode: GameModeState = 'playing'): void {
    this.monsterKind = monsterKind;
    this.mode = startMode;
    this.time = 0;
    this.shutterOpen = false;
    this.shutterProgress = 0;
    this.blackoutTimer = 0;
    this.flashlightSurgeTimer = 0;
    this.lightningIntensity = 0;
    this.blackoutCooldown = 12.0;
    this.fakeoutCooldown = 14.0;
    this.lightningCooldown = 18.0;
    this.lightningPhase = 0;
    this.phoneActiveTimer = 0;
    this.phoneCooldown = 0;
    this.phonePulseTimer = 0;
    this.phoneDecoyAwarded = false;
    this.confettiDecoyIds.clear();
    this.chickenDecoyAwarded = false;
    this.projectiles = [];
    this.confettiZones = [];
    this.recentNoises = [];
    this.stepAccum = 0;
    this.monsterStepAccum = 0;
    this.monsterFootstepDist = 0;
    this.monsterStepCooldown = 0;
    this.monsterTwitchTimer = 2.8;
    this.repathTimer = 0;

    this.player = {
      x: this.layout.playerSpawn.x,
      y: 1.64,
      z: this.layout.playerSpawn.z,
      yaw: this.layout.playerSpawn.yaw,
      pitch: 0,
      crouching: false,
      sprinting: false,
      speed: 0,
      bobPhase: 0,
      radius: 0.38,
      flashlightOn: true,
      flashlightBattery: REMIX.player.flashlightSeconds,
      flashlightMaxBattery: REMIX.player.flashlightSeconds,
      flashlightFlicker: 1.0,
      smackAnim: 0,
      smackCooldown: 0,
      equippedWeapon: 'flag_pistol',
      flagExtended: false,
      weaponAnim: 0,
      weaponCooldown: 0,
      hasChicken: true,
      grenadeAmmo: REMIX.player.grenades,
      fusesHeld: 0,
      composure: 1.0,
      blinkTimer: 0,
      screamCooldown: 0,
    };

    const mSpawn = this.layout.monsterSpawns[monsterKind];
    this.monster = {
      kind: monsterKind,
      x: mSpawn.x,
      z: mSpawn.z,
      yaw: 0,
      speed: 0,
      librarianState: 'PATROL',
      garyState: 'STALK',
      garyPose: 'MID_STRIDE',
      stateTimer: 0,
      stunTimer: 0,
      shushProgress: 0,
      distractKind: null,
      distractPos: null,
      targetPos: null,
      path: [],
      pathIndex: 0,
      patrolIndex: 1,
      observedByPlayer: false,
      wasObservedLastFrame: false,
      politeExcuseTimer: 0,
      catchDist: REMIX.monster.catchDistance,
      lurkPauseTimer: 0,
      twitchImpulse: 0,
      twitchSign: 1,
      spotCooldown: 0,
      vanishTimer: 0,
      relocateCooldown: 2.5,
      wasRelocated: false,
      flankSign: 1,
    };

    this.fuses = this.layout.fuses.map((f) => ({ ...f, collected: false }));
    this.warrantyCards = this.layout.warrantyCards.map((c) => ({ ...c, collected: false }));

    this.stats = {
      score: 0,
      elapsedSec: 0,
      fusesCollected: 0,
      fusesInstalled: 0,
      cardsCollected: 0,
      flashlightSmacks: 0,
      weaponsFired: 0,
      successfulDecoys: 0,
      screams: 0,
      lastActionCause: 'Failed to Read the Contractor Handbook',
      causeOfDeath: '',
      caughtByMonster: false,
    };
  }

  emitNoise(
    x: number,
    z: number,
    kind: NoiseKind,
    events: SimEvent[],
    overrideRadius?: number,
    overridePriority?: number,
  ): NoiseEvent {
    const spec = NOISE_RADII[kind];
    const ev: NoiseEvent = {
      id: this.nextId++,
      x,
      z,
      radius: overrideRadius ?? spec.radius,
      priority: overridePriority ?? spec.priority,
      kind,
      time: this.time,
    };
    this.recentNoises.push(ev);
    if (this.recentNoises.length > 24) this.recentNoises.shift();
    events.push({ type: 'noise', x, z, radius: ev.radius, kind });
    this.onMonsterHearNoise(ev, events);
    return ev;
  }

  selectWeapon(weapon: WeaponId): void {
    if (this.player.equippedWeapon !== weapon) {
      this.player.equippedWeapon = weapon;
      this.player.weaponAnim = 0.25;
    }
  }

  smackFlashlight(events: SimEvent[]): boolean {
    if (this.mode !== 'playing' || this.player.smackCooldown > 0) return false;
    this.player.flashlightBattery = this.player.flashlightMaxBattery;
    this.player.flashlightOn = true;
    this.player.flashlightFlicker = 1.0;
    this.player.smackAnim = 1.0;
    this.player.smackCooldown = 0.55;
    this.stats.flashlightSmacks++;
    this.stats.lastActionCause =
      this.monsterKind === 'librarian'
        ? 'Smacked Flashlight Right Behind Her'
        : 'Smacked Flashlight Instead of Watching Gary';
    events.push({ type: 'flashlight_smack', x: this.player.x, z: this.player.z });
    this.emitNoise(this.player.x, this.player.z, 'flashlight_smack', events);
    return true;
  }

  useEquippedWeapon(events: SimEvent[]): { fired: boolean; kind?: WeaponId; extra?: string } {
    if (this.mode !== 'playing' || this.player.weaponCooldown > 0) return { fired: false };

    const p = this.player;
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    const cosP = Math.cos(p.pitch);
    const dirX = fx * cosP;
    const dirY = Math.sin(p.pitch);
    const dirZ = fz * cosP;

    if (p.equippedWeapon === 'flag_pistol') {
      p.weaponAnim = 1.0;
      p.weaponCooldown = 0.42;
      if (!p.flagExtended) {
        p.flagExtended = true;
        this.stats.weaponsFired++;
        this.stats.lastActionCause = 'Brought a Novelty Flag Pistol to a Haunting';
        this.emitNoise(p.x, p.z, 'flag_pistol', events);
        return { fired: true, kind: 'flag_pistol', extra: 'pop' };
      } else {
        p.flagExtended = false;
        this.emitNoise(p.x, p.z, 'footstep', events, 5.0, 1);
        return { fired: true, kind: 'flag_pistol', extra: 'wind' };
      }
    }

    if (p.equippedWeapon === 'confetti_shotgun') {
      p.weaponAnim = 1.0;
      p.weaponCooldown = REMIX.weapons.confettiReload;
      this.stats.weaponsFired++;
      this.stats.lastActionCause = 'Trusted the Confetti Shotgun';

      // Place confetti landing zone ~2.4m ahead (clamped before walls)
      const cx = p.x + fx * 2.4;
      const cz = p.z + fz * 2.4;
      const resolved = resolveCircleCollisions({ x: cx, z: cz }, 0.35, this.colliders);
      this.confettiZones.push({
        id: this.nextId++,
        x: resolved.x,
        z: resolved.z,
        expiresAt: this.time + REMIX.weapons.confettiSeconds,
      });

      this.emitNoise(resolved.x, resolved.z, 'confetti_shotgun', events);
      return { fired: true, kind: 'confetti_shotgun', extra: 'burst' };
    }

    if (p.equippedWeapon === 'rubber_chicken') {
      if (!p.hasChicken) {
        return { fired: false, kind: 'rubber_chicken', extra: 'empty' };
      }
      p.hasChicken = false;
      p.weaponAnim = 1.0;
      p.weaponCooldown = 0.5;
      this.stats.weaponsFired++;
      this.stats.lastActionCause = 'Relied on a Tactical Rubber Chicken';
      this.chickenDecoyAwarded = false;

      const body: ProjectileBody = {
        id: this.nextId++,
        kind: 'rubber_chicken',
        x: p.x + dirX * 0.55,
        y: Math.max(0.6, p.y - 0.14),
        z: p.z + dirZ * 0.55,
        vx: dirX * REMIX.weapons.chickenThrowSpeed,
        vy: dirY * 8.0 + 3.2,
        vz: dirZ * REMIX.weapons.chickenThrowSpeed,
        rx: 0,
        ry: p.yaw,
        rz: 0,
        avx: 8.0,
        avy: 4.0,
        avz: -6.0,
        radius: 0.14,
        bounces: 0,
        settled: false,
        pickedUp: false,
        fuseTimer: 0,
        detonated: false,
        tickedLastSecond: -1,
      };
      this.projectiles.push(body);
      return { fired: true, kind: 'rubber_chicken', extra: 'throw' };
    }

    if (p.equippedWeapon === 'dud_grenade') {
      if (p.grenadeAmmo <= 0) {
        return { fired: false, kind: 'dud_grenade', extra: 'empty' };
      }
      p.grenadeAmmo--;
      p.weaponAnim = 1.0;
      p.weaponCooldown = 0.7;
      this.stats.weaponsFired++;
      this.stats.lastActionCause = 'Waited Around for a Surplus Dud Grenade';

      // Random 35..48s delayed detonation!
      const { grenadeMinSeconds, grenadeMaxSeconds } = REMIX.weapons;
      const fuseDelay = grenadeMinSeconds + this.rand() * (grenadeMaxSeconds - grenadeMinSeconds);
      const body: ProjectileBody = {
        id: this.nextId++,
        kind: 'dud_grenade',
        x: p.x + dirX * 0.52,
        y: Math.max(0.6, p.y - 0.12),
        z: p.z + dirZ * 0.52,
        vx: dirX * 9.8,
        vy: dirY * 6.5 + 2.6,
        vz: dirZ * 9.8,
        rx: 0,
        ry: 0,
        rz: 0,
        avx: 5.0,
        avy: 3.0,
        avz: 5.0,
        radius: 0.09,
        bounces: 0,
        settled: false,
        pickedUp: false,
        fuseTimer: fuseDelay,
        detonated: false,
        tickedLastSecond: 99,
      };
      this.projectiles.push(body);
      return { fired: true, kind: 'dud_grenade', extra: 'throw' };
    }

    return { fired: false };
  }

  getNearestInteractable(): InteractPrompt | null {
    const p = this.player;
    let best: { dist: number; prompt: InteractPrompt } | null = null;
    const consider = (dist: number, maxDist: number, prompt: InteractPrompt) => {
      if (dist <= maxDist && (!best || dist < best.dist)) {
        best = { dist, prompt };
      }
    };

    // 1. Fuses
    for (const f of this.fuses) {
      if (f.collected) continue;
      const d = Math.hypot(f.x - p.x, f.z - p.z);
      consider(d, 2.25, { kind: 'fuse', id: f.id, label: `[E] Take Ceramic Fuse (${f.label})`, x: f.x, y: f.y, z: f.z });
    }

    // 2. Dropped Rubber Chicken
    for (const pr of this.projectiles) {
      if (pr.kind !== 'rubber_chicken' || pr.pickedUp) continue;
      const d = Math.hypot(pr.x - p.x, pr.z - p.z);
      consider(d, 2.2, { kind: 'chicken', id: String(pr.id), label: '[E] Retrieve Tactical Rubber Chicken', x: pr.x, y: pr.y, z: pr.z });
    }

    // 3. Breaker Panel
    const bp = this.layout.breakerPanel;
    const dBreaker = Math.hypot(bp.x - p.x, bp.z - p.z);
    if (!this.shutterOpen) {
      if (p.fusesHeld > 0) {
        consider(dBreaker, 2.55, {
          kind: 'breaker',
          id: 'breaker',
          label: `[E] Install ${p.fusesHeld} Fuse${p.fusesHeld > 1 ? 's' : ''} (${this.stats.fusesInstalled}/5)`,
          x: bp.x,
          y: bp.y,
          z: bp.z,
        });
      } else if (this.stats.fusesInstalled >= 5) {
        consider(dBreaker, 2.55, {
          kind: 'breaker',
          id: 'breaker',
          label: '[E] Pull Master Exit Lever',
          x: bp.x,
          y: bp.y,
          z: bp.z,
        });
      } else {
        consider(dBreaker, 2.45, {
          kind: 'breaker',
          id: 'breaker',
          label: `Breaker Panel (${this.stats.fusesInstalled}/5 Fuses Installed)`,
          x: bp.x,
          y: bp.y,
          z: bp.z,
        });
      }
    }

    // 4. Reception Desk Phone (Contractor Support Hold Music!)
    const ph = this.layout.deskPhone;
    const dPhone = Math.hypot(ph.x - p.x, ph.z - p.z);
    if (this.phoneActiveTimer <= 0 && this.phoneCooldown <= 0) {
      consider(dPhone, 2.45, {
        kind: 'phone',
        id: 'phone',
        label: '[E] Call Contractor Support Hotline (Hold Music Lure)',
        x: ph.x,
        y: ph.y,
        z: ph.z,
      });
    } else if (this.phoneActiveTimer > 0) {
      consider(dPhone, 2.45, {
        kind: 'phone',
        id: 'phone',
        label: `Hotline On Hold (${Math.ceil(this.phoneActiveTimer)}s — Luring Monster)`,
        x: ph.x,
        y: ph.y,
        z: ph.z,
      });
    }

    // 5. Archive Evidence Tapes & Warranty Dossiers
    for (const c of this.warrantyCards) {
      if (c.collected) continue;
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      const tapeMeta = EVIDENCE_TAPE_META[c.id];
      const promptLabel = tapeMeta
        ? `[E] Play ${tapeMeta.tapeNum} — "${tapeMeta.title}"`
        : `[E] Read Warranty Card (${c.item})`;
      consider(d, 2.25, { kind: 'card', id: c.id, label: promptLabel, x: c.x, y: c.y, z: c.z });
    }

    return best ? (best as { dist: number; prompt: InteractPrompt }).prompt : null;
  }

  interact(events: SimEvent[]): InteractPrompt | null {
    if (this.mode !== 'playing') return null;
    const prompt = this.getNearestInteractable();
    if (!prompt) return null;

    if (prompt.kind === 'fuse') {
      const f = this.fuses.find((it) => it.id === prompt.id);
      if (f && !f.collected) {
        f.collected = true;
        this.player.fusesHeld++;
        this.stats.fusesCollected++;
        this.stats.score += 100;
        events.push({ type: 'fuse_pickup', x: f.x, y: f.y, z: f.z, points: 100, label: f.label });
        return prompt;
      }
    }

    if (prompt.kind === 'chicken') {
      const idx = this.projectiles.findIndex((pr) => String(pr.id) === prompt.id);
      if (idx >= 0) {
        this.projectiles[idx].pickedUp = true;
        this.projectiles.splice(idx, 1);
        this.player.hasChicken = true;
        this.player.equippedWeapon = 'rubber_chicken';
        return prompt;
      }
    }

    if (prompt.kind === 'breaker') {
      if (this.player.fusesHeld > 0) {
        const count = this.player.fusesHeld;
        this.stats.fusesInstalled = Math.min(5, this.stats.fusesInstalled + count);
        this.player.fusesHeld = 0;
        const pts = count * 250;
        this.stats.score += pts;
        this.stats.lastActionCause = 'Fumbled Around at the Breaker Panel';
        events.push({
          type: 'fuse_install',
          x: this.layout.breakerPanel.x,
          z: this.layout.breakerPanel.z,
          points: pts,
          label: `${this.stats.fusesInstalled}/5 Fuses Installed`,
        });
        this.emitNoise(this.layout.breakerPanel.x, this.layout.breakerPanel.z, 'fuse_install', events);

        if (this.stats.fusesInstalled >= 5 && !this.shutterOpen) {
          this.shutterOpen = true;
          events.push({ type: 'shutter_open', x: this.layout.exitShutter.x, z: this.layout.exitShutter.z });
        }
        return prompt;
      } else if (this.stats.fusesInstalled >= 5 && !this.shutterOpen) {
        this.shutterOpen = true;
        events.push({ type: 'shutter_open', x: this.layout.exitShutter.x, z: this.layout.exitShutter.z });
        return prompt;
      }
    }

    if (prompt.kind === 'phone' && this.phoneActiveTimer <= 0 && this.phoneCooldown <= 0) {
      this.phoneActiveTimer = REMIX.weapons.phoneSeconds;
      this.phonePulseTimer = 0.0;
      this.phoneDecoyAwarded = false;
      this.stats.lastActionCause = 'Got Put On Hold With Contractor Support';
      events.push({ type: 'phone_start', x: this.layout.deskPhone.x, z: this.layout.deskPhone.z });
      this.emitNoise(this.layout.deskPhone.x, this.layout.deskPhone.z, 'hold_music', events);
      return prompt;
    }

    if (prompt.kind === 'card') {
      const c = this.warrantyCards.find((it) => it.id === prompt.id);
      if (c && !c.collected) {
        c.collected = true;
        this.stats.cardsCollected++;
        this.stats.score += 75;
        this.stats.lastActionCause = 'Paused Mid-Shift to Listen to Archivist Vance';
        events.push({ type: 'card_pickup', x: c.x, y: c.y, z: c.z, points: 75, label: c.text, cardId: c.id });
        return prompt;
      }
    }

    return null;
  }

  /**
   * Main fixed/variable simulation step. Returns all discrete audio/HUD/VFX events raised this tick.
   */
  step(dt: number, input: PlayerInput): SimEvent[] {
    const events: SimEvent[] = [];
    if (this.mode !== 'playing') return events;

    const clampedDt = Math.min(dt, 0.1);
    this.time += clampedDt;
    this.stats.elapsedSec += clampedDt;

    this.stepPlayer(clampedDt, input, events);
    this.stepFlashlight(clampedDt, events);
    this.stepPhone(clampedDt, events);
    this.stepProjectiles(clampedDt, events);
    this.stepConfettiZones();
    this.stepMonster(clampedDt, events);
    this.stepHorrorDirector(clampedDt, events);
    this.stepShutterAndWin(clampedDt, events);

    return events;
  }

  /**
   * Psychological Horror Director:
   * - Supernatural Light-Killing Blackouts when the monster closes in or surges into a hunt
   * - Hallway Fakeouts (phantom whispers behind your ear, heavy book slams, claw scrapes, darting shadows)
   *   when exploring quietly far from the real monster (never unfairly confusing during a live chase!)
   * - Distant Midnight Lightning Double-Flashes & Rolling Thunder through the North Gothic Windows!
   */
  private stepHorrorDirector(dt: number, events: SimEvent[]): void {
    this.blackoutTimer = Math.max(0, this.blackoutTimer - dt);
    this.flashlightSurgeTimer = Math.max(0, this.flashlightSurgeTimer - dt);
    this.blackoutCooldown = Math.max(0, this.blackoutCooldown - dt);
    this.fakeoutCooldown = Math.max(0, this.fakeoutCooldown - dt);
    this.lightningCooldown = Math.max(0, this.lightningCooldown - dt);

    // 1. Lightning double-flash envelope (sharp cold flash -> brief dark -> secondary after-flash -> fade!)
    if (this.lightningPhase > 0) {
      this.lightningPhase = Math.max(0, this.lightningPhase - dt);
      const t = 1.0 - this.lightningPhase / 0.72;
      const p1 = Math.exp(-Math.pow((t - 0.12) / 0.06, 2));
      const p2 = 0.72 * Math.exp(-Math.pow((t - 0.34) / 0.09, 2));
      this.lightningIntensity = Math.min(1, p1 + p2);
    } else {
      this.lightningIntensity = 0;
      if (this.lightningCooldown <= 0) {
        this.lightningCooldown = REMIX.scares.lightningPause + this.rand() * 20.0;
        this.lightningPhase = 0.72;
        events.push({ type: 'lightning_flash', x: 0, z: -8.0 });
      }
    }

    const dist = Math.hypot(this.player.x - this.monster.x, this.player.z - this.monster.z);

    // 2. Supernatural Light-Killing Blackout Surge when monster stalks close (< 9.5m) or chases!
    const hunting =
      (this.monster.kind === 'librarian' &&
        (this.monster.librarianState === 'CHASE' || this.monster.librarianState === 'INVESTIGATE_SPRINT')) ||
      (this.monster.kind === 'gary' && !this.monster.observedByPlayer && dist < 8.5);
    if (this.blackoutCooldown <= 0 && this.blackoutTimer <= 0 && (hunting || dist < 9.2)) {
      this.triggerBlackoutSurge(events);
    }

    // 3. Psychological Hallway Fakeouts when player is exploring quietly and real monster is > 7.2m away!
    if (this.fakeoutCooldown <= 0 && dist > 7.2 && this.monster.stunTimer <= 0) {
      this.fakeoutCooldown = REMIX.scares.fakeoutPause + this.rand() * 11.0;
      const p = this.player;
      const fx = -Math.sin(p.yaw);
      const fz = -Math.cos(p.yaw);
      const rx = Math.cos(p.yaw);
      const rz = -Math.sin(p.yaw);
      const side = this.rand() < 0.5 ? -1 : 1;
      const roll = this.rand();

      if (roll < 0.30) {
        // Phantom ghostly whisper right behind your left/right ear!
        events.push({
          type: 'hallway_fakeout',
          label: 'phantom_whisper',
          x: p.x - fx * 0.9 + rx * side * 0.85,
          z: p.z - fz * 0.9 + rz * side * 0.85,
        });
        this.flashlightSurgeTimer = Math.max(this.flashlightSurgeTimer, 0.35);
      } else if (roll < 0.58) {
        // Sudden heavy hardcover book slam echoing down an adjacent dark stack!
        events.push({
          type: 'hallway_fakeout',
          label: 'book_slam',
          x: p.x + fx * 3.5 + rx * side * 5.2,
          z: p.z + fz * 3.5 + rz * side * 5.2,
        });
      } else if (roll < 0.80) {
        // Long skeletal fingernails raking across dark mahogany shelves nearby!
        events.push({
          type: 'hallway_fakeout',
          label: 'claw_scrape',
          x: p.x + rx * side * 4.0 + fx * 1.5,
          z: p.z + rz * side * 4.0 + fz * 1.5,
        });
      } else {
        // Brief darting pitch-black shadow silhouette flashing across the corridor ahead!
        events.push({
          type: 'hallway_fakeout',
          label: 'shadow_dart',
          x: p.x + fx * 5.6,
          z: p.z + fz * 5.6,
          radius: side, // carry horizontal dart direction sign
        });
        this.flashlightSurgeTimer = Math.max(this.flashlightSurgeTimer, 0.42);
      }
    }
  }

  /** Triggers a supernatural electrical blackout killing archive lamps for 5s and flickering the flashlight! */
  triggerBlackoutSurge(events: SimEvent[]): void {
    this.blackoutTimer = REMIX.scares.blackoutSeconds;
    this.flashlightSurgeTimer = 0.85;
    this.blackoutCooldown = REMIX.scares.blackoutPause + this.rand() * 14.0;
    events.push({ type: 'blackout_surge', x: this.monster.x, z: this.monster.z });
  }

  private stepPlayer(dt: number, input: PlayerInput, events: SimEvent[]): void {
    const p = this.player;
    p.yaw = input.yaw;
    p.pitch = Math.max(-1.38, Math.min(1.38, input.pitch));
    p.crouching = input.crouch;
    p.sprinting = input.sprint && !input.crouch;

    // Smooth crouch eye height
    const targetEyeY = p.crouching ? 1.06 : 1.64;
    p.y += (targetEyeY - p.y) * Math.min(1, dt * 11.0);

    // Decay animations/cooldowns
    p.smackAnim = Math.max(0, p.smackAnim - dt * 2.8);
    p.smackCooldown = Math.max(0, p.smackCooldown - dt);
    p.weaponAnim = Math.max(0, p.weaponAnim - dt * 3.2);
    p.weaponCooldown = Math.max(0, p.weaponCooldown - dt);
    p.screamCooldown = Math.max(0, p.screamCooldown - dt);

    // Movement vector in XZ plane (Three.js: yaw=0 -> forward is (0, -1), right is (+1, 0))
    const sinY = Math.sin(p.yaw);
    const cosY = Math.cos(p.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    let moveX = fwdX * input.forward + rightX * input.right;
    let moveZ = fwdZ * input.forward + rightZ * input.right;
    const mag = Math.hypot(moveX, moveZ);

    const maxSpeed = p.crouching ? REMIX.player.tiptoeSpeed : p.sprinting ? REMIX.player.sprintSpeed : REMIX.player.walkSpeed;
    if (mag > 1e-4) {
      moveX /= mag;
      moveZ /= mag;
      p.speed = maxSpeed * Math.min(1, mag);
      const next = resolveCircleCollisions(
        { x: p.x + moveX * p.speed * dt, z: p.z + moveZ * p.speed * dt },
        p.radius,
        this.colliders,
      );
      p.x = next.x;
      p.z = next.z;
      p.bobPhase += dt * (p.sprinting ? 13.5 : p.crouching ? 6.2 : 9.4);

      // Emit footsteps (crouching is completely silent!)
      if (!p.crouching) {
        this.stepAccum += dt;
        const interval = p.sprinting ? 0.31 : 0.49;
        if (this.stepAccum >= interval) {
          this.stepAccum = 0;
          this.emitNoise(p.x, p.z, p.sprinting ? 'sprint' : 'footstep', events);
        }
      }
    } else {
      p.speed = 0;
      this.stepAccum = Math.min(this.stepAccum, 0.25);
    }
  }

  private stepFlashlight(dt: number, events: SimEvent[]): void {
    const p = this.player;
    if (!p.flashlightOn) {
      p.flashlightFlicker = 0;
      return;
    }

    p.flashlightBattery = Math.max(0, p.flashlightBattery - dt);
    if (p.flashlightBattery <= 0) {
      p.flashlightOn = false;
      p.flashlightFlicker = 0;
      events.push({ type: 'flashlight_die' });
    } else if (p.flashlightBattery <= 3.2) {
      // Rapid scary sputter before dying!
      const s = Math.sin(this.time * 47.0) * Math.sin(this.time * 23.0 + 1.3);
      p.flashlightFlicker = s > -0.15 ? 0.25 + 0.75 * (p.flashlightBattery / 3.2) : 0.05;
    } else {
      p.flashlightFlicker = 1.0;
    }
  }

  private stepPhone(dt: number, events: SimEvent[]): void {
    if (this.phoneActiveTimer > 0) {
      this.phoneActiveTimer -= dt;
      this.phonePulseTimer += dt;
      if (this.phonePulseTimer >= 2.0) {
        this.phonePulseTimer = 0;
        this.emitNoise(this.layout.deskPhone.x, this.layout.deskPhone.z, 'hold_music', events);
      }
      if (this.phoneActiveTimer <= 0) {
        this.phoneActiveTimer = 0;
        this.phoneCooldown = REMIX.weapons.phonePause;
        events.push({ type: 'phone_end' });
      }
    } else if (this.phoneCooldown > 0) {
      this.phoneCooldown = Math.max(0, this.phoneCooldown - dt);
    }
  }

  private stepProjectiles(dt: number, events: SimEvent[]): void {
    for (const pr of this.projectiles) {
      if (pr.pickedUp || pr.detonated) continue;

      stepProjectile(pr, dt, this.colliders, this.layout.room.height, (info) => {
        if (pr.kind === 'rubber_chicken') {
          events.push({ type: 'chicken_bounce', x: pr.x, y: pr.y, z: pr.z });
          this.emitNoise(pr.x, pr.z, 'chicken_bounce', events);
        } else if (pr.kind === 'dud_grenade' && info.speed > 1.2) {
          events.push({ type: 'grenade_clink', x: pr.x, y: pr.y, z: pr.z });
          this.emitNoise(pr.x, pr.z, 'grenade_clink', events);
        }
      });

      if (pr.kind === 'dud_grenade') {
        pr.fuseTimer -= dt;
        // Faint ominous ticking in the last 5 seconds!
        if (pr.fuseTimer > 0 && pr.fuseTimer <= 5.2) {
          const sec = Math.ceil(pr.fuseTimer);
          if (sec < pr.tickedLastSecond) {
            pr.tickedLastSecond = sec;
            events.push({ type: 'grenade_tick', x: pr.x, y: pr.y, z: pr.z });
          }
        }
        if (pr.fuseTimer <= 0) {
          pr.detonated = true;
          events.push({ type: 'grenade_blast', x: pr.x, y: pr.y, z: pr.z, radius: 6.5 });
          this.emitNoise(pr.x, pr.z, 'grenade_blast', events);

          // Stun monster if within 6.5m!
          const dm = Math.hypot(this.monster.x - pr.x, this.monster.z - pr.z);
          if (dm <= 6.8) {
            this.monster.stunTimer = REMIX.weapons.grenadeStunSeconds;
            this.monster.librarianState = 'STUNNED';
            this.monster.garyState = 'STUNNED';
            this.stats.score += 400;
            this.stats.successfulDecoys++;
            events.push({ type: 'decoy_bonus', points: 400, label: 'DUD GRENADE STUN +400' });
          }

          // Check if player forgot where it rolled!!
          const dp = Math.hypot(this.player.x - pr.x, this.player.z - pr.z);
          if (dp <= REMIX.weapons.grenadeDeadlyDistance) {
            this.killPlayer('Forgotten Dud Grenade', events, false);
          }
        }
      }
    }
  }

  private stepConfettiZones(): void {
    let write = 0;
    for (let i = 0; i < this.confettiZones.length; i++) {
      const z = this.confettiZones[i];
      if (z.expiresAt > this.time) {
        if (write !== i) this.confettiZones[write] = z;
        write++;
      }
    }
    this.confettiZones.length = write;
  }

  isPointObservedByPlayer(tx: number, tz: number, maxRange: number): boolean {
    const p = this.player;
    if (p.blinkTimer > 0) return false;
    const dx = tx - p.x;
    const dz = tz - p.z;
    const dist = Math.hypot(dx, dz);
    if (dist > maxRange) return false;
    if (dist < 0.85) return true;

    const fwdX = -Math.sin(p.yaw);
    const fwdZ = -Math.cos(p.yaw);
    const dot = (dx * fwdX + dz * fwdZ) / dist;
    // Half-FOV ~ 54 degrees (cos 54° ≈ 0.588)
    if (dot < 0.56) return false;

    return hasLineOfSight(p.x, p.z, tx, tz, this.colliders);
  }

  private onMonsterHearNoise(noise: NoiseEvent, events: SimEvent[]): void {
    const m = this.monster;
    if (m.stunTimer > 0) return;

    const dist = Math.hypot(noise.x - m.x, noise.z - m.z);
    if (dist > noise.radius) return;

    if (m.kind === 'librarian') {
      // If she's already hypnotized by hold music, ignore lower-priority noises
      if (m.librarianState === 'DISTRACTED' && m.distractKind === 'hold_music' && noise.priority < 5) {
        return;
      }

      // Award decoy bonuses when broken weapons successfully pull her attention!
      if (noise.kind === 'chicken_bounce' && !this.chickenDecoyAwarded) {
        this.chickenDecoyAwarded = true;
        this.stats.score += 200;
        this.stats.successfulDecoys++;
        events.push({ type: 'decoy_bonus', points: 200, label: 'CHICKEN BOUNCE LURE +200' });
      }

      m.targetPos = { x: noise.x, z: noise.z };
      m.path = this.nav.findPath(m.x, m.z, noise.x, noise.z);
      m.pathIndex = 0;

      // Iconic Librarian behavior: head snaps violently with a bone crack, raises bony finger & SHUSHES!
      if (m.librarianState === 'PATROL' || (m.librarianState === 'INVESTIGATE_SPRINT' && noise.priority >= 3)) {
        m.librarianState = 'SHUSH';
        m.stateTimer = REMIX.librarian.shushSeconds;
        m.shushProgress = 0;
        m.lurkPauseTimer = 0;
        m.twitchImpulse = 1.0;
        m.twitchSign = this.rand() < 0.5 ? -1 : 1;
        m.yaw = Math.atan2(noise.x - m.x, noise.z - m.z);
        events.push({ type: 'monster_neck_crack', x: m.x, z: m.z });
        events.push({ type: 'shush', x: m.x, z: m.z });
      } else if (m.librarianState === 'DISTRACTED' && noise.kind === 'hold_music') {
        // Stay dancing at phone
      }
    }
  }

  private stepMonster(dt: number, events: SimEvent[]): void {
    const m = this.monster;
    m.politeExcuseTimer = Math.max(0, m.politeExcuseTimer - dt);
    m.spotCooldown = Math.max(0, m.spotCooldown - dt);
    m.relocateCooldown = Math.max(0, m.relocateCooldown - dt);
    m.twitchImpulse = Math.max(0, m.twitchImpulse - dt * 2.8);
    this.monsterStepCooldown = Math.max(0, this.monsterStepCooldown - dt);

    if (m.stunTimer > 0) {
      m.stunTimer = Math.max(0, m.stunTimer - dt);
      m.vanishTimer = 0;
      m.speed = 0;
      if (m.stunTimer <= 0) {
        m.librarianState = 'PATROL';
        m.garyState = 'STALK';
      }
      return;
    }

    if (m.kind === 'librarian') {
      this.stepLibrarian(dt, events);
    } else {
      this.stepGary(dt, events);
    }
  }

  /**
   * Finds a walkable NavGrid point strictly OUTSIDE the player's current field of view
   * (behind or flanking left/right at a terrifying yet fair 3.8m..9.5m distance) so Gary
   * (or The Librarian during a pitch blackout) can vanish and reappear from an unexpected angle!
   */
  private findBlindSpotRelocationPoint(
    prevX: number,
    prevZ: number,
    minDist = 3.8,
    maxDist = 9.4,
  ): Vec2 | null {
    const p = this.player;
    const fwdX = -Math.sin(p.yaw);
    const fwdZ = -Math.cos(p.yaw);
    const oldAngle = Math.atan2(prevX - p.x, prevZ - p.z);

    const primary: Vec2[] = [];
    const fallback: Vec2[] = [];

    const candidates: Vec2[] = [];
    for (const wp of this.layout.patrolWaypoints) {
      candidates.push({ x: wp.x, z: wp.z });
    }
    for (let ring = 0; ring < 3; ring++) {
      const radius = 4.2 + ring * 2.1;
      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2 + ring * 0.21;
        const cx = p.x + Math.sin(ang) * radius;
        const cz = p.z + Math.cos(ang) * radius;
        const cell = this.nav.worldToCell(cx, cz);
        if (this.nav.isWalkable(cell.c, cell.r)) {
          candidates.push(this.nav.cellToWorld(cell.c, cell.r));
        }
      }
    }

    for (const pt of candidates) {
      const dx = pt.x - p.x;
      const dz = pt.z - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist < minDist || dist > maxDist) continue;

      // Must be strictly OUTSIDE player's view cone (behind or sharp side flank)
      // OR fully occluded behind a solid bookcase wall so he never pops visibly into thin air!
      const dot = (dx * fwdX + dz * fwdZ) / dist;
      const hasLos = hasLineOfSight(p.x, p.z, pt.x, pt.z, this.colliders);
      if (dot > 0.14 && hasLos) continue;
      if (dot > 0.42) continue;

      // Verify clean collision clearance & genuinely distinct location from where he was last seen
      const safe = resolveCircleCollisions(pt, 0.44, this.colliders, 2);
      if (Math.hypot(safe.x - pt.x, safe.z - pt.z) > 0.22) continue;
      if (Math.hypot(safe.x - prevX, safe.z - prevZ) < 2.6) continue;

      const newAngle = Math.atan2(safe.x - p.x, safe.z - p.z);
      let angleDiff = Math.abs(newAngle - oldAngle);
      if (angleDiff > Math.PI) angleDiff = Math.PI * 2 - angleDiff;

      if (angleDiff >= 1.05 && dot <= 0.10) {
        primary.push(safe);
      } else {
        fallback.push(safe);
      }
    }

    const pool = primary.length > 0 ? primary : fallback;
    if (pool.length === 0) return null;
    return pool[Math.floor(this.rand() * pool.length)];
  }

  private stepLibrarian(dt: number, events: SimEvent[]): void {
    const m = this.monster;
    const p = this.player;

    // Periodic eerie neck-crack head twitches while hunting/patrolling!
    this.monsterTwitchTimer -= dt;
    if (this.monsterTwitchTimer <= 0) {
      this.monsterTwitchTimer = 2.6 + this.rand() * 4.4;
      if (m.librarianState === 'PATROL' || m.librarianState === 'INVESTIGATE_SPRINT' || m.librarianState === 'CHASE') {
        m.twitchImpulse = 1.0;
        m.twitchSign = this.rand() < 0.5 ? -1 : 1;
        events.push({ type: 'monster_neck_crack', x: m.x, z: m.z });
      }
    }

    // Check flashlight sighting shock sting + corner-peek ambush reaction + composure drain up close!
    const seeingLib = this.isPointObservedByPlayer(m.x, m.z, p.flashlightOn ? 11.5 : 4.5);
    const distToPlayer = Math.hypot(p.x - m.x, p.z - m.z);
    if (seeingLib && !m.wasObservedLastFrame && distToPlayer < 11.0 && m.spotCooldown <= 0) {
      m.spotCooldown = 7.5;
      events.push({ type: 'monster_spot', x: m.x, z: m.z });
      // If caught corner-peeking in your flashlight beam, she violently snaps her neck and kills the lights!
      if (m.lurkPauseTimer > 0) {
        m.lurkPauseTimer = 0;
        m.twitchImpulse = 1.0;
        events.push({ type: 'monster_neck_crack', x: m.x, z: m.z });
        if (this.blackoutCooldown <= 8.0 && this.blackoutTimer <= 0) {
          this.triggerBlackoutSurge(events);
        }
      }
    }
    m.observedByPlayer = seeingLib;
    m.wasObservedLastFrame = seeingLib;

    if (seeingLib && distToPlayer < 6.8) {
      p.composure = Math.max(0, p.composure - dt * 0.30);
      if (p.composure <= 0 && p.screamCooldown <= 0) {
        p.composure = 1.0;
        p.screamCooldown = 8.0;
        this.stats.screams++;
        this.stats.lastActionCause = 'Gasped in Terror Inside the Quiet Archive';
        events.push({ type: 'player_scream', x: p.x, z: p.z });
        this.emitNoise(p.x, p.z, 'involuntary_scream', events);
      }
    } else {
      p.composure = Math.min(1.0, p.composure + dt * 0.16);
    }

    // Close-range predatory detection / chase
    const closeSight = distToPlayer < REMIX.librarian.sightDistance && hasLineOfSight(m.x, m.z, p.x, p.z, this.colliders);
    if (m.librarianState !== 'DISTRACTED' && m.librarianState !== 'SHUSH' && closeSight) {
      if (m.librarianState !== 'CHASE') {
        m.twitchImpulse = 1.0;
        events.push({ type: 'monster_neck_crack', x: m.x, z: m.z });
      }
      m.librarianState = 'CHASE';
      m.lurkPauseTimer = 0;
      m.targetPos = { x: p.x, z: p.z };
      this.repathTimer -= dt;
      if (this.repathTimer <= 0) {
        this.repathTimer = 0.28;
        m.path = this.nav.findPath(m.x, m.z, p.x, p.z);
        m.pathIndex = 0;
      }
    }

    // Check hold-music hypnosis near Reception Desk
    if (this.phoneActiveTimer > 0) {
      const dPhone = Math.hypot(this.layout.deskPhone.x - m.x, this.layout.deskPhone.z - m.z);
      if (dPhone < 2.9 && m.librarianState !== 'DISTRACTED') {
        m.librarianState = 'DISTRACTED';
        m.distractKind = 'hold_music';
        m.distractPos = { x: this.layout.deskPhone.x, z: this.layout.deskPhone.z };
        m.stateTimer = Math.max(3.0, this.phoneActiveTimer);
        if (!this.phoneDecoyAwarded) {
          this.phoneDecoyAwarded = true;
          this.stats.score += 300;
          this.stats.successfulDecoys++;
          events.push({ type: 'decoy_bonus', points: 300, label: 'HOLD-MUSIC HYPNOSIS +300' });
        }
      }
    }

    // Check mesmerizing Confetti Zone attraction!
    if (m.librarianState !== 'DISTRACTED') {
      for (const cz of this.confettiZones) {
        const dc = Math.hypot(cz.x - m.x, cz.z - m.z);
        if (dc < 3.4 && !this.confettiDecoyIds.has(cz.id)) {
          this.confettiDecoyIds.add(cz.id);
          m.librarianState = 'DISTRACTED';
          m.distractKind = 'confetti';
          m.distractPos = { x: cz.x, z: cz.z };
          m.stateTimer = REMIX.weapons.confettiHoldSeconds;
          this.stats.score += 150;
          this.stats.successfulDecoys++;
          events.push({ type: 'decoy_bonus', points: 150, label: 'CONFETTI BAIT +150' });
          break;
        }
      }
    }

    if (m.librarianState === 'SHUSH') {
      m.speed = 0;
      m.stateTimer -= dt;
      m.shushProgress = Math.min(1, 1 - m.stateTimer / REMIX.librarian.shushSeconds);
      if (m.stateTimer <= 0) {
        m.librarianState = 'INVESTIGATE_SPRINT';
        m.stateTimer = REMIX.librarian.searchSeconds;
        m.shushProgress = 0;
      }
      return;
    }

    if (m.librarianState === 'DISTRACTED') {
      m.speed = 0;
      m.stateTimer -= dt;
      if (m.distractPos) {
        m.yaw = Math.atan2(m.distractPos.x - m.x, m.distractPos.z - m.z);
      }
      if (m.stateTimer <= 0 || (m.distractKind === 'hold_music' && this.phoneActiveTimer <= 0)) {
        m.librarianState = 'PATROL';
        m.distractKind = null;
        m.distractPos = null;
        m.path = [];
      }
      return;
    }

    const prevX = m.x;
    const prevZ = m.z;
    let isSprinting = false;

    if (m.librarianState === 'PATROL') {
      // During a pitch blackout while completely unobserved at range, she can silently slip into a flanking doorway!
      if (
        this.blackoutTimer > 0.8 &&
        !seeingLib &&
        distToPlayer > 7.8 &&
        m.relocateCooldown <= 0 &&
        this.rand() < 0.08
      ) {
        const slip = this.findBlindSpotRelocationPoint(m.x, m.z, 5.2, 9.6);
        if (slip) {
          m.x = slip.x;
          m.z = slip.z;
          m.yaw = Math.atan2(p.x - m.x, p.z - m.z);
          m.path = [];
          m.lurkPauseTimer = 1.4;
          m.relocateCooldown = 14.0;
        }
      }

      // Unsettling corner-lurk pause: occasionally stops motionless listening at intersections!
      if (m.lurkPauseTimer > 0) {
        m.lurkPauseTimer -= dt;
        m.speed = 0;
        // Slowly cranes head toward the player's general direction while listening in the shadows
        const targetYaw = Math.atan2(p.x - m.x, p.z - m.z);
        let diff = targetYaw - m.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        m.yaw += diff * Math.min(1, dt * 1.4);
      } else {
        if (m.path.length === 0 || m.pathIndex >= m.path.length) {
          const wps = this.layout.patrolWaypoints;
          // Stalking director bias: 60% chance to pick a waypoint within 11m of the player so tension stays electric!
          const nearWps = wps.filter((w) => {
            const dp = Math.hypot(w.x - p.x, w.z - p.z);
            const dm = Math.hypot(w.x - m.x, w.z - m.z);
            return dp >= 3.5 && dp <= 11.5 && dm >= 3.0;
          });
          const wp =
            nearWps.length > 0 && this.rand() < 0.62
              ? nearWps[Math.floor(this.rand() * nearWps.length)]
              : wps[m.patrolIndex % wps.length];
          m.patrolIndex = (m.patrolIndex + 1 + Math.floor(this.rand() * 3)) % wps.length;
          m.targetPos = { x: wp.x, z: wp.z };
          m.path = this.nav.findPath(m.x, m.z, wp.x, wp.z);
          m.pathIndex = 0;
          if (!seeingLib && this.rand() < 0.45 && distToPlayer > 3.5 && distToPlayer < 14.0) {
            // Corner-peek ambush pause: leans sideways around bookcase edge listening for you!
            m.lurkPauseTimer = 1.6 + this.rand() * 1.4;
            m.twitchSign = this.rand() < 0.5 ? -1 : 1;
          }
        }
        // Unnatural asymmetric jerky limp-surge cadence (NOT smooth robotic sliding!)
        const surge = 0.62 + 0.58 * Math.pow(Math.abs(Math.sin(this.time * 2.9)), 1.6);
        this.advanceMonsterAlongPath(REMIX.librarian.patrolSpeed * surge, dt);
      }
    } else if (m.librarianState === 'INVESTIGATE_SPRINT') {
      isSprinting = true;
      m.stateTimer -= dt;
      const surge = 0.85 + 0.25 * Math.abs(Math.sin(this.time * 7.5));
      const reached = this.advanceMonsterAlongPath(REMIX.librarian.searchSpeed * surge, dt);
      if (reached || m.stateTimer <= 0) {
        m.librarianState = 'PATROL';
        m.lurkPauseTimer = 1.2;
        m.path = [];
      }
    } else if (m.librarianState === 'CHASE') {
      isSprinting = true;
      const surge = 0.88 + 0.24 * Math.abs(Math.sin(this.time * 8.5));
      const reached = this.advanceMonsterAlongPath(REMIX.librarian.chaseSpeed * surge, dt);
      if (!closeSight && (reached || distToPlayer > 8.5)) {
        m.librarianState = 'PATROL';
        m.path = [];
      }
    }

    // Spatialized ElevenLabs monster footsteps (paced cleanly so they never spam-stack!)
    const moved = Math.hypot(m.x - prevX, m.z - prevZ);
    this.monsterFootstepDist += moved;
    const stepSpacing = isSprinting ? 1.38 : 1.85;
    if (this.monsterFootstepDist >= stepSpacing && this.monsterStepCooldown <= 0) {
      this.monsterFootstepDist = 0;
      this.monsterStepCooldown = isSprinting ? 0.44 : 0.68;
      events.push({ type: 'monster_step', x: m.x, z: m.z, sprinting: isSprinting });
    }

    // Check catch!
    const postDist = Math.hypot(p.x - m.x, p.z - m.z);
    if (postDist <= m.catchDist && hasLineOfSight(m.x, m.z, p.x, p.z, this.colliders)) {
      this.killPlayer(this.stats.lastActionCause, events, true);
    }
  }

  private stepGary(dt: number, events: SimEvent[]): void {
    const m = this.monster;
    const p = this.player;

    // Involuntary Blink Countdown
    if (p.blinkTimer > 0) {
      p.blinkTimer = Math.max(0, p.blinkTimer - dt);
    }

    // 1. SHADOW VANISH PHASE: Gary completely disappeared into the dark when you looked away!
    // You look back at an empty hallway and don't know where to look until he materializes in a blind spot!
    if (m.vanishTimer > 0) {
      m.vanishTimer = Math.max(0, m.vanishTimer - dt);
      m.observedByPlayer = false;
      m.wasObservedLastFrame = false;
      m.garyState = 'STALK';
      m.speed = 0;
      p.composure = Math.min(1.0, p.composure + dt * 0.12);

      if (m.vanishTimer <= 0) {
        const spot =
          this.findBlindSpotRelocationPoint(m.x, m.z, 3.8, 8.8) ??
          this.findBlindSpotRelocationPoint(m.x, m.z, 3.6, 13.5);
        if (!spot) {
          // No blind spot this frame: stay hidden and retry shortly instead of revealing him in place.
          m.vanishTimer = 0.25;
          return;
        }
        m.x = spot.x;
        m.z = spot.z;
        m.yaw = Math.atan2(p.x - m.x, p.z - m.z);
        m.garyPose = GARY_POSES[Math.floor(this.rand() * GARY_POSES.length)];
        m.wasRelocated = true;
        m.path = [];
        m.pathIndex = 0;
        m.flankSign = this.rand() < 0.5 ? -1 : 1;
        // Subtle chilling whisper or distant floorboard creak from his brand-new blind-spot angle!
        const newDist = Math.hypot(p.x - m.x, p.z - m.z);
        events.push({
          type: 'gary_shift',
          x: m.x,
          z: m.z,
          label: newDist < 6.4 ? 'whisper' : 'clatter',
        });
      }
      return;
    }

    const viewRange = p.flashlightOn ? 22.0 : 12.5;
    const observed = this.isPointObservedByPlayer(m.x, m.z, viewRange);
    m.observedByPlayer = observed;

    // Check Confetti distraction for Gary too (stares in jazz hands for 4.5s!)
    for (const cz of this.confettiZones) {
      const dc = Math.hypot(cz.x - m.x, cz.z - m.z);
      if (dc < 3.5 && !this.confettiDecoyIds.has(cz.id)) {
        this.confettiDecoyIds.add(cz.id);
        m.stunTimer = 4.5;
        m.garyState = 'FROZEN_POSE';
        m.garyPose = 'JAZZ_HANDS';
        this.stats.score += 150;
        this.stats.successfulDecoys++;
        events.push({ type: 'decoy_bonus', points: 150, label: 'GARY JAZZ-HANDS DISTRACTION +150' });
        return;
      }
    }

    if (observed) {
      m.garyState = 'FROZEN_POSE';
      m.speed = 0;

      // Snap rigid into a twisted skeletal pose when you catch sight of him!
      if (!m.wasObservedLastFrame) {
        const poseIdx = Math.floor(this.rand() * GARY_POSES.length);
        m.garyPose = GARY_POSES[poseIdx];
        m.yaw = Math.atan2(p.x - m.x, p.z - m.z);
        const distNow = Math.hypot(p.x - m.x, p.z - m.z);

        if (m.wasRelocated && distNow < 10.5) {
          // Terrifying ambush reveal: you spun around and caught him standing somewhere totally unexpected!
          m.wasRelocated = false;
          p.composure = Math.max(0.18, p.composure - 0.22);
          events.push({ type: 'gary_ambush_reveal', x: m.x, z: m.z, label: m.garyPose });
        } else {
          // Quiet crisp dry skeletal joint-lock (NO spammy loud spot screech on every mouse glance!)
          m.wasRelocated = false;
          events.push({ type: 'gary_freeze', x: m.x, z: m.z, label: m.garyPose });
        }
      }

      // Staring at Gary drains Composure until involuntary blink!
      const dist = Math.hypot(p.x - m.x, p.z - m.z);
      const drainRate = dist < 5.0 ? 0.36 : 0.24;
      p.composure = Math.max(0, p.composure - dt * drainRate);
      if (p.composure <= 0) {
        p.blinkTimer = REMIX.gary.blinkSeconds;
        p.composure = 1.0;
        this.stats.lastActionCause = 'Blinked While Gary Was Standing Behind You';
        events.push({ type: 'player_blink' });
      }
    } else {
      // Unobserved (you looked away or blinked!)
      const distBefore = Math.hypot(p.x - m.x, p.z - m.z);

      // PSYCHOLOGICAL TERROR: The moment you break eye contact or blink, Gary often VANISHES
      // instead of trudging predictably down the same straight hallway!
      if (
        m.wasObservedLastFrame &&
        m.relocateCooldown <= 0 &&
        this.phoneActiveTimer <= 0 &&
        distBefore > 2.25
      ) {
        const vanishChance = p.blinkTimer > 0 ? 0.72 : REMIX.gary.vanishChance;
        if (this.rand() < vanishChance) {
          m.relocateCooldown = 5.5 + this.rand() * 3.5;
          m.flankSign = this.rand() < 0.5 ? -1 : 1;

          if (this.rand() < 0.48) {
            // Variant B: Disappear completely into darkness for 1.35..2.35s so player scans an EMPTY corridor in dread!
            events.push({ type: 'gary_vanish', x: m.x, z: m.z });
            m.vanishTimer = 1.35 + this.rand() * 1.0;
            m.speed = 0;
            m.path = [];
            m.wasObservedLastFrame = false;
            return;
          } else {
            // Variant A: Immediately relocate unseen into a blind-spot aisle or behind player's back!
            const spot = this.findBlindSpotRelocationPoint(m.x, m.z, 3.8, 9.2);
            if (spot) {
              events.push({ type: 'gary_vanish', x: m.x, z: m.z });
              m.x = spot.x;
              m.z = spot.z;
              m.yaw = Math.atan2(p.x - m.x, p.z - m.z);
              m.garyPose = GARY_POSES[Math.floor(this.rand() * GARY_POSES.length)];
              m.wasRelocated = true;
              m.path = [];
              m.pathIndex = 0;
              if (this.rand() < 0.65) {
                const newDist = Math.hypot(p.x - m.x, p.z - m.z);
                events.push({
                  type: 'gary_shift',
                  x: m.x,
                  z: m.z,
                  label: newDist < 6.0 ? 'whisper' : 'clatter',
                });
              }
              m.wasObservedLastFrame = false;
              return;
            }
          }
        }
      }

      // Active unseen flanking stalk: curves around shelves laterally when at medium range instead of predictable straight lines!
      m.garyState = 'STALK';
      p.composure = Math.min(1.0, p.composure + dt * 0.24);

      let goalX = p.x;
      let goalZ = p.z;
      if (this.phoneActiveTimer > 0 && distBefore > 4.5) {
        goalX = this.layout.deskPhone.interactPos.x;
        goalZ = this.layout.deskPhone.interactPos.z;
        if (!this.phoneDecoyAwarded && Math.hypot(goalX - m.x, goalZ - m.z) < 2.8) {
          this.phoneDecoyAwarded = true;
          this.stats.score += 300;
          this.stats.successfulDecoys++;
          events.push({ type: 'decoy_bonus', points: 300, label: 'HOLD-MUSIC HYPNOSIS +300' });
        }
      } else if (distBefore > 4.4 && p.blinkTimer <= 0) {
        // Lateral flanking target: offsets perpendicular to player-to-Gary line so he cuts through side aisles!
        const nx = (p.x - m.x) / Math.max(0.1, distBefore);
        const nz = (p.z - m.z) / Math.max(0.1, distBefore);
        const perpX = -nz * m.flankSign;
        const perpZ = nx * m.flankSign;
        const flankX = p.x + perpX * 3.1 - nx * 1.4;
        const flankZ = p.z + perpZ * 3.1 - nz * 1.4;
        const flankCell = this.nav.findNearestWalkable(flankX, flankZ);
        if (flankCell) {
          const fw = this.nav.cellToWorld(flankCell.c, flankCell.r);
          goalX = fw.x;
          goalZ = fw.z;
        }
      }

      this.repathTimer -= dt;
      if (this.repathTimer <= 0 || m.path.length === 0) {
        this.repathTimer = 0.34;
        m.path = this.nav.findPath(m.x, m.z, goalX, goalZ);
        m.pathIndex = 0;
      }

      const prevX = m.x;
      const prevZ = m.z;
      const stalkSpeed = p.blinkTimer > 0 ? REMIX.gary.blinkSpeed : REMIX.gary.stalkSpeed;
      this.advanceMonsterAlongPath(stalkSpeed, dt);

      // Subtle, restrained skeletal scraping / bone shift audio (spaced cleanly, ZERO loud footstep spam!)
      const moved = Math.hypot(m.x - prevX, m.z - prevZ);
      this.monsterFootstepDist += moved;
      if (this.monsterFootstepDist >= 2.75 && this.monsterStepCooldown <= 0) {
        this.monsterFootstepDist = 0;
        this.monsterStepCooldown = 1.35 + this.rand() * 0.75;
        events.push({
          type: 'gary_shift',
          x: m.x,
          z: m.z,
          label: this.rand() < 0.62 ? 'scrape' : 'clatter',
        });
      }

      this.monsterStepAccum += moved;
      if (this.monsterStepAccum > 8.5 && m.politeExcuseTimer <= 0) {
        this.monsterStepAccum = 0;
        m.politeExcuseTimer = 11.5;
        events.push({ type: 'gary_excuse', x: m.x, z: m.z });
      }

      // Catch player only while moving unobserved / during blink!
      const d = Math.hypot(p.x - m.x, p.z - m.z);
      if (d <= m.catchDist && hasLineOfSight(m.x, m.z, p.x, p.z, this.colliders)) {
        this.killPlayer(this.stats.lastActionCause, events, true);
      }
    }

    m.wasObservedLastFrame = observed;
  }

  private advanceMonsterAlongPath(speed: number, dt: number): boolean {
    const m = this.monster;
    if (m.pathIndex >= m.path.length) {
      m.speed = 0;
      return true;
    }

    let remaining = speed * dt;
    m.speed = speed;

    while (remaining > 1e-5 && m.pathIndex < m.path.length) {
      const wp = m.path[m.pathIndex];
      const dx = wp.x - m.x;
      const dz = wp.z - m.z;
      const dist = Math.hypot(dx, dz);

      if (dist <= remaining + 0.08) {
        m.x = wp.x;
        m.z = wp.z;
        m.pathIndex++;
        remaining = Math.max(0, remaining - dist);
      } else {
        m.x += (dx / dist) * remaining;
        m.z += (dz / dist) * remaining;
        m.yaw = Math.atan2(dx, dz);
        remaining = 0;
      }
    }

    // Extra safety clamp against colliders
    const safe = resolveCircleCollisions({ x: m.x, z: m.z }, 0.36, this.colliders, 2);
    m.x = safe.x;
    m.z = safe.z;

    return m.pathIndex >= m.path.length;
  }

  private stepShutterAndWin(dt: number, events: SimEvent[]): void {
    if (!this.shutterOpen) return;
    this.shutterProgress = Math.min(1.0, this.shutterProgress + dt * 0.65);

    const ex = this.layout.exitShutter;
    if (
      this.shutterProgress > 0.55 &&
      Math.abs(this.player.x - ex.x) < ex.width * 0.5 &&
      this.player.z > ex.z - 1.1
    ) {
      this.mode = 'won';
      const escapeBonus = 1000;
      const speedBonus = Math.max(0, Math.round((300 - this.stats.elapsedSec) * 4));
      const zeroSmackBonus = this.stats.flashlightSmacks === 0 ? 500 : 0;
      this.stats.score += escapeBonus + speedBonus + zeroSmackBonus;
      events.push({
        type: 'player_escaped',
        points: escapeBonus + speedBonus + zeroSmackBonus,
      });
    }
  }

  private killPlayer(reason: string, events: SimEvent[], caughtByMonster = true): void {
    if (this.mode !== 'playing') return;
    this.mode = 'dead';
    this.stats.causeOfDeath = reason || 'Failed to Read the Warranty';
    this.stats.caughtByMonster = caughtByMonster;
    events.push({ type: 'player_caught', label: this.stats.causeOfDeath });
  }
}
