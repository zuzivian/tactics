// Shared TFT rendering helpers: unit hex portraits, item icons, trait badges,
// augments and placement badges. Returns HTML strings; pair with css/style.css.
// Icons come from assets/tft (fetched at build by scripts/fetch-icons.mjs); anything
// missing renders as a coloured hex with initials. Colour is never the only
// signal: every badge also carries text (cost, tier pips, ordinal, labels).
// assets/tft/ is generated at deploy time (gitignored). If it's absent (local dev,
// or the build's icon fetch failed) every icon uses the initials fallback.
let ICONS = {};
try { ({ ICONS } = await import('../assets/tft/manifest.js')); } catch { /* no icons: fallback */ }

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Must match slug() in scripts/fetch-icons.mjs.
export const slug = (s) => String(s ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');

const BASE = new URL('../assets/tft/', import.meta.url);
export function iconSrc(kind, name) {
  const k = slug(name);
  const f = ICONS?.[kind]?.[k];
  return f ? new URL(`${kind}/${f}`, BASE).href : null;
}

export function initials(name) {
  const words = String(name ?? '').replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 2).replace(/^./, (c) => c.toUpperCase());
  return (words[0][0] + words[1][0]).toUpperCase();
}

// Small stable hue bucket for items/augments without art, so fallbacks differ.
const hueOf = (name) => { let h = 0; for (const c of slug(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 6; };

function art(kind, name) {
  const src = iconSrc(kind, name);
  return src
    ? `<img class="k-${kind}" src="${esc(src)}" alt="" loading="lazy" decoding="async" data-fb="${esc(initials(name))}">`
    : `<span class="fb" aria-hidden="true">${esc(initials(name))}</span>`;
}

const ORD = (n) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;
export const ordinal = ORD;

/** Placement badge: 1st gold, top half teal, bottom half red. `max` is 4 (team) or 8. */
export function placeBadge(o, max = 8) {
  if (o == null) return '<span class="muted">—</span>';
  const cls = o === 1 ? 'pl-first' : o <= max / 2 ? 'pl-top' : 'pl-bot';
  const word = o === 1 ? 'first' : o <= max / 2 ? 'top half' : 'bottom half';
  return `<span class="place ${cls}" title="${ORD(o)} of ${max} (${word})">${ORD(o)}</span>`;
}

export function costClass(cost) {
  const c = Number(cost);
  return c >= 1 && c <= 5 ? `c${c}` : c > 5 ? 'c5' : 'c0';
}

/** Item icon (small square-ish hex). */
export function item(name) {
  return `<span class="ti it-icon h${hueOf(name)}" title="${esc(name)}" role="img" aria-label="${esc(name)}">${art('item', name)}</span>`;
}

/**
 * Unit hex portrait with stars, cost and items.
 * @param {{name:string, star?:number, cost?:number, items?:string[]}} u
 * @param {{contested?:boolean, label?:boolean}} opts
 */
export function unit(u, { contested = false, label = true } = {}) {
  const star = Math.max(0, Math.min(4, u.star || 0));
  const items = u.items || [];
  const desc = `${u.name}${star ? `, ${star}-star` : ''}${u.cost ? `, ${u.cost}-cost` : ''}${items.length ? `, items: ${items.join(', ')}` : ''}${contested ? ', contested with partner' : ''}`;
  return `<span class="u ${costClass(u.cost)}${contested ? ' contested' : ''}${star >= 3 ? ' s3' : ''}" title="${esc(desc)}">`
    + `<span class="sr">${esc(desc)}</span>`
    + `<span class="u-stars" aria-hidden="true">${star ? '★'.repeat(star) : '&nbsp;'}</span>`
    + `<span class="hex u-hex" aria-hidden="true"><span class="hex-in">${art('champion', u.name)}</span>`
    + `${u.cost ? `<span class="u-cost">${esc(u.cost)}</span>` : ''}${contested ? '<span class="u-flag">⚔</span>' : ''}</span>`
    + `<span class="u-items" aria-hidden="true">${items.slice(0, 3).map(item).join('')}</span>`
    + `${label ? `<span class="u-name" aria-hidden="true">${esc(u.name)}</span>` : ''}</span>`;
}

/** Mini unit (portrait only), e.g. in table cells. */
export const unitMini = (u, opts = {}) => unit(u, { ...opts, label: false }).replace('class="u ', 'class="u mini ');

// Riot trait style: 1 bronze, 2 silver, 3 gold, 4 prismatic (chromatic).
export const TIERS = { 0: 'inactive', 1: 'bronze', 2: 'silver', 3: 'gold', 4: 'prismatic' };

/** Tiered hex trait badge: icon, unit count, tier pips. */
export function trait(t) {
  const style = Math.max(0, Math.min(4, t.style ?? 0));
  const tier = TIERS[style];
  const desc = `${t.name}${t.units != null ? `, ${t.units} units` : ''}, ${tier}${t.tier && t.tierTotal ? ` (tier ${t.tier} of ${t.tierTotal})` : ''}`;
  return `<span class="tr t-${tier}" title="${esc(desc)}">`
    + `<span class="sr">${esc(desc)}</span>`
    + `<span class="hex tr-hex" aria-hidden="true"><span class="hex-in">${art('trait', t.name)}</span></span>`
    + `<span class="tr-txt" aria-hidden="true"><b>${t.units ?? ''}</b> ${esc(t.name)}<span class="pips">${'◆'.repeat(style)}</span></span></span>`;
}

export function augment(a) {
  return `<span class="aug" title="${esc(a.name)}"><span class="ti aug-icon h${hueOf(a.name)}" aria-hidden="true">${art('augment', a.name)}</span><span>${esc(a.name)}</span></span>`;
}

/** Standalone small icon for any kind (e.g. table cells). Decorative: pair with visible text. */
export function icon(kind, name) {
  if (kind === 'champion') return unitMini({ name });
  if (kind === 'trait') return `<span class="hex tr-hex" aria-hidden="true"><span class="hex-in">${art('trait', name)}</span></span>`;
  return `<span class="ti ${kind === 'item' ? 'it-icon' : 'aug-icon'} h${hueOf(name)}" aria-hidden="true">${art(kind, name)}</span>`;
}

export const traits = (list = []) => (list.length ? `<div class="traits">${list.map(trait).join('')}</div>` : '<span class="muted">—</span>');
export const augments = (list = []) => (list.length ? `<div class="augs">${list.map(augment).join('')}</div>` : '<span class="muted">—</span>');

/** A board: units sorted by cost then star, contested ones flagged. */
export function board(units = [], contested = new Set()) {
  if (!units.length) return '<span class="muted">No board data</span>';
  const sorted = [...units].sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0) || (b.star ?? 0) - (a.star ?? 0));
  return `<div class="board">${sorted.map((u) => unit(u, { contested: contested.has(u.name) })).join('')}</div>`;
}

// Broken or missing image file: swap in the initials fallback. Capture phase,
// because error events don't bubble; no inline handlers (CSP is 'self').
if (typeof document !== 'undefined' && !globalThis.__tacticsIconFallback) {
  globalThis.__tacticsIconFallback = true;
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img?.tagName !== 'IMG' || !img.dataset?.fb) return;
    const fb = document.createElement('span');
    fb.className = 'fb';
    fb.setAttribute('aria-hidden', 'true');
    fb.textContent = img.dataset.fb;
    img.replaceWith(fb);
  }, true);
}
