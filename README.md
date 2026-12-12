# Warranty Void

**Play it now:** [warranty-void.openwebarcade.com](https://warranty-void.openwebarcade.com) · [Open Web Arcade listing](https://openwebarcade.com/games/warranty-void)

[![Listed on Open Web Arcade](https://openwebarcade.com/badge.svg)](https://openwebarcade.com/games/warranty-void)

**A Cycles-baked first-person comedy-horror stealth game where the monster is real, the dread is real, and every weapon issued to you is a hilarious piece of defective contractor junk.**

![Warranty Void — Confetti Shotgun vs. The Librarian](docs/cover.jpg)

| Gary "The Walker" — Frozen Mid-Jazz-Hands | Exit Shutter 60A Breaker Panel & Tactical Chicken |
| --- | --- |
| ![Gary frozen mid-jazz-hands](docs/gary-jazz-hands.jpg) | ![Exit shutter 60A breaker panel](docs/fuse-breaker.jpg) |

You are the night-shift employee of the cheapest monster-removal contractor in town, locked inside the **Grand Municipal Archive**. Find **5 glowing ceramic fuses**, slot them into the **South Exit Shutter Breaker Panel**, and escape before your shift gets terminated.

None of your weapons can kill the monster — **every defect is a tactical tool**:

- **`1` Flag Pistol Mk-IV** — Pull the trigger and a bright red **"BANG!"** cloth banner springs out with a loud metallic click (`16m` noise lure). Click again to wind it back in.
- **`2` Confetti Shotgun** — Fires a massive *POP!*, a sad paper party horn, and 160 glossy 3D confetti strips that flutter onto the parquet floor. Mesmerizes the monster into stopping and staring (`+150 Confetti Bait`).
- **`3` Tactical Rubber Chicken** — Hurl it down corridors with 3D rigid-body bouncing. Every bounce emits a loud pitched *SQUAWK* that pulls the monster away (`+200 Chicken Bounce Lure`). Walk up and press `E` to pick it back up.
- **`4` Surplus Dud Grenade** — Pull the pin, throw it, and... nothing happens. Then **35–48 seconds later** it detonates in a huge concussive flashbang that stuns the monster for 12 seconds (`+400 Dud Grenade Stun`) — or blows you up if you forgot where it rolled.
- **Contractor Flashlight (`F`)** — Real-time shadows & volumetric beam, except the battery sputters and dies every ~28 seconds. Press `F` to **SMACK** it back to life (very loud!).
- **Contractor Support Hotline (`E` at Reception Desk)** — Dials the manufacturer for 14 seconds of tinny lo-fi elevator hold music that hypnotizes the monster (`+300 Hold-Music Hypnosis`).

## Two Selectable Night Shifts

1. **Shift 1 — The Librarian:** Tall, gaunt robed archive phantom with an open-book head, glowing brass spectacles, and orbiting pages. Blind — hunts by sound, stops for `0.9s` to raise her skeletal finger and **SHUSH** every noise first, and gets mesmerized by confetti and elevator hold music.
2. **Shift 2 — Gary "The Walker":** 2.4m pale hollow contractor horror in a crooked hi-vis safety vest and *"HELLO MY NAME IS"* lanyard badge. Moves **ONLY** while unobserved or during involuntary eye blinks, freezing instantly into 5 awkward poses (including Jazz Hands and Tiptoe Sneak) whenever caught in your view.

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

- **Three.js + WebGL2** with custom **Blender 4.4 Cycles Metal GPU** path-traced HDR GI lightmaps (`3× 2048×2048` WebP atlases) and a 360° Cycles indoor reflection probe (`env_archive.hdr`).
- Custom **AgX Punchy** filmic post-processing pipeline with selective bloom, SMAA, proximity heartbeat vignette & micro-chromatic aberration, 35mm film grain, and smooth eyelid blink shutter.
- Deterministic 2D `NavGrid` A* pathfinding + line-of-sight string-pulling (`src/sim/nav.ts`) and 3D swept rigid-body projectile bouncing (`src/sim/physics.ts`).
- 100% procedural WebAudio synthesis (`src/audio/archive-audio.ts`) — zero copyrighted audio recordings.

## Development

```bash
npm install
npm test          # Runs 8 headless simulation & AI unit tests
npm run typecheck # Strict TypeScript verification
npm run dev       # Starts Vite dev server on http://localhost:5202
npm run build     # Builds production bundle into dist/
```

To rebuild the Blender Cycles lightmaps or sculpted monster GLBs (requires Blender 4.4+):

```bash
blender --background --factory-startup --python blender/build_monsters.py
blender --background --python blender/build_and_bake.py
```

## License

Code and original assets are licensed under the [MIT License](LICENSE). Third-party CC0 Poly Haven assets are credited in [ASSETS.md](ASSETS.md).
