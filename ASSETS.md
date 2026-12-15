# Asset Credits & Provenance

All code, game logic, shaders, procedural WebAudio synthesis, UI, architectural layout, clothing/drapery/grimoire sculpts, and first-person broken-weapon viewmodels in **WARRANTY VOID** are original MIT-licensed works created by Margin Systems (2026).

## Third-Party CC BY 4.0 Human Anatomy Assets (BodyParts3D / open-anatomy-3d)

Photorealistic human skeletal meshes (welded skull, articulated mandible, split upper/lower teeth, cervical/thoracic/lumbar spine, ribcage, sternum, pelvis, clavicles, scapulae, and limb/hand/foot bones) adapted and decimated inside `blender/build_realistic_monsters.py` into `public/models/gary.glb` and `public/models/librarian.glb` are derived from MRI-based anatomical data under **Creative Commons Attribution 4.0 International (CC BY 4.0)**:

- Anatomy: BodyParts3D © The Database Center for Life Science (CC BY 4.0); modified by open-anatomy-3d (https://github.com/MervinR07/open-anatomy-3d), CC BY 4.0.

## Third-Party CC0 1.0 Public Domain Assets (Poly Haven)

Architectural textures and library furniture/prop models baked into `public/models/archive.glb` are sourced from [Poly Haven](https://polyhaven.com/) under the **CC0 1.0 Universal (Public Domain Dedication)** license.

### Models (Poly Haven — CC0)
- `wooden_display_shelves_01` — Tall Archive Bookcase Units
- `book_encyclopedia_set_01` — Study Table & Desk Encyclopedia Sets
- `desk_lamp_arm_01` — Banker's & Reading Table Articulated Lamps
- `wooden_table_02` — Central Reading Hall Tables & Director/Reception Desks
- `dining_chair_02` — Reading Hall & Executive Study Chairs
- `ClassicConsole_01` — Foyer, Book Stack & Director's Study Consoles
- `marble_bust_01` — Grand Archway & Study Pedestal Marble Busts
- `Chandelier_03` — Central Reading Hall Crystal Chandelier
- `ornate_mirror_01` — Director's Study Gilded Mirror
- `fancy_picture_frame_01` — Hallway & Foyer Oil Portrait Frames
- `alarm_clock_01` — Vintage Desk Clocks
- `sofa_02` — Director's Study Sofa
- `mid_century_lounge_chair` — Director's Study Lounge Chair
- `potted_plant_02` — Archive Corner Potted Ferns

### PBR Textures (Poly Haven — CC0)
- `herringbone_parquet` — Waxed Mahogany Herringbone Archive Flooring
- `beige_wall_001` — Aged Municipal Archive Plaster Walls
- `white_plaster_02` — Coffered Ceiling Plaster
- `fine_grained_wood` — Dark Mahogany Wainscoting, Ceiling Beams & Window Mullions
- `quatrefoil_jacquard_fabric` — Crimson Runner Carpet & Study Rug

## Original Procedural & Bespoke AI Horror Audio Assets (MIT — Margin Systems)
- **Monsters (`blender/build_realistic_monsters.py` -> `public/models/librarian.glb`, `public/models/gary.glb`)**: Hierarchically articulated Draco-compressed horror rigs pairing CC BY 4.0 MRI anatomical skeletons with custom Blender drapery, blindfold, rotting grimoire halo, and torn contractor hi-vis vest (*The Librarian*: welded anatomical skull, hinged mandible & real teeth, blood-stained frayed blindfold, high-fold Victorian mourning gown & mantle, skeletal forearms/hands, and arched rotting grimoire halo; *Gary "The Walker"*: full hollow anatomical skeleton with bare ribcage, deep obsidian eye sockets with subtle recessed pinpoint glints, articulated mandible, and torn grime-weathered contractor hi-vis vest).
- **Cycles Baked GI Lightmaps & Indoor Reflection Probe (`blender/build_and_bake.py` -> `public/textures/lm_*.webp`, `public/hdr/env_archive.hdr`)**: Path-traced Blender 4.4 Cycles Metal GPU indirect + direct lighting and 360° indoor specular probe, paired with real-time moody horror darkening and dynamic flicker in `src/render/lightmap-material.ts`.
- **First-Person Viewmodels & World Props (`src/render/viewmodels.ts`, `src/render/world-objects.ts`)**: Contractor Flashlight with procedural dirty incandescent lens gobo, Flag Pistol Mk-IV, Confetti Shotgun, Tactical Rubber Chicken, Surplus Dud Grenade, 5-Slot Exit Breaker Panel, Corrugated Steel Exit Shutter & Emergency Beacon, Glowing Ceramic Fuses, 3D Vintage Bakelite Dictaphone Tape Decks with animated reels & LEDs, and Midnight Exterior Rain Streaks.
- **Horror & Ambient Soundscape (`public/audio/*.mp3`, generated via `scripts/generate_elevenlabs_audio.mjs`)**: 34 bespoke horror, storm, and cinematic sound effects generated with the **ElevenLabs Sound Generation API** (including `gary_vanish_whoosh.mp3`, `gary_appear_sub.mp3`, `gary_scrape_stone.mp3`, `gary_joint_pop.mp3`, `gary_whisper_behind.mp3`, `gary_distant_clatter.mp3`, `rain_storm_ambience.mp3`, `radio_squelch.mp3`, `tape_click.mp3`, `shutter_klaxon.mp3`, `blackout_power_down.mp3`, `phantom_behind_ear.mp3`, `book_slam_dark.mp3`, `monster_crawl_scrape.mp3`, `thunder_distant.mp3`, and 19 core archive horror SFX), routed through a custom WebAudio dark-archive stereo feedback-delay reverb bus and dynamics compressor (`src/audio/archive-audio.ts`).
- **Full ElevenLabs Voice Cast (`public/audio/voice/*.mp3`, generated via `scripts/generate_elevenlabs_voices.mjs`)**: 17 original voiced narrative & reactive gameplay performances generated with the **ElevenLabs Text-to-Speech API (`eleven_multilingual_v2`)** — 13 Dispatch Radio transmissions for **Mara** (Sarah voice, routed through walkie-talkie bandpass DSP) and 4 Archive Evidence Tape recordings for **Archivist Arthur Vance** (George voice, routed through vintage dictaphone tape DSP).
- **Procedural Broken-Weapon Comedy SFX (`src/audio/archive-audio.ts`)**: Real-time WebAudio synthesis for the rubber chicken bounce squawks, party horn & confetti shotgun pop, flag pistol spring boing, metallic flashlight smack, dud grenade ticks/flashbang, and lo-fi elevator hold music.
