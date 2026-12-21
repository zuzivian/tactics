import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SHOP_ODDS, POOL_COPIES, XP_TO_NEXT, makeRng, hashSeed, interest, streakGold, baseIncome, addXp, goldToLevel,
  buildSchedule, makePool, drawShop, starOf, unitPower, strength, newGame, startRound, endRound, roll, buyXp,
  autoplay, debrief, calibrate, habitsFor, rosterFromGames, usableGames, strongPlan, previewPlan, actionOf,
  sendSpare, spareFor, you, partnerOf, DEFAULT_ROSTER, START_HP, cleanName,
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

test('streak gold: 2-3 +1, 4 +2, 5+ +3, either direction', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9, -2, -4, -6].map(streakGold), [0, 0, 1, 1, 2, 3, 3, 1, 2, 3]);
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
  assert.deepEqual(POOL_COPIES, { 1: 30, 2: 25, 3: 18, 4: 10, 5: 9 });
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

test('send to partner moves one copy of a unit they hold', () => {
  const g = newGame({ seed: 'send' });
  const me = you(g);
  const pt = partnerOf(g);
  me.level = 1;
  me.costOf.set('X', 3);
  me.costOf.set('Y', 2);
  pt.costOf.set('Y', 2);
  me.copies = new Map([['X', 1], ['Y', 1]]);
  pt.copies = new Map([['Y', 1]]);
  assert.equal(spareFor(me, pt).name, 'Y');
  assert.equal(sendSpare(me, pt), 'Y');
  assert.equal(pt.copies.get('Y'), 2);
  assert.equal(me.copies.has('Y'), false);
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
