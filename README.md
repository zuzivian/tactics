# Tactics

A personal, post-game TFT coach for a Double Up duo. Static site, no accounts, no analytics.

- **Debrief** (`index.html`): per-game and trend debrief: team and individual placement, elimination time, level against survival, unspent gold, contested units, items parked on cheap units, augment/trait outcomes, and a rules-based "your habits" panel with cited games.
- **Game plan** (`plan.html`): a static pre-game card. Each player's best comps (by core trait and usual carry, with avg placement, top-4 rate and n), 2–3 comp pairs that share no core units in the Double Up pool (ranked with a small-sample penalty), and 3 duo-habit reminders. Built once on load; nothing updates during a game.
- **Trainer** (`trainer.html`): out-of-game econ puzzles. Pick Roll / Level / Save (and whether to send a spare unit to your partner) and get scored against standard heuristics: interest breakpoints, level timings, team-HP roll-down thresholds, Double Up staggering. 30 hand-written scenarios (`data/scenarios.json`) plus spots rebuilt from your worst Double Up games. Score and streak stay in localStorage.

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
scripts/fetch-icons.mjs   vendors Data Dragon icons used by the data into assets/tft (npm run icons)
```

Double Up games are identified by `tft_game_type: "pairs"` (or queue 1160/1150). Partners are paired by the undocumented `partner_group_id`; when absent, both players are treated as a team if their team placement (`ceil(placement/2)`) matches.

## Look

Hextech navy/teal with gold accents (`css/style.css`). Unit cost colours (1 gray, 2 green, 3 blue, 4 purple, 5 gold), trait tiers (bronze, silver, gold, prismatic, also shown as ◆ pips), placements (1st gold, top half teal, bottom half red, always with the ordinal). Contested duo units get a striped ring, ⚔ badge and orange name. Text contrast ≥ 4.5:1.

Icons come from Riot's Data Dragon via `npm run icons` (needs network, no key) and are committed under `assets/tft/`; missing ones fall back to a coloured hex with initials. Re-run it after new games or a new set.

## Policy guardrails

Post-game data from the official API only. No live-client data, memory reading, overlays or automation; nothing adapts to a game in progress or tracks opponents. No stats are shown for Legend augments. The Riot API key never enters git, the site or the browser.

## Develop

```sh
npm test              # node:test, fixtures only, no API key needed
npm run serve         # http://localhost:8080 (add ?sample for invented data)
```

See `DEPLOY.md` for Vercel.

Tactics isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
