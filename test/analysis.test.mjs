import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeRiotMatch } from '../scripts/lib/normalize.mjs';
import {
  habits, gameFacts, contestedUnits, parkedItems, belowCurve, outcomesBy, filterGames, trend, summary, outcome,
} from '../js/analysis.js';

const PLAYERS = { nat: { label: 'Nat' }, allison: { label: 'Allison' } };
const fx = (f) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url)));
const real = normalizeRiotMatch(fx('match-doubleup.json'), { nat: 'puuid-nat-fixture', allison: 'puuid-allison-fixture' });

let seq = 0;
function P(o = {}) {
  return {
    placement: 1, teamPlacement: 1, level: 8, goldLeft: 0, lastRound: 30, stage: '5-4', timeEliminated: 1800, damage: 0,
    augments: [], traits: [], units: [], partnerGroup: 1, ...o,
  };
}
function duo(team, nat = {}, ali = {}) {
  seq++;
  return {
    id: `G${seq}`, source: 'riot', datetime: 1765000000000 + seq * 1e6, mode: 'doubleup', together: true, teamPlacement: team,
    players: { nat: P({ placement: team * 2, teamPlacement: team, ...nat }), allison: P({ placement: team * 2 - 1, teamPlacement: team, ...ali }) },
  };
}

test('gameFacts on a real fixture: contested, parked, first out', () => {
  const f = gameFacts(real);
  assert.deepEqual(f.contested, ['Jinx', 'Vi']);
  assert.equal(f.firstOut, 'nat');
  assert.equal(f.gapSec, 140);
  // Vi is a 2-cost holding 2 completed items at level 7; Ziggs holds only components.
  assert.deepEqual(f.perPlayer.nat.parked.map((x) => x.unit), ['Vi']);
  assert.equal(f.perPlayer.nat.components, 2);
  assert.equal(f.perPlayer.nat.belowCurve, false); // level 7 in stage 4 meets the curve
  assert.equal(f.perPlayer.nat.outcome, 3);
});

test('belowCurve and parkedItems edge cases', () => {
  assert.equal(belowCurve(P({ stage: '4-2', level: 6 })), true);
  assert.equal(belowCurve(P({ stage: '5-1', level: 8 })), false);
  assert.equal(belowCurve(P({ stage: null, level: 3 })), false);
  assert.deepEqual(parkedItems(P({ level: 6, units: [{ name: 'X', cost: 1, star: 2, items: ['A'], components: 0 }] })), []);
  assert.deepEqual(parkedItems(P({ level: 8, units: [{ name: 'X', cost: 1, star: 3, items: ['A'], components: 0 }] })), []);
});

test('contestedUnits only for games played together', () => {
  assert.deepEqual(contestedUnits({ ...real, together: false }), []);
});

test('habit: low level in bottom-2 finishes, with evidence', () => {
  const games = [
    duo(3, { level: 7 }), duo(4, { level: 6 }), duo(3, { level: 7 }), duo(4, { level: 8 }),
    duo(1, { level: 9 }), duo(2, { level: 8 }),
  ];
  const h = habits(games, PLAYERS).find((x) => x.id === 'low-level-bottom' && x.who === 'nat');
  assert.ok(h, 'habit fires');
  assert.equal(h.k, 3);
  assert.equal(h.n, 4);
  assert.match(h.text, /in 3 of 4 bottom-2 finishes you were level 7 or lower/);
  assert.match(h.text, /top-half finishes average level 8\.5/);
  assert.equal(h.games.length, 3);
});

test('habit: unspent gold and team contested units', () => {
  const jinx = { units: [{ name: 'Jinx', cost: 4, star: 2, items: [], components: 0 }, { name: 'Vi', cost: 2, star: 2, items: [], components: 0 }] };
  const games = [
    duo(4, { goldLeft: 22, ...jinx }, jinx), duo(3, { goldLeft: 15, ...jinx }, jinx), duo(4, { goldLeft: 12, ...jinx }, jinx),
    duo(1, {}, {}), duo(2, {}, {}), duo(1, {}, {}),
  ];
  const hs = habits(games, PLAYERS);
  const gold = hs.find((x) => x.id === 'unspent-gold' && x.who === 'nat');
  assert.ok(gold);
  assert.equal(gold.k, 3);
  const c = hs.find((x) => x.id === 'contested');
  assert.ok(c);
  assert.match(c.text, /3 of 6 games/);
  assert.match(c.text, /3\.7 vs 1\.3/);
});

test('no habits from tiny samples', () => {
  assert.deepEqual(habits([duo(4, { level: 5 }), duo(4, { level: 5 })], PLAYERS), []);
});

test('outcomesBy excludes Legend augments and respects min sample', () => {
  const aug = (names) => ({ augments: names.map((n) => ({ name: n, legend: /legend/i.test(n) || undefined })) });
  const games = [1, 2, 3].map((t) => duo(t, aug(['Portable Forge', 'Legendary Rewards'])));
  const rows = outcomesBy(games, 'nat', 'augments');
  assert.deepEqual(rows.map((r) => r.name), ['Portable Forge']);
  assert.equal(rows[0].avg, 2);
  assert.equal(rows[0].topHalf, 2);
  assert.deepEqual(outcomesBy(games.slice(0, 2), 'nat', 'augments'), []);
});

test('filters, outcome scale, trend and summary', () => {
  const ranked = { id: 'R', datetime: 1, mode: 'ranked', together: false, players: { nat: P({ placement: 6 }) } };
  const games = [duo(2), ranked];
  assert.equal(filterGames(games, 'duo').length, 1);
  assert.equal(filterGames(games, 'ranked').length, 1);
  assert.equal(outcome(ranked, 'nat'), 6);
  const tr = trend(games, ['nat'], { window: 2 });
  assert.equal(tr.nat.length, 2);
  assert.equal(tr.nat[0].o, 6); // chronological: ranked game is earliest
  assert.equal(tr.nat[1].rolling, 4);
  const s = summary(filterGames(games, 'duo'), 'nat');
  assert.equal(s.n, 1);
  assert.equal(s.topHalf, 1);
});

test('good findings: levels fine and contesting harmless', () => {
  const both = { units: [{ name: 'Jinx', cost: 4, star: 2, items: [], components: 0 }, { name: 'Vi', cost: 2, star: 2, items: [], components: 0 }] };
  const games = [];
  for (const t of [1, 2, 3, 4, 3]) games.push(duo(t, { level: 9, ...both }, { level: 9, ...both }));
  for (const t of [1, 2, 3, 4, 4]) games.push(duo(t, { level: 8 }, { level: 8 }));
  const hs = habits(games, PLAYERS);
  assert.ok(hs.find((h) => h.id === 'level-ok' && h.who === 'nat'));
  const c = hs.find((h) => h.id === 'contested-ok');
  assert.ok(c);
  assert.match(c.text, /2\.6, vs 2\.8/);
  assert.equal(hs.at(-1).level, 'good'); // good findings sort last
});

test('goldDiscipline: per player, by set and stage, survivors excluded', async () => {
  const { goldDiscipline, stageBucket } = await import('../js/analysis.js');
  const g = (team, set, nat, ali) => ({ ...duo(team, nat, ali), set });
  const games = [
    g(1, 15, { goldLeft: 50, stage: '6-1' }, { goldLeft: 40, stage: '6-1' }), // winners: ignored
    g(4, 15, { goldLeft: 34, stage: '4-5' }, { goldLeft: 2, stage: '4-5' }),
    g(3, 15, { goldLeft: 12, stage: '5-2' }, { goldLeft: 0, stage: '5-2' }),
    g(2, 16, { goldLeft: 4, stage: '6-3' }, { goldLeft: 18, stage: '6-3' }),
    g(3, 16, { goldLeft: 0, stage: '3-5' }, { goldLeft: null, stage: '3-5' }),
  ];
  const r = goldDiscipline(games, ['nat', 'allison']);
  assert.equal(r.nat.n, 4);
  assert.equal(r.nat.wasted, 2);
  assert.equal(r.nat.big, 1);
  assert.equal(r.nat.median, 8);
  assert.equal(r.nat.total, 50);
  assert.deepEqual(r.nat.bySet.map((x) => [x.key, x.n, x.wasted]), [[16, 2, 0], [15, 2, 2]]);
  assert.deepEqual(r.nat.byStage.map((x) => x.key), ['≤3', '4', '5', '6+']);
  assert.equal(r.nat.wastedAvg, 3.5);
  assert.equal(r.nat.cleanAvg, 2.5);
  assert.equal(r.allison.n, 3); // null gold skipped
  assert.equal(stageBucket('2-7'), '≤3');
  assert.equal(stageBucket('7-1'), '6+');
  assert.equal(stageBucket(null), null);
});
