// Normalize raw Riot tft-match-v1 payloads into the compact per-game summary
// committed to data/games.json. Pure functions: no I/O, safe to unit-test.

export const QUEUE = {
  1090: 'normal',
  1100: 'ranked',
  1130: 'hyperroll',
  1150: 'doubleup', // Double Up (Workshop), older sets
  1160: 'doubleup',
};

export function modeOf(info) {
  const type = String(info.tft_game_type || '').toLowerCase();
  if (type === 'pairs') return 'doubleup';
  if (type === 'turbo') return 'hyperroll';
  const q = info.queue_id ?? info.queueId;
  if (QUEUE[q]) return QUEUE[q];
  if (q >= 6000 && q < 7000) return 'revival'; // Remix/Revival rotating sets
  return 'other';
}

const PREFIX = /^(TFT|Set)\d*[a-z]?_/i;

function splitCamel(s) {
  return s
    .replace(/_/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

export function prettyUnit(id = '') {
  return splitCamel(String(id).replace(PREFIX, '')) || String(id);
}

export function prettyTrait(id = '') {
  // some sets suffix trait ids with the set number (e.g. TFT19_DA_Illbeats19)
  return splitCamel(String(id).replace(PREFIX, '').replace(/(?<=[A-Za-z])\d{2}$/, '')) || String(id);
}

export function prettyItem(id = '') {
  let s = String(id).replace(/^TFT\d*[a-z]?_Item_/i, '').replace(PREFIX, '');
  s = s.replace(/Item$/, '');
  return splitCamel(s) || String(id);
}

const ROMAN = { 1: 'I', 2: 'II', 3: 'III' };
export function prettyAugment(id = '') {
  let s = String(id).replace(/^TFT\d*[a-z]?_Augment_/i, '').replace(PREFIX, '');
  const m = s.match(/^(.*?)(\d)$/);
  if (m && ROMAN[m[2]]) s = `${m[1]} ${ROMAN[m[2]]}`;
  return splitCamel(s) || String(id);
}

// Legend augments must never get outcome stats (Riot TFT policy).
export function isLegendAugment(id = '') {
  return /legend/i.test(String(id));
}

const COMPONENTS = new Set([
  'BFSword', 'RecurveBow', 'NeedlesslyLargeRod', 'TearOfTheGoddess', 'ChainVest',
  'NegatronCloak', 'GiantsBelt', 'SparringGloves', 'Spatula', 'FryingPan',
]);
export function isComponent(rawItem = '') {
  return COMPONENTS.has(String(rawItem).replace(/^TFT\d*[a-z]?_Item_/i, ''));
}

// Riot "rarity" -> gold cost. Newer sets use 0,1,2,4,6; older ones 0,1,2,3,4.
export function costOf(rarity, newScheme) {
  if (rarity == null) return null;
  const NEW = { 0: 1, 1: 2, 2: 3, 4: 4, 6: 5, 8: 6, 9: 7 };
  const OLD = { 0: 1, 1: 2, 2: 3, 3: 4, 4: 5 };
  return (newScheme ? NEW[rarity] : OLD[rarity]) ?? rarity + 1;
}

// Riot last_round is a running round index: stage 1 has 4 rounds, later stages 7.
export function stageRound(r) {
  if (r == null || r <= 0) return null;
  if (r <= 4) return { stage: 1, round: r, label: `1-${r}` };
  const stage = Math.floor((r - 5) / 7) + 2;
  const round = ((r - 5) % 7) + 1;
  return { stage, round, label: `${stage}-${round}` };
}

export function teamPlacementOf(placement) {
  return placement == null ? null : Math.ceil(placement / 2);
}

function summarizeParticipant(p, newScheme) {
  const units = (p.units || []).map((u) => {
    const raw = u.itemNames || [];
    return {
      name: prettyUnit(u.character_id || u.name),
      star: u.tier ?? null,
      cost: costOf(u.rarity, newScheme),
      items: raw.map(prettyItem),
      components: raw.filter(isComponent).length,
    };
  });
  const traits = (p.traits || [])
    .filter((t) => (t.tier_current ?? 0) > 0)
    .map((t) => ({
      name: prettyTrait(t.name),
      units: t.num_units ?? null,
      tier: t.tier_current ?? null,
      tierTotal: t.tier_total ?? null,
      style: t.style ?? null,
    }))
    .sort((a, b) => (b.style ?? 0) - (a.style ?? 0) || (b.units ?? 0) - (a.units ?? 0));
  const augRaw = p.augments || [];
  return {
    placement: p.placement ?? null,
    level: p.level ?? null,
    goldLeft: p.gold_left ?? null,
    lastRound: p.last_round ?? null,
    stage: stageRound(p.last_round)?.label ?? null,
    timeEliminated: p.time_eliminated != null ? Math.round(p.time_eliminated) : null,
    damage: p.total_damage_to_players ?? null,
    augments: augRaw.map((a) => ({ name: prettyAugment(a), legend: isLegendAugment(a) || undefined })),
    traits,
    units,
    partnerGroup: p.partner_group_id ?? null,
  };
}

/**
 * Normalize one Riot match for the tracked players.
 * @param {object} match raw tft-match-v1 payload
 * @param {Record<string,string>} puuidBySlug e.g. { nat: '...', allison: '...' }
 * @returns {object|null} game summary, or null if no tracked player is in it
 */
export function normalizeRiotMatch(match, puuidBySlug) {
  const info = match?.info;
  if (!info || !Array.isArray(info.participants)) return null;
  const newScheme = info.participants.some((p) => (p.units || []).some((u) => u.rarity === 6));
  const mode = modeOf(info);

  const raw = {};
  for (const [slug, puuid] of Object.entries(puuidBySlug)) {
    const p = info.participants.find((x) => x.puuid === puuid);
    if (p) raw[slug] = p;
  }
  if (!Object.keys(raw).length) return null;

  const players = {};
  for (const [slug, p] of Object.entries(raw)) players[slug] = summarizeParticipant(p, newScheme);

  // Team placement for Double Up. Normally individual placements are 1..8 and the
  // team rank is ceil(p/2); if both partners report the same placement <= 4 we
  // take that value as the team rank directly.
  let together = false;
  let pairing = null;
  const slugs = Object.keys(raw);
  if (mode === 'doubleup') {
    for (const slug of slugs) {
      const p = raw[slug];
      const mate = p.partner_group_id != null
        ? info.participants.find((x) => x !== p && x.partner_group_id === p.partner_group_id)
        : null;
      let team = teamPlacementOf(p.placement);
      if (mate && mate.placement === p.placement && p.placement <= 4) team = p.placement;
      players[slug].teamPlacement = team;
    }
    if (slugs.length === 2) {
      const [a, b] = slugs.map((s) => raw[s]);
      if (a.partner_group_id != null && b.partner_group_id != null) {
        together = a.partner_group_id === b.partner_group_id;
        pairing = 'partner_group_id';
      } else {
        together = players[slugs[0]].teamPlacement === players[slugs[1]].teamPlacement;
        pairing = 'placement';
      }
    }
  }

  const teamPlacement = mode === 'doubleup'
    ? (together ? players[slugs[0]].teamPlacement : null)
    : null;

  return {
    id: match.metadata?.match_id ?? null,
    source: 'riot',
    datetime: info.game_datetime ?? null,
    lengthSec: info.game_length != null ? Math.round(info.game_length) : null,
    set: info.tft_set_number ?? null,
    queueId: info.queue_id ?? info.queueId ?? null,
    mode,
    together,
    pairing,
    teamPlacement,
    players,
  };
}

// Merge game lists from several sources. Riot wins over manual sources when two
// entries describe the same game (same UTC day, same placements for the same players).
export function mergeGames(primary, secondary) {
  const key = (g) => {
    const day = g.datetime ? new Date(g.datetime).toISOString().slice(0, 10) : 'nodate';
    const pl = Object.keys(g.players).sort().map((s) => `${s}:${g.players[s]?.placement ?? '?'}`).join(',');
    return `${day}|${g.mode}|${pl}`;
  };
  const seen = new Set(primary.map(key));
  const seenIds = new Set(primary.map((g) => g.id).filter(Boolean));
  const out = [...primary];
  for (const g of secondary) {
    if ((g.id && seenIds.has(g.id)) || seen.has(key(g))) continue;
    out.push(g);
    seen.add(key(g));
  }
  return out.sort((a, b) => (b.datetime ?? 0) - (a.datetime ?? 0));
}
