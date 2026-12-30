/**
 * Classic 15x15 Ludo Arena board game engine & warm painted wood UI.
 * Supports 2–4P multiplayer & Solo vs Bots with safe star tiles, captures,
 * bonus rolls (6 / capture / home), triple-6 forfeit, and animated wooden die.
 */
import { soundFX } from '../core/audio.js';
import { showToast } from '../core/utils.js';
import { broadcastToGuests, netState, sendToHost } from '../core/network.js';

const COLOR_HEX = {
  red: '#cf2c24',
  green: '#179148',
  yellow: '#e6b115',
  blue: '#2464d9'
};

// Classic 52-tile outer loop in 15x15 (row, col), 0-indexed.
// Index 0 = Red start (6,1), clockwise around cross track.
const OUTER_TRACK = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
  [0, 7],
  [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
  [7, 14],
  [8, 14], [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8],
  [14, 7],
  [14, 6], [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  [7, 0],
  [6, 0]
];

const START_OFFSET = { red: 0, green: 13, yellow: 26, blue: 39 };
const SAFE_INDICES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

const HOME_LANES = {
  red: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  green: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  yellow: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
  blue: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]]
};

const YARD_SLOTS = {
  red: [[1.5, 1.5], [1.5, 3.5], [3.5, 1.5], [3.5, 3.5]],
  green: [[1.5, 10.5], [1.5, 12.5], [3.5, 10.5], [3.5, 12.5]],
  yellow: [[10.5, 10.5], [10.5, 12.5], [12.5, 10.5], [12.5, 12.5]],
  blue: [[10.5, 1.5], [10.5, 3.5], [12.5, 1.5], [12.5, 3.5]]
};

const FINISH_CENTER = {
  red: [7, 6.2],
  green: [6.2, 7],
  yellow: [7, 7.8],
  blue: [7.8, 7]
};

const PIP_LAYOUTS = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[28, 28], [50, 50], [72, 72]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
  6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]]
};

const ludoHost = {
  players: [],
  currentTurnIndex: 0,
  diceValue: null,
  phase: 'roll', // 'roll' | 'move' | 'game_over'
  sixStreak: 0,
  rollSeq: 0,
  winnerId: null,
  lastLog: 'Ludo Arena ready! Roll the wooden die.'
};

let ludoClientView = null;
let ludoBotTimer = null;
let ludoAutoPassTimer = null;
let boardBuilt = false;

export function ludoCleanupTimers() {
  if (ludoBotTimer) { clearTimeout(ludoBotTimer); ludoBotTimer = null; }
  if (ludoAutoPassTimer) { clearTimeout(ludoAutoPassTimer); ludoAutoPassTimer = null; }
}

export function ludoResetClientView() {
  ludoCleanupTimers();
  ludoClientView = null;
}

function colorsForCount(count) {
  if (count === 2) return ['red', 'yellow'];
  if (count === 3) return ['red', 'green', 'yellow'];
  return ['red', 'green', 'yellow', 'blue'];
}

function pawnGlobalTrack(color, pos) {
  if (pos < 0 || pos > 50) return -1;
  return (START_OFFSET[color] + pos) % 52;
}

function pawnCoords(color, pos, pawnIdx) {
  if (pos === -1) return YARD_SLOTS[color][pawnIdx];
  if (pos >= 0 && pos <= 50) return OUTER_TRACK[pawnGlobalTrack(color, pos)];
  if (pos >= 51 && pos <= 55) return HOME_LANES[color][pos - 51];
  const base = FINISH_CENTER[color];
  return [base[0] + (pawnIdx % 2 - 0.5) * 0.25, base[1] + (Math.floor(pawnIdx / 2) - 0.5) * 0.25];
}

function getMovablePawnIndices(player, roll) {
  const movable = [];
  if (!roll || !player) return movable;
  player.pawns.forEach((pos, idx) => {
    if (pos === -1 && roll === 6) movable.push(idx);
    else if (pos >= 0 && pos < 56 && pos + roll <= 56) movable.push(idx);
  });
  return movable;
}

export function ludoInitMatch(playerList, resetWins = true) {
  netState.activeGame = 'ludo';
  ludoCleanupTimers();
  ludoClientView = null;

  const prevWins = {};
  if (!resetWins) ludoHost.players.forEach((p) => { prevWins[p.id] = p.wins || 0; });
  const assignedColors = colorsForCount(playerList.length);

  ludoHost.players = playerList.map((p, idx) => ({
    id: p.id,
    name: p.name,
    isBot: !!p.isBot,
    color: assignedColors[idx] || 'blue',
    wins: prevWins[p.id] || 0,
    pawns: [-1, -1, -1, -1]
  }));

  ludoHost.currentTurnIndex = 0;
  ludoHost.diceValue = null;
  ludoHost.phase = 'roll';
  ludoHost.sixStreak = 0;
  ludoHost.rollSeq = 0;
  ludoHost.winnerId = null;
  const first = ludoHost.players[0];
  ludoHost.lastLog = first.name === 'You'
    ? `You (${first.color.toUpperCase()}) roll first!`
    : `${first.name} (${first.color.toUpperCase()}) rolls first!`;

  ludoBroadcastState();
  ludoScheduleBot();
}

function advanceTurn() {
  ludoHost.currentTurnIndex = (ludoHost.currentTurnIndex + 1) % ludoHost.players.length;
  ludoHost.diceValue = null;
  ludoHost.phase = 'roll';
  ludoHost.sixStreak = 0;
}

export function ludoProcessAction(playerId, action) {
  if (action.type === 'NEXT_ROUND' && playerId === 'p1') {
    ludoInitMatch(ludoHost.players, false);
    return;
  }
  if (ludoHost.phase === 'game_over') return;
  const pIdx = ludoHost.players.findIndex((p) => p.id === playerId);
  if (pIdx !== ludoHost.currentTurnIndex) return;
  const player = ludoHost.players[pIdx];

  if (action.type === 'ROLL' && ludoHost.phase === 'roll') {
    const roll = 1 + Math.floor(Math.random() * 6);
    ludoHost.diceValue = roll;
    ludoHost.rollSeq += 1;

    if (roll === 6) ludoHost.sixStreak += 1;
    else ludoHost.sixStreak = 0;

    if (ludoHost.sixStreak >= 3) {
      ludoHost.lastLog = `${player.name} rolled three 6s in a row — turn forfeited!`;
      ludoHost.phase = 'move';
      ludoBroadcastState();
      ludoAutoPassTimer = setTimeout(() => {
        if (netState.activeGame !== 'ludo' || ludoHost.phase === 'game_over') return;
        advanceTurn();
        const nextP = ludoHost.players[ludoHost.currentTurnIndex];
        ludoHost.lastLog = `${nextP.name === 'You' ? 'Your' : `${nextP.name}'s`} turn to roll.`;
        ludoBroadcastState();
        ludoScheduleBot();
      }, 950);
      return;
    }

    const movable = getMovablePawnIndices(player, roll);
    if (movable.length === 0) {
      ludoHost.lastLog = `${player.name} rolled ${roll} — no legal moves.`;
      ludoHost.phase = 'move';
      ludoBroadcastState();
      ludoAutoPassTimer = setTimeout(() => {
        if (netState.activeGame !== 'ludo' || ludoHost.phase === 'game_over') return;
        advanceTurn();
        const nextP = ludoHost.players[ludoHost.currentTurnIndex];
        ludoHost.lastLog = `${nextP.name === 'You' ? 'Your' : `${nextP.name}'s`} turn to roll.`;
        ludoBroadcastState();
        ludoScheduleBot();
      }, 850);
      return;
    }

    ludoHost.phase = 'move';
    ludoHost.lastLog = `${player.name} rolled a ${roll}! Choose a pawn to move.`;
    ludoBroadcastState();
    if (player.isBot) ludoScheduleBot();
    return;
  }

  if (action.type === 'MOVE_PAWN' && ludoHost.phase === 'move') {
    const idx = Number(action.pawnIndex);
    const movable = getMovablePawnIndices(player, ludoHost.diceValue);
    if (!movable.includes(idx)) return;

    const oldPos = player.pawns[idx];
    const roll = ludoHost.diceValue;
    const newPos = oldPos === -1 ? 0 : oldPos + roll;
    player.pawns[idx] = newPos;

    let captured = false;
    const reachedHome = newPos === 56;
    if (newPos >= 0 && newPos <= 50) {
      const targetGlobal = pawnGlobalTrack(player.color, newPos);
      if (!SAFE_INDICES.has(targetGlobal)) {
        ludoHost.players.forEach((other) => {
          if (other.id === player.id) return;
          other.pawns.forEach((oPos, oi) => {
            if (oPos >= 0 && oPos <= 50 && pawnGlobalTrack(other.color, oPos) === targetGlobal) {
              other.pawns[oi] = -1;
              captured = true;
            }
          });
        });
      }
    }

    // Win check: all 4 pawns at Home (56)
    if (player.pawns.every((pos) => pos === 56)) {
      player.wins = (player.wins || 0) + 1;
      ludoHost.winnerId = player.id;
      ludoHost.phase = 'game_over';
      ludoHost.lastLog = `${player.name} brought all 4 pawns HOME and won Ludo!`;
      ludoBroadcastState();
      return;
    }

    const bonusRoll = roll === 6 || captured || reachedHome;
    if (bonusRoll) {
      ludoHost.phase = 'roll';
      ludoHost.lastLog = captured
        ? `${player.name} captured a rival pawn — BONUS roll!`
        : reachedHome
          ? `${player.name} brought a pawn HOME — BONUS roll!`
          : `${player.name} rolled 6 — BONUS roll!`;
    } else {
      advanceTurn();
      const nextP = ludoHost.players[ludoHost.currentTurnIndex];
      ludoHost.lastLog = `${player.name} moved pawn. ${nextP.name === 'You' ? 'Your' : `${nextP.name}'s`} turn!`;
    }
    ludoBroadcastState();
    ludoScheduleBot();
  }
}

function ludoScheduleBot() {
  if (ludoBotTimer) { clearTimeout(ludoBotTimer); ludoBotTimer = null; }
  if (netState.activeGame !== 'ludo' || ludoHost.phase === 'game_over') return;
  const bot = ludoHost.players[ludoHost.currentTurnIndex];
  if (!bot || !bot.isBot) return;

  ludoBotTimer = setTimeout(() => {
    if (netState.activeGame !== 'ludo' || ludoHost.phase === 'game_over') return;
    const active = ludoHost.players[ludoHost.currentTurnIndex];
    if (!active || !active.isBot) return;

    if (ludoHost.phase === 'roll') {
      ludoProcessAction(active.id, { type: 'ROLL' });
    } else if (ludoHost.phase === 'move') {
      const movable = getMovablePawnIndices(active, ludoHost.diceValue);
      if (movable.length === 0) return;
      // Score each legal move: Home > Capture > Exit yard > Lead pawn
      let bestIdx = movable[0];
      let bestScore = -1;
      movable.forEach((idx) => {
        const pos = active.pawns[idx];
        const next = pos === -1 ? 0 : pos + ludoHost.diceValue;
        let score = next;
        if (next === 56) score += 1000;
        if (pos === -1) score += 120;
        if (next >= 0 && next <= 50) {
          const g = pawnGlobalTrack(active.color, next);
          if (!SAFE_INDICES.has(g)) {
            const hits = ludoHost.players.some((o) =>
              o.id !== active.id && o.pawns.some((op) => op >= 0 && op <= 50 && pawnGlobalTrack(o.color, op) === g)
            );
            if (hits) score += 500;
          }
        }
        if (score > bestScore) { bestScore = score; bestIdx = idx; }
      });
      ludoProcessAction(active.id, { type: 'MOVE_PAWN', pawnIndex: bestIdx });
    }
  }, 780);
}

function ludoBuildFilteredState(recipientId) {
  const active = ludoHost.players[ludoHost.currentTurnIndex];
  return {
    type: 'LUDO_STATE',
    yourPlayerId: recipientId,
    phase: ludoHost.phase,
    diceValue: ludoHost.diceValue,
    rollSeq: ludoHost.rollSeq,
    currentTurnPlayerId: active ? active.id : null,
    winnerId: ludoHost.winnerId,
    lastLog: ludoHost.lastLog,
    playersSummary: ludoHost.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      wins: p.wins || 0,
      pawns: [...p.pawns],
      homeCount: p.pawns.filter((v) => v === 56).length
    }))
  };
}

function ludoBroadcastState() {
  ludoApplyClientState(ludoBuildFilteredState('p1'));
  broadcastToGuests((pid) => ludoBuildFilteredState(pid));
}

export function ludoDispatchAction(action) {
  if (netState.mode === 'guest') sendToHost({ type: 'LUDO_ACTION', action });
  else ludoProcessAction('p1', action);
}

function buildLudoBoardDom() {
  if (boardBuilt) return;
  const grid = document.getElementById('ludo-board-grid');
  if (!grid) return;
  grid.innerHTML = '';

  const cellColors = {};
  HOME_LANES.red.forEach(([r, c]) => { cellColors[`${r},${c}`] = 'lane-red'; });
  HOME_LANES.green.forEach(([r, c]) => { cellColors[`${r},${c}`] = 'lane-green'; });
  HOME_LANES.yellow.forEach(([r, c]) => { cellColors[`${r},${c}`] = 'lane-yellow'; });
  HOME_LANES.blue.forEach(([r, c]) => { cellColors[`${r},${c}`] = 'lane-blue'; });
  cellColors['6,1'] = 'lane-red';
  cellColors['1,8'] = 'lane-green';
  cellColors['8,13'] = 'lane-yellow';
  cellColors['13,6'] = 'lane-blue';

  const safeCoords = new Set([...SAFE_INDICES].map((idx) => `${OUTER_TRACK[idx][0]},${OUTER_TRACK[idx][1]}`));

  for (let r = 0; r < 15; r++) {
    for (let c = 0; c < 15; c++) {
      const cell = document.createElement('div');
      const key = `${r},${c}`;
      const isYard = (r < 6 && c < 6) || (r < 6 && c > 8) || (r > 8 && c > 8) || (r > 8 && c < 6);
      const isCenter = r >= 6 && r <= 8 && c >= 6 && c <= 8;
      if (isYard || isCenter) {
        cell.className = 'ludo-cell is-hidden-cell';
      } else {
        cell.className = `ludo-cell ${cellColors[key] || ''}`;
        if (safeCoords.has(key)) {
          cell.innerHTML = '<span class="ludo-star">★</span>';
        }
      }
      grid.appendChild(cell);
    }
  }
  boardBuilt = true;
}

function renderDieSvg(val) {
  const dots = PIP_LAYOUTS[val || 1] || PIP_LAYOUTS[1];
  return `
    <svg viewBox="0 0 100 100" class="w-full h-full">
      ${dots.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="9.5" fill="#3b1e0d"/>`).join('')}
    </svg>
  `;
}

export function ludoApplyClientState(state) {
  buildLudoBoardDom();
  const prev = ludoClientView;
  ludoClientView = state;

  if (!prev || prev.rollSeq !== state.rollSeq) {
    if (prev && state.rollSeq > prev.rollSeq) {
      soundFX.diceRoll();
      const dieEl = document.getElementById('ludo-die-btn');
      if (dieEl) {
        dieEl.classList.remove('is-rolling');
        void dieEl.offsetWidth;
        dieEl.classList.add('is-rolling');
        setTimeout(() => dieEl.classList.remove('is-rolling'), 420);
      }
    }
  }
  if (state.winnerId && (!prev || prev.winnerId !== state.winnerId)) soundFX.win();

  document.body.classList.add('in-game');
  ['lobby-view', 'ek-game-view', 'uno-game-view', 'unm-game-view', 'coup-game-view', 'll-game-view'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });
  document.getElementById('ludo-game-view').classList.remove('hidden');

  const active = state.playersSummary.find((p) => p.id === state.currentTurnPlayerId);
  const isMyTurn = state.currentTurnPlayerId === state.yourPlayerId && state.phase !== 'game_over';

  document.getElementById('ludo-log-banner').textContent = state.lastLog;
  const ribbon = document.getElementById('ludo-turn-pill');
  if (state.winnerId) {
    const w = state.playersSummary.find((p) => p.id === state.winnerId);
    ribbon.textContent = `${w ? w.name : 'Player'} Wins Ludo!`;
    ribbon.className = 'parchment-ribbon is-my-turn';
  } else if (isMyTurn) {
    ribbon.textContent = state.phase === 'roll' ? 'Your Turn · Roll the Die!' : `Rolled ${state.diceValue} · Move a Pawn`;
    ribbon.className = 'parchment-ribbon is-my-turn';
  } else {
    ribbon.textContent = `${active ? active.name : 'Opponent'}'s Turn`;
    ribbon.className = 'parchment-ribbon';
  }

  // Player roster pills
  const roster = document.getElementById('ludo-roster-bar');
  roster.innerHTML = state.playersSummary.map((p) => {
    const isTurn = p.id === state.currentTurnPlayerId && !state.winnerId;
    return `
      <div class="opp-coaster-pill ${isTurn ? 'bg-[#f4c95d] border-[#6b3b09]' : ''}">
        <span class="w-3 h-3 rounded-full border border-[#3b1e0d] shrink-0" style="background:${COLOR_HEX[p.color]}"></span>
        <span class="truncate">${p.name} · ${p.homeCount}/4</span>
      </div>
    `;
  }).join('');

  // Die button state
  const dieBtn = document.getElementById('ludo-die-btn');
  dieBtn.innerHTML = renderDieSvg(state.diceValue || 6);
  const canRoll = isMyTurn && state.phase === 'roll';
  dieBtn.disabled = !canRoll;
  dieBtn.classList.toggle('is-roll-ready', canRoll);
  document.getElementById('ludo-die-hint').textContent = canRoll
    ? 'Tap to Roll!'
    : state.phase === 'move' && isMyTurn
      ? `Rolled ${state.diceValue}`
      : active ? `${active.name}` : 'Wait';

  // Render pawns on board overlay with smart sub-cell offset when sharing a tile
  const layer = document.getElementById('ludo-pawns-layer');
  const me = state.playersSummary.find((p) => p.id === state.yourPlayerId);
  const movableSet = new Set(isMyTurn && state.phase === 'move' && me ? getMovablePawnIndices(me, state.diceValue) : []);

  const occupancy = {};
  const pawnEntries = [];
  state.playersSummary.forEach((p) => {
    p.pawns.forEach((pos, idx) => {
      const [r, c] = pawnCoords(p.color, pos, idx);
      const bucket = `${r.toFixed(1)},${c.toFixed(1)}`;
      if (!occupancy[bucket]) occupancy[bucket] = [];
      const entry = { p, idx, pos, r, c, bucket };
      occupancy[bucket].push(entry);
      pawnEntries.push(entry);
    });
  });

  layer.innerHTML = '';
  pawnEntries.forEach((entry) => {
    const group = occupancy[entry.bucket];
    const slot = group.indexOf(entry);
    const offsetAngle = (slot / Math.max(1, group.length)) * Math.PI * 2;
    const spread = group.length > 1 ? 0.19 : 0;
    const leftPct = ((entry.c + 0.5 + Math.cos(offsetAngle) * spread) / 15) * 100;
    const topPct = ((entry.r + 0.5 + Math.sin(offsetAngle) * spread) / 15) * 100;
    const canMove = entry.p.id === state.yourPlayerId && movableSet.has(entry.idx);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ludo-pawn ${canMove ? 'is-movable' : ''}`;
    btn.style.left = `${leftPct.toFixed(2)}%`;
    btn.style.top = `${topPct.toFixed(2)}%`;
    btn.style.background = COLOR_HEX[entry.p.color];
    btn.style.zIndex = canMove ? '30' : '15';
    btn.setAttribute('aria-label', `${entry.p.name} pawn ${entry.idx + 1}`);
    btn.disabled = !canMove;
    if (canMove) {
      btn.addEventListener('click', () => {
        ludoDispatchAction({ type: 'MOVE_PAWN', pawnIndex: entry.idx });
      });
    }
    layer.appendChild(btn);
  });

  // Winner Modal
  const winnerModal = document.getElementById('winner-modal');
  if (state.winnerId && netState.activeGame === 'ludo') {
    const w = state.playersSummary.find((p) => p.id === state.winnerId);
    document.getElementById('winner-title').textContent = `${w ? w.name : 'Player'} Wins Ludo!`;
    document.getElementById('winner-subtitle').textContent = 'All 4 pawns safely home!';
    document.getElementById('scoreboard-list').innerHTML = [...state.playersSummary]
      .sort((a, b) => b.wins - a.wins || b.homeCount - a.homeCount)
      .map((p, i) => `
        <div class="flex items-center justify-between py-1.5 border-b border-dashed border-[#c9ac82] last:border-0">
          <span class="font-display font-bold text-[#3b1e0d]">${i + 1}. ${p.name} (${p.color.toUpperCase()})</span>
          <span class="font-display font-bold text-[#14745e]">${p.wins} win${p.wins === 1 ? '' : 's'}</span>
        </div>
      `).join('');
    const playAgainBtn = document.getElementById('btn-play-again');
    const hubBtn = document.getElementById('btn-modal-hub');
    playAgainBtn.disabled = netState.mode === 'guest';
    playAgainBtn.textContent = netState.mode === 'guest' ? 'Waiting for Host...' : 'Play Ludo Again';
    hubBtn.classList.toggle('hidden', netState.mode === 'guest');
    winnerModal.classList.remove('hidden');
  } else if (netState.activeGame === 'ludo') {
    winnerModal.classList.add('hidden');
  }
}

export function initLudoUI({ onReturnHub }) {
  buildLudoBoardDom();
  document.getElementById('btn-ludo-hub').addEventListener('click', () => onReturnHub());
  document.getElementById('ludo-die-btn').addEventListener('click', () => {
    if (!ludoClientView || ludoClientView.currentTurnPlayerId !== ludoClientView.yourPlayerId) {
      showToast('Wait for your turn to roll!', 'warn');
      return;
    }
    if (ludoClientView.phase === 'roll') {
      ludoDispatchAction({ type: 'ROLL' });
    }
  });
}
