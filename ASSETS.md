# Asset Credits & Provenance

All code, game logic, shaders, procedural WebAudio synthesis, UI, architectural layout, monster sculpts (`librarian.glb`, `gary.glb`), and first-person broken-weapon viewmodels in **WARRANTY VOID** are original MIT-licensed works created by Margin Systems (2026).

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
- **Monsters (`blender/build_monsters.py` -> `public/models/librarian.glb`, `public/models/gary.glb`)**: Custom multi-part procedural Blender sculpts of *The Librarian* (blood-stained blindfolded skull, articulated unhinging jaw & serrated teeth, grimoire halo, ragged mourning shroud, and spidery clawed arms) and *Gary "The Walker"* (emaciated hollow-socketed skeletal horror with sculpted ribcage, articulated jaw, and stained contractor hi-vis vest).
- **Cycles Baked GI Lightmaps & Indoor Reflection Probe (`blender/build_and_bake.py` -> `public/textures/lm_*.webp`, `public/hdr/env_archive.hdr`)**: Path-traced Blender 4.4 Cycles Metal GPU indirect + direct lighting and 360° indoor specular probe, paired with real-time moody horror darkening and dynamic flicker in `src/render/lightmap-material.ts`.
- **First-Person Viewmodels & World Props (`src/render/viewmodels.ts`, `src/render/world-objects.ts`)**: Contractor Flashlight with procedural dirty incandescent lens gobo, Flag Pistol Mk-IV, Confetti Shotgun, Tactical Rubber Chicken, Surplus Dud Grenade, 5-Slot Exit Breaker Panel, Corrugated Steel Exit Shutter, Glowing Ceramic Fuses, and Manilla Warranty Cards.
- **Horror Soundscape (`public/audio/*.mp3`, generated via `scripts/generate_elevenlabs_audio.mjs`)**: 24 bespoke horror sound effects generated with the **ElevenLabs Sound Generation API** (`ambience_archive.mp3`, `librarian_shush_1.mp3`, `librarian_shush_2.mp3`, `monster_jumpscare.mp3`, `monster_breath_close.mp3`, `monster_step_stalk.mp3`, `monster_sprint_chase.mp3`, `horror_sting_spot.mp3`, `neck_crack.mp3`, `wood_scratch.mp3`, `creak_distant_1.mp3`, `creak_distant_2.mp3`, `whisper_dark.mp3`, `gary_excuse_whisper.mp3`, `heartbeat_terror.mp3`, `light_flicker_buzz.mp3`, `shutter_grind.mp3`, `player_gasp_terror.mp3`, `fuse_spark_pickup.mp3`, `blackout_power_down.mp3`, `phantom_behind_ear.mp3`, `book_slam_dark.mp3`, `monster_crawl_scrape.mp3`, `thunder_distant.mp3`), routed through a custom WebAudio dark-archive stereo feedback-delay reverb bus and dynamics compressor (`src/audio/archive-audio.ts`).
- **Procedural Broken-Weapon Comedy SFX (`src/audio/archive-audio.ts`)**: Real-time WebAudio synthesis for the rubber chicken bounce squawks, party horn & confetti shotgun pop, flag pistol spring boing, metallic flashlight smack, dud grenade ticks/flashbang, and lo-fi elevator hold music.
