export type MonsterKind = 'librarian' | 'gary';

export type WeaponId = 'flag_pistol' | 'confetti_shotgun' | 'rubber_chicken' | 'dud_grenade';

export type GameModeState = 'title' | 'playing' | 'paused' | 'won' | 'dead';

export type NoiseKind =
  | 'footstep'
  | 'sprint'
  | 'flashlight_smack'
  | 'flag_pistol'
  | 'confetti_shotgun'
  | 'chicken_bounce'
  | 'hold_music'
  | 'grenade_clink'
  | 'grenade_blast'
  | 'involuntary_scream'
  | 'fuse_install';

export interface Vec2 {
  x: number;
  z: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface AABB2D {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  blocksSight: boolean;
}

export interface NoiseEvent {
  id: number;
  x: number;
  z: number;
  radius: number;
  priority: number;
  kind: NoiseKind;
  time: number;
}

export type LibrarianState = 'PATROL' | 'SHUSH' | 'INVESTIGATE_SPRINT' | 'CHASE' | 'DISTRACTED' | 'STUNNED';

export type GaryPose =
  | 'TIPTOE_SNEAK'
  | 'JAZZ_HANDS'
  | 'REACHING_SHELF'
  | 'MID_STRIDE'
  | 'POLITE_WAVE';

export type GaryState = 'STALK' | 'FROZEN_POSE' | 'STUNNED';

export interface MonsterSimState {
  kind: MonsterKind;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  librarianState: LibrarianState;
  garyState: GaryState;
  garyPose: GaryPose;
  stateTimer: number;
  stunTimer: number;
  shushProgress: number; // 0..1 during SHUSH windup
  distractKind: 'confetti' | 'hold_music' | null;
  distractPos: Vec2 | null;
  targetPos: Vec2 | null;
  path: Vec2[];
  pathIndex: number;
  patrolIndex: number;
  observedByPlayer: boolean;
  wasObservedLastFrame: boolean;
  politeExcuseTimer: number;
  catchDist: number;
  lurkPauseTimer: number;
  twitchImpulse: number; // 0..1 violent head-snap impulse decaying
  twitchSign: number; // -1 or +1
  spotCooldown: number;
  vanishTimer: number; // >0 means Gary temporarily vanished unseen into the dark
  relocateCooldown: number; // cooldown between blind-spot vanishes / relocations
  wasRelocated: boolean; // true after an unseen blind-spot relocate until player spots him
  flankSign: number; // -1 or +1 lateral curve bias when stalking on foot
}

export interface ProjectileBody {
  id: number;
  kind: 'rubber_chicken' | 'dud_grenade';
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
  radius: number;
  bounces: number;
  settled: boolean;
  pickedUp: boolean;
  fuseTimer: number; // Dud grenade random 35-48s timer
  detonated: boolean;
  tickedLastSecond: number;
}

export interface ConfettiZone {
  id: number;
  x: number;
  z: number;
  expiresAt: number;
}

export interface FuseItemState {
  id: string;
  label: string;
  x: number;
  y: number;
  z: number;
  collected: boolean;
}

export interface WarrantyCardState {
  id: string;
  item: string;
  text: string;
  x: number;
  y: number;
  z: number;
  collected: boolean;
}

export interface LayoutData {
  room: { width: number; depth: number; height: number };
  playerSpawn: { x: number; z: number; yaw: number };
  monsterSpawns: Record<MonsterKind, { x: number; z: number }>;
  exitShutter: { x: number; z: number; width: number; height: number };
  breakerPanel: { x: number; y: number; z: number; interactPos: Vec2 };
  deskPhone: { x: number; y: number; z: number; interactPos: Vec2 };
  walls: Array<{ id: string; x: number; z: number; sx: number; sz: number; h: number }>;
  obstacles: Array<{ id: string; kind: string; x: number; z: number; sx: number; sz: number; h: number; rotY: number }>;
  lamps: Array<{ id: string; x: number; y: number; z: number; tableY: number; color: [number, number, number]; energy: number }>;
  fuses: Array<{ id: string; label: string; x: number; y: number; z: number }>;
  warrantyCards: Array<{ id: string; item: string; text: string; x: number; y: number; z: number }>;
  patrolWaypoints: Array<{ id: string; x: number; z: number }>;
}

export interface ArchiveManifest {
  lightmapScale: number;
  lightmaps: Record<string, string>;
  meshAtlasMap: Record<string, string>;
  lampBulbs: Array<{ id: string; pos: [number, number, number]; color: [number, number, number]; energy: number }>;
}

export interface GameStats {
  score: number;
  elapsedSec: number;
  fusesCollected: number;
  fusesInstalled: number;
  cardsCollected: number;
  flashlightSmacks: number;
  weaponsFired: number;
  successfulDecoys: number;
  screams: number;
  lastActionCause: string;
  causeOfDeath: string;
  caughtByMonster: boolean;
}

export interface SimEvent {
  type:
    | 'noise'
    | 'shush'
    | 'gary_freeze'
    | 'gary_vanish'
    | 'gary_ambush_reveal'
    | 'gary_shift'
    | 'gary_excuse'
    | 'monster_step'
    | 'monster_neck_crack'
    | 'monster_spot'
    | 'blackout_surge'
    | 'hallway_fakeout'
    | 'lightning_flash'
    | 'chicken_bounce'
    | 'grenade_clink'
    | 'grenade_tick'
    | 'grenade_blast'
    | 'flashlight_die'
    | 'flashlight_smack'
    | 'phone_start'
    | 'phone_end'
    | 'fuse_pickup'
    | 'fuse_install'
    | 'shutter_open'
    | 'card_pickup'
    | 'decoy_bonus'
    | 'player_blink'
    | 'player_scream'
    | 'player_caught'
    | 'player_escaped';
  x?: number;
  y?: number;
  z?: number;
  radius?: number;
  points?: number;
  label?: string;
  cardId?: string;
  kind?: NoiseKind;
  sprinting?: boolean;
}
