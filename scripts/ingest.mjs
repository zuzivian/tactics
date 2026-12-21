#!/usr/bin/env node
// Offline ingest. Runs on a dev machine / cloud session, never on the site.
//
//   node scripts/ingest.mjs                 # fetch from Riot (cached) + rebuild data/games.json
//   node scripts/ingest.mjs --offline       # rebuild from data/raw only, no network
//   node scripts/ingest.mjs --lolchess FILE # also merge a manual lolchess table (see scripts/lib/lolchess.mjs)
//
// Raw API JSON is cached in data/raw/ (gitignored). Only the derived summaries
// for the tracked players are written to data/games.json.

import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RiotClient } from './lib/riot.mjs';
import { normalizeRiotMatch, mergeGames } from './lib/normalize.mjs';
import { parseLolchessMarkdown } from './lib/lolchess.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = join(ROOT, 'data', 'raw');
const MATCHES = join(RAW, 'matches');
const args = process.argv.slice(2);
const offline = args.includes('--offline');
const lolIdx = args.indexOf('--lolchess');
const lolchessFile = lolIdx >= 0 ? args[lolIdx + 1] : null;

const log = (...a) => console.error(...a);
const readJson = async (p) => JSON.parse(await readFile(p, 'utf8'));
const writeJson = (p, v, pretty) => writeFile(p, JSON.stringify(v, null, pretty ? 2 : 0) + '\n');

async function main() {
  const cfg = await readJson(join(ROOT, 'scripts', 'players.json'));
  await mkdir(MATCHES, { recursive: true });
  const client = new RiotClient({ region: cfg.region, log });

  const puuidBySlug = {};
  for (const p of cfg.players) {
    const cache = join(RAW, `account-${p.slug}.json`);
    let acct;
    if (existsSync(cache)) acct = await readJson(cache);
    else if (!offline) {
      log(`account ${p.slug}`);
      acct = await client.account(p.gameName, p.tagLine);
      await writeJson(cache, acct);
    }
    if (acct?.puuid) puuidBySlug[p.slug] = acct.puuid;
  }

  if (!offline) {
    const want = new Set();
    for (const [slug, puuid] of Object.entries(puuidBySlug)) {
      log(`match ids for ${slug}`);
      const ids = await client.allMatchIds(puuid);
      await writeJson(join(RAW, `ids-${slug}.json`), ids);
      ids.forEach((id) => want.add(id));
    }
    const have = new Set((await readdir(MATCHES)).map((f) => f.replace(/\.json$/, '')));
    const todo = [...want].filter((id) => !have.has(id));
    log(`${want.size} ids, ${todo.length} to fetch`);
    let n = 0;
    for (const id of todo) {
      try {
        const m = await client.match(id);
        await writeJson(join(MATCHES, `${id}.json`), m);
      } catch (e) {
        if (e.status === 404) { log(`  ${id}: 404, skipped`); continue; }
        throw e;
      }
      if (++n % 25 === 0) log(`  fetched ${n}/${todo.length}`);
    }
  }

  const games = [];
  for (const f of await readdir(MATCHES)) {
    const g = normalizeRiotMatch(await readJson(join(MATCHES, f)), puuidBySlug);
    if (g) games.push(g);
  }

  let merged = mergeGames(games, []);
  if (lolchessFile) {
    const manual = parseLolchessMarkdown(await readFile(lolchessFile, 'utf8'), cfg.players);
    merged = mergeGames(merged, manual);
    log(`merged ${manual.length} lolchess rows`);
  }

  const out = {
    generatedAt: new Date().toISOString(),
    players: Object.fromEntries(cfg.players.map((p) => [p.slug, { label: p.label }])),
    games: merged,
  };
  await writeJson(join(ROOT, 'data', 'games.json'), out, false);
  log(`wrote data/games.json: ${merged.length} games (${merged.filter((g) => g.mode === 'doubleup' && g.together).length} Double Up together)`);
}

main().catch((e) => {
  if (e.status === 401 || e.status === 403) log(`Riot API rejected the key (${e.status}). Dev keys expire every 24h.`);
  else log(e);
  process.exit(1);
});
