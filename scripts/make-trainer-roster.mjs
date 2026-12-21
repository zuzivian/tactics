#!/usr/bin/env node
// Writes data/trainer-roster.json: the trainer's committed fallback roster,
// built from data/games.json (newest regular set). Traits per champion and
// trait breakpoints are inferred from the games, so they are approximate; the
// live roster comes from the build (scripts/fetch-icons.mjs -> assets/tft/roster.js).
//   node scripts/make-trainer-roster.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { rosterFromGames } from '../js/trainer-roster.js';

const ROOT = new URL('../', import.meta.url);
const games = JSON.parse(readFileSync(new URL('data/games.json', ROOT), 'utf8')).games;
const roster = rosterFromGames(games);
if (!roster) { console.error('no usable games'); process.exit(1); }
writeFileSync(new URL('data/trainer-roster.json', ROOT), `${JSON.stringify(roster, null, 1)}\n`);
console.error(`wrote data/trainer-roster.json: set ${roster.set}, ${roster.champions.length} champions, ${roster.traits.length} traits`);
