/**
 * Love Letter (16-Card Royal Court Deduction) engine & sunlit wood tabletop renderer.
 * Supports 2–4P multiplayer and Solo vs Bots with Wax Seal multi-round scoring.
 */
import { shuffleArray, showToast } from '../core/utils.js';
import { soundFX } from '../core/audio.js';
import { broadcastToGuests, netState, sendToHost } from '../core/network.js';

export const LL_META = {
  guard: { name: 'Guard', val: 1, count: 5, image: './assets/cards/ll_guard.svg', accent: '#526b8c', desc: 'Guess a rival card (2–8)' },
  priest: { name: 'Priest', val: 2, count: 2, image: './assets/cards/ll_priest.svg', accent: '#c98e2d', desc: 'Peek a rival hand' },
  baron: { name: 'Baron', val: 3, count: 2, image: './assets/cards/ll_baron.svg', accent: '#8f5838', desc: 'Compare hands; low out' },
  handmaid: { name: 'Handmaid', val: 4, count: 2, image: './assets/cards/ll_handmaid.svg', accent: '#1d8a68', desc: 'Immune until next turn' },
  prince: { name: 'Prince', val: 5, count: 2, image: './assets/cards/ll_prince.svg', accent: '#2c66c2', desc: 'Force discard & redraw' },
  king: { name: 'King', val: 6, count: 1, image: './assets/cards/ll_king.svg', accent: '#bf6f24', desc: 'Swap hand with rival' },
  countess: { name: 'Countess', val: 7, count: 1, image: './assets/cards/ll_countess.svg', accent: '#7c3f8a', desc: 'Must play w/ King/Prince' },
  princess: { name: 'Princess', val: 8, count: 1, image: './assets/cards/ll_princess.svg', accent: '#c93e6b', desc: 'Discard & you lose!' }
};

const LL_ORDER = ['guard', 'priest', 'baron', 'handmaid', 'prince', 'king', 'countess', 'princess'];

const llHost = {
  deck: [],
  burnedCard: null,
  publicBurned: [],
  players: [],
  currentTurnIndex: 0,
  tokensToWin: 4,
  roundNumber: 0,
  roundWinnerId: null,
  matchWinnerId: null,
  roundSummary: '',
  lastLog: 'Love Letter royal round started!',
  privatePeekFor: null,
  privatePeekInfo: null
};

let llClientView = null;
let llBotTimer = null;
let llPendingCardId = null;

export function llCleanupTimers() {
  if (llBotTimer) {
    clearTimeout(llBotTimer);
    llBotTimer = null;
  }
}

export function llResetClientView() {
  llCleanupTimers();
  llClientView = null;
  llPendingCardId = null;
}

function buildLlDeck() {
  const deck = [];
  let uid = 1;
  LL_ORDER.forEach((role) => {
    for (let i = 0; i < LL_META[role].count; i++) {
      deck.push({ id: `ll_${uid++}`, role });
    }
  });
  return shuffleArray(deck);
}

function llAlive() {
  return llHost.players.filter((p) => p.alive);
}

function llNextAlive(fromIdx) {
  const n = llHost.players.length;
  for (let s = 1; s <= n; s++) {
    const idx = (fromIdx + s) % n;
    if (llHost.players[idx].alive) return idx;
  }
  return fromIdx;
}

function discardSum(p) {
  return p.discards.reduce((sum, c) => sum + (LL_META[c.role]?.val || 0), 0);
}

function startTurnDraw(idx) {
  const p = llHost.players[idx];
  if (!p || !p.alive) return;
  p.protected = false;
  if (llHost.deck.length > 0) {
    p.hand.push(llHost.deck.pop());
  }
}

function finishRound(winner, reason) {
  winner.tokens = (winner.tokens || 0) + 1;
  llHost.roundWinnerId = winner.id;
  llHost.roundSummary = reason;
  llHost.lastLog = `${winner.name} earned a Wax Seal! (${reason})`;
  if (winner.tokens >= llHost.tokensToWin) {
    llHost.matchWinnerId = winner.id;
    llHost.lastLog = `${winner.name} won the Princess's favor (${winner.tokens} seals)!`;
  }
}

function checkRoundEnd() {
  const alive = llAlive();
  if (alive.length === 1) {
    finishRound(alive[0], 'Last courtier standing');
    return true;
  }
  if (llHost.deck.length === 0) {
    alive.sort((a, b) => {
      const av = a.hand[0] ? LL_META[a.hand[0].role].val : 0;
      const bv = b.hand[0] ? LL_META[b.hand[0].role].val : 0;
      if (bv !== av) return bv - av;
      return discardSum(b) - discardSum(a);
    });
    const w = alive[0];
    const wCard = w.hand[0] ? LL_META[w.hand[0].role].name : '?';
    finishRound(w, `Deck empty showdown (${wCard})`);
    return true;
  }
  return false;
}

function setupRound() {
  llHost.roundNumber += 1;
  llHost.deck = buildLlDeck();
  llHost.burnedCard = llHost.deck.pop();
  llHost.publicBurned = llHost.players.length === 2 ? [llHost.deck.pop(), llHost.deck.pop(), llHost.deck.pop()] : [];
  llHost.roundWinnerId = null;
  llHost.roundSummary = '';
  llHost.privatePeekFor = null;
  llHost.privatePeekInfo = null;

  llHost.players.forEach((p) => {
    p.alive = true;
    p.protected = false;
    p.discards = [];
    p.hand = [llHost.deck.pop()];
  });

  startTurnDraw(llHost.currentTurnIndex);
  const firstName = llHost.players[llHost.currentTurnIndex].name;
  llHost.lastLog = `Round ${llHost.roundNumber} dealt! ${firstName === 'You' ? 'Your' : `${firstName}'s`} turn.`;
  llBroadcastState();
  llScheduleBot();
}

export function llInitMatch(playerList, resetMatch = true) {
  netState.activeGame = 'loveletter';
  llCleanupTimers();
  llClientView = null;
  llPendingCardId = null;

  if (resetMatch || llHost.matchWinnerId) {
    llHost.roundNumber = 0;
    llHost.matchWinnerId = null;
    llHost.currentTurnIndex = 0;
    llHost.tokensToWin = playerList.length === 2 ? 5 : 4;
    llHost.players = playerList.map((p) => ({
      id: p.id,
      name: p.name,
      isBot: !!p.isBot,
      tokens: 0,
      alive: true,
      protected: false,
      hand: [],
      discards: []
    }));
  } else if (llHost.roundWinnerId) {
    const wIdx = llHost.players.findIndex((p) => p.id === llHost.roundWinnerId);
    if (wIdx >= 0) llHost.currentTurnIndex = wIdx;
  }

  setupRound();
}

function mustPlayCountess(hand) {
  const hasCountess = hand.some((c) => c.role === 'countess');
  const hasKP = hand.some((c) => c.role === 'king' || c.role === 'prince');
  return hasCountess && hasKP;
}

export function llProcessAction(playerId, action) {
  if (action.type === 'NEXT_ROUND' && playerId === 'p1') {
    llInitMatch(llHost.players, !!llHost.matchWinnerId);
    return;
  }
  if (action.type === 'CLEAR_PEEK') {
    if (llHost.privatePeekFor === playerId) {
      llHost.privatePeekFor = null;
      llHost.privatePeekInfo = null;
      llBroadcastState();
    }
    return;
  }
  if (llHost.roundWinnerId || llHost.matchWinnerId) return;

  const pIdx = llHost.players.findIndex((p) => p.id === playerId);
  if (pIdx !== llHost.currentTurnIndex) return;
  const actor = llHost.players[pIdx];
  if (!actor || !actor.alive) return;

  if (action.type !== 'PLAY_CARD') return;
  const cIdx = actor.hand.findIndex((c) => c.id === action.cardId);
  if (cIdx === -1) return;
  const card = actor.hand[cIdx];

  if (mustPlayCountess(actor.hand) && card.role !== 'countess') return;

  actor.hand.splice(cIdx, 1);
  actor.discards.push(card);

  const validTargets = llAlive().filter((p) => p.id !== actor.id && !p.protected);
  const target = validTargets.find((p) => p.id === action.targetId) || null;
  let log = `${actor.name} played ${LL_META[card.role].name} (${LL_META[card.role].val}).`;

  if (card.role === 'princess') {
    actor.alive = false;
    if (actor.hand.length) actor.discards.push(...actor.hand);
    actor.hand = [];
    log = `${actor.name} discarded the Princess and is OUT!`;
  } else if (card.role === 'countess') {
    log = `${actor.name} discarded the Countess (7).`;
  } else if (card.role === 'handmaid') {
    actor.protected = true;
    log = `${actor.name} played Handmaid — protected until next turn!`;
  } else if (card.role === 'guard') {
    const guessRole = LL_ORDER.includes(action.guessRole) && action.guessRole !== 'guard' ? action.guessRole : 'priest';
    if (!target) {
      log = `${actor.name} played Guard (no unprotected target).`;
    } else if (target.hand[0] && target.hand[0].role === guessRole) {
      target.alive = false;
      target.discards.push(...target.hand);
      target.hand = [];
      log = `${actor.name} guessed ${target.name} had ${LL_META[guessRole].name} — CORRECT! ${target.name} is OUT!`;
    } else {
      log = `${actor.name} guessed ${target.name} had ${LL_META[guessRole].name} — missed!`;
    }
  } else if (card.role === 'priest') {
    if (!target) {
      log = `${actor.name} played Priest (no unprotected target).`;
    } else {
      const seenRole = target.hand[0] ? target.hand[0].role : 'guard';
      if (!actor.isBot) {
        llHost.privatePeekFor = actor.id;
        llHost.privatePeekInfo = { targetName: target.name, role: seenRole };
      }
      log = `${actor.name} peeked secretly at ${target.name}'s card.`;
    }
  } else if (card.role === 'baron') {
    if (!target) {
      log = `${actor.name} played Baron (no unprotected target).`;
    } else {
      const myVal = actor.hand[0] ? LL_META[actor.hand[0].role].val : 0;
      const tVal = target.hand[0] ? LL_META[target.hand[0].role].val : 0;
      if (myVal > tVal) {
        target.alive = false;
        target.discards.push(...target.hand);
        target.hand = [];
        log = `${actor.name} won Baron duel vs ${target.name}! ${target.name} is OUT!`;
      } else if (tVal > myVal) {
        actor.alive = false;
        actor.discards.push(...actor.hand);
        actor.hand = [];
        log = `${target.name} beat ${actor.name} in Baron duel! ${actor.name} is OUT!`;
      } else {
        log = `${actor.name} and ${target.name} tied Baron duel!`;
      }
    }
  } else if (card.role === 'prince') {
    // Prince can target self (mandatory if all opponents protected)
    const princeTarget = (action.targetId === actor.id ? actor : target) || actor;
    const dropped = princeTarget.hand.pop();
    if (dropped) princeTarget.discards.push(dropped);
    if (dropped && dropped.role === 'princess') {
      princeTarget.alive = false;
      log = `${actor.name}'s Prince forced ${princeTarget.name} to drop the PRINCESS — OUT!`;
    } else {
      const replacement = llHost.deck.length > 0 ? llHost.deck.pop() : llHost.burnedCard;
      if (replacement) {
        princeTarget.hand.push(replacement);
        if (replacement === llHost.burnedCard) llHost.burnedCard = null;
      }
      log = `${actor.name} forced ${princeTarget.name} to discard ${dropped ? LL_META[dropped.role].name : 'card'} & redraw.`;
    }
  } else if (card.role === 'king') {
    if (!target) {
      log = `${actor.name} played King (no unprotected target).`;
    } else {
      const tmp = actor.hand;
      actor.hand = target.hand;
      target.hand = tmp;
      log = `${actor.name} traded hands with ${target.name}!`;
    }
  }

  llHost.lastLog = log;
  if (!checkRoundEnd()) {
    llHost.currentTurnIndex = llNextAlive(pIdx);
    startTurnDraw(llHost.currentTurnIndex);
  }
  llBroadcastState();
  llScheduleBot();
}

function llScheduleBot() {
  llCleanupTimers();
  if (netState.activeGame !== 'loveletter' || llHost.roundWinnerId || llHost.matchWinnerId) return;
  const bot = llHost.players[llHost.currentTurnIndex];
  if (!bot || !bot.isBot || !bot.alive) return;

  llBotTimer = setTimeout(() => {
    if (netState.activeGame !== 'loveletter' || llHost.roundWinnerId || llHost.matchWinnerId) return;
    const active = llHost.players[llHost.currentTurnIndex];
    if (!active || !active.isBot || !active.alive || active.hand.length === 0) return;

    const forceCountess = mustPlayCountess(active.hand);
    let playCard;
    if (forceCountess) {
      playCard = active.hand.find((c) => c.role === 'countess');
    } else {
      const nonPrincess = active.hand.filter((c) => c.role !== 'princess');
      nonPrincess.sort((a, b) => LL_META[a.role].val - LL_META[b.role].val);
      playCard = nonPrincess[0] || active.hand[0];
    }

    const targets = llAlive().filter((p) => p.id !== active.id && !p.protected);
    const chosenTarget = targets.length > 0 ? targets[Math.floor(Math.random() * targets.length)] : null;
    const guessPool = LL_ORDER.filter((r) => r !== 'guard');
    const guessRole = guessPool[Math.floor(Math.random() * guessPool.length)];

    llProcessAction(active.id, {
      type: 'PLAY_CARD',
      cardId: playCard.id,
      targetId: chosenTarget ? chosenTarget.id : (playCard.role === 'prince' ? active.id : undefined),
      guessRole
    });
  }, 1150);
}

function llBuildFilteredState(recipientId) {
  const recipient = llHost.players.find((p) => p.id === recipientId) || llHost.players[0];
  const active = llHost.players[llHost.currentTurnIndex];
  const revealAll = !!llHost.roundWinnerId || !!llHost.matchWinnerId;

  return {
    type: 'LL_STATE',
    roundNumber: llHost.roundNumber,
    tokensToWin: llHost.tokensToWin,
    yourPlayerId: recipient.id,
    yourHand: recipient.hand.map((c) => ({ ...c })),
    yourAlive: recipient.alive,
    deckCount: llHost.deck.length,
    publicBurned: llHost.publicBurned.map((c) => ({ ...c })),
    currentTurnPlayerId: active ? active.id : null,
    roundWinnerId: llHost.roundWinnerId,
    matchWinnerId: llHost.matchWinnerId,
    roundSummary: llHost.roundSummary,
    lastLog: llHost.lastLog,
    peekInfo: llHost.privatePeekFor === recipient.id ? { ...llHost.privatePeekInfo } : null,
    playersSummary: llHost.players.map((p) => ({
      id: p.id,
      name: p.name,
      alive: p.alive,
      protected: p.protected,
      tokens: p.tokens || 0,
      cardCount: p.hand.length,
      discards: p.discards.map((c) => ({ ...c })),
      revealedRole: revealAll && p.hand[0] ? p.hand[0].role : null
    }))
  };
}

function llBroadcastState() {
  llApplyClientState(llBuildFilteredState('p1'));
  broadcastToGuests((pid) => llBuildFilteredState(pid));
}

export function llDispatchAction(action) {
  if (netState.mode === 'guest') sendToHost({ type: 'LL_ACTION', action });
  else llProcessAction('p1', action);
}

function llCreateCardEl(card, { playable = false, size = 'hand', onClick = null } = {}) {
  const meta = LL_META[card.role] || LL_META.guard;
  const sz = size === 'mini' ? 'w-11 h-16' : 'card-size-hand';
  const el = document.createElement('div');
  el.className = `game-card ll-printed-card ${sz} shrink-0 ${playable ? 'cursor-pointer hover:-translate-y-3' : ''}`;
  el.style.setProperty('--ll-accent', meta.accent);
  if (size === 'mini') {
    el.innerHTML = `
      <div class="ll-card-frame p-0.5 text-center">
        <span class="ll-rank-badge text-[9px] w-4 h-4">${meta.val}</span>
        <img src="${meta.image}" alt="${meta.name}" class="w-full h-7 object-cover rounded mt-0.5" draggable="false" />
        <div class="text-[7px] font-bold text-[#3b1e0d] truncate leading-none mt-0.5">${meta.name}</div>
      </div>
    `;
  } else {
    el.innerHTML = `
      <div class="card-linen-grain"></div>
      <div class="card-sheen"></div>
      <div class="ll-card-frame">
        <div class="ek-card-header">
          <span class="ll-rank-badge">${meta.val}</span>
          <span class="ek-card-title">${meta.name}</span>
        </div>
        <div class="ek-card-art-window">
          <img src="${meta.image}" alt="${meta.name}" class="ek-card-art-img" draggable="false" />
        </div>
        <div class="ek-card-rule">${meta.desc}</div>
      </div>
    `;
  }
  if (onClick && playable) el.addEventListener('click', onClick);
  return el;
}

function llOpenActionModal(card) {
  if (!llClientView) return;
  llPendingCardId = card.id;
  const meta = LL_META[card.role];
  const aliveOpps = llClientView.playersSummary.filter((p) => p.id !== llClientView.yourPlayerId && p.alive && !p.protected);

  // If no valid rival targets and NOT Prince, play with no effect directly
  if (aliveOpps.length === 0 && card.role !== 'prince') {
    llDispatchAction({ type: 'PLAY_CARD', cardId: card.id });
    return;
  }

  document.getElementById('ll-action-title').textContent = `${meta.name} (${meta.val})`;
  const guessWrap = document.getElementById('ll-guess-wrap');
  guessWrap.classList.toggle('hidden', card.role !== 'guard');

  const targetsBox = document.getElementById('ll-target-buttons');
  targetsBox.innerHTML = '';

  const pool = [...aliveOpps];
  if (card.role === 'prince') {
    const me = llClientView.playersSummary.find((p) => p.id === llClientView.yourPlayerId);
    if (me) pool.push({ ...me, name: `${me.name} (You)` });
  }

  pool.forEach((t) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'parch-btn-amber w-full py-2.5 px-4 rounded-xl text-xs';
    btn.textContent = t.name;
    btn.addEventListener('click', () => {
      const guessRole = document.getElementById('ll-guess-select').value;
      document.getElementById('ll-action-modal').classList.add('hidden');
      llDispatchAction({ type: 'PLAY_CARD', cardId: llPendingCardId, targetId: t.id, guessRole });
      llPendingCardId = null;
    });
    targetsBox.appendChild(btn);
  });

  document.getElementById('ll-action-modal').classList.remove('hidden');
}

export function llApplyClientState(state) {
  const prev = llClientView;
  llClientView = state;
  if (!prev || prev.lastLog !== state.lastLog) {
    if (state.matchWinnerId || state.roundWinnerId) soundFX.win();
    else soundFX.cardPlay();
  }

  document.body.classList.add('in-game');
  ['lobby-view', 'ek-game-view', 'uno-game-view', 'unm-game-view', 'coup-game-view', 'ludo-game-view'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });
  document.getElementById('ll-game-view').classList.remove('hidden');

  const isMyTurn = state.currentTurnPlayerId === state.yourPlayerId && state.yourAlive && !state.roundWinnerId && !state.matchWinnerId;
  const active = state.playersSummary.find((p) => p.id === state.currentTurnPlayerId);

  document.getElementById('ll-log-banner').textContent = state.lastLog;
  document.getElementById('ll-deck-count').textContent = state.deckCount;

  const ribbon = document.getElementById('ll-turn-pill');
  if (state.matchWinnerId) {
    const w = state.playersSummary.find((p) => p.id === state.matchWinnerId);
    ribbon.textContent = `${w ? w.name : 'Winner'} Won the Match!`;
    ribbon.className = 'parchment-ribbon is-my-turn';
  } else if (state.roundWinnerId) {
    const w = state.playersSummary.find((p) => p.id === state.roundWinnerId);
    ribbon.textContent = `${w ? w.name : 'Winner'} Wins Round ${state.roundNumber}!`;
    ribbon.className = 'parchment-ribbon is-my-turn';
  } else if (!state.yourAlive) {
    ribbon.textContent = 'Eliminated · Spectating';
    ribbon.className = 'parchment-ribbon is-danger';
  } else if (isMyTurn) {
    ribbon.textContent = mustPlayCountess(state.yourHand) ? 'Must Play Countess (7)!' : 'Your Turn · Play 1 Card';
    ribbon.className = 'parchment-ribbon is-my-turn';
  } else {
    ribbon.textContent = `${active ? active.name : 'Opponent'}'s Turn`;
    ribbon.className = 'parchment-ribbon';
  }

  // Opponents with wax seal count & discard history
  const oppEl = document.getElementById('ll-opponents-container');
  oppEl.innerHTML = '';
  state.playersSummary.filter((p) => p.id !== state.yourPlayerId).forEach((opp) => {
    const isTurn = opp.id === state.currentTurnPlayerId && opp.alive && !state.roundWinnerId;
    const seat = document.createElement('div');
    seat.className = `opp-coaster-seat ${!opp.alive ? 'is-dead' : ''} ${isTurn ? 'is-turn' : ''}`;
    const shieldBadge = opp.protected ? '<span class="px-1.5 py-0.5 text-[9px] font-bold rounded-full bg-[#14745e] text-[#fffaf0]">SAFE</span>' : '';
    const outBadge = !opp.alive ? '<span class="px-1.5 py-0.5 text-[9px] font-bold rounded-full bg-[#b82924] text-[#fffaf0]">OUT</span>' : '';
    const discardSummary = opp.discards.map((d) => LL_META[d.role]?.val).join(', ');
    seat.innerHTML = `
      <div class="opp-coaster-pill">
        <span class="truncate">${opp.name} · ♥${opp.tokens}</span>
        ${shieldBadge}${outBadge}
      </div>
      <div class="text-[10px] font-bold text-[#fff6dc] bg-[#36190a]/65 border border-[#ebc272]/40 px-2 py-0.5 rounded-full">
        ${opp.alive ? `Played: ${discardSummary || '—'}` : 'Eliminated'}
      </div>
    `;
    oppEl.appendChild(seat);
  });

  // Public clue cards (2P) & recent discard deduction tray
  const clueRow = document.getElementById('ll-public-clues');
  clueRow.innerHTML = '';
  if (state.publicBurned && state.publicBurned.length > 0) {
    state.publicBurned.forEach((c) => clueRow.appendChild(llCreateCardEl(c, { size: 'mini' })));
  } else {
    const allDiscards = state.playersSummary.flatMap((p) => p.discards).slice(-6);
    if (allDiscards.length === 0) {
      clueRow.innerHTML = '<span class="text-[11px] font-bold text-[#724b2e]">Played cards appear here for deduction</span>';
    } else {
      allDiscards.forEach((c) => clueRow.appendChild(llCreateCardEl(c, { size: 'mini' })));
    }
  }

  // Local Hand
  const me = state.playersSummary.find((p) => p.id === state.yourPlayerId);
  document.getElementById('ll-local-name').textContent = `${me ? me.name : 'You'} · Seals ${me ? me.tokens : 0}/${state.tokensToWin}`;
  document.getElementById('ll-local-status').textContent = me && me.protected ? 'Protected' : state.yourAlive ? `Round ${state.roundNumber}` : 'OUT';
  const handEl = document.getElementById('ll-local-hand');
  handEl.innerHTML = '';
  const forceCountess = mustPlayCountess(state.yourHand);
  state.yourHand.forEach((card) => {
    const canPlay = isMyTurn && (!forceCountess || card.role === 'countess');
    handEl.appendChild(llCreateCardEl(card, {
      playable: canPlay,
      onClick: () => {
        if (!canPlay) {
          showToast('Must play Countess when holding King or Prince!', 'warn');
          return;
        }
        if (['handmaid', 'countess', 'princess'].includes(card.role)) {
          llDispatchAction({ type: 'PLAY_CARD', cardId: card.id });
        } else {
          llOpenActionModal(card);
        }
      }
    }));
  });

  // Priest Private Peek Modal
  const peekModal = document.getElementById('ll-peek-modal');
  if (state.peekInfo) {
    document.getElementById('ll-peek-title').textContent = `${state.peekInfo.targetName}'s Secret Card`;
    const slot = document.getElementById('ll-peek-card-slot');
    slot.innerHTML = '';
    slot.appendChild(llCreateCardEl({ id: 'peek', role: state.peekInfo.role }, { playable: false }));
    peekModal.classList.remove('hidden');
  } else {
    peekModal.classList.add('hidden');
  }

  // Round / Match Complete Modal
  const winnerModal = document.getElementById('winner-modal');
  const winId = state.matchWinnerId || state.roundWinnerId;
  if (winId && netState.activeGame === 'loveletter') {
    const w = state.playersSummary.find((p) => p.id === winId);
    document.getElementById('winner-title').textContent = state.matchWinnerId
      ? `${w ? w.name : 'Player'} Wins the Match!`
      : `${w ? w.name : 'Player'} Takes Round ${state.roundNumber}`;
    document.getElementById('winner-subtitle').textContent = state.roundSummary || `First to ${state.tokensToWin} Wax Seals`;
    document.getElementById('scoreboard-list').innerHTML = [...state.playersSummary]
      .sort((a, b) => b.tokens - a.tokens)
      .map((p, i) => `
        <div class="flex items-center justify-between py-1.5 border-b border-dashed border-[#c9ac82] last:border-0">
          <span class="font-display font-bold text-[#3b1e0d]">${i + 1}. ${p.name} ${p.revealedRole ? `(${LL_META[p.revealedRole].name})` : ''}</span>
          <span class="font-display font-bold text-[#b82924]">♥ ${p.tokens}/${state.tokensToWin}</span>
        </div>
      `).join('');
    const playAgainBtn = document.getElementById('btn-play-again');
    const hubBtn = document.getElementById('btn-modal-hub');
    playAgainBtn.disabled = netState.mode === 'guest';
    playAgainBtn.textContent = netState.mode === 'guest'
      ? 'Waiting for Host...'
      : state.matchWinnerId ? 'Play New Match' : 'Deal Next Round';
    hubBtn.classList.toggle('hidden', netState.mode === 'guest');
    winnerModal.classList.remove('hidden');
  } else if (netState.activeGame === 'loveletter') {
    winnerModal.classList.add('hidden');
  }
}

export function initLlUI({ onReturnHub }) {
  document.getElementById('btn-ll-hub').addEventListener('click', () => onReturnHub());
  document.getElementById('btn-ll-cancel').addEventListener('click', () => {
    llPendingCardId = null;
    document.getElementById('ll-action-modal').classList.add('hidden');
  });
  document.getElementById('btn-ll-close-peek').addEventListener('click', () => {
    document.getElementById('ll-peek-modal').classList.add('hidden');
    llDispatchAction({ type: 'CLEAR_PEEK' });
  });
}
