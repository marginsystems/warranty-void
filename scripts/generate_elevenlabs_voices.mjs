#!/usr/bin/env node
/**
 * Generates bespoke ElevenLabs voice acting for WARRANTY VOID v2.0.0 (Director's Cut):
 * - MARA (Dispatch Handler on Walkie-Talkie Radio): Sarah (EXAVITQu4vr4xnSDxMaL)
 * - ARCHIVIST ARTHUR VANCE (4 Vintage Dictaphone Evidence Tapes): George (JBFqnCBsd6RMkjVDRZzb)
 * Reads ELEVENLABS_API_KEY from environment (never hardcoded or committed).
 * Writes lightweight 64 kbps MP3 voice files into public/audio/voice/.
 */
import fs from 'node:fs';
import path from 'node:path';

const API_KEY = process.env.ELEVENLABS_API_KEY;
if (!API_KEY) {
  console.error('Missing ELEVENLABS_API_KEY environment variable.');
  process.exit(1);
}

const OUT_DIR = path.resolve('public/audio/voice');
fs.mkdirSync(OUT_DIR, { recursive: true });

const VOICE_MARA = 'EXAVITQu4vr4xnSDxMaL'; // Sarah — sharp, grounded, expressive dispatch handler
const VOICE_VANCE = 'JBFqnCBsd6RMkjVDRZzb'; // George — captivating, haunting British archival narrator

const LINES = [
  {
    file: 'mara_intro_librarian.mp3',
    voiceId: VOICE_MARA,
    stability: 0.48,
    similarity_boost: 0.78,
    style: 0.35,
    text: "Contractor four-oh-nine, radio check. Welcome to the Grand Municipal Archive. Five ceramic fuses blew, and the steel exit shutter won't lift until you slot them all. Oh — and every weapon in your kit is defective. Don't call Logistics. You didn't read Section four-B.",
  },
  {
    file: 'mara_intro_gary.mp3',
    voiceId: VOICE_MARA,
    stability: 0.45,
    similarity_boost: 0.78,
    style: 0.38,
    text: "Contractor four-oh-nine, copy? Same job — five blown fuses to lift the shutter — different problem. That thing in the stacks is Gary. Former contractor four-oh-four. Never read page two, never blinks... and if you look away, he's already right behind you.",
  },
  {
    file: 'mara_fuse_1.mp3',
    voiceId: VOICE_MARA,
    stability: 0.48,
    similarity_boost: 0.78,
    style: 0.32,
    text: "One fuse hot. Hear that hum? The last guy — four-oh-eight — tried to brute-force his way out with the Flag Pistol. Never stopped to notice what the noise actually did. Use your head, four-oh-nine.",
  },
  {
    file: 'mara_fuse_2.mp3',
    voiceId: VOICE_MARA,
    stability: 0.42,
    similarity_boost: 0.78,
    style: 0.42,
    text: "Two in — whoa, voltage spike! Listen... that portrait in the Reading Hall? That's Archivist Vance. And the thing hunting you? That used to be Eleanor. Forty years of rubber-stamping rushed city waivers... until the silence swallowed her.",
  },
  {
    file: 'mara_fuse_3.mp3',
    voiceId: VOICE_MARA,
    stability: 0.45,
    similarity_boost: 0.78,
    style: 0.45,
    text: "Three fuses. Stop waiting for a real weapon — you don't need one. Confetti steals her focus. A rubber chicken buys you ten seconds of life. Most people fail waiting for perfect tools instead of mastering the broken ones in their hands.",
  },
  {
    file: 'mara_fuse_4.mp3',
    voiceId: VOICE_MARA,
    stability: 0.38,
    similarity_boost: 0.80,
    style: 0.52,
    text: "Four of five! The exit relays are waking up — and something in the dark definitely heard that. One fuse left. Don't end up filed in those ledgers. Breathe. Improvise.",
  },
  {
    file: 'mara_shutter_open.mp3',
    voiceId: VOICE_MARA,
    stability: 0.36,
    similarity_boost: 0.80,
    style: 0.58,
    text: "All five hot! The steel shutter's lifting! Sprint to the South Foyer — don't look back!",
  },
  {
    file: 'mara_escape_epilogue.mp3',
    voiceId: VOICE_MARA,
    stability: 0.50,
    similarity_boost: 0.78,
    style: 0.42,
    text: "You made it out, four-oh-nine. And you didn't need a single working weapon to survive. Next time somebody slides a shiny contract and a broken promise across your desk... read every word of the fine print. Clocking you out — paid in full.",
  },
  {
    file: 'mara_death_signoff.mp3',
    voiceId: VOICE_MARA,
    stability: 0.40,
    similarity_boost: 0.78,
    style: 0.45,
    text: "Four-oh-nine? ...Four-oh-nine, come in! ...Damn it. Marking another contract void.",
  },
  {
    file: 'vance_tape_1.mp3',
    voiceId: VOICE_VANCE,
    stability: 0.56,
    similarity_boost: 0.80,
    style: 0.32,
    text: "Archive Tape fourteen. The city bought the cheapest latches, the cheapest fuses, and stamped 'Warranty Void' on the receipt. Funny how a cheap shortcut always costs ten times more in the dark.",
  },
  {
    file: 'vance_tape_2.mp3',
    voiceId: VOICE_VANCE,
    stability: 0.56,
    similarity_boost: 0.80,
    style: 0.36,
    text: "Archive Tape twenty-nine. Eleanor stopped reading the ledgers in ninety-eight. Just signed, stamped, and filed. When you stop reading the terms of your own life, somebody else writes your ending.",
  },
  {
    file: 'vance_tape_3.mp3',
    voiceId: VOICE_VANCE,
    stability: 0.54,
    similarity_boost: 0.80,
    style: 0.36,
    text: "Archive Tape forty-one. Gary took the midnight shift without turning to page two. Now he only moves when nobody's watching — just like every shortcut people take when they think no one is looking.",
  },
  {
    file: 'vance_tape_4.mp3',
    voiceId: VOICE_VANCE,
    stability: 0.52,
    similarity_boost: 0.80,
    style: 0.40,
    text: "Final Tape. If you're still breathing in this room, contractor, stop praying for better gear. Read the room. Read the fine print. Even a broken tool beats blind obedience.",
  },
  {
    file: 'mara_first_confetti.mp3',
    voiceId: VOICE_MARA,
    stability: 0.40,
    similarity_boost: 0.78,
    style: 0.52,
    text: "Wait — did you just blast a Victorian phantom with party confetti? ...Hold on, she's actually staring at it! Pure genius, four-oh-nine.",
  },
  {
    file: 'mara_first_chicken.mp3',
    voiceId: VOICE_MARA,
    stability: 0.44,
    similarity_boost: 0.78,
    style: 0.48,
    text: "A tactical rubber chicken. Logistics billed the city four hundred dollars for that squeak — and somehow it's keeping you alive.",
  },
  {
    file: 'mara_first_phone.mp3',
    voiceId: VOICE_MARA,
    stability: 0.42,
    similarity_boost: 0.78,
    style: 0.50,
    text: "Oh, smart move! Putting a haunted archive on infinite customer-support hold. Turns out even the dead hate elevator music.",
  },
  {
    file: 'mara_flashlight_smack.mp3',
    voiceId: VOICE_MARA,
    stability: 0.44,
    similarity_boost: 0.78,
    style: 0.45,
    text: "Easy! Smacking that flashlight echoes through the whole wing. Next time, crouch and listen before you swing.",
  },
];

async function generateOne(spec) {
  const target = path.join(OUT_DIR, spec.file);
  if (fs.existsSync(target) && fs.statSync(target).size > 4000) {
    console.log(`[skip] ${spec.file} already exists (${(fs.statSync(target).size / 1024).toFixed(1)} KB)`);
    return;
  }

  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${spec.voiceId}?output_format=mp3_44100_64`,
    {
      method: 'POST',
      headers: {
        'xi-api-key': API_KEY,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        text: spec.text,
        model_id: 'eleven_multilingual_v2',
        voice_settings: {
          stability: spec.stability,
          similarity_boost: spec.similarity_boost,
          style: spec.style,
          use_speaker_boost: true,
        },
      }),
    },
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`ElevenLabs TTS ${res.status} on ${spec.file}: ${errText.slice(0, 300)}`);
  }

  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 2000) {
    throw new Error(`Unexpected tiny TTS response (${buf.length} bytes) for ${spec.file}`);
  }
  fs.writeFileSync(target, buf);
  console.log(`[ok] voice/${spec.file} (${(buf.length / 1024).toFixed(1)} KB)`);
}

let idx = 0;
async function worker() {
  while (idx < LINES.length) {
    const spec = LINES[idx++];
    await generateOne(spec);
  }
}

await Promise.all([worker(), worker(), worker()]);

let totalBytes = 0;
for (const l of LINES) {
  totalBytes += fs.statSync(path.join(OUT_DIR, l.file)).size;
}
console.log(`\nGenerated all ${LINES.length} ElevenLabs voiceover MP3s (${(totalBytes / 1024).toFixed(1)} KB total) in public/audio/voice/`);
