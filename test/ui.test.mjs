import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { slug as scriptSlug, collectNames, buildIndex, plan, manifestSource } from '../scripts/fetch-icons.mjs';
import * as ui from '../js/ui.js';

const sample = JSON.parse(readFileSync(new URL('../data/sample-games.json', import.meta.url)));

test('slug is identical in script and UI', () => {
  for (const s of ["Kog'Maw", 'Kog Maw', 'Warmogs Armor', "Warmog's Armor", 'Cybernetic Implants II', 'Nunu & Willump']) {
    assert.equal(ui.slug(s), scriptSlug(s));
  }
  assert.equal(ui.slug("Kog'Maw"), ui.slug('Kog Maw'));
});

test('collectNames finds every kind in sample data', () => {
  const w = collectNames([sample]);
  assert.ok(w.champion.has('jinx'));
  assert.ok(w.item.has('infinityedge'));
  assert.ok(w.trait.has('sniper'));
  assert.ok(w.augment.has('portableforge'));
});

test('buildIndex matches by display name and prettified id, newest set wins', () => {
  const dd = { data: {
    a: { id: 'TFT14_Jinx', name: 'Jinx', image: { full: 'TFT14_Jinx.TFT_Set14.png', group: 'tft-champion' } },
    b: { id: 'TFT15_Jinx', name: 'Jinx', image: { full: 'TFT15_Jinx.TFT_Set15.png', group: 'tft-champion' } },
    c: { id: 'TFT15_KogMaw', name: "Kog'Maw", image: { full: 'TFT15_KogMaw.png', group: 'tft-champion' } },
    d: { id: 'TFT15_NoImage', name: 'Nope' },
  } };
  const idx = buildIndex('champion', dd);
  assert.equal(idx.get('jinx').id, 'TFT15_Jinx');
  assert.equal(idx.get('kogmaw').id, 'TFT15_KogMaw');
  assert.equal(idx.has('nope'), false);
  const items = buildIndex('item', { data: { x: { id: 'TFT_Item_WarmogsArmor', name: "Warmog's Armor", image: { full: 'w.png', group: 'tft-item' } } } });
  const { matched, missing } = plan(collectNames([sample]), { champion: idx, item: items, trait: new Map(), augment: new Map() });
  assert.ok(matched.item.warmogsarmor);
  assert.ok(missing.trait.includes('Sniper'));
  assert.match(manifestSource('1.0', matched), /export const ICONS = /);
});

test('missing icons fall back to initials; text always accompanies colour', () => {
  const html = ui.unit({ name: 'Jinx', star: 2, cost: 4, items: ['Infinity Edge'] }, { contested: true });
  assert.match(html, /class="u c4 contested"/);
  assert.match(html, /class="fb"[^>]*>Ji</);
  assert.match(html, /★★/);
  assert.match(html, /4-cost/);
  assert.match(html, /contested with partner/);
  assert.match(ui.item('Infinity Edge'), />IE</);
  assert.match(ui.trait({ name: 'Sniper', units: 4, style: 4 }), /t-prismatic[\s\S]*◆◆◆◆/);
  assert.match(ui.placeBadge(1, 8), /pl-first[^>]*>1st/);
  assert.match(ui.placeBadge(4, 8), /pl-top[^>]*>4th/);
  assert.match(ui.placeBadge(3, 4), /pl-bot[^>]*>3rd/);
  assert.match(ui.unit({ name: '<x>' }), /&lt;x&gt;/);
});
