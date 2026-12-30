/**
 * UNO Show 'Em No Mercy engine & warm tabletop 3D renderer.
 * Includes: 25-Card Mercy Rule, Escalating Draw Stacking (+2/+4/+6/+10),
 * 0-Rotate Hands, 7-Swap Hands, Skip Everyone, Discard All,
 * Wild Color Roulette, Wild Reverse +4, and Draw Until Playable.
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

const UNM_COLORS = ['red', 'yellow', 'green', 'blue'];
const UNM_COLOR_HEX = { red: '#cf2c24', yellow: '#e6b115', green: '#179148', blue: '#2464d9' };
const MERCY_LIMIT = 25;

const unmHost = {
  deck: [],
  discardPile: [],
  players: [],
  currentTurnIndex: 0,
  direction: 1,
  activeColor: 'red',
  drawnCardPendingPlay: null,
  pendingDraw: 0,
  pendingDrawMin: 0,
  lastLog: "UNO No Mercy started!",
  winnerId: null,
  winReason: '',
  roundId: 0,
  shuffleSeq: 0
};

let unmClientView = null;
let unmBotTimer = null;
let unmPendingCard = null; // { card, chosenColor }

export function unmCleanupTimers() {
  if (unmBotTimer) {
    clearTimeout(unmBotTimer);
    unmBotTimer = null;
  }
}

export function unmResetClientView() {
  unmCleanupTimers();
  unmClientView = null;
  unmPendingCard = null;
}

function drawPower(card) {
  if (!card) return 0;
  if (card.value === 'draw2') return 2;
  if (card.value === 'draw4' || card.value === 'wild_rev4') return 4;
  if (card.value === 'wild6') return 6;
  if (card.value === 'wild10') return 10;
  return 0;
}

function buildUnmDeck() {
  const deck = [];
  let uid = 1;
  for (const color of UNM_COLORS) {
    for (let c = 0; c < 2; c++) {
      for (const v of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'skip', 'reverse', 'draw2', 'draw4', 'skip_all', 'discard_all']) {
        deck.push({ id: `nm_${uid++}`, color, value: v });
      }
    }
  }
  for (let i = 0; i < 4; i++) {
    deck.push({ id: `nm_${uid++}`, color: 'wild', value: 'wild_roulette' });
    deck.push({ id: `nm_${uid++}`, color: 'wild', value: 'wild_rev4' });
    deck.push({ id: `nm_${uid++}`, color: 'wild', value: 'wild6' });
    deck.push({ id: `nm_${uid++}`, color: 'wild', value: 'wild10' });
  }
  return shuffleArray(deck);
}

function unmDraw(count = 1) {
  const out = [];
  for (let i = 0; i < count; i++) {
    if (unmHost.deck.length === 0) {
      if (unmHost.discardPile.length <= 1) break;
      const top = unmHost.discardPile.pop();
      unmHost.deck = shuffleArray(unmHost.discardPile);
      unmHost.discardPile = [top];
      unmHost.shuffleSeq += 1;
    }
    if (unmHost.deck.length > 0) out.push(unmHost.deck.pop());
  }
  return out;
}

function unmNextAlive(fromIdx, steps = 1) {
  const n = unmHost.players.length;
  let idx = fromIdx;
  let moved = 0;
  let guard = 0;
  while (moved < steps && guard < n * 4) {
    idx = ((idx + unmHost.direction) % n + n) % n;
    if (unmHost.players[idx].alive) moved += 1;
    guard += 1;
  }
  return idx;
}

function unmAlivePlayers() {
  return unmHost.players.filter((p) => p.alive);
}

function unmFormatSym(val) {
  return {
    skip: '⊘',
    reverse: '⇄',
    draw2: '+2',
    draw4: '+4',
    skip_all: '⊘⊘',
    discard_all: 'ALL',
    wild_roulette: '?',
    wild_rev4: '⇄+4',
    wild6: '+6',
    wild10: '+10'
  }[val] || val;
}

function unmFormatName(card) {
  const c = card.color === 'wild' ? 'Wild' : card.color.toUpperCase();
  const v = {
    skip: 'Skip',
    reverse: 'Reverse',
    draw2: '+2',
    draw4: '+4',
    skip_all: 'Skip All',
    discard_all: 'Discard All',
    wild_roulette: 'Color Roulette',
    wild_rev4: 'Reverse +4',
    wild6: '+6',
    wild10: '+10'
  }[card.value] || card.value;
  return `${c} ${v}`;
}

function unmIsPlayable(card, topDiscard, activeColor, pendingDraw = 0, pendingDrawMin = 0) {
  if (!card || !topDiscard) return false;
  if (pendingDraw > 0) {
    return drawPower(card) >= pendingDrawMin;
  }
  if (card.color === 'wild') return true;
  if (card.color === activeColor) return true;
  if (card.value === topDiscard.value) return true;
  return false;
}

function unmCheckWinner() {
  const alive = unmAlivePlayers();
  if (alive.length === 1) {
    const w = alive[0];
    w.wins = (w.wins || 0) + 1;
    unmHost.winnerId = w.id;
    unmHost.winReason = 'Last player surviving the Mercy Rule!';
    unmHost.lastLog = `${w.name} won No Mercy (last standing)!`;
    return true;
  }
  const empty = alive.find((p) => p.hand.length === 0);
  if (empty) {
    empty.wins = (empty.wins || 0) + 1;
    unmHost.winnerId = empty.id;
    unmHost.winReason = 'Emptied their entire hand!';
    unmHost.lastLog = `${empty.name} emptied their hand and won!`;
    return true;
  }
  return false;
}

function unmCheckMercy(player) {
  if (!player.alive) return false;
  if (player.hand.length >= MERCY_LIMIT) {
    player.alive = false;
    unmHost.deck.push(...player.hand);
    player.hand = [];
    unmHost.deck = shuffleArray(unmHost.deck);
    unmHost.shuffleSeq += 1;
    unmHost.lastLog = `MERCY! ${player.name} hit ${MERCY_LIMIT}+ cards and is KNOCKED OUT!`;
    return true;
  }
  return false;
}

function unmRotateHands() {
  const alive = unmAlivePlayers();
  if (alive.length < 2) return;
  const saved = alive.map((p) => p.hand);
  const n = alive.length;
  for (let i = 0; i < n; i++) {
    const fromIdx = unmHost.direction === 1 ? (i - 1 + n) % n : (i + 1) % n;
    alive[i].hand = saved[fromIdx];
    alive[i].calledUno = alive[i].hand.length === 1 ? alive[i].calledUno : false;
  }
}

export function unmInitMatch(playerList, resetWins = true) {
  netState.activeGame = 'unonomercy';
  unmCleanupTimers();
  unmClientView = null;
  unmPendingCard = null;

  const prevWins = {};
  if (!resetWins) {
    unmHost.players.forEach((p) => { prevWins[p.id] = p.wins || 0; });
  }

  unmHost.roundId += 1;
  unmHost.deck = buildUnmDeck();
  unmHost.discardPile = [];
  unmHost.direction = 1;
  unmHost.currentTurnIndex = 0;
  unmHost.drawnCardPendingPlay = null;
  unmHost.pendingDraw = 0;
  unmHost.pendingDrawMin = 0;
  unmHost.winnerId = null;
  unmHost.winReason = '';

  unmHost.players = playerList.map((p) => ({
    id: p.id,
    name: p.name,
    isBot: !!p.isBot,
    alive: true,
    wins: prevWins[p.id] || 0,
    calledUno: false,
    hand: unmDraw(7)
  }));

  let starter = unmDraw(1)[0];
  while (starter && (starter.color === 'wild' || starter.value === 'discard_all' || starter.value === '0' || starter.value === '7')) {
    unmHost.deck.unshift(starter);
    starter = unmDraw(1)[0];
  }
  unmHost.discardPile.push(starter);
  unmHost.activeColor = starter.color;
  const firstName = unmHost.players[0].name;
  unmHost.lastLog = `Starter: ${unmFormatName(starter)}. ${firstName === 'You' ? 'Your' : `${firstName}'s`} turn!`;

  if (drawPower(starter) > 0) {
    unmHost.pendingDraw = drawPower(starter);
    unmHost.pendingDrawMin = drawPower(starter);
  } else if (starter.value === 'skip') {
    unmHost.currentTurnIndex = unmNextAlive(0, 1);
  } else if (starter.value === 'reverse') {
    unmHost.direction = -1;
  }

  unmBroadcastState();
  unmScheduleBot();
}

export function unmProcessAction(playerId, action) {
  if (action.type === 'NEXT_ROUND' && playerId === 'p1') {
    unmInitMatch(unmHost.players, false);
    return;
  }
  if (unmHost.winnerId) return;

  const pIdx = unmHost.players.findIndex((p) => p.id === playerId);
  if (pIdx === -1) return;
  const player = unmHost.players[pIdx];
  if (!player.alive) return;

  if (action.type === 'CALL_UNO') {
    if (player.hand.length <= 2) {
      player.calledUno = true;
      unmHost.lastLog = `${player.name} shouted UNO!`;
    } else {
      const uncaught = unmAlivePlayers().find((p) => p.id !== playerId && p.hand.length === 1 && !p.calledUno);
      if (uncaught) {
        uncaught.hand.push(...unmDraw(2));
        unmCheckMercy(uncaught);
        unmHost.lastLog = `${player.name} caught ${uncaught.name}! (+2 penalty)`;
        unmCheckWinner();
      } else {
        unmHost.lastLog = `${player.name} tapped the UNO! bell.`;
      }
    }
    unmBroadcastState();
    unmScheduleBot();
    return;
  }

  if (pIdx !== unmHost.currentTurnIndex) return;
  const topDiscard = unmHost.discardPile[unmHost.discardPile.length - 1];

  if (action.type === 'ACCEPT_PENALTY' || (action.type === 'DRAW_CARD' && unmHost.pendingDraw > 0)) {
    if (unmHost.pendingDraw <= 0) return;
    const amt = unmHost.pendingDraw;
    const drawn = unmDraw(amt);
    player.hand.push(...drawn);
    player.calledUno = false;
    unmHost.pendingDraw = 0;
    unmHost.pendingDrawMin = 0;
    const ko = unmCheckMercy(player);
    if (!ko) {
      unmHost.lastLog = `${player.name} took +${drawn.length} cards! (${player.hand.length}/${MERCY_LIMIT})`;
    }
    if (!unmCheckWinner()) {
      unmHost.drawnCardPendingPlay = null;
      unmHost.currentTurnIndex = unmNextAlive(pIdx, 1);
    }
    unmBroadcastState();
    unmScheduleBot();
    return;
  }

  if (action.type === 'DRAW_CARD') {
    if (unmHost.drawnCardPendingPlay) return;
    // Draw Until Playable (capped by Mercy limit)
    let count = 0;
    let found = null;
    while (player.alive && player.hand.length < MERCY_LIMIT) {
      const drawn = unmDraw(1);
      if (drawn.length === 0) break;
      const card = drawn[0];
      player.hand.push(card);
      player.calledUno = false;
      count += 1;
      if (unmIsPlayable(card, topDiscard, unmHost.activeColor, 0, 0)) {
        found = card;
        break;
      }
    }
    const ko = unmCheckMercy(player);
    if (ko) {
      unmHost.drawnCardPendingPlay = null;
      if (!unmCheckWinner()) unmHost.currentTurnIndex = unmNextAlive(pIdx, 1);
    } else if (found) {
      unmHost.drawnCardPendingPlay = found.id;
      unmHost.lastLog = `${player.name} drew ${count} card${count === 1 ? '' : 's'} until playable!`;
    } else {
      unmHost.lastLog = `${player.name} drew ${count} and passed.`;
      unmHost.currentTurnIndex = unmNextAlive(pIdx, 1);
    }
    unmBroadcastState();
    unmScheduleBot();
    return;
  }

  if (action.type === 'PASS_TURN') {
    if (!unmHost.drawnCardPendingPlay || unmHost.pendingDraw > 0) return;
    unmHost.drawnCardPendingPlay = null;
    unmHost.lastLog = `${player.name} kept drawn card and passed.`;
    unmHost.currentTurnIndex = unmNextAlive(pIdx, 1);
    unmBroadcastState();
    unmScheduleBot();
    return;
  }

  if (action.type === 'PLAY_CARD') {
    const cIdx = player.hand.findIndex((c) => c.id === action.cardId);
    if (cIdx === -1) return;
    const card = player.hand[cIdx];
    if (unmHost.drawnCardPendingPlay && card.id !== unmHost.drawnCardPendingPlay) return;
    if (!unmIsPlayable(card, topDiscard, unmHost.activeColor, unmHost.pendingDraw, unmHost.pendingDrawMin)) return;

    player.hand.splice(cIdx, 1);
    unmHost.discardPile.push(card);
    unmHost.drawnCardPendingPlay = null;

    const chosenColor = UNM_COLORS.includes(action.chosenColor) ? action.chosenColor : 'red';
    unmHost.activeColor = card.color === 'wild' ? chosenColor : card.color;

    // Discard All dumps matching color cards from hand together
    let dumpedCount = 0;
    if (card.value === 'discard_all' && card.color !== 'wild') {
      const sameColor = player.hand.filter((c) => c.color === card.color);
      dumpedCount = sameColor.length;
      if (dumpedCount > 0) {
        unmHost.discardPile.splice(unmHost.discardPile.length - 1, 0, ...sameColor);
        player.hand = player.hand.filter((c) => c.color !== card.color);
      }
    }

    if (player.hand.length !== 1) player.calledUno = false;

    if (unmCheckWinner()) {
      unmBroadcastState();
      return;
    }

    let msg = `${player.name} played ${unmFormatName(card)}${card.color === 'wild' ? ` (${unmHost.activeColor.toUpperCase()})` : ''}.`;
    const power = drawPower(card);
    const aliveCount = unmAlivePlayers().length;

    if (card.value === 'discard_all') {
      msg = `${player.name} dumped ${dumpedCount + 1} ${card.color.toUpperCase()} cards with Discard All!`;
      unmHost.currentTurnIndex = unmNextAlive(pIdx, 1);
    } else if (card.value === 'skip_all') {
      msg = `${player.name} played Skip Everyone — goes again!`;
      unmHost.currentTurnIndex = pIdx;
    } else if (card.value === 'skip') {
      unmHost.currentTurnIndex = unmNextAlive(pIdx, 2);
    } else if (card.value === 'reverse') {
      unmHost.direction *= -1;
      unmHost.currentTurnIndex = aliveCount === 2 ? pIdx : unmNextAlive(pIdx, 1);
    } else if (card.value === 'wild_rev4') {
      unmHost.direction *= -1;
      unmHost.pendingDraw += 4;
      unmHost.pendingDrawMin = 4;
      unmHost.currentTurnIndex = unmNextAlive(pIdx, 1);
      msg = `${player.name} reversed +4 (${unmHost.activeColor.toUpperCase()})! Stack is +${unmHost.pendingDraw} for ${unmHost.players[unmHost.currentTurnIndex].name}!`;
    } else if (power > 0) {
      unmHost.pendingDraw += power;
      unmHost.pendingDrawMin = Math.max(unmHost.pendingDrawMin, power);
      unmHost.currentTurnIndex = unmNextAlive(pIdx, 1);
      msg = `${player.name} stacked +${power}! Total +${unmHost.pendingDraw} for ${unmHost.players[unmHost.currentTurnIndex].name}!`;
    } else if (card.value === 'wild_roulette') {
      const victimIdx = unmNextAlive(pIdx, 1);
      const victim = unmHost.players[victimIdx];
      let drawnCount = 0;
      while (victim.alive && victim.hand.length < MERCY_LIMIT) {
        const d = unmDraw(1);
        if (d.length === 0) break;
        victim.hand.push(d[0]);
        victim.calledUno = false;
        drawnCount += 1;
        if (d[0].color === unmHost.activeColor) break;
      }
      const ko = unmCheckMercy(victim);
      if (ko) {
        msg = `ROULETTE (${unmHost.activeColor.toUpperCase()})! ${victim.name} hit ${MERCY_LIMIT}+ cards and was ELIMINATED!`;
      } else {
        msg = `ROULETTE (${unmHost.activeColor.toUpperCase()})! ${victim.name} drew ${drawnCount} cards & lost their turn!`;
      }
      if (!unmCheckWinner()) {
        unmHost.currentTurnIndex = unmNextAlive(victimIdx, 1);
      }
    } else if (card.value === '0') {
      unmRotateHands();
      msg = `${player.name} played 0 — ALL hands rotated!`;
      unmHost.currentTurnIndex = unmNextAlive(pIdx, 1);
    } else if (card.value === '7') {
      const others = unmAlivePlayers().filter((p) => p.id !== player.id);
      const target = others.find((p) => p.id === action.swapTargetId) || others[0];
      if (target) {
        const tmp = player.hand;
        player.hand = target.hand;
        target.hand = tmp;
        player.calledUno = false;
        target.calledUno = false;
        msg = `${player.name} swapped entire hand with ${target.name}!`;
      }
      unmHost.currentTurnIndex = unmNextAlive(pIdx, 1);
    } else {
      unmHost.currentTurnIndex = unmNextAlive(pIdx, 1);
    }

    unmHost.lastLog = msg;
    unmBroadcastState();
    unmScheduleBot();
  }
}

function unmScheduleBot() {
  unmCleanupTimers();
  if (netState.activeGame !== 'unonomercy' || unmHost.winnerId) return;
  const bot = unmHost.players[unmHost.currentTurnIndex];
  if (!bot || !bot.isBot || !bot.alive) return;

  unmBotTimer = setTimeout(() => {
    if (netState.activeGame !== 'unonomercy' || unmHost.winnerId) return;
    const active = unmHost.players[unmHost.currentTurnIndex];
    if (!active || !active.isBot || !active.alive) return;

    const top = unmHost.discardPile[unmHost.discardPile.length - 1];
    // Pick color bot holds most of
    const counts = { red: 0, yellow: 0, green: 0, blue: 0 };
    active.hand.forEach((c) => { if (counts[c.color] !== undefined) counts[c.color] += 1; });
    const bestColor = UNM_COLORS.reduce((a, b) => (counts[b] > counts[a] ? b : a), 'red');

    if (unmHost.pendingDraw > 0) {
      const counters = active.hand.filter((c) => unmIsPlayable(c, top, unmHost.activeColor, unmHost.pendingDraw, unmHost.pendingDrawMin));
      if (counters.length > 0) {
        counters.sort((a, b) => drawPower(a) - drawPower(b));
        const pick = counters[0];
        if (active.hand.length === 2) unmProcessAction(active.id, { type: 'CALL_UNO' });
        unmProcessAction(active.id, { type: 'PLAY_CARD', cardId: pick.id, chosenColor: bestColor });
      } else {
        unmProcessAction(active.id, { type: 'ACCEPT_PENALTY' });
      }
      return;
    }

    if (unmHost.drawnCardPendingPlay) {
      const drawn = active.hand.find((c) => c.id === unmHost.drawnCardPendingPlay);
      if (drawn) {
        const others = unmAlivePlayers().filter((p) => p.id !== active.id);
        others.sort((a, b) => a.hand.length - b.hand.length);
        if (active.hand.length === 2) unmProcessAction(active.id, { type: 'CALL_UNO' });
        unmProcessAction(active.id, {
          type: 'PLAY_CARD',
          cardId: drawn.id,
          chosenColor: bestColor,
          swapTargetId: others[0] ? others[0].id : undefined
        });
      } else {
        unmProcessAction(active.id, { type: 'PASS_TURN' });
      }
      return;
    }

    const playable = active.hand.filter((c) => unmIsPlayable(c, top, unmHost.activeColor, 0, 0));
    if (playable.length > 0) {
      // Prefer discard_all / draw cards / high-impact plays
      const pick = playable.find((c) => c.value === 'discard_all') || playable[0];
      const others = unmAlivePlayers().filter((p) => p.id !== active.id);
      others.sort((a, b) => a.hand.length - b.hand.length);
      if (active.hand.length === 2) unmProcessAction(active.id, { type: 'CALL_UNO' });
      unmProcessAction(active.id, {
        type: 'PLAY_CARD',
        cardId: pick.id,
        chosenColor: bestColor,
        swapTargetId: others[0] ? others[0].id : undefined
      });
    } else {
      unmProcessAction(active.id, { type: 'DRAW_CARD' });
    }
  }, 950);
}

function unmBuildFilteredState(recipientId) {
  const top = unmHost.discardPile[unmHost.discardPile.length - 1] || null;
  const recipient = unmHost.players.find((p) => p.id === recipientId) || unmHost.players[0];
  const active = unmHost.players[unmHost.currentTurnIndex];

  return {
    type: 'UNM_STATE',
    roundId: unmHost.roundId,
    shuffleSeq: unmHost.shuffleSeq,
    yourPlayerId: recipient.id,
    yourHand: recipient.hand.map((c) => ({ ...c })),
    yourAlive: recipient.alive,
    deckCount: unmHost.deck.length,
    topDiscard: top ? { ...top } : null,
    recentDiscards: unmHost.discardPile.slice(-5).map((c) => ({ ...c })),
    activeColor: unmHost.activeColor,
    direction: unmHost.direction,
    pendingDraw: unmHost.pendingDraw,
    pendingDrawMin: unmHost.pendingDrawMin,
    currentTurnPlayerId: active ? active.id : null,
    drawnCardPendingPlay: active && active.id === recipient.id ? unmHost.drawnCardPendingPlay : null,
    lastLog: unmHost.lastLog,
    winnerId: unmHost.winnerId,
    winReason: unmHost.winReason,
    playersSummary: unmHost.players.map((p) => ({
      id: p.id,
      name: p.name,
      alive: p.alive,
      cardCount: p.hand.length,
      wins: p.wins || 0,
      calledUno: p.calledUno
    }))
  };
}

function unmBroadcastState() {
  unmApplyClientState(unmBuildFilteredState('p1'));
  broadcastToGuests((pid) => unmBuildFilteredState(pid));
}

export function unmDispatchAction(action) {
  if (netState.mode === 'guest') sendToHost({ type: 'UNM_ACTION', action });
  else unmProcessAction('p1', action);
}

function unmCreateCardEl(card, { size = 'hand', playable = true, onClick = null } = {}) {
  const sizeClass = size === 'pile' || size === 'flight' ? 'card-size-pile shrink-0' : 'card-size-hand shrink-0';
  const colorClass = card.color === 'wild' ? 'card-wild-nm' : `card-${card.color}`;
  const textClass = card.color === 'wild' ? 'text-[#fde68a]' : `text-uno-${card.color}`;
  const sym = unmFormatSym(card.value);
  const isSixNine = card.value === '6' || card.value === '9';
  const isLong = sym.length >= 3;
  const center = isSixNine ? `<span class="uno-underlined">${sym}</span>` : sym;
  const corner = isSixNine ? `<span class="uno-pip-underlined">${sym}</span>` : sym;
  const ovalClass = card.color === 'wild' ? 'uno-oval unm-wild-oval' : 'uno-oval';
  const bgLayer = card.color === 'wild'
    ? `<div class="wild-quadrant"><div class="bg-[#cf2c24]"></div><div class="bg-[#2464d9]"></div><div class="bg-[#f0be22]"></div><div class="bg-[#179148]"></div></div>`
    : '';

  const cardEl = document.createElement('div');
  cardEl.className = `game-card ${colorClass} ${sizeClass} justify-center`;
  cardEl.innerHTML = `
    <div class="card-linen-grain"></div>
    <div class="card-sheen"></div>
    <div class="uno-card-inner">
      ${bgLayer}
      <span class="absolute top-1.5 left-1.5 text-[9.5px] sm:text-[11px] font-black leading-none text-white drop-shadow z-10">${corner}</span>
      <div class="${ovalClass}">
        <span class="uno-oval-content ${textClass} ${isLong ? 'text-base sm:text-xl' : 'text-xl sm:text-3xl'}">${center}</span>
      </div>
      <span class="absolute bottom-1.5 right-1.5 text-[9.5px] sm:text-[11px] font-black leading-none text-white drop-shadow rotate-180 z-10">${corner}</span>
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

function unmOpenSwapOrDispatch(card, chosenColor) {
  if (!unmClientView) return;
  const aliveOpps = unmClientView.playersSummary.filter((p) => p.id !== unmClientView.yourPlayerId && p.alive);
  if (card.value === '7' && aliveOpps.length > 1) {
    unmPendingCard = { card, chosenColor };
    const list = document.getElementById('unm-swap-targets');
    list.innerHTML = '';
    aliveOpps.forEach((o) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'parch-btn-amber w-full py-2.5 px-4 rounded-xl text-xs';
      btn.textContent = `${o.name} (${o.cardCount} cards)`;
      btn.addEventListener('click', () => {
        document.getElementById('unm-swap-modal').classList.add('hidden');
        if (unmPendingCard) {
          unmFireCardFlight(unmPendingCard.card, unmPendingCard.chosenColor);
          unmDispatchAction({
            type: 'PLAY_CARD',
            cardId: unmPendingCard.card.id,
            chosenColor: unmPendingCard.chosenColor,
            swapTargetId: o.id
          });
          unmPendingCard = null;
        }
      });
      list.appendChild(btn);
    });
    document.getElementById('unm-swap-modal').classList.remove('hidden');
    return;
  }
  unmFireCardFlight(card, chosenColor);
  unmDispatchAction({
    type: 'PLAY_CARD',
    cardId: card.id,
    chosenColor,
    swapTargetId: aliveOpps[0] ? aliveOpps[0].id : undefined
  });
}

function unmFireCardFlight(card, chosenColor) {
  const domCard = document.querySelector(`[data-unm-card-id="${card.id}"]`);
  const discardEl = document.getElementById('unm-discard-slot');
  if (!domCard || !discardEl) return;
  const pose = hashCardPose(card.id, true);
  const accent = UNM_COLOR_HEX[chosenColor || card.color] || '#f7c95c';
  const reveal = markDiscardInFlight(card.id, discardEl, 390, accent);
  animateCardFlight({
    fromEl: domCard,
    toEl: discardEl,
    frontEl: unmCreateCardEl(card, { size: 'pile', playable: false }),
    duration: 390,
    arcHeight: 56,
    endRot: pose.rot,
    endScale: 1,
    onArrive: reveal
  });
}

export function unmApplyClientState(state) {
  const prevState = unmClientView;
  const isNewRound = !prevState || prevState.roundId !== state.roundId;
  unmClientView = state;

  if (!prevState || prevState.lastLog !== state.lastLog) {
    if (state.winnerId) soundFX.win();
    else if (state.lastLog.includes('KNOCKED OUT') || state.lastLog.includes('ELIMINATED')) soundFX.explosion();
    else if (!isNewRound && state.yourHand.length > prevState.yourHand.length) soundFX.cardDraw();
  }
  if (prevState && state.shuffleSeq !== prevState.shuffleSeq) triggerDeckRiffle('unm-deck-wrap');

  document.body.classList.add('in-game');
  ['lobby-view', 'ek-game-view', 'uno-game-view', 'coup-game-view', 'll-game-view', 'ludo-game-view'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });
  document.getElementById('unm-game-view').classList.remove('hidden');

  const isMyTurn = state.currentTurnPlayerId === state.yourPlayerId && state.yourAlive && !state.winnerId;
  const activePlayer = state.playersSummary.find((p) => p.id === state.currentTurnPlayerId);
  const glowHex = UNM_COLOR_HEX[state.activeColor] || '#cf2c24';

  const mat = document.getElementById('unm-table-mat');
  if (mat) mat.style.setProperty('--uno-glow-color', glowHex);
  const orbitRing = document.getElementById('unm-orbit-ring');
  if (orbitRing) {
    orbitRing.style.color = glowHex;
    const svg = orbitRing.querySelector('svg');
    if (svg) {
      svg.classList.toggle('orbit-cw', state.direction === 1);
      svg.classList.toggle('orbit-ccw', state.direction !== 1);
    }
  }

  document.getElementById('unm-log-banner').textContent = state.lastLog;
  document.getElementById('unm-mode-badge').textContent =
    netState.mode === 'solo' ? 'No Mercy · Bots' : `No Mercy (${state.playersSummary.length}P)`;

  // Opponents with Mercy danger meter
  const oppContainer = document.getElementById('unm-opponents-container');
  oppContainer.innerHTML = '';
  const opponents = state.playersSummary.filter((p) => p.id !== state.yourPlayerId);
  opponents.forEach((opp) => {
    const isTurn = opp.id === state.currentTurnPlayerId && opp.alive && !state.winnerId;
    const danger = opp.cardCount >= 18;
    const seat = document.createElement('div');
    seat.dataset.unmOppId = opp.id;
    seat.className = `opp-coaster-seat ${!opp.alive ? 'is-dead' : ''} ${isTurn ? 'is-turn' : ''}`;
    const tag = !opp.alive
      ? '<span class="px-1.5 py-0.5 text-[9px] font-bold rounded-full bg-[#b82924] text-[#fffaf0]">OUT</span>'
      : opp.calledUno && opp.cardCount === 1
        ? '<span class="px-1.5 py-0.5 text-[9px] font-bold rounded-full bg-[#b82924] text-[#fffaf0]">UNO</span>'
        : '';
    seat.innerHTML = `
      <div class="opp-coaster-pill ${danger && opp.alive ? 'border-[#b82924]' : ''}">
        <span class="truncate">${opp.name} · ${opp.alive ? `${opp.cardCount}/${MERCY_LIMIT}` : 'KO'}</span>
        ${tag}
      </div>
      ${opp.alive ? renderMiniOpponentFan(opp.cardCount, 'unm') : '<div class="opp-mini-fan opacity-40 text-[10px] font-bold text-[#fff6dc]">Mercy KO</div>'}
    `;
    oppContainer.appendChild(seat);
  });

  // Ribbon
  const turnPill = document.getElementById('unm-turn-pill');
  if (state.winnerId) {
    const w = state.playersSummary.find((p) => p.id === state.winnerId);
    turnPill.textContent = `${w ? w.name : 'Winner'} Won!`;
    turnPill.className = 'parchment-ribbon is-my-turn';
  } else if (!state.yourAlive) {
    turnPill.textContent = 'Mercy KO · Spectating';
    turnPill.className = 'parchment-ribbon is-danger';
  } else if (isMyTurn) {
    turnPill.textContent = state.pendingDraw > 0 ? `Stack +${state.pendingDrawMin}+ or Draw +${state.pendingDraw}` : 'Your Turn · No Mercy';
    turnPill.className = state.pendingDraw > 0 ? 'parchment-ribbon is-danger' : 'parchment-ribbon is-my-turn';
  } else {
    turnPill.textContent = `${activePlayer ? activePlayer.name : 'Opponent'}'s Turn`;
    turnPill.className = 'parchment-ribbon';
  }

  const colorMap = { red: 'bg-[#cf2c24]', yellow: 'bg-[#e6b115]', green: 'bg-[#179148]', blue: 'bg-[#2464d9]' };
  document.getElementById('unm-color-dot').className = `w-3 h-3 rounded-full border border-[#3b1e0d] ${colorMap[state.activeColor] || 'bg-[#cf2c24]'}`;
  document.getElementById('unm-color-label').textContent = state.activeColor.toUpperCase();
  document.getElementById('unm-dir-label').textContent = state.direction === 1 ? '↻ CW' : '↺ CCW';

  // Stack Banner
  const stackBanner = document.getElementById('unm-stack-banner');
  const acceptBtn = document.getElementById('btn-unm-accept-penalty');
  const drawLabel = document.getElementById('unm-draw-label');
  if (state.pendingDraw > 0 && !state.winnerId) {
    stackBanner.classList.remove('hidden');
    document.getElementById('unm-stack-badge').textContent = `STACK: +${state.pendingDraw} (min +${state.pendingDrawMin})`;
    document.getElementById('unm-stack-subtext').textContent = isMyTurn
      ? `Play +${state.pendingDrawMin} or higher, or take +${state.pendingDraw}!`
      : `Waiting for ${activePlayer ? activePlayer.name : 'opponent'}`;
    if (isMyTurn) {
      acceptBtn.classList.remove('hidden');
      acceptBtn.textContent = `Draw +${state.pendingDraw}`;
      drawLabel.textContent = `Draw +${state.pendingDraw}`;
      drawLabel.className = 'mat-caption-pill text-[#a5241d] border-[#a5241d]';
    } else {
      acceptBtn.classList.add('hidden');
      drawLabel.textContent = 'Draw Pile';
      drawLabel.className = 'mat-caption-pill';
    }
  } else {
    stackBanner.classList.add('hidden');
    acceptBtn.classList.add('hidden');
    drawLabel.textContent = 'Draw Until Match';
    drawLabel.className = 'mat-caption-pill';
  }

  // Deck & Discard
  document.getElementById('unm-deck-count').textContent = state.deckCount;
  updateDeckThickness('unm-deck-wrap', state.deckCount, 128);
  const deckWrap = document.getElementById('unm-deck-wrap');
  if (deckWrap) deckWrap.classList.toggle('deck-ready', isMyTurn && !state.winnerId);

  const discardSlot = document.getElementById('unm-discard-slot');
  const prevTopId = prevState && prevState.topDiscard ? prevState.topDiscard.id : null;
  const newTopId = state.topDiscard ? state.topDiscard.id : null;

  if (!isNewRound && prevState && newTopId && newTopId !== prevTopId && !inFlightDiscardIds.has(newTopId)) {
    const prevOpp = opponents.find((o) => o.id === prevState.currentTurnPlayerId);
    const oppEl = prevOpp ? oppContainer.querySelector(`[data-unm-opp-id="${prevOpp.id}"]`) : null;
    if (oppEl) {
      const pose = hashCardPose(newTopId, true);
      const reveal = markDiscardInFlight(newTopId, discardSlot, 430, glowHex);
      animateCardFlight({
        fromEl: oppEl,
        toEl: discardSlot,
        frontEl: unmCreateCardEl(state.topDiscard, { size: 'pile', playable: false }),
        backEl: createBackCardClone('unm'),
        startFaceDown: true,
        flip: true,
        duration: 430,
        arcHeight: 62,
        endRot: pose.rot,
        endScale: 1,
        onArrive: reveal
      });
    } else {
      soundFX.cardPlay();
    }
  }

  discardSlot.innerHTML = '';
  const recent = state.recentDiscards || (state.topDiscard ? [state.topDiscard] : []);
  recent.forEach((c, idx) => {
    const isTop = idx === recent.length - 1;
    const pose = hashCardPose(c.id, isTop);
    const el = unmCreateCardEl(c, { size: 'pile', playable: false });
    el.classList.add('discard-layer-card');
    el.dataset.discardCardId = c.id;
    el.style.zIndex = String(idx + 1);
    el.style.setProperty('--pile-rot', `${pose.rot}deg`);
    el.style.setProperty('--pile-tx', `${pose.tx}px`);
    el.style.setProperty('--pile-ty', `${pose.ty}px`);
    el.style.transform = `translate(${pose.tx}px, ${pose.ty}px) rotate(${pose.rot}deg)`;
    if (!isTop) el.style.filter = `brightness(${Math.max(0.6, 0.9 - (recent.length - 1 - idx) * 0.1).toFixed(2)})`;
    else if (inFlightDiscardIds.has(c.id)) el.classList.add('card-awaiting-flight');
    discardSlot.appendChild(el);
  });

  document.getElementById('btn-unm-pass').classList.toggle('hidden', !(isMyTurn && state.drawnCardPendingPlay && state.pendingDraw === 0));

  // Local Mercy Meter & Hand
  const me = state.playersSummary.find((p) => p.id === state.yourPlayerId);
  const myCount = state.yourHand.length;
  document.getElementById('unm-local-name').textContent = `${me ? me.name : 'You'} (Wins: ${me ? me.wins : 0})`;
  document.getElementById('unm-local-count').textContent = `${myCount}/${MERCY_LIMIT} Mercy`;
  const mercyFill = document.getElementById('unm-mercy-fill');
  if (mercyFill) {
    const pct = Math.min(100, Math.round((myCount / MERCY_LIMIT) * 100));
    mercyFill.style.width = `${pct}%`;
    mercyFill.style.background = myCount >= 18 ? '#b82924' : myCount >= 12 ? '#d97706' : '#14745e';
  }

  const handEl = document.getElementById('unm-local-hand');
  handEl.innerHTML = '';
  state.yourHand.forEach((card, idx) => {
    const canPlay = isMyTurn
      && unmIsPlayable(card, state.topDiscard, state.activeColor, state.pendingDraw, state.pendingDrawMin)
      && (!state.drawnCardPendingPlay || card.id === state.drawnCardPendingPlay);
    const node = unmCreateCardEl(card, {
      size: 'hand',
      playable: canPlay,
      onClick: () => {
        if (!canPlay) return;
        if (card.color === 'wild') {
          unmPendingCard = { card, chosenColor: null };
          document.getElementById('unm-color-modal').classList.remove('hidden');
        } else {
          unmOpenSwapOrDispatch(card, card.color);
        }
      }
    });
    node.dataset.unmCardId = card.id;
    if (isNewRound) {
      node.classList.add('animate-card-arrive');
      node.style.animationDelay = `${Math.min(idx * 40, 320)}ms`;
    }
    handEl.appendChild(node);
  });
  applyHandFanLayout(handEl, state.yourHand.length);

  // Winner Modal
  const winnerModal = document.getElementById('winner-modal');
  if (state.winnerId && netState.activeGame === 'unonomercy') {
    const w = state.playersSummary.find((p) => p.id === state.winnerId);
    document.getElementById('winner-title').textContent = `${w ? w.name : 'Player'} Wins!`;
    document.getElementById('winner-subtitle').textContent = state.winReason || 'UNO Show \'Em No Mercy';
    document.getElementById('scoreboard-list').innerHTML = [...state.playersSummary]
      .sort((a, b) => b.wins - a.wins)
      .map((p, i) => `
        <div class="flex items-center justify-between py-1.5 border-b border-dashed border-[#c9ac82] last:border-0">
          <span class="font-display font-bold text-[#3b1e0d]">${i + 1}. ${p.name} ${p.alive ? '' : '(KO)'}</span>
          <span class="font-display font-bold text-[#14745e]">${p.wins} win${p.wins === 1 ? '' : 's'}</span>
        </div>
      `).join('');

    const playAgainBtn = document.getElementById('btn-play-again');
    const hubBtn = document.getElementById('btn-modal-hub');
    playAgainBtn.disabled = netState.mode === 'guest';
    playAgainBtn.textContent = netState.mode === 'guest' ? 'Waiting for Host...' : 'Play No Mercy Again';
    hubBtn.classList.toggle('hidden', netState.mode === 'guest');
    winnerModal.classList.remove('hidden');
  } else if (netState.activeGame === 'unonomercy') {
    winnerModal.classList.add('hidden');
  }
}

export function initUnmUI({ onReturnHub }) {
  document.getElementById('btn-unm-draw').addEventListener('click', () => {
    if (!unmClientView || unmClientView.currentTurnPlayerId !== unmClientView.yourPlayerId) {
      showToast('Wait for your turn!', 'warn');
      return;
    }
    unmDispatchAction({ type: unmClientView.pendingDraw > 0 ? 'ACCEPT_PENALTY' : 'DRAW_CARD' });
  });
  document.getElementById('btn-unm-accept-penalty').addEventListener('click', () => {
    if (!unmClientView || unmClientView.currentTurnPlayerId !== unmClientView.yourPlayerId) return;
    unmDispatchAction({ type: 'ACCEPT_PENALTY' });
  });
  document.getElementById('btn-unm-pass').addEventListener('click', () => unmDispatchAction({ type: 'PASS_TURN' }));
  document.getElementById('btn-unm-uno').addEventListener('click', () => unmDispatchAction({ type: 'CALL_UNO' }));
  document.getElementById('btn-unm-hub').addEventListener('click', () => onReturnHub());

  document.querySelectorAll('[data-unm-pick-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const color = btn.dataset.unmPickColor;
      document.getElementById('unm-color-modal').classList.add('hidden');
      if (unmPendingCard && unmPendingCard.card) {
        const card = unmPendingCard.card;
        unmPendingCard = null;
        unmOpenSwapOrDispatch(card, color);
      }
    });
  });

  document.getElementById('btn-unm-swap-cancel').addEventListener('click', () => {
    unmPendingCard = null;
    document.getElementById('unm-swap-modal').classList.add('hidden');
  });
}
