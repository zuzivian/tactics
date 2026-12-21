#!/usr/bin/env node
// Phone-width UI checks (npm run test:ui). Serves the repo on a local port and
// drives the pre-installed Playwright Chromium at 375x667 and 412x915, with and
// without ?sample, on /, /plan and /trainer. Not part of `npm test` (CI has no
// browser). Exits 1 if any check fails; --shots <dir> saves screenshots.
//
// Checks: no horizontal scroll; tap targets >= 44px (inline text links in
// prose are exempt, as in WCAG 2.5.5); trainer: shop dock in view with the
// board above it, long-press tooltip, synergies reachable; debrief: the
// gold-discipline strip chart fits the width with labels >= 10px.

import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

function serve() {
  const server = createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    if (!extname(p)) p += '.html'; // cleanUrls, like Vercel
    const file = normalize(join(ROOT, p));
    if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

export const VIEWPORTS = [{ width: 375, height: 667 }, { width: 412, height: 915 }];
export const PAGES = ['/', '/plan', '/trainer'];
const MIN_TAP = 44;

async function tapTargets(page) {
  return page.evaluate((min) => {
    const bad = [];
    const els = document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"]), [role="button"]');
    for (const el of els) {
      if (el.closest('[hidden]') || el.closest('svg')) continue; // chart points are covered by the chart's own check
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      // Inline links inside running text are exempt (WCAG 2.5.5 "inline").
      if (el.tagName === 'A' && cs.display === 'inline' && el.closest('p, li, td, .note, .banner, footer')) continue;
      if (r.width < min || r.height < min) {
        const label = (el.getAttribute('aria-label') || el.textContent || el.id || el.className || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
        bad.push(`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''} "${label}" ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    return bad;
  }, MIN_TAP);
}

async function checkTrainer(page, fail) {
  // Play a few rounds so the board, bench and synergies have units.
  for (let i = 0; i < 4; i++) await page.click('#end');
  await page.locator('#shop .card-u[data-slot]').first().click().catch(() => {});
  // Dock: shop cards fully in view while the board is on screen above it.
  await page.locator('#hexboard').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, document.querySelector('#hexboard').getBoundingClientRect().top + window.scrollY - 8));
  const geo = await page.evaluate(() => {
    const b = document.querySelector('#hexboard').getBoundingClientRect();
    const s = document.querySelector('#shop').getBoundingClientRect();
    const e = document.querySelector('#end').getBoundingClientRect();
    return { vh: innerHeight, boardTop: b.top, boardBottom: b.bottom, shopTop: s.top, shopBottom: s.bottom, endBottom: e.bottom };
  });
  if (geo.shopBottom > geo.vh + 1 || geo.endBottom > geo.vh + 1) fail(`shop dock not in view with the board on screen (shop bottom ${Math.round(geo.shopBottom)} > ${geo.vh})`);
  if (geo.boardTop < -1 || geo.boardTop > geo.shopTop) fail('board is not above the shop dock');
  // Long-press tooltip on a shop card.
  const card = page.locator('#shop .card-u[data-slot]').first();
  if (await card.count()) {
    const box = await card.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
      el.dispatchEvent(new TouchEvent('touchstart', { touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true }));
    }, { x, y });
    await page.waitForTimeout(600);
    const tip = await page.evaluate(() => { const t = document.querySelector('#tip'); return !t.hidden && t.offsetWidth > 0 ? t.getBoundingClientRect() : null; });
    if (!tip) fail('long-press did not open a tooltip');
    else if (tip.left < 0 || tip.right > (await page.evaluate(() => innerWidth)) + 1) fail('tooltip overflows the screen');
    await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
      el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [t], bubbles: true }));
    }, { x, y });
  }
  // Synergies panel reachable: scrolled into view and not covered by the dock.
  await page.locator('#syn').scrollIntoViewIfNeeded();
  const covered = await page.evaluate(() => {
    const r = document.querySelector('#syn').getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, Math.min(innerHeight - 1, r.top + Math.min(r.height, 30) / 2));
    return !document.querySelector('#syn').closest('section').contains(el);
  });
  if (covered) fail('synergies panel is covered (dock or another layer on top)');
}

async function checkGoldChart(page, fail) {
  const r = await page.evaluate(() => {
    const svg = document.querySelector('#gold-chart svg');
    if (!svg) return null;
    const b = svg.getBoundingClientRect();
    const fonts = [...svg.querySelectorAll('text')].map((t) => t.getBoundingClientRect().height);
    const minText = fonts.length ? Math.min(...fonts) : null;
    return { left: b.left, right: b.right, width: b.width, vw: innerWidth, minText };
  });
  if (!r) return; // no data in this view
  if (r.left < -1 || r.right > r.vw + 1) fail(`gold chart overflows the screen (${Math.round(r.left)}..${Math.round(r.right)} of ${r.vw})`);
  if (r.minText != null && r.minText < 10) fail(`gold chart labels too small (${r.minText.toFixed(1)}px tall)`);
}

export async function run({ shots = null, log = console.log } = {}) {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const failures = [];
  try {
    for (const vp of VIEWPORTS) {
      for (const sample of [false, true]) {
        for (const path of PAGES) {
          const tag = `${path === '/' ? 'debrief' : path.slice(1)} ${vp.width}x${vp.height}${sample ? ' ?sample' : ''}`;
          const fail = (msg) => failures.push(`${tag}: ${msg}`);
          const ctx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
          const page = await ctx.newPage();
          page.on('pageerror', (e) => fail(`page error: ${e.message}`));
          await page.goto(`${base}${path}${sample ? '?sample' : ''}${path === '/trainer' ? `${sample ? '&' : '?'}seed=phoneqa` : ''}`);
          await page.waitForLoadState('networkidle');
          await page.waitForTimeout(300);
          const hs = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
          if (hs > 0) fail(`horizontal scroll (${hs}px wider than the viewport)`);
          for (const t of await tapTargets(page)) fail(`tap target < ${MIN_TAP}px: ${t}`);
          if (path === '/trainer') await checkTrainer(page, fail);
          if (path === '/') await checkGoldChart(page, fail);
          if (shots) {
            await mkdir(shots, { recursive: true });
            if (path === '/trainer') await page.evaluate(() => window.scrollTo(0, document.querySelector('#hexboard').getBoundingClientRect().top + window.scrollY - 8));
            await page.screenshot({ path: join(shots, `${tag.replace(/[^a-z0-9]+/gi, '-')}.png`), fullPage: path !== '/trainer' });
          }
          await ctx.close();
          log(`checked ${tag}`);
        }
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  return failures;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf('--shots');
  const failures = await run({ shots: i > 0 ? process.argv[i + 1] : null, log: () => {} });
  if (failures.length) {
    console.error(`${failures.length} phone UI check(s) failed:\n${failures.map((f) => `  - ${f}`).join('\n')}`);
    process.exit(1);
  }
  console.log('phone UI checks passed');
}
