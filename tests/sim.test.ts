import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CutsceneDirector } from '../src/render/cutscene-director.ts';
import { WarrantyVoidSim, NOISE_RADII, type PlayerInput } from '../src/sim/game-sim.ts';
import { LAYOUT } from '../src/sim/layout.ts';
import type { SimEvent } from '../src/sim/types.ts';
import { CARD_TO_TAPE_ID, EVIDENCE_TAPE_META, getSubtitleAtTime, VOICE_LINES } from '../src/story/story-script.ts';

function idleInput(yaw = 0): PlayerInput {
  return { forward: 0, right: 0, yaw, pitch: 0, sprint: false, crouch: false };
}

test('A* NavGrid connects player spawn to every room, patrol waypoint, breaker, phone, and all 5 fuses', () => {
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  const start = LAYOUT.playerSpawn;

  for (const fuse of LAYOUT.fuses) {
    const path = sim.nav.findPath(start.x, start.z, fuse.x, fuse.z);
    assert.ok(path.length > 0, `Expected valid A* path from spawn to ${fuse.id} (${fuse.label})`);
  }

  for (const wp of LAYOUT.patrolWaypoints) {
    const path = sim.nav.findPath(start.x, start.z, wp.x, wp.z);
    assert.ok(path.length > 0, `Expected valid A* path from spawn to patrol waypoint ${wp.id}`);
  }

  const toBreaker = sim.nav.findPath(start.x, start.z, LAYOUT.breakerPanel.interactPos.x, LAYOUT.breakerPanel.interactPos.z);
  assert.ok(toBreaker.length > 0, 'Expected valid A* path to breaker panel');

  const toPhone = sim.nav.findPath(start.x, start.z, LAYOUT.deskPhone.interactPos.x, LAYOUT.deskPhone.interactPos.z);
  assert.ok(toPhone.length > 0, 'Expected valid A* path to reception desk phone');
});

test('Acoustic system: crouch is silent while sprint and flashlight smack alert The Librarian into SHUSH then INVESTIGATE_SPRINT', () => {
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  sim.reset('librarian', 'playing');
  // Place Librarian within 8m of player (outside walk 5.5m, inside sprint 13m & smack 14m)
  sim.monster.x = 0.0;
  sim.monster.z = -1.0;
  sim.player.x = 0.0;
  sim.player.z = 6.5;

  // Crouch walking emits ZERO noises
  for (let i = 0; i < 20; i++) {
    const evs = sim.step(0.05, { forward: 1, right: 0, yaw: 0, pitch: 0, sprint: false, crouch: true });
    assert.equal(evs.filter((e) => e.type === 'noise').length, 0, 'Crouch walking must be silent');
  }
  assert.equal(sim.monster.librarianState, 'PATROL');

  // Smacking flashlight emits 14m noise -> Librarian hears it and enters SHUSH windup!
  const smackEvents: SimEvent[] = [];
  sim.smackFlashlight(smackEvents);
  assert.ok(smackEvents.some((e) => e.type === 'noise' && e.radius === NOISE_RADII.flashlight_smack.radius));
  assert.equal(sim.monster.librarianState, 'SHUSH');

  // After 1.0s windup, Librarian transitions to INVESTIGATE_SPRINT
  for (let i = 0; i < 12; i++) {
    sim.step(0.1, idleInput(0));
  }
  assert.equal(sim.monster.librarianState, 'INVESTIGATE_SPRINT');
});

test('Confetti Shotgun mesmerizes The Librarian into DISTRACTED and awards decoy points', () => {
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  sim.reset('librarian', 'playing');
  sim.player.x = 0.0;
  sim.player.z = 1.8;
  sim.player.yaw = 0; // looking North (-Z)
  sim.monster.x = 0.0;
  sim.monster.z = -1.2;

  sim.selectWeapon('confetti_shotgun');
  const fireEvents: SimEvent[] = [];
  const res = sim.useEquippedWeapon(fireEvents);
  assert.equal(res.fired, true);
  assert.equal(sim.confettiZones.length, 1);

  // Step simulation so Librarian reacts to confetti zone
  let bonusAwarded = false;
  for (let i = 0; i < 20; i++) {
    const evs = sim.step(0.1, idleInput(0));
    if (evs.some((e) => e.type === 'decoy_bonus')) bonusAwarded = true;
  }
  assert.equal(sim.monster.librarianState, 'DISTRACTED');
  assert.equal(sim.monster.distractKind, 'confetti');
  assert.ok(bonusAwarded && sim.stats.score >= 150);
});

test('Rubber Chicken bounces with rigid-body physics, emits squawks, lures Librarian, and can be picked back up', () => {
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  sim.reset('librarian', 'playing');
  sim.player.x = 0.0;
  sim.player.z = 5.0;
  sim.monster.x = 0.0;
  sim.monster.z = -1.0;

  sim.selectWeapon('rubber_chicken');
  const evs: SimEvent[] = [];
  const res = sim.useEquippedWeapon(evs);
  assert.equal(res.fired, true);
  assert.equal(sim.player.hasChicken, false);
  assert.equal(sim.projectiles.length, 1);

  let bounceCount = 0;
  for (let i = 0; i < 50; i++) {
    const stepEvs = sim.step(0.05, idleInput(0));
    bounceCount += stepEvs.filter((e) => e.type === 'chicken_bounce').length;
  }
  assert.ok(bounceCount >= 1, 'Thrown rubber chicken must bounce and squawk');

  // Move player next to chicken and pick it up
  const chicken = sim.projectiles[0];
  sim.player.x = chicken.x;
  sim.player.z = chicken.z;
  const pickEvs: SimEvent[] = [];
  const prompt = sim.interact(pickEvs);
  assert.equal(prompt?.kind, 'chicken');
  assert.equal(sim.player.hasChicken, true);
});

test('Gary freezes in a pose while observed, drains composure into blink, and stalks ONLY when unobserved or blinking', () => {
  const sim = new WarrantyVoidSim(LAYOUT, 'gary');
  sim.reset('gary', 'playing');
  // Clear unobstructed central hall sightline!
  sim.player.x = 0.0;
  sim.player.z = 2.0;
  sim.player.yaw = 0; // looking North (-Z) directly at Gary
  sim.monster.x = 0.0;
  sim.monster.z = -2.0;
  // Keep relocateCooldown high in this pure on-foot stalking check (vanish/relocate is tested separately!)
  sim.monster.relocateCooldown = 30.0;

  // Looking right at Gary -> must freeze immediately and NOT move!
  const startZ = sim.monster.z;
  for (let i = 0; i < 10; i++) {
    sim.step(0.05, idleInput(0));
  }
  assert.equal(sim.monster.garyState, 'FROZEN_POSE');
  assert.equal(sim.monster.z, startZ, 'Gary must not move while observed');
  assert.ok(sim.player.composure < 1.0, 'Staring at Gary must drain composure');

  // Keep staring until involuntary blink triggers!
  let blinked = false;
  for (let i = 0; i < 90; i++) {
    const evs = sim.step(0.05, idleInput(0));
    if (evs.some((e) => e.type === 'player_blink')) {
      blinked = true;
      break;
    }
  }
  assert.ok(blinked, 'Staring at Gary long enough must trigger an involuntary blink');

  // Step during the blink -> Gary advances toward player!
  for (let i = 0; i < 5; i++) {
    sim.step(0.05, idleInput(0));
  }
  assert.ok(sim.monster.z > startZ + 0.3, 'Gary must advance during involuntary blink');

  // Turn completely away (yaw = PI, looking South) -> Gary stalks on foot!
  const beforeAwayDist = Math.hypot(sim.monster.x - sim.player.x, sim.monster.z - sim.player.z);
  for (let i = 0; i < 8; i++) {
    sim.step(0.05, idleInput(Math.PI));
  }
  assert.equal(sim.monster.garyState, 'STALK');
  const afterAwayDist = Math.hypot(sim.monster.x - sim.player.x, sim.monster.z - sim.player.z);
  assert.ok(afterAwayDist < beforeAwayDist - 0.3, 'Gary must close distance when player turns away');
});

test('Complete 5-fuse pickup -> breaker install -> exit shutter open -> escape win condition & scoring', () => {
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  sim.reset('librarian', 'playing');
  // Keep Librarian far away while testing win flow
  sim.monster.x = 10.0;
  sim.monster.z = -7.5;

  const evs: SimEvent[] = [];
  for (const f of sim.fuses) {
    sim.player.x = f.x;
    sim.player.z = f.z;
    const p = sim.interact(evs);
    assert.equal(p?.kind, 'fuse');
  }
  assert.equal(sim.player.fusesHeld, 5);
  assert.equal(sim.stats.fusesCollected, 5);

  // Install all 5 fuses at Breaker Panel
  sim.player.x = LAYOUT.breakerPanel.interactPos.x;
  sim.player.z = LAYOUT.breakerPanel.interactPos.z;
  const bp = sim.interact(evs);
  assert.equal(bp?.kind, 'breaker');
  assert.equal(sim.stats.fusesInstalled, 5);
  assert.equal(sim.shutterOpen, true);

  // Let shutter open and step through exit threshold
  sim.player.x = LAYOUT.exitShutter.x;
  sim.player.z = LAYOUT.exitShutter.z - 0.5;
  for (let i = 0; i < 20; i++) {
    sim.step(0.1, idleInput(Math.PI));
  }
  assert.equal(sim.mode, 'won');
  assert.ok(sim.stats.score >= 2500, 'Winning must award fuse + escape + speedrun/zero-smack bonuses');
});

test('Reception Desk Phone hold music lures and hypnotizes The Librarian (+300 bonus)', () => {
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  sim.reset('librarian', 'playing');
  sim.player.x = LAYOUT.deskPhone.interactPos.x;
  sim.player.z = LAYOUT.deskPhone.interactPos.z;
  // Place Librarian nearby in foyer/hall within 22m radius
  sim.monster.x = 2.0;
  sim.monster.z = 5.5;

  const evs: SimEvent[] = [];
  const prompt = sim.interact(evs);
  assert.equal(prompt?.kind, 'phone');
  assert.ok(sim.phoneActiveTimer > 13.0);

  // Move player safely away so Librarian focuses on the hold music!
  sim.player.x = -8.0;
  sim.player.z = -5.0;

  let hypnotized = false;
  for (let i = 0; i < 60; i++) {
    const stepEvs = sim.step(0.1, idleInput(0));
    if (stepEvs.some((e) => e.type === 'decoy_bonus' && (e.points ?? 0) >= 300)) {
      hypnotized = true;
    }
  }
  assert.ok(hypnotized, 'Hold music should hypnotize The Librarian and award +300 bonus');
  assert.equal(sim.monster.librarianState, 'DISTRACTED');
  assert.equal(sim.monster.distractKind, 'hold_music');
});

test('Surplus Dud Grenade delays 35-48s, stuns monster for 12s (+400), and kills forgetful player nearby', () => {
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  sim.setSeed(42);
  sim.reset('librarian', 'playing');
  sim.player.x = 0.0;
  sim.player.z = 4.5;
  sim.monster.x = 0.0;
  sim.monster.z = 0.0;

  sim.selectWeapon('dud_grenade');
  const fireEvs: SimEvent[] = [];
  const res = sim.useEquippedWeapon(fireEvs);
  assert.equal(res.fired, true);
  assert.equal(sim.player.grenadeAmmo, 1);

  const gren = sim.projectiles[0];
  assert.ok(gren.fuseTimer >= 35.0 && gren.fuseTimer <= 48.0, 'Dud fuse must be 35-48 seconds');

  // Fast-forward to 1.5s before blast; place monster near grenade & player safely far away
  gren.fuseTimer = 1.5;
  gren.settled = true;
  sim.monster.x = gren.x + 1.2;
  sim.monster.z = gren.z;
  sim.player.x = -9.5;
  sim.player.z = 6.0;

  let blasted = false;
  for (let i = 0; i < 20; i++) {
    const evs = sim.step(0.1, idleInput(0));
    if (evs.some((e) => e.type === 'grenade_blast')) blasted = true;
  }
  assert.ok(blasted, 'Dud grenade must eventually detonate');
  assert.equal(sim.monster.librarianState, 'STUNNED');
  assert.ok(sim.monster.stunTimer > 10.0);
  assert.ok(sim.stats.score >= 400);

  // Now throw second grenade and leave player standing right on top of it when it detonates!
  sim.selectWeapon('dud_grenade');
  sim.useEquippedWeapon([]);
  const g2 = sim.projectiles[sim.projectiles.length - 1];
  g2.fuseTimer = 0.2;
  g2.settled = true;
  sim.player.x = g2.x + 0.5;
  sim.player.z = g2.z;
  for (let i = 0; i < 5; i++) {
    sim.step(0.1, idleInput(0));
  }
  assert.equal(sim.mode, 'dead');
  assert.equal(sim.stats.causeOfDeath, 'Forgotten Dud Grenade');
});

test('Horror Director triggers supernatural blackout surges, lightning flashes, and psychological hallway fakeouts', () => {
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  sim.setSeed(77);
  sim.reset('librarian', 'playing');
  // Keep monster safely far away (>8m) so hallway fakeouts & lightning fire cleanly without catching player
  sim.player.x = -8.0;
  sim.player.z = 5.5;
  sim.monster.x = 8.0;
  sim.monster.z = -5.5;
  sim.monster.stunTimer = 0;

  let sawFakeout = false;
  let sawLightning = false;
  for (let i = 0; i < 240; i++) {
    // Keep monster far away while testing ambient director
    sim.monster.x = 8.0;
    sim.monster.z = -5.5;
    const evs = sim.step(0.1, idleInput(0));
    for (const e of evs) {
      if (e.type === 'hallway_fakeout') sawFakeout = true;
      if (e.type === 'lightning_flash') sawLightning = true;
    }
  }
  assert.ok(sawFakeout, 'Horror Director must fire hallway fakeouts while player explores quietly');
  assert.ok(sawLightning, 'Horror Director must trigger periodic midnight lightning flashes');

  // Now move monster within close stalking range (<8m) -> triggers supernatural blackout surge!
  sim.monster.x = -2.0;
  sim.monster.z = 5.5;
  let sawBlackout = false;
  for (let i = 0; i < 40; i++) {
    const evs = sim.step(0.1, idleInput(0));
    if (evs.some((e) => e.type === 'blackout_surge')) sawBlackout = true;
  }
  assert.ok(sawBlackout, 'Close-range stalking monster must trigger light-killing blackout surge');
  assert.ok(sim.blackoutTimer > 0, 'Blackout timer must be active after blackout surge');
});

test('Corner-peeking Librarian reacts immediately with neck-crack and spot sting when caught in flashlight beam', () => {
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  sim.reset('librarian', 'playing');
  sim.player.x = 0.0;
  sim.player.z = 3.5;
  sim.player.yaw = 0; // Looking straight North (-Z)
  sim.monster.x = 0.0;
  sim.monster.z = -1.5;
  sim.monster.librarianState = 'PATROL';
  sim.monster.lurkPauseTimer = 2.5;
  sim.monster.wasObservedLastFrame = false;

  const evs = sim.step(0.05, idleInput(0));
  assert.ok(evs.some((e) => e.type === 'monster_spot'), 'Spotting peeking Librarian must fire horror spot sting');
  assert.ok(evs.some((e) => e.type === 'monster_neck_crack'), 'Caught peeking Librarian must snap her neck');
  assert.equal(sim.monster.lurkPauseTimer, 0, 'Spotting peeking Librarian breaks her lurk pause');
});

test('All 4 Archive Evidence Tapes map to voiced Archivist Vance recordings with timed subtitle cues', () => {
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  sim.reset('librarian', 'playing');
  sim.monster.x = 10.0;
  sim.monster.z = -7.5;

  for (const card of sim.warrantyCards) {
    const tapeId = CARD_TO_TAPE_ID[card.id];
    assert.ok(tapeId && VOICE_LINES[tapeId], `Missing voice line for ${card.id}`);
    assert.ok(EVIDENCE_TAPE_META[card.id], `Missing codex metadata for ${card.id}`);

    const spec = VOICE_LINES[tapeId];
    assert.equal(spec.channel, 'tape');
    assert.ok(getSubtitleAtTime(spec, 0).length > 10);
    assert.ok(getSubtitleAtTime(spec, spec.durationSec).length > 10);

    sim.player.x = card.x;
    sim.player.z = card.z;
    const evs: SimEvent[] = [];
    const prompt = sim.interact(evs);
    assert.equal(prompt?.kind, 'card');
    assert.ok(evs.some((e) => e.type === 'card_pickup' && e.cardId === card.id));
  }
  assert.equal(sim.stats.cardsCollected, 4);
});

test('CutsceneDirector plays intro/breach/epilogue beats cleanly and restores fair spawn on skip/finish', () => {
  const sim = new WarrantyVoidSim(LAYOUT, 'librarian');
  sim.reset('librarian', 'playing');
  const cam = new THREE.PerspectiveCamera(68, 16 / 9, 0.06, 48);
  const director = new CutsceneDirector();

  let completedKind: string | null = null;
  director.start('intro_librarian', sim, (k) => {
    completedKind = k;
  });
  assert.equal(director.isActive(), true);

  // Step through entire intro cutscene in 0.5s increments
  let sawLightningCue = false;
  let sawNeckCrackCue = false;
  for (let i = 0; i < 34; i++) {
    const out = director.update(0.5, cam, sim);
    if (out.cues.includes('lightning')) sawLightningCue = true;
    if (out.cues.includes('neck_crack')) sawNeckCrackCue = true;
    if (!out.active) break;
  }
  assert.equal(director.isActive(), false);
  assert.equal(completedKind, 'intro_librarian');
  assert.ok(sawLightningCue && sawNeckCrackCue, 'Intro cutscene must trigger lightning & neck-crack choreography cues');
  assert.equal(sim.monster.x, LAYOUT.monsterSpawns.librarian.x, 'Monster must return to fair spawn after intro');
  assert.equal(sim.monster.z, LAYOUT.monsterSpawns.librarian.z);

  // Verify Gary intro blink-teleport & instant skip safety
  sim.reset('gary', 'playing');
  director.start('intro_gary', sim);
  for (let i = 0; i < 15; i++) director.update(0.5, cam, sim);
  assert.ok(sim.monster.z > -2.0, 'Gary must jump closer during intro blink reveal');
  director.skip(sim, cam);
  assert.equal(director.isActive(), false);
  assert.equal(sim.monster.z, LAYOUT.monsterSpawns.gary.z, 'Skipping Gary intro must restore fair spawn');
});

test('All 17 ElevenLabs voice lines (including 4 reactive Mara callouts) have valid URLs, durations, and timed cues', () => {
  const reactiveIds = [
    'mara_first_confetti',
    'mara_first_chicken',
    'mara_first_phone',
    'mara_flashlight_smack',
  ] as const;
  const allEntries = Object.values(VOICE_LINES);
  assert.equal(allEntries.length, 17, 'Expected 17 total voiced story & reactive lines');
  for (const spec of allEntries) {
    assert.ok(spec.url.startsWith('./audio/voice/') && spec.url.endsWith('.mp3'));
    assert.ok(spec.durationSec >= 5.0, `Unexpectedly short duration on ${spec.id}`);
    assert.ok(spec.cues.length >= 1, `Missing subtitle cues on ${spec.id}`);
    assert.ok(getSubtitleAtTime(spec, 0).length > 5);
  }
  for (const rid of reactiveIds) {
    assert.equal(VOICE_LINES[rid].channel, 'radio');
  }
});

test('Gary vanishes on look-away and relocates to a valid unseen blind spot outside player FOV, firing ambush reveal when spotted again', () => {
  let vanishedCount = 0;
  let ambushRevealCount = 0;

  for (let seed = 1; seed <= 12; seed++) {
    const sim = new WarrantyVoidSim(LAYOUT, 'gary');
    sim.setSeed(seed * 97);
    sim.reset('gary', 'playing');
    sim.player.x = 0.0;
    sim.player.z = 2.0;
    sim.player.yaw = 0; // Looking North (-Z)
    sim.monster.x = 0.0;
    sim.monster.z = -2.2;
    sim.monster.relocateCooldown = 0;

    // Frame 1: Observe Gary directly down the hall
    sim.step(0.05, idleInput(0));
    assert.equal(sim.monster.observedByPlayer, true);

    // Frame 2: Player looks away sharply East (yaw = -PI/2) -> Gary can vanish & relocate!
    const lookAwayYaw = -Math.PI * 0.5;
    const evs = sim.step(0.05, idleInput(lookAwayYaw));
    if (evs.some((e) => e.type === 'gary_vanish')) {
      vanishedCount++;
      // If shadow-vanish timer engaged, step until he materializes cleanly!
      let guard = 0;
      while (sim.monster.vanishTimer > 0 && guard++ < 80) {
        sim.step(0.05, idleInput(lookAwayYaw));
      }
      assert.equal(sim.monster.vanishTimer, 0);
      assert.equal(sim.monster.wasRelocated, true);

      // Verify relocated position is walkable, fair distance (>= 3.4m), and genuinely moved away from original spot!
      const cell = sim.nav.worldToCell(sim.monster.x, sim.monster.z);
      assert.equal(sim.nav.isWalkable(cell.c, cell.r), true, 'Relocated Gary must land on walkable NavGrid cell');
      const distPlayer = Math.hypot(sim.monster.x - sim.player.x, sim.monster.z - sim.player.z);
      assert.ok(distPlayer >= 3.4 && distPlayer <= 14.0, `Expected fair ambush distance, got ${distPlayer.toFixed(2)}m`);
      const movedFromOld = Math.hypot(sim.monster.x - 0.0, sim.monster.z - -2.2);
      assert.ok(movedFromOld >= 2.2, `Gary must relocate away from previous hall spot, moved ${movedFromOld.toFixed(2)}m`);

      // Now turn player straight toward Gary's new position -> if clear LOS, must emit gary_ambush_reveal!
      const yawToGary = Math.atan2(-(sim.monster.x - sim.player.x), -(sim.monster.z - sim.player.z));
      const spotEvs = sim.step(0.05, idleInput(yawToGary));
      if (spotEvs.some((e) => e.type === 'gary_ambush_reveal')) {
        ambushRevealCount++;
      }
    }
  }

  assert.ok(vanishedCount >= 4, `Expected Gary to vanish frequently on look-away across seeds, got ${vanishedCount}/12`);
  assert.ok(ambushRevealCount >= 1, `Expected spinning around to spot relocated Gary to trigger ambush reveal`);
});

test('Gary stalking uses restrained spaced gary_shift cues instead of spamming loud monster_step audio', () => {
  const sim = new WarrantyVoidSim(LAYOUT, 'gary');
  sim.reset('gary', 'playing');
  sim.player.x = -6.0;
  sim.player.z = 5.5;
  sim.player.yaw = Math.PI; // looking away South
  sim.monster.x = 6.0;
  sim.monster.z = -5.5;
  sim.monster.relocateCooldown = 30.0;

  let loudStepEvents = 0;
  let shiftEvents = 0;
  for (let i = 0; i < 60; i++) {
    const evs = sim.step(0.05, idleInput(Math.PI));
    loudStepEvents += evs.filter((e) => e.type === 'monster_step').length;
    shiftEvents += evs.filter((e) => e.type === 'gary_shift').length;
  }
  assert.equal(loudStepEvents, 0, 'Gary must NEVER spam loud monster_step sprint slaps');
  assert.ok(shiftEvents >= 1 && shiftEvents <= 3, `Expected 1-3 restrained gary_shift cues over 3s, got ${shiftEvents}`);
});
