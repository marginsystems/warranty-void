import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const hud = readFileSync(new URL('../src/ui/contractor-hud.ts', import.meta.url), 'utf8');

test('the title screen says who built the game and links there', () => {
  const title = hud.slice(hud.indexOf('id="wv-title-overlay"'), hud.indexOf('id="wv-pause-overlay"'));
  const [, tag, text] = title.match(/<a class="wv-maker" id="wv-maker"([^>]*)>([^<]*)<\/a>/) ?? [];
  assert.equal(text, 'Built by Mergestorm');
  assert.ok(tag!.includes('href="https://mergestorm.ai/?utm_source=warranty-void&amp;utm_medium=game&amp;utm_campaign=built-by"'));
  assert.ok(tag!.includes('target="_blank"') && tag!.includes('rel="noopener"'));
});
