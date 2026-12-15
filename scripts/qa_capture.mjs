import { chromium } from '/tmp/owa-qa/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import path from 'node:path';

const OUT = '/Users/maratarguinbaev/Dev/warranty-void/qa_shots';
fs.mkdirSync(OUT, { recursive: true });

const URL = process.env.QA_URL || 'http://127.0.0.1:5202/';

const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: [
    '--use-gl=angle',
    '--use-angle=metal',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--window-size=1280,720',
  ],
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
const audio200 = new Set();

page.on('response', (resp) => {
  if (resp.url().includes('/audio/') && resp.url().endsWith('.mp3') && resp.status() === 200) {
    audio200.add(resp.url().split('/').pop());
  }
  if (resp.status() >= 400) {
    console.error(`[http.${resp.status()}]`, resp.url());
    errors.push(`HTTP ${resp.status()} ${resp.url()}`);
  }
});
page.on('console', (msg) => {
  if (msg.type() === 'error') {
    console.error(`[console.error]`, msg.text());
    errors.push(msg.text());
  } else if (msg.type() === 'warning') {
    console.log(`[console.warn]`, msg.text());
  }
});
page.on('pageerror', (err) => {
  console.error('[pageerror]', err.message);
  errors.push(err.message);
});

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => {
  const b = document.getElementById('play-btn');
  return b && !b.disabled;
}, { timeout: 60000 });

// Let title pan settle
await page.waitForTimeout(900);

// 1. Live moody title screen in Cycles-baked Archive
await page.screenshot({ path: path.join(OUT, '01_title.png') });
console.log('[QA] Saved 01_title.png');

// Measure FPS across 45 rAF ticks
const fps = await page.evaluate(() => new Promise((resolve) => {
  let frames = 0;
  const t0 = performance.now();
  function step() {
    frames++;
    if (frames >= 45) {
      resolve(Math.round((frames * 1000) / (performance.now() - t0)));
    } else {
      requestAnimationFrame(step);
    }
  }
  requestAnimationFrame(step);
}));
console.log(`[QA] Measured Chrome Metal WebGL2 FPS: ${fps}`);

// 2. First-person hallway view with flashlight beam, bookshelves, Flag Pistol & Contractor HUD
await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('hall'));
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(OUT, '02_flashlight_hall.png') });
console.log('[QA] Saved 02_flashlight_hall.png');

// 3. The Librarian illuminated in flashlight beam mid-confetti explosion!
await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('confetti_monster'));
await page.waitForTimeout(820);
await page.screenshot({ path: path.join(OUT, '03_confetti_monster.png') });
console.log('[QA] Saved 03_confetti_monster.png');

// Bonus shot: Gary frozen in Jazz Hands!
await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('gary_jazz'));
await page.waitForTimeout(550);
await page.screenshot({ path: path.join(OUT, '03b_gary_jazz.png') });
console.log('[QA] Saved 03b_gary_jazz.png');

// 4. Close-up of Exit Shutter, 5-Slot Breaker Panel & Rubber Chicken
await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('breaker'));
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(OUT, '04_fuse_breaker.png') });
console.log('[QA] Saved 04_fuse_breaker.png');

// 5. Blame-the-Item Death Screen & Contractor Incident Report Win Screen
await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('death'));
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(OUT, '05_incident_report.png') });
console.log('[QA] Saved 05_incident_report.png');

await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('win'));
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(OUT, '05b_win_report.png') });
console.log('[QA] Saved 05b_win_report.png');

// 5b. Visceral Jumpscare face-lunge frames (The Librarian + Gary!)
await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('jumpscare'));
await page.waitForTimeout(180);
await page.screenshot({ path: path.join(OUT, '06_jumpscare.png') });
console.log('[QA] Saved 06_jumpscare.png');

await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('gary_jumpscare'));
await page.waitForTimeout(180);
await page.screenshot({ path: path.join(OUT, '06b_gary_jumpscare.png') });
console.log('[QA] Saved 06b_gary_jumpscare.png');

// 5c. Director's Cut Cinematic Intro, Live Dictaphone Comms HUD & Escape Epilogue Cutscene!
await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('intro'));
await page.waitForTimeout(450);
await page.screenshot({ path: path.join(OUT, '07_cutscene_intro.png') });
console.log('[QA] Saved 07_cutscene_intro.png');

await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('comms_tape'));
await page.waitForTimeout(450);
await page.screenshot({ path: path.join(OUT, '08_comms_tape.png') });
console.log('[QA] Saved 08_comms_tape.png');

await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('epilogue'));
await page.waitForTimeout(450);
await page.screenshot({ path: path.join(OUT, '09_cutscene_epilogue.png') });
console.log('[QA] Saved 09_cutscene_epilogue.png');

await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('wall_warning'));
await page.waitForTimeout(450);
await page.screenshot({ path: path.join(OUT, '10_wall_warning.png') });
console.log('[QA] Saved 10_wall_warning.png');

await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('pause_codex'));
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(OUT, '11_pause_codex.png') });
console.log('[QA] Saved 11_pause_codex.png');

// 6. ZERO-FREEZE ITEM PICKUP STRESS BENCHMARK (Measures max frame time across all 5 fuse pickups, card pickup, breaker install & flashlight toggle!)
const freezeStats = await page.evaluate(() => new Promise((resolve) => {
  const api = window.__WARRANTY_VOID__;
  api.startShift('librarian');
  const sim = api.sim;
  // Keep monster far away during pure pickup benchmark
  sim.monster.x = 10;
  sim.monster.z = -7;

  let maxFrameMs = 0;
  let lastT = performance.now();
  let step = 0;
  const actions = [
    ...sim.fuses.map((f) => () => { sim.player.x = f.x; sim.player.z = f.z; window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' })); }),
    () => { const c = sim.warrantyCards[0]; sim.player.x = c.x; sim.player.z = c.z; window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' })); },
    () => { sim.player.x = sim.layout.breakerPanel.interactPos.x; sim.player.z = sim.layout.breakerPanel.interactPos.z; window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' })); },
    () => { api.skipCutscene(); },
    () => { sim.player.flashlightOn = false; },
    () => { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' })); },
    () => { sim.triggerBlackoutSurge([]); sim.lightningIntensity = 1.0; },
    () => { sim.blackoutTimer = 0; sim.lightningIntensity = 0; },
  ];

  let frameCount = 0;
  function loop(now) {
    const dtMs = now - lastT;
    lastT = now;
    if (frameCount > 3 && dtMs > maxFrameMs) maxFrameMs = dtMs;
    frameCount++;
    if (frameCount % 4 === 0 && step < actions.length) {
      actions[step++]();
    }
    if (step >= actions.length && frameCount > actions.length * 4 + 10) {
      resolve({
        maxFrameMs: Math.round(maxFrameMs * 10) / 10,
        fusesCollected: sim.stats.fusesCollected,
        fusesInstalled: sim.stats.fusesInstalled,
        cardsCollected: sim.stats.cardsCollected,
      });
    } else {
      requestAnimationFrame(loop);
    }
  }
  requestAnimationFrame(loop);
}));
console.log('[QA] Zero-Freeze Pickup Stress Benchmark:', JSON.stringify(freezeStats));
if (freezeStats.maxFrameMs > 90) {
  errors.push(`Pickup frame hitch detected: maxFrameMs=${freezeStats.maxFrameMs}ms`);
}

// Clean HUD-less dramatic 16:9 hero cover art capture!
await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('cover'));
await page.waitForTimeout(1050);
await page.screenshot({ path: path.join(OUT, 'cover_raw.png') });
console.log('[QA] Saved cover_raw.png');

// Wait briefly for all background voiceover + SFX preloads to finish
for (let i = 0; i < 30 && audio200.size < 51; i++) {
  await page.waitForTimeout(150);
}
await browser.close();
console.log(`[QA] ElevenLabs Audio MP3s loaded HTTP 200: ${audio200.size}/51 (34 SFX + 17 Voiceovers)`);

if (errors.length > 0) {
  console.error('[QA] Console/Page errors:', errors);
  process.exit(1);
}
console.log('[QA] All screenshots captured cleanly with ZERO errors!');
