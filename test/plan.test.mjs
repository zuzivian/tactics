import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  compsFor, contest, suggestPairs, duoHabits, buildPlan, primaryTrait, carryOf, boardStyle, isTop4, PRIOR_N,
} from '../js/plan.js';

const PLAYERS = { nat: { label: 'Nat' }, allison: { label: 'Allison' } };
const U = (name, cost = 3, o = {}) => ({ name, cost, star: 2, items: [], components: 0, ...o });
const carry = (name, cost = 4, o = {}) => U(name, cost, { items: ['Infinity Edge', 'Last Whisper'], ...o });
const T = (name, style = 2, units = 4) => ({ name, units, tier: 1, tierTotal: 3, style });
function P(o = {}) {
  return { placement: 1, teamPlacement: 1, level: 8, goldLeft: 0, stage: '5-4', timeEliminated: 1800, augments: [], traits: [], units: [], ...o };
}
let seq = 0;
function duo(team, nat = {}, ali = {}, extra = {}) {
  seq++;
  return {
    id: `G${seq}`, datetime: seq, set: 15, mode: 'doubleup', together: true, teamPlacement: team, ...extra,
    players: { nat: P({ placement: team * 2, teamPlacement: team, ...nat }), allison: P({ placement: team * 2 - 1, teamPlacement: team, ...ali }) },
  };
}
const board = (trait, units) => ({ traits: [T(trait)], units });

test('primaryTrait, carryOf, boardStyle, isTop4', () => {
  assert.equal(primaryTrait({ traits: [T('A', 1, 6), T('B', 3, 2), T('C', 3, 4)] }), 'C');
  assert.equal(carryOf({ units: [U('Vi', 2), carry('Jinx'), U('Ziggs', 1, { items: ['BF Sword'], components: 1 })] }), 'Jinx');
  assert.equal(carryOf({ units: [U('Ziggs', 1, { items: ['BF Sword'], components: 1 })] }), null, 'components alone do not make a carry');
  assert.equal(boardStyle({ level: 7, units: [U('Vi', 2, { star: 3 })] }), 'reroll');
  assert.equal(boardStyle({ level: 8, units: [U('Jinx', 4, { star: 3 })] }), '4-cost reroll');
  assert.equal(boardStyle({ level: 9, units: [U('Jinx', 4)] }), 'fast 9');
  const g = duo(2);
  assert.equal(isTop4(g, 'nat'), true); // placement 4
  assert.equal(isTop4(duo(3), 'allison'), false); // placement 5
});

test('compsFor groups by trait, reports avg/top-4/n, and shrinks small samples', () => {
  const games = [
    duo(1, board('Sniper', [carry('Jinx'), U('Vi', 2, { items: ['Warmogs Armor'] })])),
    duo(1, board('Sniper', [carry('Jinx'), U('Lux')])),
    duo(2, board('Sniper', [carry('Jinx'), U('Vi', 2, { items: ['Warmogs Armor'] }), U('Lux')])),
    duo(1, board('Rebel', [carry('Ekko')])), // one lucky game
    duo(4, board('Bruiser', [carry('Sett', 5)])),
    duo(4, board('Bruiser', [carry('Sett', 5)])),
  ];
  const cs = compsFor(games, 'nat');
  const sniper = cs.find((c) => c.trait === 'Sniper');
  assert.equal(sniper.n, 3);
  assert.equal(sniper.avg, 1.3);
  assert.equal(sniper.top4, 3);
  assert.equal(sniper.carry, 'Jinx');
  assert.deepEqual(sniper.core, ['Jinx', 'Vi']); // Vi held an item in 2 of 3; Lux was on board 2 of 3 but never itemized
  const rebel = cs.find((c) => c.trait === 'Rebel');
  assert.equal(rebel.avg, 1);
  // Rebel has a better raw average but only one game: Sniper ranks first.
  assert.equal(cs[0].trait, 'Sniper');
  const baseline = (1 + 1 + 2 + 1 + 4 + 4) / 6;
  assert.ok(Math.abs(rebel.score - (1 + PRIOR_N * baseline) / (1 + PRIOR_N)) < 1e-9);
  assert.equal(cs.at(-1).trait, 'Bruiser');
});

test('compsFor: all-modes pool uses individual placement so solo games count', () => {
  const solo = { id: 'S1', set: 15, mode: 'ranked', together: false, players: { nat: P({ placement: 6, teamPlacement: undefined, ...board('Sniper', [carry('Jinx')]) }) } };
  const g = duo(1, board('Sniper', [carry('Jinx')])); // nat placement 2
  assert.equal(compsFor([solo, g], 'nat', { pool: 'doubleup' })[0].n, 1);
  const all = compsFor([solo, g], 'nat', { pool: 'all' })[0];
  assert.equal(all.n, 2);
  assert.equal(all.avg, 4); // (6 + 2) / 2
  assert.equal(all.top4, 1);
});

test('contest: shared core unit or same trait counts; disjoint does not', () => {
  const a = { trait: 'Sniper', core: ['Jinx', 'Vi'] };
  assert.deepEqual(contest(a, { trait: 'Rebel', core: ['Ekko', 'Vi'] }), { units: ['Vi'], sameTrait: false, contested: true });
  assert.equal(contest(a, { trait: 'Sniper', core: ['Lux'] }).contested, true);
  assert.equal(contest(a, { trait: 'Rebel', core: ['Ekko', 'Lux'] }).contested, false);
});

test('suggestPairs skips contested pairs, needs 2+ games, ranks by combined score', () => {
  const c = (slug, trait, core, score, n = 4) => ({ slug, trait, core, score, n, avg: score, top4: 0 });
  const nat = [c('nat', 'Sniper', ['Jinx'], 1.5), c('nat', 'Rebel', ['Ekko'], 2.0), c('nat', 'Tiny', ['Ahri'], 1.0, 1)];
  const ali = [c('allison', 'Sorcerer', ['Jinx', 'Lux'], 1.2), c('allison', 'Sentinel', ['Leona'], 1.8), c('allison', 'Bruiser', ['Sett'], 2.5)];
  const pairs = suggestPairs(nat, ali);
  const names = pairs.map((p) => `${p.a.trait}+${p.b.trait}`);
  assert.ok(!names.includes('Sniper+Sorcerer'), 'Jinx is in both cores');
  assert.ok(!names.some((x) => x.startsWith('Tiny')), 'one-game comp excluded');
  assert.equal(names[0], 'Rebel+Sorcerer'); // 3.2
  assert.equal(names[1], 'Sniper+Sentinel'); // 3.3
  assert.equal(pairs.length, 3);
  for (const p of pairs) assert.equal(contest(p.a, p.b).contested, false);
  assert.deepEqual(suggestPairs(nat, []), []);
});

test('duoHabits: both reroll in bottom-2 games, contested units, keeps a positive one', () => {
  const rr = (u) => [U(u, 2, { star: 3, items: ['Bloodthirster', 'Bloodthirster'] })];
  const games = [
    duo(4, board('Sniper', rr('Vi')), board('Rebel', rr('Darius'))),
    duo(3, board('Sniper', rr('Vi')), board('Rebel', rr('Leona'))),
    duo(4, board('Sniper', rr('Annie')), board('Rebel', rr('Ziggs'))),
    duo(3, board('Sniper', [carry('Jinx')]), board('Rebel', [carry('Ekko')])),
    duo(1, board('Sniper', [carry('Jinx')]), board('Rebel', [carry('Ekko')])),
    duo(2, board('Sniper', [carry('Jinx')]), board('Rebel', [carry('Sett', 5)])),
    duo(1, board('Sniper', [carry('Lux', 3)]), board('Rebel', [carry('Ahri', 5)])),
  ];
  const hs = duoHabits(games, PLAYERS);
  assert.ok(hs.length <= 3);
  const rrH = hs.find((h) => h.id === 'both-reroll');
  assert.ok(rrH);
  assert.equal(rrH.k, 3);
  assert.equal(rrH.n, 4);
  assert.match(rrH.text, /both went reroll in 3 of your 4 bottom-2 games/);
  assert.ok(hs.some((h) => h.level === 'good'), 'a positive reminder is kept');
  for (const h of hs) assert.equal(h.games.length, h.k);

  const four = games.slice(0, 3).map((g) => {
    for (const p of Object.values(g.players)) p.units = [U('Jinx', 4, { star: 3 })];
    return g;
  });
  const h4 = duoHabits([...four, ...games.slice(3)], PLAYERS).find((h) => h.id === 'both-reroll');
  assert.match(h4.text, /4-cost reroll/);
});

test('duoHabits stays quiet on thin data', () => {
  assert.deepEqual(duoHabits([duo(4), duo(3)], PLAYERS), []);
  assert.deepEqual(duoHabits([], { nat: { label: 'Nat' } }), []);
});

test('buildPlan works on sample data and on partial data, without augment stats', () => {
  const sample = JSON.parse(readFileSync(new URL('../data/sample-games.json', import.meta.url)));
  const plan = buildPlan(sample, { set: 'all' });
  assert.ok(plan.comps.nat.length && plan.comps.allison.length);
  assert.ok(plan.pairs.length >= 2 && plan.pairs.length <= 3);
  for (const p of plan.pairs) {
    assert.equal(contest(p.a, p.b).contested, false);
    assert.ok(p.a.n >= 2 && p.b.n >= 2);
  }
  assert.ok(plan.habits.length <= 3);
  assert.doesNotMatch(JSON.stringify(plan.comps), /augment|legend/i);

  // Current set only filters to the newest set.
  const cur = buildPlan(sample);
  assert.equal(cur.set, 15);
  assert.ok(cur.games.every((g) => g.set === 15));

  // Partial: only one player has games.
  const solo = { players: PLAYERS, games: sample.games.filter((g) => g.mode === 'ranked') };
  const p2 = buildPlan(solo, { pool: 'all', set: 'all' });
  assert.ok(p2.comps.nat.length > 0);
  assert.equal(p2.comps.allison.length, 0);
  assert.deepEqual(p2.pairs, []);
  assert.deepEqual(buildPlan({ players: PLAYERS, games: [] }).pairs, []);
});
