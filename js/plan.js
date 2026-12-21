// Pre-game duo game plan. A static card built once from completed games in
// data/games.json: it never polls, never re-renders on a timer and never reads a
// game in progress. Riot allows static pre-game recommendations; it bans
// real-time adaptive advice, so nothing on this page may change during a game.
// Augments are not used at all, so no Legend or Legend-augment stats appear.

import { outcome, contestedUnits } from './analysis.js';
import * as ui from './ui.js';

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

/** Small-sample penalty: comps are shrunk toward the player's own average as if
 * they had PRIOR_N extra games at that average. */
export const PRIOR_N = 3;
/** A unit is "core" to a comp if it held a completed item in this share of its games
 * (the usual carry always counts). These are the units a duo would fight over. */
export const CORE_SHARE = 0.4;

export const POOLS = {
  doubleup: { label: 'Double Up games', scale: 'team placement 1–4', test: (g) => g.mode === 'doubleup' },
  all: { label: 'All modes', scale: 'individual placement 1–8', test: () => true },
};

// Placement on the pool's scale. Double Up: team rank 1–4. All modes: individual 1–8,
// so solo and Double Up games can be averaged together.
export function placeOf(game, slug, pool) {
  const p = game.players[slug];
  if (!p) return null;
  if (pool === 'doubleup') return outcome(game, slug);
  return p.placement ?? null;
}
// Top 4 of 8: individual placement 1–4, which in Double Up is team top 2.
export function isTop4(game, slug) {
  const p = game.players[slug];
  if (!p) return false;
  if (p.placement != null) return p.placement <= 4;
  return game.mode === 'doubleup' ? outcome(game, slug) <= 2 : false;
}

/** The trait a board was built around: highest style (bronze→prismatic), then most units. */
export function primaryTrait(p) {
  const ts = [...(p?.traits || [])].sort((a, b) => (b.style ?? 0) - (a.style ?? 0) || (b.units ?? 0) - (a.units ?? 0));
  return ts[0]?.name ?? null;
}
/** The carry: the unit holding the most completed items, then highest cost, then star. */
export function carryOf(p) {
  const done = (u) => (u.items?.length ?? 0) - (u.components ?? 0);
  const us = (p?.units || []).filter((u) => u.name && u.name !== '(unassigned)');
  const best = [...us].sort((a, b) => done(b) - done(a) || (b.cost ?? 0) - (a.cost ?? 0) || (b.star ?? 0) - (a.star ?? 0))[0];
  return best && done(best) > 0 ? best.name : null;
}

/** Board style from the final board: a 3-star 1–3 cost is reroll, a 3-star 4-cost is 4-cost reroll. */
export function boardStyle(p) {
  const units = p?.units || [];
  if (units.some((u) => (u.star ?? 0) >= 3 && u.cost != null && u.cost <= 3)) return 'reroll';
  if (units.some((u) => (u.star ?? 0) >= 3 && u.cost === 4)) return '4-cost reroll';
  if ((p?.level ?? 0) >= 9) return 'fast 9';
  return 'level';
}
export const isReroll = (p) => /reroll/.test(boardStyle(p));

const mode = (xs) => {
  const c = new Map();
  for (const x of xs) if (x != null) c.set(x, (c.get(x) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0]?.[0] ?? null;
};

/**
 * Comps one player has played, keyed by primary trait, with avg placement,
 * top-4 count and n. `score` is the shrunk average used for ranking (lower is better).
 */
export function compsFor(games, slug, { pool = 'doubleup', priorN = PRIOR_N, coreShare = CORE_SHARE } = {}) {
  const mine = games.filter((g) => POOLS[pool].test(g) && g.players[slug] && placeOf(g, slug, pool) != null);
  const baseline = mean(mine.map((g) => placeOf(g, slug, pool)));
  const acc = new Map();
  for (const g of mine) {
    const p = g.players[slug];
    const key = primaryTrait(p);
    if (!key) continue;
    if (!acc.has(key)) acc.set(key, []);
    acc.get(key).push(g);
  }
  const comps = [];
  for (const [trait, gs] of acc) {
    const places = gs.map((g) => placeOf(g, slug, pool));
    const counts = new Map();
    for (const g of gs) for (const n of new Set(g.players[slug].units.filter((u) => (u.items?.length ?? 0) - (u.components ?? 0) > 0).map((u) => u.name))) if (n !== '(unassigned)') counts.set(n, (counts.get(n) || 0) + 1);
    const carry = mode(gs.map((g) => carryOf(g.players[slug])));
    const core = new Set([...counts].filter(([, c]) => c / gs.length >= coreShare).map(([n]) => n));
    if (carry) core.add(carry);
    const sum = places.reduce((a, b) => a + b, 0);
    comps.push({
      slug, trait, carry, core: [...core].sort(),
      n: gs.length,
      avg: round1(sum / gs.length),
      top4: gs.filter((g) => isTop4(g, slug)).length,
      score: (sum + priorN * baseline) / (gs.length + priorN),
      style: mode(gs.map((g) => boardStyle(g.players[slug]))),
      games: gs.map((g) => g.id),
    });
  }
  return comps.sort((a, b) => a.score - b.score || b.n - a.n || a.trait.localeCompare(b.trait));
}

/** Units (and the trait line) two comps would fight over in the shared Double Up pool. */
export function contest(a, b) {
  const bs = new Set(b.core);
  const units = a.core.filter((u) => bs.has(u));
  return { units, sameTrait: a.trait === b.trait, contested: units.length > 0 || a.trait === b.trait };
}

/**
 * Comp pairs (one comp per player) that share no core units and no primary trait,
 * ranked by combined shrunk average placement. Comps need at least minN games.
 */
export function suggestPairs(compsA, compsB, { max = 3, minN = 2 } = {}) {
  const pairs = [];
  for (const a of compsA.filter((c) => c.n >= minN)) {
    for (const b of compsB.filter((c) => c.n >= minN)) {
      if (contest(a, b).contested) continue;
      pairs.push({ a, b, score: a.score + b.score });
    }
  }
  pairs.sort((x, y) => x.score - y.score || (y.a.n + y.b.n) - (x.a.n + x.b.n));
  // Prefer variety: don't hand out the same comp in every suggestion if there is an alternative.
  const out = [];
  const used = new Map();
  for (const p of pairs) {
    if (out.length >= max) break;
    const ka = `a:${p.a.trait}`; const kb = `b:${p.b.trait}`;
    if ((used.get(ka) || 0) >= 2 || (used.get(kb) || 0) >= 2) continue;
    out.push(p);
    used.set(ka, (used.get(ka) || 0) + 1);
    used.set(kb, (used.get(kb) || 0) + 1);
  }
  if (out.length < max) for (const p of pairs) if (out.length < max && !out.includes(p)) out.push(p);
  return out.slice(0, max);
}

const pl = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Up to `max` short duo reminders from Double Up games played together.
 * Each rule needs a minimum sample and cites k of n.
 */
export function duoHabits(games, players, { max = 3 } = {}) {
  const slugs = Object.keys(players);
  if (slugs.length < 2) return [];
  const [s1, s2] = slugs;
  const name = (s) => players[s]?.label ?? s;
  const duo = games.filter((g) => g.mode === 'doubleup' && g.together && g.players[s1] && g.players[s2]);
  const team = (g) => g.teamPlacement ?? outcome(g, s1);
  const bottom = duo.filter((g) => team(g) >= 3);
  const top = duo.filter((g) => team(g) <= 2);
  const out = [];
  const add = (id, level, k, n, text, gs) => out.push({ id, level, k, n, text, games: gs.map((g) => g.id) });
  const rate = (k, n) => (n ? k / n : 0);

  if (bottom.length >= 3) {
    const both = bottom.filter((g) => isReroll(g.players[s1]) && isReroll(g.players[s2]));
    if (both.length >= 2 && rate(both.length, bottom.length) >= 0.3) {
      const four = both.filter((g) => boardStyle(g.players[s1]) === '4-cost reroll' && boardStyle(g.players[s2]) === '4-cost reroll');
      const what = four.length === both.length ? '4-cost reroll' : 'reroll';
      add('both-reroll', 'warn', both.length, bottom.length,
        `You both went ${what} in ${both.length} of your ${bottom.length} bottom-2 games. Agree who rerolls and who levels before you lock in.`, both);
    }
    const shared = bottom.filter((g) => contestedUnits(g).length >= 2);
    const sharedTop = top.filter((g) => contestedUnits(g).length >= 2);
    if (shared.length >= 2 && rate(shared.length, bottom.length) >= 0.3 && rate(shared.length, bottom.length) > rate(sharedTop.length, top.length)) {
      add('contested', 'warn', shared.length, bottom.length,
        `You ended with 2+ of the same units in ${shared.length} of ${bottom.length} bottom-2 games (${sharedTop.length} of ${top.length} top-2). Split the pool before you queue.`, shared);
    }
    const sameLine = bottom.filter((g) => primaryTrait(g.players[s1]) && primaryTrait(g.players[s1]) === primaryTrait(g.players[s2]));
    if (sameLine.length >= 2 && rate(sameLine.length, bottom.length) >= 0.25) {
      add('same-trait', 'warn', sameLine.length, bottom.length,
        `You both built around the same trait in ${sameLine.length} of ${bottom.length} bottom-2 games. Pick different lines.`, sameLine);
    }
    const low = bottom.filter((g) => (g.players[s1].level ?? 9) <= 7 && (g.players[s2].level ?? 9) <= 7);
    if (low.length >= 2 && rate(low.length, bottom.length) >= 0.3) {
      add('both-low', 'warn', low.length, bottom.length,
        `You were both level 7 or lower at the end of ${low.length} of ${bottom.length} bottom-2 games. At least one of you should push levels.`, low);
    }
    const rich = bottom.filter((g) => [s1, s2].some((s) => (g.players[s].goldLeft ?? 0) >= 10));
    if (rich.length >= 2 && rate(rich.length, bottom.length) >= 0.3) {
      add('unspent-gold', 'warn', rich.length, bottom.length,
        `One of you went out holding 10+ gold in ${rich.length} of ${bottom.length} bottom-2 games. When a board is about to fall, roll it or send it.`, rich);
    }
  }
  const timed = duo.filter((g) => g.players[s1].timeEliminated != null && g.players[s2].timeEliminated != null && g.players[s1].timeEliminated !== g.players[s2].timeEliminated);
  if (timed.length >= 5) {
    for (const s of [s1, s2]) {
      const o = s === s1 ? s2 : s1;
      const first = timed.filter((g) => g.players[s].timeEliminated < g.players[o].timeEliminated);
      if (rate(first.length, timed.length) >= 0.65) {
        add('first-out', 'info', first.length, timed.length,
          `${name(s)} went out first in ${first.length} of ${timed.length} games. ${name(o)}: send early units and gold that way.`, first);
      }
    }
  }
  if (top.length >= 3) {
    const clean = top.filter((g) => contestedUnits(g).length === 0);
    if (clean.length >= 2 && rate(clean.length, top.length) >= 0.6) {
      add('clean-top', 'good', clean.length, top.length,
        `In ${clean.length} of your ${top.length} top-2 games you shared no units. Keep the boards separate.`, clean);
    }
    const split = top.filter((g) => isReroll(g.players[s1]) !== isReroll(g.players[s2]));
    if (split.length >= 2 && rate(split.length, top.length) >= 0.4) {
      add('split-style', 'good', split.length, top.length,
        `In ${split.length} of your ${top.length} top-2 games one of you rerolled and the other leveled.`, split);
    }
  }
  const rank = { warn: 0, info: 1, good: 2 };
  // Strongest rate first, but keep at least one positive reminder when there is one.
  const sorted = out.sort((a, b) => rate(b.k, b.n) - rate(a.k, a.n) || rank[a.level] - rank[b.level]);
  const pick = sorted.slice(0, max);
  const good = sorted.find((h) => h.level === 'good');
  if (good && !pick.includes(good) && pick.length === max) pick[max - 1] = good;
  return pick;
}

/** The set to plan for: the newest set in the data, or null if games carry no set. */
export function currentSet(games) {
  const sets = games.map((g) => g.set).filter((s) => s != null);
  return sets.length ? Math.max(...sets) : null;
}

export function buildPlan(data, { pool = 'doubleup', set = 'current' } = {}) {
  const players = data.players || {};
  const slugs = Object.keys(players);
  const cur = currentSet(data.games || []);
  const games = (data.games || []).filter((g) => set !== 'current' || cur == null || g.set === cur);
  const comps = Object.fromEntries(slugs.map((s) => [s, compsFor(games, s, { pool })]));
  const pairs = slugs.length >= 2 ? suggestPairs(comps[slugs[0]], comps[slugs[1]]) : [];
  return { slugs, set: set === 'current' ? cur : null, games, comps, pairs, habits: duoHabits(games, players) };
}

// ---------- page ----------
if (typeof document !== 'undefined') {
  const $ = (s) => document.querySelector(s);
  const { esc } = ui;
  const state = { data: null, pool: 'doubleup', set: 'current' };

  const seg = (el, options, current, onPick) => {
    el.innerHTML = options.map(([k, label]) => `<button type="button" data-k="${esc(k)}" aria-pressed="${k === current}">${esc(label)}</button>`).join('');
    el.onclick = (e) => { const b = e.target.closest('button'); if (b) onPick(b.dataset.k); };
  };
  const pct = (k, n) => (n ? `${Math.round((100 * k) / n)}%` : '—');
  // Unit cost/star and trait tier lookups from the games themselves (for hex colours).
  let unitInfo = new Map();
  let traitStyle = new Map();
  const indexGames = (games) => {
    unitInfo = new Map(); traitStyle = new Map();
    for (const g of [...games].sort((a, b) => (a.datetime ?? 0) - (b.datetime ?? 0))) {
      for (const [s, p] of Object.entries(g.players || {})) {
        for (const u of p.units || []) if (u.name) unitInfo.set(u.name, { name: u.name, cost: u.cost });
        for (const t of p.traits || []) {
          const k = `${s}|${t.name}`;
          traitStyle.set(k, Math.max(traitStyle.get(k) ?? 0, t.style ?? 0));
        }
      }
    }
  };
  const unitOf = (name) => unitInfo.get(name) ?? { name };
  const traitBadge = (c) => ui.trait({ name: c.trait, style: traitStyle.get(`${c.slug}|${c.trait}`) ?? 0 });
  const minis = (names) => (names.length ? `<span class="minis">${names.map((n) => ui.unitMini(unitOf(n))).join('')}</span>` : '<span class="muted">—</span>');
  const compLine = (c) => `<div class="comp-line">${traitBadge(c)}${c.carry ? `<span class="carry">${ui.unitMini(unitOf(c.carry))}<span>${esc(c.carry)} <span class="muted">carry</span></span></span>` : ''}</div>`;
  const f1 = (x) => (x == null ? '—' : x.toFixed(1));
  const stats = (c) => `avg ${f1(c.avg)} · top-4 ${pct(c.top4, c.n)} · ${pl(c.n, 'game')}${c.n < 5 ? ' <span class="small">(small sample)</span>' : ''}`;

  const render = () => {
    const { data } = state;
    const plan = buildPlan(data, { pool: state.pool, set: state.set });
    indexGames(data.games);
    const { slugs } = plan;
    const label = (s) => esc(data.players[s]?.label ?? s);
    const cur = currentSet(data.games);

    seg($('#pool'), Object.entries(POOLS).map(([k, v]) => [k, v.label]), state.pool, (k) => { state.pool = k; render(); });
    seg($('#set'), [['current', cur != null ? `Set ${cur}` : 'Current set'], ['all', 'All sets']], state.set, (k) => { state.set = k; render(); });
    $('#scale').textContent = `Average is ${POOLS[state.pool].scale}; lower is better. Top-4 means individual placement 1–4 (team top 2 in Double Up).`;

    const haveBoth = slugs.length >= 2 && slugs.every((s) => plan.comps[s].length);
    $('#pairs').innerHTML = plan.pairs.length
      ? plan.pairs.map((p, i) => `<li class="card pair">
          <div class="rank" aria-label="Pair ${i + 1}">${i + 1}</div>
          <div class="pc-${esc(slugs[0])}"><div class="who"><span class="swatch sw-${esc(slugs[0])}"></span>${label(slugs[0])}</div>${compLine(p.a)}<div class="note">${stats(p.a)}</div><div class="core">Core ${minis(p.a.core)}</div></div>
          <div class="pc-${esc(slugs[1])}"><div class="who"><span class="swatch sw-${esc(slugs[1])}"></span>${label(slugs[1])}</div>${compLine(p.b)}<div class="note">${stats(p.b)}</div><div class="core">Core ${minis(p.b.core)}</div></div>
          <div class="note ok">✓ No shared core units: you won't fight over the same copies.</div>
        </li>`).join('')
      : `<li class="note">${haveBoth
        ? 'No comp pair without shared core units has at least 2 games each yet.'
        : 'Pairs need comps for both players. Play or ingest more games together.'}</li>`;

    $('#comps').innerHTML = slugs.map((s) => {
      const cs = plan.comps[s];
      const rows = cs.map((c) => `<tr${c.n < 3 ? ' class="muted thin"' : ''}><td>${traitBadge(c)}</td><td>${c.carry ? `<span class="oc-name">${ui.unitMini(unitOf(c.carry))}${esc(c.carry)}</span>` : '—'}</td><td class="num">${f1(c.avg)}</td><td class="num">${pct(c.top4, c.n)}</td><td class="num">${c.n}</td><td>${minis(c.core)}</td></tr>`).join('');
      return `<div class="card scroll"><h3><span class="swatch sw-${esc(s)}"></span>${label(s)}</h3>${cs.length
        ? `<table><thead><tr><th>Core trait</th><th>Usual carry</th><th class="num">Avg</th><th class="num">Top-4</th><th class="num">n</th><th>Core units (itemized)</th></tr></thead><tbody>${rows}</tbody></table>`
        : '<p class="note">No games in this selection.</p>'}</div>`;
    }).join('');

    $('#habits').innerHTML = plan.habits.length
      ? plan.habits.map((h) => `<li class="${h.level === 'warn' ? 'warn' : ''}"><span class="tag">${h.level === 'good' ? 'keep' : 'watch'}</span> ${esc(h.text)}</li>`).join('')
      : '<li class="note">Not enough Double Up games together for duo reminders yet (needs a few top-2 and bottom-2 finishes).</li>';

    $('#count').textContent = `${pl(plan.games.length, 'game')} in this selection`;
  };

  (async () => {
    const params = new URLSearchParams(location.search);
    let data = null;
    if (!params.has('sample')) {
      try { const r = await fetch('data/games.json', { cache: 'no-cache' }); if (r.ok) data = await r.json(); } catch { /* fall through */ }
    }
    if (!data || !data.games?.length) {
      if (params.has('sample')) {
        data = await (await fetch('data/sample-games.json')).json();
        $('#banner').innerHTML = '<div class="banner">Sample data: invented games for previewing the layout. <a href="plan.html">Back to real data</a>.</div>';
      } else {
        $('#banner').innerHTML = '<div class="banner">No games ingested yet. Run <code>npm run ingest</code> with a Riot API key, or <a href="?sample">preview with sample data</a>.</div>';
        data = data || { players: { nat: { label: 'Nat' }, allison: { label: 'Allison' } }, games: [] };
      }
    }
    data.players = data.players || {};
    data.games = data.games || [];
    state.data = data;
    if (!data.games.some((g) => g.mode === 'doubleup') && data.games.length) state.pool = 'all';
    const cur = currentSet(data.games);
    if (cur != null && data.games.filter((g) => g.set === cur).length < 10) state.set = 'all';
    if (params.has('sample')) document.querySelectorAll('header nav a').forEach((a) => { if (!a.search) a.search = '?sample'; });
    render();
  })();
}
