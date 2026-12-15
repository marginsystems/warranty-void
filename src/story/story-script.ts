export type VoiceLineId =
  | 'mara_intro_librarian'
  | 'mara_intro_gary'
  | 'mara_fuse_1'
  | 'mara_fuse_2'
  | 'mara_fuse_3'
  | 'mara_fuse_4'
  | 'mara_shutter_open'
  | 'mara_escape_epilogue'
  | 'mara_death_signoff'
  | 'mara_first_confetti'
  | 'mara_first_chicken'
  | 'mara_first_phone'
  | 'mara_flashlight_smack'
  | 'vance_tape_1'
  | 'vance_tape_2'
  | 'vance_tape_3'
  | 'vance_tape_4';

export type VoiceChannel = 'radio' | 'tape';

export interface SubtitleCue {
  at: number; // seconds from start of line
  text: string;
}

export interface VoiceLineSpec {
  id: VoiceLineId;
  url: string;
  channel: VoiceChannel;
  speaker: string;
  badge: string;
  title: string;
  durationSec: number;
  fullText: string;
  cues: SubtitleCue[];
  lessonNote?: string;
}

export const CARD_TO_TAPE_ID: Record<string, VoiceLineId> = {
  card_pistol: 'vance_tape_1',
  card_shotgun: 'vance_tape_2',
  card_chicken: 'vance_tape_3',
  card_grenade: 'vance_tape_4',
};

export const EVIDENCE_TAPE_META: Record<
  string,
  {
    tapeNum: string;
    title: string;
    voiceId: VoiceLineId;
    location: string;
    lessonTitle: string;
    lessonSummary: string;
  }
> = {
  card_pistol: {
    tapeNum: 'TAPE #14',
    title: 'THE CHEAPEST LATCHES',
    voiceId: 'vance_tape_1',
    location: 'Reception Desk',
    lessonTitle: 'Shortcuts Charge Compound Interest',
    lessonSummary: 'A cheap fix today always bills ten times more in the dark.',
  },
  card_shotgun: {
    tapeNum: 'TAPE #29',
    title: "ELEANOR'S LEDGER",
    voiceId: 'vance_tape_2',
    location: 'West Reading Table',
    lessonTitle: 'Read the Terms Before You Sign',
    lessonSummary: 'When you stop reading the fine print of your life, someone else writes your ending.',
  },
  card_chicken: {
    tapeNum: 'TAPE #41',
    title: 'CONTRACTOR 404 (GARY)',
    voiceId: 'vance_tape_3',
    location: 'West Stacks Alcove',
    lessonTitle: 'Integrity Is What Moves in the Dark',
    lessonSummary: 'Cutting corners only when no one is looking turns into a habit that traps you.',
  },
  card_grenade: {
    tapeNum: 'FINAL TAPE',
    title: 'MASTER THE BROKEN TOOL',
    voiceId: 'vance_tape_4',
    location: "Director's Study",
    lessonTitle: 'Resourcefulness Beats Perfect Gear',
    lessonSummary: 'Stop waiting for ideal conditions — creative mastery of flawed tools beats blind obedience.',
  },
};

export const VOICE_LINES: Record<VoiceLineId, VoiceLineSpec> = {
  mara_intro_librarian: {
    id: 'mara_intro_librarian',
    url: './audio/voice/mara_intro_librarian.mp3',
    channel: 'radio',
    speaker: 'MARA // DISPATCH CH-04',
    badge: 'CH-04 RADIO',
    title: 'SHIFT BRIEFING — SECTION 4(B)',
    durationSec: 16.9,
    fullText:
      "Contractor 409, radio check. Welcome to the Grand Municipal Archive. Five ceramic fuses blew, and the steel exit shutter won't lift until you slot them all. Oh — and every weapon in your kit is defective. Don't call Logistics. You didn't read Section 4(B).",
    cues: [
      { at: 0.0, text: 'Contractor 409, radio check. Welcome to the Grand Municipal Archive.' },
      { at: 4.9, text: "Five ceramic fuses blew, and the steel exit shutter won't lift until you slot them all." },
      { at: 10.6, text: "Oh — and every weapon in your kit is defective. Don't call Logistics. You didn't read Section 4(B)." },
    ],
  },
  mara_intro_gary: {
    id: 'mara_intro_gary',
    url: './audio/voice/mara_intro_gary.mp3',
    channel: 'radio',
    speaker: 'MARA // DISPATCH CH-04',
    badge: 'CH-04 RADIO',
    title: 'SHIFT BRIEFING — CONTRACTOR 404',
    durationSec: 14.8,
    fullText:
      "Contractor 409, copy? Same job — five blown fuses to lift the shutter — different problem. That thing in the stacks is Gary. Former contractor 404. Never read page two, never blinks... and if you look away, he's already right behind you.",
    cues: [
      { at: 0.0, text: 'Contractor 409, copy? Same job — five blown fuses to lift the shutter — different problem.' },
      { at: 6.2, text: 'That thing in the stacks is Gary. Former contractor 404. Never read page two, never blinks...' },
      { at: 11.4, text: "...and if you look away, he's already right behind you." },
    ],
  },
  mara_fuse_1: {
    id: 'mara_fuse_1',
    url: './audio/voice/mara_fuse_1.mp3',
    channel: 'radio',
    speaker: 'MARA // DISPATCH CH-04',
    badge: 'CH-04 RADIO',
    title: 'RELAY 01 ONLINE',
    durationSec: 11.7,
    fullText:
      'One fuse hot. Hear that hum? The last guy — 408 — tried to brute-force his way out with the Flag Pistol. Never stopped to notice what the noise actually did. Use your head, 409.',
    cues: [
      { at: 0.0, text: 'One fuse hot. Hear that hum? The last guy — 408 — tried to brute-force his way out with the Flag Pistol.' },
      { at: 6.8, text: 'Never stopped to notice what the noise actually did. Use your head, 409.' },
    ],
  },
  mara_fuse_2: {
    id: 'mara_fuse_2',
    url: './audio/voice/mara_fuse_2.mp3',
    channel: 'radio',
    speaker: 'MARA // DISPATCH CH-04',
    badge: 'CH-04 RADIO',
    title: 'THE ARCHIVE TRUTH',
    durationSec: 15.8,
    fullText:
      "Two in — whoa, voltage spike! Listen... that portrait in the Reading Hall? That's Archivist Vance. And the thing hunting you? That used to be Eleanor. Forty years of rubber-stamping rushed city waivers... until the silence swallowed her.",
    cues: [
      { at: 0.0, text: 'Two in — whoa, voltage spike! Listen... that portrait in the Reading Hall? That is Archivist Vance.' },
      { at: 6.9, text: 'And the thing hunting you? That used to be Eleanor.' },
      { at: 10.4, text: 'Forty years of rubber-stamping rushed city waivers... until the silence swallowed her.' },
    ],
  },
  mara_fuse_3: {
    id: 'mara_fuse_3',
    url: './audio/voice/mara_fuse_3.mp3',
    channel: 'radio',
    speaker: 'MARA // DISPATCH CH-04',
    badge: 'CH-04 RADIO',
    title: 'MASTER THE BROKEN KIT',
    durationSec: 14.5,
    fullText:
      "Three fuses. Stop waiting for a real weapon — you don't need one. Confetti steals her focus. A rubber chicken buys you ten seconds of life. Most people fail waiting for perfect tools instead of mastering the broken ones in their hands.",
    cues: [
      { at: 0.0, text: "Three fuses. Stop waiting for a real weapon — you don't need one. Confetti steals her focus." },
      { at: 6.3, text: 'A rubber chicken buys you ten seconds of life.' },
      { at: 9.0, text: 'Most people fail waiting for perfect tools instead of mastering the broken ones in their hands.' },
    ],
    lessonNote: 'Most people fail waiting for perfect tools instead of mastering the flawed ones in their hands.',
  },
  mara_fuse_4: {
    id: 'mara_fuse_4',
    url: './audio/voice/mara_fuse_4.mp3',
    channel: 'radio',
    speaker: 'MARA // DISPATCH CH-04',
    badge: 'CH-04 RADIO',
    title: 'ONE RELAY LEFT',
    durationSec: 10.7,
    fullText:
      "Four of five! The exit relays are waking up — and something in the dark definitely heard that. One fuse left. Don't end up filed in those ledgers. Breathe. Improvise.",
    cues: [
      { at: 0.0, text: 'Four of five! The exit relays are waking up — and something in the dark definitely heard that.' },
      { at: 5.8, text: "One fuse left. Don't end up filed in those ledgers. Breathe. Improvise." },
    ],
  },
  mara_shutter_open: {
    id: 'mara_shutter_open',
    url: './audio/voice/mara_shutter_open.mp3',
    channel: 'radio',
    speaker: 'MARA // DISPATCH CH-04',
    badge: 'PRIORITY ALERT',
    title: 'SHUTTER BREACH — RUN!',
    durationSec: 5.4,
    fullText: "All five hot! The steel shutter's lifting! Sprint to the South Foyer — don't look back!",
    cues: [{ at: 0.0, text: "All five hot! The steel shutter's lifting! Sprint to the South Foyer — don't look back!" }],
  },
  mara_escape_epilogue: {
    id: 'mara_escape_epilogue',
    url: './audio/voice/mara_escape_epilogue.mp3',
    channel: 'radio',
    speaker: 'MARA // DISPATCH CH-04',
    badge: 'SHIFT CLOSED',
    title: 'EPILOGUE — READ THE FINE PRINT',
    durationSec: 14.0,
    fullText:
      "You made it out, 409. And you didn't need a single working weapon to survive. Next time somebody slides a shiny contract and a broken promise across your desk... read every word of the fine print. Clocking you out — paid in full.",
    cues: [
      { at: 0.0, text: "You made it out, 409. And you didn't need a single working weapon to survive." },
      { at: 5.2, text: 'Next time somebody slides a shiny contract and a broken promise across your desk...' },
      { at: 9.6, text: '...read every word of the fine print. Clocking you out — paid in full.' },
    ],
    lessonNote:
      'Read what you sign — and never wait for perfect tools when awareness, composure, and creative improvisation can turn any broken hand into survival.',
  },
  mara_death_signoff: {
    id: 'mara_death_signoff',
    url: './audio/voice/mara_death_signoff.mp3',
    channel: 'radio',
    speaker: 'MARA // DISPATCH CH-04',
    badge: 'SIGNAL LOST',
    title: 'CONTRACT VOIDED',
    durationSec: 5.7,
    fullText: '409? ...409, come in! ...Damn it. Marking another contract void.',
    cues: [
      { at: 0.0, text: '409? ...409, come in!' },
      { at: 3.1, text: '...Damn it. Marking another contract void.' },
    ],
  },
  vance_tape_1: {
    id: 'vance_tape_1',
    url: './audio/voice/vance_tape_1.mp3',
    channel: 'tape',
    speaker: 'ARCHIVIST ARTHUR VANCE',
    badge: 'TAPE #14',
    title: 'THE CHEAPEST LATCHES',
    durationSec: 12.1,
    fullText:
      "Archive Tape 14. The city bought the cheapest latches, the cheapest fuses, and stamped 'Warranty Void' on the receipt. Funny how a cheap shortcut always costs ten times more in the dark.",
    cues: [
      { at: 0.0, text: "Archive Tape 14. The city bought the cheapest latches, the cheapest fuses, and stamped 'Warranty Void' on the receipt." },
      { at: 7.4, text: 'Funny how a cheap shortcut always costs ten times more in the dark.' },
    ],
  },
  vance_tape_2: {
    id: 'vance_tape_2',
    url: './audio/voice/vance_tape_2.mp3',
    channel: 'tape',
    speaker: 'ARCHIVIST ARTHUR VANCE',
    badge: 'TAPE #29',
    title: "ELEANOR'S LEDGER",
    durationSec: 12.2,
    fullText:
      "Archive Tape 29. Eleanor stopped reading the ledgers in '98. Just signed, stamped, and filed. When you stop reading the terms of your own life, somebody else writes your ending.",
    cues: [
      { at: 0.0, text: "Archive Tape 29. Eleanor stopped reading the ledgers in '98. Just signed, stamped, and filed." },
      { at: 6.4, text: 'When you stop reading the terms of your own life, somebody else writes your ending.' },
    ],
  },
  vance_tape_3: {
    id: 'vance_tape_3',
    url: './audio/voice/vance_tape_3.mp3',
    channel: 'tape',
    speaker: 'ARCHIVIST ARTHUR VANCE',
    badge: 'TAPE #41',
    title: 'CONTRACTOR 404 (GARY)',
    durationSec: 11.3,
    fullText:
      "Archive Tape 41. Gary took the midnight shift without turning to page two. Now he only moves when nobody's watching — just like every shortcut people take when they think no one is looking.",
    cues: [
      { at: 0.0, text: 'Archive Tape 41. Gary took the midnight shift without turning to page two.' },
      { at: 5.0, text: "Now he only moves when nobody's watching — just like every shortcut people take when they think no one is looking." },
    ],
  },
  vance_tape_4: {
    id: 'vance_tape_4',
    url: './audio/voice/vance_tape_4.mp3',
    channel: 'tape',
    speaker: 'ARCHIVIST ARTHUR VANCE',
    badge: 'FINAL TAPE',
    title: 'MASTER THE BROKEN TOOL',
    durationSec: 10.7,
    fullText:
      "Final Tape. If you're still breathing in this room, contractor, stop praying for better gear. Read the room. Read the fine print. Even a broken tool beats blind obedience.",
    cues: [
      { at: 0.0, text: "Final Tape. If you're still breathing in this room, contractor, stop praying for better gear." },
      { at: 5.6, text: 'Read the room. Read the fine print. Even a broken tool beats blind obedience.' },
    ],
  },
  mara_first_confetti: {
    id: 'mara_first_confetti',
    url: './audio/voice/mara_first_confetti.mp3',
    channel: 'radio',
    speaker: 'MARA // DISPATCH CH-04',
    badge: 'CH-04 RADIO',
    title: 'FIELD REPORT — CONFETTI',
    durationSec: 8.8,
    fullText:
      "Wait — did you just blast a Victorian phantom with party confetti? ...Hold on, she's actually staring at it! Pure genius, 409.",
    cues: [
      { at: 0.0, text: 'Wait — did you just blast a Victorian phantom with party confetti?' },
      { at: 4.3, text: "...Hold on, she's actually staring at it! Pure genius, 409." },
    ],
  },
  mara_first_chicken: {
    id: 'mara_first_chicken',
    url: './audio/voice/mara_first_chicken.mp3',
    channel: 'radio',
    speaker: 'MARA // DISPATCH CH-04',
    badge: 'CH-04 RADIO',
    title: 'LOGISTICS AUDIT',
    durationSec: 7.5,
    fullText:
      "A tactical rubber chicken. Logistics billed the city four hundred dollars for that squeak — and somehow it's keeping you alive.",
    cues: [
      { at: 0.0, text: 'A tactical rubber chicken. Logistics billed the city $400 for that squeak...' },
      { at: 4.5, text: "...and somehow it's keeping you alive." },
    ],
  },
  mara_first_phone: {
    id: 'mara_first_phone',
    url: './audio/voice/mara_first_phone.mp3',
    channel: 'radio',
    speaker: 'MARA // DISPATCH CH-04',
    badge: 'CH-04 RADIO',
    title: 'HOTLINE INTERCEPT',
    durationSec: 7.5,
    fullText:
      'Oh, smart move! Putting a haunted archive on infinite customer-support hold. Turns out even the dead hate elevator music.',
    cues: [
      { at: 0.0, text: 'Oh, smart move! Putting a haunted archive on infinite customer-support hold.' },
      { at: 4.4, text: 'Turns out even the dead hate elevator music.' },
    ],
  },
  mara_flashlight_smack: {
    id: 'mara_flashlight_smack',
    url: './audio/voice/mara_flashlight_smack.mp3',
    channel: 'radio',
    speaker: 'MARA // DISPATCH CH-04',
    badge: 'CH-04 RADIO',
    title: 'ACOUSTIC WARNING',
    durationSec: 7.0,
    fullText:
      'Easy! Smacking that flashlight echoes through the whole wing. Next time, crouch and listen before you swing.',
    cues: [
      { at: 0.0, text: 'Easy! Smacking that flashlight echoes through the whole wing.' },
      { at: 3.6, text: 'Next time, crouch and listen before you swing.' },
    ],
  },
};

export function getSubtitleAtTime(spec: VoiceLineSpec, elapsedSec: number): string {
  let active = spec.cues[0]?.text ?? spec.fullText;
  for (const cue of spec.cues) {
    if (elapsedSec >= cue.at) active = cue.text;
  }
  return active;
}
