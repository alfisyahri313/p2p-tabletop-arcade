/**
 * UNO Classic (House Rules +2/+4 Stacking) engine, 3D cardstock renderer, and client UI.
 */
import { shuffleArray, showToast } from '../core/utils.js';
import { soundFX } from '../core/audio.js';
import {
  animateCardFlight,
  applyHandFanLayout,
  attachCard3DTilt,
  createBackCardClone,
  hashCardPose,
  inFlightDiscardIds,
  markDiscardInFlight,
  renderMiniOpponentFan,
  triggerDeckRiffle,
  updateDeckThickness
} from '../core/fx.js';
import { broadcastToGuests, netState, sendToHost } from '../core/network.js';

export const UNO_COLORS = ['red', 'yellow', 'green', 'blue'];
export const UNO_VALUES = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'skip', 'reverse', 'draw2'];

const UNO_GLOW_HEX = {
  red: '#ef4444',
  yellow: '#eab308',
  green: '#22c55e',
  blue: '#3b82f6'
};

export const unoHost = {
  deck: [],
  discardPile: [],
  players: [],
  currentTurnIndex: 0,
  direction: 1,
  activeColor: 'red',
  drawnCardPendingPlay: null,
  pendingDraw: 0,
  pendingDrawType: null,
  lastLog: 'UNO Classic (House Rules) started!',
  winnerId: null,
  winPoints: 0,
  roundId: 0,
  shuffleSeq: 0
};

let unoClientView = null;
let unoPendingWildCardId = null;

export function unoResetClientView() {
  unoClientView = null;
  unoPendingWildCardId = null;
}

function buildUnoDeck() {
  const deck = [];
  let uid = 1;
  for (const color of UNO_COLORS) {
    deck.push({ id: `u_${uid++}`, color, value: '0' });
    for (let copy = 0; copy < 2; copy++) {
      for (const val of UNO_VALUES.slice(1)) {
        deck.push({ id: `u_${uid++}`, color, value: val });
      }
    }
  }
  for (let i = 0; i < 4; i++) {
    deck.push({ id: `u_${uid++}`, color: 'wild', value: 'wild' });
    deck.push({ id: `u_${uid++}`, color: 'wild', value: 'wild4' });
  }
  return shuffleArray(deck);
}

function unoDrawFromDeck(count = 1) {
  const drawn = [];
  for (let i = 0; i < count; i++) {
    if (unoHost.deck.length === 0) {
      if (unoHost.discardPile.length <= 1) break;
      const top = unoHost.discardPile.pop();
      unoHost.deck = shuffleArray(unoHost.discardPile);
      unoHost.discardPile = [top];
      unoHost.shuffleSeq += 1;
    }
    if (unoHost.deck.length > 0) drawn.push(unoHost.deck.pop());
  }
  return drawn;
}

export function unoInitMatch(playerList, resetScores = true) {
  netState.activeGame = 'uno';
  unoResetClientView();

  unoHost.roundId += 1;
  unoHost.deck = buildUnoDeck();
  unoHost.discardPile = [];
  unoHost.direction = 1;
  unoHost.currentTurnIndex = 0;
  unoHost.drawnCardPendingPlay = null;
  unoHost.pendingDraw = 0;
  unoHost.pendingDrawType = null;
  unoHost.winnerId = null;
  unoHost.winPoints = 0;

  if (resetScores) {
    unoHost.players = playerList.map((p) => ({
      id: p.id,
      name: p.name,
      isBot: !!p.isBot,
      hand: [],
      score: 0,
      calledUno: false
    }));
  } else {
    unoHost.players.forEach((p) => {
      p.hand = [];
      p.calledUno = false;
    });
  }

  for (const p of unoHost.players) {
    p.hand = unoDrawFromDeck(7);
  }

  let starter = unoDrawFromDeck(1)[0];
  while (starter && starter.value === 'wild4') {
    unoHost.deck.unshift(starter);
    starter = unoDrawFromDeck(1)[0];
  }
  unoHost.discardPile.push(starter);
  unoHost.activeColor = starter.color === 'wild' ? UNO_COLORS[Math.floor(Math.random() * 4)] : starter.color;
  unoHost.lastLog = `Starter card: ${unoFormatCardName(starter)}. ${unoHost.players[0].name === 'You' ? 'Your' : `${unoHost.players[0].name}'s`} turn!`;

  if (starter.value === 'reverse') {
    unoHost.direction = -1;
  } else if (starter.value === 'skip') {
    unoAdvanceTurn(1);
  } else if (starter.value === 'draw2') {
    unoHost.pendingDraw = 2;
    unoHost.pendingDrawType = 'draw2';
    unoHost.lastLog = `Starter is +2! ${unoHost.players[0].name} must stack +2/+4 or draw 2!`;
  }

  unoBroadcastState();
  unoScheduleBotIfNeeded();
}

function unoAdvanceTurn(steps = 1) {
  const n = unoHost.players.length;
  unoHost.currentTurnIndex = ((unoHost.currentTurnIndex + steps * unoHost.direction) % n + n) % n;
  unoHost.drawnCardPendingPlay = null;
}

function unoIsCardPlayable(card, topDiscard, activeColor, pendingDraw = 0, pendingDrawType = null) {
  if (!card || !topDiscard) return false;

  if (pendingDraw > 0) {
    if (pendingDrawType === 'draw2') {
      return card.value === 'draw2' || card.value === 'wild4';
    }
    if (pendingDrawType === 'wild4') {
      return card.value === 'wild4';
    }
    return false;
  }

  if (card.color === 'wild') return true;
  if (card.color === activeColor) return true;
  if (card.value === topDiscard.value) return true;
  return false;
}

function unoCalcPoints(hand) {
  return hand.reduce((sum, c) => {
    if (c.color === 'wild') return sum + 50;
    if (['skip', 'reverse', 'draw2'].includes(c.value)) return sum + 20;
    return sum + parseInt(c.value, 10);
  }, 0);
}

export function unoProcessAction(playerId, action) {
  if (unoHost.winnerId && action.type !== 'NEXT_ROUND') return;
  const playerIdx = unoHost.players.findIndex((p) => p.id === playerId);
  if (playerIdx === -1) return;
  const player = unoHost.players[playerIdx];

  if (action.type === 'CALL_UNO') {
    if (player.hand.length <= 2) {
      player.calledUno = true;
      unoHost.lastLog = `🔥 ${player.name} shouted UNO!`;
    } else {
      const uncaught = unoHost.players.find((p) => p.id !== playerId && p.hand.length === 1 && !p.calledUno);
      if (uncaught) {
        uncaught.hand.push(...unoDrawFromDeck(2));
        unoHost.lastLog = `🚨 ${player.name} caught ${uncaught.name} without UNO! (+2 cards)`;
      } else {
        unoHost.lastLog = `${player.name} pressed UNO!`;
      }
    }
    unoBroadcastState();
    return;
  }

  if (action.type === 'NEXT_ROUND' && playerId === 'p1') {
    unoInitMatch(unoHost.players, false);
    return;
  }

  if (playerIdx !== unoHost.currentTurnIndex) return;
  const topDiscard = unoHost.discardPile[unoHost.discardPile.length - 1];

  if (action.type === 'ACCEPT_PENALTY' || (action.type === 'DRAW_CARD' && unoHost.pendingDraw > 0)) {
    if (unoHost.pendingDraw <= 0) return;
    const penaltyAmount = unoHost.pendingDraw;
    const drawnCards = unoDrawFromDeck(penaltyAmount);
    player.hand.push(...drawnCards);
    player.calledUno = false;

    unoHost.pendingDraw = 0;
    unoHost.pendingDrawType = null;
    unoHost.lastLog = `💥 ${player.name} accepted the penalty and drew +${drawnCards.length} cards!`;
    unoAdvanceTurn(1);
    unoBroadcastState();
    unoScheduleBotIfNeeded();
    return;
  }

  if (action.type === 'DRAW_CARD') {
    if (unoHost.drawnCardPendingPlay) return;
    const drawn = unoDrawFromDeck(1);
    if (drawn.length === 0) {
      unoAdvanceTurn(1);
      unoBroadcastState();
      unoScheduleBotIfNeeded();
      return;
    }
    const card = drawn[0];
    player.hand.push(card);
    player.calledUno = false;

    if (unoIsCardPlayable(card, topDiscard, unoHost.activeColor, 0, null)) {
      unoHost.drawnCardPendingPlay = card.id;
      unoHost.lastLog = `${player.name} drew a playable card.`;
    } else {
      unoHost.lastLog = `${player.name} drew a card and passed.`;
      unoAdvanceTurn(1);
    }
    unoBroadcastState();
    unoScheduleBotIfNeeded();
    return;
  }

  if (action.type === 'PASS_TURN') {
    if (!unoHost.drawnCardPendingPlay || unoHost.pendingDraw > 0) return;
    unoHost.lastLog = `${player.name} kept card and passed.`;
    unoAdvanceTurn(1);
    unoBroadcastState();
    unoScheduleBotIfNeeded();
    return;
  }

  if (action.type === 'PLAY_CARD') {
    const cardIdx = player.hand.findIndex((c) => c.id === action.cardId);
    if (cardIdx === -1) return;
    const card = player.hand[cardIdx];

    if (unoHost.drawnCardPendingPlay && card.id !== unoHost.drawnCardPendingPlay) return;
    if (!unoIsCardPlayable(card, topDiscard, unoHost.activeColor, unoHost.pendingDraw, unoHost.pendingDrawType)) return;

    player.hand.splice(cardIdx, 1);
    unoHost.discardPile.push(card);
    unoHost.drawnCardPendingPlay = null;
    unoHost.activeColor = card.color === 'wild'
      ? (UNO_COLORS.includes(action.chosenColor) ? action.chosenColor : 'red')
      : card.color;

    if (player.hand.length !== 1) player.calledUno = false;

    if (player.hand.length === 0) {
      let pts = 0;
      unoHost.players.forEach((other) => { if (other.id !== player.id) pts += unoCalcPoints(other.hand); });
      player.score += pts;
      unoHost.pendingDraw = 0;
      unoHost.pendingDrawType = null;
      unoHost.winnerId = player.id;
      unoHost.winPoints = pts;
      unoHost.lastLog = `🏆 ${player.name} won the UNO round (+${pts} pts)!`;
      unoBroadcastState();
      return;
    }

    const n = unoHost.players.length;
    let logMsg = `${player.name} played ${unoFormatCardName(card)}${card.color === 'wild' ? ` (${unoHost.activeColor.toUpperCase()})` : ''}.`;

    if (card.value === 'reverse') {
      if (n === 2) {
        unoAdvanceTurn(2);
      } else {
        unoHost.direction *= -1;
        unoAdvanceTurn(1);
      }
    } else if (card.value === 'skip') {
      unoAdvanceTurn(2);
    } else if (card.value === 'draw2') {
      unoHost.pendingDraw += 2;
      unoHost.pendingDrawType = 'draw2';
      unoAdvanceTurn(1);
      const nextP = unoHost.players[unoHost.currentTurnIndex];
      logMsg = `⚡ ${player.name} stacked +2! Penalty is now +${unoHost.pendingDraw} for ${nextP.name}!`;
    } else if (card.value === 'wild4') {
      unoHost.pendingDraw += 4;
      unoHost.pendingDrawType = 'wild4';
      unoAdvanceTurn(1);
      const nextP = unoHost.players[unoHost.currentTurnIndex];
      logMsg = `🔥 ${player.name} slammed Wild +4 (${unoHost.activeColor.toUpperCase()})! Penalty is now +${unoHost.pendingDraw} for ${nextP.name}!`;
    } else {
      unoAdvanceTurn(1);
    }

    unoHost.lastLog = logMsg;
    unoBroadcastState();
    unoScheduleBotIfNeeded();
  }
}

function unoScheduleBotIfNeeded() {
  if (unoHost.winnerId) return;
  const bot = unoHost.players[unoHost.currentTurnIndex];
  if (!bot || !bot.isBot) return;

  setTimeout(() => {
    if (unoHost.winnerId) return;
    const active = unoHost.players[unoHost.currentTurnIndex];
    if (!active || !active.isBot) return;

    const topDiscard = unoHost.discardPile[unoHost.discardPile.length - 1];
    const bestColor = UNO_COLORS[Math.floor(Math.random() * 4)];

    if (unoHost.pendingDraw > 0) {
      const counters = active.hand.filter((c) =>
        unoIsCardPlayable(c, topDiscard, unoHost.activeColor, unoHost.pendingDraw, unoHost.pendingDrawType)
      );
      if (counters.length > 0) {
        counters.sort((a, b) => (a.value === 'draw2' ? -1 : 1));
        const chosen = counters[0];
        if (active.hand.length === 2) unoProcessAction(active.id, { type: 'CALL_UNO' });
        unoProcessAction(active.id, { type: 'PLAY_CARD', cardId: chosen.id, chosenColor: bestColor });
      } else {
        unoProcessAction(active.id, { type: 'ACCEPT_PENALTY' });
      }
      return;
    }

    if (unoHost.drawnCardPendingPlay) {
      const drawn = active.hand.find((c) => c.id === unoHost.drawnCardPendingPlay);
      if (drawn) {
        if (active.hand.length === 2) unoProcessAction(active.id, { type: 'CALL_UNO' });
        unoProcessAction(active.id, { type: 'PLAY_CARD', cardId: drawn.id, chosenColor: bestColor });
      } else {
        unoProcessAction(active.id, { type: 'PASS_TURN' });
      }
      return;
    }

    const playable = active.hand.filter((c) => unoIsCardPlayable(c, topDiscard, unoHost.activeColor, 0, null));
    if (playable.length > 0) {
      const chosen = playable[0];
      if (active.hand.length === 2) unoProcessAction(active.id, { type: 'CALL_UNO' });
      unoProcessAction(active.id, { type: 'PLAY_CARD', cardId: chosen.id, chosenColor: bestColor });
    } else {
      unoProcessAction(active.id, { type: 'DRAW_CARD' });
    }
  }, 950);
}

function unoBuildFilteredState(recipientId) {
  const topDiscard = unoHost.discardPile[unoHost.discardPile.length - 1] || null;
  const recipient = unoHost.players.find((p) => p.id === recipientId) || unoHost.players[0];
  const activePlayer = unoHost.players[unoHost.currentTurnIndex];

  return {
    type: 'UNO_STATE',
    roundId: unoHost.roundId,
    shuffleSeq: unoHost.shuffleSeq,
    yourPlayerId: recipient.id,
    yourHand: recipient.hand.map((c) => ({ ...c })),
    yourCalledUno: recipient.calledUno,
    deckCount: unoHost.deck.length,
    topDiscard: topDiscard ? { ...topDiscard } : null,
    recentDiscards: unoHost.discardPile.slice(-5).map((c) => ({ ...c })),
    activeColor: unoHost.activeColor,
    direction: unoHost.direction,
    pendingDraw: unoHost.pendingDraw,
    pendingDrawType: unoHost.pendingDrawType,
    currentTurnPlayerId: activePlayer ? activePlayer.id : null,
    drawnCardPendingPlay: activePlayer && activePlayer.id === recipient.id ? unoHost.drawnCardPendingPlay : null,
    lastLog: unoHost.lastLog,
    winnerId: unoHost.winnerId,
    winPoints: unoHost.winPoints,
    playersSummary: unoHost.players.map((p) => ({
      id: p.id,
      name: p.name,
      cardCount: p.hand.length,
      score: p.score,
      calledUno: p.calledUno
    }))
  };
}

function unoBroadcastState() {
  unoApplyClientState(unoBuildFilteredState('p1'));
  broadcastToGuests((pid) => unoBuildFilteredState(pid));
}

export function unoDispatchAction(action) {
  if (netState.mode === 'guest') {
    sendToHost({ type: 'UNO_ACTION', action });
  } else {
    unoProcessAction('p1', action);
  }
}

function unoFormatSymbol(value) {
  const map = { skip: '⊘', reverse: '⇄', draw2: '+2', wild: '★', wild4: '+4' };
  return map[value] || value;
}

function unoFormatCardName(card) {
  const c = card.color === 'wild' ? 'Wild' : card.color.toUpperCase();
  const v = { skip: 'Skip', reverse: 'Reverse', draw2: '+2', wild: 'Color Wild', wild4: '+4' }[card.value] || card.value;
  return `${c} ${v}`;
}

function unoCreateCardEl(card, { size = 'hand', playable = true, onClick = null } = {}) {
  const sizeClasses = size === 'pile' || size === 'flight'
    ? 'w-24 h-36 sm:w-28 sm:h-40 shrink-0'
    : 'w-20 h-32 sm:w-24 sm:h-36 shrink-0';

  const colorClass = `card-${card.color}`;
  const textClass = card.color === 'wild' ? 'text-slate-900' : `text-uno-${card.color}`;
  const symbol = unoFormatSymbol(card.value);
  const isSixNine = card.value === '6' || card.value === '9';
  const centerContent = isSixNine ? `<span class="uno-underlined">${symbol}</span>` : symbol;
  const cornerContent = isSixNine ? `<span class="uno-pip-underlined">${symbol}</span>` : symbol;

  const cardEl = document.createElement('div');
  cardEl.className = `game-card ${colorClass} ${sizeClasses} justify-center`;
  const bgLayer = card.color === 'wild'
    ? `<div class="wild-quadrant opacity-95"><div class="bg-red-500"></div><div class="bg-blue-500"></div><div class="bg-yellow-400"></div><div class="bg-green-500"></div></div>`
    : '';

  cardEl.innerHTML = `
    <div class="card-linen-grain"></div>
    <div class="card-sheen"></div>
    <div class="uno-card-inner">
      ${bgLayer}
      <span class="absolute top-1 left-1.5 text-xs sm:text-sm font-black text-white drop-shadow z-10">${cornerContent}</span>
      <div class="uno-oval">
        <span class="uno-oval-content ${textClass} text-2xl sm:text-3xl">${centerContent}</span>
      </div>
      <span class="absolute bottom-1 right-1.5 text-xs sm:text-sm font-black text-white drop-shadow rotate-180 z-10">${cornerContent}</span>
    </div>
  `;

  if (size !== 'hand') {
    if (onClick && playable) cardEl.addEventListener('click', onClick);
    return cardEl;
  }

  const wrap = document.createElement('div');
  wrap.className = `card-3d-wrap ${playable ? 'is-playable' : 'is-unplayable'}`;
  wrap.appendChild(cardEl);
  attachCard3DTilt(wrap, cardEl);
  if (onClick && playable) wrap.addEventListener('click', onClick);
  return wrap;
}

export function unoApplyClientState(state) {
  const prevState = unoClientView;
  const isNewRound = !prevState || prevState.roundId !== state.roundId;
  unoClientView = state;

  if (!prevState || prevState.lastLog !== state.lastLog) {
    if (state.winnerId) {
      soundFX.win();
    } else if (!isNewRound && state.yourHand.length > prevState.yourHand.length) {
      soundFX.cardDraw();
    }
  }

  if (prevState && state.shuffleSeq !== prevState.shuffleSeq) {
    triggerDeckRiffle('uno-deck-wrap');
  }

  document.getElementById('lobby-view').classList.add('hidden');
  document.getElementById('ek-game-view').classList.add('hidden');
  document.getElementById('uno-game-view').classList.remove('hidden');

  const isMyTurn = state.currentTurnPlayerId === state.yourPlayerId && !state.winnerId;
  const activePlayer = state.playersSummary.find((p) => p.id === state.currentTurnPlayerId);
  const pendingDraw = state.pendingDraw || 0;
  const pendingDrawType = state.pendingDrawType || null;
  const glowHex = UNO_GLOW_HEX[state.activeColor] || '#ef4444';

  // Ambient tabletop color glow & orbital direction ring
  const tableMat = document.getElementById('uno-table-mat');
  if (tableMat) tableMat.style.setProperty('--uno-glow-color', glowHex);
  const orbitRing = document.getElementById('uno-orbit-ring');
  if (orbitRing) {
    orbitRing.style.color = glowHex;
    const svg = orbitRing.querySelector('svg');
    if (svg) {
      svg.classList.toggle('orbit-cw', state.direction === 1);
      svg.classList.toggle('orbit-ccw', state.direction !== 1);
    }
  }

  document.getElementById('action-log-banner').textContent = state.lastLog;
  document.getElementById('game-mode-badge').textContent =
    netState.mode === 'solo' ? 'House Rules • Bots' : `House Rules (${state.playersSummary.length}P)`;

  // Opponents with mini fanned card backs
  const oppContainer = document.getElementById('opponents-container');
  oppContainer.innerHTML = '';
  const opponents = state.playersSummary.filter((p) => p.id !== state.yourPlayerId);
  oppContainer.className = `grid gap-2 ${opponents.length === 1 ? 'grid-cols-1 max-w-md mx-auto w-full' : opponents.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`;

  opponents.forEach((opp) => {
    const isTurn = opp.id === state.currentTurnPlayerId && !state.winnerId;
    const card = document.createElement('div');
    card.dataset.unoOppId = opp.id;
    card.className = `bg-slate-900/85 border ${isTurn ? 'border-amber-400 active-turn-ring' : 'border-white/10'} rounded-xl px-3 py-2 flex items-center justify-between gap-2 transition`;
    card.innerHTML = `
      <div class="min-w-0">
        <div class="flex items-center gap-1.5">
          <span class="font-extrabold text-xs sm:text-sm text-white truncate">${opp.name}</span>
          ${opp.calledUno && opp.cardCount === 1 ? '<span class="px-1.5 py-0.5 text-[9px] font-black rounded bg-amber-400 text-slate-950">UNO!</span>' : ''}
        </div>
        <div class="text-[11px] text-slate-400">Score: <strong class="text-slate-200">${opp.score}</strong></div>
      </div>
      ${renderMiniOpponentFan(opp.cardCount, 'uno')}
    `;
    oppContainer.appendChild(card);
  });

  const turnPill = document.getElementById('turn-indicator-pill');
  if (state.winnerId) {
    const w = state.playersSummary.find((p) => p.id === state.winnerId);
    turnPill.textContent = `🏆 ${w ? w.name : 'Winner'} Won!`;
    turnPill.className = 'px-4 py-1.5 rounded-full bg-amber-400 text-slate-950 text-xs sm:text-sm font-black shadow-lg';
  } else if (isMyTurn) {
    turnPill.textContent = '⭐ YOUR TURN!';
    turnPill.className = 'px-4 py-1.5 rounded-full bg-amber-400 text-slate-950 text-xs sm:text-sm font-black shadow-lg animate-pulse';
  } else {
    turnPill.textContent = `⏳ ${activePlayer ? activePlayer.name : 'Opponent'}'s Turn`;
    turnPill.className = 'px-4 py-1.5 rounded-full bg-slate-900/90 border border-white/15 text-slate-200 text-xs sm:text-sm font-extrabold';
  }

  const colorMap = { red: 'bg-red-500', yellow: 'bg-yellow-400', green: 'bg-green-500', blue: 'bg-blue-500' };
  document.getElementById('active-color-dot').className = `w-3.5 h-3.5 rounded-full border border-white ${colorMap[state.activeColor] || 'bg-red-500'}`;
  document.getElementById('active-color-label').textContent = state.activeColor.toUpperCase();
  document.getElementById('direction-label').textContent = state.direction === 1 ? '↻ Clockwise' : '↺ Counter-Clockwise';

  // House Rules Active Stack Banner & Accept Button
  const stackBanner = document.getElementById('uno-stack-alert-banner');
  const acceptPenaltyBtn = document.getElementById('btn-accept-stack-penalty');
  const drawPileLabel = document.getElementById('uno-draw-pile-label');

  if (pendingDraw > 0 && !state.winnerId) {
    stackBanner.classList.remove('hidden');
    document.getElementById('uno-stack-badge').textContent = `⚠️ STACK ACTIVE: +${pendingDraw} CARDS`;
    const ruleHint = pendingDrawType === 'wild4'
      ? 'Only Wild +4 can stack on +4!'
      : 'Stack ANY +2 or Wild +4 to pass it on!';
    document.getElementById('uno-stack-subtext').textContent = isMyTurn
      ? `Your defense! ${ruleHint}`
      : `Waiting for ${activePlayer ? activePlayer.name : 'opponent'} (${ruleHint})`;

    if (isMyTurn) {
      acceptPenaltyBtn.classList.remove('hidden');
      acceptPenaltyBtn.textContent = `Accept & Draw +${pendingDraw}`;
      drawPileLabel.textContent = `Draw +${pendingDraw} Penalty`;
      drawPileLabel.className = 'text-[11px] font-black text-rose-300';
    } else {
      acceptPenaltyBtn.classList.add('hidden');
      drawPileLabel.textContent = 'Draw Pile';
      drawPileLabel.className = 'text-[11px] font-bold text-slate-300';
    }
  } else {
    stackBanner.classList.add('hidden');
    acceptPenaltyBtn.classList.add('hidden');
    drawPileLabel.textContent = 'Draw Pile';
    drawPileLabel.className = 'text-[11px] font-bold text-slate-300';
  }

  // Physical 3D Stacked Draw Deck
  document.getElementById('deck-count-badge').textContent = state.deckCount;
  updateDeckThickness('uno-deck-wrap', state.deckCount, 108);
  const unoDeckWrap = document.getElementById('uno-deck-wrap');
  if (unoDeckWrap) unoDeckWrap.classList.toggle('deck-ready', isMyTurn && !state.winnerId);

  const discardSlot = document.getElementById('discard-pile-slot');
  const prevUnoTopId = prevState && prevState.topDiscard ? prevState.topDiscard.id : null;
  const newUnoTopId = state.topDiscard ? state.topDiscard.id : null;

  // Launch 3D flights before painting discard pile so `inFlightDiscardIds` stays synced
  if (!isNewRound && prevState) {
    const prevHandIds = new Set(prevState.yourHand.map((c) => c.id));
    const newlyDrawn = state.yourHand.filter((c) => !prevHandIds.has(c.id));
    const drawPileBtn = document.getElementById('btn-draw-pile');
    const handDock = document.getElementById('local-hand-container');

    // 1. Local draw (single or stacked penalty) -> face-down flip into hand
    if (newlyDrawn.length > 0) {
      const cap = Math.min(newlyDrawn.length, 6);
      for (let i = 0; i < cap; i++) {
        const c = newlyDrawn[i];
        setTimeout(() => {
          animateCardFlight({
            fromEl: drawPileBtn,
            toEl: handDock,
            frontEl: unoCreateCardEl(c, { size: 'flight', playable: false }),
            backEl: createBackCardClone('uno'),
            startFaceDown: true,
            flip: true,
            duration: 450,
            arcHeight: 62,
            endRot: -8 + i * 3.5,
            endScale: 0.9
          });
        }, i * 85);
      }
    }

    // 2. Opponent drew cards -> face-down arcs to opponent mini fan
    opponents.forEach((opp) => {
      const prevOpp = prevState.playersSummary.find((p) => p.id === opp.id);
      if (prevOpp && opp.cardCount > prevOpp.cardCount) {
        const diff = Math.min(opp.cardCount - prevOpp.cardCount, 5);
        const oppEl = oppContainer.querySelector(`[data-uno-opp-id="${opp.id}"]`);
        if (oppEl) {
          for (let i = 0; i < diff; i++) {
            setTimeout(() => {
              animateCardFlight({
                fromEl: drawPileBtn,
                toEl: oppEl,
                frontEl: createBackCardClone('uno'),
                duration: 380,
                arcHeight: 46,
                endRot: 8 + i * 4,
                endScale: 0.42
              });
            }, i * 85);
          }
        }
      }
    });

    // 3. Opponent played card -> face-down mid-air flip onto discard stack
    if (newUnoTopId && newUnoTopId !== prevUnoTopId && !inFlightDiscardIds.has(newUnoTopId)) {
      const prevActiveOpp = opponents.find((o) => o.id === prevState.currentTurnPlayerId);
      const oppEl = prevActiveOpp ? oppContainer.querySelector(`[data-uno-opp-id="${prevActiveOpp.id}"]`) : null;
      if (oppEl) {
        const pose = hashCardPose(newUnoTopId, true);
        const reveal = markDiscardInFlight(newUnoTopId, discardSlot, 440, glowHex);
        animateCardFlight({
          fromEl: oppEl,
          toEl: discardSlot,
          frontEl: unoCreateCardEl(state.topDiscard, { size: 'pile', playable: false }),
          backEl: createBackCardClone('uno'),
          startFaceDown: true,
          flip: true,
          duration: 440,
          arcHeight: 68,
          endRot: pose.rot,
          endScale: 1,
          onArrive: reveal
        });
      } else {
        soundFX.cardPlay();
      }
    }
  }

  // Messy Layered Discard Stack
  discardSlot.innerHTML = '';
  const recent = state.recentDiscards && state.recentDiscards.length > 0
    ? state.recentDiscards
    : (state.topDiscard ? [state.topDiscard] : []);

  if (state.topDiscard && state.topDiscard.color === 'wild') {
    const halo = document.createElement('div');
    halo.className = 'uno-discard-halo';
    halo.style.setProperty('--uno-glow-color', glowHex);
    discardSlot.appendChild(halo);
  }

  recent.forEach((c, idx) => {
    const isTop = idx === recent.length - 1;
    const pose = hashCardPose(c.id, isTop);
    const pileCard = unoCreateCardEl(c, { size: 'pile', playable: false });
    pileCard.classList.add('discard-layer-card');
    pileCard.dataset.discardCardId = c.id;
    pileCard.style.zIndex = String(idx + 1);
    pileCard.style.setProperty('--pile-rot', `${pose.rot}deg`);
    pileCard.style.setProperty('--pile-tx', `${pose.tx}px`);
    pileCard.style.setProperty('--pile-ty', `${pose.ty}px`);
    pileCard.style.transform = `translate(${pose.tx}px, ${pose.ty}px) rotate(${pose.rot}deg)`;

    if (!isTop) {
      const darken = Math.max(0.6, 0.9 - (recent.length - 1 - idx) * 0.1);
      pileCard.style.filter = `brightness(${darken.toFixed(2)}) saturate(0.86)`;
    } else if (inFlightDiscardIds.has(c.id)) {
      pileCard.classList.add('card-awaiting-flight');
    } else if (prevUnoTopId && newUnoTopId && prevUnoTopId !== newUnoTopId) {
      pileCard.classList.add('animate-pile-land');
    }
    discardSlot.appendChild(pileCard);
  });

  const passBtn = document.getElementById('btn-pass-turn');
  if (isMyTurn && state.drawnCardPendingPlay && pendingDraw === 0) passBtn.classList.remove('hidden');
  else passBtn.classList.add('hidden');

  const me = state.playersSummary.find((p) => p.id === state.yourPlayerId);
  document.getElementById('local-player-name').textContent = `${me ? me.name : 'You'} (Score: ${me ? me.score : 0})`;
  document.getElementById('local-card-count').textContent = `${state.yourHand.length} Card${state.yourHand.length === 1 ? '' : 's'}`;

  const handContainer = document.getElementById('local-hand-container');
  const prevUnoHandIds = prevState ? new Set(prevState.yourHand.map((c) => c.id)) : null;
  handContainer.innerHTML = '';
  state.yourHand.forEach((card, idx) => {
    const matchesRules = unoIsCardPlayable(card, state.topDiscard, state.activeColor, pendingDraw, pendingDrawType);
    const canPlayThis = isMyTurn && matchesRules && (!state.drawnCardPendingPlay || card.id === state.drawnCardPendingPlay);
    const cardNode = unoCreateCardEl(card, {
      size: 'hand',
      playable: canPlayThis,
      onClick: () => {
        const discardEl = document.getElementById('discard-pile-slot');
        if (card.color === 'wild') {
          unoPendingWildCardId = card.id;
          document.getElementById('color-picker-modal').classList.remove('hidden');
        } else {
          const pose = hashCardPose(card.id, true);
          const reveal = markDiscardInFlight(card.id, discardEl, 390, UNO_GLOW_HEX[card.color] || '#fde047');
          animateCardFlight({
            fromEl: cardNode,
            toEl: discardEl,
            frontEl: unoCreateCardEl(card, { size: 'pile', playable: false }),
            duration: 390,
            arcHeight: 56,
            endRot: pose.rot,
            endScale: 1,
            onArrive: reveal
          });
          unoDispatchAction({ type: 'PLAY_CARD', cardId: card.id });
        }
      }
    });
    cardNode.dataset.unoCardId = card.id;
    if (isNewRound) {
      cardNode.classList.add('animate-card-arrive');
      cardNode.style.animationDelay = `${idx * 45}ms`;
    } else if (prevUnoHandIds && !prevUnoHandIds.has(card.id)) {
      cardNode.classList.add('animate-card-arrive');
    }
    handContainer.appendChild(cardNode);
  });
  applyHandFanLayout(handContainer, state.yourHand.length);

  // Winner Modal
  const winnerModal = document.getElementById('winner-modal');
  if (state.winnerId) {
    const winner = state.playersSummary.find((p) => p.id === state.winnerId);
    document.getElementById('winner-title').textContent = `${winner ? winner.name : 'Player'} Wins UNO!`;
    document.getElementById('winner-subtitle').textContent = `Earned +${state.winPoints} points`;

    const board = document.getElementById('scoreboard-list');
    board.innerHTML = [...state.playersSummary]
      .sort((a, b) => b.score - a.score)
      .map((p, idx) => `
        <div class="flex items-center justify-between py-1 border-b border-slate-800/80 last:border-0">
          <span class="font-bold text-white">${idx + 1}. ${p.name}</span>
          <span class="font-black text-amber-400">${p.score} pts</span>
        </div>
      `).join('');

    const playAgainBtn = document.getElementById('btn-play-again');
    const hubBtn = document.getElementById('btn-modal-hub');
    if (netState.mode === 'guest') {
      playAgainBtn.textContent = 'Waiting for Host...';
      playAgainBtn.disabled = true;
      playAgainBtn.classList.add('opacity-60', 'cursor-not-allowed');
      hubBtn.classList.add('hidden');
    } else {
      playAgainBtn.textContent = 'Deal Next UNO Round';
      playAgainBtn.disabled = false;
      playAgainBtn.classList.remove('opacity-60', 'cursor-not-allowed');
      hubBtn.classList.remove('hidden');
    }
    winnerModal.classList.remove('hidden');
  } else if (netState.activeGame === 'uno') {
    winnerModal.classList.add('hidden');
  }
}

export function initUnoUI({ onReturnHub }) {
  document.getElementById('btn-draw-pile').addEventListener('click', () => {
    if (!unoClientView || unoClientView.currentTurnPlayerId !== unoClientView.yourPlayerId) {
      showToast('Wait for your turn to draw!', 'warn');
      return;
    }
    if (unoClientView.pendingDraw > 0) {
      unoDispatchAction({ type: 'ACCEPT_PENALTY' });
    } else {
      unoDispatchAction({ type: 'DRAW_CARD' });
    }
  });

  document.getElementById('btn-accept-stack-penalty').addEventListener('click', () => {
    if (!unoClientView || unoClientView.currentTurnPlayerId !== unoClientView.yourPlayerId) return;
    unoDispatchAction({ type: 'ACCEPT_PENALTY' });
  });

  document.getElementById('btn-pass-turn').addEventListener('click', () => unoDispatchAction({ type: 'PASS_TURN' }));
  document.getElementById('btn-call-uno').addEventListener('click', () => unoDispatchAction({ type: 'CALL_UNO' }));

  document.querySelectorAll('[data-pick-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const chosenColor = btn.dataset.pickColor;
      document.getElementById('color-picker-modal').classList.add('hidden');
      if (unoPendingWildCardId) {
        const cardId = unoPendingWildCardId;
        const domCard = document.querySelector(`[data-uno-card-id="${cardId}"]`);
        const cardObj = unoClientView ? unoClientView.yourHand.find((c) => c.id === cardId) : null;
        const discardEl = document.getElementById('discard-pile-slot');
        if (domCard && cardObj && discardEl) {
          const pose = hashCardPose(cardId, true);
          const reveal = markDiscardInFlight(cardId, discardEl, 390, UNO_GLOW_HEX[chosenColor] || '#fde047');
          animateCardFlight({
            fromEl: domCard,
            toEl: discardEl,
            frontEl: unoCreateCardEl({ ...cardObj, color: chosenColor }, { size: 'pile', playable: false }),
            duration: 390,
            arcHeight: 62,
            endRot: pose.rot,
            endScale: 1,
            onArrive: reveal
          });
        }
        unoDispatchAction({ type: 'PLAY_CARD', cardId, chosenColor });
        unoPendingWildCardId = null;
      }
    });
  });

  document.getElementById('btn-uno-hub').addEventListener('click', () => {
    onReturnHub();
  });
}
