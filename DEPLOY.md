# Deploy (Vercel)

The site is plain static files: `index.html`, `css/`, `js/`, `data/`. There is no build step and nothing runs server-side.

## One-time setup

1. In Vercel, **Add New → Project**, import `zuzivian/tactics` (the GitHub repo is private; grant the Vercel GitHub app access to it).
2. Settings for the project:
   - Framework preset: **Other**
   - Build command: none (leave empty / override off)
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
