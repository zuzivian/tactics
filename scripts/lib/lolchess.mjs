// Parser for a manually compiled lolchess.gg history table (markdown).
// This repo never fetches lolchess.gg; the table is produced by hand/elsewhere
// and passed to `ingest --lolchess FILE`.
//
// Expected: one or more markdown tables, one row per player per game. Header
// names are matched loosely (case/spacing-insensitive):
//   player | date | mode | set | placement | team placement | level | traits | units | items | augments | game
// Lists use ";" (or "," when no ";" is present). Units may carry a star count
// and items, e.g. "Jinx 2* (Infinity Edge, Last Whisper)".
// Fields lolchess does not expose (gold left, elimination time) stay null.

const ALIASES = {
  player: ['player', 'summoner', 'name', 'who'],
  date: ['date', 'datetime', 'played', 'time', 'when'],
  mode: ['mode', 'queue', 'type', 'game type'],
  set: ['set'],
  placement: ['placement', 'place', 'rank', 'individual placement', 'player placement'],
  team: ['team placement', 'team', 'team place', 'team rank', 'duo placement'],
  level: ['level', 'lvl'],
  traits: ['traits', 'synergies'],
  units: ['units', 'champions', 'board'],
  items: ['items'],
  augments: ['augments', 'augment'],
  game: ['game', 'game id', 'match', 'match id', 'id'],
};

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

function columnMap(header) {
  const map = {};
  header.forEach((h, i) => {
    const n = norm(h);
    for (const [key, names] of Object.entries(ALIASES)) {
      if (map[key] == null && names.includes(n)) map[key] = i;
    }
  });
  return map;
}

function splitList(s) {
  if (!s || /^[-–—]?$/.test(s.trim())) return [];
  const sep = s.includes(';') ? ';' : ',';
  // don't split inside parentheses
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === sep && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

export function parseUnit(s) {
  const m = s.match(/^(.*?)(?:\s*\((.*)\))?$/);
  let name = (m?.[1] ?? s).trim();
  const items = m?.[2] ? m[2].split(',').map((x) => x.trim()).filter(Boolean) : [];
  let star = null;
  const st = name.match(/\s*(?:(\d)\s*(?:\*|★|star)|(★{1,3}))\s*$/i);
  if (st) {
    star = st[1] ? Number(st[1]) : st[2].length;
    name = name.slice(0, st.index).trim();
  }
  return { name, star, cost: null, items, components: 0 };
}

function parseTrait(s) {
  const m = s.match(/^(\d+)\s+(.+)$/) || s.match(/^(.+?)\s+(\d+)$/);
  if (!m) return { name: s, units: null, tier: null, tierTotal: null, style: null };
  const [a, b] = /^\d+$/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
  return { name: a.trim(), units: Number(b), tier: null, tierTotal: null, style: null };
}

function parseDate(s) {
  if (!s) return null;
  const t = Date.parse(s.trim());
  return Number.isNaN(t) ? null : t;
}

function modeOf(s) {
  const n = norm(s || '');
  if (/double|pair|duo/.test(n)) return 'doubleup';
  if (/rank/.test(n)) return 'ranked';
  if (/hyper|turbo/.test(n)) return 'hyperroll';
  if (/normal/.test(n)) return 'normal';
  return n ? 'other' : 'doubleup';
}

function rows(md) {
  const tables = [];
  let cur = null;
  for (const line of md.split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('|')) { cur = null; continue; }
    const cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
    if (!cur) { cur = { header: cells, body: [] }; tables.push(cur); } else cur.body.push(cells);
  }
  return tables;
}

/**
 * @param {string} md markdown text
 * @param {{slug:string,label:string,gameName:string}[]} players
 */
export function parseLolchessMarkdown(md, players) {
  const who = (s) => {
    const n = norm(s || '');
    return players.find((p) => [p.slug, p.label, p.gameName].some((x) => n.includes(norm(x))))?.slug ?? null;
  };
  const byKey = new Map();
  for (const { header, body } of rows(md)) {
    const col = columnMap(header);
    if (col.placement == null || col.player == null) continue;
    for (const cells of body) {
      const get = (k) => (col[k] != null ? cells[col[k]] ?? '' : '');
      const slug = who(get('player'));
      const placement = Number.parseInt(get('placement'), 10);
      if (!slug || Number.isNaN(placement)) continue;
      const mode = modeOf(get('mode'));
      const teamRaw = Number.parseInt(get('team'), 10);
      const team = mode === 'doubleup' ? (Number.isNaN(teamRaw) ? Math.ceil(placement / 2) : teamRaw) : null;
      const datetime = parseDate(get('date'));
      const units = splitList(get('units')).map(parseUnit);
      const looseItems = splitList(get('items'));
      if (looseItems.length && units.every((u) => !u.items.length)) units.push({ name: '(unassigned)', star: null, cost: null, items: looseItems, components: 0 });
      const p = {
        placement,
        teamPlacement: team,
        level: Number.parseInt(get('level'), 10) || null,
        goldLeft: null,
        lastRound: null,
        stage: null,
        timeEliminated: null,
        damage: null,
        augments: splitList(get('augments')).map((name) => ({ name, legend: /legend/i.test(name) || undefined })),
        traits: splitList(get('traits')).map(parseTrait),
        units,
        partnerGroup: null,
      };
      const gid = get('game');
      const key = gid || `${datetime ?? get('date')}|${mode}|${team ?? `${slug}-${placement}`}`;
      if (!byKey.has(key)) {
        byKey.set(key, {
          id: `lolchess:${key}`,
          source: 'lolchess',
          datetime,
          lengthSec: null,
          set: Number.parseInt(get('set'), 10) || null,
          queueId: null,
          mode,
          together: false,
          pairing: null,
          teamPlacement: null,
          players: {},
        });
      }
      byKey.get(key).players[slug] = p;
    }
  }
  const games = [...byKey.values()];
  for (const g of games) {
    const ps = Object.values(g.players);
    if (g.mode === 'doubleup' && ps.length === 2 && ps[0].teamPlacement === ps[1].teamPlacement) {
      g.together = true;
      g.pairing = 'placement';
      g.teamPlacement = ps[0].teamPlacement;
    }
  }
  return games;
}
