/**
 * Exploding Kittens game engine, 3D cardstock renderer, and client state UI.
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

export const EK_CARD_META = {
  bomb: {
    name: 'Bomb Kitten',
    image: './assets/cards/ek_bomb.jpg',
    pip: '<circle cx="8" cy="10" r="5" fill="currentColor"/><path d="M10 5l2-3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    desc: 'Explode without Defuse!',
    accent: '#b82924'
  },
  defuse: {
    name: 'Defuse',
    image: './assets/cards/ek_defuse.jpg',
    pip: '<path d="M4 12l8-8M7 3h3l3 3v3" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
    desc: 'Save & re-hide Kitten',
    accent: '#28854e'
  },
  nope: {
    name: 'Nope!',
    image: './assets/cards/ek_nope.jpg',
    pip: '<path d="M5 5l6 6M11 5l-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    desc: 'Cancel any action!',
    accent: '#b82924'
  },
  attack: {
    name: 'Attack',
    image: './assets/cards/ek_attack.jpg',
    pip: '<path d="M9 2L4 9h4l-1 5 5-7H8l1-5z" fill="currentColor"/>',
    desc: 'End turn; next +2',
    accent: '#d97706'
  },
  skip: {
    name: 'Skip',
    image: './assets/cards/ek_skip.jpg',
    pip: '<path d="M4 4l5 4-5 4V4zM10 4h2v8h-2V4z" fill="currentColor"/>',
    desc: 'End turn, no draw',
    accent: '#2b73c9'
  },
  favor: {
    name: 'Favor',
    image: './assets/cards/ek_favor.svg',
    pip: '<path d="M8 13s-4.5-2.7-4.5-6a2.5 2.5 0 0 1 4.5-1.4A2.5 2.5 0 0 1 12.5 7C12.5 10.3 8 13 8 13z" fill="currentColor"/>',
    desc: 'Take 1 rival card',
    accent: '#4a5db5'
  },
  shuffle: {
    name: 'Shuffle',
    image: './assets/cards/ek_shuffle.jpg',
    pip: '<path d="M3 5h3l5 6h2M3 11h3l1.5-2M10 5h3" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/>',
    desc: 'Shuffle the deck',
    accent: '#8a5e34'
  },
  future: {
    name: 'Future',
    image: './assets/cards/ek_future.svg',
    pip: '<path d="M2 8s2.5-4 6-4 6 4 6 4-2.5 4-6 4-6-4-6-4z" stroke="currentColor" stroke-width="1.6" fill="none"/><circle cx="8" cy="8" r="1.8" fill="currentColor"/>',
    desc: 'Peek top 3 cards',
    accent: '#7c4ab5'
  },
  cat_taco: {
    name: 'Taco Cat',
    image: './assets/cards/ek_cat_taco.jpg',
    pip: '<path d="M3 11a5 5 0 0 1 10 0H3z" fill="currentColor"/>',
    desc: 'Pair/trio to steal',
    accent: '#cc8d14'
  },
  cat_melon: {
    name: 'Melon Cat',
    image: './assets/cards/ek_cat_melon.jpg',
    pip: '<path d="M3 7a5 5 0 0 0 10 0H3z" fill="currentColor"/>',
    desc: 'Pair/trio to steal',
    accent: '#4e9632'
  },
  cat_beard: {
    name: 'Beard Cat',
    image: './assets/cards/ek_cat_beard.jpg',
    pip: '<path d="M4 6a4 4 0 0 0 8 0L8 13 4 6z" fill="currentColor"/>',
    desc: 'Pair/trio to steal',
    accent: '#bf6524'
  },
  cat_rainbow: {
    name: 'Rainbow',
    image: './assets/cards/ek_cat_rainbow.jpg',
    pip: '<path d="M3 11a5 5 0 0 1 10 0M5 11a3 3 0 0 1 6 0" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/>',
    desc: 'Pair/trio to steal',
    accent: '#c74c86'
  }
};

export const ekHost = {
  deck: [],
  discardPile: [],
  players: [],
  currentTurnIndex: 0,
  turnsRemaining: 1,
  pendingAction: null,
  nopeTimerInterval: null,
  pendingDefusePlayerId: null,
  pendingFavor: null,
  privateFutureFor: null,
  privateFutureCards: [],
  lastLog: 'Exploding Kittens started!',
  winnerId: null,
  roundId: 0,
  shuffleSeq: 0
};

let ekClientView = null;
let ekSelectedCardIds = [];
let ekClientNopeInterval = null;
let ekPendingTargetMode = null;

export function ekCleanupTimers() {
  if (ekHost.nopeTimerInterval) {
    clearInterval(ekHost.nopeTimerInterval);
    ekHost.nopeTimerInterval = null;
  }
  if (ekClientNopeInterval) {
    clearInterval(ekClientNopeInterval);
    ekClientNopeInterval = null;
  }
}

export function ekResetClientView() {
  ekClientView = null;
  ekSelectedCardIds = [];
  ekPendingTargetMode = null;
}

function ekBuildDeck(playerCount) {
  const base = [];
  let uid = 1;
  const add = (type, count) => {
    for (let i = 0; i < count; i++) base.push({ id: `ek_${uid++}`, type });
  };
  add('nope', 4);
  add('attack', 4);
  add('skip', 4);
  add('favor', 4);
  add('shuffle', 4);
  add('future', 5);
  add('cat_taco', 4);
  add('cat_melon', 4);
  add('cat_beard', 4);
  add('cat_rainbow', 4);
  add('defuse', Math.max(2, 6 - playerCount));
  return shuffleArray(base);
}

export function ekInitMatch(playerList, resetWins = true) {
  netState.activeGame = 'ek';
  ekCleanupTimers();
  ekResetClientView();

  const prevWins = {};
  if (!resetWins) {
    ekHost.players.forEach((p) => { prevWins[p.id] = p.wins || 0; });
  }

  ekHost.roundId += 1;
  ekHost.deck = ekBuildDeck(playerList.length);
  ekHost.discardPile = [];
  ekHost.currentTurnIndex = 0;
  ekHost.turnsRemaining = 1;
  ekHost.pendingAction = null;
  ekHost.pendingDefusePlayerId = null;
  ekHost.pendingFavor = null;
  ekHost.privateFutureFor = null;
  ekHost.privateFutureCards = [];
  ekHost.winnerId = null;

  let defuseUid = 900;
  ekHost.players = playerList.map((p) => ({
    id: p.id,
    name: p.name,
    isBot: !!p.isBot,
    alive: true,
    wins: prevWins[p.id] || 0,
    hand: [{ id: `ek_def_${defuseUid++}`, type: 'defuse' }]
  }));

  for (const p of ekHost.players) {
    for (let i = 0; i < 4; i++) {
      if (ekHost.deck.length > 0) p.hand.push(ekHost.deck.pop());
    }
  }

  const bombCount = Math.max(1, playerList.length - 1);
  for (let b = 0; b < bombCount; b++) {
    ekHost.deck.push({ id: `ek_bomb_${b + 1}`, type: 'bomb' });
  }
  ekHost.deck = shuffleArray(ekHost.deck);
  ekHost.lastLog = `Dealt 5 cards each & shuffled ${bombCount} Exploding Kitten${bombCount > 1 ? 's' : ''} into the deck!`;

  ekBroadcastState();
  ekScheduleBotIfNeeded();
}

function ekNextAliveIndex(fromIndex) {
  const n = ekHost.players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (fromIndex + step) % n;
    if (ekHost.players[idx].alive) return idx;
  }
  return fromIndex;
}

function ekCheckWinCondition() {
  const alivePlayers = ekHost.players.filter((p) => p.alive);
  if (alivePlayers.length === 1) {
    const winner = alivePlayers[0];
    winner.wins = (winner.wins || 0) + 1;
    ekHost.winnerId = winner.id;
    ekHost.lastLog = `🏆 ${winner.name} survived all Exploding Kittens and won!`;
    return true;
  }
  return false;
}

function ekStartNopeWindow(pendingAction) {
  if (ekHost.nopeTimerInterval) clearInterval(ekHost.nopeTimerInterval);
  ekHost.pendingAction = {
    ...pendingAction,
    nopeCount: 0,
    expiresAt: Date.now() + 4000
  };
  ekHost.lastLog = `${pendingAction.actorName} played ${pendingAction.label}! (4s to NOPE)`;
  ekBroadcastState();

  ekHost.players.forEach((bot) => {
    if (bot.isBot && bot.alive && bot.id !== pendingAction.actorId) {
      const nopeCard = bot.hand.find((c) => c.type === 'nope');
      const isTargeted = pendingAction.targetId === bot.id || pendingAction.kind === 'attack';
      if (nopeCard && isTargeted && Math.random() < 0.45) {
        setTimeout(() => {
          if (ekHost.pendingAction && ekHost.pendingAction.nopeCount % 2 === 0) {
            ekProcessAction(bot.id, { type: 'PLAY_NOPE' });
          }
        }, 1100);
      }
    }
  });

  ekHost.nopeTimerInterval = setInterval(() => {
    if (!ekHost.pendingAction) {
      clearInterval(ekHost.nopeTimerInterval);
      ekHost.nopeTimerInterval = null;
      return;
    }
    if (Date.now() >= ekHost.pendingAction.expiresAt) {
      clearInterval(ekHost.nopeTimerInterval);
      ekHost.nopeTimerInterval = null;
      const resolved = ekHost.pendingAction;
      ekHost.pendingAction = null;
      ekResolvePendingAction(resolved);
    }
  }, 200);
}

function ekResolvePendingAction(act) {
  if (act.nopeCount % 2 === 1) {
    ekHost.lastLog = `🛑 ${act.label} by ${act.actorName} was NOPED!`;
    ekBroadcastState();
    ekScheduleBotIfNeeded();
    return;
  }

  const actor = ekHost.players.find((p) => p.id === act.actorId);
  if (!actor || !actor.alive) {
    ekBroadcastState();
    return;
  }

  if (act.kind === 'skip') {
    ekHost.lastLog = `⏭️ ${actor.name} skipped a turn!`;
    ekFinishSingleTurn();
  } else if (act.kind === 'attack') {
    const carried = ekHost.turnsRemaining > 1 ? ekHost.turnsRemaining : 0;
    ekHost.currentTurnIndex = ekNextAliveIndex(ekHost.currentTurnIndex);
    ekHost.turnsRemaining = carried + 2;
    const victim = ekHost.players[ekHost.currentTurnIndex];
    ekHost.lastLog = `⚔️ ${actor.name} attacked! ${victim.name} must take ${ekHost.turnsRemaining} turns!`;
    ekBroadcastState();
    ekScheduleBotIfNeeded();
  } else if (act.kind === 'shuffle') {
    ekHost.deck = shuffleArray(ekHost.deck);
    ekHost.shuffleSeq += 1;
    ekHost.lastLog = `🔀 ${actor.name} shuffled the Draw Deck!`;
    ekBroadcastState();
    ekScheduleBotIfNeeded();
  } else if (act.kind === 'future') {
    const top3 = ekHost.deck.slice(-3).reverse();
    ekHost.privateFutureFor = actor.id;
    ekHost.privateFutureCards = top3;
    ekHost.lastLog = `🔮 ${actor.name} peeked at the top ${top3.length} cards!`;
    ekBroadcastState();
    ekScheduleBotIfNeeded();
  } else if (act.kind === 'favor') {
    const target = ekHost.players.find((p) => p.id === act.targetId && p.alive);
    if (!target || target.hand.length === 0) {
      ekHost.lastLog = `🤝 ${actor.name} played Favor, but target had no cards.`;
      ekBroadcastState();
      ekScheduleBotIfNeeded();
      return;
    }
    if (target.isBot) {
      const idx = Math.floor(Math.random() * target.hand.length);
      const [gifted] = target.hand.splice(idx, 1);
      actor.hand.push(gifted);
      ekHost.lastLog = `🤝 ${target.name} gave a card to ${actor.name}!`;
      ekBroadcastState();
      ekScheduleBotIfNeeded();
    } else {
      ekHost.pendingFavor = { requesterId: actor.id, requesterName: actor.name, targetId: target.id };
      ekHost.lastLog = `🤝 Waiting for ${target.name} to choose a Favor card for ${actor.name}...`;
      ekBroadcastState();
    }
  } else if (act.kind === 'combo2') {
    const target = ekHost.players.find((p) => p.id === act.targetId && p.alive);
    if (target && target.hand.length > 0) {
      const idx = Math.floor(Math.random() * target.hand.length);
      const [stolen] = target.hand.splice(idx, 1);
      actor.hand.push(stolen);
      ekHost.lastLog = `🐱 ${actor.name} stole a random card from ${target.name}!`;
    } else {
      ekHost.lastLog = `🐱 ${actor.name}'s Cat Pair found no cards to steal.`;
    }
    ekBroadcastState();
    ekScheduleBotIfNeeded();
  } else if (act.kind === 'combo3') {
    const target = ekHost.players.find((p) => p.id === act.targetId && p.alive);
    if (target) {
      const foundIdx = target.hand.findIndex((c) => c.type === act.demandType);
      const meta = EK_CARD_META[act.demandType];
      if (foundIdx !== -1) {
        const [stolen] = target.hand.splice(foundIdx, 1);
        actor.hand.push(stolen);
        ekHost.lastLog = `🔥 ${actor.name} demanded ${meta ? meta.name : act.demandType} and took it from ${target.name}!`;
      } else {
        ekHost.lastLog = `💨 ${target.name} didn't have ${meta ? meta.name : act.demandType}!`;
      }
    }
    ekBroadcastState();
    ekScheduleBotIfNeeded();
  }
}

function ekFinishSingleTurn() {
  ekHost.turnsRemaining -= 1;
  if (ekHost.turnsRemaining <= 0) {
    ekHost.currentTurnIndex = ekNextAliveIndex(ekHost.currentTurnIndex);
    ekHost.turnsRemaining = 1;
  }
  ekBroadcastState();
  ekScheduleBotIfNeeded();
}

export function ekProcessAction(playerId, action) {
  if (action.type === 'NEXT_ROUND' && playerId === 'p1') {
    ekInitMatch(ekHost.players, false);
    return;
  }
  if (ekHost.winnerId) return;

  const playerIdx = ekHost.players.findIndex((p) => p.id === playerId);
  if (playerIdx === -1) return;
  const player = ekHost.players[playerIdx];

  if (action.type === 'CLEAR_FUTURE') {
    if (ekHost.privateFutureFor === playerId) {
      ekHost.privateFutureFor = null;
      ekHost.privateFutureCards = [];
      ekBroadcastState();
    }
    return;
  }

  if (action.type === 'PLAY_NOPE') {
    if (!ekHost.pendingAction || !player.alive) return;
    const nopeIdx = player.hand.findIndex((c) => c.type === 'nope');
    if (nopeIdx === -1) return;
    const [nopeCard] = player.hand.splice(nopeIdx, 1);
    ekHost.discardPile.push(nopeCard);
    ekHost.pendingAction.nopeCount += 1;
    ekHost.pendingAction.expiresAt = Date.now() + 3500;
    const isYup = ekHost.pendingAction.nopeCount % 2 === 0;
    ekHost.lastLog = isYup
      ? `✅ ${player.name} played YUP! (${ekHost.pendingAction.label} is back ON!)`
      : `🛑 ${player.name} played NOPE! (${ekHost.pendingAction.label} cancelled unless YUP'd!)`;
    ekBroadcastState();
    return;
  }

  if (action.type === 'PLACE_BOMB') {
    if (ekHost.pendingDefusePlayerId !== playerId) return;
    const pos = Math.max(0, Math.min(ekHost.deck.length, Number(action.position) || 0));
    const insertIndex = ekHost.deck.length - pos;
    ekHost.deck.splice(insertIndex, 0, { id: `ek_bomb_${Date.now()}`, type: 'bomb' });
    ekHost.pendingDefusePlayerId = null;
    ekHost.lastLog = `🔧 ${player.name} defused the Kitten and hid it back in the deck!`;
    ekFinishSingleTurn();
    return;
  }

  if (action.type === 'GIVE_FAVOR_CARD') {
    if (!ekHost.pendingFavor || ekHost.pendingFavor.targetId !== playerId) return;
    const cardIdx = player.hand.findIndex((c) => c.id === action.cardId);
    if (cardIdx === -1) return;
    const [given] = player.hand.splice(cardIdx, 1);
    const requester = ekHost.players.find((p) => p.id === ekHost.pendingFavor.requesterId);
    if (requester) requester.hand.push(given);
    ekHost.lastLog = `🤝 ${player.name} handed a card to ${ekHost.pendingFavor.requesterName}.`;
    ekHost.pendingFavor = null;
    ekBroadcastState();
    ekScheduleBotIfNeeded();
    return;
  }

  if (ekHost.pendingAction || ekHost.pendingDefusePlayerId || ekHost.pendingFavor) return;
  if (playerIdx !== ekHost.currentTurnIndex || !player.alive) return;

  if (action.type === 'DRAW_CARD') {
    if (ekHost.deck.length === 0) return;
    const drawn = ekHost.deck.pop();
    if (drawn.type === 'bomb') {
      const defuseIdx = player.hand.findIndex((c) => c.type === 'defuse');
      if (defuseIdx !== -1) {
        const [defCard] = player.hand.splice(defuseIdx, 1);
        ekHost.discardPile.push(defCard);
        if (player.isBot) {
          const randPos = Math.floor(Math.random() * (ekHost.deck.length + 1));
          ekHost.deck.splice(randPos, 0, drawn);
          ekHost.lastLog = `🔧 ${player.name} drew an Exploding Kitten and DEFUSED it!`;
          ekFinishSingleTurn();
        } else {
          ekHost.pendingDefusePlayerId = player.id;
          ekHost.lastLog = `💣 ${player.name} drew an Exploding Kitten and used a Defuse!`;
          ekBroadcastState();
        }
      } else {
        player.alive = false;
        ekHost.discardPile.push(drawn, ...player.hand);
        player.hand = [];
        ekHost.lastLog = `💥 BOOM! ${player.name} drew an Exploding Kitten with no Defuse!`;
        if (!ekCheckWinCondition()) {
          ekHost.currentTurnIndex = ekNextAliveIndex(ekHost.currentTurnIndex);
          ekHost.turnsRemaining = 1;
        }
        ekBroadcastState();
        ekScheduleBotIfNeeded();
      }
    } else {
      player.hand.push(drawn);
      ekHost.lastLog = `${player.name} drew a safe card.`;
      ekFinishSingleTurn();
    }
    return;
  }

  if (action.type === 'PLAY_CARDS') {
    const ids = Array.isArray(action.cardIds) ? action.cardIds : [];
    if (ids.length === 0) return;
    const cards = ids.map((id) => player.hand.find((c) => c.id === id)).filter(Boolean);
    if (cards.length !== ids.length) return;

    if (cards.length === 1) {
      const card = cards[0];
      if (!['skip', 'attack', 'shuffle', 'future', 'favor'].includes(card.type)) return;
      player.hand = player.hand.filter((c) => c.id !== card.id);
      ekHost.discardPile.push(card);
      const meta = EK_CARD_META[card.type];
      ekStartNopeWindow({
        kind: card.type,
        actorId: player.id,
        actorName: player.name,
        targetId: action.targetId || null,
        label: meta ? meta.name : card.type
      });
      return;
    }

    if ((cards.length === 2 || cards.length === 3) && cards.every((c) => c.type === cards[0].type && c.type.startsWith('cat_'))) {
      const idSet = new Set(ids);
      player.hand = player.hand.filter((c) => !idSet.has(c.id));
      ekHost.discardPile.push(...cards);
      const meta = EK_CARD_META[cards[0].type];
      ekStartNopeWindow({
        kind: cards.length === 2 ? 'combo2' : 'combo3',
        actorId: player.id,
        actorName: player.name,
        targetId: action.targetId || null,
        demandType: action.demandType || 'defuse',
        label: `${cards.length}x ${meta ? meta.name : 'Cat Combo'}`
      });
    }
  }
}

function ekScheduleBotIfNeeded() {
  if (ekHost.winnerId || ekHost.pendingAction || ekHost.pendingDefusePlayerId || ekHost.pendingFavor) return;
  const bot = ekHost.players[ekHost.currentTurnIndex];
  if (!bot || !bot.isBot || !bot.alive) return;

  setTimeout(() => {
    if (ekHost.winnerId || ekHost.pendingAction || ekHost.pendingDefusePlayerId || ekHost.pendingFavor) return;
    const active = ekHost.players[ekHost.currentTurnIndex];
    if (!active || !active.isBot || !active.alive) return;

    const bombCount = ekHost.deck.filter((c) => c.type === 'bomb').length;
    const highDanger = ekHost.deck.length > 0 && (bombCount / ekHost.deck.length) >= 0.35;

    if (highDanger) {
      const escapeCard = active.hand.find((c) => ['skip', 'attack', 'future', 'shuffle'].includes(c.type));
      if (escapeCard) {
        ekProcessAction(active.id, { type: 'PLAY_CARDS', cardIds: [escapeCard.id] });
        return;
      }
    }
    ekProcessAction(active.id, { type: 'DRAW_CARD' });
  }, 1050);
}

function ekBuildFilteredState(recipientId) {
  const recipient = ekHost.players.find((p) => p.id === recipientId) || ekHost.players[0];
  const activePlayer = ekHost.players[ekHost.currentTurnIndex];
  const bombCount = ekHost.deck.filter((c) => c.type === 'bomb').length;
  const top = ekHost.discardPile[ekHost.discardPile.length - 1] || null;

  return {
    type: 'EK_STATE',
    roundId: ekHost.roundId,
    shuffleSeq: ekHost.shuffleSeq,
    yourPlayerId: recipient.id,
    yourHand: recipient.hand.map((c) => ({ ...c })),
    yourAlive: recipient.alive,
    deckCount: ekHost.deck.length,
    bombCount,
    topDiscard: top ? { ...top } : null,
    recentDiscards: ekHost.discardPile.slice(-5).map((c) => ({ ...c })),
    currentTurnPlayerId: activePlayer ? activePlayer.id : null,
    turnsRemaining: ekHost.turnsRemaining,
    pendingAction: ekHost.pendingAction ? { ...ekHost.pendingAction } : null,
    needsDefuseChoice: ekHost.pendingDefusePlayerId === recipient.id,
    needsFavorChoice: ekHost.pendingFavor && ekHost.pendingFavor.targetId === recipient.id
      ? ekHost.pendingFavor.requesterName
      : null,
    futureCards: ekHost.privateFutureFor === recipient.id
      ? ekHost.privateFutureCards.map((c) => ({ ...c }))
      : null,
    lastLog: ekHost.lastLog,
    winnerId: ekHost.winnerId,
    playersSummary: ekHost.players.map((p) => ({
      id: p.id,
      name: p.name,
      alive: p.alive,
      cardCount: p.hand.length,
      wins: p.wins || 0
    }))
  };
}

function ekBroadcastState() {
  ekApplyClientState(ekBuildFilteredState('p1'));
  broadcastToGuests((pid) => ekBuildFilteredState(pid));
}

export function ekDispatchAction(action) {
  if (netState.mode === 'guest') {
    sendToHost({ type: 'EK_ACTION', action });
  } else {
    ekProcessAction('p1', action);
  }
}

function ekCreateCardEl(card, { size = 'hand', selected = false, playable = true, onClick = null } = {}) {
  const meta = EK_CARD_META[card.type] || {
    name: card.type,
    image: './assets/cards/ek_bomb.jpg',
    pip: '<circle cx="8" cy="8" r="4" fill="currentColor"/>',
    desc: '',
    accent: '#8a5e34'
  };

  const sizeClass = size === 'pile' || size === 'flight' ? 'card-size-pile' : 'card-size-hand';
  const cardEl = document.createElement('div');
  const flatStateClass = size === 'flat' && playable ? 'cursor-pointer hover:-translate-y-1' : '';
  cardEl.className = `game-card ek-printed-card ${sizeClass} shrink-0 ${flatStateClass}`;
  cardEl.style.setProperty('--ek-accent', meta.accent);
  cardEl.innerHTML = `
    <div class="card-linen-grain"></div>
    <div class="card-sheen"></div>
    <div class="ek-card-frame">
      <div class="ek-card-header">
        <span class="ek-card-pip" aria-hidden="true">
          <svg viewBox="0 0 16 16">${meta.pip}</svg>
        </span>
        <span class="ek-card-title">${meta.name}</span>
      </div>
      <div class="ek-card-art-window">
        <img src="${meta.image}" alt="${meta.name}" class="ek-card-art-img" draggable="false" />
      </div>
      <div class="ek-card-rule">${meta.desc}</div>
    </div>
  `;

  if (size !== 'hand') {
    if (onClick && playable) cardEl.addEventListener('click', onClick);
    return cardEl;
  }

  const wrap = document.createElement('div');
  const wrapClass = selected ? 'is-selected' : playable ? 'is-playable' : 'is-unplayable';
  wrap.className = `card-3d-wrap ${wrapClass}`;
  wrap.appendChild(cardEl);

  if (selected) {
    const badge = document.createElement('span');
    badge.className = 'card-select-badge';
    badge.textContent = '✓';
    wrap.appendChild(badge);
  }

  attachCard3DTilt(wrap, cardEl);
  if (onClick) wrap.addEventListener('click', onClick);
  return wrap;
}

function triggerEkOverlayFlash(flashClass) {
  const overlay = document.getElementById('ek-fx-overlay');
  if (!overlay) return;
  overlay.classList.remove('fx-boom-flash', 'fx-defuse-flash');
  void overlay.offsetWidth;
  overlay.classList.add(flashClass);
  setTimeout(() => {
    overlay.classList.remove(flashClass);
  }, 460);
}

function triggerEkTableShake() {
  const view = document.getElementById('ek-game-view');
  if (!view) return;
  view.classList.remove('table-shake-boom');
  void view.offsetWidth;
  view.classList.add('table-shake-boom');
  setTimeout(() => view.classList.remove('table-shake-boom'), 560);
}

export function ekApplyClientState(state) {
  const prevState = ekClientView;
  const isSelectionOnly = prevState === state;
  const isNewRound = !prevState || prevState.roundId !== state.roundId;
  ekClientView = state;

  if (!isSelectionOnly && (!prevState || prevState.lastLog !== state.lastLog)) {
    if (state.winnerId) {
      soundFX.win();
    } else if (state.lastLog.includes('BOOM')) {
      soundFX.explosion();
      triggerEkTableShake();
      triggerEkOverlayFlash('fx-boom-flash');
    } else if (state.lastLog.includes('defused') || state.lastLog.includes('DEFUSED')) {
      soundFX.defuse();
      triggerEkOverlayFlash('fx-defuse-flash');
    } else if (state.lastLog.includes('NOPED') || state.lastLog.includes('NOPE!')) {
      soundFX.nopeAlert();
    } else if (!isNewRound && state.deckCount < prevState.deckCount) {
      soundFX.cardDraw();
    }
  }

  if (!isSelectionOnly && prevState && state.shuffleSeq !== prevState.shuffleSeq) {
    triggerDeckRiffle('ek-deck-wrap');
  }

  document.body.classList.add('in-game');
  ['lobby-view', 'uno-game-view', 'unm-game-view', 'coup-game-view', 'll-game-view', 'ludo-game-view'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });
  document.getElementById('ek-game-view').classList.remove('hidden');

  const isMyTurn = state.currentTurnPlayerId === state.yourPlayerId && state.yourAlive && !state.winnerId;
  const activePlayer = state.playersSummary.find((p) => p.id === state.currentTurnPlayerId);

  document.getElementById('ek-log-banner').textContent = state.lastLog;
  document.getElementById('ek-mode-badge').textContent =
    netState.mode === 'solo' ? 'Solo vs Bots' : `Party (${state.playersSummary.length}P)`;

  // Compact cream & espresso opponent coasters with bare-wood fanned card backs
  const oppContainer = document.getElementById('ek-opponents-container');
  oppContainer.innerHTML = '';
  const opponents = state.playersSummary.filter((p) => p.id !== state.yourPlayerId);
  oppContainer.className = 'opp-seats-grid';

  opponents.forEach((opp) => {
    const isTurn = opp.id === state.currentTurnPlayerId && opp.alive && !state.winnerId;
    const seat = document.createElement('div');
    seat.dataset.ekOppId = opp.id;
    seat.className = `opp-coaster-seat ${!opp.alive ? 'is-dead' : ''} ${isTurn ? 'is-turn' : ''}`;
    const rightSide = opp.alive
      ? renderMiniOpponentFan(opp.cardCount, 'ek')
      : '<div class="opp-mini-fan"><span class="px-2 py-0.5 rounded-full bg-[#ffe6e1] border border-[#a5241d] text-[10px] font-bold text-[#7d1915]">OUT</span></div>';
    seat.innerHTML = `
      <div class="opp-coaster-pill">
        <span class="truncate">${opp.name} · ${opp.cardCount}</span>
      </div>
      ${rightSide}
    `;
    oppContainer.appendChild(seat);
  });

  // Parchment Swallowtail Turn Ribbon
  const turnPill = document.getElementById('ek-turn-pill');
  if (state.winnerId) {
    const w = state.playersSummary.find((p) => p.id === state.winnerId);
    turnPill.textContent = `${w ? w.name : 'Winner'} Survived!`;
    turnPill.className = 'parchment-ribbon is-my-turn';
  } else if (!state.yourAlive) {
    turnPill.textContent = 'You Exploded · Spectating';
    turnPill.className = 'parchment-ribbon is-danger';
  } else if (isMyTurn) {
    turnPill.textContent = state.turnsRemaining > 1
      ? `Your Turn · ${state.turnsRemaining} Turns Left`
      : 'Your Turn · Draw 1 Card';
    turnPill.className = state.turnsRemaining > 1 ? 'parchment-ribbon is-danger' : 'parchment-ribbon is-my-turn';
  } else {
    turnPill.textContent = `${activePlayer ? activePlayer.name : 'Opponent'}'s Turn`;
    turnPill.className = 'parchment-ribbon';
  }

  document.getElementById('ek-turns-remaining-pill').textContent =
    state.turnsRemaining > 1 ? `${state.turnsRemaining} stacked turns` : 'Draw 1 card to end turn';

  // Physical 3D Stacked Draw Deck
  document.getElementById('ek-deck-count').textContent = state.deckCount;
  updateDeckThickness('ek-deck-wrap', state.deckCount, 46);
  const deckWrap = document.getElementById('ek-deck-wrap');
  if (deckWrap) deckWrap.classList.toggle('deck-ready', isMyTurn && !state.pendingAction && !state.winnerId);

  const odds = state.deckCount > 0 ? Math.round((state.bombCount / state.deckCount) * 100) : 0;
  document.getElementById('ek-bomb-odds').textContent = `Bomb Risk: ${odds}% (${state.bombCount})`;

  // Messy Layered Discard Stack
  const discardSlot = document.getElementById('ek-discard-slot');
  const prevTopDiscardId = prevState && prevState.topDiscard ? prevState.topDiscard.id : null;
  const newTopDiscardId = state.topDiscard ? state.topDiscard.id : null;

  const recent = state.recentDiscards && state.recentDiscards.length > 0
    ? state.recentDiscards
    : (state.topDiscard ? [state.topDiscard] : []);

  // Flights MUST be queued before checking `inFlightDiscardIds` during stack render
  if (!isSelectionOnly && !isNewRound && prevState) {
    const prevHandIds = new Set(prevState.yourHand.map((c) => c.id));
    const newlyDrawnLocal = state.yourHand.filter((c) => !prevHandIds.has(c.id));
    const deckBtn = document.getElementById('btn-ek-draw');
    const handDock = document.getElementById('ek-local-hand');

    // 1. Local draw -> face-down from deck, mid-air 3D flip to face-up into hand
    if (newlyDrawnLocal.length > 0 && state.deckCount < prevState.deckCount) {
      newlyDrawnLocal.forEach((c, idx) => {
        setTimeout(() => {
          animateCardFlight({
            fromEl: deckBtn,
            toEl: handDock,
            frontEl: ekCreateCardEl(c, { size: 'pile', playable: false }),
            backEl: createBackCardClone('ek'),
            startFaceDown: true,
            flip: true,
            duration: 460,
            arcHeight: 64,
            endRot: -4 + idx * 4,
            endScale: 0.92
          });
        }, idx * 90);
      });
    }

    // 2. Opponent drew card(s) -> face-down arc from deck to opponent mini fan
    if (state.deckCount < prevState.deckCount && newlyDrawnLocal.length === 0) {
      const prevTurnOpp = opponents.find((o) => o.id === prevState.currentTurnPlayerId);
      const oppEl = prevTurnOpp ? oppContainer.querySelector(`[data-ek-opp-id="${prevTurnOpp.id}"]`) : null;
      if (oppEl) {
        animateCardFlight({
          fromEl: deckBtn,
          toEl: oppEl,
          frontEl: createBackCardClone('ek'),
          duration: 380,
          arcHeight: 46,
          endRot: 12,
          endScale: 0.42
        });
      }
    }

    // 3. Opponent played card -> face-down from opponent, mid-air 3D flip onto discard stack
    if (newTopDiscardId && newTopDiscardId !== prevTopDiscardId && !inFlightDiscardIds.has(newTopDiscardId)) {
      const actorOpp = opponents.find(
        (o) => (state.pendingAction && o.id === state.pendingAction.actorId) || o.id === prevState.currentTurnPlayerId
      );
      const oppEl = actorOpp ? oppContainer.querySelector(`[data-ek-opp-id="${actorOpp.id}"]`) : null;
      if (oppEl) {
        const pose = hashCardPose(newTopDiscardId, true);
        const meta = EK_CARD_META[state.topDiscard.type];
        const reveal = markDiscardInFlight(newTopDiscardId, discardSlot, 440, meta ? meta.accent : '#fb7185');
        animateCardFlight({
          fromEl: oppEl,
          toEl: discardSlot,
          frontEl: ekCreateCardEl(state.topDiscard, { size: 'pile', playable: false }),
          backEl: createBackCardClone('ek'),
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

  discardSlot.innerHTML = '';
  if (recent.length > 0) {
    recent.forEach((c, idx) => {
      const isTop = idx === recent.length - 1;
      const pose = hashCardPose(c.id, isTop);
      const el = ekCreateCardEl(c, { size: 'pile', playable: false });
      el.classList.add('discard-layer-card');
      el.dataset.discardCardId = c.id;
      el.style.zIndex = String(idx + 1);
      el.style.setProperty('--pile-rot', `${pose.rot}deg`);
      el.style.setProperty('--pile-tx', `${pose.tx}px`);
      el.style.setProperty('--pile-ty', `${pose.ty}px`);
      el.style.transform = `translate(${pose.tx}px, ${pose.ty}px) rotate(${pose.rot}deg)`;
      if (!isTop) {
        const darken = Math.max(0.58, 0.9 - (recent.length - 1 - idx) * 0.1);
        el.style.filter = `brightness(${darken.toFixed(2)}) saturate(0.85)`;
      } else if (inFlightDiscardIds.has(c.id)) {
        el.classList.add('card-awaiting-flight');
      } else if (!isSelectionOnly && prevTopDiscardId && newTopDiscardId && prevTopDiscardId !== newTopDiscardId) {
        el.classList.add('animate-pile-land');
      }
      discardSlot.appendChild(el);
    });
  } else {
    discardSlot.innerHTML = `<div class="card-size-pile rounded-xl border-2 border-dashed border-[#a6835b]/60 bg-[#eae0c9]/50"></div>`;
  }

  // Live Nope Banner & Physical Crimson-Brass Dome Button
  const nopeBanner = document.getElementById('ek-nope-banner');
  const playNopeBtn = document.getElementById('btn-play-nope');
  const domeSub = document.getElementById('ek-nope-dome-sub');
  if (ekClientNopeInterval) {
    clearInterval(ekClientNopeInterval);
    ekClientNopeInterval = null;
  }
  const hasNopeCard = state.yourAlive && state.yourHand.some((c) => c.type === 'nope');
  if (state.pendingAction && !state.winnerId) {
    nopeBanner.classList.remove('hidden');
    const cancelled = state.pendingAction.nopeCount % 2 === 1;
    document.getElementById('ek-nope-text').textContent = cancelled
      ? `${state.pendingAction.label} is NOPED! Play YUP to reverse?`
      : `${state.pendingAction.actorName} played ${state.pendingAction.label}!`;
    if (playNopeBtn) {
      playNopeBtn.disabled = !hasNopeCard;
      playNopeBtn.classList.toggle('is-nope-armed', hasNopeCard);
      playNopeBtn.classList.toggle('is-nope-idle', !hasNopeCard);
      playNopeBtn.textContent = cancelled ? 'YUP!' : 'NOPE!';
    }
    if (domeSub) {
      domeSub.textContent = hasNopeCard ? (cancelled ? 'Tap to YUP' : 'Tap to Cancel') : 'No Nope Card';
    }

    const updateTimer = () => {
      const leftMs = Math.max(0, state.pendingAction.expiresAt - Date.now());
      document.getElementById('ek-nope-timer').textContent = `${(leftMs / 1000).toFixed(1)}s`;
      document.getElementById('ek-nope-progress').style.width = `${Math.min(100, (leftMs / 4000) * 100)}%`;
    };
    updateTimer();
    ekClientNopeInterval = setInterval(updateTimer, 100);
  } else {
    nopeBanner.classList.add('hidden');
    if (playNopeBtn) {
      playNopeBtn.disabled = true;
      playNopeBtn.classList.remove('is-nope-armed');
      playNopeBtn.classList.add('is-nope-idle');
      playNopeBtn.textContent = 'NOPE!';
    }
    if (domeSub) {
      domeSub.textContent = hasNopeCard ? 'Ready' : 'Interrupt';
    }
  }

  // Clean stale selections
  const validIds = new Set(state.yourHand.map((c) => c.id));
  ekSelectedCardIds = ekSelectedCardIds.filter((id) => validIds.has(id));
  ekUpdateComboBar(isMyTurn && !state.pendingAction);

  // Local Fanned Hand
  const me = state.playersSummary.find((p) => p.id === state.yourPlayerId);
  document.getElementById('ek-local-name').textContent = `${me ? me.name : 'You'} (Wins: ${me ? me.wins : 0})`;
  document.getElementById('ek-local-count').textContent = `${state.yourHand.length} Card${state.yourHand.length === 1 ? '' : 's'}`;

  const handEl = document.getElementById('ek-local-hand');
  const prevEkHandIds = !isSelectionOnly && prevState ? new Set(prevState.yourHand.map((c) => c.id)) : null;
  handEl.innerHTML = '';
  state.yourHand.forEach((card, idx) => {
    const isSel = ekSelectedCardIds.includes(card.id);
    const canSelect = isMyTurn && !state.pendingAction && !['bomb', 'defuse', 'nope'].includes(card.type);
    const cardNode = ekCreateCardEl(card, {
      size: 'hand',
      selected: isSel,
      playable: canSelect,
      onClick: () => {
        if (!canSelect) return;
        if (isSel) {
          ekSelectedCardIds = ekSelectedCardIds.filter((id) => id !== card.id);
        } else {
          if (ekSelectedCardIds.length > 0) {
            const firstCard = state.yourHand.find((c) => c.id === ekSelectedCardIds[0]);
            if (!firstCard || firstCard.type !== card.type || !card.type.startsWith('cat_')) {
              ekSelectedCardIds = [];
            }
          }
          if (ekSelectedCardIds.length < 3) ekSelectedCardIds.push(card.id);
        }
        ekApplyClientState(ekClientView);
      }
    });
    cardNode.dataset.ekCardId = card.id;
    if (isNewRound) {
      cardNode.classList.add('animate-card-arrive');
      cardNode.style.animationDelay = `${idx * 55}ms`;
    } else if (prevEkHandIds && !prevEkHandIds.has(card.id)) {
      cardNode.classList.add('animate-card-arrive');
    }
    handEl.appendChild(cardNode);
  });
  applyHandFanLayout(handEl, state.yourHand.length);

  // Defuse Modal
  const defuseModal = document.getElementById('ek-defuse-modal');
  if (state.needsDefuseChoice) {
    const slider = document.getElementById('ek-defuse-slider');
    slider.max = String(state.deckCount);
    slider.value = '0';
    document.getElementById('ek-defuse-pos-label').textContent = 'Position: 0 (Top)';
    defuseModal.classList.remove('hidden');
  } else {
    defuseModal.classList.add('hidden');
  }

  // See the Future Modal with Staggered 3D Card Flips
  const futureModal = document.getElementById('ek-future-modal');
  if (state.futureCards && state.futureCards.length > 0) {
    if (futureModal.classList.contains('hidden')) {
      const box = document.getElementById('ek-future-cards');
      box.innerHTML = '';
      state.futureCards.forEach((c, idx) => {
        const stage = document.createElement('div');
        stage.className = 'future-flip-stage';
        const flipper = document.createElement('div');
        flipper.className = 'future-flip-card';

        const frontFace = document.createElement('div');
        frontFace.className = 'future-flip-face';
        frontFace.appendChild(ekCreateCardEl(c, { size: 'pile', playable: false }));

        const backFace = document.createElement('div');
        backFace.className = 'future-flip-face future-flip-back';
        backFace.appendChild(createBackCardClone('ek'));

        flipper.appendChild(frontFace);
        flipper.appendChild(backFace);
        stage.appendChild(flipper);
        box.appendChild(stage);

        setTimeout(() => {
          flipper.classList.add('is-revealed');
          soundFX.cardFlip();
        }, 120 + idx * 170);
      });
    }
    futureModal.classList.remove('hidden');
  } else {
    futureModal.classList.add('hidden');
  }

  // Favor Donation Modal
  const favorModal = document.getElementById('ek-favor-give-modal');
  if (state.needsFavorChoice) {
    document.getElementById('ek-favor-title').textContent = `${state.needsFavorChoice} Played Favor!`;
    const choices = document.getElementById('ek-favor-hand-choices');
    choices.innerHTML = '';
    state.yourHand.forEach((c) => {
      choices.appendChild(ekCreateCardEl(c, {
        size: 'flat',
        playable: true,
        onClick: () => ekDispatchAction({ type: 'GIVE_FAVOR_CARD', cardId: c.id })
      }));
    });
    favorModal.classList.remove('hidden');
  } else {
    favorModal.classList.add('hidden');
  }

  // Winner Modal
  const winnerModal = document.getElementById('winner-modal');
  if (state.winnerId && netState.activeGame === 'ek') {
    const winner = state.playersSummary.find((p) => p.id === state.winnerId);
    document.getElementById('winner-title').textContent = `${winner ? winner.name : 'Player'} Wins!`;
    document.getElementById('winner-subtitle').textContent = 'Last Survivor of Exploding Kittens';

    const board = document.getElementById('scoreboard-list');
    board.innerHTML = [...state.playersSummary]
      .sort((a, b) => b.wins - a.wins)
      .map((p, idx) => `
        <div class="flex items-center justify-between py-1.5 border-b border-dashed border-[#c9ac82] last:border-0">
          <span class="font-display font-bold text-[#3b1e0d]">${idx + 1}. ${p.name}</span>
          <span class="font-display font-bold text-[#14745e]">${p.wins} win${p.wins === 1 ? '' : 's'}</span>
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
      playAgainBtn.textContent = 'Play Exploding Kittens Again';
      playAgainBtn.disabled = false;
      playAgainBtn.classList.remove('opacity-60', 'cursor-not-allowed');
      hubBtn.classList.remove('hidden');
    }
    winnerModal.classList.remove('hidden');
  } else if (netState.activeGame === 'ek') {
    winnerModal.classList.add('hidden');
  }
}

function ekUpdateComboBar(canAct) {
  const bar = document.getElementById('ek-combo-bar');
  if (!canAct || ekSelectedCardIds.length === 0 || !ekClientView) {
    bar.classList.add('hidden');
    return;
  }
  const cards = ekSelectedCardIds.map((id) => ekClientView.yourHand.find((c) => c.id === id)).filter(Boolean);
  if (cards.length === 0) {
    bar.classList.add('hidden');
    return;
  }
  const isCat = cards[0].type.startsWith('cat_');
  const labelEl = document.getElementById('ek-selected-label');
  const playBtn = document.getElementById('btn-ek-play-selected');

  if (!isCat && cards.length === 1) {
    const meta = EK_CARD_META[cards[0].type];
    labelEl.textContent = `Selected: ${meta ? meta.name : cards[0].type}`;
    playBtn.disabled = false;
    playBtn.textContent = `Play ${meta ? meta.name : 'Card'}`;
  } else if (isCat && cards.length === 2) {
    labelEl.textContent = '2x Cat Combo: Steal 1 Random Card';
    playBtn.disabled = false;
    playBtn.textContent = 'Steal Random Card';
  } else if (isCat && cards.length === 3) {
    labelEl.textContent = '3x Cat Combo: Name & Steal Any Card';
    playBtn.disabled = false;
    playBtn.textContent = 'Demand Specific Card';
  } else {
    labelEl.textContent = 'Select 2 or 3 matching Cat cards to play combo';
    playBtn.disabled = true;
    playBtn.textContent = 'Need Pair / Trio';
  }
  bar.classList.remove('hidden');
}

function flyEkCardsToDiscard(ids) {
  if (!ekClientView) return;
  const discardEl = document.getElementById('ek-discard-slot');
  if (!discardEl) return;
  ids.forEach((id, i) => {
    const domCard = document.querySelector(`[data-ek-card-id="${id}"]`);
    const cardObj = ekClientView.yourHand.find((c) => c.id === id);
    if (!domCard || !cardObj) return;
    const isTop = i === ids.length - 1;
    const pose = hashCardPose(cardObj.id, isTop);
    const meta = EK_CARD_META[cardObj.type];
    const reveal = isTop
      ? markDiscardInFlight(cardObj.id, discardEl, 390 + i * 60, meta ? meta.accent : '#fde047')
      : null;

    setTimeout(() => {
      animateCardFlight({
        fromEl: domCard,
        toEl: discardEl,
        frontEl: ekCreateCardEl(cardObj, { size: 'pile', playable: false }),
        duration: 390,
        arcHeight: 58,
        endRot: pose.rot,
        endScale: 1,
        onArrive: reveal
      });
    }, i * 60);
  });
}

function ekOpenTargetPicker(mode, cardIds) {
  if (!ekClientView) return;
  ekPendingTargetMode = { mode, cardIds };
  const aliveTargets = ekClientView.playersSummary.filter((p) => p.id !== ekClientView.yourPlayerId && p.alive);
  if (aliveTargets.length === 0) return;

  document.getElementById('ek-target-title').textContent =
    mode === 'favor' ? 'Choose Player for Favor' :
    mode === 'combo2' ? 'Steal Random Card From:' : 'Demand Specific Card From:';
  document.getElementById('ek-demand-type-box').classList.toggle('hidden', mode !== 'combo3');

  const btnBox = document.getElementById('ek-target-buttons');
  btnBox.innerHTML = '';
  aliveTargets.forEach((t) => {
    const b = document.createElement('button');
    b.className = 'parch-btn-amber w-full py-2.5 px-4 rounded-xl text-xs';
    b.textContent = `${t.name} (${t.cardCount} cards)`;
    b.addEventListener('click', () => {
      const demandType = document.getElementById('ek-demand-select').value;
      document.getElementById('ek-target-modal').classList.add('hidden');
      const idsToPlay = [...ekPendingTargetMode.cardIds];
      flyEkCardsToDiscard(idsToPlay);
      ekSelectedCardIds = [];
      ekDispatchAction({
        type: 'PLAY_CARDS',
        cardIds: idsToPlay,
        targetId: t.id,
        demandType
      });
    });
    btnBox.appendChild(b);
  });
  document.getElementById('ek-target-modal').classList.remove('hidden');
}

export function initEkUI({ onReturnHub }) {
  document.getElementById('btn-ek-draw').addEventListener('click', () => {
    if (!ekClientView || ekClientView.currentTurnPlayerId !== ekClientView.yourPlayerId) {
      showToast('Wait for your turn to draw!', 'warn');
      return;
    }
    ekSelectedCardIds = [];
    ekDispatchAction({ type: 'DRAW_CARD' });
  });

  document.getElementById('btn-ek-play-selected').addEventListener('click', () => {
    if (!ekClientView || ekSelectedCardIds.length === 0) return;
    const cards = ekSelectedCardIds.map((id) => ekClientView.yourHand.find((c) => c.id === id)).filter(Boolean);
    if (cards.length === 0) return;
    const firstType = cards[0].type;

    if (cards.length === 1 && firstType === 'favor') {
      ekOpenTargetPicker('favor', [...ekSelectedCardIds]);
    } else if (cards.length === 2 && firstType.startsWith('cat_')) {
      ekOpenTargetPicker('combo2', [...ekSelectedCardIds]);
    } else if (cards.length === 3 && firstType.startsWith('cat_')) {
      ekOpenTargetPicker('combo3', [...ekSelectedCardIds]);
    } else {
      const toPlay = [...ekSelectedCardIds];
      flyEkCardsToDiscard(toPlay);
      ekSelectedCardIds = [];
      ekDispatchAction({ type: 'PLAY_CARDS', cardIds: toPlay });
    }
  });

  document.getElementById('btn-ek-clear-selected').addEventListener('click', () => {
    ekSelectedCardIds = [];
    if (ekClientView) ekApplyClientState(ekClientView);
  });

  document.getElementById('btn-play-nope').addEventListener('click', () => {
    if (ekClientView) {
      const nopeCard = ekClientView.yourHand.find((c) => c.type === 'nope');
      if (nopeCard) {
        flyEkCardsToDiscard([nopeCard.id]);
      }
    }
    ekDispatchAction({ type: 'PLAY_NOPE' });
  });

  document.getElementById('ek-defuse-slider').addEventListener('input', (e) => {
    const val = Number(e.target.value);
    const max = Number(e.target.max);
    const tag = val === 0 ? ' (Top)' : val === max ? ' (Bottom)' : '';
    document.getElementById('ek-defuse-pos-label').textContent = `Position: ${val}${tag}`;
  });

  document.getElementById('btn-confirm-defuse').addEventListener('click', () => {
    const pos = Number(document.getElementById('ek-defuse-slider').value);
    document.getElementById('ek-defuse-modal').classList.add('hidden');
    ekDispatchAction({ type: 'PLACE_BOMB', position: pos });
  });

  document.getElementById('btn-close-future').addEventListener('click', () => {
    document.getElementById('ek-future-modal').classList.add('hidden');
    ekDispatchAction({ type: 'CLEAR_FUTURE' });
  });

  document.getElementById('btn-cancel-target').addEventListener('click', () => {
    document.getElementById('ek-target-modal').classList.add('hidden');
  });

  document.getElementById('btn-ek-hub').addEventListener('click', () => {
    onReturnHub();
  });
}
