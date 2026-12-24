/**
 * The numbers, names and colors of Warranty Void that are the most fun to change.
 * Change the values, never the keys. The range in each comment is what still plays well.
 * Distances are metres, times are seconds, speeds are metres a second, colors are 0xRRGGBB.
 * REMIX.md explains the rest.
 */
export const REMIX = {
  /** You: contractor 409. */
  player: {
    walkSpeed: 3.85, // Normal walk. 2 to 6.
    sprintSpeed: 6.15, // With Shift, loud. A chasing Librarian does 5.55, so less than that means no escape. 5.6 to 10.
    tiptoeSpeed: 2.15, // With C, silent. 1 to 4.
    flashlightSeconds: 28.0, // How long the battery lasts before you must smack it. 10 to 120.
    grenades: 2, // Dud grenades at the start of a shift. 0 to 9.
  },

  /** How far a sound carries, in metres. The archive is 24 by 18. The Librarian comes to what she hears. */
  noise: {
    walk: 5.5, // 2 to 12.
    sprint: 13.0, // 6 to 24.
    flashlightSmack: 14.0, // 4 to 24.
    flagPistol: 16.0, // 6 to 30.
    confetti: 18.0, // 6 to 30.
    chickenBounce: 15.0, // 6 to 30.
    holdMusic: 22.0, // The phone on the reception desk. 8 to 30.
    grenadeBlast: 26.0, // 10 to 30.
    scream: 17.5, // Your own gasp when you look at the Librarian too long. 6 to 30.
    fuseInstall: 9.0, // 2 to 20.
  },

  /** Both monsters. */
  monster: {
    catchDistance: 1.12, // This close and it has you. 0.8 to 2.
  },

  /** Chapter I: blind, hunts by sound. */
  librarian: {
    chapterName: 'CHAPTER I: THE LIBRARIAN', // Button on the title screen.
    chapterText: 'Blind archive phantom who hunts sound, stalks corners, and freezes for confetti or hold music.', // Under it.
    hudName: 'THE LIBRARIAN', // Top left while you play.
    reportName: 'Eleanor (The Librarian)', // In the report at the end.
    shortName: 'LIBRARIAN', // On the "try chapter" button.
    startText: 'DISPATCH: 5 fuses to power the exit shutter. First fuse is on the Foyer console to your left.', // First caption.
    noiseText: 'SHHHHHHH...', // What she says when she hears you.
    patrolSpeed: 2.45, // Limping through the rooms. 1 to 4.
    searchSpeed: 5.15, // Running to a sound. 2 to 7.
    chaseSpeed: 5.55, // Running after you. 3 to 8.
    sightDistance: 4.2, // Closer than this she knows where you are, even when you are silent. 2 to 9.
    shushSeconds: 0.92, // Your head start: she stops and shushes before she runs. 0.4 to 3.
    searchSeconds: 8.5, // How long she runs to a sound before she gives up. 3 to 20.
    skinColor: 0x908875, // Skull and hands.
    dressColor: 0x0f1014, // Dress and shawl.
    blindfoldColor: 0x7c7058,
    calmEyeColor: 0xc4d0b0, // Two tiny lights.
    angryEyeColor: 0xff4632, // The same lights when she shushes or runs.
  },

  /** Chapter II: moves only while you do not look. */
  gary: {
    chapterName: 'CHAPTER II: GARY (404)',
    chapterText: 'Former contractor who vanishes when you look away or blink, relocating into your blind spots.',
    hudName: 'GARY (404)',
    reportName: 'Gary (Contractor 404)',
    shortName: 'GARY', // On the "try chapter" button and on the badge on his vest. At most 6 letters.
    startText: 'DISPATCH: 5 fuses to power the exit shutter. Do not take your eyes off Gary.',
    stalkSpeed: 4.9, // While you look away. 2 to 7.
    blinkSpeed: 5.8, // While you blink. 3 to 12.
    blinkSeconds: 0.52, // How long your eyes stay shut. 0.2 to 1.5.
    vanishChance: 0.62, // How often he disappears when you look away, 0 never, 1 always.
    boneColor: 0x887f6e,
    eyeColor: 0xdde8e0, // Two tiny lights when you look at him.
  },

  /** The broken kit, and the phone on the reception desk. */
  weapons: {
    flagPistolName: 'FLAG PISTOL MK-IV',
    flagPistolText: 'Model 01 — Clicks loud. Pops red "BANG!" cloth. Bait the blind; never brute-force.',
    confettiName: 'CONFETTI SHOTGUN',
    confettiText: 'Model 02 — 12-ga party deterrence. Steals her focus. Sweep-up billed to contractor.',
    confettiReload: 2.1, // Between two shots. 0.4 to 6.
    confettiSeconds: 15.0, // How long a pile on the floor still attracts a monster. 3 to 60.
    confettiHoldSeconds: 6.2, // How long the Librarian stares at it. 2 to 20.
    confettiColors: [0xff3b9a, 0xffe433, 0x3be6ff, 0x5cff68, 0xff7038, 0xba5eff], // One or more, in turn.
    chickenName: 'TACTICAL CHICKEN',
    chickenText: 'Model 03 — Throw to bounce & squawk down halls. Buys 10s of life. [E] to retrieve.',
    chickenThrowSpeed: 11.2, // 5 to 20.
    chickenBounce: 0.68, // How much speed is left after a bounce. 0.2 to 0.9.
    grenadeName: 'SURPLUS DUD GRENADE',
    grenadeText: 'Model 04 — Does nothing... then blasts 35–48s later. Do not forget where you left it.',
    grenadeMinSeconds: 35.0, // The blast comes at a random time between these two. 2 to 60.
    grenadeMaxSeconds: 48.0, // At least the value above. 2 to 90.
    grenadeStunSeconds: 12.0, // How long a monster near the blast is out. 3 to 40.
    grenadeDeadlyDistance: 4.6, // You die when you are closer. 0 to 8.
    phoneSeconds: 14.0, // How long the hold music plays. 5 to 40.
    phonePause: 16.0, // Before you can call again. 0 to 60.
  },

  /** What the house does to scare you. */
  scares: {
    blackoutSeconds: 5.0, // The lamps go out. 1 to 15.
    blackoutPause: 26.0, // At least this long until the next one. 5 to 120.
    fakeoutPause: 16.0, // At least this long between whispers, falling books and shadows. 5 to 120.
    lightningPause: 26.0, // At least this long between flashes. 3 to 120.
  },

  /** Light. The lamps and walls are baked into pictures, see REMIX.md. */
  look: {
    flashlightColor: 0xffe7be,
    flashlightPower: 31.0, // 10 to 120.
    flashlightReach: 23.0, // 8 to 40.
    fogColor: 0x030509, // What the end of a dark hall fades into.
    fogDensity: 0.102, // 0.02 is clear, 0.2 is thick.
    brightness: 1.12, // Of the whole picture while you play. 0.8 to 2.5.
  },

  /** Words and sound that belong to no monster and no tool. */
  title: 'WARRANTY VOID', // On the title screen. The tab title is in index.html.
  loudText: 'LOUD! (SHE HEARS)', // In the sound meter when you run.
  volume: 0.85, // Of everything. 0 to 1.
};
