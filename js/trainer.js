// Trainer page: a full Double Up econ run against seven simulated players, laid
// out as an autobattler table in the site's own theme (shop, bench, hex board,
// lobby ladder). Out-of-game practice only; nothing here reads or reacts to a
// real game. All game logic lives in trainer-sim.js.

import {
  newGame, startRound, endRound, roll, buyXp, sendSpare, spareFor, you, partnerOf, boardUnits, strength,
  interest, goldToLevel, XP_TO_NEXT, debrief, calibrate, habitsFor, rosterFromGames, randomSeed, STYLES,
  buyShop, sellUnit, sellValue, moveUnit, unitsAt, fightLineup, BOARD_ROWS, BOARD_COLS, BENCH, START_HP, buildSchedule,
} from './trainer-sim.js';
import { esc, placeBadge, iconSrc, initials, icon, trait as traitBadge } from './ui.js';
import { indexRoster, synergies, advancingTraits, mergeRoster, goldBand, traitCounts, TFT_SET } from './trainer-roster.js';

const STORE_KEY = 'tactics.trainer.runs.v2';
function loadRuns() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || '[]'); } catch { return []; }
}
function saveRuns(runs) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(runs.slice(-200))); } catch { /* private mode: keep in memory */ }
}

const ACTION = { hold: 'Hold', roll: 'Roll', level: 'Level', 'level+roll': 'Level + roll' };
export const describe = (d) => {
  const bits = [];
  if (d.xpBuys) bits.push(`XP ×${d.xpBuys}`);
  if (d.rolls) bits.push(`${d.rolls} roll${d.rolls === 1 ? '' : 's'}`);
  if (d.sent) bits.push(`sent ${d.sent}`);
  return bits.join(', ') || 'held';
};
const KIND = { pvp: 'PvP', pve: 'PvE', carousel: 'Carousel' };
const KIND_SHORT = { pvp: '⚔', pve: '◆', carousel: '◎' };
const SCHEDULE = buildSchedule();

// Portrait: Data Dragon art via ui.js when available, initials otherwise
// (ui.js swaps a broken image for its initials).
function pic(name) {
  const src = iconSrc('champion', name);
  return src
    ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async" data-fb="${esc(initials(name))}">`
    : `<span class="fb" aria-hidden="true">${esc(initials(name))}</span>`;
}
const token = (u) => `<span class="tok tc${u.cost}" aria-hidden="true"><span class="tok-in">${pic(u.name)}</span></span>`
  + `<span class="stars${u.star >= 3 ? ' s3' : ''}" aria-hidden="true">${'★'.repeat(u.star)}</span>`;
const unitLabel = (u) => `${u.name}, ${u.star}-star, ${u.cost}-cost`;

async function boot() {
  const $ = (s) => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  let data = { players: { nat: { label: 'Nat' }, allison: { label: 'Allison' } }, games: [] };
  let note = '';
  try {
    const r = await fetch(params.has('sample') ? 'data/sample-games.json' : 'data/games.json', { cache: 'no-cache' });
    if (r.ok) data = await r.json();
  } catch { note = 'Could not load your games; using defaults. '; }

  const calib = calibrate(data.games);
  // Roster: current set from the build (assets/tft/roster.js), traits filled
  // from the committed fallback (data/trainer-roster.json) when missing.
  let liveRoster = null;
  let fallback = null;
  try { liveRoster = (await import('../assets/tft/roster.js')).ROSTER; } catch { /* no build roster */ }
  if (liveRoster && liveRoster.set !== TFT_SET) liveRoster = null; // stale build from another set
  try { const r = await fetch('data/trainer-roster.json'); if (r.ok) fallback = await r.json(); } catch { /* none */ }
  let full = mergeRoster(liveRoster, fallback);
  if (!full?.champions?.length) {
    const g = rosterFromGames(data.games);
    full = { set: g.set, source: 'default roster', champions: g.roster.map((u) => ({ ...u, traits: [] })), traits: [] };
  }
  const idx = indexRoster(full);
  const roster = full.champions.map((c) => ({ name: c.name, cost: c.cost }));
  const set = full.set;
  $('#setlabel').textContent = `Set ${set ?? TFT_SET}`;
  const slugs = Object.keys(data.players || {}).length ? Object.keys(data.players) : ['nat', 'allison'];
  const labelOf = (s) => data.players?.[s]?.label || s;
  const state = { as: slugs.includes(params.get('as')) ? params.get('as') : slugs[0], game: null, runs: loadRuns(), recorded: false, sel: null, scout: null };

  $('#calib').textContent = `${note}Calibrated from ${calib.n} player-games (Double Up together, revival queues excluded): combat sharpness β ${calib.beta}${calib.fitted !== calib.beta ? ` (fit ${calib.fitted}, clamped)` : ''}. `
    + `Champion pool: Set ${set ?? '?'}, ${roster.length} champions (${full.source}). Odds, pool, XP and gold: Set 19, patch 19.2.`;

  function seg() {
    $('#as').innerHTML = slugs.map((s) => `<button type="button" data-k="${esc(s)}" aria-pressed="${s === state.as}">Play as ${esc(labelOf(s))}</button>`).join('');
  }
  $('#as').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.as = b.dataset.k;
    seg();
    start(randomSeed());
  };

  function start(seed) {
    const partnerSlug = slugs.find((s) => s !== state.as) || state.as;
    const habits = habitsFor(data.games, partnerSlug);
    state.game = newGame({ seed, roster, calib, partnerHabits: habits, you: labelOf(state.as), partner: labelOf(partnerSlug) });
    state.habits = habits;
    state.recorded = false;
    state.sel = null;
    state.scout = null;
    $('#seed').value = state.game.seed;
    try {
      const url = new URL(location.href);
      url.searchParams.set('seed', state.game.seed);
      url.searchParams.set('as', state.as);
      history.replaceState(null, '', url);
    } catch { /* ignore */ }
    startRound(state.game);
    render();
  }

  // ---- rendering --------------------------------------------------------

  function render() {
    const g = state.game;
    $('#debrief').hidden = !g.over;
    $('#play').hidden = g.over;
    if (g.over) { renderDebrief(); return; }
    // Each panel renders on its own, so one failure can't leave the others stale.
    for (const f of [renderSyn, renderStage, renderBanner, renderBoard, renderHud, renderShop, renderLadder, renderPartner, renderSel]) {
      try { f(); } catch (err) { console.error(`trainer: ${f.name} failed`, err); }
    }
    const me = you(g);
    const t = g.turn;
    $('#roll').disabled = me.gold < 2;
    $('#xp').disabled = me.gold < 4 || me.level >= 10;
    $('#did').textContent = `This round: ${describe({ xpBuys: me.xpBuys - t.xp0, rolls: me.rolls - t.rolls0, sent: me.sent - t.sent0 })}.`;
  }

  function renderStage() {
    const g = state.game;
    const rd = SCHEDULE[g.ri];
    const rounds = SCHEDULE.filter((r) => r.stage === rd.stage);
    $('#stage').innerHTML = `<div class="stage-num">${rd.stage}-${rd.round}<small>${KIND[rd.kind]}</small></div>
      <div class="rounds">${rounds.map((r) => `<span class="${r.round === rd.round ? 'now' : r.round < rd.round ? 'done' : ''}" title="${rd.stage}-${r.round} ${KIND[r.kind]}">${r.round}<br>${KIND_SHORT[r.kind]}</span>`).join('')}</div>
      <p class="legend-k">⚔ PvP · ◎ carousel · ◆ PvE</p>`;
  }

  function renderBanner() {
    const g = state.game;
    const ours = (id) => id === 'you' || id === 'partner';
    const nm = (id) => g.players.find((p) => p.id === id)?.name;
    const mine = g.log.filter((r) => ours(r.a) || ours(r.b));
    if (!mine.length) {
      $('#banner').innerHTML = `<div class="result"><b>${g.lastKind === 'pve' ? 'PvE round won' : 'No fight yet'}</b><p>Fights resolve when you end the round.</p></div>`;
      return;
    }
    const lost = mine.filter((r) => !ours(r.winner));
    const dmg = lost.reduce((n, r) => n + r.dmg, 0);
    const cls = !lost.length ? 'win' : lost.length === mine.length ? 'loss' : 'mixed';
    const head = !lost.length ? 'Both boards won' : lost.length === mine.length ? `Both lost · team −${dmg} HP` : `Split · team −${dmg} HP`;
    $('#banner').innerHTML = `<div class="result ${cls}"><b>${esc(g.lastRound || '')} ${head}</b>${mine.map((r) => {
      const us = ours(r.a) ? r.a : r.b;
      const opp = us === r.a ? r.b : r.a;
      const odds = us === r.a ? r.pa : 100 - r.pa;
      return `<p>${esc(nm(us))} ${ours(r.winner) ? 'beat' : 'lost to'} ${esc(nm(opp))}${r.ghost ? ' (ghost)' : ''} · ${odds}% to win</p>`;
    }).join('')}</div>`;
  }

  const tipU = (u) => `data-tip="u:${esc(u.name)}:${u.star ?? 1}"`;

  // The board area shows your board, or a scouted player's (read-only).
  function viewed() {
    const g = state.game;
    const p = state.scout ? g.players.find((x) => x.id === state.scout) : null;
    return p && p.id !== 'you' ? p : null;
  }
  function placed(p) {
    // AI boards have no positions: lay them out front to back, deterministic.
    const { board, bench } = boardUnits(p);
    const order = [3, 1, 5, 0, 6, 2, 4];
    const spots = [];
    for (const r of [0, 1, 2, 3]) for (const c of order) spots.push({ r, c });
    return { board: board.map((u, i) => ({ ...u, loc: { t: 'board', ...spots[i] } })), bench };
  }

  function renderBoard() {
    const g = state.game;
    const me = you(g);
    const sp = viewed();
    const units = sp ? placed(sp).board : me.units;
    const at = (r, c) => units.find((u) => u.loc.t === 'board' && u.loc.r === r && u.loc.c === c);
    $('#scoutbar').innerHTML = sp
      ? `<span><b>Scouting ${esc(sp.name)}</b> · lv ${sp.level} · gold ${goldBand(sp.gold)} · ${sp.streak > 0 ? `${sp.streak}-win` : sp.streak < 0 ? `${-sp.streak}-loss` : 'no'} streak · strength ${strength(sp).toFixed(1)} · ${esc(STYLES[sp.style] || '')}</span>
         <button type="button" class="btn" id="back">Back to your board <small>B or Esc</small></button>`
      : '';
    $('#scoutbar').hidden = !sp;
    $('#table').classList.toggle('scouting', !!sp);
    if (sp) $('#back').onclick = () => { state.scout = null; render(); };
    let html = '';
    for (let r = 0; r < BOARD_ROWS; r++) {
      html += `<div class="hexrow${r % 2 ? ' odd' : ''}" role="row">`;
      for (let c = 0; c < BOARD_COLS; c++) {
        const u = at(r, c);
        const sel = !sp && u && u.id === state.sel;
        const attrs = sp ? `${u ? tipU(u) : ''} aria-disabled="true"` : `data-t="board" data-r="${r}" data-c="${c}"${u ? ` data-id="${u.id}" draggable="true" ${tipU(u)}` : ''}`;
        html += `<button type="button" class="cell${sel ? ' sel' : ''}${!sp && state.sel && !u ? ' target' : ''}" ${attrs} aria-label="${u ? esc(unitLabel(u)) : `Empty hex ${r + 1}-${c + 1}`}">${u ? token(u) : ''}</button>`;
      }
      html += '</div>';
    }
    $('#hexboard').innerHTML = html;
    let bench = '';
    const benchUnits = sp ? placed(sp).bench.slice(0, BENCH).map((u, i) => ({ ...u, loc: { t: 'bench', i } })) : me.units;
    for (let i = 0; i < BENCH; i++) {
      const u = benchUnits.find((x) => x.loc.t === 'bench' && x.loc.i === i);
      const sel = !sp && u && u.id === state.sel;
      const attrs = sp ? `${u ? tipU(u) : ''} aria-disabled="true"` : `data-t="bench" data-i="${i}"${u ? ` data-id="${u.id}" draggable="true" ${tipU(u)}` : ''}`;
      bench += `<button type="button" class="slot${sel ? ' sel' : ''}" ${attrs} aria-label="${u ? esc(unitLabel(u)) : `Empty bench slot ${i + 1}`}">${u ? token(u) : ''}</button>`;
    }
    $('#bench').innerHTML = bench;
    if (sp) {
      const extra = placed(sp).bench.length - BENCH;
      if (extra > 0) $('#bench').insertAdjacentHTML('beforeend', `<p class="note">+${extra} more on the bench</p>`);
    }
  }

  function renderSyn() {
    const g = state.game;
    const sp = viewed();
    // Your synergies count the lineup that will fight: board units plus the
    // bench units auto-filled into open slots before the fight.
    const lineup = sp ? boardUnits(sp).board.map((u) => ({ ...u, auto: false })) : fightLineup(you(g));
    const names = lineup.map((u) => u.name);
    const syn = synergies(names, idx);
    const noTraits = [...new Set(names)].filter((n) => !(idx.champ.get(n)?.traits || []).length);
    const autos = lineup.filter((u) => u.auto).length;
    $('#syn-h').textContent = sp ? `Synergies: ${sp.name}` : 'Your synergies';
    const notes = [
      !sp && autos ? `Includes ${autos} bench unit${autos === 1 ? '' : 's'} that will auto-fill open slots.` : '',
      noTraits.length ? `No trait data for ${noTraits.map(esc).join(', ')}.` : '',
    ].filter(Boolean).map((t) => `<p class="note">${t}</p>`).join('');
    $('#syn').innerHTML = (syn.length
      ? `<ul class="synlist">${syn.map((t) => `<li class="${t.active ? 'on' : 'off'}"><span tabindex="0" data-tip="t:${esc(t.name)}:${t.count}">${traitBadge({ name: t.name, units: t.count, style: t.style })}</span>
          <span class="prog">${t.next ? `${t.count}/${t.next}` : t.tiers ? 'max' : `${t.count}`}</span></li>`).join('')}</ul>`
      : `<p class="muted">${!names.length ? 'No units on the board yet.' : idx.trait.size ? 'No traits from these units.' : 'No trait data in this roster.'}</p>`) + notes;
  }

  function renderHud() {
    const g = state.game;
    const me = you(g);
    const inc = me.lastIncome || { base: 0, interest: 0, streak: 0 };
    const need = me.level < 10 ? XP_TO_NEXT[me.level] : 1;
    const pct = me.level < 10 ? Math.round((me.xp / need) * 100) : 100;
    const nb = unitsAt(me, 'board').length;
    const streak = me.streak > 0 ? `${me.streak}-win streak` : me.streak < 0 ? `${-me.streak}-loss streak` : 'no streak';
    $('#hud').innerHTML = `
      <span class="gold" title="Gold">${me.gold}</span>
      <span><span class="lvl">Lv ${me.level}</span><span class="xpbar" role="progressbar" aria-label="XP" aria-valuenow="${me.xp}" aria-valuemax="${need}"><i style="width:${pct}%"></i></span>
        <span class="muted">${me.level < 10 ? `${me.xp}/${need} XP · ${goldToLevel(me)}g to level` : 'max level'}</span></span>
      <span title="Interest next round">Interest <span class="pips">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= interest(me.gold) ? 'on' : ''}"></i>`).join('')}</span></span>
      <span class="muted">Board ${nb}/${me.level} · strength ${strength(me).toFixed(1)} · ${streak} · last income +${inc.base}+${inc.interest}+${inc.streak}</span>`;
  }

  function renderShop() {
    const me = you(state.game);
    const mine = unitsAt(me, 'board').map((u) => u.name);
    $('#shop').innerHTML = me.shop.map((u, i) => {
      if (!u) return `<div class="card-u empty" aria-label="Slot ${i + 1} empty">—</div>`;
      const own = me.copies.get(u.name) || 0;
      const can = me.gold >= u.cost;
      const ts = idx.champ.get(u.name)?.traits || [];
      const adv = new Set(advancingTraits(u.name, mine, idx));
      return `<button type="button" class="card-u tc${u.cost}${adv.size ? ' adv' : ''}" data-slot="${i}" data-tip="u:${esc(u.name)}:1" ${can ? '' : 'disabled'} aria-label="Buy ${esc(u.name)}, ${u.cost} gold${ts.length ? `, ${esc(ts.join(', '))}` : ''}${adv.size ? `, advances ${esc([...adv].join(', '))}` : ''}${own ? `, you hold ${own}` : ''} (key ${i + 1})">
        <span class="pic"><span class="key">${i + 1}</span>${own ? `<span class="own">×${own}</span>` : ''}${pic(u.name)}</span>
        ${ts.length ? `<span class="tchips">${ts.map((t) => `<span class="tchip${adv.has(t) ? ' up' : ''}">${icon('trait', t)}<span>${esc(t)}</span></span>`).join('')}</span>` : ''}
        <span class="meta"><b>${esc(u.name)}</b><span>${u.cost}g</span></span></button>`;
    }).join('');
  }

  function renderLadder() {
    const g = state.game;
    const me = you(g);
    const teams = [...g.teams].sort((a, b) => (a.placement ?? 0) - (b.placement ?? 0) || b.hp - a.hp);
    $('#ladder').innerHTML = teams.map((tm) => {
      const ps = g.players.filter((p) => p.team === tm.id);
      const hp = Math.max(0, tm.hp);
      const name = tm.id === 0 ? 'You' : `Team ${tm.id}`;
      return `<li class="team${tm.id === 0 ? ' us' : ''}${tm.placement ? ' out' : ''}">
        <div class="row"><b>${name}</b><span>${tm.placement ? `out · ${tm.placement}` : `${hp} HP`}</span></div>
        <div class="hpbar" role="meter" aria-label="${name} HP" aria-valuenow="${hp}" aria-valuemax="${START_HP}"><i style="width:${(hp / START_HP) * 100}%"></i></div>
        <div class="who">${ps.map((p) => `<button type="button" class="scout${state.scout === p.id || (!state.scout && p === me) ? ' on' : ''}" data-scout="${p.id}" title="${esc(STYLES[p.style] || 'Your board')}" aria-label="${p === me ? 'Your board' : `Scout ${esc(p.name)}`}">${esc(p === me ? 'You' : p.name)} · lv ${p.level}</button>`).join('')}</div></li>`;
    }).join('');
  }

  function renderPartner() {
    const g = state.game;
    const pt = partnerOf(g);
    const me = you(g);
    $('#pt-name').textContent = `Partner: ${pt.name}`;
    const units = boardUnits(pt).board;
    $('#partner').innerHTML = `<div class="row"><span class="gold-s">${pt.gold} gold</span> · lv ${pt.level} · strength ${strength(pt).toFixed(1)}</div>
      <div class="minis">${units.map((u) => `<span class="tok tc${u.cost}" tabindex="0" ${tipU(u)} aria-label="${esc(unitLabel(u))}"><span class="tok-in">${pic(u.name)}</span></span>`).join('') || '<span class="muted">No units</span>'}</div>
      <button type="button" class="linkish" data-scout="partner">Scout ${esc(pt.name)}'s board</button>
      <p class="note">Plays ${esc(pt.name)}'s habits: their level curve, and keeps about ${state.habits.hoard} gold even when the team is low (${Math.round(state.habits.dieWithGoldRate * 100)}% of their late games ended with 10+ gold).</p>`;
    const spare = spareFor(me, pt);
    $('#send').innerHTML = spare ? `Send ${esc(spare.name)} <small>a bench copy they hold · S</small>` : 'Send <small>nothing on your bench they hold · S</small>';
    $('#send').disabled = !spare;
  }

  function renderSel() {
    const me = you(state.game);
    const u = me.units.find((x) => x.id === state.sel);
    $('#selbar').innerHTML = u
      ? `<span>Selected: <b>${esc(u.name)}</b> ${'★'.repeat(u.star)} (${u.cost}-cost). Click a hex or bench slot to move it.</span>
         <button type="button" class="btn" id="sell">Sell +${sellValue(u)} <small>X</small></button>
         <button type="button" class="btn" id="desel">Cancel <small>Esc</small></button>`
      : '<span class="muted">Click a unit to move or sell it. Drag works too; drop on the shop to sell.</span>';
    if (u) {
      $('#sell').onclick = doSell;
      $('#desel').onclick = () => { state.sel = null; render(); };
    }
  }

  function renderDebrief() {
    const g = state.game;
    const d = debrief(g);
    if (!state.recorded) {
      state.runs.push({ seed: g.seed, as: state.as, placement: d.placement, matched: d.matched, goldAtDeath: d.goldAtDeath, t: Date.now() });
      saveRuns(state.runs);
      state.recorded = true;
    }
    const tile = (k, v, s = '') => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div>${s ? `<div class="d">${s}</div>` : ''}</div>`;
    const mine = state.runs.filter((r) => r.as === state.as);
    const dist = [1, 2, 3, 4].map((k) => mine.filter((r) => r.placement === k).length);
    const avg = mine.length ? (mine.reduce((a, r) => a + r.placement, 0) / mine.length).toFixed(2) : '—';
    let share = '';
    try {
      const u = new URL(location.href);
      u.searchParams.set('seed', g.seed);
      u.searchParams.set('as', state.as);
      share = u.href;
    } catch { /* ignore */ }
    $('#debrief').innerHTML = `
      <h2>Debrief</h2>
      <div class="tiles">
        ${tile('Team placement', placeBadge(d.placement, 4))}
        ${tile('Matched the strong line', `${d.matched}%`, `${d.rounds - d.diffs.length} of ${d.rounds} rounds`)}
        ${tile('Gold at the end', d.goldAtDeath, d.deadWithGold ? 'went out holding 10+ gold' : '')}
        ${tile('Units sent', d.sent)}
      </div>
      ${d.deadWithGold ? `<p class="team-note">Your team went out with ${d.goldAtDeath} gold unspent. Gold is worth nothing once you're eliminated: at 20 team HP or less, roll it.</p>` : ''}
      <h2>Where you left the strong line</h2>
      <p class="note">Strong line: standard level timings (calibrated to your lobbies), roll only gold above 50 when healthy, roll down at 4-1 on 8, stabilize below 40 team HP, spend everything at 20 or less.</p>
      ${d.diffs.length ? `<div class="card scroll"><table><thead><tr><th>Round</th><th class="num">HP</th><th class="num">Gold</th><th class="num">Lv</th><th>You</th><th>Strong line</th><th>Why</th></tr></thead><tbody>${d.diffs.map((r) => `
        <tr><td>${esc(r.round)}</td><td class="num">${r.start.hp}</td><td class="num">${r.start.gold}</td><td class="num">${r.start.level}</td>
        <td>${ACTION[r.you]} <span class="muted">(${describe(r.did)})</span></td><td>${ACTION[r.line]} <span class="muted">(${describe(r.strong)})</span></td><td class="chips">${esc(r.strong.reason)}</td></tr>`).join('')}</tbody></table></div>`
        : '<p>You matched the strong line every round.</p>'}
      <h2>Your runs as ${esc(labelOf(state.as))}</h2>
      <div class="tiles">${dist.map((n, i) => tile(placeBadge(i + 1, 4), n, mine.length ? `${Math.round((n / mine.length) * 100)}%` : '')).join('')}${tile('Average', avg, `${mine.length} run${mine.length === 1 ? '' : 's'} in this browser`)}</div>
      <p class="note">Seed <code>${esc(g.seed)}</code>: the same seed and player replay the same shops, fights and opponents.${share ? ` Share: <a href="${esc(share)}">${esc(share)}</a>` : ''}</p>
      <div class="tiles"><button type="button" class="tile" id="again"><div class="k">Press N</div><div class="v">New run</div></button><button type="button" class="tile" id="replay"><div class="k">Press R</div><div class="v">Replay seed</div></button></div>`;
    $('#again').onclick = () => start(randomSeed());
    $('#replay').onclick = () => start(g.seed);
  }

  // ---- actions ----------------------------------------------------------

  const live = () => state.game && !state.game.over;
  const act = (fn) => { if (live()) { fn(); render(); } };
  const doRoll = () => act(() => roll(you(state.game), state.game));
  const doXp = () => act(() => buyXp(you(state.game)));
  const doSend = () => act(() => { sendSpare(you(state.game), partnerOf(state.game)); state.sel = null; });
  const doBuy = (i) => act(() => buyShop(you(state.game), state.game, i));
  const doSell = () => act(() => { if (state.sel != null) sellUnit(you(state.game), state.game, state.sel); state.sel = null; });
  const doEnd = () => act(() => {
    const g = state.game;
    g.lastRound = g.turn?.round;
    g.lastKind = g.turn?.kind;
    endRound(g);
    state.sel = null;
    state.scout = null;
    if (!g.over) startRound(g);
  });
  const locOf = (el) => (el.dataset.t === 'board' ? { t: 'board', r: Number(el.dataset.r), c: Number(el.dataset.c) } : { t: 'bench', i: Number(el.dataset.i) });

  function clickCell(el) {
    if (!live() || state.scout) return;
    const id = el.dataset.id ? Number(el.dataset.id) : null;
    if (state.sel == null) {
      if (id != null) state.sel = id;
    } else if (id === state.sel) {
      state.sel = null;
    } else {
      moveUnit(you(state.game), state.sel, locOf(el));
      state.sel = null;
    }
    render();
  }
  const onCell = (e) => { const el = e.target.closest('[data-t]'); if (el) clickCell(el); };
  $('#hexboard').onclick = onCell;
  $('#bench').onclick = onCell;
  $('#shop').onclick = (e) => { const b = e.target.closest('[data-slot]'); if (b && !b.disabled) doBuy(Number(b.dataset.slot)); };

  // Drag and drop: onto a hex or bench slot moves (swapping), onto the shop sells.
  document.addEventListener('dragstart', (e) => {
    const el = e.target.closest?.('[data-id]');
    if (!el) return;
    e.dataTransfer.setData('text/plain', el.dataset.id);
    e.dataTransfer.effectAllowed = 'move';
  });
  for (const zone of ['#hexboard', '#bench', '#shop']) {
    $(zone).addEventListener('dragover', (e) => e.preventDefault());
    $(zone).addEventListener('drop', (e) => {
      e.preventDefault();
      const id = Number(e.dataTransfer.getData('text/plain'));
      if (!id || !live() || state.scout) return;
      const me = you(state.game);
      if (zone === '#shop') sellUnit(me, state.game, id);
      else {
        const el = e.target.closest('[data-t]');
        if (el) moveUnit(me, id, locOf(el));
      }
      state.sel = null;
      render();
    });
  }

  // ---- scouting ---------------------------------------------------------
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-scout]');
    if (!b || !live()) return;
    state.scout = b.dataset.scout === 'you' ? null : b.dataset.scout;
    state.sel = null;
    render();
    $('#hexboard').scrollIntoView?.({ block: 'nearest' });
  });

  // ---- tooltips: hover, keyboard focus, long-press on touch ---------------
  const tip = $('#tip');
  let tipFor = null;
  function tipHtml(spec) {
    const [kind, name, n] = spec.split(':');
    if (kind === 'u') {
      const c = idx.champ.get(name) || { name, cost: roster.find((u) => u.name === name)?.cost, traits: [] };
      const mine = viewed() ? boardUnits(viewed()).board.map((u) => u.name) : unitsAt(you(state.game), 'board').map((u) => u.name);
      const counts = traitCounts(mine, idx);
      return `<b>${esc(name)}</b> <span class="muted">${'★'.repeat(Number(n) || 1)} · ${c.cost ?? '?'}-cost</span>
        ${c.traits?.length ? `<div class="tt-traits">${c.traits.map((t) => `<span>${icon('trait', t)} ${esc(t)}${counts.get(t) ? ` <span class="muted">(${counts.get(t)})</span>` : ''}</span>`).join('')}</div>` : '<div class="muted">Traits unknown in this roster</div>'}
        ${c.ability ? `<div><b>${esc(c.ability.name)}</b>: ${esc(c.ability.desc || '')}</div>` : '<div class="muted">Ability text not in this roster.</div>'}
        <div class="muted">Items: none (items aren't simulated)</div>`;
    }
    const t = idx.trait.get(name);
    const count = Number(n) || 0;
    return `<b>${esc(name)}</b>${count ? ` <span class="muted">${count} on board</span>` : ''}
      ${t?.desc ? `<div>${esc(t.desc)}</div>` : ''}
      ${t?.breakpoints?.length ? `<ol class="tt-bps">${t.breakpoints.map((b) => `<li class="${count >= b.min ? 'hit' : ''}">(${b.min}) ${esc(b.desc || '')}</li>`).join('')}</ol>` : '<div class="muted">Breakpoints unknown in this roster</div>'}
      ${full.source.includes('inferred') ? '<div class="muted">Inferred from your games; may be incomplete.</div>' : ''}`;
  }
  function showTip(el) {
    const spec = el?.dataset?.tip;
    if (!spec) return;
    tipFor = el;
    tip.innerHTML = tipHtml(spec);
    tip.hidden = false;
    el.setAttribute('aria-describedby', 'tip');
    const r = el.getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    const top = r.top - h - 8 > 0 ? r.top - h - 8 : r.bottom + 8;
    tip.style.left = `${left + window.scrollX}px`;
    tip.style.top = `${top + window.scrollY}px`;
  }
  function hideTip() {
    if (tipFor) tipFor.removeAttribute('aria-describedby');
    tipFor = null;
    tip.hidden = true;
  }
  document.addEventListener('mouseover', (e) => { const el = e.target.closest?.('[data-tip]'); if (el && el !== tipFor) showTip(el); else if (!el && tipFor) hideTip(); });
  document.addEventListener('focusin', (e) => { const el = e.target.closest?.('[data-tip]'); if (el) showTip(el); else hideTip(); });
  document.addEventListener('focusout', () => hideTip());
  let press = null;
  let longPressed = false;
  document.addEventListener('touchstart', (e) => {
    const el = e.target.closest?.('[data-tip]');
    longPressed = false;
    clearTimeout(press);
    if (!el) { hideTip(); return; }
    press = setTimeout(() => { longPressed = true; showTip(el); }, 450);
  }, { passive: true });
  document.addEventListener('touchend', () => clearTimeout(press), { passive: true });
  document.addEventListener('touchmove', () => clearTimeout(press), { passive: true });
  // A long-press shows the tooltip instead of buying/selecting.
  document.addEventListener('click', (e) => { if (longPressed) { longPressed = false; e.stopPropagation(); e.preventDefault(); } }, true);
  document.addEventListener('contextmenu', (e) => { if (e.target.closest?.('[data-tip]') && tipFor) e.preventDefault(); });

  $('#roll').onclick = doRoll;
  $('#xp').onclick = doXp;
  $('#send').onclick = doSend;
  $('#end').onclick = doEnd;
  $('#seedform').onsubmit = (e) => { e.preventDefault(); start($('#seed').value.trim() || randomSeed()); };
  $('#newrun').onclick = () => start(randomSeed());

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest?.('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    const over = state.game?.over;
    if (!over && k === 'd') doRoll();
    else if (!over && k === 'f') doXp();
    else if (!over && k === 's') doSend();
    else if (!over && k === 'x') doSell();
    else if (!over && ['1', '2', '3', '4', '5'].includes(k)) doBuy(Number(k) - 1);
    else if (k === 'escape' && !tip.hidden) hideTip();
    else if (!over && (k === 'b' || k === 'escape') && state.scout) { state.scout = null; render(); }
    else if (!over && k === 'escape') { state.sel = null; render(); }
    else if (!over && (k === 'e' || (k === 'enter' && !e.target.closest?.('button, a')))) doEnd();
    else if (over && k === 'n') start(randomSeed());
    else if (over && k === 'r') start(state.game.seed);
    else return;
    e.preventDefault();
  });

  seg();
  start(params.get('seed') || randomSeed());
}

if (typeof document !== 'undefined') boot();
