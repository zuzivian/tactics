import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SHOP_ODDS, POOL_COPIES, XP_TO_NEXT, unlockSevens, PVP_WIN_GOLD, DISTINCT, makeRng, hashSeed, interest, streakGold, baseIncome, addXp, goldToLevel,
  buildSchedule, makePool, drawShop, starOf, unitPower, strength, newGame, startRound, endRound, roll, buyXp,
  autoplay, debrief, calibrate, habitsFor, rosterFromGames, usableGames, strongPlan, previewPlan, actionOf,
  sendSpare, spareFor, you, partnerOf, DEFAULT_ROSTER, START_HP, cleanName,
  buyShop, sellUnit, sellValue, moveUnit, autoField, unitsAt, freeBench,
} from '../js/trainer-sim.js';

const games = JSON.parse(readFileSync(new URL('../data/games.json', import.meta.url))).games;
const P = (o = {}) => ({ gold: 0, level: 1, xp: 0, ...o });

// ---- RNG ----

test('seeded RNG: same seed, same stream; different seeds differ', () => {
  const a = makeRng('abc');
  const b = makeRng('abc');
  const c = makeRng('abd');
  const xs = Array.from({ length: 50 }, () => a.next());
  assert.deepEqual(Array.from({ length: 50 }, () => b.next()), xs);
  assert.notDeepEqual(Array.from({ length: 50 }, () => c.next()), xs);
  assert.ok(xs.every((x) => x >= 0 && x < 1));
  assert.equal(hashSeed('abc'), hashSeed('abc'));
  const r = makeRng(1);
  const ints = Array.from({ length: 1000 }, () => r.int(6));
  assert.ok(ints.every((n) => Number.isInteger(n) && n >= 0 && n < 6));
  assert.equal(new Set(ints).size, 6);
});

test('a whole game replays identically from its seed', () => {
  const run = (seed) => {
    const g = autoplay(newGame({ seed }));
    return JSON.stringify([g.placement, g.teams.map((t) => [t.hp, t.placement]), g.history.map((h) => [h.round, h.start, h.did])]);
  };
  assert.equal(run('replay-me'), run('replay-me'));
  assert.notEqual(run('replay-me'), run('something-else'));
});

// ---- econ ----

test('interest: 1 per 10 gold, capped at 5', () => {
  assert.deepEqual([0, 9, 10, 19, 20, 49, 50, 99].map(interest), [0, 0, 1, 1, 2, 4, 5, 5]);
});

test('streak gold (Set 19, patch 19.2): 2-4 +1, 5 +2, 6+ +3, either direction', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 9, -2, -4, -5, -7].map(streakGold), [0, 0, 1, 1, 1, 2, 3, 3, 1, 1, 2, 3]);
});

test('XP to reach levels 3-10 matches TFT:Experience: 2/6/10/20/36/60/68/68', () => {
  assert.deepEqual([2, 3, 4, 5, 6, 7, 8, 9].map((l) => XP_TO_NEXT[l]), [2, 6, 10, 20, 36, 60, 68, 68]);
});

test('base income by round', () => {
  assert.equal(baseIncome(1, 2), 2);
  assert.equal(baseIncome(1, 4), 3);
  assert.equal(baseIncome(2, 1), 4);
  assert.equal(baseIncome(3, 5), 5);
});

test('XP: thresholds carry over and level up', () => {
  const p = P({ level: 1 });
  addXp(p, 2);
  assert.deepEqual([p.level, p.xp], [2, 0]);
  addXp(p, 2 + 6 + 4); // to 3, to 4, then 4 into level 4
  assert.deepEqual([p.level, p.xp], [4, 4]);
  assert.equal(goldToLevel(p), 8); // 6 XP left of 10 -> two buys
  assert.equal(goldToLevel(P({ level: 7 })), Math.ceil(XP_TO_NEXT[7] / 4) * 4);
  const max = P({ level: 9 });
  addXp(max, 200);
  assert.deepEqual([max.level, max.xp], [10, 0]);
  assert.equal(goldToLevel(max), Infinity);
});

test('buying XP costs 4, rolling costs 2, both refuse when broke', () => {
  const g = newGame({ seed: 'econ' });
  const me = you(g);
  me.gold = 5;
  me.level = 4;
  assert.equal(buyXp(me), true);
  assert.equal(me.gold, 1);
  assert.equal(buyXp(me), false);
  assert.equal(roll(me, g), false);
  me.gold = 2;
  assert.equal(roll(me, g), true);
  assert.ok(me.gold >= 0);
});

// ---- shop odds ----

test('shop odds rows sum to 1 and tiers open by level', () => {
  for (let l = 1; l <= 10; l++) assert.ok(Math.abs(SHOP_ODDS[l].reduce((a, b) => a + b, 0) - 1) < 1e-9, `level ${l}`);
  assert.equal(SHOP_ODDS[4][3], 0);
  assert.equal(SHOP_ODDS[6][4], 0);
  assert.ok(SHOP_ODDS[8][3] > SHOP_ODDS[7][3]);
  assert.deepEqual(POOL_COPIES, { 1: 30, 2: 25, 3: 18, 4: 10, 5: 9, 7: 9 });
});

test('drawn shops follow the level odds', () => {
  const rng = makeRng('odds');
  const pool = makePool(DEFAULT_ROSTER);
  for (const level of [3, 6, 8]) {
    const counts = [0, 0, 0, 0, 0];
    const N = 4000;
    for (let i = 0; i < N; i++) for (const u of drawShop(level, pool, DEFAULT_ROSTER, rng)) counts[u.cost - 1] += 1;
    SHOP_ODDS[level].forEach((p, i) => {
      assert.ok(Math.abs(counts[i] / (N * 5) - p) < 0.015, `level ${level} cost ${i + 1}: ${counts[i] / (N * 5)} vs ${p}`);
    });
  }
});

// ---- pool depletion ----

test('pool depletion: a champion with no copies left never appears', () => {
  const rng = makeRng('deplete');
  const pool = makePool(DEFAULT_ROSTER);
  const gone = DEFAULT_ROSTER.find((u) => u.cost === 1).name;
  pool.set(gone, 0);
  for (let i = 0; i < 500; i++) for (const u of drawShop(1, pool, DEFAULT_ROSTER, rng)) assert.notEqual(u.name, gone);
});

test('pool depletion: draws are weighted by copies left', () => {
  const rng = makeRng('weights');
  const roster = [{ name: 'A', cost: 1 }, { name: 'B', cost: 1 }];
  const pool = new Map([['A', 30], ['B', 10]]);
  let a = 0;
  let n = 0;
  for (let i = 0; i < 3000; i++) for (const u of drawShop(1, pool, roster, rng)) { n++; if (u.name === 'A') a++; }
  assert.ok(Math.abs(a / n - 0.75) < 0.02, String(a / n));
});

test('pool depletion: an empty tier falls back to a tier with copies', () => {
  const rng = makeRng('empty');
  const roster = [{ name: 'One', cost: 1 }, { name: 'Two', cost: 2 }];
  assert.ok(drawShop(1, new Map([['One', 0], ['Two', 5]]), roster, rng).every((u) => u.name === 'Two'));
  assert.deepEqual(drawShop(1, new Map([['One', 0], ['Two', 0]]), roster, rng), [null, null, null, null, null]);
});

test('copies are conserved between the shared pool and every player', () => {
  const g = autoplay(newGame({ seed: 'conserve' }));
  for (const u of g.roster) {
    const held = g.players.reduce((n, p) => n + (p.copies.get(u.name) || 0), 0);
    assert.equal(held + g.pool.get(u.name), POOL_COPIES[u.cost], u.name);
  }
});

test('opponents take units from the pool too', () => {
  const g = newGame({ seed: 'opp' });
  for (let i = 0; i < 12 && !g.over; i++) { startRound(g); endRound(g); }
  const oppHeld = g.players.slice(2).reduce((n, p) => n + [...p.copies.values()].reduce((a, b) => a + b, 0), 0);
  assert.ok(oppHeld > 20, String(oppHeld));
});

// ---- boards, schedule, game ----

test('stars and unit power; only `level` units count toward strength', () => {
  assert.deepEqual([1, 2, 3, 8, 9].map(starOf), [1, 1, 2, 2, 3]);
  assert.ok(unitPower(1, 2) > unitPower(2, 1));
  assert.ok(unitPower(4, 1) > unitPower(1, 1));
  const p = { level: 2, copies: new Map([['A', 3], ['B', 1], ['C', 1]]), costOf: new Map([['A', 1], ['B', 1], ['C', 5]]) };
  assert.equal(strength(p), unitPower(5, 1) + unitPower(1, 2));
});

test('schedule: carousel at x-4, PvE at x-7 and in stage 1', () => {
  const s = buildSchedule();
  assert.equal(s[0].kind, 'carousel');
  assert.deepEqual(s.slice(1, 4).map((r) => r.kind), ['pve', 'pve', 'pve']);
  assert.equal(s.find((r) => r.stage === 3 && r.round === 4).kind, 'carousel');
  assert.equal(s.find((r) => r.stage === 3 && r.round === 7).kind, 'pve');
});

test('income is paid at the start of each planning round', () => {
  const g = newGame({ seed: 'income' });
  const t = startRound(g);
  assert.equal(t.round, '1-2');
  assert.equal(you(g).lastIncome.base, 2);
  assert.equal(t.start.level, 2); // 2 passive XP takes you from 1 to 2
});

test('Double Up: shared team HP, four team placements', () => {
  const g = autoplay(newGame({ seed: 'elim' }));
  assert.equal(g.over, true);
  assert.deepEqual(g.teams.map((t) => t.placement).sort(), [1, 2, 3, 4]);
  assert.ok(g.teams.every((t) => t.hp <= START_HP));
  assert.equal(g.placement, g.teams[0].placement);
});

test('strong line: levels on timing, keeps 50 when healthy, spends at 20 HP', () => {
  const me = { level: 5, xp: 0, gold: 40, rolledDown: false };
  const pl = strongPlan(me, { idx: 32, hp: 80, offsets: {} });
  assert.equal(pl.level, 6);
  const pv = previewPlan(me, pl);
  assert.deepEqual([pv.xpBuys, pv.rolls], [5, 0]);
  assert.equal(actionOf(pv), 'level');
  const rich = previewPlan({ level: 6, xp: 0, gold: 60 }, strongPlan({ level: 6 }, { idx: 33, hp: 80, offsets: {} }));
  assert.deepEqual([rich.xpBuys, rich.rolls], [0, 5]);
  const dying = previewPlan({ level: 8, xp: 0, gold: 30 }, strongPlan({ level: 8 }, { idx: 53, hp: 18, offsets: {} }));
  assert.equal(dying.rolls, 15);
  assert.equal(strongPlan({ level: 8 }, { idx: 51, hp: 35, offsets: {} }).level, 8); // no 9 below 40 HP
});

test('the strong line beats never spending over seeded runs', () => {
  const avg = (policy) => {
    let sum = 0;
    for (let i = 0; i < 30; i++) sum += autoplay(newGame({ seed: `cmp${i}` }), policy).placement;
    return sum / 30;
  };
  assert.ok(avg('standard') < avg('hold'));
});

test('debrief: rounds that left the strong line, and gold at death', () => {
  const g = autoplay(newGame({ seed: 'deb' }), 'hold');
  const d = debrief(g);
  assert.ok(d.rounds > 5);
  assert.ok(d.diffs.length > 0);
  assert.ok(d.diffs.every((r) => r.you === 'hold' && r.line !== 'hold'));
  assert.equal(typeof d.goldAtDeath, 'number');
  if (g.teams[0].hp <= 0) assert.equal(d.deadWithGold, d.goldAtDeath >= 10);
});

// ---- manual shop, bench and board (the human seat) ----

function manualGame(seed = 'manual') {
  const g = newGame({ seed });
  const me = you(g);
  me.gold = 100;
  me.level = 5;
  return { g, me };
}
const shopOf = (...names) => names.map((n) => ({ name: n, cost: DEFAULT_ROSTER.find((u) => u.name === n).cost }));

test('buying a shop slot puts the unit on the bench, pays, and takes it from the pool', () => {
  const { g, me } = manualGame();
  me.shop = shopOf('Annie', 'Vi', 'Jinx', 'Ahri', 'Lux');
  const before = g.pool.get('Jinx');
  assert.equal(buyShop(me, g, 2), true);
  assert.equal(me.gold, 96);
  assert.equal(me.shop[2], null);
  assert.equal(g.pool.get('Jinx'), before - 1);
  assert.deepEqual(me.units.map((u) => [u.name, u.star, u.loc]), [['Jinx', 1, { t: 'bench', i: 0 }]]);
  assert.equal(buyShop(me, g, 2), false); // empty slot
  me.gold = 1;
  assert.equal(buyShop(me, g, 3), false); // can't afford
});

test('star-up: 3 copies make a 2-star, 3 two-stars make a 3-star', () => {
  const { g, me } = manualGame();
  for (let i = 0; i < 3; i++) { me.shop = shopOf('Vi'); buyShop(me, g, 0); }
  assert.deepEqual(me.units.map((u) => [u.name, u.star]), [['Vi', 2]]);
  assert.equal(me.copies.get('Vi'), 3);
  for (let i = 0; i < 6; i++) { me.shop = shopOf('Vi'); buyShop(me, g, 0); }
  assert.deepEqual(me.units.map((u) => [u.name, u.star]), [['Vi', 3]]);
  assert.equal(me.copies.get('Vi'), 9);
  assert.equal(unitsAt(me, 'bench').length, 1);
});

test('star-up keeps the copy that is already on the board', () => {
  const { g, me } = manualGame();
  me.shop = shopOf('Lux'); buyShop(me, g, 0);
  const first = me.units[0];
  assert.equal(moveUnit(me, first.id, { t: 'board', r: 2, c: 3 }), true);
  me.shop = shopOf('Lux', 'Lux'); buyShop(me, g, 0); buyShop(me, g, 1);
  assert.equal(me.units.length, 1);
  assert.deepEqual([me.units[0].id, me.units[0].star, me.units[0].loc], [first.id, 2, { t: 'board', r: 2, c: 3 }]);
});

test('full bench blocks a buy unless it completes a star-up', () => {
  const { g, me } = manualGame();
  const fill = ['Annie', 'Ziggs', 'Poppy', 'Kayle', 'Nomsy', 'Lillia', 'Seraphine', 'Vi', 'Vi'];
  for (const n of fill) { me.shop = shopOf(n); assert.equal(buyShop(me, g, 0), true, n); }
  assert.equal(freeBench(me), -1);
  me.shop = shopOf('Darius');
  assert.equal(buyShop(me, g, 0), false);
  me.shop = shopOf('Vi');
  assert.equal(buyShop(me, g, 0), true);
  assert.ok(me.units.some((u) => u.name === 'Vi' && u.star === 2));
  assert.equal(unitsAt(me, 'bench').length, 8);
});

test('sell: refunds cost (upgraded non-1-costs lose 1) and returns copies to the pool', () => {
  assert.equal(sellValue({ cost: 3, star: 1 }), 3);
  assert.equal(sellValue({ cost: 3, star: 2 }), 8);
  assert.equal(sellValue({ cost: 1, star: 2 }), 3);
  assert.equal(sellValue({ cost: 2, star: 3 }), 17);
  const { g, me } = manualGame();
  for (let i = 0; i < 3; i++) { me.shop = shopOf('Garen'); buyShop(me, g, 0); }
  const pool = g.pool.get('Garen');
  const gold = me.gold;
  assert.equal(sellUnit(me, g, me.units[0].id), true);
  assert.equal(me.gold, gold + 8);
  assert.equal(g.pool.get('Garen'), pool + 3);
  assert.equal(me.units.length, 0);
  assert.equal(me.copies.size, 0);
  assert.equal(sellUnit(me, g, 999), false);
});

test('board: moves and swaps, capped at your level; position does not change strength', () => {
  const { g, me } = manualGame();
  me.level = 2;
  for (const n of ['Jinx', 'Ahri', 'Annie']) { me.shop = shopOf(n); buyShop(me, g, 0); }
  const [jinx, ahri, annie] = me.units;
  assert.equal(moveUnit(me, jinx.id, { t: 'board', r: 0, c: 0 }), true);
  assert.equal(moveUnit(me, ahri.id, { t: 'board', r: 3, c: 6 }), true);
  assert.equal(moveUnit(me, annie.id, { t: 'board', r: 1, c: 1 }), false); // board full at level 2
  const s1 = strength(me);
  assert.equal(moveUnit(me, annie.id, { t: 'board', r: 0, c: 0 }), true); // swap with Jinx
  assert.deepEqual(jinx.loc.t, 'bench');
  assert.equal(moveUnit(me, jinx.id, { t: 'board', r: 0, c: 0 }), true); // swap back
  assert.equal(moveUnit(me, jinx.id, { t: 'board', r: 2, c: 4 }), true); // reposition
  assert.equal(strength(me), s1);
  assert.equal(moveUnit(me, jinx.id, { t: 'board', r: 9, c: 0 }), false);
  assert.equal(moveUnit(me, jinx.id, { t: 'bench', i: 9 }), false);
});

test('open board slots are filled from the bench before a fight', () => {
  const { g, me } = manualGame();
  for (const n of ['Annie', 'Jinx', 'Lux']) { me.shop = shopOf(n); buyShop(me, g, 0); }
  me.level = 2;
  autoField(me);
  assert.deepEqual(unitsAt(me, 'board').map((u) => u.name).sort(), ['Jinx', 'Lux']);
  assert.equal(strength(me), unitPower(4, 1) + unitPower(3, 1));
});

test('rolling never buys for you; the free shop each round is yours to buy from', () => {
  const g = newGame({ seed: 'nobuy' });
  const t = startRound(g);
  const me = you(g);
  assert.ok(t);
  const n = me.units.length; // the 1-1 carousel unit
  assert.ok(n <= 1);
  assert.equal(me.shop.filter(Boolean).length, 5);
  me.gold = 10;
  roll(me, g);
  assert.equal(me.units.length, n);
  assert.equal(me.gold, 8);
});

test('send to partner moves one bench unit they hold', () => {
  const { g, me } = manualGame('send');
  const pt = partnerOf(g);
  pt.costOf.set('Vi', 2);
  pt.copies = new Map([['Vi', 1]]);
  me.shop = shopOf('Vi', 'Lux'); buyShop(me, g, 0); buyShop(me, g, 1);
  assert.equal(spareFor(me, pt).name, 'Vi');
  assert.equal(sendSpare(me, pt), 'Vi');
  assert.equal(pt.copies.get('Vi'), 2);
  assert.deepEqual(me.units.map((u) => u.name), ['Lux']);
  assert.equal(sendSpare(me, pt), null);
});

// ---- calibration from their games ----

test('calibration: Double Up together only, revival queues excluded', () => {
  const fake = [
    { mode: 'doubleup', together: true, queueId: 1160, set: 19, players: {} },
    { mode: 'revival', together: true, queueId: 6110, set: 4, players: {} },
    { mode: 'doubleup', together: true, queueId: 6120, set: 7, players: {} },
    { mode: 'doubleup', together: false, queueId: 1160, set: 19, players: {} },
  ];
  assert.equal(usableGames(fake).length, 1);
  const c = calibrate(games);
  assert.ok(c.beta >= 0.5 && c.beta <= 2);
  for (const v of Object.values(c.offsets)) assert.ok([-1, 0, 1].includes(v));
  assert.deepEqual(calibrate([]), { n: 0, offsets: { 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 }, fitted: 1, beta: 1 });
});

test('partner habits and roster come from their data', () => {
  const h = habitsFor(games, 'allison');
  assert.ok(h.hoard >= 0 && h.hoard <= 30);
  assert.ok(h.dieWithGoldRate >= 0 && h.dieWithGoldRate <= 1);
  const { roster } = rosterFromGames(games);
  for (let c = 1; c <= 5; c++) assert.ok(roster.filter((u) => u.cost === c).length >= 4);
  assert.deepEqual(rosterFromGames([]).roster, DEFAULT_ROSTER);
  assert.ok(roster.every((u) => !/^DA |\d/.test(u.name)), 'clean names');
  assert.deepEqual(['DA Lillia19', 'DA 18 Ashe', 'DA Lux18 Base', 'Seraphine19 Indie', 'Jarvan IV', 'K Sante'].map(cleanName), ['Lillia', 'Ashe', 'Lux', 'Seraphine', 'Jarvan IV', 'K Sante']);
});

// ---- roster, traits and synergies (js/trainer-roster.js) ----

import {
  rosterFromDdragon, rosterFromCdragon, rosterFromGames as fallbackRoster, mergeRoster, indexRoster, traitCounts,
  traitStatus, synergies, advancingTraits, goldBand, TFT_SET,
} from '../js/trainer-roster.js';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchIcons, rosterSource } from '../scripts/fetch-icons.mjs';

const FIX = {
  set: 19,
  source: 'test',
  champions: [
    { name: 'Ann', cost: 1, traits: ['Arc', 'Guard'] },
    { name: 'Bo', cost: 1, traits: ['Arc'] },
    { name: 'Cy', cost: 2, traits: ['Guard'] },
    { name: 'Di', cost: 3, traits: ['Arc', 'Sharp'] },
    { name: 'Ed', cost: 4, traits: ['Sharp'] },
  ],
  traits: [
    { name: 'Arc', desc: 'Spell power', breakpoints: [{ min: 2, style: 1 }, { min: 4, style: 3 }] },
    { name: 'Guard', breakpoints: [{ min: 2 }, { min: 4 }, { min: 6 }] },
    { name: 'Sharp', breakpoints: [{ min: 2 }] },
  ],
};
const IDX = indexRoster(FIX);

test('trait counting: unique champions only, whatever their star or copies', () => {
  const c = traitCounts(['Ann', 'Ann', 'Bo', 'Cy'], IDX);
  assert.deepEqual(Object.fromEntries(c), { Arc: 2, Guard: 2 });
  assert.equal(traitCounts(['Unknown'], IDX).size, 0);
});

test('trait breakpoints: tier, style, next breakpoint', () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((n) => { const s = traitStatus('Arc', n, IDX); return [s.tier, s.style, s.next, s.active]; }),
    [[0, 0, 2, false], [1, 1, 4, true], [1, 1, 4, true], [2, 3, null, true], [2, 3, null, true]],
  );
  const g = traitStatus('Guard', 6, IDX);
  assert.deepEqual([g.tier, g.tiers, g.next], [3, 3, null]);
  assert.ok(g.style >= 1 && g.style <= 4);
  assert.deepEqual([traitStatus('Nope', 3, IDX).tier, traitStatus('Nope', 3, IDX).next], [0, null]);
});

test('synergies: active first, then style and count', () => {
  const s = synergies(['Ann', 'Bo', 'Di', 'Cy'], IDX);
  assert.deepEqual(s.map((t) => [t.name, t.count, t.active]), [['Arc', 3, true], ['Guard', 2, true], ['Sharp', 1, false]]);
});

test('shop highlight: traits that would advance yours, not for a champion you already field', () => {
  assert.deepEqual(advancingTraits('Di', ['Ann'], IDX), ['Arc']);
  assert.deepEqual(advancingTraits('Ed', ['Ann'], IDX), []);
  assert.deepEqual(advancingTraits('Ann', ['Ann', 'Bo'], IDX), []);
});

test('gold bands for scouting', () => {
  assert.deepEqual([0, 9, 10, 29, 30, 49, 50, 90].map(goldBand), ['0–9', '0–9', '10–29', '10–29', '30–49', '30–49', '50+', '50+']);
});

test('Data Dragon roster: newest set, costs; traits and abilities when present', () => {
  const champ = { data: {
    a: { id: 'TFT18_Old', name: 'Old', tier: 2, image: {} },
    b: { id: 'TFT19_Ann', name: 'Ann', tier: 1, traits: ['TFT19_Arc'], ability: { name: 'Zap', desc: 'Deals <magicDamage>@Dmg@</magicDamage> damage.' }, image: {} },
    c: { id: 'TFT19_Bo', name: 'Bo', tier: 3, image: {} },
    d: { id: 'TFT19_Dummy', name: 'Target Dummy', tier: 0, image: {} },
  } };
  const trait = { data: { x: { id: 'TFT19_Arc', name: 'Arc', desc: 'Spell <b>power</b>', effects: [{ minUnits: 4, style: 3 }, { minUnits: 2, style: 1 }] }, y: { id: 'TFT18_Gone', name: 'Gone' } } };
  const r = rosterFromDdragon(champ, trait);
  assert.equal(r.set, 19);
  assert.deepEqual(r.champions.map((c) => [c.name, c.cost, c.traits]), [['Ann', 1, ['Arc']], ['Bo', 3, []]]);
  assert.deepEqual(r.champions[0].ability, { name: 'Zap', desc: 'Deals ? damage.' });
  assert.deepEqual(r.traits.map((t) => [t.name, t.desc, t.breakpoints.map((b) => b.min)]), [['Arc', 'Spell power', [2, 4]]]);
  assert.equal(rosterFromDdragon({ data: {} }, {}), null);
});

test('CommunityDragon roster: current set, abilities, trait rows per breakpoint, defensive', () => {
  const ch = (name, cost, traits, extra = {}) => ({ name, cost, traits, ...extra });
  const five = (prefix) => [1, 2, 3, 4, 5].map((c) => ch(`${prefix}${c}`, c, ['Arc']));
  const json = { setData: [
    { number: 18, champions: five('Old'), traits: [] },
    { number: 19, mutator: 'TFTSet19_Event', champions: five('Evt'), traits: [] },
    { number: 19, mutator: 'TFTSet19', champions: [
      ch('Ann', 1, ['Arc'], { ability: { name: 'Zap', desc: 'Deal <magicDamage>@Damage@</magicDamage> and gain @Shield*100@% shield, @Mystery@.', variables: [{ name: 'Damage', value: [0, 100, 150, 225] }, { name: 'Shield', value: [0.2, 0.2, 0.2] }] } }),
      ...five('Ok'),
      ch('Golem', 8, []),
      ch('', 2, ['Arc']),
      null,
    ], traits: [
      { name: 'Arc', desc: 'Arcanists gain power.<br><row>(@MinUnits@) @AP@ Ability Power</row><row>(@MinUnits@) @AP@ Ability Power</row>',
        effects: [{ minUnits: 4, maxUnits: 25000, style: 3, variables: { AP: 50 } }, { minUnits: 2, maxUnits: 3, style: 1, variables: { AP: 20 } }] },
      { name: 'Solo', desc: 'Alone: <expandRow>(@MinUnits@) +@Bonus*100@% damage</expandRow>', effects: [{ minUnits: 1, variables: { Bonus: 0.15 } }] },
      { name: 'Broken', effects: 'nope' },
    ] },
  ] };
  const r = rosterFromCdragon(json);
  assert.equal(r.set, 19);
  assert.equal(r.champions.length, 6, 'only real champions of the TFTSet19 entry');
  assert.ok(!r.champions.some((c) => c.name.startsWith('Evt')));
  assert.deepEqual(r.champions[0], { name: 'Ann', cost: 1, traits: ['Arc'], ability: { name: 'Zap', desc: 'Deal 100/150/225 and gain 20% shield, ?.' } });
  const arc = r.traits.find((t) => t.name === 'Arc');
  assert.equal(arc.desc, 'Arcanists gain power.');
  assert.deepEqual(arc.breakpoints, [{ min: 2, max: 3, style: 1, desc: '(2) 20 Ability Power' }, { min: 4, max: null, style: 3, desc: '(4) 50 Ability Power' }]);
  assert.deepEqual(r.traits.find((t) => t.name === 'Solo').breakpoints[0].desc, '(1) +15% damage');
  assert.deepEqual(r.traits.find((t) => t.name === 'Broken').breakpoints, []);
  assert.equal(rosterFromCdragon({}), null);
  assert.equal(rosterFromCdragon({ setData: 'x' }), null);
  assert.equal(rosterFromCdragon(null), null);
});

test('fallback roster: committed file matches the generator and covers every cost', () => {
  const committed = JSON.parse(readFileSync(new URL('../data/trainer-roster.json', import.meta.url)));
  assert.deepEqual(committed, JSON.parse(JSON.stringify(fallbackRoster(games))));
  for (let c = 1; c <= 5; c++) assert.ok(committed.champions.filter((u) => u.cost === c).length >= 4, `cost ${c}`);
  assert.ok(committed.champions.some((u) => u.traits.length));
  assert.ok(committed.traits.every((t) => t.breakpoints.every((b, i, a) => i === 0 || b.min > a[i - 1].min)));
  assert.equal(fallbackRoster([]), null);
});

test('fallback roster inference: traits that travel with a unit, unique traits, breakpoints', () => {
  const board = (units, traits) => ({ units: units.map(([name, cost]) => ({ name, cost })), traits });
  const gamesFix = [1, 2, 3].map((i) => ({ set: 20, mode: 'doubleup', players: {
    a: board([['Ann', 1], ['Bo', 2]], [{ name: 'Arc', units: 2, tier: 1 }, { name: 'Ann (unique)', units: 1, tier: 1 }]),
    b: board([['Cy', 3], ['Bo', 2]], [{ name: 'Guard', units: 2 + (i % 2) * 2, tier: 1 + (i % 2) }]),
  } }));
  assert.equal(fallbackRoster(gamesFix), null, 'pinned to set 19 by default');
  const r = fallbackRoster(gamesFix, { set: 20 });
  assert.equal(r.set, 20);
  const ann = r.champions.find((c) => c.name === 'Ann');
  assert.ok(ann.traits.includes('Ann (unique)'));
  assert.ok(ann.traits.includes('Arc'));
  assert.ok(!r.champions.find((c) => c.name === 'Bo').traits.includes('Ann (unique)'));
  assert.deepEqual(r.traits.find((t) => t.name === 'Guard').breakpoints.map((b) => b.min), [2, 4]);
});

test('merge: live roster keeps its data, missing traits come from the fallback', () => {
  const live = { set: 19, source: 'Data Dragon', champions: [{ name: 'Ann', cost: 1, traits: [] }, { name: 'Zed', cost: 5, traits: ['Ninja'] }], traits: [{ name: 'Ninja', breakpoints: [{ min: 1 }] }] };
  const m = mergeRoster(live, FIX);
  assert.deepEqual(m.champions.map((c) => [c.name, c.traits]), [['Ann', ['Arc', 'Guard']], ['Zed', ['Ninja']]]);
  assert.ok(m.traits.some((t) => t.name === 'Arc') && m.traits.some((t) => t.name === 'Ninja'));
  assert.match(m.source, /inferred/);
  assert.equal(mergeRoster(null, FIX), FIX);
  assert.equal(mergeRoster(live, null), live);
});

test('build writes assets/tft/roster.js (or a null roster on failure)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tactics-roster-'));
  mkdirSync(join(dir, 'data'));
  writeFileSync(join(dir, 'data', 'sample-games.json'), JSON.stringify({ games: [] }));
  const DD = {
    'tft-champion': { data: { a: { id: 'TFT19_Ann', name: 'Ann', tier: 1, traits: ['Arc'], image: { full: 'a.png', group: 'tft-champion' } } } },
    'tft-trait': { data: { t: { id: 'TFT19_Arc', name: 'Arc', effects: [{ minUnits: 2 }], image: { full: 't.png', group: 'tft-trait' } } } },
    'tft-item': { data: {} },
    'tft-augments': { data: {} },
  };
  const f = async (url) => {
    if (url.endsWith('/api/versions.json')) return { ok: true, json: async () => ['19.1.1'] };
    const m = url.match(/data\/en_US\/(.+)\.json$/);
    if (m) return { ok: true, json: async () => DD[m[1]] };
    return { ok: true, arrayBuffer: async () => new Uint8Array([1]).buffer };
  };
  const res = await fetchIcons({ root: pathToFileURL(`${dir}/`), fetchImpl: f, log: () => {} });
  assert.equal(res.ok, true);
  const mod = await import(pathToFileURL(join(dir, 'assets/tft/roster.js')));
  assert.deepEqual(mod.ROSTER.champions, [{ name: 'Ann', cost: 1, traits: ['Arc'] }]);
  const icons = await import(pathToFileURL(join(dir, 'assets/tft/manifest.js')));
  assert.ok(icons.ICONS.champion.ann, 'roster champions get icons too');
  assert.match(rosterSource(null, null), /ROSTER = null/);
  rmSync(dir, { recursive: true });
});

test('build: CommunityDragon roster when it answers, Data Dragon fields when it fails or is off', async () => {
  const DD = {
    'tft-champion': { data: { a: { id: 'TFT19_Ann', name: 'Ann', tier: 1, image: { full: 'a.png', group: 'tft-champion' } } } },
    'tft-trait': { data: {} }, 'tft-item': { data: {} }, 'tft-augments': { data: {} },
  };
  const CD = { setData: [{ number: 19, champions: ['Ann', 'Bo', 'Cy', 'Di', 'Ed', 'Fi', 'Gu', 'Ha', 'Io', 'Jo', 'Ki', 'Lu', 'Mo', 'Ny', 'Ox', 'Pi', 'Qu', 'Ra', 'Si', 'Ty'].map((name, i) => ({ name, cost: (i % 5) + 1, traits: ['Arc'] })), traits: [{ name: 'Arc', effects: [{ minUnits: 2 }] }] }] };
  const run = async (cdragon, env) => {
    const dir = mkdtempSync(join(tmpdir(), 'tactics-cd-'));
    mkdirSync(join(dir, 'data'));
    writeFileSync(join(dir, 'data', 'sample-games.json'), JSON.stringify({ games: [] }));
    const f = async (url) => {
      if (url.includes('communitydragon')) { if (cdragon === 'fail') throw new Error('offline'); return { ok: true, json: async () => cdragon }; }
      if (url.endsWith('/api/versions.json')) return { ok: true, json: async () => ['19.1.1'] };
      const m = url.match(/data\/en_US\/(.+)\.json$/);
      if (m) return { ok: true, json: async () => DD[m[1]] };
      return { ok: true, arrayBuffer: async () => new Uint8Array([1]).buffer };
    };
    const prev = process.env.TFT_ROSTER_CDRAGON;
    if (env != null) process.env.TFT_ROSTER_CDRAGON = env; else delete process.env.TFT_ROSTER_CDRAGON;
    try {
      const res = await fetchIcons({ root: pathToFileURL(`${dir}/`), fetchImpl: f, log: () => {} });
      const mod = await import(`${pathToFileURL(join(dir, 'assets/tft/roster.js'))}?${Math.random()}`);
      return { res, roster: mod.ROSTER };
    } finally {
      if (prev == null) delete process.env.TFT_ROSTER_CDRAGON; else process.env.TFT_ROSTER_CDRAGON = prev;
      rmSync(dir, { recursive: true });
    }
  };
  const ok = await run(CD);
  assert.equal(ok.res.ok, true);
  assert.equal(ok.roster.source, 'CommunityDragon');
  assert.equal(ok.roster.champions.length, 20);
  const failed = await run('fail');
  assert.equal(failed.res.ok, true, 'icons still succeed');
  assert.equal(failed.roster.source, 'Data Dragon');
  const off = await run(CD, '0');
  assert.equal(off.roster.source, 'Data Dragon');
  const thin = await run({ setData: [{ number: 19, champions: [{ name: 'Ann', cost: 1, traits: ['Arc'] }] }] });
  assert.equal(thin.roster.source, 'Data Dragon');
});

test('set pin: Set 19 by default; CommunityDragon picks the standard 19 entry over 20 and 19-event', () => {
  assert.equal(TFT_SET, 19);
  const five = (p, traits = ['Arc']) => [1, 2, 3, 4, 5, 1].map((c, i) => ({ name: `${p}${i}`, cost: c, traits }));
  const json = { setData: [
    { number: 20, mutator: 'TFTSet20', champions: five('Next'), traits: [] },
    { number: 19, mutator: 'TFTSet19_Event', champions: [...five('Evt'), ...five('EvtB')], traits: [] },
    { number: 19, mutator: 'TFTSet19', champions: five('Std'), traits: [{ name: 'Arc', effects: [{ minUnits: 2 }] }] },
    { number: 19, mutator: 'TFTSet19_Revival', champions: five('Rev'), traits: [] },
    { number: 1, mutator: 'TFTTutorial', champions: five('Tut'), traits: [] },
  ] };
  const r = rosterFromCdragon(json);
  assert.deepEqual([r.set, r.mutator], [19, 'TFTSet19']);
  assert.ok(r.champions.every((c) => c.name.startsWith('Std')));
  assert.equal(rosterFromCdragon(json, { set: 20 }).mutator, 'TFTSet20');
  assert.equal(rosterFromCdragon({ setData: [json.setData[0]] }), null, 'no set 19 entry -> null, not set 20');
  // Without a standard mutator, a non-variant entry beats an event one.
  const noStd = { setData: [json.setData[1], { number: 19, mutator: 'Set19Core', champions: five('Core'), traits: [] }] };
  assert.equal(rosterFromCdragon(noStd).mutator, 'Set19Core');
});

test('set pin: Data Dragon keeps only TFT19_ champions and traits', () => {
  const champ = { data: {
    a: { id: 'TFT19_Ann', name: 'Ann', tier: 1 },
    b: { id: 'TFT20_Pbe', name: 'Pbe', tier: 2 },
    c: { id: 'TFTEvent19_Odd', name: 'Odd', tier: 3 },
    d: { id: 'TFT9_Old', name: 'Old', tier: 1 },
  } };
  const trait = { data: { x: { id: 'TFT19_Arc', name: 'Arc' }, y: { id: 'TFT20_New', name: 'New' } } };
  const r = rosterFromDdragon(champ, trait);
  assert.deepEqual([r.set, r.champions.map((c) => c.name), r.traits.map((t) => t.name)], [19, ['Ann'], ['Arc']]);
  assert.equal(rosterFromDdragon({ data: { b: champ.data.b } }, trait), null);
});

test('set pin: fallback roster uses set 19 games only', () => {
  const g = (set, name) => ({ set, mode: 'doubleup', players: { a: { units: [{ name, cost: 1 }], traits: [] } } });
  const r = fallbackRoster([g(19, 'Keep'), g(20, 'Drop'), g(19, 'Keep2'), { ...g(19, 'Rev'), mode: 'revival' }]);
  assert.deepEqual(r.champions.map((c) => c.name).sort(), ['Keep', 'Keep2']);
  assert.equal(r.set, 19);
});

// ---- Set 19 verified values (patch 19.2) ----

test('shop odds: the verified Set 19 table, row by row', () => {
  const pct = (l) => SHOP_ODDS[l].map((p) => Math.round(p * 100));
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(pct), [
    [100, 0, 0, 0, 0], [100, 0, 0, 0, 0], [75, 25, 0, 0, 0], [55, 30, 15, 0, 0], [45, 33, 20, 2, 0],
    [30, 40, 25, 5, 0], [16, 30, 43, 10, 1], [15, 20, 32, 30, 3], [10, 17, 25, 33, 15], [5, 10, 20, 40, 25],
  ]);
  assert.deepEqual(DISTINCT, { 1: 15, 2: 18, 3: 16, 4: 22, 5: 19, 7: 4 });
});

test('level 7 shops follow the new 16/30/43/10/1 row', () => {
  const rng = makeRng('lvl7');
  const pool = makePool(DEFAULT_ROSTER);
  const counts = [0, 0, 0, 0, 0];
  const N = 8000;
  for (let i = 0; i < N; i++) for (const u of drawShop(7, pool, DEFAULT_ROSTER, rng)) counts[u.cost - 1] += 1;
  [0.16, 0.30, 0.43, 0.10, 0.01].forEach((p, i) => assert.ok(Math.abs(counts[i] / (N * 5) - p) < 0.012, `cost ${i + 1}: ${counts[i] / (N * 5)}`));
});

const SEVENS = [...DEFAULT_ROSTER, { name: 'Seven A', cost: 7 }, { name: 'Seven B', cost: 7 }];

test('7-costs: in the pool with 9 copies, never shopped while locked', () => {
  const pool = makePool(SEVENS);
  assert.equal(pool.get('Seven A'), 9);
  const rng = makeRng('locked');
  for (let i = 0; i < 2000; i++) for (const u of drawShop(10, pool, SEVENS, rng)) assert.notEqual(u.cost, 7);
});

test('7-costs: once unlocked they roll in the 5-cost column, weighted by copies', () => {
  const pool = makePool(SEVENS);
  const rng = makeRng('unlocked');
  let fiveCol = 0;
  let sevens = 0;
  let all = 0;
  for (let i = 0; i < 6000; i++) {
    for (const u of drawShop(10, pool, SEVENS, rng, { sevens: true })) {
      all++;
      if (u.cost === 5 || u.cost === 7) fiveCol++;
      if (u.cost === 7) sevens++;
    }
  }
  assert.ok(Math.abs(fiveCol / all - 0.25) < 0.015, `5-cost column ${fiveCol / all}`); // the column's odds don't change
  const fives = DEFAULT_ROSTER.filter((u) => u.cost === 5).length;
  const expected = (2 * 9) / (2 * 9 + fives * 9);
  assert.ok(Math.abs(sevens / fiveCol - expected) < 0.03, `7s within column ${sevens / fiveCol} vs ${expected}`);
  // Nothing at level 4 can reach the 5-cost column, unlocked or not.
  for (let i = 0; i < 500; i++) for (const u of drawShop(4, pool, SEVENS, rng, { sevens: true })) assert.ok(u.cost <= 3);
});

test('7-costs: unlock is per player and flows through rolls', () => {
  const g = newGame({ seed: 'seven', roster: SEVENS });
  const me = you(g);
  me.level = 10;
  me.gold = 1000;
  for (let i = 0; i < 200; i++) roll(me, g);
  assert.ok(!me.shop.some((u) => u?.cost === 7));
  unlockSevens(me);
  let seen = false;
  for (let i = 0; i < 300 && !seen; i++) { roll(me, g); seen = me.shop.some((u) => u?.cost === 7); }
  assert.ok(seen, 'a 7-cost shows up after unlocking');
  assert.ok(!partnerOf(g).unlocked7);
});

test('PvP wins pay +1 gold on top of income', () => {
  assert.equal(PVP_WIN_GOLD, 1);
  const g = newGame({ seed: 'pvpgold' });
  while (startRound(g)?.kind !== 'pvp') endRound(g);
  const golds = g.players.map((p) => p.gold);
  endRound(g);
  const winners = new Set(g.log.filter((r) => !r.ghost || r.winner === r.a).map((r) => r.winner));
  for (const [i, p] of g.players.entries()) {
    if (winners.has(p.id)) assert.equal(p.gold, golds[i] + 1, p.id);
  }
  assert.ok(winners.size > 0);
});

test('ability text: computed CommunityDragon names fall back to base variables; nameless abilities kept', () => {
  const champ = (name, ability) => ({ name, cost: 1, traits: ['Arc'], ability });
  const others = [2, 3, 4, 5, 1].map((c, i) => ({ name: `X${i}`, cost: c, traits: ['Arc'] }));
  const json = { setData: [{ number: 19, mutator: 'TFTSet19', champions: [
    champ('Mod', { name: 'Smash', desc: 'Deals @ModifiedDamage@ (@TotalHeal@ heal) to @NumTargets@ foes; @TFTUnitProperty.item:Odd@.', variables: [{ name: 'Damage', value: [0, 200, 300, 500, 0] }, { name: 'BaseHeal', value: 40 }, { name: 'NumTargets', value: [3, 3, 3, 3] }] }),
    champ('Noname', { name: '', desc: 'Passive: gain @Armor@ armor.', variables: [{ name: 'Armor', value: 25 }] }),
    champ('Empty', { name: '', desc: '' }),
    ...others,
  ], traits: [] }] };
  const r = rosterFromCdragon(json);
  const by = Object.fromEntries(r.champions.map((c) => [c.name, c]));
  assert.equal(by.Mod.ability.desc, 'Deals 200/300/500 (40 heal) to 3 foes; ?.');
  assert.deepEqual(by.Noname.ability, { name: 'Ability', desc: 'Passive: gain 25 armor.' });
  assert.equal(by.Empty.ability, undefined);
});

test('synergy lineup counts bench units that will auto-fill open slots', async () => {
  const { fightLineup } = await import('../js/trainer-sim.js');
  const g = newGame({ seed: 'lineup' });
  const me = you(g);
  me.level = 3;
  me.gold = 100;
  me.units = [];
  me.shop = [{ name: 'Jinx', cost: 4 }, { name: 'Annie', cost: 1 }, { name: 'Lux', cost: 3 }, { name: 'Vi', cost: 2 }, null];
  for (let i = 0; i < 4; i++) buyShop(me, g, i);
  moveUnit(me, me.units.find((u) => u.name === 'Annie').id, { t: 'board', r: 3, c: 0 });
  const l = fightLineup(me);
  assert.deepEqual(l.map((u) => [u.name, u.auto]), [['Annie', false], ['Jinx', true], ['Lux', true]]);
  assert.equal(me.units.filter((u) => u.loc.t === 'board').length, 1, 'preview does not move units');
});
