#!/usr/bin/env node
/**
 * Generates bespoke horror sound effects for WARRANTY VOID using the ElevenLabs Sound Generation API.
 * Reads ELEVENLABS_API_KEY from environment (never hardcoded or committed).
 * Writes lightweight MP3 files into public/audio/.
 */
import fs from 'node:fs';
import path from 'node:path';

const API_KEY = process.env.ELEVENLABS_API_KEY;
if (!API_KEY) {
  console.error('Missing ELEVENLABS_API_KEY environment variable.');
  process.exit(1);
}

const OUT_DIR = path.resolve('public/audio');
fs.mkdirSync(OUT_DIR, { recursive: true });

const SOUNDS = [
  {
    file: 'ambience_archive.mp3',
    duration_seconds: 14.0,
    prompt_influence: 0.45,
    text: 'Eerie dark abandoned Victorian library at 3am, deep ominous sub-bass room drone, faint cold draft through tall windows, unsettling quiet tension, horror atmosphere, no music, seamless background bed',
  },
  {
    file: 'librarian_shush_1.mp3',
    duration_seconds: 2.2,
    prompt_influence: 0.55,
    text: 'Terrifying raspy whispered ghostly woman sharply shushing Shhhhhhhh in a dark echoing library corridor, sinister breathy sibilant hiss, spine-chilling horror sound effect',
  },
  {
    file: 'librarian_shush_2.mp3',
    duration_seconds: 2.0,
    prompt_influence: 0.55,
    text: 'Creepy angry hoarse demonic whisper shushing Shhhhhh loudly in a silent cavernous hall, breathy terrifying horror ghost vocalization',
  },
  {
    file: 'monster_jumpscare.mp3',
    duration_seconds: 2.2,
    prompt_influence: 0.6,
    text: 'Terrifying horror movie jumpscare, raw guttural demonic monster shriek layered with massive cinematic sub-bass impact slam and screeching dissonant strings, horrifying attack',
  },
  {
    file: 'monster_breath_close.mp3',
    duration_seconds: 4.5,
    prompt_influence: 0.5,
    text: 'Creepy slow wet ragged raspy inhuman monster breathing in the dark right behind someone ear, sinister throat rattle and cold exhale, horror foley',
  },
  {
    file: 'monster_step_stalk.mp3',
    duration_seconds: 1.8,
    prompt_influence: 0.5,
    text: 'Heavy slow eerie dragging footsteps and creaking old hardwood floorboards of a tall monster stalking through a quiet dark library hallway, horror foley',
  },
  {
    file: 'monster_sprint_chase.mp3',
    duration_seconds: 2.8,
    prompt_influence: 0.55,
    text: 'Frantic heavy rapid slapping bare footsteps sprinting aggressively across creaking wooden floorboards in a dark corridor, terrifying monster chase foley',
  },
  {
    file: 'horror_sting_spot.mp3',
    duration_seconds: 2.2,
    prompt_influence: 0.55,
    text: 'Sharp bone-chilling horror movie shock sting, dissonant screeching bowed violin and deep ominous brass hit when spotting a figure in the dark',
  },
  {
    file: 'neck_crack.mp3',
    duration_seconds: 1.0,
    prompt_influence: 0.55,
    text: 'Sickening dry crisp bone and neck vertebrae cracking snapping sideways sharply, creepy monster head twitch horror foley, dry close sound',
  },
  {
    file: 'wood_scratch.mp3',
    duration_seconds: 2.8,
    prompt_influence: 0.55,
    text: 'Long sharp fingernails slowly scraping and dragging down old wooden bookshelves in a dead silent dark room, spine-tingling horror foley',
  },
  {
    file: 'creak_distant_1.mp3',
    duration_seconds: 2.5,
    prompt_influence: 0.5,
    text: 'Slow eerie old wooden floorboard creaking and heavy wooden library door groaning open in a dark echoing corridor, unsettling horror ambience foley',
  },
  {
    file: 'creak_distant_2.mp3',
    duration_seconds: 2.4,
    prompt_influence: 0.5,
    text: 'Distant muffled heavy thud and rattling bookshelf deep inside a dark abandoned building at night, ominous echoing horror foley',
  },
  {
    file: 'whisper_dark.mp3',
    duration_seconds: 2.5,
    prompt_influence: 0.5,
    text: 'Creepy faint ghostly echoing whispers and raspy indistinct muttering coming from dark shadows in an empty library hall, unsettling paranormal horror',
  },
  {
    file: 'heartbeat_terror.mp3',
    duration_seconds: 4.0,
    prompt_influence: 0.55,
    text: 'Deep panicked pounding human heartbeat thumping fast in chest with tense muffled pulse, horror movie suspense sound effect, clean loopable',
  },
  {
    file: 'light_flicker_buzz.mp3',
    duration_seconds: 1.8,
    prompt_influence: 0.55,
    text: 'Old electrical tungsten lamp buzzing flickering sputtering with sharp electrical crackle and dying out in a quiet dark room',
  },
  {
    file: 'shutter_grind.mp3',
    duration_seconds: 3.5,
    prompt_influence: 0.55,
    text: 'Heavy rusted industrial corrugated steel security shutter grinding loudly with chains and electric motor rattling as it rises open',
  },
  {
    file: 'blackout_power_down.mp3',
    duration_seconds: 2.6,
    prompt_influence: 0.6,
    text: 'Heavy industrial electrical breaker tripping with a loud metallic clunk followed by an eerie descending electrical transformer power down hum fading into silent pitch blackness, horror sound effect',
  },
  {
    file: 'phantom_behind_ear.mp3',
    duration_seconds: 2.2,
    prompt_influence: 0.6,
    text: 'Bone-chilling close raspy ghostly breathy whisper right behind someone ear in a silent dark room, dry sinister cold inhale and unsettling spectral hiss, psychological horror',
  },
  {
    file: 'book_slam_dark.mp3',
    duration_seconds: 1.8,
    prompt_influence: 0.55,
    text: 'Sudden startling heavy antique hardcover book slamming violently onto hollow wooden floorboards down an echoing dark library corridor, horror foley jump startle',
  },
  {
    file: 'monster_crawl_scrape.mp3',
    duration_seconds: 2.4,
    prompt_influence: 0.55,
    text: 'Long dry skeletal fingernails slowly raking and dragging down wooden library bookshelves in dead silence, creepy sinister horror foley',
  },
  {
    file: 'thunder_distant.mp3',
    duration_seconds: 4.5,
    prompt_influence: 0.5,
    text: 'Deep rolling ominous distant midnight thunder rumbling outside tall gothic windows with subtle cold rain against glass, atmospheric gothic horror, no music',
  },
  {
    file: 'rain_storm_ambience.mp3',
    duration_seconds: 14.0,
    prompt_influence: 0.5,
    text: 'Steady muffled midnight rain pattering softly against tall antique glass library windows with gentle cold wind draft outside, seamless dark gothic storm ambience, no music, no thunder',
  },
  {
    file: 'radio_squelch.mp3',
    duration_seconds: 0.65,
    prompt_influence: 0.6,
    text: 'Short crisp analog walkie talkie push to talk radio static squelch chirp click, clean tactical handheld radio sound effect',
  },
  {
    file: 'tape_click.mp3',
    duration_seconds: 1.0,
    prompt_influence: 0.6,
    text: 'Tactile mechanical vintage microcassette dictaphone play button clunk click followed by brief soft analog tape reel whir',
  },
  {
    file: 'shutter_klaxon.mp3',
    duration_seconds: 2.4,
    prompt_influence: 0.55,
    text: 'Heavy industrial electrical breaker power surge chime and low resonant metallic vault unlock tone reverberating in a dark concrete corridor',
  },
  {
    file: 'gary_scrape_stone.mp3',
    duration_seconds: 1.6,
    prompt_influence: 0.55,
    text: 'Quiet eerie dry skeletal bone and worn sole slowly scraping softly across old wooden library floorboards in dead silence, subtle unsettling horror foley, restrained',
  },
  {
    file: 'gary_joint_pop.mp3',
    duration_seconds: 1.0,
    prompt_influence: 0.6,
    text: 'Subtle dry hollow skeletal knuckle and vertebrae bone click-pop locking rigid in a dead quiet dark hallway, crisp minimal close horror foley',
  },
  {
    file: 'gary_vanish_whoosh.mp3',
    duration_seconds: 1.5,
    prompt_influence: 0.55,
    text: 'Subtle chilling cold air pressure drop and eerie reversed hollow vacuum hush as an unseen presence suddenly vanishes from a dark silent corridor, psychological horror, no scream',
  },
  {
    file: 'gary_appear_sub.mp3',
    duration_seconds: 2.4,
    prompt_influence: 0.55,
    text: 'Deep terrifying horror movie low-frequency sub-bass dread swell with faint dissonant bowed contrabass tension when turning around to find a figure standing behind you, cinematic dread, no loud screech',
  },
  {
    file: 'gary_whisper_behind.mp3',
    duration_seconds: 2.0,
    prompt_influence: 0.55,
    text: 'Barely audible spine-chilling cold hollow dead rasp and faint eerie breath right behind one ear in a silent dark library, psychological horror whisper, restrained subtle',
  },
  {
    file: 'gary_distant_clatter.mp3',
    duration_seconds: 1.8,
    prompt_influence: 0.55,
    text: 'Subtle distant hollow wooden floorboard creak and faint shifting weight from an unseen adjacent dark library aisle, unsettling paranormal presence foley',
  },
];

async function generateOne(spec) {
  const target = path.join(OUT_DIR, spec.file);
  if (fs.existsSync(target) && fs.statSync(target).size > 4000) {
    console.log(`[skip] ${spec.file} already exists (${(fs.statSync(target).size / 1024).toFixed(1)} KB)`);
    return;
  }

  const res = await fetch('https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_96', {
    method: 'POST',
    headers: {
      'xi-api-key': API_KEY,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      text: spec.text,
      duration_seconds: spec.duration_seconds,
      prompt_influence: spec.prompt_influence,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`ElevenLabs ${res.status} on ${spec.file}: ${errText.slice(0, 300)}`);
  }

  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 2000) {
    throw new Error(`Unexpected tiny response (${buf.length} bytes) for ${spec.file}`);
  }
  fs.writeFileSync(target, buf);
  console.log(`[ok] ${spec.file} (${(buf.length / 1024).toFixed(1)} KB)`);
}

// Generate with concurrency 3 so it finishes fast without hammering rate limits
let idx = 0;
let totalBytes = 0;
async function worker() {
  while (idx < SOUNDS.length) {
    const spec = SOUNDS[idx++];
    await generateOne(spec);
  }
}

await Promise.all([worker(), worker(), worker()]);

for (const s of SOUNDS) {
  totalBytes += fs.statSync(path.join(OUT_DIR, s.file)).size;
}
console.log(`\nGenerated all ${SOUNDS.length} ElevenLabs horror SFX (${(totalBytes / 1024 / 1024).toFixed(2)} MB total) in public/audio/`);
