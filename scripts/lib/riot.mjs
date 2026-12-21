// Minimal Riot API client for the offline ingest. Never used by the site.
// The key is read from RIOT_API_KEY; in the cloud dev environment an egress
// proxy injects X-Riot-Token, so a placeholder is sent when the env var is absent.

export class RateLimiter {
  /** @param {{limit:number, windowMs:number}[]} windows */
  constructor(windows, { now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    this.windows = windows;
    this.stamps = [];
    this.now = now;
    this.sleep = sleep;
  }

  // Milliseconds to wait before the next request is allowed (0 = go now).
  waitTime() {
    const t = this.now();
    const maxWin = Math.max(...this.windows.map((w) => w.windowMs));
    this.stamps = this.stamps.filter((s) => t - s < maxWin);
    let wait = 0;
    for (const { limit, windowMs } of this.windows) {
      const recent = this.stamps.filter((s) => t - s < windowMs);
      if (recent.length >= limit) {
        const oldest = recent[recent.length - limit];
        wait = Math.max(wait, oldest + windowMs - t + 5);
      }
    }
    return wait;
  }

  async take() {
    for (;;) {
      const w = this.waitTime();
      if (w <= 0) break;
      await this.sleep(w);
    }
    this.stamps.push(this.now());
  }
}

// Development key limits: 20 requests / 1 s and 100 requests / 2 min.
export const DEV_KEY_WINDOWS = [
  { limit: 20, windowMs: 1_000 },
  { limit: 100, windowMs: 120_000 },
];

export class RiotClient {
  constructor({ region = 'americas', key = process.env.RIOT_API_KEY, fetchImpl = globalThis.fetch, limiter, log = () => {} } = {}) {
    this.base = `https://${region}.api.riotgames.com`;
    this.key = key || 'RGAPI-00000000-0000-0000-0000-000000000000';
    this.fetch = fetchImpl;
    this.limiter = limiter || new RateLimiter(DEV_KEY_WINDOWS);
    this.log = log;
  }

  async get(path, { retries = 4 } = {}) {
    for (let attempt = 0; ; attempt++) {
      await this.limiter.take();
      let res;
      try {
        res = await this.fetch(this.base + path, {
          headers: { 'X-Riot-Token': this.key, Accept: 'application/json' },
          signal: AbortSignal.timeout(30_000),
        });
      } catch (e) {
        // network error or timeout: retry with backoff
        if (attempt < retries) {
          this.log(`network error on ${path} (${e.cause?.code || e.name}); retrying`);
          await this.limiter.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw e;
      }
      if (res.ok) return res.json();
      if (res.status === 429 && attempt < retries) {
        const ra = Number(res.headers?.get?.('retry-after')) || 10;
        this.log(`429 on ${path}; sleeping ${ra}s`);
        await this.limiter.sleep(ra * 1000);
        continue;
      }
      if (res.status >= 500 && attempt < retries) {
        await this.limiter.sleep(1000 * 2 ** attempt);
        continue;
      }
      const err = new Error(`Riot API ${res.status} for ${path}`);
      err.status = res.status;
      throw err;
    }
  }

  account(gameName, tagLine) {
    return this.get(`/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`);
  }

  // Page through every match id the API still has for this player.
  async allMatchIds(puuid, { pageSize = 200 } = {}) {
    const ids = [];
    for (let start = 0; ; start += pageSize) {
      const page = await this.get(`/tft/match/v1/matches/by-puuid/${puuid}/ids?start=${start}&count=${pageSize}`);
      ids.push(...page);
      this.log(`  ids ${start}..${start + page.length}`);
      if (page.length < pageSize) break;
    }
    return [...new Set(ids)];
  }

  match(id) {
    return this.get(`/tft/match/v1/matches/${id}`);
  }
}
