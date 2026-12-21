# Tactics

A personal, post-game TFT coach for a Double Up duo. Static site, no accounts, no analytics.

- **Debrief** (`index.html`): per-game and trend debrief: team and individual placement, elimination time, level against survival, unspent gold, contested units, items parked on cheap units, augment/trait outcomes, and a rules-based "your habits" panel with cited games.
- **Game plan** (`plan.html`): a static pre-game card. Each player's best comps (by core trait and usual carry, with avg placement, top-4 rate and n), 2–3 comp pairs that share no core units in the Double Up pool (ranked with a small-sample penalty), and 3 duo-habit reminders. Built once on load; nothing updates during a game.
- **Trainer** (`trainer.html`): an out-of-game Double Up econ run. You play 1-1 to the end deciding each round to roll, buy XP, hold or send a spare to your partner, against seven simulated players (standard, fast 8, reroll 6/7, loss streak, and your partner playing their own habits) sharing one champion pool. Shop odds, pool sizes, XP, interest, streaks and halved Double Up damage follow recent community tables; combat odds are fitted to your games. A debrief compares each round with a strong line, flags gold left at death and tracks your placements. Seeded, so runs can be shared and replayed. Engine in `js/trainer-sim.js`.

## How it works

`scripts/ingest.mjs` pulls each player's full TFT match history from the official Riot API (account-v1 → tft-match-v1), caches raw JSON in `data/raw/` (gitignored), and writes compact summaries for the two tracked players to `data/games.json`. The site reads that file; it never talks to Riot.

```
scripts/ingest.mjs        offline ingest (rate-limited for dev keys: 20/s, 100/2 min)
scripts/lib/normalize.mjs Riot match → per-game summary; Double Up pairing
scripts/lib/lolchess.mjs  parser for a manually compiled lolchess table (optional second source)
scripts/make-sample.mjs   writes data/sample-games.json (invented, for ?sample previews)
js/analysis.js            rules-based stats + habits (shared by page and tests)
js/debrief.js             page rendering
js/plan.js                pre-game comp pairs, contest check and duo habits (pure functions + page)
js/ui.js                  shared TFT rendering: unit hexes, items, trait badges, augments, placements
scripts/fetch-icons.mjs   Vercel build step: fetches the Data Dragon icons the data uses into assets/tft (gitignored)
```

Double Up games are identified by `tft_game_type: "pairs"` (or queue 1160/1150). Partners are paired by the undocumented `partner_group_id`; when absent, both players are treated as a team if their team placement (`ceil(placement/2)`) matches.

## Look

Hextech navy/teal with gold accents (`css/style.css`). Unit cost colours (1 gray, 2 green, 3 blue, 4 purple, 5 gold), trait tiers (bronze, silver, gold, prismatic, also shown as ◆ pips), placements (1st gold, top half teal, bottom half red, always with the ordinal). Contested duo units get a striped ring, ⚔ badge and orange name. Text contrast ≥ 4.5:1.

Icons come from Riot's Data Dragon at deploy time: Vercel's build (`npm run build`) pins the newest version from `versions.json` (or `DDRAGON_VERSION`), downloads only the champion, item, trait and augment icons named in the data into `assets/tft/`, and records the version in `assets/tft/manifest.js`. Nothing from Data Dragon is committed. If the fetch fails the build still succeeds and every icon falls back to a coloured hex with initials, which is also what local dev shows unless you run `npm run icons`.

## Data schema

`data/games.json` (written by `scripts/ingest.mjs`, committed). Derived summaries only: no puuids, Riot IDs or raw match JSON.

```
{
  generatedAt: ISO string,
  players: { nat: { label }, allison: { label } },
  games: [ Game ]               // newest first
}
Game {
  id: "NA1_123..." | "lolchess:<key>",
  source: "riot" | "lolchess",
  datetime: ms epoch | null, lengthSec, set, queueId,
  mode: "doubleup" | "ranked" | "normal" | "hyperroll" | "revival" | "other",
  together: bool,               // both tracked players on the same Double Up team
  pairing: "partner_group_id" | "placement" | null,
  teamPlacement: 1-4 | null,    // only when together
  players: { [slug]: Player }   // only tracked players who were in the game
}
Player {
  placement: 1-8, teamPlacement: 1-4 (Double Up only),
  level, goldLeft, lastRound, stage: "5-3", timeEliminated (s), damage,
  augments: [{ name, legend?: true }],      // empty for sets where Riot omits augments
  traits:   [{ name, units, tier, tierTotal, style }],   // active traits only
  units:    [{ name, star, cost: 1-5, items: [names], components: n }],
  partnerGroup
}
```

Names are display names (`TFT13_Jinx` → `Jinx`, `TFT_Item_InfinityEdge` → `Infinity Edge`). lolchess rows leave goldLeft/lastRound/stage/timeEliminated/damage null. "Revival" games carry the revived set's number (e.g. 4, 7, 10).

## Policy guardrails

Post-game data from the official API only. No live-client data, memory reading, overlays or automation; nothing adapts to a game in progress or tracks opponents. No stats are shown for Legend augments. The Riot API key never enters git, the site or the browser.

## Develop

```sh
npm test              # node:test, fixtures only, no API key needed
npm run serve         # http://localhost:8080 (add ?sample for invented data)
```

See `DEPLOY.md` for Vercel.

Tactics isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
