// Champion roster and trait logic for the trainer. Pure functions, shared by the
// page, the build script (scripts/fetch-icons.mjs) and the tests.
//
// Roster shape:
//   { set, source, champions: [{ name, cost, traits: [name], ability?: { name, desc } }],
//     traits: [{ name, desc?, breakpoints: [{ min, max?, style?, desc? }] }] }
// The live roster is generated at build time into assets/tft/roster.js; the
// committed fallback is data/trainer-roster.json (from data/games.json).

export const TIER_NAMES = { 0: 'inactive', 1: 'bronze', 2: 'silver', 3: 'gold', 4: 'prismatic' };

const setNum = (id) => {
  const m = String(id ?? '').match(/TFT(?:Set)?_?(\d+)/i);
  return m ? Number(m[1]) : 0;
};
const clean = (s) => String(s ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/@[^@]*@/g, '?').replace(/\s+/g, ' ').trim();

function traitsFromEffects(effects = []) {
  return effects
    .filter((e) => e && (e.minUnits ?? e.min) != null)
    .map((e) => ({ min: e.minUnits ?? e.min, max: e.maxUnits ?? e.max ?? null, style: e.style ?? null }))
    .filter((b) => b.min > 0 && b.min < 25)
    .sort((a, b) => a.min - b.min);
}

/**
 * Data Dragon tft-champion.json + tft-trait.json -> roster for the newest set.
 * Data Dragon may only carry id/name/tier/image; traits and abilities are
 * taken when present and left empty otherwise.
 */
export function rosterFromDdragon(champJson, traitJson) {
  const champs = Object.values(champJson?.data || {}).filter((e) => e?.name && e.tier >= 1 && e.tier <= 5);
  if (!champs.length) return null;
  const set = Math.max(...champs.map((e) => setNum(e.id)));
  const traitById = new Map();
  for (const t of Object.values(traitJson?.data || {})) if (setNum(t.id) === set || !set) traitById.set(t.id, t);
  const traitName = (x) => (traitById.get(x)?.name ?? x);
  const champions = champs.filter((e) => setNum(e.id) === set)
    .map((e) => ({
      name: e.name,
      cost: e.tier,
      traits: (e.traits || []).map((x) => clean(traitName(typeof x === 'string' ? x : x?.name ?? x?.id))).filter(Boolean),
      ...(e.ability?.name ? { ability: { name: clean(e.ability.name), desc: clean(e.ability.desc ?? e.ability.description) } } : {}),
    }));
  const traits = [...traitById.values()].map((t) => ({
    name: t.name,
    ...(t.desc || t.description ? { desc: clean(t.desc ?? t.description) } : {}),
    breakpoints: traitsFromEffects(t.effects),
  }));
  return dedupe({ set, source: 'Data Dragon', champions, traits });
}

/** CommunityDragon cdragon/tft/en_us.json -> roster for the newest set. */
export function rosterFromCdragon(json) {
  const sets = json?.setData || json?.sets;
  const list = Array.isArray(sets) ? sets : Object.values(sets || {});
  const usable = list.filter((s) => (s.champions || []).some((c) => c.cost >= 1 && c.cost <= 5 && (c.traits || []).length));
  if (!usable.length) return null;
  const latest = usable.reduce((a, b) => (Number(b.number ?? b.set ?? 0) > Number(a.number ?? a.set ?? 0) ? b : a));
  const champions = latest.champions
    .filter((c) => c.cost >= 1 && c.cost <= 5 && (c.traits || []).length && c.name)
    .map((c) => ({ name: c.name, cost: c.cost, traits: c.traits.map(clean), ...(c.ability?.name ? { ability: { name: clean(c.ability.name), desc: clean(c.ability.desc) } } : {}) }));
  const traits = (latest.traits || []).map((t) => ({ name: t.name, ...(t.desc ? { desc: clean(t.desc) } : {}), breakpoints: traitsFromEffects(t.effects) }));
  return dedupe({ set: Number(latest.number ?? latest.set) || null, source: 'CommunityDragon', champions, traits });
}

function dedupe(r) {
  const seen = new Map();
  for (const c of r.champions) if (!seen.has(c.name)) seen.set(c.name, c);
  const ts = new Map();
  for (const t of r.traits) if (t.name && !ts.has(t.name)) ts.set(t.name, t);
  return { ...r, champions: [...seen.values()], traits: [...ts.values()] };
}

/**
 * Fallback roster from their own games (newest regular set): champion costs
 * from the data, traits inferred from which active traits travel with each
 * unit, breakpoints from the fewest units seen at each tier. Labelled
 * "inferred" in the UI.
 */
export function rosterFromGames(games = []) {
  const ok = games.filter((g) => g.set != null && g.mode !== 'revival' && !(g.queueId >= 6100 && g.queueId <= 6130));
  if (!ok.length) return null;
  const set = Math.max(...ok.map((g) => g.set));
  const boards = [];
  for (const g of ok.filter((x) => x.set === set)) for (const p of Object.values(g.players || {})) boards.push(p);
  const cost = new Map();
  const seenWith = new Map(); // unit -> Map(trait -> boards)
  const unitBoards = new Map();
  const traitBoards = new Map();
  const tiers = new Map(); // trait -> Map(tier -> min units)
  for (const p of boards) {
    const names = new Set((p.units || []).filter((u) => u.cost >= 1 && u.cost <= 5).map((u) => { cost.set(u.name, u.cost); return u.name; }));
    const active = new Set();
    for (const t of p.traits || []) {
      if (!t.name || !(t.tier >= 1)) continue;
      active.add(t.name);
      if (!tiers.has(t.name)) tiers.set(t.name, new Map());
      const m = tiers.get(t.name);
      if (t.units != null) m.set(t.tier, Math.min(m.get(t.tier) ?? Infinity, t.units));
    }
    for (const t of active) traitBoards.set(t, (traitBoards.get(t) || 0) + 1);
    for (const u of names) {
      unitBoards.set(u, (unitBoards.get(u) || 0) + 1);
      if (!seenWith.has(u)) seenWith.set(u, new Map());
      for (const t of active) seenWith.get(u).set(t, (seenWith.get(u).get(t) || 0) + 1);
    }
  }
  const n = boards.length || 1;
  const champions = [...cost].map(([name, c]) => {
    const nb = unitBoards.get(name) || 0;
    const scored = [...(seenWith.get(name) || [])]
      .map(([t, k]) => ({ t, p: k / nb, lift: k / nb / ((traitBoards.get(t) || 1) / n) }))
      .filter((x) => nb >= 2 && x.p >= 0.75 && x.lift >= 1.2)
      .sort((a, b) => b.p - a.p || b.lift - a.lift)
      .slice(0, 3)
      .map((x) => x.t);
    // "X (unique)" traits belong to champion X only.
    const own = [...(seenWith.get(name) || []).keys()].filter((t) => t === `${name} (unique)`);
    return { name, cost: c, traits: [...new Set([...own, ...scored.filter((t) => !/\(unique\)$/.test(t))])].slice(0, 3) };
  });
  const traits = [...tiers].map(([name, m]) => {
    const bps = [];
    let last = 0;
    for (const [tier, min] of [...m].sort((a, b) => a[0] - b[0])) if (min > last) { bps.push({ min, style: Math.min(4, tier) }); last = min; }
    return { name, breakpoints: bps };
  });
  return { set, source: 'inferred from your games', champions: champions.sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name)), traits: traits.sort((a, b) => a.name.localeCompare(b.name)) };
}

// ---- trait counting -------------------------------------------------------

export function indexRoster(roster) {
  return {
    roster,
    champ: new Map((roster?.champions || []).map((c) => [c.name, c])),
    trait: new Map((roster?.traits || []).map((t) => [t.name, t])),
  };
}

/** Unique champions per trait (TFT counts each champion once, whatever its star). */
export function traitCounts(names, idx) {
  const counts = new Map();
  for (const n of new Set(names)) {
    for (const t of idx.champ.get(n)?.traits || []) counts.set(t, (counts.get(t) || 0) + 1);
  }
  return counts;
}

/** Status of one trait at `count` units: active tier, style, next breakpoint. */
export function traitStatus(name, count, idx) {
  const bps = idx.trait.get(name)?.breakpoints || [];
  let tier = 0;
  for (let i = 0; i < bps.length; i++) if (count >= bps[i].min) tier = i + 1;
  const next = bps[tier] ? bps[tier].min : null;
  const style = tier ? (bps[tier - 1].style ?? Math.min(4, tier + (bps.length >= 4 && tier === bps.length ? 1 : 0))) : 0;
  return { name, count, tier, tiers: bps.length, style: Math.max(0, Math.min(4, style)), next, active: tier > 0, breakpoints: bps };
}

/** Synergies for a set of board unit names: active first, then by count. */
export function synergies(names, idx) {
  return [...traitCounts(names, idx)]
    .map(([t, c]) => traitStatus(t, c, idx))
    .sort((a, b) => (b.active - a.active) || (b.style - a.style) || (b.count - a.count) || a.name.localeCompare(b.name));
}

/** Traits of `name` that would advance one of yours (you have the trait and not this champion yet). */
export function advancingTraits(name, boardNames, idx) {
  const have = new Set(boardNames);
  if (have.has(name)) return [];
  const counts = traitCounts(boardNames, idx);
  return (idx.champ.get(name)?.traits || []).filter((t) => counts.has(t));
}

export const goldBand = (g) => (g >= 50 ? '50+' : g >= 30 ? '30–49' : g >= 10 ? '10–29' : '0–9');

/**
 * Live roster first; fill champions that have no traits (and missing trait
 * definitions) from the fallback, matched by name.
 */
export function mergeRoster(live, fallback) {
  if (!live?.champions?.length) return fallback || null;
  if (!fallback?.champions?.length) return live;
  const fb = new Map(fallback.champions.map((c) => [c.name, c]));
  const champions = live.champions.map((c) => (c.traits?.length ? c : { ...c, traits: fb.get(c.name)?.traits || [] }));
  const traits = new Map((fallback.traits || []).map((t) => [t.name, t]));
  for (const t of live.traits || []) traits.set(t.name, t.breakpoints?.length ? t : { ...traits.get(t.name), ...t, breakpoints: traits.get(t.name)?.breakpoints || [] });
  const filled = champions.some((c, i) => c.traits.length && !live.champions[i].traits?.length);
  return { ...live, source: filled ? `${live.source} + traits inferred from your games` : live.source, champions, traits: [...traits.values()] };
}
