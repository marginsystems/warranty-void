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

page.on('response', (resp) => {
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

// Clean HUD-less dramatic 16:9 hero cover art capture!
await page.evaluate(() => window.__WARRANTY_VOID__.stageShot('cover'));
await page.waitForTimeout(1050);
await page.screenshot({ path: path.join(OUT, 'cover_raw.png') });
console.log('[QA] Saved cover_raw.png');

await browser.close();

if (errors.length > 0) {
  console.error('[QA] Console/Page errors:', errors);
  process.exit(1);
}
console.log('[QA] All screenshots captured cleanly with ZERO errors!');
