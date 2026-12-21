import {
  VIEWS, filterGames, habits, gameFacts, outcome, outcomesBy, trend, summary, scaleMax, fmtTime, LEVEL_CURVE,
  goldDiscipline, GOLD_WASTE,
} from './analysis.js';
import * as ui from './ui.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SVGNS = 'http://www.w3.org/2000/svg';

const state = { data: null, view: 'duo', ocPlayer: null, ocKind: 'traits', open: new Set() };

const fmtDate = (t) => {
  if (!t) return '—';
  const d = new Date(t);
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} '${String(d.getFullYear()).slice(2)}`;
};
const fmtDateTime = (t) => (t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'date unknown');
const placeChip = ui.placeBadge;
const modeLabel = { doubleup: 'Double Up', ranked: 'Ranked', normal: 'Normal', hyperroll: 'Hyper Roll', revival: 'Revival', other: 'Other/event' };

async function load() {
  const params = new URLSearchParams(location.search);
  let data = null;
  if (!params.has('sample')) {
    try {
      const r = await fetch('data/games.json', { cache: 'no-cache' });
      if (r.ok) data = await r.json();
    } catch { /* fall through to sample prompt */ }
  }
  if (!data || !data.games?.length) {
    if (params.has('sample')) {
      data = await (await fetch('data/sample-games.json')).json();
      $('#banner').innerHTML = '<div class="banner">Sample data: invented games for previewing the layout. <a href="./">Back to real data</a>.</div>';
    } else {
      $('#banner').innerHTML = '<div class="banner">No games ingested yet. Run <code>npm run ingest</code> with a Riot API key, or <a href="?sample">preview with sample data</a>.</div>';
      data = data || { players: { nat: { label: 'Nat' }, allison: { label: 'Allison' } }, games: [] };
    }
  }
  state.data = data;
  state.ocPlayer = Object.keys(data.players)[0];
  if (!filterGames(data.games, 'duo').length && data.games.length) state.view = 'all';
  if (data.generatedAt) $('#generated').textContent = `Data updated ${fmtDateTime(Date.parse(data.generatedAt))}.`;
  render();
}

function seg(el, options, current, onPick) {
  el.innerHTML = options.map(([k, label]) => `<button type="button" data-k="${esc(k)}" aria-pressed="${k === current}">${esc(label)}</button>`).join('');
  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (b) onPick(b.dataset.k);
  };
}

function render() {
  const { data } = state;
  const games = filterGames(data.games, state.view);
  const players = data.players;
  const slugs = Object.keys(players);

  seg($('#view'), Object.entries(VIEWS).map(([k, v]) => [k, v.label]), state.view, (k) => { state.view = k; render(); });
  $('#count').textContent = `${games.length} game${games.length === 1 ? '' : 's'}`;

  renderGold(games, slugs, players);
  renderTiles(games, players);
  renderHabits(games, players);
  renderTrend(games, slugs, players);
  renderScatter(games, slugs, players);

  seg($('#oc-player'), slugs.map((s) => [s, players[s].label]), state.ocPlayer, (k) => { state.ocPlayer = k; render(); });
  seg($('#oc-kind'), [['traits', 'Traits'], ['augments', 'Augments'], ['units', 'Item carriers']], state.ocKind, (k) => { state.ocKind = k; render(); });
  renderOutcomes(games);
  renderGames(games, players);
}

function renderGold(games, slugs, players) {
  const gd = goldDiscipline(games, slugs);
  const live = slugs.filter((s) => gd[s].n);
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  $('#gold-tiles').innerHTML = live.length
    ? live.map((s) => {
      const r = gd[s];
      const name = esc(players[s].label);
      const cmp = r.wastedAvg != null && r.cleanAvg != null
        ? `avg place ${r.wastedAvg.toFixed(1)} when holding ${GOLD_WASTE}+ vs ${r.cleanAvg.toFixed(1)} when spent`
        : '';
      return `<div class="tile"><div class="k"><span class="swatch sw-${esc(s)}"></span>${name}: out with ${GOLD_WASTE}+ gold</div><div class="v">${r.wasted}/${r.n}</div><div class="d">${pct(r.wasted, r.n)}% of eliminations · ${r.big} times 30+</div></div>`
        + `<div class="tile"><div class="k">${name}: median gold at elimination</div><div class="v">${r.median ?? '—'}</div><div class="d">${r.total.toLocaleString()} gold unspent in total${cmp ? ` · ${esc(cmp)}` : ''}</div></div>`;
    }).join('')
    : '<p class="note">No eliminations with gold data in this view (lolchess rows have no gold).</p>';

  // strip chart: gold at elimination per game
  const box = $('#gold-chart');
  box.innerHTML = '';
  legend('#gold-legend', live.map((s) => [`sw-${s}`, players[s].label]));
  const pts = live.flatMap((s) => gd[s].points.map((p) => ({ ...p, s })));
  if (pts.length) {
    // size to the container so labels stay legible on phones
    const W = Math.max(320, box.clientWidth || 1000); const H = W < 600 ? 220 : 200; const m = { l: 30, r: 10, t: 8, b: 20 };
    const times = [...new Set(pts.map((p) => p.t))].sort((a, b) => a - b);
    const idx = new Map(times.map((t, i) => [t, i]));
    const n = Math.max(1, times.length - 1);
    const maxG = Math.max(GOLD_WASTE * 2, ...pts.map((p) => p.gold));
    const X = (t) => m.l + (idx.get(t) / n) * (W - m.l - m.r);
    const Y = (gv) => H - m.b - (gv / maxG) * (H - m.t - m.b);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Gold left at elimination per game' }, box);
    const step = maxG > 60 ? 20 : 10;
    for (let gv = 0; gv <= maxG; gv += step) {
      el('line', { x1: m.l, x2: W - m.r, y1: Y(gv), y2: Y(gv), class: 'gridline' }, svg);
      el('text', { x: m.l - 6, y: Y(gv) + 4, 'text-anchor': 'end' }, svg).textContent = gv;
    }
    for (let i = 0; i <= 4; i++) {
      const t = times[Math.round((n * i) / 4)];
      el('text', { x: X(t), y: H - 4, 'text-anchor': i === 0 ? 'start' : i === 4 ? 'end' : 'middle' }, svg).textContent = `${new Date(t).toLocaleDateString(undefined, { month: 'short' })} '${String(new Date(t).getFullYear()).slice(2)}`;
    }
    el('line', { x1: m.l, x2: W - m.r, y1: Y(GOLD_WASTE), y2: Y(GOLD_WASTE), stroke: 'var(--warn)', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }, svg);
    el('text', { x: m.l + 4, y: Y(GOLD_WASTE) - 4, 'text-anchor': 'start', fill: 'var(--warn)' }, svg).textContent = `${GOLD_WASTE} gold`;
    const tip = tooltip(box);
    for (const p of pts) {
      const off = live.length > 1 ? (p.s === live[0] ? -2 : 2) : 0;
      const c = el('circle', { cx: X(p.t) + off, cy: Y(p.gold), r: p.gold >= GOLD_WASTE ? 4 : 3, fill: `var(--${p.s})`, 'fill-opacity': p.gold >= GOLD_WASTE ? 0.9 : 0.45, stroke: 'var(--surface)', 'stroke-width': 1, tabindex: 0, style: 'cursor:pointer' }, svg);
      const show = () => {
        const r = svg.getBoundingClientRect();
        tip.show(`<strong>${esc(players[p.s].label)}</strong> · ${fmtDate(p.t)}<br>${p.gold} gold left · out ${esc(p.stage ?? '—')}<br>Placed ${p.outcome} of ${p.max}`,
          ((X(p.t) + off) / W) * r.width, (Y(p.gold) / H) * r.height);
      };
      c.addEventListener('pointerenter', show);
      c.addEventListener('focus', show);
      c.addEventListener('pointerleave', () => tip.hide());
      c.addEventListener('blur', () => tip.hide());
      c.addEventListener('click', () => gotoGame(p.id));
    }
  }

  // tables by set and by stage at elimination
  const table = (title, keyName, rowsOf, fmtKey) => {
    const keys = [...new Set(live.flatMap((s) => rowsOf(gd[s]).map((r) => r.key)))];
    const order = rowsOf(gd[live[0]] || { bySet: [], byStage: [] }).map((r) => r.key);
    keys.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
    if (!keys.length) return '';
    const head = `<tr><th>${keyName}</th>${live.map((s) => `<th class="num"><span class="swatch sw-${esc(s)}"></span>${esc(players[s].label)} median</th><th class="num">${GOLD_WASTE}+ gold</th>`).join('')}</tr>`;
    const body = keys.map((k) => `<tr><td>${esc(fmtKey(k))}</td>${live.map((s) => {
      const r = rowsOf(gd[s]).find((x) => x.key === k);
      return r ? `<td class="num">${r.median}</td><td class="num">${r.wasted}/${r.n}</td>` : '<td class="num muted">—</td><td class="num muted">—</td>';
    }).join('')}</tr>`).join('');
    return `<h3 style="margin:0 0 4px">${title}</h3><table><thead>${head}</thead><tbody>${body}</tbody></table>`;
  };
  $('#gold-by-set').innerHTML = table('By set', 'Set', (r) => r.bySet, (k) => `Set ${k}`);
  $('#gold-by-stage').innerHTML = table('By stage you went out', 'Stage', (r) => r.byStage, (k) => `Stage ${k}`);
}

function renderTiles(games, players) {
  const tiles = [];
  const duo = games.filter((g) => g.together && g.teamPlacement != null);
  if (duo.length) {
    const avg = duo.reduce((a, g) => a + g.teamPlacement, 0) / duo.length;
    const top2 = duo.filter((g) => g.teamPlacement <= 2).length;
    tiles.push(['Team avg placement', avg.toFixed(2), `${duo.length} games together`]);
    tiles.push(['Team top 2', `${top2}/${duo.length}`, `${duo.filter((g) => g.teamPlacement === 1).length} firsts`]);
  }
  for (const [s, p] of Object.entries(players)) {
    const sm = summary(games, s);
    if (!sm.n) continue;
    tiles.push([`<span class="swatch sw-${esc(s)}"></span>${esc(p.label)} avg place`, sm.avgPlacement ?? '—', `individual 1–8 · ${sm.n} games`]);
    tiles.push([`${esc(p.label)} level / gold`, `${sm.avgLevel ?? '—'}`, `avg level · ${sm.avgGoldLeft ?? '—'} gold left on death`]);
  }
  $('#tiles').innerHTML = tiles.length
    ? tiles.map(([k, v, d]) => `<div class="tile"><div class="k">${k}</div><div class="v">${esc(v)}</div><div class="d">${esc(d)}</div></div>`).join('')
    : '<p class="note">No games in this view.</p>';
}

function renderHabits(games, players) {
  const hs = habits(games, players);
  const shortDate = new Map(games.map((g) => [g.id, fmtDate(g.datetime)]));
  $('#habits').innerHTML = hs.length
    ? hs.map((h) => {
      const shown = h.games.slice(0, 8);
      const more = h.games.length - shown.length;
      const links = shown.map((id) => `<button type="button" data-goto="${esc(id)}">${esc(shortDate.get(id) || id)}</button>`).join(', ');
      return `<li class="${h.level}"><span class="tag">${{ warn: 'Fix', good: 'OK', info: 'Note' }[h.level]}</span>${esc(h.text)}<div class="ev">${h.k} of ${h.n} · ${links}${more > 0 ? ` +${more} more` : ''}</div></li>`;
    }).join('')
    : '<li>No patterns with enough evidence yet. Habits appear once there are at least a few games per rule.</li>';
  $('#habits').onclick = (e) => {
    const b = e.target.closest('[data-goto]');
    if (b) gotoGame(b.dataset.goto);
  };
}

function gotoGame(id) {
  state.open.add(id);
  renderGames(filterGames(state.data.games, state.view), state.data.players);
  const row = document.querySelector(`tr.game[data-id="${CSS.escape(id)}"]`);
  if (row) {
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.add('flash');
    setTimeout(() => row.classList.remove('flash'), 1500);
  }
}

// ---------- charts ----------
function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}

function tooltip(container) {
  let tip = container.querySelector('.tip');
  if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; container.appendChild(tip); }
  return {
    show(html, x, y) {
      tip.innerHTML = html;
      tip.style.display = 'block';
      const w = container.clientWidth;
      const left = Math.min(Math.max(0, x + 10), w - tip.offsetWidth);
      tip.style.left = `${left}px`;
      tip.style.top = `${Math.max(0, y - tip.offsetHeight - 8)}px`;
    },
    hide() { tip.style.display = 'none'; },
  };
}

function legend(target, items) {
  $(target).innerHTML = items.length > 1 ? items.map(([cls, label]) => `<span><span class="swatch ${cls}"></span>${esc(label)}</span>`).join('') : '';
}

function renderTrend(games, slugs, players) {
  const box = $('#trend');
  box.innerHTML = '';
  const W = 520; const H = 220; const m = { l: 28, r: 10, t: 10, b: 22 };
  const duoView = state.view === 'duo';
  let series;
  if (duoView) {
    const t = trend(games, [slugs[0]])[slugs[0]] || [];
    series = [{ key: 'team', label: 'Team', pts: t }];
  } else {
    const t = trend(games, slugs);
    series = slugs.map((s) => ({ key: s, label: players[s].label, pts: t[s] })).filter((s) => s.pts.length);
  }
  legend('#trend-legend', series.map((s) => [`sw-${s.key}`, s.label]));
  const all = series.flatMap((s) => s.pts);
  if (all.length < 2) { box.innerHTML = '<p class="note">Not enough dated games.</p>'; return; }
  const maxY = Math.max(...all.map((p) => p.max));
  // x is game sequence (not calendar time) so idle months don't stretch the line
  const times = [...new Set(all.map((p) => p.t))].sort((a, b) => a - b);
  const idx = new Map(times.map((t, i) => [t, i]));
  const t1 = Math.max(1, times.length - 1);
  const X = (t) => m.l + ((idx.has(t) ? idx.get(t) : t) / t1) * (W - m.l - m.r);
  const Y = (o) => m.t + ((o - 1) / (maxY - 1)) * (H - m.t - m.b);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Placement over time' }, box);
  for (let o = 1; o <= maxY; o++) {
    if (maxY > 4 && o % 2 === 0 && o !== maxY) continue;
    el('line', { x1: m.l, x2: W - m.r, y1: Y(o), y2: Y(o), class: 'gridline' }, svg);
    el('text', { x: m.l - 6, y: Y(o) + 4, 'text-anchor': 'end' }, svg).textContent = o;
  }
  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const t = times[Math.round((t1 * i) / ticks)];
    el('text', { x: X(t), y: H - 6, 'text-anchor': i === 0 ? 'start' : i === ticks ? 'end' : 'middle' }, svg).textContent = `${new Date(t).toLocaleDateString(undefined, { month: 'short' })} '${String(new Date(t).getFullYear()).slice(2)}`;
  }
  for (const s of series) {
    const color = `var(--${s.key})`;
    for (const p of s.pts) el('circle', { cx: X(p.t), cy: Y(p.o), r: 2.5, fill: color, opacity: 0.28 }, svg);
    el('path', { d: s.pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.rolling).toFixed(1)}`).join(''), fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round' }, svg);
  }
  // crosshair + tooltip
  const cross = el('line', { y1: m.t, y2: H - m.b, stroke: 'var(--text-3)', 'stroke-width': 1, visibility: 'hidden' }, svg);
  const tip = tooltip(box);
  const hit = el('rect', { x: m.l, y: 0, width: W - m.l - m.r, height: H, fill: 'transparent' }, svg);
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const vx = ((ev.clientX - r.left) / r.width) * W;
    const tt = times[Math.max(0, Math.min(t1, Math.round(((vx - m.l) / (W - m.l - m.r)) * t1)))];
    const rows = series.map((s) => {
      let best = s.pts[0];
      for (const p of s.pts) if (Math.abs(p.t - tt) < Math.abs(best.t - tt)) best = p;
      return { s, p: best };
    });
    const px = X(rows[0].p.t);
    cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
    tip.show(`<strong>${fmtDate(rows[0].p.t)}</strong><br>${rows.map(({ s, p }) => `${series.length > 1 ? `<span class="swatch sw-${s.key}"></span>${esc(s.label)}: ` : ''}placed ${p.o} · rolling ${p.rolling}`).join('<br>')}`,
      (px / W) * r.width, (m.t / H) * r.height + 20);
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerleave', () => { tip.hide(); cross.setAttribute('visibility', 'hidden'); });
  hit.addEventListener('click', (ev) => {
    const r = svg.getBoundingClientRect();
    const vx = ((ev.clientX - r.left) / r.width) * W;
    const tt = times[Math.max(0, Math.min(t1, Math.round(((vx - m.l) / (W - m.l - m.r)) * t1)))];
    let best = all[0];
    for (const p of all) if (Math.abs(p.t - tt) < Math.abs(best.t - tt)) best = p;
    gotoGame(best.id);
  });
}

function renderScatter(games, slugs, players) {
  const box = $('#scatter');
  box.innerHTML = '';
  const pts = [];
  for (const g of games) {
    for (const s of slugs) {
      const p = g.players[s];
      if (p?.lastRound && p.level) pts.push({ s, g, x: p.lastRound, y: p.level, p });
    }
  }
  legend('#scatter-legend', slugs.filter((s) => pts.some((q) => q.s === s)).map((s) => [`sw-${s}`, players[s].label]));
  if (!pts.length) { box.innerHTML = '<p class="note">Needs Riot API games (round and level at elimination).</p>'; return; }
  const W = 520; const H = 220; const m = { l: 28, r: 10, t: 10, b: 22 };
  const x0 = 4; const x1 = Math.max(33, ...pts.map((q) => q.x)) + 1;
  const y0 = Math.min(4, ...pts.map((q) => q.y)); const y1 = Math.max(9, ...pts.map((q) => q.y));
  const X = (x) => m.l + ((x - x0) / (x1 - x0)) * (W - m.l - m.r);
  const Y = (y) => H - m.b - ((y - y0) / (y1 - y0)) * (H - m.t - m.b);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Level at elimination against round eliminated' }, box);
  for (let y = y0; y <= y1; y++) {
    el('line', { x1: m.l, x2: W - m.r, y1: Y(y), y2: Y(y), class: 'gridline' }, svg);
    el('text', { x: m.l - 6, y: Y(y) + 4, 'text-anchor': 'end' }, svg).textContent = y;
  }
  for (let st = 2; 5 + (st - 2) * 7 <= x1; st++) {
    const r = 5 + (st - 2) * 7;
    el('line', { x1: X(r), x2: X(r), y1: m.t, y2: H - m.b, class: 'gridline' }, svg);
    el('text', { x: X(r) + 2, y: H - 6 }, svg).textContent = `${st}-1`;
  }
  // standard curve as a step line
  let d = '';
  for (let st = 2; 5 + (st - 2) * 7 <= x1; st++) {
    const a = 5 + (st - 2) * 7; const b = Math.min(x1, a + 7);
    const lv = Math.max(y0, LEVEL_CURVE[st] ?? 8);
    d += `${d ? 'L' : 'M'}${X(a).toFixed(1)},${Y(lv).toFixed(1)}L${X(b).toFixed(1)},${Y(lv).toFixed(1)}`;
  }
  el('path', { d, fill: 'none', stroke: 'var(--text-3)', 'stroke-width': 1.5, 'stroke-dasharray': '4 3' }, svg);
  const tip = tooltip(box);
  // deterministic jitter so stacked dots stay visible
  const jit = (id, s) => { let h = 0; for (const c of `${id}${s}`) h = (h * 31 + c.charCodeAt(0)) | 0; return ((h % 100) / 100) * 0.5 - 0.25; };
  for (const q of pts) {
    const c = el('circle', { cx: X(q.x + jit(q.g.id, q.s)), cy: Y(q.y + jit(q.s, q.g.id) * 0.6), r: 4, fill: `var(--${q.s})`, 'fill-opacity': 0.75, stroke: 'var(--surface)', 'stroke-width': 1, tabindex: 0, style: 'cursor:pointer' }, svg);
    const show = () => {
      const r = svg.getBoundingClientRect();
      tip.show(`<strong>${esc(players[q.s].label)}</strong> · ${fmtDate(q.g.datetime)}<br>Level ${q.y} · out ${esc(q.p.stage)} (${fmtTime(q.p.timeEliminated)})<br>Placed ${outcome(q.g, q.s)} of ${scaleMax(q.g)}`,
        (X(q.x) / W) * r.width, (Y(q.y) / H) * r.height);
    };
    c.addEventListener('pointerenter', show);
    c.addEventListener('focus', show);
    c.addEventListener('pointerleave', () => tip.hide());
    c.addEventListener('blur', () => tip.hide());
    c.addEventListener('click', () => gotoGame(q.g.id));
  }
}

function renderOutcomes(games) {
  const rows = outcomesBy(games, state.ocPlayer, state.ocKind);
  const label = { traits: 'Trait (active)', augments: 'Augment', units: 'Unit (2+ items)' }[state.ocKind];
  $('#outcomes').innerHTML = rows.length
    ? `<table><thead><tr><th>${label}</th><th class="num">Games</th><th class="num">Avg place</th><th class="num">Top half</th></tr></thead><tbody>${
      rows.map((r) => `<tr><td>${ocName(r.name)}</td><td class="num">${r.n}</td><td class="num">${r.avg}</td><td class="num">${r.topHalf}/${r.n}</td></tr>`).join('')
    }</tbody></table>`
    : `<p class="note" style="margin:0">${state.ocKind === 'augments' && !games.some((g) => Object.values(g.players).some((p) => p.augments.length))
      ? 'Riot\'s match data for these games doesn\'t include augments, so there is nothing to compare.'
      : 'Nothing with 3+ games in this view yet.'}</p>`;
}

function ocName(name) {
  const kind = { traits: 'trait', augments: 'augment', units: 'champion' }[state.ocKind];
  return `<span class="oc-name">${ui.icon(kind, name)}${esc(name)}</span>`;
}

function contestedMinis(g, names) {
  const pool = Object.values(g.players).flatMap((p) => p.units || []);
  return names.slice(0, 3).map((n) => ui.unitMini({ ...pool.find((u) => u.name === n), items: [] }, { contested: true })).join('');
}

function playerCells(g, s, facts) {
  const p = g.players[s];
  if (!p) return '<td class="muted">—</td><td></td><td></td><td></td>';
  const f = facts.perPlayer[s];
  const flags = [];
  if (f.belowCurve) flags.push('below level curve');
  if ((p.goldLeft ?? 0) >= 10 && f.outcome !== 1) flags.push(`${p.goldLeft} gold unspent`);
  if (f.parked.length) flags.push('items on cheap units');
  return `<td>${placeChip(p.placement, 8)}</td>`
    + `<td class="num">${p.level ?? '—'}${f.belowCurve ? '<span class="flag" title="below level curve"> !</span>' : ''}</td>`
    + `<td>${esc(p.stage ?? '—')}</td>`
    + `<td class="num">${p.goldLeft ?? '—'}${flags.length && !f.belowCurve ? `<span class="flag" title="${esc(flags.join(', '))}"> !</span>` : ''}</td>`;
}

function renderGames(games, players) {
  const slugs = Object.keys(players);
  const head = `<thead><tr><th>Date</th><th>Mode</th><th class="num">Set</th><th>Team</th>${
    slugs.map((s) => `<th><span class="swatch sw-${esc(s)}"></span>${esc(players[s].label)}</th><th class="num">Lvl</th><th>Out</th><th class="num">Gold</th>`).join('')
  }<th>Contested</th></tr></thead>`;
  const body = games.map((g) => {
    const facts = gameFacts(g);
    const open = state.open.has(g.id);
    const row = `<tr class="game${open ? ' open' : ''}" data-id="${esc(g.id)}" tabindex="0" aria-expanded="${open}">`
      + `<td>${fmtDate(g.datetime)}</td><td>${esc(modeLabel[g.mode] || g.mode)}${g.mode === 'doubleup' && !g.together ? ' <span class="muted">(split)</span>' : ''}</td>`
      + `<td class="num">${g.set ?? '—'}</td><td>${g.together ? placeChip(g.teamPlacement, 4) : '<span class="muted">—</span>'}</td>`
      + slugs.map((s) => playerCells(g, s, facts)).join('')
      + `<td>${facts.contested.length ? `<span class="flag">${facts.contested.length}</span><span class="minis">${contestedMinis(g, facts.contested)}</span>` : '<span class="muted">0</span>'}</td></tr>`;
    return row + (open ? `<tr class="detail-row"><td class="detail" colspan="${5 + slugs.length * 4}">${detail(g, facts, players)}</td></tr>` : '');
  }).join('');
  const t = $('#games');
  t.innerHTML = games.length ? head + `<tbody>${body}</tbody>` : '<tbody><tr><td class="muted">No games in this view.</td></tr></tbody>';
  const toggle = (row) => {
    const id = row.dataset.id;
    if (state.open.has(id)) state.open.delete(id); else state.open.add(id);
    renderGames(games, players);
    document.querySelector(`tr.game[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  };
  t.onclick = (e) => { const r = e.target.closest('tr.game'); if (r) toggle(r); };
  t.onkeydown = (e) => { const r = e.target.closest('tr.game'); if (r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(r); } };
}

function detail(g, facts, players) {
  const contested = new Set(facts.contested);
  const cols = Object.keys(g.players).map((s) => {
    const p = g.players[s];
    const f = facts.perPlayer[s];
    const notes = [];
    if (f.belowCurve) notes.push(`Level ${p.level} when out in ${p.stage}; the standard curve is ${f.expectedLevel} by then.`);
    if ((p.goldLeft ?? 0) >= 10 && f.outcome !== 1) notes.push(`${p.goldLeft} gold left unspent at elimination.`);
    if (f.parked.length) notes.push(`Completed items still on cheap units: ${f.parked.map((x) => `${x.unit} (${x.items.join(', ')})`).join('; ')}.`);
    if (f.components >= 2) notes.push(`${f.components} unbuilt components on board.`);
    return `<div class="pc-${esc(s)}"><h4><span class="swatch sw-${esc(s)}"></span>${esc(players[s]?.label ?? s)}</h4>
      <dl class="kv">
        <dt>Placement</dt><dd>${placeChip(p.placement, 8)}${g.mode === 'doubleup' ? ` team ${placeChip(p.teamPlacement, 4)}` : ''}</dd>
        <dt>Level</dt><dd>${p.level ?? '—'}${f.expectedLevel ? ` <span class="muted">(curve ${f.expectedLevel})</span>` : ''}</dd>
        <dt>Out</dt><dd>${esc(p.stage ?? '—')} · ${fmtTime(p.timeEliminated)}</dd>
        <dt>Gold left</dt><dd>${p.goldLeft ?? '—'}</dd>
        <dt>Damage</dt><dd>${p.damage ?? '—'}</dd>
        <dt>Augments</dt><dd>${ui.augments(p.augments)}</dd>
        <dt>Traits</dt><dd>${ui.traits(p.traits)}</dd>
      </dl>
      ${ui.board(p.units, contested)}
      ${notes.length ? `<ul>${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}</div>`;
  }).join('');
  const team = [];
  if (facts.contested.length) team.push(`⚔ Contested: both ended with ${esc(facts.contested.join(', '))} (shared pool: you were buying from the same copies).`);
  if (facts.firstOut) team.push(`${esc(players[facts.firstOut]?.label)} went out first, ${fmtTime(facts.gapSec)} before their partner.`);
  return `<div class="muted" style="margin-bottom:6px">${fmtDateTime(g.datetime)} · ${g.lengthSec ? `${fmtTime(g.lengthSec)} game` : ''} · source: ${esc(g.source)}${g.pairing ? ` · paired by ${esc(g.pairing)}` : ''}</div>
    ${team.length ? `<p class="team-note">${team.join(' ')}</p>` : ''}
    <div class="detail-grid">${cols}</div>`;
}

load();
