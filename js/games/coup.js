/**
 * Coup (Bluff & Influence) engine & warm sunlit wood tabletop UI.
 * Supports 2–4P multiplayer & Solo vs Bots with live 7s challenge/block window.
 */
import { shuffleArray, showToast } from '../core/utils.js';
import { soundFX } from '../core/audio.js';
import { broadcastToGuests, netState, sendToHost } from '../core/network.js';

export const COUP_ROLES = {
  duke: { name: 'Duke', image: './assets/cards/coup_duke.svg', accent: '#7c4ab5', ability: 'Tax +3 · Blocks Foreign Aid' },
  assassin: { name: 'Assassin', image: './assets/cards/coup_assassin.svg', accent: '#475569', ability: 'Pay 3 to Assassinate' },
  captain: { name: 'Captain', image: './assets/cards/coup_captain.svg', accent: '#2563eb', ability: 'Steal 2 · Blocks Steal' },
  ambassador: { name: 'Ambassador', image: './assets/cards/coup_ambassador.svg', accent: '#15803d', ability: 'Exchange 2 · Blocks Steal' },
  contessa: { name: 'Contessa', image: './assets/cards/coup_contessa.svg', accent: '#b82924', ability: 'Blocks Assassinate' }
};

const ACTION_META = {
  income: { label: 'Income', cost: 0, target: false, claimRole: null, blockRoles: [] },
  foreign_aid: { label: 'Foreign Aid', cost: 0, target: false, claimRole: null, blockRoles: ['duke'] },
  coup: { label: 'Coup', cost: 7, target: true, claimRole: null, blockRoles: [] },
  tax: { label: 'Tax (Duke)', cost: 0, target: false, claimRole: 'duke', blockRoles: [] },
  assassinate: { label: 'Assassinate', cost: 3, target: true, claimRole: 'assassin', blockRoles: ['contessa'] },
  steal: { label: 'Steal', cost: 0, target: true, claimRole: 'captain', blockRoles: ['captain', 'ambassador'] },
  exchange: { label: 'Exchange', cost: 0, target: false, claimRole: 'ambassador', blockRoles: [] }
};

const coupHost = {
  deck: [],
  players: [],
  currentTurnIndex: 0,
  phase: 'choose_action', // 'choose_action' | 'await_response' | 'await_block_challenge' | 'await_lose_influence' | 'await_exchange' | 'game_over'
  pending: null,
  loseQueue: null, // { playerId, reason, after: 'next_turn' | 'execute_action' | 'action_failed' }
  exchangePool: null, // { playerId, cards, keepCount }
  lastLog: 'Coup court session started!',
  winnerId: null,
  responseTimer: null,
  botTimers: []
};

let coupClientView = null;
let coupClientTick = null;
let coupPendingActionKey = null;
let coupExchangePicked = [];

export function coupCleanupTimers() {
  if (coupHost.responseTimer) {
    clearTimeout(coupHost.responseTimer);
    coupHost.responseTimer = null;
  }
  coupHost.botTimers.forEach((t) => clearTimeout(t));
  coupHost.botTimers = [];
  if (coupClientTick) {
    clearInterval(coupClientTick);
    coupClientTick = null;
  }
}

export function coupResetClientView() {
  coupCleanupTimers();
  coupClientView = null;
  coupPendingActionKey = null;
  coupExchangePicked = [];
}

function buildCoupDeck() {
  const deck = [];
  let uid = 1;
  Object.keys(COUP_ROLES).forEach((role) => {
    for (let i = 0; i < 3; i++) deck.push({ id: `cp_${uid++}`, role, revealed: false });
  });
  return shuffleArray(deck);
}

function coupAlive() {
  return coupHost.players.filter((p) => p.influence.some((c) => !c.revealed));
}

function coupIsAlive(p) {
  return p && p.influence.some((c) => !c.revealed);
}

function coupLiveCards(p) {
  return p.influence.filter((c) => !c.revealed);
}

function coupNextAlive(fromIdx) {
  const n = coupHost.players.length;
  for (let s = 1; s <= n; s++) {
    const idx = (fromIdx + s) % n;
    if (coupIsAlive(coupHost.players[idx])) return idx;
  }
  return fromIdx;
}

function checkWinner() {
  const alive = coupAlive();
  if (alive.length === 1) {
    const w = alive[0];
    w.wins = (w.wins || 0) + 1;
    coupHost.winnerId = w.id;
    coupHost.phase = 'game_over';
    coupHost.pending = null;
    coupHost.loseQueue = null;
    coupHost.exchangePool = null;
    coupHost.lastLog = `${w.name} out-bluffed the entire court and won Coup!`;
    return true;
  }
  return false;
}

function advanceTurn() {
  if (checkWinner()) {
    coupBroadcastState();
    return;
  }
  coupHost.pending = null;
  coupHost.loseQueue = null;
  coupHost.exchangePool = null;
  coupHost.phase = 'choose_action';
  coupHost.currentTurnIndex = coupNextAlive(coupHost.currentTurnIndex);
  const nextP = coupHost.players[coupHost.currentTurnIndex];
  coupHost.lastLog = `${nextP.name === 'You' ? 'Your' : `${nextP.name}'s`} turn (${nextP.coins} coins).`;
  coupBroadcastState();
  coupScheduleBotTurn();
}

function revealAndReplaceRole(player, role) {
  const idx = player.influence.findIndex((c) => !c.revealed && c.role === role);
  if (idx === -1) return false;
  const old = player.influence[idx];
  coupHost.deck.push({ id: old.id, role: old.role, revealed: false });
  coupHost.deck = shuffleArray(coupHost.deck);
  player.influence[idx] = coupHost.deck.pop();
  return true;
}

function forceLoseInfluence(player, reason, after) {
  if (!coupIsAlive(player)) {
    finishAfterLoss(after);
    return;
  }
  const live = coupLiveCards(player);
  if (live.length === 1 || player.isBot) {
    const victim = live[0];
    victim.revealed = true;
    coupHost.lastLog = `${player.name} lost ${COUP_ROLES[victim.role].name} (${reason})!`;
    if (!checkWinner()) finishAfterLoss(after);
    else coupBroadcastState();
    return;
  }
  coupHost.phase = 'await_lose_influence';
  coupHost.loseQueue = { playerId: player.id, reason, after };
  coupHost.lastLog = `${player.name} must reveal and lose 1 Influence (${reason})!`;
  coupBroadcastState();
}

function finishAfterLoss(after) {
  if (after === 'execute_action' && coupHost.pending) {
    executeActionEffect(coupHost.pending);
  } else {
    advanceTurn();
  }
}

function executeActionEffect(pend) {
  const actor = coupHost.players.find((p) => p.id === pend.actorId);
  const target = coupHost.players.find((p) => p.id === pend.targetId);
  if (!actor || !coupIsAlive(actor)) {
    advanceTurn();
    return;
  }

  if (pend.action === 'income') {
    actor.coins += 1;
    coupHost.lastLog = `${actor.name} took Income (+1 coin).`;
    advanceTurn();
  } else if (pend.action === 'foreign_aid') {
    actor.coins += 2;
    coupHost.lastLog = `${actor.name} took Foreign Aid (+2 coins).`;
    advanceTurn();
  } else if (pend.action === 'tax') {
    actor.coins += 3;
    coupHost.lastLog = `${actor.name} collected Duke Tax (+3 coins).`;
    advanceTurn();
  } else if (pend.action === 'steal') {
    if (target && coupIsAlive(target)) {
      const taken = Math.min(2, target.coins);
      target.coins -= taken;
      actor.coins += taken;
      coupHost.lastLog = `${actor.name} stole ${taken} coin${taken === 1 ? '' : 's'} from ${target.name}!`;
    }
    advanceTurn();
  } else if (pend.action === 'coup') {
    if (target && coupIsAlive(target)) {
      forceLoseInfluence(target, `Coup by ${actor.name}`, 'next_turn');
    } else {
      advanceTurn();
    }
  } else if (pend.action === 'assassinate') {
    if (target && coupIsAlive(target)) {
      forceLoseInfluence(target, `Assassinated by ${actor.name}`, 'next_turn');
    } else {
      advanceTurn();
    }
  } else if (pend.action === 'exchange') {
    const draw = [];
    if (coupHost.deck.length) draw.push(coupHost.deck.pop());
    if (coupHost.deck.length) draw.push(coupHost.deck.pop());
    const live = coupLiveCards(actor);
    const keepCount = live.length;
    const pool = [...live, ...draw];
    if (actor.isBot) {
      const kept = pool.slice(0, keepCount);
      const returned = pool.slice(keepCount);
      coupHost.deck.push(...returned);
      coupHost.deck = shuffleArray(coupHost.deck);
      const dead = actor.influence.filter((c) => c.revealed);
      actor.influence = [...dead, ...kept];
      coupHost.lastLog = `${actor.name} exchanged court cards with the deck.`;
      advanceTurn();
    } else {
      coupHost.phase = 'await_exchange';
      coupHost.exchangePool = { playerId: actor.id, cards: pool, keepCount };
      coupHost.lastLog = `${actor.name} is choosing ${keepCount} Influence card${keepCount > 1 ? 's' : ''} to keep.`;
      coupBroadcastState();
    }
  } else {
    advanceTurn();
  }
}

function eligibleResponders(pend, isBlockStage) {
  if (isBlockStage) {
    return coupAlive().filter((p) => p.id !== pend.blockerId).map((p) => p.id);
  }
  return coupAlive().filter((p) => p.id !== pend.actorId).map((p) => p.id);
}

function startResponseWindow(isBlockStage) {
  if (coupHost.responseTimer) clearTimeout(coupHost.responseTimer);
  const pend = coupHost.pending;
  pend.passedIds = [];
  pend.eligibleIds = eligibleResponders(pend, isBlockStage);
  pend.expiresAt = Date.now() + 7000;
  coupHost.phase = isBlockStage ? 'await_block_challenge' : 'await_response';
  coupBroadcastState();

  // Bot decisions inside response window
  pend.eligibleIds.forEach((id) => {
    const bot = coupHost.players.find((p) => p.id === id && p.isBot);
    if (!bot) return;
    const delay = 1000 + Math.floor(Math.random() * 1400);
    const t = setTimeout(() => {
      if (netState.activeGame !== 'coup') return;
      if (coupHost.phase !== (isBlockStage ? 'await_block_challenge' : 'await_response')) return;
      if (!coupHost.pending || coupHost.pending.passedIds.includes(bot.id)) return;
      const meta = ACTION_META[coupHost.pending.action];
      if (!isBlockStage) {
        // Honest block if targeted or foreign_aid with Duke
        const liveRoles = coupLiveCards(bot).map((c) => c.role);
        if (coupHost.pending.action === 'foreign_aid' && liveRoles.includes('duke') && Math.random() < 0.7) {
          coupProcessAction(bot.id, { type: 'BLOCK', role: 'duke' });
          return;
        }
        if (coupHost.pending.targetId === bot.id && meta.blockRoles.length > 0) {
          const match = meta.blockRoles.find((r) => liveRoles.includes(r));
          if (match) {
            coupProcessAction(bot.id, { type: 'BLOCK', role: match });
            return;
          }
          if (coupHost.pending.action === 'assassinate' && Math.random() < 0.25) {
            coupProcessAction(bot.id, { type: 'BLOCK', role: 'contessa' });
            return;
          }
        }
        // Occasional challenge
        if (meta.claimRole && Math.random() < 0.14) {
          coupProcessAction(bot.id, { type: 'CHALLENGE' });
          return;
        }
      } else if (Math.random() < 0.18) {
        coupProcessAction(bot.id, { type: 'CHALLENGE' });
        return;
      }
      coupProcessAction(bot.id, { type: 'PASS' });
    }, delay);
    coupHost.botTimers.push(t);
  });

  coupHost.responseTimer = setTimeout(() => {
    if (netState.activeGame !== 'coup') return;
    if (!coupHost.pending) return;
    if (coupHost.phase === 'await_response') {
      executeActionEffect(coupHost.pending);
    } else if (coupHost.phase === 'await_block_challenge') {
      coupHost.lastLog = `${coupHost.pending.blockerName}'s block succeeded!`;
      advanceTurn();
    }
  }, 7100);
}

export function coupInitMatch(playerList, resetWins = true) {
  netState.activeGame = 'coup';
  coupCleanupTimers();
  coupClientView = null;
  coupPendingActionKey = null;
  coupExchangePicked = [];

  const prevWins = {};
  if (!resetWins) coupHost.players.forEach((p) => { prevWins[p.id] = p.wins || 0; });

  coupHost.deck = buildCoupDeck();
  coupHost.currentTurnIndex = 0;
  coupHost.phase = 'choose_action';
  coupHost.pending = null;
  coupHost.loseQueue = null;
  coupHost.exchangePool = null;
  coupHost.winnerId = null;

  coupHost.players = playerList.map((p) => ({
    id: p.id,
    name: p.name,
    isBot: !!p.isBot,
    coins: 2,
    wins: prevWins[p.id] || 0,
    influence: [coupHost.deck.pop(), coupHost.deck.pop()]
  }));

  const firstName = coupHost.players[0].name;
  coupHost.lastLog = `Coup dealt! ${firstName === 'You' ? 'Your' : `${firstName}'s`} turn (2 coins).`;
  coupBroadcastState();
  coupScheduleBotTurn();
}

export function coupProcessAction(playerId, action) {
  if (action.type === 'NEXT_ROUND' && playerId === 'p1') {
    coupInitMatch(coupHost.players, false);
    return;
  }
  if (coupHost.phase === 'game_over') return;
  const player = coupHost.players.find((p) => p.id === playerId);
  if (!player || !coupIsAlive(player)) return;

  if (action.type === 'CHOOSE_LOSE' && coupHost.phase === 'await_lose_influence') {
    if (!coupHost.loseQueue || coupHost.loseQueue.playerId !== playerId) return;
    const card = player.influence.find((c) => c.id === action.cardId && !c.revealed);
    if (!card) return;
    card.revealed = true;
    coupHost.lastLog = `${player.name} revealed and lost ${COUP_ROLES[card.role].name}!`;
    const after = coupHost.loseQueue.after;
    coupHost.loseQueue = null;
    if (!checkWinner()) finishAfterLoss(after);
    else coupBroadcastState();
    return;
  }

  if (action.type === 'CONFIRM_EXCHANGE' && coupHost.phase === 'await_exchange') {
    if (!coupHost.exchangePool || coupHost.exchangePool.playerId !== playerId) return;
    const keepIds = Array.isArray(action.keepIds) ? action.keepIds : [];
    if (keepIds.length !== coupHost.exchangePool.keepCount) return;
    const pool = coupHost.exchangePool.cards;
    const kept = pool.filter((c) => keepIds.includes(c.id));
    if (kept.length !== coupHost.exchangePool.keepCount) return;
    const returned = pool.filter((c) => !keepIds.includes(c.id));
    coupHost.deck.push(...returned);
    coupHost.deck = shuffleArray(coupHost.deck);
    const dead = player.influence.filter((c) => c.revealed);
    player.influence = [...dead, ...kept];
    coupHost.lastLog = `${player.name} exchanged Influence cards.`;
    advanceTurn();
    return;
  }

  if (action.type === 'DECLARE_ACTION' && coupHost.phase === 'choose_action') {
    const active = coupHost.players[coupHost.currentTurnIndex];
    if (!active || active.id !== playerId) return;
    const meta = ACTION_META[action.actionKey];
    if (!meta) return;
    if (active.coins >= 10 && action.actionKey !== 'coup') return;
    if (active.coins < meta.cost) return;

    const target = meta.target
      ? coupAlive().find((p) => p.id === action.targetId && p.id !== active.id)
      : null;
    if (meta.target && !target) return;

    active.coins -= meta.cost;
    coupHost.pending = {
      action: action.actionKey,
      actorId: active.id,
      actorName: active.name,
      targetId: target ? target.id : null,
      targetName: target ? target.name : null,
      blockerId: null,
      blockerName: null,
      blockRole: null,
      passedIds: [],
      eligibleIds: [],
      expiresAt: 0
    };

    if (action.actionKey === 'income' || action.actionKey === 'coup') {
      executeActionEffect(coupHost.pending);
    } else {
      coupHost.lastLog = `${active.name} declares ${meta.label}${target ? ` on ${target.name}` : ''}!`;
      startResponseWindow(false);
    }
    return;
  }

  if (coupHost.phase === 'await_response' || coupHost.phase === 'await_block_challenge') {
    const pend = coupHost.pending;
    if (!pend || !pend.eligibleIds.includes(playerId)) return;

    if (action.type === 'PASS') {
      if (!pend.passedIds.includes(playerId)) pend.passedIds.push(playerId);
      if (pend.passedIds.length >= pend.eligibleIds.length) {
        if (coupHost.responseTimer) clearTimeout(coupHost.responseTimer);
        if (coupHost.phase === 'await_response') {
          executeActionEffect(pend);
        } else {
          coupHost.lastLog = `${pend.blockerName}'s block succeeded!`;
          advanceTurn();
        }
      } else {
        coupBroadcastState();
      }
      return;
    }

    if (action.type === 'BLOCK' && coupHost.phase === 'await_response') {
      const meta = ACTION_META[pend.action];
      if (!meta.blockRoles.includes(action.role)) return;
      if (pend.action !== 'foreign_aid' && pend.targetId !== playerId) return;
      pend.blockerId = player.id;
      pend.blockerName = player.name;
      pend.blockRole = action.role;
      coupHost.lastLog = `${player.name} claims ${COUP_ROLES[action.role].name} to BLOCK ${pend.actorName}'s ${meta.label}!`;
      startResponseWindow(true);
      return;
    }

    if (action.type === 'CHALLENGE') {
      if (coupHost.responseTimer) clearTimeout(coupHost.responseTimer);
      if (coupHost.phase === 'await_response') {
        const meta = ACTION_META[pend.action];
        if (!meta.claimRole) return;
        const actor = coupHost.players.find((p) => p.id === pend.actorId);
        const honest = actor && revealAndReplaceRole(actor, meta.claimRole);
        if (honest) {
          coupHost.lastLog = `${actor.name} proved ${COUP_ROLES[meta.claimRole].name}! ${player.name} loses Influence.`;
          forceLoseInfluence(player, `Failed challenge vs ${actor.name}`, 'execute_action');
        } else {
          coupHost.lastLog = `${actor.name} was BLUFFING ${COUP_ROLES[meta.claimRole].name}! Action cancelled.`;
          forceLoseInfluence(actor, `Caught bluffing ${COUP_ROLES[meta.claimRole].name}`, 'next_turn');
        }
      } else {
        const blocker = coupHost.players.find((p) => p.id === pend.blockerId);
        const honest = blocker && revealAndReplaceRole(blocker, pend.blockRole);
        if (honest) {
          coupHost.lastLog = `${blocker.name} proved ${COUP_ROLES[pend.blockRole].name}! Block holds.`;
          forceLoseInfluence(player, `Failed block challenge`, 'next_turn');
        } else {
          coupHost.lastLog = `${blocker.name} was BLUFFING ${COUP_ROLES[pend.blockRole].name}! Action proceeds.`;
          forceLoseInfluence(blocker, `Caught bluffing block`, 'execute_action');
        }
      }
    }
  }
}

function coupScheduleBotTurn() {
  if (netState.activeGame !== 'coup' || coupHost.phase !== 'choose_action') return;
  const bot = coupHost.players[coupHost.currentTurnIndex];
  if (!bot || !bot.isBot || !coupIsAlive(bot)) return;

  const t = setTimeout(() => {
    if (netState.activeGame !== 'coup' || coupHost.phase !== 'choose_action') return;
    const active = coupHost.players[coupHost.currentTurnIndex];
    if (!active || !active.isBot || !coupIsAlive(active)) return;

    const others = coupAlive().filter((p) => p.id !== active.id);
    const target = others[Math.floor(Math.random() * others.length)];
    const roles = coupLiveCards(active).map((c) => c.role);

    if (active.coins >= 7 && target) {
      coupProcessAction(active.id, { type: 'DECLARE_ACTION', actionKey: 'coup', targetId: target.id });
    } else if (active.coins >= 3 && roles.includes('assassin') && target && Math.random() < 0.6) {
      coupProcessAction(active.id, { type: 'DECLARE_ACTION', actionKey: 'assassinate', targetId: target.id });
    } else if (roles.includes('duke') || (Math.random() < 0.28)) {
      coupProcessAction(active.id, { type: 'DECLARE_ACTION', actionKey: 'tax' });
    } else if (roles.includes('captain') && target && target.coins > 0) {
      coupProcessAction(active.id, { type: 'DECLARE_ACTION', actionKey: 'steal', targetId: target.id });
    } else if (roles.includes('ambassador') && Math.random() < 0.4) {
      coupProcessAction(active.id, { type: 'DECLARE_ACTION', actionKey: 'exchange' });
    } else if (Math.random() < 0.5) {
      coupProcessAction(active.id, { type: 'DECLARE_ACTION', actionKey: 'foreign_aid' });
    } else {
      coupProcessAction(active.id, { type: 'DECLARE_ACTION', actionKey: 'income' });
    }
  }, 1150);
  coupHost.botTimers.push(t);
}

function coupBuildFilteredState(recipientId) {
  const recipient = coupHost.players.find((p) => p.id === recipientId) || coupHost.players[0];
  const active = coupHost.players[coupHost.currentTurnIndex];
  return {
    type: 'COUP_STATE',
    yourPlayerId: recipient.id,
    yourInfluence: recipient.influence.map((c) => ({ ...c })),
    yourCoins: recipient.coins,
    phase: coupHost.phase,
    deckCount: coupHost.deck.length,
    currentTurnPlayerId: active ? active.id : null,
    pending: coupHost.pending ? {
      ...coupHost.pending,
      passedIds: [...coupHost.pending.passedIds],
      eligibleIds: [...coupHost.pending.eligibleIds]
    } : null,
    losePromptFor: coupHost.loseQueue && coupHost.loseQueue.playerId === recipient.id ? coupHost.loseQueue.reason : null,
    exchange: coupHost.exchangePool && coupHost.exchangePool.playerId === recipient.id
      ? { keepCount: coupHost.exchangePool.keepCount, cards: coupHost.exchangePool.cards.map((c) => ({ ...c })) }
      : null,
    lastLog: coupHost.lastLog,
    winnerId: coupHost.winnerId,
    playersSummary: coupHost.players.map((p) => ({
      id: p.id,
      name: p.name,
      coins: p.coins,
      wins: p.wins || 0,
      aliveCount: coupLiveCards(p).length,
      revealedRoles: p.influence.filter((c) => c.revealed).map((c) => c.role)
    }))
  };
}

function coupBroadcastState() {
  coupApplyClientState(coupBuildFilteredState('p1'));
  broadcastToGuests((pid) => coupBuildFilteredState(pid));
}

export function coupDispatchAction(action) {
  if (netState.mode === 'guest') sendToHost({ type: 'COUP_ACTION', action });
  else coupProcessAction('p1', action);
}

function makeCoupCardEl(card, { selectable = false, picked = false, onClick = null } = {}) {
  const meta = COUP_ROLES[card.role];
  const el = document.createElement('div');
  el.className = `game-card coup-card card-size-hand shrink-0 ${card.revealed ? 'is-lost' : ''} ${selectable ? 'cursor-pointer hover:-translate-y-2 ring-2 ring-[#f7c95c]' : ''} ${picked ? 'ring-4 ring-[#14745e] -translate-y-2' : ''}`;
  el.style.setProperty('--coup-accent', meta.accent);
  el.innerHTML = `
    <div class="card-linen-grain"></div>
    <div class="coup-card-frame">
      <div class="ek-card-header justify-center">
        <span class="ek-card-title text-center">${meta.name}</span>
      </div>
      <div class="ek-card-art-window">
        <img src="${meta.image}" alt="${meta.name}" class="ek-card-art-img" draggable="false" />
      </div>
      <div class="ek-card-rule">${meta.ability}</div>
      ${card.revealed ? '<span class="coup-lost-stamp">LOST</span>' : ''}
    </div>
  `;
  if (onClick && selectable) el.addEventListener('click', onClick);
  return el;
}

export function coupApplyClientState(state) {
  const prev = coupClientView;
  coupClientView = state;
  if (!prev || prev.lastLog !== state.lastLog) {
    if (state.winnerId) soundFX.win();
    else if (state.lastLog.includes('coin')) soundFX.coinClink();
  }

  document.body.classList.add('in-game');
  ['lobby-view', 'ek-game-view', 'uno-game-view', 'unm-game-view', 'll-game-view', 'ludo-game-view'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });
  document.getElementById('coup-game-view').classList.remove('hidden');

  const isMyTurn = state.currentTurnPlayerId === state.yourPlayerId && state.phase === 'choose_action';
  const active = state.playersSummary.find((p) => p.id === state.currentTurnPlayerId);

  document.getElementById('coup-log-banner').textContent = state.lastLog;
  document.getElementById('coup-deck-count').textContent = state.deckCount;

  const ribbon = document.getElementById('coup-turn-pill');
  if (state.winnerId) {
    const w = state.playersSummary.find((p) => p.id === state.winnerId);
    ribbon.textContent = `${w ? w.name : 'Winner'} Rules the Court!`;
    ribbon.className = 'parchment-ribbon is-my-turn';
  } else if (state.losePromptFor) {
    ribbon.textContent = 'Tap 1 Card to Reveal & Lose!';
    ribbon.className = 'parchment-ribbon is-danger';
  } else if (isMyTurn) {
    ribbon.textContent = state.yourCoins >= 10 ? '10+ Coins · Must Coup!' : `Your Turn · ${state.yourCoins} Coins`;
    ribbon.className = 'parchment-ribbon is-my-turn';
  } else {
    ribbon.textContent = `${active ? active.name : 'Opponent'}'s Turn`;
    ribbon.className = 'parchment-ribbon';
  }

  // Opponents
  const oppEl = document.getElementById('coup-opponents-container');
  oppEl.innerHTML = '';
  state.playersSummary.filter((p) => p.id !== state.yourPlayerId).forEach((opp) => {
    const isTurn = opp.id === state.currentTurnPlayerId && opp.aliveCount > 0 && !state.winnerId;
    const seat = document.createElement('div');
    seat.className = `opp-coaster-seat ${opp.aliveCount === 0 ? 'is-dead' : ''} ${isTurn ? 'is-turn' : ''}`;
    const cardSlots = [];
    for (let i = 0; i < opp.aliveCount; i++) cardSlots.push('<span class="coup-mini-back"></span>');
    opp.revealedRoles.forEach((r) => cardSlots.push(`<span class="coup-mini-dead">${COUP_ROLES[r].name.slice(0, 3).toUpperCase()}</span>`));
    seat.innerHTML = `
      <div class="opp-coaster-pill">
        <span class="truncate">${opp.name} · ◉${opp.coins}</span>
      </div>
      <div class="flex items-center gap-1">${cardSlots.join('')}</div>
    `;
    oppEl.appendChild(seat);
  });

  // Response / Challenge / Block Banner
  const respBox = document.getElementById('coup-response-banner');
  const respBtns = document.getElementById('coup-response-buttons');
  if (coupClientTick) { clearInterval(coupClientTick); coupClientTick = null; }

  const canRespond = state.pending
    && (state.phase === 'await_response' || state.phase === 'await_block_challenge')
    && state.pending.eligibleIds.includes(state.yourPlayerId)
    && !state.pending.passedIds.includes(state.yourPlayerId);

  if (state.pending && (state.phase === 'await_response' || state.phase === 'await_block_challenge')) {
    respBox.classList.remove('hidden');
    const meta = ACTION_META[state.pending.action];
    document.getElementById('coup-response-text').textContent = state.phase === 'await_block_challenge'
      ? `${state.pending.blockerName} blocks with ${COUP_ROLES[state.pending.blockRole].name}! Challenge?`
      : `${state.pending.actorName} declares ${meta.label}${state.pending.targetName ? ` → ${state.pending.targetName}` : ''}`;

    const updateCd = () => {
      const s = Math.max(0, (state.pending.expiresAt - Date.now()) / 1000);
      document.getElementById('coup-response-timer').textContent = `${s.toFixed(1)}s`;
    };
    updateCd();
    coupClientTick = setInterval(updateCd, 150);

    respBtns.innerHTML = '';
    if (canRespond) {
      const passBtn = document.createElement('button');
      passBtn.type = 'button';
      passBtn.className = 'parch-btn-sand px-3 py-1.5 rounded-xl text-xs';
      passBtn.textContent = 'Pass';
      passBtn.addEventListener('click', () => coupDispatchAction({ type: 'PASS' }));
      respBtns.appendChild(passBtn);

      if (state.phase === 'await_block_challenge' || meta.claimRole) {
        const chBtn = document.createElement('button');
        chBtn.type = 'button';
        chBtn.className = 'parch-btn-crimson px-3 py-1.5 rounded-xl text-xs';
        chBtn.textContent = 'Challenge!';
        chBtn.addEventListener('click', () => coupDispatchAction({ type: 'CHALLENGE' }));
        respBtns.appendChild(chBtn);
      }

      if (state.phase === 'await_response' && meta.blockRoles.length > 0) {
        const canBlock = state.pending.action === 'foreign_aid' || state.pending.targetId === state.yourPlayerId;
        if (canBlock) {
          meta.blockRoles.forEach((r) => {
            const blBtn = document.createElement('button');
            blBtn.type = 'button';
            blBtn.className = 'parch-btn-teal px-3 py-1.5 rounded-xl text-xs';
            blBtn.textContent = `Block (${COUP_ROLES[r].name})`;
            blBtn.addEventListener('click', () => coupDispatchAction({ type: 'BLOCK', role: r }));
            respBtns.appendChild(blBtn);
          });
        }
      }
    }
  } else {
    respBox.classList.add('hidden');
  }

  // Action Buttons Grid
  const actionGrid = document.getElementById('coup-action-grid');
  const mustCoup = state.yourCoins >= 10;
  actionGrid.classList.toggle('opacity-55', !isMyTurn);
  actionGrid.querySelectorAll('[data-coup-action]').forEach((btn) => {
    const key = btn.dataset.coupAction;
    const meta = ACTION_META[key];
    btn.disabled = !isMyTurn || state.yourCoins < meta.cost || (mustCoup && key !== 'coup');
  });

  // Local Influence Cards & Coins
  const me = state.playersSummary.find((p) => p.id === state.yourPlayerId);
  document.getElementById('coup-local-name').textContent = `${me ? me.name : 'You'} · ◉ ${state.yourCoins} Coins`;
  const handEl = document.getElementById('coup-local-hand');
  handEl.innerHTML = '';
  state.yourInfluence.forEach((card) => {
    const canLose = !!state.losePromptFor && !card.revealed;
    handEl.appendChild(makeCoupCardEl(card, {
      selectable: canLose,
      onClick: () => coupDispatchAction({ type: 'CHOOSE_LOSE', cardId: card.id })
    }));
  });

  // Exchange Modal
  const exModal = document.getElementById('coup-exchange-modal');
  if (state.exchange) {
    coupExchangePicked = coupExchangePicked.filter((id) => state.exchange.cards.some((c) => c.id === id));
    const poolEl = document.getElementById('coup-exchange-pool');
    document.getElementById('coup-exchange-title').textContent = `Keep ${state.exchange.keepCount} Card${state.exchange.keepCount > 1 ? 's' : ''}`;
    poolEl.innerHTML = '';
    state.exchange.cards.forEach((card) => {
      const picked = coupExchangePicked.includes(card.id);
      poolEl.appendChild(makeCoupCardEl(card, {
        selectable: true,
        picked,
        onClick: () => {
          if (picked) {
            coupExchangePicked = coupExchangePicked.filter((id) => id !== card.id);
          } else {
            if (coupExchangePicked.length >= state.exchange.keepCount) coupExchangePicked.shift();
            coupExchangePicked.push(card.id);
          }
          coupApplyClientState(coupClientView);
        }
      }));
    });
    const confirmBtn = document.getElementById('btn-coup-confirm-exchange');
    confirmBtn.disabled = coupExchangePicked.length !== state.exchange.keepCount;
    exModal.classList.remove('hidden');
  } else {
    exModal.classList.add('hidden');
  }

  // Winner Modal
  const winnerModal = document.getElementById('winner-modal');
  if (state.winnerId && netState.activeGame === 'coup') {
    const w = state.playersSummary.find((p) => p.id === state.winnerId);
    document.getElementById('winner-title').textContent = `${w ? w.name : 'Player'} Wins Coup!`;
    document.getElementById('winner-subtitle').textContent = 'Supreme ruler of the royal court';
    document.getElementById('scoreboard-list').innerHTML = [...state.playersSummary]
      .sort((a, b) => b.wins - a.wins)
      .map((p, i) => `
        <div class="flex items-center justify-between py-1.5 border-b border-dashed border-[#c9ac82] last:border-0">
          <span class="font-display font-bold text-[#3b1e0d]">${i + 1}. ${p.name}</span>
          <span class="font-display font-bold text-[#14745e]">${p.wins} win${p.wins === 1 ? '' : 's'}</span>
        </div>
      `).join('');
    const playAgainBtn = document.getElementById('btn-play-again');
    const hubBtn = document.getElementById('btn-modal-hub');
    playAgainBtn.disabled = netState.mode === 'guest';
    playAgainBtn.textContent = netState.mode === 'guest' ? 'Waiting for Host...' : 'Play Coup Again';
    hubBtn.classList.toggle('hidden', netState.mode === 'guest');
    winnerModal.classList.remove('hidden');
  } else if (netState.activeGame === 'coup') {
    winnerModal.classList.add('hidden');
  }
}

export function initCoupUI({ onReturnHub }) {
  document.getElementById('btn-coup-hub').addEventListener('click', () => onReturnHub());
  document.querySelectorAll('[data-coup-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!coupClientView) return;
      const key = btn.dataset.coupAction;
      const meta = ACTION_META[key];
      if (!meta) return;
      if (!meta.target) {
        coupDispatchAction({ type: 'DECLARE_ACTION', actionKey: key });
        return;
      }
      const targets = coupClientView.playersSummary.filter((p) => p.id !== coupClientView.yourPlayerId && p.aliveCount > 0);
      if (targets.length === 1) {
        coupDispatchAction({ type: 'DECLARE_ACTION', actionKey: key, targetId: targets[0].id });
        return;
      }
      coupPendingActionKey = key;
      document.getElementById('coup-target-title').textContent = `Choose Target for ${meta.label}`;
      const list = document.getElementById('coup-target-buttons');
      list.innerHTML = '';
      targets.forEach((t) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'parch-btn-amber w-full py-2.5 px-4 rounded-xl text-xs';
        b.textContent = `${t.name} (◉${t.coins} · ${t.aliveCount} left)`;
        b.addEventListener('click', () => {
          document.getElementById('coup-target-modal').classList.add('hidden');
          coupDispatchAction({ type: 'DECLARE_ACTION', actionKey: coupPendingActionKey, targetId: t.id });
          coupPendingActionKey = null;
        });
        list.appendChild(b);
      });
      document.getElementById('coup-target-modal').classList.remove('hidden');
    });
  });

  document.getElementById('btn-coup-target-cancel').addEventListener('click', () => {
    coupPendingActionKey = null;
    document.getElementById('coup-target-modal').classList.add('hidden');
  });

  document.getElementById('btn-coup-confirm-exchange').addEventListener('click', () => {
    if (!coupClientView || !coupClientView.exchange) return;
    if (coupExchangePicked.length !== coupClientView.exchange.keepCount) {
      showToast(`Select exactly ${coupClientView.exchange.keepCount} card(s).`, 'warn');
      return;
    }
    const kept = [...coupExchangePicked];
    coupExchangePicked = [];
    document.getElementById('coup-exchange-modal').classList.add('hidden');
    coupDispatchAction({ type: 'CONFIRM_EXCHANGE', keepIds: kept });
  });
}
