import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  normalizeRiotMatch, stageRound, prettyItem, prettyAugment, prettyUnit, prettyTrait,
  modeOf, costOf, mergeGames, isLegendAugment,
} from '../scripts/lib/normalize.mjs';
import { parseLolchessMarkdown, parseUnit } from '../scripts/lib/lolchess.mjs';

const fx = (f) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url)));
const PUUIDS = { nat: 'puuid-nat-fixture', allison: 'puuid-allison-fixture' };
const PLAYERS = [
  { slug: 'nat', label: 'Nat', gameName: 'zuzivian', tagLine: 'zuz' },
  { slug: 'allison', label: 'Allison', gameName: 'teddygom29', tagLine: 'NA1' },
];

test('stageRound maps the running round index', () => {
  assert.equal(stageRound(1).label, '1-1');
  assert.equal(stageRound(4).label, '1-4');
  assert.equal(stageRound(5).label, '2-1');
  assert.equal(stageRound(11).label, '2-7');
  assert.equal(stageRound(12).label, '3-1');
  assert.equal(stageRound(23).label, '4-5');
  assert.equal(stageRound(0), null);
});

test('pretty names strip set prefixes', () => {
  assert.equal(prettyUnit('TFT13_Jinx'), 'Jinx');
  assert.equal(prettyTrait('Set13_Sniper'), 'Sniper');
  assert.equal(prettyTrait('DA_Illbeats19'), 'Illbeats');
  assert.equal(prettyItem('TFT_Item_InfinityEdge'), 'Infinity Edge');
  assert.equal(prettyItem('TFT_Item_BFSword'), 'BF Sword');
  assert.equal(prettyItem('TFT13_Item_SniperEmblemItem'), 'Sniper Emblem');
  assert.equal(prettyAugment('TFT13_Augment_CyberneticImplants2'), 'Cybernetic Implants II');
  assert.ok(isLegendAugment('TFT_Augment_LegendaryRewards'));
});

test('mode and cost helpers', () => {
  assert.equal(modeOf({ tft_game_type: 'pairs', queue_id: 9999 }), 'doubleup');
  assert.equal(modeOf({ queue_id: 1100 }), 'ranked');
  assert.equal(modeOf({ queue_id: 1 }), 'other');
  assert.equal(modeOf({ queue_id: 6110, tft_game_type: 'standard' }), 'revival');
  assert.equal(costOf(6, true), 5);
  assert.equal(costOf(4, true), 4);
  assert.equal(costOf(4, false), 5);
  assert.equal(costOf(1, false), 2);
});

test('Double Up pairs by partner_group_id', () => {
  const g = normalizeRiotMatch(fx('match-doubleup.json'), PUUIDS);
  assert.equal(g.mode, 'doubleup');
  assert.equal(g.together, true);
  assert.equal(g.pairing, 'partner_group_id');
  assert.equal(g.teamPlacement, 3);
  const nat = g.players.nat;
  assert.equal(nat.placement, 6);
  assert.equal(nat.level, 7);
  assert.equal(nat.goldLeft, 14);
  assert.equal(nat.stage, '4-5');
  assert.equal(nat.timeEliminated, 1500);
  assert.deepEqual(nat.traits.map((t) => t.name), ['Sniper', 'Rebel']); // inactive Squad dropped
  const ziggs = nat.units.find((u) => u.name === 'Ziggs');
  assert.equal(ziggs.cost, 1);
  assert.equal(ziggs.components, 2);
  assert.equal(nat.augments[1].legend, true);
  // no puuids or Riot IDs leak into the summary
  assert.ok(!JSON.stringify(g).includes('puuid'));
});

test('Double Up without partner_group_id falls back to team placement', () => {
  const g = normalizeRiotMatch(fx('match-doubleup-nogroup.json'), PUUIDS);
  assert.equal(g.pairing, 'placement');
  assert.equal(g.together, true);
  assert.equal(g.teamPlacement, 1);
});

test('fallback does not pair players on different teams', () => {
  const m = fx('match-doubleup-nogroup.json');
  m.info.participants[1].placement = 7; // Allison now team 4, Nat team 1
  const g = normalizeRiotMatch(m, PUUIDS);
  assert.equal(g.together, false);
  assert.equal(g.teamPlacement, null);
  assert.equal(g.players.nat.teamPlacement, 1);
});

test('ranked game with one tracked player', () => {
  const g = normalizeRiotMatch(fx('match-ranked.json'), PUUIDS);
  assert.equal(g.mode, 'ranked');
  assert.deepEqual(Object.keys(g.players), ['nat']);
  assert.equal(g.together, false);
  assert.equal(g.players.nat.units[0].cost, 5);
});

test('match without tracked players returns null', () => {
  assert.equal(normalizeRiotMatch(fx('match-ranked.json'), { nat: 'nobody' }), null);
});

test('lolchess table parses into paired games', () => {
  const games = parseLolchessMarkdown(readFileSync(new URL('./fixtures/lolchess-sample.md', import.meta.url), 'utf8'), PLAYERS);
  assert.equal(games.length, 2);
  const duo = games.find((g) => g.mode === 'doubleup');
  assert.equal(duo.together, true);
  assert.equal(duo.teamPlacement, 2);
  assert.ok(duo.id.startsWith('lolchess:'));
  assert.notEqual(games[0].id, games[1].id);
  assert.equal(duo.players.nat.units[0].name, 'Jinx');
  assert.equal(duo.players.nat.units[0].star, 2);
  assert.deepEqual(duo.players.nat.units[0].items, ['Infinity Edge', 'Last Whisper']);
  assert.equal(duo.players.nat.goldLeft, null);
  assert.deepEqual(duo.players.allison.traits[0], { name: 'Bruiser', units: 4, tier: null, tierTotal: null, style: null });
  assert.equal(parseUnit('Vi ★★').star, 2);
});

test('mergeGames prefers Riot and de-dupes by day + placements', () => {
  const riot = [{ id: 'A', datetime: Date.parse('2025-11-02T22:00:00Z'), mode: 'doubleup', players: { nat: { placement: 3 } } }];
  const manual = [
    { id: null, datetime: Date.parse('2025-11-02T10:00:00Z'), mode: 'doubleup', players: { nat: { placement: 3 } } },
    { id: null, datetime: Date.parse('2025-11-02T10:00:00Z'), mode: 'doubleup', players: { nat: { placement: 5 } } },
  ];
  const out = mergeGames(riot, manual);
  assert.equal(out.length, 2);
  assert.equal(out.filter((g) => g.id === 'A').length, 1);
});

test('Set 17-19 ids: DA_ prefix, set-number tokens and variants', () => {
  const units = {
    DA_18_Lillia: 'Lillia', DA_Lillia19: 'Lillia', DA_Seraphine19_Indie: 'Seraphine Indie',
    DA_Gromp18_AP: 'Gromp', DA_Lux18_Base: 'Lux', DA_18_Akali_AD: 'Akali', DA_18_MasterYi_AD: 'Master Yi',
    DA_19_Ahri: 'Ahri', DA_Akali_TrueDamage19: 'Akali True Damage', DA_TwistedFate19: 'Twisted Fate',
    DA_DrMundo19: 'Dr Mundo', TFT17_AurelionSol: 'Aurelion Sol', TFT16_Illaoi: 'Illaoi', TFT13_Jinx: 'Jinx',
  };
  for (const [id, want] of Object.entries(units)) assert.equal(prettyUnit(id), want, id);
  const traits = {
    DA_18_Defender: 'Defender', DA_Juggernaut18: 'Juggernaut', DA_KDA19: 'KDA', DA_EDM19: 'EDM',
    DA_Garen19_UniqueTrait: 'Garen (unique)', DA_18_Maokai_UniqueTrait: 'Maokai (unique)',
    TFT17_JhinUniqueTrait: 'Jhin (unique)', DA_Seraphine19_SuperstarTrait: 'Seraphine Superstar',
    TFT17_APTrait: 'AP', TFT17_DarkStar: 'Dark Star', Set13_Sniper: 'Sniper',
  };
  for (const [id, want] of Object.entries(traits)) assert.equal(prettyTrait(id), want, id);
});

test('Set 17-19 item ids and components', async () => {
  const { isComponent } = await import('../scripts/lib/normalize.mjs');
  const items = {
    DA_Component_ChainVest: 'Chain Vest', DA_RedBuff: 'Red Buff', DA_Artifact_WitsEnd: 'Wits End',
    DA_Item_Artifact_TalismanOfAscension: 'Talisman Of Ascension', DA_InfinityEdgeRadiant: 'Infinity Edge (Radiant)',
    DA_TitansResolve_Radiant: 'Titans Resolve (Radiant)', DA_18_EmblemLunar: 'Lunar Emblem',
    DA_Manager19_Emblem: 'Manager Emblem', DA_IllBeats19_Emblem: 'Ill Beats Emblem',
    TFT17_Item_AnimaSquadEmblemItem: 'Anima Squad Emblem', TFT_Item_InfinityEdge: 'Infinity Edge', TFT_Item_BFSword: 'BF Sword',
  };
  for (const [id, want] of Object.entries(items)) assert.equal(prettyItem(id), want, id);
  assert.ok(isComponent('DA_Component_BFSword'));
  assert.ok(isComponent('TFT_Item_ChainVest'));
  assert.ok(!isComponent('DA_InfinityEdgeRadiant'));
});

test('revival event ids', () => {
  assert.equal(prettyTrait('TFTEvent5YR_Conqueror'), 'Conqueror');
  assert.equal(prettyTrait('TFTEvent5YR_LaserCorps'), 'Laser Corps');
  assert.equal(prettyItem('TFT_EventPM_Item_HextechSniper'), 'Hextech Sniper');
  assert.equal(prettyItem('TFTEvent5YR_Item_GlacialMallet'), 'Glacial Mallet');
});
