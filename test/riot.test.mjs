import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter, RiotClient } from '../scripts/lib/riot.mjs';

function fakeClock() {
  let t = 0;
  return { now: () => t, sleep: async (ms) => { t += ms; } };
}

test('rate limiter enforces both dev-key windows', async () => {
  const c = fakeClock();
  const rl = new RateLimiter([{ limit: 20, windowMs: 1000 }, { limit: 100, windowMs: 120000 }], c);
  for (let i = 0; i < 20; i++) await rl.take();
  assert.equal(c.now(), 0);
  await rl.take(); // 21st must wait ~1s
  assert.ok(c.now() >= 1000 && c.now() < 1100, `t=${c.now()}`);
  for (let i = 0; i < 79; i++) await rl.take(); // 100 total
  const before = c.now();
  await rl.take(); // 101st must wait for the 2-minute window
  assert.ok(c.now() >= 120000, `t=${c.now()} before=${before}`);
});

test('client pages through all match ids and retries 429', async () => {
  const c = fakeClock();
  const calls = [];
  let n429 = 1;
  const all = Array.from({ length: 450 }, (_, i) => `NA1_${i}`);
  const fetchImpl = async (url, opts) => {
    calls.push(url);
    assert.ok(opts.headers['X-Riot-Token']);
    if (n429-- > 0) return { ok: false, status: 429, headers: { get: () => '1' } };
    const u = new URL(url);
    const start = Number(u.searchParams.get('start'));
    const count = Number(u.searchParams.get('count'));
    return { ok: true, status: 200, json: async () => all.slice(start, start + count) };
  };
  const client = new RiotClient({ fetchImpl, limiter: new RateLimiter([{ limit: 20, windowMs: 1000 }], c) });
  const ids = await client.allMatchIds('p');
  assert.equal(ids.length, 450);
  assert.equal(calls.length, 4); // 1 retry + 3 pages (200, 200, 50)
  assert.ok(calls[0].startsWith('https://americas.api.riotgames.com/tft/match/v1/matches/by-puuid/p/ids?start=0&count=200'));
});

test('client surfaces 401/403 with status', async () => {
  const client = new RiotClient({ fetchImpl: async () => ({ ok: false, status: 403 }), limiter: new RateLimiter([{ limit: 99, windowMs: 1 }], fakeClock()) });
  await assert.rejects(client.match('x'), (e) => e.status === 403);
});

test('client retries network errors then succeeds', async () => {
  let n = 0;
  const fetchImpl = async () => {
    if (n++ === 0) throw new TypeError('fetch failed');
    return { ok: true, status: 200, json: async () => ({ ok: 1 }) };
  };
  const client = new RiotClient({ fetchImpl, limiter: new RateLimiter([{ limit: 99, windowMs: 1 }], fakeClock()) });
  assert.deepEqual(await client.match('x'), { ok: 1 });
  assert.equal(n, 2);
});
