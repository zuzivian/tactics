// Out-of-game econ trainer. Scenarios are puzzles played outside TFT; nothing
// here reads, reacts to or runs during a game in progress.
//
// The scoring rules are pure functions (exported for the tests). The page code
// at the bottom only runs in a browser.

import { filterGames, outcome, scaleMax, LEVEL_CURVE } from './analysis.js';
import { esc, board as boardHtml } from './ui.js';

export const ACTIONS = ['roll', 'level', 'save'];
export const ACTION_LABEL = { roll: 'Roll', level: 'Level', save: 'Save' };

// Standard level timings: the level you should be at once each stage is reached.
export const LEVEL_TIMINGS = [
  ['2-1', 4],
  ['2-5', 5],
  ['3-2', 6],
  ['3-5', 7],
  ['4-1', 8],
  ['5-1', 9],
];

// Rough gold cost of the next level from 0 XP, used only when a scenario
// doesn't state its own cost (history-derived spots).
export const DEFAULT_LEVEL_COST = { 2: 2, 3: 4, 4: 8, 5: 12, 6: 20, 7: 36, 8: 48, 9: 80 };

export const HP = { critical: 20, danger: 40, rolldownHealthy: 60, stagger: 50 };

export const RULES = {
  'hp-critical': {
    name: 'HP critical: roll now',
    rule: 'At 20 HP or less one or two more losses end the game. Interest is worthless if you are dead: spend gold on upgrades now.',
  },
  'level-timing': {
    name: 'Hit the standard level timing',
    rule: 'Standard line: 4 at 2-1, 5 at 2-5, 6 at 3-2, 7 at 3-5, 8 at 4-1, 9 at 5-1 (only when team HP is above 40; otherwise 8). Level first, then roll any leftovers if you need board strength.',
  },
  'slow-roll': {
    name: 'Reroll: slow roll above 50',
    rule: 'On a reroll line, sit at your reroll level and roll only the gold above 50, keeping max interest. Roll deeper once team HP drops to 40 or below.',
  },
  'rolldown-spot': {
    name: 'Stage 4 roll-down',
    rule: 'At 4-1/4-2 on level 8, roll down for your carries unless the team is healthy (above 60 HP) with a board that is already winning.',
  },
  stabilize: {
    name: 'Stabilize below 40 HP',
    rule: 'Once team HP is 40 or below and your board is losing, roll to stabilize rather than greed interest.',
  },
  stagger: {
    name: 'Double Up: stagger roll-downs',
    rule: 'In Double Up, don\'t both roll down on the same turn when the team is healthy (50+ HP). If your partner is rolling now, you econ, and roll later when your gold is worth more.',
  },
  'over-50': {
    name: 'Interest caps at 50',
    rule: 'Interest is 1 gold per 10 held, capped at 5 at 50 gold. Gold above 50 earns nothing, so spend the surplus: push levels on a standard line, roll it once you are at your cap.',
  },
  interest: {
    name: 'Save to the next breakpoint',
    rule: 'When healthy and not at a level timing, save toward the next interest breakpoint (10/20/30/40/50). A level that doesn\'t drop you below your current breakpoint is a free level and also fine, unless you are loss streaking.',
  },
  send: {
    name: 'Double Up: send spare copies',
    rule: 'Send a unit to your partner when it upgrades their board and you are not playing it. Keep copies of your own carry.',
  },
};

export function parseStage(stage) {
  const m = /^(\d+)-(\d+)$/.exec(String(stage ?? '').trim());
  if (!m) return null;
  return { s: Number(m[1]), r: Number(m[2]) };
}
export function stageIdx(stage) {
  const p = parseStage(stage);
  return p ? p.s * 10 + p.r : null;
}

export function standardTarget(stage) {
  const i = stageIdx(stage);
  let t = 3;
  for (const [st, lvl] of LEVEL_TIMINGS) if (i >= stageIdx(st)) t = lvl;
  return t;
}

// Level you should be at for this scenario's line.
export function levelTarget(sc) {
  const std = standardTarget(sc.stage);
  if (sc.line === 'reroll' && !sc.rerollDone) return Math.min(std, sc.rerollLevel ?? 6);
  return std;
}

export const interestOf = (gold) => Math.min(5, Math.floor(Math.max(0, gold) / 10));
export const breakpointFloor = (gold) => Math.min(50, Math.floor(Math.max(0, gold) / 10) * 10);
export function nextBreakpoint(gold) {
  if (gold >= 50) return null;
  return (Math.floor(Math.max(0, gold) / 10) + 1) * 10;
}

export function levelCost(sc) {
  return sc.levelCost ?? DEFAULT_LEVEL_COST[sc.level] ?? 80;
}

// Double Up teams share one HP pool, so team HP decides whether the team can
// afford to greed. Fallback for scenarios that give separate HPs: the lowest
// living teammate's.
export function teamHp(sc) {
  if (sc.teamHp != null) return sc.teamHp;
  const hps = [sc.hp ?? 100];
  if (sc.partner && sc.partner.hp > 0) hps.push(sc.partner.hp);
  return Math.min(...hps);
}

export const freeLevel = (gold, cost) => gold >= cost && breakpointFloor(gold - cost) === breakpointFloor(gold);

export function expectedSend(sc) {
  if (!sc.spare) return null;
  return Boolean(sc.spare.partnerNeeds && !sc.spare.youUse);
}

// The rules engine: ordered rules, first match wins. Returns the best action,
// any acceptable alternatives, the rule that fired and the reasoning.
export function evaluate(sc) {
  const gold = sc.gold;
  const hp = teamHp(sc);
  // Level 9 is a greed level: below 40 team HP the target stays at 8.
  const target = levelTarget(sc) === 9 && hp <= HP.danger ? 8 : levelTarget(sc);
  const cost = levelCost(sc);
  const i = stageIdx(sc.stage);
  const canLevel = sc.level < 10 && gold >= cost;
  const weak = sc.board === 'weak';
  const strong = sc.board === 'strong';
  const why = [];
  let best;
  let alt = [];
  let rule;

  if (hp <= HP.critical) {
    rule = 'hp-critical';
    best = 'roll';
    why.push(`Team HP is ${hp}: one or two losses and you're both out.`);
    if (sc.level < target && gold >= cost + 20) {
      alt = ['level'];
      why.push(`You're below the level ${target} timing with gold to spare, so leveling first and rolling the rest is also fine.`);
    }
    why.push(`${gold} gold earns at most ${interestOf(gold)} interest; it's worth more as upgrades this turn.`);
  } else if (sc.level < target && canLevel) {
    rule = 'level-timing';
    best = 'level';
    why.push(`It's ${sc.stage} and you're level ${sc.level}; the ${sc.line === 'reroll' && !sc.rerollDone ? `reroll level for this line is ${target}` : `standard timing is level ${target}`}.`);
    why.push(`Leveling costs ${cost} of your ${gold} gold${gold - cost >= 10 ? `, leaving ${gold - cost}` : ''}.`);
    if (hp <= HP.danger || weak) {
      alt = ['roll'];
      why.push('Your board is under pressure, so roll the leftovers after leveling.');
    }
  } else if (sc.line === 'reroll' && !sc.rerollDone && sc.level >= target) {
    rule = 'slow-roll';
    if (gold > 50) {
      best = 'roll';
      why.push(`You're at your reroll level (${sc.level}) with ${gold} gold: roll the ${gold - 50} above 50 and keep full interest.`);
    } else if (hp <= HP.danger) {
      best = 'roll';
      why.push(`Team HP is ${hp}: stop slow rolling and roll deeper to hit your 3-stars.`);
    } else {
      best = 'save';
      why.push(`Healthy at ${hp} HP with ${gold} gold: save${nextBreakpoint(gold) ? ` to ${nextBreakpoint(gold)}` : ''} and slow roll above 50.`);
    }
  } else if (sc.line !== 'reroll' && i >= 41 && i <= 42 && sc.level >= 8 && !sc.rolledDown) {
    rule = 'rolldown-spot';
    if (strong && hp > HP.rolldownHealthy) {
      best = 'save';
      alt = gold >= 50 ? ['roll'] : [];
      why.push(`You're healthy (${hp} HP) and already winning: keep econ and roll for upgrades later or push 9.`);
    } else {
      best = 'roll';
      why.push(`Level 8 at ${sc.stage} is the standard roll-down for 4-cost carries${hp <= HP.rolldownHealthy ? `, and at ${hp} HP you can't afford to wait` : ' and your board isn\'t winning yet'}.`);
    }
  } else if (hp <= HP.danger && weak && i >= 32) {
    rule = 'stabilize';
    best = 'roll';
    why.push(`Team HP is ${hp} and your board is losing.`);
    why.push(`Each loss now costs more than the ${interestOf(gold)} interest you'd keep.`);
  } else if (sc.partner?.state === 'rolling' && hp >= HP.stagger) {
    rule = 'stagger';
    best = gold >= 50 && canLevel ? 'level' : 'save';
    alt = best === 'level' ? ['save'] : (freeLevel(gold, cost) && sc.level < 9 ? ['level'] : []);
    why.push(`Your partner is rolling down this turn and the team is at ${hp} HP.`);
    why.push(`Rolling at the same time contests the shared pool and leaves you both broke; build your gold${nextBreakpoint(gold) ? ` toward ${nextBreakpoint(gold)}` : ''} instead.`);
  } else if (gold >= 50) {
    rule = 'over-50';
    if (sc.line !== 'reroll' && sc.level < 9 && canLevel && gold - cost >= 0) {
      best = 'level';
      alt = ['roll'];
      why.push(`${gold} gold is ${gold - 50} past the interest cap. Push a level with the surplus.`);
    } else {
      best = 'roll';
      why.push(`${gold} gold is ${gold - 50} past the interest cap and you're at your level cap for this line: roll the surplus.`);
    }
  } else {
    rule = 'interest';
    best = 'save';
    const nb = nextBreakpoint(gold);
    why.push(`Team HP is healthy enough (${hp}) and it's not a level timing for you at ${sc.stage}.`);
    if (nb) why.push(`${gold} gold earns ${interestOf(gold)} interest; ${nb - gold} more reaches ${nb} for ${interestOf(nb)}.`);
    const lossStreak = /^loss/i.test(sc.streak || '');
    if (sc.level < 9 && freeLevel(gold, cost) && sc.level < target + 1 && !lossStreak) {
      alt = ['level'];
      why.push(`Leveling for ${cost} keeps you at ${breakpointFloor(gold)}+, so it's a free level.`);
    }
  }

  if (sc.streak) why.push(streakNote(sc.streak, best));

  const send = expectedSend(sc);
  let sendWhy = null;
  if (send != null) {
    const u = sc.spare.unit;
    if (send) sendWhy = `Send ${u}: your partner needs it and you aren't playing it.`;
    else if (sc.spare.youUse) sendWhy = `Keep ${u}: it's part of your own board.`;
    else sendWhy = `Keep ${u} or sell it: your partner doesn't need it.`;
  }
  return { best, alt, rule, why, send, sendWhy, target, cost };
}

function streakNote(streak, best) {
  const m = /^(win|loss)\s*(\d+)$/i.exec(streak);
  if (!m) return `Streak: ${streak}.`;
  const n = Number(m[2]);
  const kind = m[1].toLowerCase();
  if (kind === 'loss' && best === 'save') return `You're on a ${n}-loss streak; saving keeps the streak gold coming.`;
  if (kind === 'win' && best !== 'save') return `Spending protects your ${n}-win streak.`;
  return `You're on a ${n}-${kind === 'win' ? 'win' : 'loss'} streak.`;
}

// Scoring: 10 for the best action, 5 for an acceptable alternative, 0 otherwise;
// +3 for the right send decision when the scenario has a spare unit.
export const POINTS = { best: 10, ok: 5, miss: 0, send: 3 };
export function scoreAnswer(sc, answer, ev = evaluate(sc)) {
  const verdict = answer.action === ev.best ? 'best' : ev.alt.includes(answer.action) ? 'ok' : 'miss';
  let points = POINTS[verdict];
  let sendCorrect = null;
  if (ev.send != null) {
    sendCorrect = Boolean(answer.send) === ev.send;
    if (sendCorrect) points += POINTS.send;
  }
  return { verdict, points, sendCorrect, keepsStreak: verdict === 'best' && sendCorrect !== false };
}

export function nextStats(stats, result) {
  const s = { score: 0, answered: 0, streak: 0, best: 0, ...stats };
  s.score += result.points;
  s.answered += 1;
  s.streak = result.keepsStreak ? s.streak + 1 : 0;
  s.best = Math.max(s.best, s.streak);
  return s;
}

// ---- Scenarios from their own games -------------------------------------
// Post-game data only has the final state of each player, so these are
// reconstructions: the decision point is the start of the stage they went out
// in, with the final level and an estimated HP. Each one says so.

const boardUnits = (units = []) => units.filter((u) => u.name !== '(unassigned)').map(({ name, star, cost, items }) => ({ name, star, cost, items }));

export function scenariosFromGames(data, { max = 10 } = {}) {
  const games = filterGames(data?.games || [], 'doubleup');
  const labels = data?.players || {};
  const spots = [];
  for (const g of games) {
    const slugs = Object.keys(g.players);
    for (const slug of slugs) {
      const p = g.players[slug];
      const st = parseStage(p.stage);
      const o = outcome(g, slug);
      if (!st || p.level == null || o == null || o <= scaleMax(g) / 2) continue;
      const curve = LEVEL_CURVE[st.s] ?? 8;
      const partnerSlug = slugs.find((s) => s !== slug);
      const q = partnerSlug ? g.players[partnerSlug] : null;
      const partnerOutlived = q && q.timeEliminated != null && p.timeEliminated != null && q.timeEliminated > p.timeEliminated;
      const name = labels[slug]?.label || slug;
      const partner = q ? { name: labels[partnerSlug]?.label || partnerSlug, level: q.level, state: partnerOutlived ? 'stable' : 'bleeding', note: partnerOutlived ? 'Outlasted you this game' : 'Went out first' } : null;
      const date = g.datetime ? new Date(g.datetime).toISOString().slice(0, 10) : 'unknown date';
      const base = {
        source: 'history', gameId: g.id, player: slug, line: 'standard', board: 'weak',
        units: boardUnits(p.units), boardNote: 'Final board from match history', partner, phase: st.s >= 5 ? 'late' : st.s >= 3 ? 'mid' : 'early',
      };
      if (p.level < curve && st.s >= 3) {
        const gold = Math.max(p.goldLeft ?? 0, 30);
        spots.push({
          ...base,
          id: `hist-${g.id}-${slug}-level`,
          weight: (o / scaleMax(g)) * 10 + (curve - p.level) * 3,
          title: `${name} went out at ${p.stage} on level ${p.level}`,
          stage: `${st.s}-1`, teamHp: 32, gold, level: p.level,
          origin: `Rebuilt from ${name}'s game on ${date} (team ${o}/${scaleMax(g)}): eliminated at ${p.stage} on level ${p.level} with ${p.goldLeft ?? '?'} gold left. Team HP and gold at ${st.s}-1 are estimates.`,
        });
      }
      if ((p.goldLeft ?? 0) >= 15) {
        spots.push({
          ...base,
          id: `hist-${g.id}-${slug}-gold`,
          weight: (o / scaleMax(g)) * 10 + p.goldLeft / 5,
          title: `${name} went out with ${p.goldLeft} gold unspent`,
          stage: p.stage, teamHp: 14, gold: p.goldLeft, level: p.level,
          origin: `Rebuilt from ${name}'s game on ${date} (team ${o}/${scaleMax(g)}): eliminated at ${p.stage} holding ${p.goldLeft} gold. Team HP before the last fight is an estimate.`,
        });
      }
    }
  }
  // Worst first within each kind, alternating kinds so one doesn't crowd out the other.
  const byKind = (k) => spots.filter((x) => x.id.endsWith(k)).sort((a, b) => b.weight - a.weight);
  const lv = byKind('-level');
  const gd = byKind('-gold');
  const out = [];
  while (out.length < max && (lv.length || gd.length)) {
    if (lv.length) out.push(lv.shift());
    if (gd.length && out.length < max) out.push(gd.shift());
  }
  return out;
}

// ---- Page -----------------------------------------------------------------

const STORE_KEY = 'tactics.trainer.v1';
function loadStats() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}
function saveStats(s) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch { /* private mode: keep in memory */ }
}


function shuffle(xs) {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function boot() {
  const $ = (s) => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  const state = { all: [], deck: [], pos: 0, filter: 'all', send: false, answered: null, stats: loadStats(), historyNote: '' };

  let core = [];
  try {
    core = (await (await fetch('data/scenarios.json')).json()).scenarios.map((s) => ({ ...s, source: 'core' }));
  } catch { $('#banner').innerHTML = '<div class="banner">Could not load data/scenarios.json.</div>'; }

  let hist = [];
  try {
    const useSample = params.has('sample');
    let data = null;
    if (!useSample) {
      const r = await fetch('data/games.json', { cache: 'no-cache' });
      if (r.ok) data = await r.json();
    }
    if (useSample || !data?.games?.length) {
      if (useSample) {
        data = await (await fetch('data/sample-games.json')).json();
        state.historyNote = 'Using invented sample games (?sample).';
      } else {
        state.historyNote = 'No games ingested yet, so there are no scenarios from your own games. Add ?sample to preview them with invented games.';
      }
    }
    hist = scenariosFromGames(data || {});
  } catch { state.historyNote = 'Could not load your games.'; }

  state.all = [...core, ...hist];

  const filters = [['all', 'All'], ['core', 'Core set'], ['history', 'From your games'], ['early', 'Early'], ['mid', 'Mid'], ['late', 'Late']];
  const pick = (f) => state.all.filter((s) => f === 'all' || s.source === f || s.phase === f);
  function seg() {
    $('#filter').innerHTML = filters.map(([k, l]) => `<button type="button" data-k="${k}" aria-pressed="${k === state.filter}">${l} <span class="muted">${pick(k).length}</span></button>`).join('');
  }
  $('#filter').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.filter = b.dataset.k;
    newDeck();
  };

  function newDeck() {
    state.deck = shuffle(pick(state.filter));
    state.pos = 0;
    seg();
    show();
  }

  function renderStats() {
    const s = { score: 0, answered: 0, streak: 0, best: 0, ...state.stats };
    $('#stats').innerHTML = [
      ['Score', s.score], ['Answered', s.answered], ['Streak', s.streak], ['Best streak', s.best],
    ].map(([k, v]) => tile(k, v)).join('');
  }

  function partnerHtml(p) {
    if (!p) return '<p class="muted">No partner info.</p>';
    return `<dl class="kv">
      ${p.level != null ? `<dt>Level</dt><dd>${p.level}</dd>` : ''}
      ${p.gold != null ? `<dt>Gold</dt><dd>${p.gold}</dd>` : ''}
      <dt>State</dt><dd>${esc(p.note || p.state || '—')}</dd>
    </dl>`;
  }

  const tile = (k, v, d = '') => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div>${d ? `<div class="d">${d}</div>` : ''}</div>`;

  function renderSend() {
    $('#send').setAttribute('aria-pressed', String(state.send));
    $('#send .v').textContent = state.send ? 'Send ✓' : 'Send';
    $('#send .d').textContent = state.send ? 'Sending the spare to your partner' : 'Keeping the spare';
  }

  function show() {
    const sc = state.deck[state.pos];
    state.send = false;
    state.answered = null;
    renderStats();
    $('#feedback').innerHTML = '';
    $('#feedback').hidden = true;
    $('#next-row').hidden = true;
    $('#history-note').textContent = state.filter === 'history' || state.filter === 'all' ? state.historyNote : '';
    if (!sc) {
      $('#scenario').innerHTML = `<p class="muted">${state.deck.length ? 'Deck done. Pick a set above to shuffle again.' : 'No scenarios in this set.'}</p>`;
      $('#actions').hidden = true;
      return;
    }
    $('#actions').hidden = false;
    const src = sc.source === 'core' ? 'Core set' : 'From your games';
    const lineText = sc.line === 'reroll' ? `Reroll (level ${sc.rerollLevel}${sc.rerollDone ? ', 3-stars hit' : ''})` : 'Standard';
    $('#scenario').innerHTML = `
      <p class="chips"><strong>${src}</strong> · ${state.pos + 1} / ${state.deck.length} · ${esc(sc.phase)} game</p>
      <h3>${esc(sc.title)}</h3>
      ${sc.origin ? `<p class="team-note">${esc(sc.origin)}</p>` : ''}
      <div class="tiles">
        ${tile('Stage', esc(sc.stage))}
        ${tile('Team HP', teamHp(sc), 'shared with your partner')}
        ${tile('Your gold', sc.gold, `${interestOf(sc.gold)} interest`)}
        ${tile('Level', sc.level, `next costs ${levelCost(sc)}${sc.levelCost == null ? ' (approx.)' : ''}`)}
      </div>
      <div class="detail-grid">
        <div class="pc-nat"><h4>Your board</h4>
          ${boardHtml(sc.units || [])}
          <p class="chips">Board: ${esc(sc.board)} · Line: ${esc(lineText)}${sc.streak ? ` · Streak: ${esc(sc.streak)}` : ''}${sc.boardNote ? ` · ${esc(sc.boardNote)}` : ''}</p>
        </div>
        <div class="pc-allison"><h4>Partner${sc.partner?.name ? `: ${esc(sc.partner.name)}` : ''}</h4>${partnerHtml(sc.partner)}</div>
      </div>
      ${sc.spare ? `<p class="banner">Spare on your bench: <strong>${esc(sc.spare.unit)}</strong>${sc.spare.note ? `. ${esc(sc.spare.note)}` : ''}</p>` : ''}`;
    $('#send').hidden = !sc.spare;
    renderSend();
  }

  function answer(action) {
    const sc = state.deck[state.pos];
    if (!sc || state.answered) return;
    const ev = evaluate(sc);
    const res = scoreAnswer(sc, { action, send: state.send }, ev);
    state.answered = res;
    state.stats = nextStats(state.stats, res);
    saveStats(state.stats);
    renderStats();
    $('#actions').hidden = true;
    const head = { best: 'Best play', ok: 'Acceptable', miss: 'Not this time' }[res.verdict];
    const alts = ev.alt.length ? ` (also fine: ${ev.alt.map((a) => ACTION_LABEL[a]).join(', ')})` : '';
    const r = RULES[ev.rule];
    const li = (tag, body, warn = false) => `<li${warn ? ' class="warn"' : ''}><span class="tag">${tag}</span>${body}</li>`;
    $('#feedback').innerHTML = `<ul class="habits">
      ${li(head, `+${res.points}. You chose <strong>${ACTION_LABEL[action]}</strong>${state.send ? ' + send' : ''}. Best: <strong>${ACTION_LABEL[ev.best]}</strong>${alts}.<div class="ev">${ev.why.map(esc).join(' ')}</div>`, res.verdict === 'miss')}
      ${ev.send == null ? '' : li(res.sendCorrect ? 'Send ✓' : 'Send ✗', esc(ev.sendWhy), !res.sendCorrect)}
      ${li('Rule', `<strong>${esc(r.name)}</strong><div class="ev">${esc(r.rule)}</div>`)}
      ${ev.send != null ? li('Rule', `<strong>${esc(RULES.send.name)}</strong><div class="ev">${esc(RULES.send.rule)}</div>`) : ''}
    </ul>`;
    $('#feedback').hidden = false;
    $('#next-row').hidden = false;
    $('#next').focus();
  }

  function next() {
    if (!state.answered) return;
    state.pos += 1;
    show();
    $('#actions button[data-a]')?.focus();
  }

  function toggleSend() {
    const sc = state.deck[state.pos];
    if (!sc?.spare || state.answered) return;
    state.send = !state.send;
    renderSend();
  }

  $('#actions').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.a) answer(b.dataset.a);
    else if (b.id === 'send') toggleSend();
  };
  $('#next').onclick = next;
  $('#reset').onclick = () => {
    state.stats = {};
    saveStats(state.stats);
    renderStats();
  };
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest?.('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if (k === 'r' || k === '1') answer('roll');
    else if (k === 'l' || k === '2') answer('level');
    else if (k === 's' || k === '3') answer('save');
    else if (k === 'p') toggleSend();
    else if ((k === 'n' || k === 'enter') && state.answered && e.target.id !== 'next') next();
    else return;
    e.preventDefault();
  });

  newDeck();
}

if (typeof document !== 'undefined') boot();
