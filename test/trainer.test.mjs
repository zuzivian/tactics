import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  evaluate, scoreAnswer, nextStats, interestOf, nextBreakpoint, breakpointFloor, standardTarget, levelTarget,
  teamHp, freeLevel, expectedSend, scenariosFromGames, stageIdx, RULES, POINTS,
} from '../js/trainer.js';

const json = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url)));
const core = json('data/scenarios.json').scenarios;

const base = (o = {}) => ({
  id: 't', phase: 'mid', title: 't', stage: '3-3', teamHp: 80, gold: 30, level: 6, levelCost: 36, line: 'standard',
  board: 'ok', units: [], teamHp: 80, partner: { level: 6, state: 'stable' }, ...o,
});

test('interest breakpoints at 10/20/30/40/50, capped at 5', () => {
  assert.deepEqual([0, 9, 10, 19, 20, 39, 40, 50, 80].map(interestOf), [0, 0, 1, 1, 2, 3, 4, 5, 5]);
  assert.equal(nextBreakpoint(28), 30);
  assert.equal(nextBreakpoint(40), 50);
  assert.equal(nextBreakpoint(50), null);
  assert.equal(breakpointFloor(67), 50);
  assert.equal(freeLevel(47, 4), true); // 43 still earns 4
  assert.equal(freeLevel(42, 4), false); // 38 drops to 3
  assert.equal(freeLevel(3, 4), false);
});

test('standard level timings', () => {
  assert.equal(stageIdx('3-2'), 32);
  assert.equal(stageIdx('nope'), null);
  assert.deepEqual(['1-4', '2-1', '2-4', '2-5', '3-1', '3-2', '3-5', '4-1', '4-6', '5-1', '6-3'].map(standardTarget), [3, 4, 4, 5, 5, 6, 7, 8, 8, 9, 9]);
  assert.equal(levelTarget(base({ stage: '4-2', line: 'reroll', rerollLevel: 6 })), 6);
  assert.equal(levelTarget(base({ stage: '4-2', line: 'reroll', rerollLevel: 6, rerollDone: true })), 8);
});

test('team HP: the shared Double Up pool, with min() of separate HPs only as a fallback', () => {
  assert.equal(teamHp(base({ teamHp: 44 })), 44);
  assert.equal(teamHp(base({ teamHp: undefined, hp: 70, partner: { hp: 18 } })), 18);
  assert.equal(teamHp(base({ teamHp: undefined, hp: 70, partner: { hp: 0 } })), 70);
  assert.equal(teamHp(base({ teamHp: undefined, hp: 30, partner: null })), 30);
});

test('3-2 on level 5 with gold: level to 6', () => {
  const e = evaluate(base({ stage: '3-2', level: 5, levelCost: 20, gold: 30 }));
  assert.equal(e.rule, 'level-timing');
  assert.equal(e.best, 'level');
});

test('4-1 on level 7: level to 8; roll is acceptable when the board is weak', () => {
  const ok = evaluate(base({ stage: '4-1', level: 7, levelCost: 48, gold: 52 }));
  assert.equal(ok.best, 'level');
  assert.deepEqual(ok.alt, []);
  const weak = evaluate(base({ stage: '4-1', level: 7, levelCost: 48, gold: 52, board: 'weak' }));
  assert.deepEqual(weak.alt, ['roll']);
});

test('below 40 HP at 5-1: level 7 still levels to 8', () => {
  const e = evaluate(base({ stage: '5-1', level: 7, levelCost: 48, gold: 65, teamHp: 32, board: 'weak' }));
  assert.equal(e.rule, 'level-timing');
  assert.equal(e.best, 'level');
  assert.equal(e.target, 8);
});

test('no level to 9 below 40 HP', () => {
  const e = evaluate(base({ stage: '5-1', level: 8, levelCost: 60, gold: 70, teamHp: 35, board: 'weak' }));
  assert.equal(e.best, 'roll');
  assert.equal(e.rule, 'stabilize');
});

test('20 HP or less: roll, even with interest to protect', () => {
  const e = evaluate(base({ teamHp: 20, gold: 50, level: 8, stage: '5-2', levelCost: 60 }));
  assert.equal(e.rule, 'hp-critical');
  assert.equal(e.best, 'roll');
  // The partner's HP counts too.
  assert.equal(evaluate(base({ teamHp: undefined, hp: 90, partner: { hp: 12 } })).rule, 'hp-critical');
});

test('stage 4 roll-down at level 8 unless healthy and winning', () => {
  assert.equal(evaluate(base({ stage: '4-2', level: 8, levelCost: 68, gold: 46, teamHp: 54 })).best, 'roll');
  assert.equal(evaluate(base({ stage: '4-1', level: 8, levelCost: 68, gold: 44, teamHp: 82, board: 'strong' })).best, 'save');
  assert.equal(evaluate(base({ stage: '4-1', level: 8, levelCost: 68, gold: 44, teamHp: 82, board: 'ok' })).best, 'roll');
});

test('reroll lines slow roll above 50 and roll deeper at 40 HP', () => {
  const r = { line: 'reroll', rerollLevel: 6, level: 6, stage: '3-5' };
  assert.equal(evaluate(base({ ...r, gold: 58 })).best, 'roll');
  assert.equal(evaluate(base({ ...r, gold: 44 })).best, 'save');
  assert.equal(evaluate(base({ ...r, gold: 44, teamHp: 40 })).best, 'roll');
});

test('Double Up: stagger when the partner is rolling and the team is healthy', () => {
  const e = evaluate(base({ partner: { state: 'rolling' }, gold: 34 }));
  assert.equal(e.rule, 'stagger');
  assert.equal(e.best, 'save');
  // Not when the team is low: stabilizing wins.
  assert.equal(evaluate(base({ teamHp: 36, board: 'weak', partner: { state: 'rolling' } })).rule, 'stabilize');
});

test('over 50 gold: push a level on a standard line', () => {
  const e = evaluate(base({ stage: '3-3', level: 6, gold: 64, levelCost: 36 }));
  assert.equal(e.rule, 'over-50');
  assert.equal(e.best, 'level');
  assert.equal(evaluate(base({ stage: '5-5', level: 9, gold: 56, levelCost: 80 })).best, 'roll');
});

test('healthy, off-timing: save to the breakpoint; free level is acceptable unless loss streaking', () => {
  const e = evaluate(base({ stage: '2-3', level: 4, levelCost: 6, gold: 28 }));
  assert.equal(e.best, 'save');
  assert.deepEqual(e.alt, ['level']);
  assert.deepEqual(evaluate(base({ stage: '2-3', level: 4, levelCost: 6, gold: 28, streak: 'loss 3' })).alt, []);
});

test('send to partner only when they need it and you are not playing it', () => {
  assert.equal(expectedSend(base()), null);
  assert.equal(expectedSend(base({ spare: { unit: 'Vi', partnerNeeds: true, youUse: false } })), true);
  assert.equal(expectedSend(base({ spare: { unit: 'Vi', partnerNeeds: true, youUse: true } })), false);
  assert.equal(expectedSend(base({ spare: { unit: 'Vi', partnerNeeds: false, youUse: false } })), false);
});

test('scoring: best 10, acceptable 5, miss 0, send +3; streak needs best and right send', () => {
  const sc = base({ stage: '2-3', level: 4, levelCost: 6, gold: 28, spare: { unit: 'Vi', partnerNeeds: true, youUse: false } });
  assert.deepEqual(scoreAnswer(sc, { action: 'save', send: true }), { verdict: 'best', points: 13, sendCorrect: true, keepsStreak: true });
  assert.deepEqual(scoreAnswer(sc, { action: 'level', send: true }), { verdict: 'ok', points: 8, sendCorrect: true, keepsStreak: false });
  assert.deepEqual(scoreAnswer(sc, { action: 'save', send: false }), { verdict: 'best', points: 10, sendCorrect: false, keepsStreak: false });
  assert.equal(scoreAnswer(sc, { action: 'roll' }).points, POINTS.miss);
  let st = {};
  st = nextStats(st, { points: 10, keepsStreak: true });
  st = nextStats(st, { points: 13, keepsStreak: true });
  st = nextStats(st, { points: 0, keepsStreak: false });
  assert.deepEqual(st, { score: 23, answered: 3, streak: 0, best: 2 });
});

test('core set: 30 scenarios covering every phase, and the engine agrees with each authored answer', () => {
  assert.equal(core.length, 30);
  assert.equal(new Set(core.map((s) => s.id)).size, 30);
  for (const ph of ['early', 'mid', 'late']) assert.ok(core.filter((s) => s.phase === ph).length >= 7, ph);
  const rulesHit = new Set();
  for (const s of core) {
    const e = evaluate(s);
    rulesHit.add(e.rule);
    assert.equal(e.best, s.answer, `${s.id} best`);
    assert.deepEqual(e.alt, s.alt || [], `${s.id} alt`);
    assert.equal(e.send, s.send ?? null, `${s.id} send`);
    assert.ok(e.why.length > 0, `${s.id} has reasoning`);
    assert.equal(typeof s.teamHp, 'number', `${s.id} uses shared team HP`);
    assert.equal(s.hp, undefined, `${s.id} has no per-player HP`);
    assert.equal(s.partner.hp, undefined, `${s.id} partner has no own HP`);
    assert.ok(s.units.length >= 3 && s.units.every((u) => u.name && u.star && u.cost), `${s.id} units`);
    assert.ok(RULES[e.rule], `${s.id} rule text`);
  }
  for (const r of Object.keys(RULES).filter((k) => k !== 'send')) assert.ok(rulesHit.has(r), `core set exercises ${r}`);
});

test('scenarios from history: worst spots, labelled, and playable', () => {
  const sample = json('data/sample-games.json');
  const hist = scenariosFromGames(sample, { max: 8 });
  assert.ok(hist.length > 0);
  assert.ok(hist.length <= 8);
  for (const s of hist) {
    assert.equal(s.source, 'history');
    assert.match(s.origin, /Rebuilt from .* estimate/);
    assert.equal(typeof s.teamHp, 'number');
    assert.ok(stageIdx(s.stage));
    const e = evaluate(s);
    assert.ok(['roll', 'level', 'save'].includes(e.best));
  }
  // Worst-first within each kind.
  for (const k of ['-level', '-gold']) {
    const xs = hist.filter((x) => x.id.endsWith(k));
    for (let i = 1; i < xs.length; i++) assert.ok(xs[i - 1].weight >= xs[i].weight);
  }
  assert.deepEqual(scenariosFromGames({ games: [] }), []);
  assert.deepEqual(scenariosFromGames(null), []);
});

test('history: real games yield both kinds of spot', () => {
  const hist = scenariosFromGames(json('data/games.json'));
  if (!hist.length) return;
  assert.ok(hist.some((s) => s.id.endsWith('-level')) && hist.some((s) => s.id.endsWith('-gold')));
});

test('history: a level-7 bleed-out becomes a level spot', () => {
  const g = {
    id: 'X1', mode: 'doubleup', together: true, datetime: 1765000000000,
    players: {
      nat: { placement: 8, teamPlacement: 4, level: 7, goldLeft: 4, stage: '5-2', timeEliminated: 1700, units: [{ name: 'Jinx', star: 2, cost: 4 }] },
      allison: { placement: 7, teamPlacement: 4, level: 8, goldLeft: 0, stage: '5-4', timeEliminated: 1800, units: [] },
    },
  };
  const [s] = scenariosFromGames({ players: { nat: { label: 'Nat' }, allison: { label: 'Allison' } }, games: [g] });
  assert.equal(s.title, 'Nat went out at 5-2 on level 7');
  assert.equal(s.stage, '5-1');
  assert.equal(s.level, 7);
  assert.equal(s.partner.name, 'Allison');
  assert.equal(s.teamHp, 32);
  assert.deepEqual(s.units.map((u) => [u.name, u.star, u.cost]), [['Jinx', 2, 4]]);
});
