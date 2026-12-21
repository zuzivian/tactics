// Champion roster and trait logic for the trainer. Pure functions, shared by the
// page, the build script (scripts/fetch-icons.mjs) and the tests.
//
// Roster shape:
//   { set, source, champions: [{ name, cost, traits: [name], ability?: { name, desc } }],
//     traits: [{ name, desc?, breakpoints: [{ min, max?, style?, desc? }] }] }
// The live roster is generated at build time into assets/tft/roster.js; the
// committed fallback is data/trainer-roster.json (from data/games.json).

// The set the trainer plays. Pinned: "newest in the data" picks PBE, event or
// tutorial sets. The build can override it with TFT_SET.
export const TFT_SET = 19;

// Shop costs: 1-5, plus unlock-gated 7-costs (Set 19).
export const validCost = (c) => (c >= 1 && c <= 5) || c === 7;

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
export function rosterFromDdragon(champJson, traitJson, { set = TFT_SET } = {}) {
  // Only TFT<set>_ ids: Data Dragon also ships older, event and PBE entries.
  const prefix = new RegExp(`^TFT${set}_`, 'i');
  const champs = Object.values(champJson?.data || {}).filter((e) => e?.name && validCost(e.tier) && prefix.test(e.id || ''));
  if (!champs.length) return null;
  const traitById = new Map();
  for (const t of Object.values(traitJson?.data || {})) if (prefix.test(t?.id || '')) traitById.set(t.id, t);
  const traitName = (x) => (traitById.get(x)?.name ?? x);
  const champions = champs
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

// Fill @Var@ / @Var*100@ placeholders from a variables object. Values may be
// numbers or per-star arrays ([0, 1-star, 2-star, 3-star, ...] in
// CommunityDragon), shown as "1/2/3". Computed names CommunityDragon doesn't
// ship (ModifiedDamage, TotalHeal...) fall back to the base variable (Damage,
// Heal). Anything still unknown becomes "?".
const round2 = (n) => String(Math.round(n * 100) / 100);
function lookup(vars, k) {
  const keys = Object.keys(vars);
  const find = (name) => vars[name] ?? vars[keys.find((x) => x.toLowerCase() === name.toLowerCase())];
  let v = find(k);
  if (v == null) {
    const base = k.replace(/^(Modified|Total|Scaled|Calculated|Final|Bonus)/i, '');
    if (base && base !== k) v = find(base) ?? find(`Base${base}`);
  }
  return v;
}
function fill(text, vars = {}) {
  return String(text ?? '').replace(/@([A-Za-z0-9_]+)(\*100)?@/g, (_, k, pct) => {
    const v = lookup(vars, k);
    const fmt = (n) => (typeof n === 'number' && Number.isFinite(n) ? round2(pct ? n * 100 : n) : null);
    if (Array.isArray(v)) {
      const stars = (v.length >= 4 ? v.slice(1, 4) : v).map(fmt);
      if (stars.some((x) => x == null)) return '?';
      return new Set(stars).size === 1 ? stars[0] : stars.join('/');
    }
    return fmt(v) ?? '?';
  });
}

// CommunityDragon trait text: a lead-in, then one <row> per breakpoint (or an
// <expandRow> template repeated). Returns { desc, rows: [text per effect] }.
function traitText(desc, effects) {
  const raw = String(desc ?? '');
  const first = raw.search(/<(row|expandRow)>/i);
  const lead = clean(first >= 0 ? raw.slice(0, first) : raw);
  const rows = [...raw.matchAll(/<row>([\s\S]*?)<\/row>/gi)].map((m) => m[1]);
  const expand = raw.match(/<expandRow>([\s\S]*?)<\/expandRow>/i)?.[1];
  const out = effects.map((e, i) => {
    const tpl = rows[i] ?? expand;
    if (!tpl) return '';
    return clean(fill(tpl, { ...(e.variables || {}), MinUnits: e.minUnits, MaxUnits: e.maxUnits }));
  });
  return { desc: clean(fill(lead, effects[0]?.variables || {})), rows: out };
}

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

// Ability with whatever CommunityDragon has: a name, a description, or both.
function abilityOf(a) {
  if (!a || (!a.name && !a.desc)) return {};
  const vars = Object.fromEntries((Array.isArray(a.variables) ? a.variables : []).filter((v) => v?.name).map((v) => [v.name, v.value]));
  const desc = clean(fill(a.desc, vars));
  return { ability: { name: clean(a.name) || 'Ability', desc } };
}

/**
 * CommunityDragon cdragon/tft/en_us.json -> roster for the current set: the
 * highest-numbered entry in setData that has real champions (ties: the one
 * with most champions, so event/mutator variants don't win). Defensive about
 * missing fields: anything malformed is skipped, and no usable set -> null.
 */
export function rosterFromCdragon(json, { set = TFT_SET } = {}) {
  const sets = json?.setData ?? json?.sets;
  const list = Array.isArray(sets) ? sets : Object.values(sets || {});
  const real = (c) => c && typeof c.name === 'string' && c.name && isNum(c.cost) && validCost(c.cost) && Array.isArray(c.traits) && c.traits.length;
  const num = (s) => Number(s.number ?? s.set ?? 0) || 0;
  // Entries of the pinned set only; the standard mutator ("TFTSet19") beats
  // event, revival, tutorial or PvE variants of the same number.
  const usable = list.filter((s) => s && num(s) === set && Array.isArray(s.champions) && s.champions.filter(real).length >= 5);
  if (!usable.length) return null;
  const mut = (s) => String(s.mutator ?? s.name ?? '');
  const standard = (s) => new RegExp(`^TFTSet${set}$`, 'i').test(mut(s));
  const variant = (s) => /event|revival|tutorial|pve|pbe|turbo|hyper|double|remix|mode/i.test(mut(s));
  const rank = (s) => (standard(s) ? 2 : variant(s) ? 0 : 1);
  const latest = usable.reduce((a, b) => (rank(b) > rank(a) || (rank(b) === rank(a) && b.champions.filter(real).length > a.champions.filter(real).length) ? b : a));
  const champions = latest.champions.filter(real).map((c) => ({
    name: clean(c.name),
    cost: c.cost,
    traits: c.traits.map((t) => clean(typeof t === 'string' ? t : t?.name)).filter(Boolean),
    ...abilityOf(c.ability),
  }));
  const traits = (Array.isArray(latest.traits) ? latest.traits : []).filter((t) => t?.name).map((t) => {
    const effects = (Array.isArray(t.effects) ? t.effects : []).filter((e) => isNum(e?.minUnits) && e.minUnits > 0 && e.minUnits < 25).sort((a, b) => a.minUnits - b.minUnits);
    const txt = traitText(t.desc, effects);
    return {
      name: clean(t.name),
      ...(txt.desc ? { desc: txt.desc } : {}),
      breakpoints: effects.map((e, i) => ({ min: e.minUnits, max: isNum(e.maxUnits) && e.maxUnits < 25 ? e.maxUnits : null, style: isNum(e.style) ? e.style : null, ...(txt.rows[i] ? { desc: txt.rows[i] } : {}) })),
    };
  });
  return dedupe({ set: num(latest) || null, mutator: mut(latest) || null, source: 'CommunityDragon', champions, traits });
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
export function rosterFromGames(games = [], { set = TFT_SET } = {}) {
  const ok = games.filter((g) => g.set === set && g.mode !== 'revival' && !(g.queueId >= 6100 && g.queueId <= 6130));
  if (!ok.length) return null;
  const boards = [];
  for (const g of ok.filter((x) => x.set === set)) for (const p of Object.values(g.players || {})) boards.push(p);
  const cost = new Map();
  const seenWith = new Map(); // unit -> Map(trait -> boards)
  const unitBoards = new Map();
  const traitBoards = new Map();
  const tiers = new Map(); // trait -> Map(tier -> min units)
  for (const p of boards) {
    const names = new Set((p.units || []).filter((u) => validCost(u.cost)).map((u) => { cost.set(u.name, u.cost); return u.name; }));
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
