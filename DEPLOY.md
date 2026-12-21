# Deploy (Vercel)

The site is plain static files: `index.html`, `css/`, `js/`, `data/`. The only build step fetches TFT icons from Riot's Data Dragon into `assets/tft/` (no key; failure-tolerant: a failed fetch still deploys, with initials-hex icons). Nothing runs server-side.

## One-time setup

1. In Vercel, **Add New → Project**, import `zuzivian/tactics` (the GitHub repo is private; grant the Vercel GitHub app access to it).
2. Settings for the project:
   - Framework preset: **Other**
   - Build command: set in `vercel.json`. It calls `node scripts/fetch-icons.mjs` directly (not npm: Vercel's build dir may have no `package.json`), never fails on the icon fetch (60 s budget, 10 s per request), and fails only if `index.html` is missing from the build dir, so an empty site is never published. Optional env `DDRAGON_VERSION` pins a Data Dragon version; default is the newest.
   - Install command: none
   - Output directory: `.` (repo root). `vercel.json` already sets these.
   - Production branch: **main**
   - Environment variables: **none**. The Riot API key is never given to Vercel.
3. **Settings → Domains**, add `tactics.natwong.dev`. At the DNS host for `natwong.dev`, add the record Vercel shows (usually `CNAME tactics → cname.vercel-dns.com`).

Every push to `main` deploys to production; PR branches get preview URLs.

## Visibility

The repo is private, but the deployed site is public. That's intended: it only shows post-game match data that Riot already makes public, and Allison agreed to have hers analysed. Riot IDs are kept out of the page `<title>`/meta, and the page sends `noindex`. `data/games.json` holds no puuids or Riot IDs, only "nat"/"allison" labels.

## Refreshing the data

Ingest runs off-site (a Claude Code cloud session or any machine with Node 20+), never on Vercel:

```sh
RIOT_API_KEY=RGAPI-... npm run ingest     # fetch new matches (cached in data/raw/, gitignored)
npm run ingest -- --offline               # rebuild data/games.json from the cache only
npm run ingest -- --lolchess history.md   # also merge a manual lolchess.gg table
git add data/games.json && git commit -m "Refresh games" && git push
```

In the cloud session the key is a network secret on the environment (header `X-Riot-Token` for `americas.api.riotgames.com`), so `RIOT_API_KEY` can be left unset. The npm script sets `NODE_USE_ENV_PROXY=1` so Node's fetch goes through the session proxy (Node 22.21+). Development keys expire every 24 hours; a 401/403 means get a fresh one at developer.riotgames.com.
