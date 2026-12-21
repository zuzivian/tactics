#!/usr/bin/env node
// Writes data/sample-games.json: invented games in the games.json schema, used
// only for previewing the page (?sample). Seeded, so output is stable.
import { writeFileSync } from 'node:fs';
import { stageRound } from './lib/normalize.mjs';

let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));

const UNITS = [['Jinx', 4], ['Vi', 2], ['Caitlyn', 3], ['Ziggs', 1], ['Sett', 5], ['Ekko', 4], ['Lux', 3], ['Darius', 2], ['Annie', 1], ['Garen', 3], ['Ahri', 5], ['Leona', 2]];
const TRAITS = ['Sniper', 'Rebel', 'Bruiser', 'Sorcerer', 'Enforcer', 'Sentinel', 'Ambusher'];
const ITEMS = ['Infinity Edge', 'Last Whisper', 'Bloodthirster', 'Warmogs Armor', 'Jeweled Gauntlet', 'Blue Buff', 'Titans Resolve'];
const COMPS = ['BF Sword', 'Chain Vest', 'Recurve Bow'];
const AUGS = ['Portable Forge', 'Cybernetic Implants II', 'Pandoras Items', 'Clear Mind', 'Rich Get Richer', 'Item Grab Bag I'];

function player(placement, team, skill) {
  const round = placement <= 2 ? int(33, 38) : int(14, 33) + (4 - team) * 2;
  const st = stageRound(round);
  const curve = { 3: 6, 4: 7, 5: 8, 6: 8 }[st.stage] ?? 5;
  const level = Math.max(4, Math.min(9, curve + (rnd() < skill ? 0 : -1) + (rnd() < 0.2 ? 1 : 0)));
  const units = Array.from({ length: Math.min(level, 8) }, () => pick(UNITS))
    .filter((u, i, a) => a.findIndex((x) => x[0] === u[0]) === i)
    .map(([name, cost]) => {
      const items = rnd() < 0.35 ? [pick(ITEMS), pick(ITEMS)] : rnd() < 0.15 ? [pick(COMPS)] : [];
      return { name, star: rnd() < 0.6 ? 2 : 1, cost, items, components: items.filter((x) => COMPS.includes(x)).length };
    });
  return {
    placement, teamPlacement: team, level, goldLeft: placement <= 2 ? int(0, 40) : (rnd() < 1 - skill ? int(10, 30) : int(0, 6)),
    lastRound: round, stage: st.label, timeEliminated: round * 62 + int(0, 50), damage: int(10, 120),
    augments: [pick(AUGS), pick(AUGS), pick(AUGS)].map((name) => ({ name })),
    traits: [pick(TRAITS), pick(TRAITS)].filter((t, i, a) => a.indexOf(t) === i).map((name) => ({ name, units: int(2, 6), tier: 1, tierTotal: 3, style: int(1, 3) })),
    units, partnerGroup: team,
  };
}

const games = [];
const start = Date.parse('2025-03-01T03:00:00Z');
for (let i = 0; i < 70; i++) {
  const t = start + i * 4.2 * 86400e3 + int(0, 8) * 3600e3;
  if (i % 9 === 4) {
    games.push({ id: `SAMPLE_${i}`, source: 'sample', datetime: t, lengthSec: 2000, set: 14 + Math.floor(i / 35), queueId: 1100, mode: 'ranked', together: false, pairing: null, teamPlacement: null, players: { nat: { ...player(int(1, 8), null, 0.6), teamPlacement: undefined } } });
    continue;
  }
  const team = pick([1, 2, 2, 3, 3, 4, 4, 1]);
  const [a, b] = rnd() < 0.6 ? [team * 2, team * 2 - 1] : [team * 2 - 1, team * 2];
  const nat = player(a, team, 0.55);
  const allison = player(b, team, 0.7);
  if (team >= 3 && rnd() < 0.5) { allison.units.push({ ...nat.units[0] }); allison.units.push({ ...nat.units[1] ?? nat.units[0] }); }
  games.push({ id: `SAMPLE_${i}`, source: 'sample', datetime: t, lengthSec: Math.max(nat.timeEliminated, allison.timeEliminated) + 60, set: 14 + Math.floor(i / 35), queueId: 1160, mode: 'doubleup', together: true, pairing: 'partner_group_id', teamPlacement: team, players: { nat, allison } });
}
games.sort((x, y) => y.datetime - x.datetime);
writeFileSync(new URL('../data/sample-games.json', import.meta.url), JSON.stringify({ sample: true, generatedAt: null, players: { nat: { label: 'Nat' }, allison: { label: 'Allison' } }, games }) + '\n');
console.error(`wrote ${games.length} sample games`);
