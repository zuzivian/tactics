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

// ---------- build-time fetch: success, partial and failure paths ----------
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchIcons } from '../scripts/fetch-icons.mjs';

function tmpRoot() {
  const dir = mkdtempSync(join(tmpdir(), 'tactics-icons-'));
  mkdirSync(join(dir, 'data'));
  writeFileSync(join(dir, 'data', 'sample-games.json'), JSON.stringify({ games: [{ players: { nat: {
    units: [{ name: 'Jinx', items: ['Infinity Edge'] }, { name: 'Vi', items: [] }], traits: [{ name: 'Sniper' }], augments: [{ name: 'Clear Mind' }],
  } } }] }));
  return { dir, url: pathToFileURL(`${dir}/`) };
}
const json = (o) => ({ ok: true, json: async () => o });
const png = { ok: true, arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer };
const DDJSON = {
  'tft-champion': { data: {
    a: { id: 'TFT15_Jinx', name: 'Jinx', image: { full: 'TFT15_Jinx.png', group: 'tft-champion' } },
    b: { id: 'TFT15_Vi', name: 'Vi', image: { full: 'TFT15_Vi.png', group: 'tft-champion' } },
  } },
  'tft-item': { data: { c: { id: 'TFT_Item_InfinityEdge', name: 'Infinity Edge', image: { full: 'IE.png', group: 'tft-item' } } } },
  'tft-trait': { data: { d: { id: 'TFT15_Sniper', name: 'Sniper', image: { full: 'Sniper.png', group: 'tft-trait' } } } },
  'tft-augments': { data: {} },
};
function fakeFetch({ failImage } = {}) {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    if (url.endsWith('/api/versions.json')) return json(['15.24.1', '15.23.1']);
    const m = url.match(/data\/en_US\/(.+)\.json$/);
    if (m) return json(DDJSON[m[1]]);
    if (failImage && url.includes(failImage)) return { ok: false, status: 404 };
    return png;
  };
  f.calls = calls;
  return f;
}
const quiet = () => {};

test('fetchIcons: pins the newest version from versions.json and writes only used icons', async () => {
  const { dir, url } = tmpRoot();
  const f = fakeFetch();
  const res = await fetchIcons({ root: url, version: undefined, fetchImpl: f, log: quiet });
  assert.deepEqual(res, { ok: true, version: '15.24.1', count: 4 });
  assert.ok(f.calls.slice(1).every((u) => !u.includes('/cdn/') || u.includes('/cdn/15.24.1/')));
  assert.ok(existsSync(join(dir, 'assets/tft/champion/jinx.png')));
  assert.ok(existsSync(join(dir, 'assets/tft/item/infinityedge.png')));
  const m = await import(pathToFileURL(join(dir, 'assets/tft/manifest.js')));
  assert.equal(m.VERSION, '15.24.1');
  assert.deepEqual(Object.keys(m.ICONS.champion).sort(), ['jinx', 'vi']);
  assert.deepEqual(m.ICONS.augment, {}); // Clear Mind had no match: falls back in UI
  rmSync(dir, { recursive: true });
});

test('fetchIcons: a failed image is dropped from the manifest, rest still written', async () => {
  const { dir, url } = tmpRoot();
  const res = await fetchIcons({ root: url, version: '15.24.1', fetchImpl: fakeFetch({ failImage: 'TFT15_Vi' }), log: quiet });
  assert.equal(res.ok, true);
  const m = await import(pathToFileURL(join(dir, 'assets/tft/manifest.js')));
  assert.deepEqual(Object.keys(m.ICONS.champion), ['jinx']);
  rmSync(dir, { recursive: true });
});

test('fetchIcons: network failure never throws and leaves an empty manifest (build still succeeds)', async () => {
  const { dir, url } = tmpRoot();
  const blocked = async () => { throw new Error('CONNECT tunnel failed, response 403'); };
  const res = await fetchIcons({ root: url, version: undefined, fetchImpl: blocked, log: quiet });
  assert.equal(res.ok, false);
  assert.match(res.error, /403/);
  const m = await import(pathToFileURL(join(dir, 'assets/tft/manifest.js')));
  assert.equal(m.VERSION, null);
  assert.deepEqual(m.ICONS, { champion: {}, item: {}, trait: {}, augment: {} });
  const bad = await fetchIcons({ root: url, version: '../evil', fetchImpl: fakeFetch(), log: quiet });
  assert.equal(bad.ok, false);
  rmSync(dir, { recursive: true });
});

test('UI: names with no icon render initials, no <img>', () => {
  assert.equal(ui.iconSrc('champion', 'Zz Not A Unit'), null);
  assert.doesNotMatch(ui.board([{ name: 'Zz Not A Unit', cost: 4, items: ['Zz Not An Item'] }]), /<img/);
});

test('fetchIcons: an exhausted time budget still exits cleanly with what it has', async () => {
  const { dir, url } = tmpRoot();
  const res = await fetchIcons({ root: url, version: '15.24.1', fetchImpl: fakeFetch(), log: quiet, budgetMs: -1 });
  assert.equal(res.ok, false);
  const m = await import(pathToFileURL(join(dir, 'assets/tft/manifest.js')) + '?b');
  assert.deepEqual(m.ICONS.champion, {});
  rmSync(dir, { recursive: true });
});

test('fetchIcons: a hanging fetch is cut off by the per-request timeout path', async () => {
  const { dir, url } = tmpRoot();
  // Stands in for a socket that never answers until the request timeout aborts it.
  const hang = () => new Promise((_, rej) => setTimeout(() => rej(new Error('The operation was aborted due to timeout')), 50));
  const t0 = Date.now();
  const res = await fetchIcons({ root: url, version: '15.24.1', fetchImpl: hang, log: quiet });
  assert.equal(res.ok, false);
  assert.ok(Date.now() - t0 < 5000);
  rmSync(dir, { recursive: true });
});
