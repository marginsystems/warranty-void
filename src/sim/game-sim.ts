import { buildColliders, hasLineOfSight, LAYOUT, resolveCircleCollisions } from './layout.ts';
import { NavGrid } from './nav.ts';
import { stepProjectile } from './physics.ts';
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
  footstep: { radius: 5.5, priority: 1 },
  sprint: { radius: 13.0, priority: 2 },
  flashlight_smack: { radius: 14.0, priority: 3 },
  flag_pistol: { radius: 16.0, priority: 3 },
  confetti_shotgun: { radius: 18.0, priority: 4 },
  chicken_bounce: { radius: 15.0, priority: 4 },
  hold_music: { radius: 22.0, priority: 5 },
  grenade_clink: { radius: 7.5, priority: 2 },
  grenade_blast: { radius: 26.0, priority: 5 },
  involuntary_scream: { radius: 17.5, priority: 4 },
  fuse_install: { radius: 9.0, priority: 2 },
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
      flashlightBattery: 28.0,
      flashlightMaxBattery: 28.0,
      flashlightFlicker: 1.0,
      smackAnim: 0,
      smackCooldown: 0,
      equippedWeapon: 'flag_pistol',
      flagExtended: false,
      weaponAnim: 0,
      weaponCooldown: 0,
      hasChicken: true,
      grenadeAmmo: 2,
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
      catchDist: 1.08,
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
      p.weaponCooldown = 2.1;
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
        expiresAt: this.time + 15.0,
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
        vx: dirX * 11.2,
        vy: dirY * 8.0 + 3.2,
        vz: dirZ * 11.2,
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
      const fuseDelay = 35.0 + this.rand() * 13.0;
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

    // 5. Warranty Cards
    for (const c of this.warrantyCards) {
      if (c.collected) continue;
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      consider(d, 2.1, { kind: 'card', id: c.id, label: `[E] Read Warranty Card (${c.item})`, x: c.x, y: c.y, z: c.z });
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
      this.phoneActiveTimer = 14.0;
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
        this.stats.lastActionCause = 'Paused Mid-Shift to Read the Fine Print';
        events.push({ type: 'card_pickup', x: c.x, y: c.y, z: c.z, points: 75, label: c.text });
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
    this.stepShutterAndWin(clampedDt, events);

    return events;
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

    const maxSpeed = p.crouching ? 2.15 : p.sprinting ? 6.15 : 3.85;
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
        this.phoneCooldown = 16.0;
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
            this.monster.stunTimer = 12.0;
            this.monster.librarianState = 'STUNNED';
            this.monster.garyState = 'STUNNED';
            this.stats.score += 400;
            this.stats.successfulDecoys++;
            events.push({ type: 'decoy_bonus', points: 400, label: 'DUD GRENADE STUN +400' });
          }

          // Check if player forgot where it rolled!!
          const dp = Math.hypot(this.player.x - pr.x, this.player.z - pr.z);
          if (dp <= 4.6) {
            this.killPlayer('Forgotten Dud Grenade', events);
          }
        }
      }
    }
  }

  private stepConfettiZones(): void {
    this.confettiZones = this.confettiZones.filter((z) => z.expiresAt > this.time);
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

      // Iconic Librarian behavior: stops for 0.9s to raise finger & SHUSH every new loud noise!
      if (m.librarianState === 'PATROL' || (m.librarianState === 'INVESTIGATE_SPRINT' && noise.priority >= 3)) {
        m.librarianState = 'SHUSH';
        m.stateTimer = 0.9;
        m.shushProgress = 0;
        m.yaw = Math.atan2(noise.x - m.x, noise.z - m.z);
        events.push({ type: 'shush', x: m.x, z: m.z });
      } else if (m.librarianState === 'DISTRACTED' && noise.kind === 'hold_music') {
        // Stay dancing at phone
      }
    }
  }

  private stepMonster(dt: number, events: SimEvent[]): void {
    const m = this.monster;
    m.politeExcuseTimer = Math.max(0, m.politeExcuseTimer - dt);

    if (m.stunTimer > 0) {
      m.stunTimer = Math.max(0, m.stunTimer - dt);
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

  private stepLibrarian(dt: number, events: SimEvent[]): void {
    const m = this.monster;
    const p = this.player;

    // Check composure / involuntary contractor yelp if staring directly at Librarian up close
    const seeingLib = this.isPointObservedByPlayer(m.x, m.z, 7.0);
    const distToPlayer = Math.hypot(p.x - m.x, p.z - m.z);
    if (seeingLib && distToPlayer < 6.0) {
      p.composure = Math.max(0, p.composure - dt * 0.28);
      if (p.composure <= 0 && p.screamCooldown <= 0) {
        p.composure = 1.0;
        p.screamCooldown = 8.0;
        this.stats.screams++;
        this.stats.lastActionCause = 'Screamed Involuntarily in the Quiet Archive';
        events.push({ type: 'player_scream', x: p.x, z: p.z });
        this.emitNoise(p.x, p.z, 'involuntary_scream', events);
      }
    } else {
      p.composure = Math.min(1.0, p.composure + dt * 0.16);
    }

    // Check close-range lantern detection / player catch
    const closeSight = distToPlayer < 3.4 && hasLineOfSight(m.x, m.z, p.x, p.z, this.colliders);
    if (m.librarianState !== 'DISTRACTED' && m.librarianState !== 'SHUSH' && closeSight) {
      m.librarianState = 'CHASE';
      m.targetPos = { x: p.x, z: p.z };
      this.repathTimer -= dt;
      if (this.repathTimer <= 0) {
        this.repathTimer = 0.35;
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
          m.stateTimer = 6.2;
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
      m.shushProgress = Math.min(1, 1 - m.stateTimer / 0.9);
      if (m.stateTimer <= 0) {
        m.librarianState = 'INVESTIGATE_SPRINT';
        m.stateTimer = 8.0;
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

    if (m.librarianState === 'PATROL') {
      if (m.path.length === 0 || m.pathIndex >= m.path.length) {
        const wps = this.layout.patrolWaypoints;
        const wp = wps[m.patrolIndex % wps.length];
        m.patrolIndex = (m.patrolIndex + 1 + Math.floor(this.rand() * 3)) % wps.length;
        m.targetPos = { x: wp.x, z: wp.z };
        m.path = this.nav.findPath(m.x, m.z, wp.x, wp.z);
        m.pathIndex = 0;
      }
      this.advanceMonsterAlongPath(2.35, dt);
    } else if (m.librarianState === 'INVESTIGATE_SPRINT') {
      m.stateTimer -= dt;
      const reached = this.advanceMonsterAlongPath(4.95, dt);
      if (reached || m.stateTimer <= 0) {
        m.librarianState = 'PATROL';
        m.path = [];
      }
    } else if (m.librarianState === 'CHASE') {
      const reached = this.advanceMonsterAlongPath(5.35, dt);
      if (!closeSight && (reached || distToPlayer > 7.5)) {
        m.librarianState = 'PATROL';
        m.path = [];
      }
    }

    // Check catch!
    const postDist = Math.hypot(p.x - m.x, p.z - m.z);
    if (postDist <= m.catchDist && hasLineOfSight(m.x, m.z, p.x, p.z, this.colliders)) {
      this.killPlayer(this.stats.lastActionCause, events);
    }
  }

  private stepGary(dt: number, events: SimEvent[]): void {
    const m = this.monster;
    const p = this.player;

    // Involuntary Blink Countdown
    if (p.blinkTimer > 0) {
      p.blinkTimer = Math.max(0, p.blinkTimer - dt);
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

      // Pick a hilarious new frozen pose whenever you catch him!
      if (!m.wasObservedLastFrame) {
        const poseIdx = Math.floor(this.rand() * GARY_POSES.length);
        m.garyPose = GARY_POSES[poseIdx];
        // Face slightly awkwardly toward the player
        m.yaw = Math.atan2(p.x - m.x, p.z - m.z);
        events.push({ type: 'gary_freeze', x: m.x, z: m.z, label: m.garyPose });
      }

      // Staring at Gary drains Composure until involuntary blink!
      const dist = Math.hypot(p.x - m.x, p.z - m.z);
      const drainRate = dist < 5.0 ? 0.34 : 0.22;
      p.composure = Math.max(0, p.composure - dt * drainRate);
      if (p.composure <= 0) {
        p.blinkTimer = 0.45;
        p.composure = 1.0;
        this.stats.lastActionCause = "Blinked While Admiring Gary's Jazz Hands";
        events.push({ type: 'player_blink' });
      }
    } else {
      // Unobserved (or player blinking!) -> Gary STALKS rapidly along A* path!
      m.garyState = 'STALK';
      p.composure = Math.min(1.0, p.composure + dt * 0.25);

      // If hold music is active and Gary isn't right next to player, lure him gently toward the phone!
      let goalX = p.x;
      let goalZ = p.z;
      if (this.phoneActiveTimer > 0 && Math.hypot(p.x - m.x, p.z - m.z) > 4.5) {
        goalX = this.layout.deskPhone.interactPos.x;
        goalZ = this.layout.deskPhone.interactPos.z;
        if (!this.phoneDecoyAwarded && Math.hypot(goalX - m.x, goalZ - m.z) < 2.8) {
          this.phoneDecoyAwarded = true;
          this.stats.score += 300;
          this.stats.successfulDecoys++;
          events.push({ type: 'decoy_bonus', points: 300, label: 'HOLD-MUSIC HYPNOSIS +300' });
        }
      }

      this.repathTimer -= dt;
      if (this.repathTimer <= 0 || m.path.length === 0) {
        this.repathTimer = 0.28;
        m.path = this.nav.findPath(m.x, m.z, goalX, goalZ);
        m.pathIndex = 0;
      }

      const prevX = m.x;
      const prevZ = m.z;
      this.advanceMonsterAlongPath(5.4, dt);

      // Subtle polite "excuse me..." whisper when Gary brushes past shelves while sneaking!
      const moved = Math.hypot(m.x - prevX, m.z - prevZ);
      this.monsterStepAccum += moved;
      if (this.monsterStepAccum > 5.5 && m.politeExcuseTimer <= 0) {
        this.monsterStepAccum = 0;
        m.politeExcuseTimer = 7.0;
        events.push({ type: 'gary_excuse', x: m.x, z: m.z });
      }

      // Catch player only while moving unobserved / during blink!
      const d = Math.hypot(p.x - m.x, p.z - m.z);
      if (d <= m.catchDist && hasLineOfSight(m.x, m.z, p.x, p.z, this.colliders)) {
        this.killPlayer(this.stats.lastActionCause, events);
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

  private killPlayer(reason: string, events: SimEvent[]): void {
    if (this.mode !== 'playing') return;
    this.mode = 'dead';
    this.stats.causeOfDeath = reason || 'Failed to Read the Warranty';
    events.push({ type: 'player_caught', label: this.stats.causeOfDeath });
  }
}
