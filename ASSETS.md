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

## Original Procedural Assets (MIT — Margin Systems)
- **Monsters (`blender/build_monsters.py` -> `public/models/librarian.glb`, `public/models/gary.glb`)**: Custom multi-part procedural Blender sculpts of *The Librarian* and *Gary "The Walker"*, inspired by Margin Systems' original shelved broken-weapons horror prototype.
- **Cycles Baked GI Lightmaps & Indoor Reflection Probe (`blender/build_and_bake.py` -> `public/textures/lm_*.webp`, `public/hdr/env_archive.hdr`)**: Path-traced Blender 4.4 Cycles Metal GPU indirect + direct lighting and 360° indoor specular probe.
- **First-Person Viewmodels & World Props (`src/render/viewmodels.ts`, `src/render/world-objects.ts`)**: Contractor Flashlight, Flag Pistol Mk-IV, Confetti Shotgun, Tactical Rubber Chicken, Surplus Dud Grenade, 5-Slot Exit Breaker Panel, Corrugated Steel Exit Shutter, Glowing Ceramic Fuses, and Manilla Warranty Cards.
- **Audio (`src/audio/archive-audio.ts`)**: 100% real-time procedural WebAudio synthesis (room tone, proximity heartbeat, formant-filtered Librarian shush, rubber chicken bounce squawks, party horn & confetti pop, flag spring boing, metallic flashlight smack, dud grenade ticks/flashbang, and lo-fi elevator hold music). No external audio recordings are used.
