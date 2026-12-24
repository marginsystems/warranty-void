# Remix Warranty Void

Warranty Void is a first-person comedy horror game: on a night shift in a dark archive, the player finds five fuses, puts them into the breaker panel and runs out of the exit, with four broken weapons that only make noise. One of two monsters hunts them: the Librarian, who is blind and comes to every sound, or Gary, who only moves while nobody looks. It is built with TypeScript, Vite and Three.js.

## Start here

Node 22.12 or newer. No key, no Blender and no other download is needed.

```bash
npm ci
npm run dev       # http://localhost:5202
npm test
npm run build     # type check, then the finished game in dist/
```

To publish, follow `https://openwebarcade.com/games/warranty-void/remix.md`.

## Change the numbers

They are all in `src/remix.config.ts`, with the unit and a sensible range next to each. Change values, never delete keys. The most fun ones:

| Value | What a player notices | Range |
| --- | --- | --- |
| `player.walkSpeed`, `player.sprintSpeed`, `player.tiptoeSpeed` | How fast you are, in metres a second | 2 to 6, 5.6 to 10, 1 to 4 |
| `player.flashlightSeconds`, `player.grenades` | How long the light lasts, how many duds you carry | 10 to 120, 0 to 9 |
| `noise.walk`, `noise.sprint`, `noise.flashlightSmack`, `noise.confetti` and six more | How far each sound carries, in metres | 2 to 30 |
| `monster.catchDistance` | How close is too close | 0.8 to 2 |
| `librarian.patrolSpeed`, `librarian.searchSpeed`, `librarian.chaseSpeed` | How fast she limps, runs to a sound, runs after you | 1 to 4, 2 to 7, 3 to 8 |
| `librarian.sightDistance`, `librarian.shushSeconds`, `librarian.searchSeconds` | How near she notices you, your head start, how long she searches | 2 to 9, 0.4 to 3, 3 to 20 |
| `gary.stalkSpeed`, `gary.blinkSpeed`, `gary.blinkSeconds`, `gary.vanishChance` | How fast he comes, how long you blink, how often he is gone | 2 to 7, 3 to 12, 0.2 to 1.5, 0 to 1 |
| `librarian.chapterName`, `librarian.chapterText`, `librarian.hudName`, `librarian.reportName`, `librarian.shortName`, `librarian.startText`, `librarian.noiseText` | Her names and lines. `gary` has the same, without `noiseText` | short |
| `librarian.skinColor`, `librarian.dressColor`, `librarian.angryEyeColor`, `gary.boneColor`, `gary.eyeColor` | Colors of the two original monsters. A new model brings its own | hex |
| `weapons.confettiHoldSeconds`, `weapons.confettiReload`, `weapons.confettiColors`, `weapons.chickenThrowSpeed`, `weapons.chickenBounce` | How long she stares, how often you can shoot, the colors, how far the chicken flies and jumps | 2 to 20, 0.4 to 6, hex, 5 to 20, 0.2 to 0.9 |
| `weapons.grenadeMinSeconds`, `weapons.grenadeMaxSeconds`, `weapons.grenadeStunSeconds` | When the dud goes off, how long it knocks a monster out | 2 to 60, 2 to 90, 3 to 40 |
| `weapons.flagPistolName`, `weapons.flagPistolText` and the same for `confetti`, `chicken`, `grenade` | Names and jokes on the weapon card | short |
| `scares.blackoutSeconds`, `scares.blackoutPause`, `scares.fakeoutPause` | How long and how often the house plays tricks | 1 to 15, 5 to 120, 5 to 120 |
| `look.flashlightColor`, `look.flashlightPower`, `look.fogDensity`, `look.brightness` | Light, darkness, fog | hex, 10 to 120, 0.02 to 0.2, 0.8 to 2.5 |
| `title`, `loudText`, `volume` | Name on the title screen, the sound meter when you run, loudness | short, short, 0 to 1 |

`tests/sim.test.ts` checks the rules with today's numbers. If you change `player.grenades`, `noise.flashlightSmack`, `librarian.sightDistance`, `librarian.shushSeconds`, `gary.blinkSpeed`, `scares.blackoutSeconds` or a `weapons` time, a test may fail only because it expects the old number: put the new one there too.

## Change what things are

One unit is a metre, y is up, models face +z, y = 0 is the floor. The player's eyes are at 1.64 m.

| Thing | Look | Sound in `src/audio/archive-audio.ts` |
| --- | --- | --- |
| The Librarian and Gary | `load` in `src/render/monster-rig.ts` | `playLibrarianShush`, `playNeckCrack`, `playMonsterStep`, `playGaryShift`, `playGaryExcuseWhisper`, `playJumpscare` |
| Weapon in the hand | `buildFlagPistol`, `buildConfettiShotgun`, `buildRubberChicken`, `buildDudGrenade` in `src/render/viewmodels.ts` | `playFlagPistol`, `playConfettiShotgun`, `playChickenSquawk`, `playGrenadeBlast` |
| Chicken and grenade in flight | `createProjectileMesh` in `src/render/world-objects.ts`, about 0.2 m | the same |
| Flag, name badge, portrait, brass plates | `createWovenBangFlagPbr`, `createGaryNameTagTexture`, `createArchivePortraitTexture`, `createBrassPlaqueTexture` in `src/render/pbr-textures.ts`, drawn on a canvas | none |
| Fuses, breaker panel, exit, phone, tape decks | the constructor of `WorldDynamicObjects` in `src/render/world-objects.ts` | `playFuseChime`, `playShutterOpen`, `startHoldMusic` |

- **What the monster animation needs**: `animateLibrarian` and `animateGary` in `src/render/monster-rig.ts` turn parts that `load` finds by name. The Librarian: `Body` with `Head`, `ArmL`, `ShushArm` in it. Gary: `Torso` with `Head`, `ArmL`, `ArmR` in it, and `LegL`, `LegR` next to it. Inside those: `Jaw` in the head, `ArmL_Fore`, `ShushArm_Fore`, `ArmR_Fore`, `LegL_Lower`, `LegR_Lower`. A limb hangs down from its own origin. A missing part is skipped. A material named `Lib_EyeGlint` or `Gary_EyeGlint` glows.
- **A model of your own**: put a `.glb` with these names in `public/models/` and change the path in `load`. Plain meshes, no skeleton, 2 to 2.6 m tall, origin on the floor between the feet, facing +z, under 2 MB. The jumpscare and the cutscenes look at a head about 2.1 to 2.4 m high.
- **What they do**: `stepLibrarian` and `stepGary` in `src/sim/game-sim.ts`. The keys `librarian`, `gary` and `rubber_chicken` in the code stay; only looks, names and sounds change.

### Example: turn the monsters into cats

1. Make this new file. It builds both monsters: a ginger cat in the Librarian's dress and a grey one in an orange vest. For one cat only, change only that line in step 2.

```ts
// src/render/cat.ts
import * as THREE from 'three';
import { REMIX } from '../remix.config.ts';
import type { MonsterKind } from '../sim/types.ts';

const matte = (color: number, name = '') => new THREE.MeshStandardMaterial({ color, name, roughness: 0.85 });
const CREAM = matte(0xe8d6b8), PINK = matte(0xc4606c), TOOTH = matte(0xf4eedc), DARK = matte(0x12080a);
const ball = (r: number) => new THREE.SphereGeometry(r, 20, 14);
const limb = (r: number, length: number) => new THREE.CapsuleGeometry(r, length, 6, 12);

/** A joint: the animation finds it by its name and turns it around its own origin. */
function joint(to: THREE.Object3D, name: string, x: number, y: number, z: number): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  to.add(group);
  group.position.set(x, y, z);
  return group;
}

function add(to: THREE.Object3D, shape: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(shape, material);
  to.add(mesh);
  mesh.position.set(x, y, z);
  return mesh;
}

/** A cat on its hind legs, 2.6 m to the tips of its ears. Feet at y = 0, looks along +z. */
export function buildCat(kind: MonsterKind): THREE.Group {
  const gary = kind === 'gary';
  const fur = matte(gary ? 0x8d9099 : 0xc8752e), stripe = matte(gary ? 0x3c3f47 : 0x6b3512);
  const cloth = matte(gary ? 0xd9641a : REMIX.librarian.dressColor);
  const eyes = matte(0x111111, gary ? 'Gary_EyeGlint' : 'Lib_EyeGlint'); // Glow because of this name.
  const root = new THREE.Group();
  // Gary's upper body turns at the hips, the Librarian's whole body at the floor.
  const hip = gary ? 1.295 : 0;
  const body = joint(root, gary ? 'Torso' : 'Body', 0, hip, 0);
  // Outline from bottom to top, [radius, height]: a vest with a furry belly below it, or a long dress.
  const outline = gary ? [[0.01, -0.12], [0.18, -0.05], [0.2, 0.2], [0.2, 0.5], [0.18, 0.7], [0.08, 0.8]]
    : [[0.5, 0.06], [0.42, 0.5], [0.3, 1], [0.24, 1.35], [0.27, 1.7], [0.2, 1.98], [0.08, 2.08]];
  add(body, new THREE.LatheGeometry(outline.map(([r, y]) => new THREE.Vector2(r, y)), 28), cloth);
  if (gary) add(body, ball(0.215), fur, 0, 0.06, 0).scale.y = 0.9;
  else add(body, ball(0.19), CREAM, 0, 1.86, 0.12).scale.set(0.8, 1.1, 0.7);
  const tail = [[0, 0.95, -0.15], [0.3, 0.7, -0.5], [0.6, 0.95, -0.6], [0.52, 1.35, -0.55], [0.7, 1.7, -0.5]];
  const curve = new THREE.CatmullRomCurve3(tail.map(([x, y, z]) => new THREE.Vector3(x, y - hip, z)));
  add(body, new THREE.TubeGeometry(curve, 32, 0.06, 10), fur);

  for (const side of [1, -1]) { // 1 is the cat's own left
    const name = side > 0 ? 'ArmL' : gary ? 'ArmR' : 'ShushArm';
    const upper = joint(body, name, side * 0.23, 1.98 - hip, 0);
    add(upper, limb(0.08, 0.3), gary ? fur : cloth, side * 0.02, -0.19, 0);
    const fore = joint(upper, `${name}_Fore`, side * 0.03, -0.4, 0);
    add(fore, limb(0.064, 0.34), fur, 0, -0.2, 0);
    add(fore, ball(0.1), CREAM, 0, -0.44, 0.02);
    for (const x of [-0.055, 0, 0.055]) add(fore, new THREE.ConeGeometry(0.012, 0.07, 6), TOOTH, x, -0.55, 0.05).rotation.x = Math.PI;
    if (!gary) add(body, ball(0.14), CREAM, side * 0.18, 0.08, 0.42).scale.set(0.9, 0.55, 1.4);
    else {
      const leg = joint(root, side > 0 ? 'LegL' : 'LegR', side * 0.12, hip, 0);
      add(leg, limb(0.095, 0.5), fur, 0, -0.32, 0);
      const shin = joint(leg, `${leg.name}_Lower`, 0, -0.65, 0);
      add(shin, limb(0.065, 0.45), fur, 0, -0.29, 0);
      add(shin, ball(0.12), CREAM, 0, -0.575, 0.07).scale.set(0.9, 0.55, 1.5);
    }
  }

  // The origin of the head is the neck. The jumpscare looks 0.14 m above it, from 0.72 m in front.
  const head = joint(body, 'Head', 0, 2.13 - hip, 0.02);
  add(head, ball(0.25), fur, 0, 0.17, 0).scale.set(1.08, 0.92, 0.92);
  for (const x of [-0.08, 0, 0.08]) add(head, new THREE.BoxGeometry(0.026, 0.03, 0.17), stripe, x, 0.365, 0.09).rotation.x = 0.55;
  for (const side of [1, -1]) {
    add(head, new THREE.ConeGeometry(0.105, 0.24, 4), fur, side * 0.16, 0.41, 0).rotation.z = -side * 0.22;
    add(head, new THREE.ConeGeometry(0.06, 0.16, 4), PINK, side * 0.155, 0.39, 0.045).rotation.z = -side * 0.22;
    add(head, ball(0.052), eyes, side * 0.1, 0.205, 0.195);
    add(head, ball(0.03), DARK, side * 0.1, 0.205, 0.229).scale.set(0.4, 1.3, 0.7);
    add(head, ball(0.075), CREAM, side * 0.052, 0.085, 0.2);
    add(head, new THREE.ConeGeometry(0.014, 0.07, 8), TOOTH, side * 0.05, 0.01, 0.235).rotation.x = Math.PI;
    for (const tilt of [-0.18, 0, 0.18]) {
      add(head, new THREE.CylinderGeometry(0.003, 0.003, 0.26, 4), TOOTH, side * 0.22, 0.09 + tilt / 8, 0.22).rotation.z = Math.PI / 2 + side * tilt;
    }
  }
  add(head, ball(0.03), PINK, 0, 0.135, 0.265);
  const jaw = joint(head, 'Jaw', 0, 0.03, 0.08);
  add(jaw, ball(0.09), CREAM, 0, -0.005, 0.07).scale.set(1, 0.45, 1.1);
  add(jaw, ball(0.07), PINK, 0, 0.02, 0.075).scale.set(0.9, 0.35, 1.1);
  return root;
}
```

2. In `src/render/monster-rig.ts` add `import { buildCat } from './cat.ts';` at the top. In the method `load` delete the statement `const [libGltf, garyGltf] = await Promise.all([...]);`, and change `this.libRoot = libGltf.scene;` to `this.libRoot = buildCat('librarian');` and `this.garyRoot = garyGltf.scene;` to `this.garyRoot = buildCat('gary');`. The files `librarian.glb` and `gary.glb` in `public/models/` are then unused and may go. The fur colors are in the new file.

3. In `src/audio/archive-audio.ts` replace the whole methods `playLibrarianShush` and `playGaryExcuseWhisper` (keep the names, others call them) with:

```ts
  playLibrarianShush(relX: number, dist: number): void { this.meow(relX, dist, 0.85, 330); }
  playGaryExcuseWhisper(relX: number, dist: number): void { this.meow(relX, dist, 0.6, 480); }

  private meow(relX: number, dist: number, long: number, pitch: number): void {
    if (!this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime, { pan, atten } = this.panFromRel(relX, dist);
    const osc = this.ctx.createOscillator(), mouth = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain(), panner = this.ctx.createStereoPanner();
    osc.type = 'sawtooth';
    mouth.type = 'bandpass';
    // "mee" goes up, "ow" goes down, while the mouth opens and closes.
    for (const [when, tone, open] of [[0, 0.8, 800], [0.35, 1.25, 2200], [1, 0.6, 700]] as const) {
      osc.frequency.linearRampToValueAtTime(pitch * tone, t + long * when);
      mouth.frequency.linearRampToValueAtTime(open, t + long * when);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.7 * Math.max(0.3, atten), t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, t + long);
    panner.pan.value = pan;
    osc.connect(mouth).connect(g).connect(panner).connect(this.masterGain);
    if (this.reverbInput) panner.connect(this.reverbInput);
    osc.start(t);
    osc.stop(t + long + 0.05);
  }
```

   Steps, cracking joints and the scream of the jumpscare are recordings and stay, unless you replace those files too.

4. Change the words in `src/remix.config.ts`: for `librarian` for example `chapterName: 'CHAPTER I: THE LIBRARY CAT'`, `chapterText: 'Old archive cat, nearly blind, who hunts sound, stalks corners, and freezes for confetti or hold music.'`, `hudName: 'THE LIBRARY CAT'`, `reportName: 'Eleanor (The Library Cat)'`, `shortName: 'CAT'`, `noiseText: 'MRRROOOWWW...'`; for `gary` `chapterText: 'Former contractor cat who vanishes when you look away or blink, relocating into your blind spots.'`, `reportName: 'Gary (Contractor Cat 404)'`; and `title` to the name of your remix. Put the same title into `<title>` in `index.html`. Where the game says "warranty void" elsewhere, it is a joke about the contract and can stay.

## Change the look, the sound and the levels

- **Where things are**: `src/sim/layout-data.json`. You can move `playerSpawn`, `monsterSpawns`, `fuses`, `warrantyCards` and `patrolWaypoints` freely, as long as each can be reached (`npm test` checks that). Keep five fuses: the panel, the texts and the rules count to five.
- **The building is fixed**: `public/models/archive.glb` and the light in `public/textures/` were made in Blender. `walls`, `obstacles` and `lamps` in the layout only describe it, so if you move them alone, the player runs into invisible walls. Hide a piece in `applyCyclesLightmapsToArchive` in `src/render/lightmap-material.ts`, and put new things in with code in `src/render/world-objects.ts`.
- **Light and mood**: `look` in the config, `src/render/post-pipeline.ts` (color, grain, vignette, in a shader), dust and mist in `src/render/world-objects.ts`. The dirt on the monsters is in the shader of `patchHorrorSculptMaterial`.
- **Sounds**: replace a file in `public/audio/` under the same name, or edit `ELEVENLABS_SFX` in `src/audio/archive-audio.ts`. The weapons are made in code.
- **Story**: every spoken line and its subtitles are in `src/story/story-script.ts`, the recordings in `public/audio/voice/`. If you change the words, replace the recording too. They call the monsters "Eleanor", "a Victorian phantom" and "Gary, former contractor 404", which still fits two cats with those names.
- **Other words**: menus, pause and end screens in `src/ui/contractor-hud.ts`, chapter titles and camera moves in `src/render/cutscene-director.ts`, captions and score messages in `src/main.ts`, causes of death (`lastActionCause`) and the `[E]` lines in `src/sim/game-sim.ts`, writing on the walls (`warnings`) in `src/render/world-objects.ts`. Colors of the interface: `src/ui/styles.css`.

## How the code is laid out

`src/main.ts` loads everything, reads keys and mouse and runs the frame loop. `src/sim/` holds the rules without any graphics (`game-sim.ts`, path finding in `nav.ts`, throwing in `physics.ts`), `src/render/` everything you see, `src/ui/` the interface, `src/audio/` the sound, `src/three-kit/` the soft bounced light and `src/game/owa-bridge.ts` sends the score to the arcade.

## Keep it working

- **Paths stay relative** (`./models/...`, never `/models/...`): the game runs from a subfolder. No requests to other servers, so no fonts, scripts or pictures from a CDN.
- **No camera and no multiplayer server** in a remix. This game uses neither.
- **Phones**: the game needs a keyboard and a mouse and has no touch controls. Say so in your listing, or add them in `src/main.ts` next to `keys`, `yaw` and `pitch`.
- **Saves work** on the arcade: it keeps `localStorage` for each game and player. This game saves nothing; if you add something, wrap it in `try`.
- **Looks unused, is needed**: `public/draco/` (unpacks the models), `public/archive_manifest.json`, `src/three-kit/bounce-light/worker.ts`, and `window.__WARRANTY_VOID__` in `src/main.ts` (test hooks). `blender/` and `scripts/` only made the original files. You never need them. `openwebarcade.json` and `cover.jpg` belong to the listing of the original: write your own title, text, name and source address there, and take your own picture, before you publish.

## Check your remix

1. `npm test` and `npm run build` pass.
2. `npx vite preview`, open `http://localhost:5202` with the browser tab muted (M mutes the game too, during a shift), press "BEGIN NIGHT SHIFT", skip the intro with Space. Walk with WASD, take the fuse on the table to the left with E, put it into the red panel behind you. Run with Shift and she comes. The browser console stays free of errors.
3. For a script or a picture: `__WARRANTY_VOID__.stageShot('hall')` puts the Librarian in front of you, `'gary_jazz'` Gary, `'jumpscare'` and `'gary_jumpscare'` the end, and `'win'` the last page. `isReady()` there says when everything is loaded, `startShift('gary')` starts a shift, `sim` holds the player and the monster. The game runs on after `stageShot`, so take the picture within a tenth of a second for a jumpscare, half a second for the rest, and load the page again for the next one. Without a graphics card the game is slow and grainy.
4. Get the uploader outside the repository and let it check the build:

```bash
curl -o ../openwebarcade.mjs https://openwebarcade.com/cli/openwebarcade.mjs
node ../openwebarcade.mjs check dist
```

## Credit

`LICENSE` (MIT) and every copyright line stay as they are. `ASSETS.md` stays too: it names the makers of the models, among them the skeletons under CC BY 4.0, which must be credited wherever they are used. Leave it whole even if you removed a model. Add your own name next to them, not in their place. Please also keep the "Built by Mergestorm" line on the title screen (`#wv-maker` in `src/ui/contractor-hud.ts`) and add your own name beside it; the license does not require this, it is a request.
