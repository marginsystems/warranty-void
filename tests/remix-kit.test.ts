import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { REMIX } from '../src/remix.config.ts';

const root = new URL('../', import.meta.url);
const guide = readFileSync(new URL('REMIX.md', root), 'utf8');
// Inline code outside of the code blocks.
const inline = [...guide.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!);

test('REMIX.md: every file it names exists', () => {
  const files = inline.filter(
    (c) => /^(src|public|tests|scripts|blender)\/[\w./-]*$/.test(c) || /^[\w-]+\.(md|html|json|ts)$/.test(c) || c === 'LICENSE',
  );
  assert.ok(files.length > 20, `Only ${files.length} files found in REMIX.md`);
  for (const file of new Set(files)) {
    // Files the text names without their folder: the sim files in the map of the code.
    const found = existsSync(new URL(file, root)) || existsSync(new URL(`src/sim/${file}`, root));
    assert.ok(found, `REMIX.md names ${file}, which does not exist`);
  }
});

test('REMIX.md: every config value it names is in src/remix.config.ts', () => {
  const groups = Object.entries(REMIX).filter(([, v]) => typeof v === 'object').map(([k]) => k);
  const names = inline.filter((c) => new RegExp(`^(${groups.join('|')})\\.\\w+$`).test(c) && !c.endsWith('.glb'));
  assert.ok(names.length > 30, `Only ${names.length} config values found in REMIX.md`);
  for (const name of new Set(names)) {
    const [group, key] = name.split('.') as [string, string];
    const values = (REMIX as unknown as Record<string, Record<string, unknown>>)[group]!;
    assert.ok(key in values, `REMIX.md names ${name}, which is not in src/remix.config.ts`);
  }
  for (const key of ['title', 'loudText', 'volume']) assert.ok(inline.includes(key) && key in REMIX);
});

test('REMIX.md: the headings, and the functions it sends people to', () => {
  const headings = [...guide.replace(/```[\s\S]*?```/g, '').matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(headings, [
    'Start here',
    'Change the numbers',
    'Change what things are',
    'Change the look, the sound and the levels',
    'How the code is laid out',
    'Keep it working',
    'Check your remix',
    'Credit',
  ]);
  const places: Record<string, string[]> = {
    'src/render/monster-rig.ts': ['animateLibrarian', 'animateGary', 'patchHorrorSculptMaterial'],
    'src/render/viewmodels.ts': ['buildFlagPistol', 'buildConfettiShotgun', 'buildRubberChicken', 'buildDudGrenade'],
    'src/render/world-objects.ts': ['createProjectileMesh', 'class WorldDynamicObjects', 'warnings'],
    'src/render/lightmap-material.ts': ['applyCyclesLightmapsToArchive'],
    'src/sim/game-sim.ts': ['stepLibrarian', 'stepGary', 'lastActionCause'],
    'src/audio/archive-audio.ts': ['ELEVENLABS_SFX', 'playLibrarianShush', 'playGaryExcuseWhisper', 'panFromRel', 'reverbInput'],
  };
  for (const [file, names] of Object.entries(places)) {
    const code = readFileSync(new URL(file, root), 'utf8');
    for (const name of names) assert.ok(code.includes(name), `${name} is no longer in ${file}`);
  }
});
