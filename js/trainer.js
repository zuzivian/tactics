// Trainer page: a full Double Up econ run against seven simulated players.
// Out-of-game practice only; nothing here reads or reacts to a real game.
// All game logic lives in trainer-sim.js.

import {
  newGame, startRound, endRound, roll, buyXp, sendSpare, spareFor, you, partnerOf, boardUnits, strength,
  interest, goldToLevel, XP_TO_NEXT, debrief, calibrate, habitsFor, rosterFromGames, randomSeed, STYLES,
} from './trainer-sim.js';
import { esc, unitMini, board as boardHtml, placeBadge } from './ui.js';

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
  const { set, roster } = rosterFromGames(data.games);
  const slugs = Object.keys(data.players || {}).length ? Object.keys(data.players) : ['nat', 'allison'];
  const labelOf = (s) => data.players?.[s]?.label || s;
  const state = { as: slugs.includes(params.get('as')) ? params.get('as') : slugs[0], game: null, runs: loadRuns(), recorded: false };

  $('#calib').textContent = `${note}Calibrated from ${calib.n} player-games (Double Up together, revival queues excluded): combat sharpness β ${calib.beta}${calib.fitted !== calib.beta ? ` (fit ${calib.fitted}, clamped)` : ''}. `
    + `Champion pool: ${set ? `Set ${set} units seen in your games` : 'default roster'} (${roster.length} champions).`;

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

  const tile = (k, v, d = '') => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div>${d ? `<div class="d">${d}</div>` : ''}</div>`;

  function render() {
    const g = state.game;
    const me = you(g);
    const pt = partnerOf(g);
    $('#debrief').hidden = !g.over;
    $('#play').hidden = g.over;
    if (g.over) { renderDebrief(); return; }
    const t = g.turn;
    const inc = me.lastIncome || { base: 0, interest: 0, streak: 0 };
    const streak = me.streak > 0 ? `${me.streak}-win streak` : me.streak < 0 ? `${-me.streak}-loss streak` : 'no streak';
    $('#tiles').innerHTML = [
      tile('Round', esc(t.round), t.kind === 'pve' ? 'PvE' : 'PvP'),
      tile('Team HP', g.teams[0].hp, 'shared with your partner'),
      tile('Gold', me.gold, `got +${inc.base} base +${inc.interest} interest +${inc.streak} streak`),
      tile('Level', me.level, me.level < 10 ? `${me.xp}/${XP_TO_NEXT[me.level]} XP · ${goldToLevel(me)}g to level` : 'max'),
      tile('Interest next round', `+${interest(me.gold)}`, streak),
    ].join('');
    const { board, bench } = boardUnits(me);
    $('#shop').innerHTML = me.shop.map((u) => (u ? unitMini({ name: u.name, cost: u.cost }) : '<span class="muted">bought</span>')).join(' ') || '<span class="muted">empty</span>';
    $('#board').innerHTML = boardHtml(board.map((u) => ({ name: u.name, cost: u.cost, star: u.star })))
      + `<p class="chips">Strength ${strength(me).toFixed(1)} · ${board.length}/${me.level} slots${bench.length ? ` · bench: ${bench.map((u) => `${esc(u.name)} ${u.star}★`).join(', ')}` : ''}</p>`;
    $('#partner').innerHTML = `<dl class="kv"><dt>Level</dt><dd>${pt.level}</dd><dt>Gold</dt><dd>${pt.gold}</dd><dt>Strength</dt><dd>${strength(pt).toFixed(1)}</dd></dl>`
      + boardHtml(boardUnits(pt).board.map((u) => ({ name: u.name, cost: u.cost, star: u.star })))
      + `<p class="note">Plays ${esc(pt.name)}'s own habits: level curve from their games, and keeps about ${state.habits.hoard} gold even when the team is low (${esc(pt.name)} ended ${Math.round(state.habits.dieWithGoldRate * 100)}% of late games with 10+ gold).</p>`;
    const spare = spareFor(me, pt);
    $('#send .d').textContent = spare ? `${spare.name} (${spare.cost}-cost)` : 'nothing they need';
    $('#send').disabled = !spare;
    $('#roll').disabled = me.gold < 2;
    $('#xp').disabled = me.gold < 4 || me.level >= 10;
    $('#did').textContent = `This round so far: ${describe({ xpBuys: me.xpBuys - t.xp0, rolls: me.rolls - t.rolls0, sent: me.sent - t.sent0 })}.`;
    $('#lobby').innerHTML = `<table><thead><tr><th>Team</th><th>Players</th><th class="num">HP</th></tr></thead><tbody>${g.teams.map((tm) => {
      const ps = g.players.filter((p) => p.team === tm.id);
      const who = tm.id === 0 ? `${esc(me.name)} + ${esc(pt.name)}` : ps.map((p) => `<span title="${esc(STYLES[p.style])}">${esc(p.name)} (lv ${p.level})</span>`).join(' + ');
      return `<tr><td>${tm.id === 0 ? 'You' : tm.id}</td><td>${who}</td><td class="num">${tm.placement ? `out (${tm.placement})` : tm.hp}</td></tr>`;
    }).join('')}</tbody></table>`;
    const nm = (id) => g.players.find((p) => p.id === id)?.name;
    const ours = (id) => id === 'you' || id === 'partner';
    const mine = g.log.filter((r) => ours(r.a) || ours(r.b));
    $('#log').innerHTML = mine.length ? `<ul class="habits">${mine.map((r) => {
      const us = ours(r.a) ? r.a : r.b;
      const opp = us === r.a ? r.b : r.a;
      const lost = !ours(r.winner);
      const odds = us === r.a ? r.pa : 100 - r.pa;
      return `<li${lost ? ' class="warn"' : ''}><span class="tag">${lost ? 'Loss' : 'Win'}</span>${esc(nm(us))} vs ${esc(nm(opp))}${r.ghost ? ' (ghost)' : ''}: ${lost ? `team took ${r.dmg}` : 'won'} <span class="muted">(${odds}% to win)</span></li>`;
    }).join('')}</ul>` : '<p class="muted">No fights yet.</p>';
  }

  function renderDebrief() {
    const g = state.game;
    const d = debrief(g);
    if (!state.recorded) {
      state.runs.push({ seed: g.seed, as: state.as, placement: d.placement, matched: d.matched, goldAtDeath: d.goldAtDeath, t: Date.now() });
      saveRuns(state.runs);
      state.recorded = true;
    }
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

  const act = (fn) => { if (state.game && !state.game.over) { fn(); render(); } };
  const doRoll = () => act(() => roll(you(state.game), state.game));
  const doXp = () => act(() => buyXp(you(state.game)));
  const doSend = () => act(() => sendSpare(you(state.game), partnerOf(state.game)));
  const doEnd = () => act(() => { endRound(state.game); if (!state.game.over) startRound(state.game); });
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
