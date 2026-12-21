// Rules-based post-game analysis. Pure functions shared by the page and the tests.
// Everything here works on completed games from data/games.json; nothing
// adapts to a game in progress.

// Expected level by the stage a player is eliminated in. A simple standard
// curve: 6 by stage 3, 7 by stage 4, 8 by stage 5 and later.
export const LEVEL_CURVE = { 1: 3, 2: 4, 3: 6, 4: 7, 5: 8, 6: 8, 7: 8, 8: 8 };

export const VIEWS = {
  duo: { label: 'Double Up together', test: (g) => g.mode === 'doubleup' && g.together },
  doubleup: { label: 'All Double Up', test: (g) => g.mode === 'doubleup' },
  ranked: { label: 'Solo ranked', test: (g) => g.mode === 'ranked' },
  all: { label: 'All games', test: () => true },
};

export function filterGames(games, view = 'duo') {
  const v = VIEWS[view] || VIEWS.duo;
  return games.filter(v.test);
}

const stageNum = (p) => (p?.stage ? Number(p.stage.split('-')[0]) : null);

// Placement on the scale that matters for the mode: team rank (1-4) in Double Up,
// individual (1-8) otherwise.
export function outcome(game, slug) {
  const p = game.players[slug];
  if (!p) return null;
  if (game.mode === 'doubleup') return p.teamPlacement ?? Math.ceil(p.placement / 2);
  return p.placement;
}
export const scaleMax = (game) => (game.mode === 'doubleup' ? 4 : 8);
export const isBottom = (game, slug) => {
  const o = outcome(game, slug);
  return o != null && o > scaleMax(game) / 2;
};
export const isTop = (game, slug) => {
  const o = outcome(game, slug);
  return o != null && o <= scaleMax(game) / 2;
};
const survived = (game, slug) => outcome(game, slug) === 1;

export function belowCurve(p) {
  const s = stageNum(p);
  if (s == null || p.level == null) return false;
  return p.level < (LEVEL_CURVE[s] ?? 8);
}

// Completed items sitting on 1- and 2-cost units once the player had reached
// level 7+: post-game data only shows the final board, so this is the closest
// proxy for "items left on a unit you weren't keeping".
export function parkedItems(p) {
  if (!p || (p.level ?? 0) < 7) return [];
  const out = [];
  for (const u of p.units || []) {
    if (u.cost == null || u.cost > 2 || (u.star ?? 0) >= 3) continue;
    const completed = u.items.length - (u.components || 0);
    if (completed > 0) out.push({ unit: u.name, items: u.items });
  }
  return out;
}
export const parkedCount = (p) => parkedItems(p).reduce((n, x) => n + x.items.length, 0);
export const componentCount = (p) => (p?.units || []).reduce((n, u) => n + (u.components || 0), 0);

export function contestedUnits(game) {
  const ps = Object.values(game.players);
  if (ps.length < 2 || !game.together) return [];
  const [a, b] = ps.map((p) => new Set(p.units.map((u) => u.name)));
  return [...a].filter((n) => b.has(n) && n !== '(unassigned)').sort();
}

export function gameFacts(game) {
  const slugs = Object.keys(game.players);
  const facts = { contested: contestedUnits(game), perPlayer: {} };
  for (const s of slugs) {
    const p = game.players[s];
    facts.perPlayer[s] = {
      outcome: outcome(game, s),
      belowCurve: belowCurve(p),
      expectedLevel: stageNum(p) != null ? LEVEL_CURVE[stageNum(p)] ?? 8 : null,
      parked: parkedItems(p),
      components: componentCount(p),
    };
  }
  if (game.together && slugs.length === 2) {
    const [a, b] = slugs;
    const ta = game.players[a].timeEliminated;
    const tb = game.players[b].timeEliminated;
    if (ta != null && tb != null && ta !== tb) {
      facts.firstOut = ta < tb ? a : b;
      facts.gapSec = Math.abs(ta - tb);
    }
  }
  return facts;
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
export const fmtTime = (s) => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`);

// Outcome by trait / augment / unit for one player. Legend augments are dropped.
export function outcomesBy(games, slug, kind, { min = 3 } = {}) {
  const acc = new Map();
  for (const g of games) {
    const p = g.players[slug];
    if (!p) continue;
    const o = outcome(g, slug);
    let names = [];
    if (kind === 'traits') names = p.traits.filter((t) => t.style == null || t.style >= 2 || (t.units ?? 0) >= 3).map((t) => t.name);
    else if (kind === 'augments') names = p.augments.filter((a) => !a.legend).map((a) => a.name);
    else if (kind === 'units') names = p.units.filter((u) => u.items.length >= 2).map((u) => u.name);
    for (const n of new Set(names)) {
      if (!acc.has(n)) acc.set(n, { name: n, outcomes: [], games: [] });
      acc.get(n).outcomes.push({ o, max: scaleMax(g) });
      acc.get(n).games.push(g.id);
    }
  }
  return [...acc.values()]
    .filter((r) => r.outcomes.length >= min)
    .map((r) => ({
      name: r.name,
      n: r.outcomes.length,
      avg: round1(mean(r.outcomes.map((x) => x.o))),
      topHalf: r.outcomes.filter((x) => x.o <= x.max / 2).length,
      games: r.games,
    }))
    .sort((a, b) => a.avg - b.avg || b.n - a.n);
}

export function trend(games, slugs, { window = 10 } = {}) {
  const chron = [...games].filter((g) => g.datetime != null).sort((a, b) => a.datetime - b.datetime);
  const series = {};
  for (const s of slugs) {
    const pts = chron.filter((g) => g.players[s]).map((g) => ({ t: g.datetime, o: outcome(g, s), id: g.id, max: scaleMax(g) }));
    series[s] = pts.map((pt, i) => {
      const w = pts.slice(Math.max(0, i - window + 1), i + 1);
      return { ...pt, rolling: round1(mean(w.map((x) => x.o))) };
    });
  }
  return series;
}

export function summary(games, slug) {
  const mine = games.filter((g) => g.players[slug]);
  const os = mine.map((g) => outcome(g, slug));
  return {
    n: mine.length,
    avg: round1(mean(os)),
    avgPlacement: round1(mean(mine.map((g) => g.players[slug].placement).filter((x) => x != null))),
    firsts: os.filter((o) => o === 1).length,
    topHalf: mine.filter((g) => isTop(g, slug)).length,
    avgLevel: round1(mean(mine.map((g) => g.players[slug].level).filter((x) => x != null))),
    avgGoldLeft: round1(mean(mine.filter((g) => !survived(g, slug)).map((g) => g.players[slug].goldLeft).filter((x) => x != null))),
  };
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * "Your habits": specific patterns with the evidence that triggered them.
 * Each rule only fires with a minimum sample, and every finding lists its games.
 * @returns {{id:string, who:string, level:'warn'|'info'|'good', text:string, k:number, n:number, games:string[]}[]}
 */
export function habits(games, players) {
  const out = [];
  const slugs = Object.keys(players);
  for (const s of slugs) {
    const name = players[s].label;
    const mine = games.filter((g) => g.players[s]);
    if (mine.length < 3) continue;
    const P = (g) => g.players[s];
    const bottomLabel = (g) => (g.mode === 'doubleup' ? 'bottom-2' : 'bottom-4');

    // 1. Level at elimination in bad finishes.
    const bottoms = mine.filter((g) => isBottom(g, s) && P(g).level != null);
    const low = bottoms.filter((g) => P(g).level <= 7);
    if (bottoms.length >= 3 && low.length / bottoms.length >= 0.5) {
      const tops = mine.filter((g) => isTop(g, s) && P(g).level != null);
      const topLvl = round1(mean(tops.map((g) => P(g).level)));
      out.push({
        id: 'low-level-bottom', who: s, level: 'warn', k: low.length, n: bottoms.length, games: low.map((g) => g.id),
        text: `${name}: in ${low.length} of ${bottoms.length} ${bottomLabel(bottoms[0])} finishes you were level 7 or lower at elimination` +
          (topLvl != null ? ` (top-half finishes average level ${topLvl}).` : '.'),
      });
    }

    else if (bottoms.length >= 5) {
      const ok = bottoms.filter((g) => P(g).level >= 8);
      if (ok.length / bottoms.length >= 0.7) {
        out.push({
          id: 'level-ok', who: s, level: 'good', k: ok.length, n: bottoms.length, games: ok.map((g) => g.id),
          text: `${name}: levelling isn't what's costing you. In ${ok.length} of ${bottoms.length} ${bottomLabel(bottoms[0])} finishes you were already level 8+ at elimination.`,
        });
      }
    }

    // 2. Behind the standard level curve for the stage you died in.
    const curved = mine.filter((g) => P(g).stage && P(g).level != null && !survived(g, s));
    const behind = curved.filter((g) => belowCurve(P(g)));
    if (curved.length >= 4 && behind.length >= 3 && behind.length / curved.length >= 0.3) {
      out.push({
        id: 'below-curve', who: s, level: 'warn', k: behind.length, n: curved.length, games: behind.map((g) => g.id),
        text: `${name}: below the standard level curve (6 by stage 3, 7 by stage 4, 8 by stage 5) when eliminated in ${behind.length} of ${curved.length} games.`,
      });
    }

    // 3. Gold left unspent at elimination.
    const losses = mine.filter((g) => !survived(g, s) && P(g).goldLeft != null);
    const rich = losses.filter((g) => P(g).goldLeft >= 10);
    if (losses.length >= 3 && rich.length >= 2 && rich.length / losses.length >= 0.3) {
      out.push({
        id: 'unspent-gold', who: s, level: 'warn', k: rich.length, n: losses.length, games: rich.map((g) => g.id),
        text: `${name}: died with 10+ gold unspent in ${rich.length} of ${losses.length} games you didn't win (average ${round1(mean(rich.map((g) => P(g).goldLeft)))} gold; ${losses.filter((g) => P(g).goldLeft >= 30).length} times 30+). Gold has no value once you're out: when the next loss can end the game, roll it down.`,
      });
    }

    // 4. Completed items parked on cheap units late.
    const late = mine.filter((g) => (P(g).level ?? 0) >= 7);
    const parked = late.filter((g) => parkedCount(P(g)) >= 2);
    if (late.length >= 4 && parked.length >= 3 && parked.length / late.length >= 0.25) {
      out.push({
        id: 'parked-items', who: s, level: 'warn', k: parked.length, n: late.length, games: parked.map((g) => g.id),
        text: `${name}: in ${parked.length} of ${late.length} games at level 7+, two or more completed items were still on 1–2 cost units at the end.`,
      });
    }

    // 5. Unbuilt components on board at the end.
    const comps = mine.filter((g) => componentCount(P(g)) >= 2);
    if (comps.length >= 3 && comps.length / mine.length >= 0.25) {
      out.push({
        id: 'components', who: s, level: 'info', k: comps.length, n: mine.length, games: comps.map((g) => g.id),
        text: `${name}: finished ${comps.length} of ${mine.length} games holding 2+ unbuilt components on board.`,
      });
    }

    // 6. Early exits.
    const staged = mine.filter((g) => P(g).stage);
    const early = staged.filter((g) => !survived(g, s) && stageNum(P(g)) <= 3);
    if (staged.length >= 5 && early.length >= 2 && early.length / staged.length >= 0.15) {
      out.push({
        id: 'early-exit', who: s, level: 'warn', k: early.length, n: staged.length, games: early.map((g) => g.id),
        text: `${name}: eliminated in stage 3 or earlier in ${early.length} of ${staged.length} games.`,
      });
    }

    // 7. Best and worst traits by outcome (min 3 games each).
    const traits = outcomesBy(mine, s, 'traits', { min: 5 });
    if (traits.length >= 2) {
      const best = traits[0];
      const worst = traits[traits.length - 1];
      if (worst.avg - best.avg >= 0.5) {
        out.push({
          id: 'traits', who: s, level: 'info', k: best.n, n: mine.length, games: best.games,
          text: `${name}: best trait ${best.name} (avg ${best.avg}, ${plural(best.n, 'game')}); worst ${worst.name} (avg ${worst.avg}, ${plural(worst.n, 'game')}).`,
        });
      }
    }
  }

  // Team-level patterns (Double Up together only).
  const duo = games.filter((g) => g.mode === 'doubleup' && g.together && Object.keys(g.players).length === 2);
  if (duo.length >= 4) {
    const contested = duo.filter((g) => contestedUnits(g).length >= 2);
    const clean = duo.filter((g) => contestedUnits(g).length === 0);
    if (contested.length >= 3 && clean.length >= 3) {
      const a = round1(mean(contested.map((g) => g.teamPlacement)));
      const b = round1(mean(clean.map((g) => g.teamPlacement)));
      if (Math.abs(a - b) < 0.3 && contested.length >= 5 && clean.length >= 5) {
        out.push({
          id: 'contested-ok', who: 'team', level: 'good', k: contested.length, n: duo.length, games: contested.map((g) => g.id),
          text: `Team: sharing units doesn't show up in your results. ${contested.length} games where you both ended with 2+ of the same unit average team placement ${a}, vs ${b} with none shared.`,
        });
      }
      if (a - b >= 0.3) {
        out.push({
          id: 'contested', who: 'team', level: 'warn', k: contested.length, n: duo.length, games: contested.map((g) => g.id),
          text: `Team: in ${contested.length} of ${duo.length} games you both ended with 2+ of the same unit; those average team placement ${a} vs ${b} when you shared none.`,
        });
      }
    }
    const withGap = duo.map((g) => ({ g, f: gameFacts(g) })).filter((x) => x.f.firstOut);
    for (const s of slugs) {
      const first = withGap.filter((x) => x.f.firstOut === s);
      if (withGap.length >= 5 && first.length / withGap.length >= 0.65) {
        const gaps = first.map((x) => x.f.gapSec).sort((p, q) => p - q);
        out.push({
          id: 'first-out', who: s, level: 'info', k: first.length, n: withGap.length, games: first.map((x) => x.g.id),
          text: `Team: ${players[s].label} was eliminated first in ${first.length} of ${withGap.length} games (median gap ${fmtTime(gaps[Math.floor(gaps.length / 2)])}). Worth sending that player more early gold or units.`,
        });
      }
    }
  }

  const rank = { warn: 0, info: 1, good: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level] || b.k / b.n - a.k / a.n);
}

// ---------- Gold discipline ----------
// Gold left when a player is eliminated is pure waste: it can't be spent after
// the game ends. Only games the player didn't survive count.
export const GOLD_WASTE = 10;

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function stageBucket(stage) {
  const s = stage ? Number(String(stage).split('-')[0]) : null;
  if (s == null || Number.isNaN(s)) return null;
  if (s <= 3) return '≤3';
  if (s >= 6) return '6+';
  return String(s);
}
const BUCKET_ORDER = ['≤3', '4', '5', '6+'];

function goldRows(points, keyOf, order) {
  const groups = new Map();
  for (const p of points) {
    const k = keyOf(p);
    if (k == null) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  const keys = [...groups.keys()].sort(order);
  return keys.map((k) => {
    const ps = groups.get(k);
    const golds = ps.map((p) => p.gold);
    return {
      key: k,
      n: ps.length,
      median: median(golds),
      wasted: ps.filter((p) => p.gold >= GOLD_WASTE).length,
      total: golds.reduce((a, b) => a + b, 0),
    };
  });
}

/**
 * Per-player gold-left-at-elimination stats.
 * @returns {Record<string, {n:number, wasted:number, big:number, median:number|null, total:number,
 *   points:{id:string,t:number,gold:number,stage:string,set:number,outcome:number,max:number}[],
 *   bySet:object[], byStage:object[], cleanAvg:number|null, wastedAvg:number|null}>}
 */
export function goldDiscipline(games, slugs) {
  const out = {};
  for (const s of slugs) {
    const points = [];
    for (const g of games) {
      const p = g.players[s];
      if (!p || p.goldLeft == null) continue;
      const o = outcome(g, s);
      if (o === 1) continue; // survived: leftover gold didn't cost anything
      points.push({ id: g.id, t: g.datetime, gold: p.goldLeft, stage: p.stage, set: g.set, outcome: o, max: scaleMax(g), mode: g.mode });
    }
    points.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
    const golds = points.map((p) => p.gold);
    const wastedPts = points.filter((p) => p.gold >= GOLD_WASTE);
    const cleanPts = points.filter((p) => p.gold < GOLD_WASTE);
    // compare outcomes on a 0..1 scale so mixed modes don't skew it
    const rel = (ps) => (ps.length ? round1(mean(ps.map((p) => p.outcome))) : null);
    out[s] = {
      n: points.length,
      wasted: wastedPts.length,
      big: points.filter((p) => p.gold >= 30).length,
      median: median(golds),
      total: golds.reduce((a, b) => a + b, 0),
      points,
      bySet: goldRows(points, (p) => p.set, (a, b) => b - a),
      byStage: goldRows(points, (p) => stageBucket(p.stage), (a, b) => BUCKET_ORDER.indexOf(a) - BUCKET_ORDER.indexOf(b)),
      wastedAvg: rel(wastedPts),
      cleanAvg: rel(cleanPts),
    };
  }
  return out;
}
