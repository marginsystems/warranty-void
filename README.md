# Warranty Void

**Play it now:** [warranty-void.openwebarcade.com](https://warranty-void.openwebarcade.com) · [Open Web Arcade listing](https://openwebarcade.com/games/warranty-void)

[![Listed on Open Web Arcade](https://openwebarcade.com/badge.svg)](https://openwebarcade.com/games/warranty-void)

Open Web Arcade also lists other [open-source horror games you can play in a browser](https://openwebarcade.com/collections/open-source-horror-games).

**A fully voiced Cycles-baked first-person comedy-horror stealth story (`v2.2.0`) with photorealistic anatomical horror monsters, vanishing blind-spot stalking AI, 51 ElevenLabs voice & horror audio assets, in-engine 3D cutscenes, and defective contractor gear you must master to survive.**

![Warranty Void — Confetti Shotgun vs. The Librarian](docs/cover.jpg)

| In-Engine 3D Intro Cutscene & Mara Radio Comms | Archivist Evidence Tape Deck & Live Dictaphone Comms |
| --- | --- |
| ![Opening 3D cutscene](docs/cutscene-intro.jpg) | ![Evidence tape deck and comms HUD](docs/comms-tape.jpg) |

| Gary "The Walker" — Frozen Mid-Pose | 60A Exit Breaker Panel & Rubber Chicken |
| --- | --- |
| ![Gary frozen mid-pose](docs/gary-jazz-hands.jpg) | ![Breaker panel and rubber chicken](docs/fuse-breaker.jpg) |

You are the night-shift employee of the cheapest monster-removal contractor in town, locked inside the **Grand Municipal Archive**. Find **5 glowing ceramic fuses**, slot them into the **South Exit Shutter Breaker Panel**, and escape before your shift gets terminated.

None of your weapons can kill the monster — **every defect is a tactical tool**:

- **`1` Flag Pistol Mk-IV** — Pull the trigger and a bright red **"BANG!"** cloth banner springs out with a loud metallic click (`16m` noise lure). Click again to wind it back in.
- **`2` Confetti Shotgun** — Fires a massive *POP!*, a sad paper party horn, and 160 glossy 3D confetti strips that flutter onto the parquet floor. Mesmerizes the monster into stopping and staring (`+150 Confetti Bait`).
- **`3` Tactical Rubber Chicken** — Hurl it down corridors with 3D rigid-body bouncing. Every bounce emits a loud pitched *SQUAWK* that pulls the monster away (`+200 Chicken Bounce Lure`). Walk up and press `E` to pick it back up.
- **`4` Surplus Dud Grenade** — Pull the pin, throw it, and... nothing happens. Then **35–48 seconds later** it detonates in a huge concussive flashbang that stuns the monster for 12 seconds (`+400 Dud Grenade Stun`) — or blows you up if you forgot where it rolled.
- **Contractor Flashlight (`F`)** — Real-time shadows & volumetric beam, except the battery sputters and dies every ~28 seconds. Press `F` to **SMACK** it back to life (very loud!).
- **Contractor Support Hotline (`E` at Reception Desk)** — Dials the manufacturer for 14 seconds of tinny lo-fi elevator hold music that hypnotizes the monster (`+300 Hold-Music Hypnosis`).

## Director's Cut Storyline & Features (`v2.2.0`)

- **Photorealistic Anatomical Horror Rigs (`blender/build_realistic_monsters.py`):** Draco-compressed hierarchical rigs built from CC BY 4.0 MRI human skeletal anatomy (welded seamless skulls, hinged mandibles with split real upper/lower teeth, hollow bare ribcage, exposed cervical vertebrae & clavicles, and elongated skeletal hands) paired with tattered Victorian mourning drapery, a blood-seeped frayed blindfold, curved rotting grimoire halo, and Gary's torn contractor hi-vis vest.
- **Unpredictable Vanishing & Blind-Spot Flanking AI:** Break eye contact or blink against Gary and instead of trudging predictably down the same straight hallway, he can **vanish completely** into the dark (dropping heartbeat/breathing into dead silence while you scan an empty corridor) and materialize silently in a walkable **blind-spot corridor behind or beside you**, curving through adjacent bookcase aisles to ambush from unexpected angles.
- **51 ElevenLabs Horror & Voice Assets (Restrained Non-Spam Mix):** 34 bespoke ElevenLabs horror/storm SFX (including subtle bone scrapes, dry joint pops, eerie vacuum vanish hushes, deep sub-bass ambush reveals, and behind-ear whispers with strict anti-spam cooldowns) plus 17 voiced performances for dispatch handler **Mara** (`Ch-04` walkie-talkie bandpass DSP) and **Archivist Arthur Vance** (vintage Bakelite dictaphone tape DSP across **4 discoverable Evidence Tapes**).
- **4 In-Engine 3D Cutscenes (Skippable `[SPACE]`):** Seamless letterboxed Chapter I & Chapter II opening camera dollies (including Gary's blink-teleport reveal), the Fuse 5 **Shutter Breach** climax, and the **Escape Epilogue** watching the steel shutter slam shut beside all 5 emerald breaker LEDs.
- **Environmental Storytelling, Stealth Polish & Fine Print Codex:** Flashlight-revealed chalk & dried-blood wall warnings left by Contractors #401–#408, dynamic predatory monster eye glints, spring-damped weapon draw animations, dying-filament flashlight brownout tint, live Acoustic Noise Signature meter (`SILENT` / `FOOTSTEPS` / `LOUD!`), Exit Shutter directional bearing compass during escape, Contract §4(B) Fine Print + Evidence Tape replay in the `[P]` Pause Codex, and one-click Next Chapter launch on Victory.

## Two Selectable Chapters

1. **Shift 1 — The Librarian:** 2.52m gaunt Victorian nightmare archivist with a welded anatomical skull, blood-seeped frayed linen blindfold, articulated unhinging jaw with real split teeth, curved rotting grimoire halo, high-fold mourning shroud, and bare skeletal forearms. Stalks with an asymmetrical dragging limp, slips through blind-spot doorways during blackouts, peeks around dark bookcases, snaps her neck with audible bone cracks, stops to raise a skeletal hand and **SHUSH** every noise before sprinting, and gets mesmerized by confetti and elevator hold music.
2. **Shift 2 — Gary "The Walker":** 2.49m hollow-ribbed anatomical skeleton in a torn, grime-weathered contractor hi-vis vest and crooked *"HELLO MY NAME IS: GARY"* badge. Freezes rigid in uncanny skeletal poses the instant he enters your beam — and **vanishes** when you look away or involuntarily blink, relocating unseen into your blind spots and curving through side aisles so you never know which direction to check next.

## Controls

| Key | Action |
| --- | --- |
| `W A S D` / Arrows | Move (Left/Right Arrows also turn camera) |
| `Mouse` | Look (Click to lock pointer) |
| `Shift` | Sprint (Loud — 13m acoustic radius) |
| `C` / `Ctrl` | Tiptoe Crouch (Silent — 0m acoustic radius) |
| `1` – `4` / Scroll | Equip Broken Weapon |
| `Left Click` / `Space` | Fire / Throw / Wind Equipped Tool |
| `F` | Smack Flashlight Back to Life (Loud — 14m) |
| `E` | Pick Up Fuse / Install Fuse / Dial Support Phone / Retrieve Chicken / Read Warranty Card |
| `P` / `Esc` | Pause |
| `R` | Instant Restart |
| `M` | Toggle Audio Mute |

## Tech Stack & Rendering Pipeline

- **Three.js + WebGL2** with **Blender 4.4 Cycles Metal GPU** path-traced HDR GI lightmaps (`3× 2048×2048` WebP atlases), darkened gothic archive shaders with damp floor sheen, UV-free 3D FBM normal-mapped necrotic monster flesh/burlap/shroud shaders, animated volumetric swirling-dust flashlight beam with `2048px` soft shadows & dirty incandescent lens gobo, creeping floor mist, lit dusty cobwebs, jagged mahogany claw gouges, north-window moonlight shafts with midnight lightning flashes, and a 360° indoor reflection probe (`env_archive.hdr`).
- **Psychological Horror Director (`src/sim/game-sim.ts`):** Supernatural light-killing blackout surges when the monster hunts close, P.T.-style sideways corner-peeking ambushes around dark bookcases, and hallway psychological fakeouts (phantom whispers right behind your ear, heavy book slams, fingernail shelf scrapes, and darting corridor shadow silhouettes).
- **Zero-Freeze Runtime Architecture:** Constant WebGL light counts (intensity-modulated permanent fuse, lightning & flashlight lights), unified lightmap shader cache key, startup GPU program pre-compilation (`renderer.compile`), and pre-allocated pools for breaker sparks, acoustic rings, and projectiles keep frame times locked at `60 FPS` (`16.8 ms` max frame time) during item pickups and blackouts.
- Custom **AgX Punchy** filmic post-processing pipeline with heavy claustrophobic fog & vignette, blood-red proximity danger perimeter, midnight lightning flash bleed, 35mm dark grain, eyelid blink shutter, and VHS trauma glitch tearing during the close-up jumpscare sequence.
- Deterministic 2D `NavGrid` A* pathfinding + line-of-sight string-pulling (`src/sim/nav.ts`) and 3D swept rigid-body projectile bouncing (`src/sim/physics.ts`).
- **Hybrid ElevenLabs Voice + Horror + Slapstick Audio Engine (`src/audio/archive-audio.ts`):** **51 bespoke ElevenLabs MP3 assets** (`34` horror/ambient/cinematic SFX including midnight rain storm, walkie-talkie squelch, dictaphone tape clicks, and shutter breach klaxon + `17` full ElevenLabs voiceover lines for Mara and Archivist Vance) with real-time radio/tape DSP filtering, automatic ambient ducking, live HUD waveform analyzer, dark archive stereo reverb bus, and procedural broken-weapon foley.

## Remix it

Make your own version: tell your AI agent "remix this game, but make the monsters cats". [REMIX.md](REMIX.md) shows it how the game is built and where the fun parts are, `src/remix.config.ts` holds the speeds, names and colors, and [the remix page](https://openwebarcade.com/games/warranty-void/remix) shows how to publish the result.

## Development

```bash
npm install
npm test          # Runs 15 headless simulation, story & cutscene unit tests
npm run typecheck # Strict TypeScript verification
npm run dev       # Starts Vite dev server on http://localhost:5202
npm run build     # Builds production bundle into dist/
```

To rebuild the Blender Cycles lightmaps or sculpted monster GLBs (requires Blender 4.4+):

```bash
# Anatomy inputs (pinned in the script docstring) must be in ANATOMY_SRC_DIR (default /tmp/anatomy-src)
ANATOMY_SRC_DIR=/tmp/anatomy-src blender --background --factory-startup --python blender/build_realistic_monsters.py
blender --background --python blender/build_and_bake.py
```

## License

Code and original assets are licensed under the [MIT License](LICENSE). Third-party CC0 Poly Haven assets are credited in [ASSETS.md](ASSETS.md).
