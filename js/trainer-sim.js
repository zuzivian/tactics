// Double Up econ-run simulator for the trainer page. Pure logic, no DOM, so it
// runs in the browser and in node tests. It is a decision trainer, not a TFT
// clone: boards are abstracted to "strength" and fights to a probability.
// Nothing here reads or reacts to a real game in progress.
//
// Mechanics and their sources: Set 19 "Prismatic Tour", live patch 19.2
// (2026-12-15), verified Dec 2026. Re-check at patch 19.3 (6 Jan 2027).
//   - Shop odds and pool sizes: https://noxutft.com/tft-shop-odds and
//     https://tftclimb.com/en/cheatsheet/tft-shop-odds (game data 2026-12-18).
//     Level 7 is 16/30/43/10/1 (the wiki's 19/30/40 row is stale). Pool, copies
//     each x distinct champions: 1-cost 30x15, 2-cost 25x18, 3-cost 18x16,
//     4-cost 10x22, 5-cost 9x19, 7-cost 9x4. 7-costs are unlock-gated: once a
//     player has unlocked them they roll in the 5-cost column, weighted by
//     copies left. Distinct counts here come from the roster in use.
//   - XP to reach levels 3-10 = 2/6/10/20/36/60/68/68
//     (https://wiki.leagueoflegends.com/en-us/TFT:Experience); 2 passive XP per
//     round, 4 XP for 4 gold.
//   - Gold: base income 5, interest 1 per 10 gold held (max 5)
//     (https://wiki.leagueoflegends.com/en-us/TFT:Gold). Win/loss streak gold
//     2-4: +1, 5: +2, 6+: +3, starting at a streak of 2 (the wiki's 3-4 is
//     stale), plus +1 gold for winning a PvP round.
//   - Double Up: the team shares one health pool; player damage is the solo
//     value halved, rounded down, minimum 1 (League of Legends Wiki, "TFT:Double
//     Up"). Starting team HP 100 and the stage damage values below are
//     assumptions.

export const SHOP_ODDS = {
  1: [1, 0, 0, 0, 0],
  2: [1, 0, 0, 0, 0],
  3: [0.75, 0.25, 0, 0, 0],
  4: [0.55, 0.30, 0.15, 0, 0],
  5: [0.45, 0.33, 0.20, 0.02, 0],
  6: [0.30, 0.40, 0.25, 0.05, 0],
  7: [0.16, 0.30, 0.43, 0.10, 0.01],
  8: [0.15, 0.20, 0.32, 0.30, 0.03],
  9: [0.10, 0.17, 0.25, 0.33, 0.15],
  10: [0.05, 0.10, 0.20, 0.40, 0.25],
};
export const POOL_COPIES = { 1: 30, 2: 25, 3: 18, 4: 10, 5: 9, 7: 9 };
export const DISTINCT = { 1: 15, 2: 18, 3: 16, 4: 22, 5: 19, 7: 4 }; // Set 19 reference counts
export const PVP_WIN_GOLD = 1;
export const XP_TO_NEXT = { 1: 2, 2: 2, 3: 6, 4: 10, 5: 20, 6: 36, 7: 60, 8: 68, 9: 68 };
export const XP_PER_BUY = 4;
export const XP_COST = 4;
export const ROLL_COST = 2;
export const SHOP_SLOTS = 5;
export const BENCH = 9;
export const START_HP = 100;
export const STAGE_DAMAGE = { 1: 0, 2: 2, 3: 5, 4: 8, 5: 10, 6: 12, 7: 17 };
export const STAGES = 7;

// ---- seeded RNG -----------------------------------------------------------

export function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (const c of String(str)) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0;
  return h >>> 0;
}
export function mulberry32(a) {
  let t = a >>> 0;
  return () => {
    t = (t + 0x6D2B79F5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
export function makeRng(seed) {
  const next = mulberry32(hashSeed(seed));
  return {
    next,
    int: (n) => Math.floor(next() * n),
    chance: (p) => next() < p,
    pick: (xs) => xs[Math.floor(next() * xs.length)],
  };
}
export const randomSeed = () => Math.random().toString(36).slice(2, 8);

// ---- econ -----------------------------------------------------------------

export const interest = (gold) => Math.min(5, Math.floor(Math.max(0, gold) / 10));
export function streakGold(streak) {
  const n = Math.abs(streak || 0);
  return n >= 6 ? 3 : n === 5 ? 2 : n >= 2 ? 1 : 0;
}
export function baseIncome(stage, round) {
  if (stage === 1) return round === 4 ? 3 : 2;
  if (stage === 2 && round === 1) return 4;
  return 5;
}
export function addXp(p, n) {
  p.xp += n;
  while (p.level < 10 && p.xp >= XP_TO_NEXT[p.level]) {
    p.xp -= XP_TO_NEXT[p.level];
    p.level += 1;
  }
  if (p.level >= 10) p.xp = 0;
}
// Gold to reach the next level from the current XP.
export function goldToLevel(p) {
  if (p.level >= 10) return Infinity;
  return Math.ceil((XP_TO_NEXT[p.level] - p.xp) / XP_PER_BUY) * XP_COST;
}

// ---- schedule -------------------------------------------------------------

// Stage 1: carousel then three PvE rounds. Later stages: PvP x-1..x-3, carousel
// x-4, PvP x-5..x-6, PvE x-7.
export function buildSchedule() {
  const out = [{ stage: 1, round: 1, kind: 'carousel' }];
  for (let r = 2; r <= 4; r++) out.push({ stage: 1, round: r, kind: 'pve' });
  for (let s = 2; s <= STAGES; s++) {
    for (let r = 1; r <= 7; r++) out.push({ stage: s, round: r, kind: r === 4 ? 'carousel' : r === 7 ? 'pve' : 'pvp' });
  }
  return out;
}
export const stageIdx = (stage, round) => stage * 10 + round;
export const label = (rd) => `${rd.stage}-${rd.round}`;

// ---- pool and shop --------------------------------------------------------

export function makePool(roster) {
  const pool = new Map();
  for (const u of roster) if (POOL_COPIES[u.cost]) pool.set(u.name, POOL_COPIES[u.cost]);
  return pool;
}

function pickTier(odds, available, rng) {
  // available[i]: copies left at cost i+1. Re-normalise over non-empty tiers.
  const w = odds.map((p, i) => (available[i] > 0 ? p : 0));
  let total = w.reduce((a, b) => a + b, 0);
  if (total <= 0) {
    // Nothing left at any tier this level can see: fall back to any tier with copies.
    for (let i = 0; i < 5; i++) w[i] = available[i] > 0 ? 1 : 0;
    total = w.reduce((a, b) => a + b, 0);
    if (total <= 0) return -1;
  }
  let x = rng.next() * total;
  for (let i = 0; i < 5; i++) {
    x -= w[i];
    if (x < 0 && w[i] > 0) return i;
  }
  return w.findLastIndex((v) => v > 0);
}

// One shop: each slot picks a cost tier by the level's odds, then a champion
// of that tier weighted by copies left in the shared pool. With `sevens`
// (unlocked), 7-costs join the 5-cost column.
export function drawShop(level, pool, roster, rng, { sevens = false } = {}) {
  const byCost = [[], [], [], [], []];
  for (const u of roster) {
    if (u.cost >= 1 && u.cost <= 5) byCost[u.cost - 1].push(u);
    else if (u.cost === 7 && sevens) byCost[4].push(u);
  }
  const shop = [];
  for (let s = 0; s < SHOP_SLOTS; s++) {
    const avail = byCost.map((us) => us.reduce((n, u) => n + (pool.get(u.name) || 0), 0));
    const t = pickTier(SHOP_ODDS[Math.min(10, Math.max(1, level))], avail, rng);
    if (t < 0) { shop.push(null); continue; }
    let x = rng.next() * avail[t];
    let chosen = byCost[t][byCost[t].length - 1];
    for (const u of byCost[t]) {
      x -= pool.get(u.name) || 0;
      if (x < 0) { chosen = u; break; }
    }
    shop.push({ name: chosen.name, cost: chosen.cost });
  }
  return shop;
}

// ---- boards ---------------------------------------------------------------

export const STAR_MULT = { 1: 1, 2: 2.2, 3: 5 };
export const starOf = (copies) => (copies >= 9 ? 3 : copies >= 3 ? 2 : 1);
export const unitPower = (cost, star) => (1 + 0.9 * (cost - 1)) * STAR_MULT[star];

export const BOARD_ROWS = 4;
export const BOARD_COLS = 7;
const view = (u) => ({ id: u.id, name: u.name, cost: u.cost, star: u.star, copies: 3 ** (u.star - 1), power: unitPower(u.cost, u.star), loc: u.loc });

export function boardUnits(p) {
  if (p.manual) {
    const vs = p.units.map(view).sort((a, b) => b.power - a.power || b.cost - a.cost);
    return { board: vs.filter((u) => u.loc.t === 'board'), bench: vs.filter((u) => u.loc.t === 'bench') };
  }
  const us = [];
  for (const [name, copies] of p.copies) {
    if (copies <= 0) continue;
    const cost = p.costOf.get(name);
    const star = starOf(copies);
    us.push({ name, cost, star, copies, power: unitPower(cost, star) });
  }
  us.sort((a, b) => b.power - a.power || b.cost - a.cost);
  return { board: us.slice(0, p.level), bench: us.slice(p.level) };
}
export function strength(p) {
  return boardUnits(p).board.reduce((n, u) => n + u.power, 0);
}

function give(p, unit) {
  p.costOf.set(unit.name, unit.cost);
  if (p.manual) {
    const i = freeBench(p);
    if (i < 0 && !wouldStarUp(p, unit.name)) return false;
    p.units.push({ id: p.nextId++, name: unit.name, cost: unit.cost, star: 1, loc: { t: 'bench', i } });
    starUp(p);
    syncCopies(p);
    return true;
  }
  p.copies.set(unit.name, (p.copies.get(unit.name) || 0) + 1);
  return true;
}

// ---- manual board (the human player) --------------------------------------
// Units are instances with a location: bench slot 0-8 or a board hex (r, c).
// Position on the board is cosmetic; strength counts board units (up to
// level), and open slots are auto-filled from the bench before each fight.

export const unitsAt = (p, t) => p.units.filter((u) => u.loc.t === t);
export function freeBench(p) {
  for (let i = 0; i < BENCH; i++) if (!p.units.some((u) => u.loc.t === 'bench' && u.loc.i === i)) return i;
  return -1;
}
function freeHex(p) {
  for (let r = BOARD_ROWS - 1; r >= 0; r--) {
    for (let c = 0; c < BOARD_COLS; c++) if (!p.units.some((u) => u.loc.t === 'board' && u.loc.r === r && u.loc.c === c)) return { t: 'board', r, c };
  }
  return null;
}
const wouldStarUp = (p, name) => p.units.filter((u) => u.name === name && u.star === 1).length >= 2;
export function syncCopies(p) {
  p.copies = new Map();
  for (const u of p.units) p.copies.set(u.name, (p.copies.get(u.name) || 0) + 3 ** (u.star - 1));
}

// Three copies of the same unit and star merge into one of the next star. The
// kept unit is one already on the board if any, so the board stays put.
export function starUp(p) {
  let merged = true;
  while (merged) {
    merged = false;
    for (const star of [1, 2]) {
      const groups = new Map();
      for (const u of p.units) if (u.star === star) groups.set(u.name, [...(groups.get(u.name) || []), u]);
      for (const [, us] of groups) {
        if (us.length < 3) continue;
        const three = us.sort((a, b) => (b.loc.t === 'board') - (a.loc.t === 'board') || (a.loc.i ?? 0) - (b.loc.i ?? 0)).slice(0, 3);
        const keep = three[0];
        p.units = p.units.filter((u) => u === keep || !three.includes(u));
        keep.star += 1;
        if (keep.loc.t === 'bench' && keep.loc.i < 0) keep.loc = { t: 'bench', i: freeBench(p) };
        merged = true;
      }
    }
  }
  for (const u of p.units) if (u.loc.t === 'bench' && u.loc.i < 0) u.loc = { t: 'bench', i: freeBench(p) };
}

export function buyShop(p, game, i) {
  const u = p.shop[i];
  if (!u || p.gold < u.cost || (game.pool.get(u.name) || 0) <= 0) return false;
  if (freeBench(p) < 0 && !wouldStarUp(p, u.name)) return false;
  game.pool.set(u.name, game.pool.get(u.name) - 1);
  p.gold -= u.cost;
  give(p, u);
  p.shop[i] = null;
  p.bought = (p.bought || 0) + 1;
  return true;
}

// Sell value: a 1-star sells for its cost; upgraded units for their copies'
// cost minus 1 (1-costs lose nothing).
export const sellValue = (u) => (u.star === 1 || u.cost === 1 ? u.cost * 3 ** (u.star - 1) : u.cost * 3 ** (u.star - 1) - 1);
export function sellUnit(p, game, id) {
  const u = p.units.find((x) => x.id === id);
  if (!u) return false;
  p.units = p.units.filter((x) => x !== u);
  p.gold += sellValue(u);
  game.pool.set(u.name, (game.pool.get(u.name) || 0) + 3 ** (u.star - 1));
  syncCopies(p);
  return true;
}

// Move a unit to a bench slot or board hex; swaps with whatever is there.
// A unit can't join the board when it already holds `level` units.
export function moveUnit(p, id, loc) {
  const u = p.units.find((x) => x.id === id);
  if (!u) return false;
  const same = (a, b) => a.t === b.t && (a.t === 'bench' ? a.i === b.i : a.r === b.r && a.c === b.c);
  if (loc.t === 'bench' && (loc.i < 0 || loc.i >= BENCH)) return false;
  if (loc.t === 'board' && (loc.r < 0 || loc.r >= BOARD_ROWS || loc.c < 0 || loc.c >= BOARD_COLS)) return false;
  const other = p.units.find((x) => x !== u && same(x.loc, loc));
  if (loc.t === 'board' && u.loc.t === 'bench' && !other && unitsAt(p, 'board').length >= p.level) return false;
  if (other) other.loc = { ...u.loc };
  u.loc = { ...loc };
  return true;
}

// Before a fight: field the strongest bench units into open board slots.
export function autoField(p) {
  if (!p.manual) return;
  while (unitsAt(p, 'board').length < p.level) {
    const bench = unitsAt(p, 'bench').sort((a, b) => unitPower(b.cost, b.star) - unitPower(a.cost, a.star));
    const hex = freeHex(p);
    if (!bench.length || !hex) break;
    bench[0].loc = hex;
  }
}

// Who would fight right now: board units plus the bench units autoField would
// add before the fight (strongest first, up to level). Doesn't change p.
export function fightLineup(p) {
  if (!p.manual) return boardUnits(p).board.map((u) => ({ ...u, auto: false }));
  const board = unitsAt(p, 'board').map((u) => ({ ...u, auto: false }));
  const open = Math.max(0, p.level - board.length);
  const bench = unitsAt(p, 'bench').sort((a, b) => unitPower(b.cost, b.star) - unitPower(a.cost, a.star)).slice(0, open).map((u) => ({ ...u, auto: true }));
  return [...board, ...bench];
}

function trimBench(p, pool) {
  if (p.manual) return;
  // Keep at most level + BENCH distinct champions: sell the weakest singles.
  while (p.copies.size > p.level + BENCH) {
    const { bench } = boardUnits(p);
    const sell = [...bench].sort((a, b) => a.power - b.power)[0];
    if (!sell) break;
    pool.set(sell.name, (pool.get(sell.name) || 0) + sell.copies);
    p.gold += sell.cost * sell.copies - (sell.star > 1 ? 1 : 0);
    p.copies.delete(sell.name);
  }
}

// Auto-buy, the same for every player so the only decisions are econ:
// buy copies of what you hold (toward 2- and 3-stars), fill open board slots,
// and on reroll lines collect units of the focus cost.
export function autoBuy(p, game) {
  if (p.manual) {
    // Autoplay for the human seat (tests and baselines only).
    const minCost = Math.max(1, Math.min(4, p.level - 4));
    for (let i = 0; i < p.shop.length; i++) {
      const u = p.shop[i];
      if (!u) continue;
      const own = p.copies.get(u.name) || 0;
      if ((own > 0 && own < 9) || (p.copies.size < p.level && u.cost >= minCost)) buyShop(p, game, i);
    }
    autoField(p);
    return;
  }
  const minSlotCost = Math.max(1, Math.min(4, p.level - 4));
  for (let i = 0; i < p.shop.length; i++) {
    const u = p.shop[i];
    if (!u || p.gold < u.cost) continue;
    const own = p.copies.get(u.name) || 0;
    const focus = p.focusCost && u.cost === p.focusCost;
    const open = p.copies.size < p.level && u.cost >= minSlotCost;
    const want = (own > 0 && own < 9) || open || (focus && own === 0 && [...p.copies.keys()].filter((n) => p.costOf.get(n) === p.focusCost).length < 4);
    if (!want) continue;
    if ((game.pool.get(u.name) || 0) <= 0) continue;
    game.pool.set(u.name, game.pool.get(u.name) - 1);
    p.gold -= u.cost;
    give(p, u);
    p.shop[i] = null;
  }
  trimBench(p, game.pool);
}

export function roll(p, game) {
  if (p.gold < ROLL_COST) return false;
  p.gold -= ROLL_COST;
  p.rolls += 1;
  p.shop = drawShop(p.level, game.pool, game.roster, game.rng, { sevens: !!p.unlocked7 });
  if (!p.manual || p.auto) autoBuy(p, game);
  return true;
}
// 7-costs are unlock-gated per player; once unlocked they roll in the
// 5-cost column. (What unlocks them in the live game is not modelled.)
export function unlockSevens(p) {
  p.unlocked7 = true;
  return p;
}

export function buyXp(p) {
  if (p.gold < XP_COST || p.level >= 10) return false;
  p.gold -= XP_COST;
  p.xpBuys += 1;
  addXp(p, XP_PER_BUY);
  return true;
}

// Send one spare copy to your partner: a champion they hold that is on your
// bench, or extra copies beyond what your board uses.
export function spareFor(p, partner) {
  if (p.manual) {
    const cand = unitsAt(p, 'bench').filter((u) => u.star === 1 && (partner.copies.get(u.name) || 0) > 0 && (partner.copies.get(u.name) || 0) < 9);
    return cand.sort((a, b) => b.cost - a.cost)[0] || null;
  }
  const { board, bench } = boardUnits(p);
  const onBoard = new Set(board.map((u) => u.name));
  const cand = [...bench, ...board.filter((u) => u.copies > 3 && u.copies < 9 && u.star === 2)]
    .filter((u) => (partner.copies.get(u.name) || 0) > 0 && (partner.copies.get(u.name) || 0) < 9)
    .filter((u) => !onBoard.has(u.name) || u.copies > 3);
  cand.sort((a, b) => b.cost - a.cost);
  return cand[0] || null;
}
export function sendSpare(p, partner) {
  const u = spareFor(p, partner);
  if (!u) return null;
  if (p.manual) {
    p.units = p.units.filter((x) => x.id !== u.id);
    syncCopies(p);
  } else {
    p.copies.set(u.name, p.copies.get(u.name) - 1);
    if (p.copies.get(u.name) <= 0) p.copies.delete(u.name);
  }
  give(partner, { name: u.name, cost: u.cost });
  p.sent += 1;
  return u.name;
}

// ---- calibration from their own games -------------------------------------

const STD_TIMINGS = [[21, 4], [25, 5], [32, 6], [35, 7], [41, 8], [51, 9]];
const STD_END = { 2: 5, 3: 7, 4: 8, 5: 9, 6: 9, 7: 9 };
export function stdTarget(idx) {
  let t = 3;
  for (const [i, l] of STD_TIMINGS) if (idx >= i) t = l;
  return t;
}

const isRevival = (g) => g.mode === 'revival' || (g.queueId >= 6100 && g.queueId <= 6130);
export const usableGames = (games = []) => games.filter((g) => g.mode === 'doubleup' && g.together && !isRevival(g));

function rows(games, slug) {
  const out = [];
  for (const g of usableGames(games)) {
    for (const [s, p] of Object.entries(g.players || {})) {
      if (slug && s !== slug) continue;
      const st = Number(String(p.stage || '').split('-')[0]);
      if (!st || p.level == null) continue;
      const team = p.teamPlacement ?? Math.ceil(p.placement / 2);
      out.push({ stage: st, level: p.level, top: team <= 2, gold: p.goldLeft });
    }
  }
  return out;
}

// Level offsets per stage vs the standard curve, from the level players were on
// when their game ended in that stage. Clamped to ±1 and only used with 3+ rows.
function offsets(rs) {
  const off = {};
  for (let s = 2; s <= STAGES; s++) {
    const ls = rs.filter((r) => r.stage === s).map((r) => r.level);
    if (ls.length < 3) { off[s] = 0; continue; }
    const mean = ls.reduce((a, b) => a + b, 0) / ls.length;
    off[s] = Math.max(-1, Math.min(1, Math.round(mean - STD_END[s]))) || 0;
  }
  return off;
}

// beta: how much one level above the stage's average raises top-half odds,
// fitted by grid search on logistic(beta * (level - mean level at that stage)).
function fitBeta(rs) {
  const means = {};
  for (let s = 2; s <= STAGES; s++) {
    const ls = rs.filter((r) => r.stage === s).map((r) => r.level);
    means[s] = ls.length ? ls.reduce((a, b) => a + b, 0) / ls.length : null;
  }
  const data = rs.filter((r) => means[r.stage] != null).map((r) => ({ x: r.level - means[r.stage], y: r.top ? 1 : 0 }));
  if (data.length < 20) return 1;
  let best = 1;
  let bestLL = -Infinity;
  for (let b = 0.2; b <= 3.001; b += 0.05) {
    let ll = 0;
    for (const d of data) {
      const p = Math.min(1 - 1e-9, Math.max(1e-9, 1 / (1 + Math.exp(-b * d.x))));
      ll += d.y ? Math.log(p) : Math.log(1 - p);
    }
    if (ll > bestLL) { bestLL = ll; best = b; }
  }
  return Math.round(best * 100) / 100;
}

// The fitted beta is clamped to [0.5, 2]: the data only has end-of-game levels,
// which understates how much levels matter round to round.
export function calibrate(games = []) {
  const rs = rows(games);
  const fitted = fitBeta(rs);
  return { n: rs.length, offsets: offsets(rs), fitted, beta: Math.max(0.5, Math.min(2, fitted)) };
}

export function habitsFor(games, slug) {
  const rs = rows(games, slug);
  const late = rs.filter((r) => r.stage >= 3 && r.gold != null);
  const golds = late.map((r) => r.gold).sort((a, b) => a - b);
  const median = golds.length ? golds[Math.floor(golds.length / 2)] : 0;
  return {
    n: rs.length,
    offsets: offsets(rs),
    hoard: Math.min(30, median),
    dieWithGoldRate: late.length ? Math.round((late.filter((r) => r.gold >= 10).length / late.length) * 100) / 100 : 0,
  };
}

// Champion roster from the newest regular set in their games, with costs.
export const DEFAULT_ROSTER = [
  ['Annie', 1], ['Ziggs', 1], ['Poppy', 1], ['Kayle', 1], ['Nomsy', 1], ['Lillia', 1], ['Seraphine', 1], ['Twitch', 1],
  ['Vi', 2], ['Darius', 2], ['Leona', 2], ['Ashe', 2], ['Kog', 2], ['Gwen', 2], ['Rumble', 2], ['Nilah', 2],
  ['Caitlyn', 3], ['Garen', 3], ['Lux', 3], ['Swain', 3], ['Hecarim', 3], ['Katarina', 3], ['Nunu', 3],
  ['Jinx', 4], ['Ekko', 4], ['Nami', 4], ['Olaf', 4], ['Karma', 4], ['Fiora', 4],
  ['Ahri', 5], ['Sett', 5], ['Morgana', 5], ['Xerath', 5], ['Camille', 5],
].map(([name, cost]) => ({ name, cost }));

// Sets 18-19 names arrive as e.g. "DA Lillia19" / "DA 18 Ashe" / "DA Lux18 Base".
// Variant suffixes after the set number ("Seraphine19 Indie") are dropped too.
export const cleanName = (n) => String(n).replace(/^DA\s+/, '').replace(/^\d+\s+/, '').replace(/\d+(\s+\S.*)?$/, '').replace(/\s+Base$/, '').trim();

export function rosterFromGames(games = []) {
  const gs = usableGames(games).filter((g) => g.set != null);
  if (!gs.length) return { set: null, roster: DEFAULT_ROSTER };
  const set = Math.max(...gs.map((g) => g.set));
  const m = new Map();
  for (const g of gs.filter((x) => x.set === set)) {
    for (const p of Object.values(g.players)) for (const u of p.units || []) if ((u.cost >= 1 && u.cost <= 5) || u.cost === 7) m.set(cleanName(u.name), u.cost);
  }
  const roster = [...m].map(([name, cost]) => ({ name, cost }));
  const perCost = [1, 2, 3, 4, 5].map((c) => roster.filter((u) => u.cost === c).length);
  if (perCost.some((n) => n < 4)) return { set: null, roster: DEFAULT_ROSTER };
  return { set, roster };
}

// ---- AI styles ------------------------------------------------------------

export const STYLES = {
  standard: 'Standard: 4-5-6-7-8 timings, roll down at 4-1',
  fast8: 'Fast 8/9: saves to 8 at 4-1, rolls at 9',
  reroll6: 'Reroll at 6 (2-costs), slow rolls above 50',
  reroll7: 'Reroll at 7 (3-costs), slow rolls above 50',
  lossStreak: 'Loss streak: holds gold through stage 3, all-in at 4-1',
  partner: 'Your partner, playing their own habits',
};

function targetLevel(idx, offsets, hp) {
  const s = Math.floor(idx / 10);
  let t = stdTarget(idx) + (offsets?.[s] || 0);
  if (t >= 9 && hp <= 40) t = 8;
  return Math.max(3, Math.min(9, t));
}

const hasThreeStar = (p, cost) => [...p.copies].some(([n, c]) => c >= 9 && p.costOf.get(n) === cost);

// What a player of this style does this planning phase. Returns
// { level: target, floor: keep at least this much gold after rolling, reason }.
export function plan(p, ctx) {
  const { idx, hp, offsets } = ctx;
  const std = targetLevel(idx, offsets, hp);
  const s = p.style;
  if (s === 'fast8') {
    const t = idx >= 45 ? 9 : idx >= 41 ? 8 : std;
    if (hp <= 30) return { level: t, floor: 0, reason: 'low HP: all in' };
    if (p.level >= 9 && !p.rolledDown) return { level: t, floor: 10, reason: 'roll at 9', rolldown: true };
    return { level: t, floor: 50, reason: 'save for levels' };
  }
  if (s === 'reroll6' || s === 'reroll7') {
    const L = s === 'reroll6' ? 6 : 7;
    const cost = s === 'reroll6' ? 2 : 3;
    p.focusCost = cost;
    if (hasThreeStar(p, cost)) { p.focusCost = null; return strongPlan(p, ctx); }
    const t = Math.min(std, L);
    return { level: t, floor: hp <= 40 ? 10 : 50, reason: p.level >= L ? 'slow roll above 50' : 'level to reroll level' };
  }
  if (s === 'lossStreak') {
    if (idx < 41 && hp > 35) return { level: Math.min(std, idx >= 32 ? 5 : 4), floor: 999, reason: 'hold the loss streak' };
    if (!p.rolledDown) return { level: 8, floor: 0, reason: 'all-in roll-down', rolldown: true };
    return strongPlan(p, ctx);
  }
  if (s === 'partner') {
    const h = p.habits || {};
    const t = targetLevel(idx, h.offsets, hp);
    // Their real habit: keep `hoard` gold even when the team is dying.
    return { level: t, floor: hp <= 40 ? (h.hoard || 0) : 50, reason: 'habit' };
  }
  return strongPlan(p, ctx);
}

// The benchmark line: standard timings with disciplined rolling.
export function strongPlan(p, ctx) {
  const { idx, hp, offsets } = ctx;
  const t = targetLevel(idx, offsets, hp);
  if (hp <= 20) return { level: t, floor: 0, reason: `team on ${hp} HP: spend everything on upgrades` };
  if (idx >= 41 && idx <= 42 && p.level >= 8 && !p.rolledDown) return { level: t, floor: 10, reason: 'level 8 at 4-1/4-2: standard roll-down', rolldown: true };
  if (idx >= 41 && idx <= 42 && t >= 8 && !p.rolledDown) return { level: t, floor: 10, reason: 'level to 8 and roll down at 4-1', rolldown: true };
  if (hp <= 40) return { level: t, floor: 10, reason: `team on ${hp} HP: roll to stabilize, keep ~10` };
  return { level: t, floor: 50, reason: p.level < t ? `level ${t} timing; otherwise keep 50 for interest` : 'hold for interest; roll only gold above 50' };
}

// What `plan` would spend from p's current gold, without changing p.
export function previewPlan(p, pl) {
  let gold = p.gold;
  let level = p.level;
  let xp = p.xp;
  let xpBuys = 0;
  while (level < pl.level && level < 10) {
    const need = Math.ceil((XP_TO_NEXT[level] - xp) / XP_PER_BUY) * XP_COST;
    if (gold < need) break;
    gold -= need;
    xpBuys += need / XP_COST;
    xp = xp + (need / XP_COST) * XP_PER_BUY - XP_TO_NEXT[level];
    level += 1;
  }
  const rolls = Math.max(0, Math.floor((gold - pl.floor) / ROLL_COST));
  return { xpBuys, rolls, level };
}

export function execPlan(p, game, pl) {
  while (p.level < pl.level && p.gold >= goldToLevel(p)) {
    const n = goldToLevel(p) / XP_COST;
    for (let i = 0; i < n; i++) buyXp(p);
  }
  let guard = 0;
  while (p.gold - ROLL_COST >= pl.floor && guard++ < 60) roll(p, game);
  if (pl.rolldown) p.rolledDown = true;
}

export const actionOf = ({ xpBuys, rolls }) => (xpBuys > 0 && rolls > 0 ? 'level+roll' : xpBuys > 0 ? 'level' : rolls > 0 ? 'roll' : 'hold');

// ---- game -----------------------------------------------------------------

function makePlayer(id, name, team, style, roster, extra = {}) {
  return {
    id, name, team, style, gold: 0, level: 1, xp: 0, copies: new Map(), costOf: new Map(roster.map((u) => [u.name, u.cost])),
    streak: 0, shop: [], rolls: 0, xpBuys: 0, sent: 0, rolledDown: false, focusCost: null, ...extra,
  };
}

export function newGame({ seed = randomSeed(), roster = DEFAULT_ROSTER, calib = { offsets: {}, beta: 1 }, partnerHabits = {}, you = 'You', partner = 'Partner' } = {}) {
  const rng = makeRng(seed);
  const players = [
    makePlayer('you', you, 0, 'human', roster, { manual: true, units: [], nextId: 1, bought: 0 }),
    makePlayer('partner', partner, 0, 'partner', roster, { habits: partnerHabits }),
    makePlayer('o1', 'Standard', 1, 'standard', roster),
    makePlayer('o2', 'Fast 8', 1, 'fast8', roster),
    makePlayer('o3', 'Reroll 6', 2, 'reroll6', roster),
    makePlayer('o4', 'Standard', 2, 'standard', roster),
    makePlayer('o5', 'Reroll 7', 3, 'reroll7', roster),
    makePlayer('o6', 'Loss streak', 3, 'lossStreak', roster),
  ];
  return {
    seed: String(seed), rng, roster, calib, pool: makePool(roster), players,
    teams: [0, 1, 2, 3].map((t) => ({ id: t, hp: START_HP, placement: null })),
    schedule: buildSchedule(), ri: -1, log: [], history: [], over: false, placement: null, goldAtDeath: null,
  };
}

export const you = (game) => game.players[0];
export const partnerOf = (game) => game.players[1];
const teamAlive = (game, t) => game.teams[t].placement == null;
export const current = (game) => game.schedule[game.ri];

function carousel(game) {
  // Everyone picks a unit; the weakest teams pick first. Abstracted to one
  // random unit from the pool of a cost suited to the stage.
  const rd = current(game);
  const cost = Math.min(5, Math.max(1, rd.stage));
  for (const p of game.players) {
    if (!teamAlive(game, p.team)) continue;
    const opts = game.roster.filter((u) => u.cost <= cost && (game.pool.get(u.name) || 0) > 0);
    if (!opts.length) continue;
    const u = game.rng.pick(opts);
    if (p.manual && freeBench(p) < 0 && !wouldStarUp(p, u.name)) continue;
    game.pool.set(u.name, game.pool.get(u.name) - 1);
    give(p, u);
    trimBench(p, game.pool);
  }
}

// Advance to the next planning phase: pay income, give XP, refresh shops and
// let every AI act. Carousels are resolved automatically.
export function startRound(game) {
  if (game.over) return null;
  game.ri += 1;
  let rd = current(game);
  while (rd && rd.kind === 'carousel') {
    carousel(game);
    game.ri += 1;
    rd = current(game);
  }
  if (!rd) { finish(game); return null; }
  const idx = stageIdx(rd.stage, rd.round);
  for (const p of game.players) {
    if (!teamAlive(game, p.team)) continue;
    const inc = { base: baseIncome(rd.stage, rd.round), interest: interest(p.gold), streak: rd.kind === 'pvp' || rd.stage > 1 ? streakGold(p.streak) : 0 };
    p.lastIncome = inc;
    p.gold += inc.base + inc.interest + inc.streak;
    addXp(p, 2);
    p.shop = drawShop(p.level, game.pool, game.roster, game.rng, { sevens: !!p.unlocked7 });
    if (!p.manual || p.auto) autoBuy(p, game);
  }
  const me = you(game);
  const ctx = { idx, hp: game.teams[0].hp, offsets: game.calib.offsets };
  const sp = strongPlan(me, ctx);
  game.turn = {
    round: label(rd), kind: rd.kind, idx, start: { gold: me.gold, level: me.level, xp: me.xp, hp: game.teams[0].hp },
    strong: { ...previewPlan(me, sp), reason: sp.reason }, rolls0: me.rolls, xp0: me.xpBuys, sent0: me.sent,
  };
  for (const p of game.players.slice(1)) {
    if (!teamAlive(game, p.team)) continue;
    execPlan(p, game, plan(p, { idx, hp: game.teams[p.team].hp, offsets: game.calib.offsets }));
  }
  return game.turn;
}

// One fight. With `ghost`, b is a copy of another team's board: only a can
// take damage or change streak.
function fight(game, a, b, rd, ghost = false) {
  const sa = strength(a);
  const sb = strength(b);
  const unit = Math.max(1, (sa + sb) / Math.max(2, a.level + b.level));
  const d = (sa - sb) / unit;
  const pa = 1 / (1 + Math.exp(-(game.calib.beta || 1) * d));
  const aWins = game.rng.next() < pa;
  const [w, l] = aWins ? [a, b] : [b, a];
  if (!ghost || w === a) {
    w.streak = w.streak > 0 ? w.streak + 1 : 1;
    w.gold += PVP_WIN_GOLD;
  }
  if (!ghost || l === a) l.streak = l.streak < 0 ? l.streak - 1 : -1;
  const survivors = 1 + game.rng.int(Math.max(1, Math.min(w.level, 1 + Math.round(Math.abs(d) * 2))));
  const dmg = Math.max(1, Math.floor((STAGE_DAMAGE[rd.stage] + survivors) / 2));
  if (!ghost || l === a) game.teams[l.team].hp -= dmg;
  return { a: a.id, b: b.id, winner: w.id, dmg, pa: Math.round(pa * 100), ghost };
}

// Resolve the round's fights and record what you did vs the benchmark.
export function endRound(game) {
  if (game.over || !game.turn) return null;
  const rd = current(game);
  const me = you(game);
  autoField(me);
  const t = game.turn;
  const did = { xpBuys: me.xpBuys - t.xp0, rolls: me.rolls - t.rolls0, sent: me.sent - t.sent0 };
  game.history.push({
    round: t.round, start: t.start, did, strong: t.strong, end: { gold: me.gold, level: me.level },
    match: actionOf(did) === actionOf(t.strong), you: actionOf(did), line: actionOf(t.strong),
  });
  const results = [];
  if (rd.kind === 'pve') {
    for (const p of game.players) if (teamAlive(game, p.team)) p.gold += 1 + game.rng.int(3);
  } else {
    const order = game.teams.filter((x) => x.placement == null).map((x) => x.id);
    for (let i = order.length - 1; i > 0; i--) { const j = game.rng.int(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
    const duel = (ta, tb, ghost) => {
      const pa = game.players.filter((p) => p.team === ta);
      const pb = game.players.filter((p) => p.team === tb);
      const sh = game.rng.next() < 0.5 ? [pb[0], pb[1]] : [pb[1], pb[0]];
      results.push(fight(game, pa[0], sh[0], rd, ghost), fight(game, pa[1], sh[1], rd, ghost));
    };
    for (let i = 0; i + 1 < order.length; i += 2) duel(order[i], order[i + 1], false);
    if (order.length % 2 === 1 && order.length > 1) duel(order[order.length - 1], order[game.rng.int(order.length - 1)], true);
  }
  game.log = results;
  // Eliminations: lowest HP out first, placements by teams still alive.
  const dead = game.teams.filter((x) => x.placement == null && x.hp <= 0).sort((a, b) => a.hp - b.hp);
  let aliveCount = game.teams.filter((x) => x.placement == null).length;
  for (const tm of dead) {
    tm.placement = aliveCount;
    aliveCount -= 1;
    if (tm.id === 0) game.goldAtDeath = me.gold;
  }
  const left = game.teams.filter((x) => x.placement == null);
  if (game.teams[0].placement != null || left.length <= 1 || game.ri >= game.schedule.length - 1) finish(game);
  game.turn = null;
  return results;
}

function finish(game) {
  const left = game.teams.filter((x) => x.placement == null).sort((a, b) => b.hp - a.hp);
  let place = 1;
  // Your team is out: the rest of the lobby keeps its order by HP.
  for (const tm of left) tm.placement = place++;
  if (game.goldAtDeath == null) game.goldAtDeath = you(game).gold;
  game.placement = game.teams[0].placement;
  game.over = true;
}

// After the game: rounds where your action differed from the benchmark line.
export function debrief(game) {
  const h = game.history;
  const diffs = h.filter((r) => !r.match);
  const matched = h.length ? Math.round(((h.length - diffs.length) / h.length) * 100) : 0;
  const deadWithGold = game.teams[0].hp <= 0 && game.goldAtDeath >= 10;
  return { placement: game.placement, rounds: h.length, matched, diffs, goldAtDeath: game.goldAtDeath, deadWithGold, sent: you(game).sent };
}

// Play a whole game with a fixed line for you (tests, baselines): 'standard'
// follows the benchmark, 'hold' never spends.
export function autoplay(game, policy = 'standard') {
  const me = you(game);
  me.auto = policy !== 'hold';
  while (!game.over) {
    const t = startRound(game);
    if (!t) break;
    if (policy === 'standard') execPlan(me, game, strongPlan(me, { idx: t.idx, hp: game.teams[0].hp, offsets: game.calib.offsets }));
    endRound(game);
  }
  return game;
}
