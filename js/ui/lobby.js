/**
 * Persistent arcade lobby (Parchment Hub modal, Quick-Join + Manual Fallback),
 * live home tabletop deck showcase switcher, roster renderer, and view transitions.
 */
import { copyTextToClipboard, showToast } from '../core/utils.js';
import {
  broadcastToGuests,
  buildInviteUrl,
  disconnectHostSlot,
  formatRoomCode,
  getActiveParticipants,
  guestCreateReply,
  guestDisconnect,
  guestJoinByRoomCode,
  hostAcceptReply,
  hostCloseRoom,
  hostGenerateInvite,
  hostStartQuickRoom,
  netState,
  normalizeRoomCode,
  setRoomGameStatus
} from '../core/network.js';

let lobbyCallbacks = {
  onLaunchGame: () => {},
  onCleanupGames: () => {}
};

let lastQrUrl = '';
let featuredGameKey = 'ek';

const HUB_TITLES = {
  games: 'GAME SHELF',
  party: 'PARTY ROOM',
  rules: 'RULES & GUIDE'
};

export function getSanitizedName(fallback) {
  const input = document.getElementById('player-name-input');
  const guestInput = document.getElementById('guest-name-input');
  const raw = ((input && input.value.trim()) || (guestInput && guestInput.value.trim()) || '');
  return raw ? raw.slice(0, 16) : fallback;
}

export function getFeaturedGameKey() {
  return featuredGameKey;
}

function clearRoomParamFromUrl() {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('room')) {
      url.searchParams.delete('room');
      window.history.replaceState({}, '', url.toString());
    }
  } catch (e) {}
}

const GAME_ORDER = ['ek', 'uno', 'unonomercy', 'coup', 'loveletter', 'ludo'];
const GAME_TITLES = {
  ek: 'Exploding Kittens',
  uno: 'UNO Classic',
  unonomercy: 'UNO No Mercy',
  coup: 'Coup',
  loveletter: 'Love Letter',
  ludo: 'Ludo Arena'
};

function renderShowcaseFan(gameKey) {
  if (gameKey === 'uno') {
    return `
      <div class="showcase-mini-card showcase-uno-card-1 card-red"><div class="uno-card-inner"><span class="absolute top-1 left-1.5 text-[10px] font-black text-white z-10">⇄</span><div class="uno-oval"><span class="uno-oval-content text-uno-red text-2xl">⇄</span></div></div></div>
      <div class="showcase-mini-card showcase-uno-card-2 card-yellow"><div class="uno-card-inner"><span class="absolute top-1 left-1.5 text-[10px] font-black text-white z-10">4</span><div class="uno-oval"><span class="uno-oval-content text-uno-yellow text-3xl">4</span></div></div></div>
      <div class="showcase-mini-card showcase-uno-card-3 card-wild"><div class="uno-card-inner"><div class="wild-quadrant"><div class="bg-[#cf2c24]"></div><div class="bg-[#2464d9]"></div><div class="bg-[#f0be22]"></div><div class="bg-[#179148]"></div></div><span class="absolute top-1 left-1.5 text-[10px] font-black text-white z-10 drop-shadow">★</span><div class="uno-oval"><span class="uno-oval-content text-[#3b1e0d] text-xl">★</span></div></div></div>
    `;
  }
  if (gameKey === 'unonomercy') {
    return `
      <div class="showcase-mini-card showcase-uno-card-1 card-red"><div class="uno-card-inner"><span class="absolute top-1 left-1.5 text-[9px] font-black text-white z-10">+6</span><div class="uno-oval"><span class="uno-oval-content text-uno-red text-2xl">+6</span></div></div></div>
      <div class="showcase-mini-card showcase-uno-card-2 card-wild-nm"><div class="uno-card-inner"><div class="wild-quadrant"><div class="bg-[#cf2c24]"></div><div class="bg-[#2464d9]"></div><div class="bg-[#f0be22]"></div><div class="bg-[#179148]"></div></div><span class="absolute top-1 left-1.5 text-[9px] font-black text-white z-10 drop-shadow">+10</span><div class="uno-oval unm-wild-oval"><span class="uno-oval-content text-[#fde68a] text-2xl">+10</span></div></div></div>
      <div class="showcase-mini-card showcase-uno-card-3 card-blue"><div class="uno-card-inner"><span class="absolute top-1 left-1.5 text-[9px] font-black text-white z-10">⊘⊘</span><div class="uno-oval"><span class="uno-oval-content text-uno-blue text-xl">⊘⊘</span></div></div></div>
    `;
  }
  if (gameKey === 'coup') {
    return `
      <div class="showcase-mini-card showcase-ek-card-1"><div class="home-ek-card-head">Assassin</div><div class="home-ek-card-art"><img src="./assets/cards/coup_assassin.svg" alt="" draggable="false" /></div></div>
      <div class="showcase-mini-card showcase-ek-card-2"><div class="home-ek-card-head">Duke</div><div class="home-ek-card-art"><img src="./assets/cards/coup_duke.svg" alt="" draggable="false" /></div></div>
      <div class="showcase-mini-card showcase-ek-card-3"><div class="home-ek-card-head">Captain</div><div class="home-ek-card-art"><img src="./assets/cards/coup_captain.svg" alt="" draggable="false" /></div></div>
    `;
  }
  if (gameKey === 'loveletter') {
    return `
      <div class="showcase-mini-card showcase-ek-card-1"><div class="home-ek-card-head">1 · Guard</div><div class="home-ek-card-art"><img src="./assets/cards/ll_guard.svg" alt="" draggable="false" /></div></div>
      <div class="showcase-mini-card showcase-ek-card-2"><div class="home-ek-card-head">8 · Princess</div><div class="home-ek-card-art"><img src="./assets/cards/ll_princess.svg" alt="" draggable="false" /></div></div>
      <div class="showcase-mini-card showcase-ek-card-3"><div class="home-ek-card-head">6 · King</div><div class="home-ek-card-art"><img src="./assets/cards/ll_king.svg" alt="" draggable="false" /></div></div>
    `;
  }
  if (gameKey === 'ludo') {
    return `
      <div class="showcase-mini-card showcase-uno-card-1" style="background:#fff9ec;padding:4px;"><div class="home-showcase-board-mini"><span style="background:#cf2c24"></span><span style="background:#179148"></span><span style="background:#2464d9"></span><span style="background:#e6b115"></span></div></div>
      <div class="showcase-mini-card showcase-uno-card-2 overflow-hidden"><img src="./assets/shelf/ludo.jpg" alt="" class="w-full h-full object-cover" draggable="false" /></div>
      <div class="showcase-mini-card showcase-uno-card-3 flex items-center justify-center" style="background:linear-gradient(145deg,#fffdf7,#efdcb3);border-color:#fffaf0;"><svg viewBox="0 0 64 64" class="w-14 h-14"><rect x="6" y="6" width="52" height="52" rx="12" fill="#fffaf0" stroke="#4a2511" stroke-width="4"/><circle cx="22" cy="22" r="5" fill="#4a2511"/><circle cx="42" cy="42" r="5" fill="#4a2511"/><circle cx="32" cy="32" r="5" fill="#b82924"/><circle cx="42" cy="22" r="5" fill="#4a2511"/><circle cx="22" cy="42" r="5" fill="#4a2511"/></svg></div>
    `;
  }
  return `
    <div class="showcase-mini-card showcase-ek-card-1"><div class="home-ek-card-head">Bomb</div><div class="home-ek-card-art"><img src="./assets/cards/ek_bomb.jpg" alt="" draggable="false" /></div></div>
    <div class="showcase-mini-card showcase-ek-card-2"><div class="home-ek-card-head">Defuse</div><div class="home-ek-card-art"><img src="./assets/cards/ek_defuse.jpg" alt="" draggable="false" /></div></div>
    <div class="showcase-mini-card showcase-ek-card-3"><div class="home-ek-card-head">Taco Cat</div><div class="home-ek-card-art"><img src="./assets/cards/ek_cat_taco.jpg" alt="" draggable="false" /></div></div>
  `;
}

export function setFeaturedGame(gameKey) {
  if (!GAME_ORDER.includes(gameKey)) return;
  featuredGameKey = gameKey;
  const idx = GAME_ORDER.indexOf(gameKey);
  const nextKey = GAME_ORDER[(idx + 1) % GAME_ORDER.length];

  const featuredFan = document.getElementById('home-featured-fan');
  const featuredCap = document.getElementById('home-featured-caption');
  const nextFan = document.getElementById('home-next-fan');
  const nextCap = document.getElementById('home-next-caption');

  if (featuredFan) featuredFan.innerHTML = renderShowcaseFan(gameKey);
  if (featuredCap) featuredCap.textContent = GAME_TITLES[gameKey] || gameKey;
  if (nextFan) nextFan.innerHTML = renderShowcaseFan(nextKey);
  if (nextCap) nextCap.textContent = GAME_TITLES[nextKey] || nextKey;

  document.querySelectorAll('#hub-tab-games .shelf-card[data-showcase-solo]').forEach((card) => {
    card.classList.toggle('is-featured', card.dataset.showcaseSolo === gameKey);
  });
}

export function openParchmentHub(tabName = 'games') {
  const modal = document.getElementById('parchment-hub-modal');
  if (!modal) return;
  const validTab = ['games', 'party', 'rules'].includes(tabName) ? tabName : 'games';

  const titleText = document.getElementById('parchment-hub-title-text');
  if (titleText) titleText.textContent = HUB_TITLES[validTab] || 'GAME SHELF';

  document.querySelectorAll('[data-hub-tab]').forEach((btn) => {
    const isActive = btn.dataset.hubTab === validTab;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });
  document.querySelectorAll('[data-hub-panel]').forEach((panel) => {
    panel.classList.toggle('hidden', panel.dataset.hubPanel !== validTab);
  });

  modal.classList.remove('hidden');
}

export function closeParchmentHub() {
  const modal = document.getElementById('parchment-hub-modal');
  if (modal) modal.classList.add('hidden');
}

function updateTopPartyPill() {
  const label = document.getElementById('top-party-label');
  const dot = document.getElementById('top-party-dot');
  if (!label || !dot) return;

  if (netState.mode === 'host' && netState.room.status === 'ready' && netState.room.code) {
    label.textContent = `Room ${formatRoomCode(netState.room.code)}`;
    dot.classList.remove('hidden');
  } else if (netState.mode === 'guest' && netState.guestPeer.status === 'connected' && netState.guestPeer.roomCode) {
    label.textContent = `Room ${formatRoomCode(netState.guestPeer.roomCode)}`;
    dot.classList.remove('hidden');
  } else {
    label.textContent = 'Party Room';
    dot.classList.add('hidden');
  }
}

function renderQrCode(inviteUrl) {
  const qrBox = document.getElementById('host-qr-box');
  if (!qrBox) return;
  if (!inviteUrl) {
    lastQrUrl = '';
    qrBox.textContent = 'QR Preview';
    return;
  }
  if (inviteUrl === lastQrUrl && qrBox.querySelector('svg')) return;

  if (typeof window.qrcode === 'function') {
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(inviteUrl);
      qr.make();
      qrBox.innerHTML = qr.createSvgTag({ scalable: true, margin: 2 });
      const svg = qrBox.querySelector('svg');
      if (svg) {
        svg.classList.add('w-full', 'h-full');
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', 'QR code to join room');
      }
      lastQrUrl = inviteUrl;
      return;
    } catch (e) {
      console.error('QR generation failed', e);
    }
  }

  lastQrUrl = '';
  qrBox.innerHTML = '<span class="text-[10px] font-bold text-[#724b2e] leading-tight px-1">QR unavailable offline — share the link or code</span>';
}

export function renderGuestStatus() {
  const statusEl = document.getElementById('guest-quick-status');
  const joinBtn = document.getElementById('btn-join-room-code');
  const disconnectBtn = document.getElementById('btn-guest-disconnect');
  const fallbackDetails = document.getElementById('guest-manual-fallback');
  updateTopPartyPill();
  if (!statusEl || !joinBtn || !disconnectBtn) return;

  const gp = netState.guestPeer;

  if (gp.status === 'idle') {
    statusEl.classList.add('hidden');
    joinBtn.disabled = false;
    joinBtn.textContent = 'Join Party Room';
    disconnectBtn.classList.add('hidden');
  } else if (gp.status === 'connecting') {
    const stageText = gp.stage === 'signing_in'
      ? 'Signing in with Google...'
      : gp.stage === 'joining'
        ? `Joining room <strong>${formatRoomCode(gp.roomCode)}</strong>...`
        : `Connecting to room <strong>${formatRoomCode(gp.roomCode)}</strong>...`;
    statusEl.className = 'rounded-xl border-2 border-[#b57a17] bg-[#fff1cc] text-[#593405] px-3.5 py-2.5 text-xs sm:text-sm font-bold flex items-center gap-2';
    statusEl.innerHTML = `<span class="w-2.5 h-2.5 rounded-full bg-[#d8962a] animate-ping shrink-0"></span><span>${stageText}</span>`;
    joinBtn.disabled = true;
    joinBtn.textContent = gp.stage === 'signing_in' ? 'Sign In...' : 'Joining...';
    disconnectBtn.classList.remove('hidden');
  } else if (gp.status === 'connected') {
    const hostLabel = gp.hostName ? `${gp.hostName}'s Room` : `Room ${formatRoomCode(gp.roomCode)}`;
    statusEl.className = 'rounded-xl border-2 border-[#14745e] bg-[#e0f2ec] text-[#0c4a3c] px-3.5 py-2.5 text-xs sm:text-sm font-bold flex items-center gap-2';
    statusEl.innerHTML = `<span class="w-2.5 h-2.5 rounded-full bg-[#14745e] shrink-0"></span><span>Connected to ${hostLabel}! Waiting for Host to launch a game...</span>`;
    joinBtn.disabled = true;
    joinBtn.textContent = 'Connected';
    disconnectBtn.classList.remove('hidden');
  } else if (gp.status === 'unavailable' || gp.status === 'error') {
    statusEl.className = 'rounded-xl border-2 border-[#a5241d] bg-[#ffe6e1] text-[#69130f] px-3.5 py-2.5 text-xs sm:text-sm font-bold';
    statusEl.textContent = gp.errorMsg || 'Unable to join room.';
    joinBtn.disabled = false;
    joinBtn.textContent = 'Join Party Room';
    disconnectBtn.classList.add('hidden');
    if (gp.status === 'unavailable' && fallbackDetails) {
      fallbackDetails.open = true;
    }
  } else {
    statusEl.classList.add('hidden');
    joinBtn.disabled = false;
    joinBtn.textContent = 'Join Party Room';
    disconnectBtn.classList.add('hidden');
  }
}

export function returnRoomToHub() {
  lobbyCallbacks.onCleanupGames();
  netState.activeGame = null;
  if (netState.mode === 'host') {
    setRoomGameStatus('lobby', '');
    broadcastToGuests(() => ({ type: 'RETURN_TO_HUB' }));
  }
  returnToLobbyView();
}

export function returnToLobbyView() {
  lobbyCallbacks.onCleanupGames();
  document.body.classList.remove('in-game');

  const modalIds = [
    'ek-game-view',
    'uno-game-view',
    'unm-game-view',
    'coup-game-view',
    'll-game-view',
    'ludo-game-view',
    'winner-modal',
    'ek-defuse-modal',
    'ek-future-modal',
    'ek-target-modal',
    'ek-favor-give-modal',
    'color-picker-modal',
    'unm-color-modal',
    'unm-swap-modal',
    'coup-target-modal',
    'coup-exchange-modal',
    'll-action-modal',
    'll-peek-modal'
  ];
  modalIds.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });

  document.getElementById('lobby-view').classList.remove('hidden');
  if (netState.mode === 'host') {
    document.getElementById('role-select-card').classList.add('hidden');
    document.getElementById('guest-panel').classList.add('hidden');
    document.getElementById('host-panel').classList.remove('hidden');
    renderHostLobby();
    openParchmentHub('party');
  } else if (netState.mode === 'guest') {
    document.getElementById('role-select-card').classList.add('hidden');
    document.getElementById('host-panel').classList.add('hidden');
    document.getElementById('guest-panel').classList.remove('hidden');
    renderGuestStatus();
    openParchmentHub('party');
  } else {
    closeParchmentHub();
    updateTopPartyPill();
  }
}

export function renderHostLobby() {
  const isSolo = netState.mode === 'solo';
  document.getElementById('host-mode-badge').textContent = isSolo ? 'Solo Practice Room' : 'Host Control Room';
  updateTopPartyPill();

  const quickCard = document.getElementById('host-quick-join-card');
  const manualFallback = document.getElementById('host-manual-fallback');
  if (quickCard) quickCard.classList.toggle('hidden', isSolo);
  if (manualFallback) manualFallback.classList.toggle('hidden', isSolo);

  if (!isSolo) {
    const { code, status, errorMsg } = netState.room;
    const formattedCode = code ? formatRoomCode(code) : '--- ---';
    const inviteUrl = code ? buildInviteUrl(code) : '';

    document.getElementById('host-room-code-display').textContent = formattedCode;
    document.getElementById('host-invite-link-input').value = inviteUrl;
    renderQrCode(inviteUrl);

    const shareBtn = document.getElementById('btn-share-invite-link');
    if (shareBtn) {
      shareBtn.classList.toggle('hidden', !(typeof navigator.share === 'function' && inviteUrl));
    }

    const pill = document.getElementById('host-room-status-pill');
    const errEl = document.getElementById('host-room-error');
    if (status === 'ready') {
      pill.textContent = '● Room Live — Ready';
      pill.className = 'px-2.5 py-0.5 rounded-full bg-[#e0f2ec] border border-[#14745e] text-[#0c4a3c] text-[11px] font-bold';
      errEl.classList.add('hidden');
    } else if (status === 'signing_in') {
      pill.textContent = '◌ Signing in with Google...';
      pill.className = 'px-2.5 py-0.5 rounded-full bg-[#fff1cc] border border-[#b57a17] text-[#593405] text-[11px] font-bold';
      errEl.classList.add('hidden');
    } else if (status === 'creating') {
      pill.textContent = '◌ Opening Room...';
      pill.className = 'px-2.5 py-0.5 rounded-full bg-[#fff1cc] border border-[#b57a17] text-[#593405] text-[11px] font-bold';
      errEl.classList.add('hidden');
    } else if (status === 'unavailable') {
      pill.textContent = '⚠ Offline — Manual Fallback';
      pill.className = 'px-2.5 py-0.5 rounded-full bg-[#fff1cc] border border-[#b57a17] text-[#593405] text-[11px] font-bold';
      errEl.textContent = errorMsg || 'Quick-Join signaling is unavailable — use Manual Fallback below.';
      errEl.classList.remove('hidden');
      if (manualFallback) manualFallback.open = true;
    } else if (status === 'error') {
      pill.textContent = '⚠ Room Error';
      pill.className = 'px-2.5 py-0.5 rounded-full bg-[#ffe6e1] border border-[#a5241d] text-[#69130f] text-[11px] font-bold';
      errEl.textContent = errorMsg || 'Could not open Quick-Join room.';
      errEl.classList.remove('hidden');
    } else {
      pill.textContent = '◌ Preparing Room...';
      pill.className = 'px-2.5 py-0.5 rounded-full bg-[#e8d5b3] border border-[#c7a97e] text-[#4a2511] text-[11px] font-bold';
      errEl.classList.add('hidden');
    }
  }

  // Roster
  const rosterEl = document.getElementById('host-roster-list');
  let rosterHtml = `
    <div class="p-2.5 rounded-xl bg-[#e0f2ec] border-2 border-[#14745e] flex items-center gap-2">
      <span class="w-2.5 h-2.5 rounded-full bg-[#14745e] shrink-0"></span>
      <div class="truncate">
        <div class="font-display text-xs font-bold text-[#0c4a3c] truncate">${netState.localName}</div>
        <div class="text-[10px] text-[#14745e] font-bold">Player 1 (Host)</div>
      </div>
    </div>
  `;

  if (isSolo) {
    ['Yuki (Bot)', 'Kenji (Bot)'].forEach((bName, i) => {
      rosterHtml += `
        <div class="p-2.5 rounded-xl bg-[#fff3d6] border-2 border-[#d49635] flex items-center gap-2">
          <span class="w-2.5 h-2.5 rounded-full bg-[#d49635] shrink-0"></span>
          <div class="truncate">
            <div class="font-display text-xs font-bold text-[#4a2511] truncate">${bName}</div>
            <div class="text-[10px] text-[#8a5710] font-bold">AI Opponent ${i + 1}</div>
          </div>
        </div>
      `;
    });
  } else {
    netState.guestSlots.forEach((slot) => {
      const isConn = slot.status === 'connected';
      const isJoining = slot.status === 'connecting';
      const dotClass = isConn ? 'bg-[#14745e]' : isJoining ? 'bg-[#d8962a] animate-ping' : 'bg-[#bfa482]';
      const boxClass = isConn
        ? 'bg-[#e0f2ec] border-[#14745e]'
        : isJoining
          ? 'bg-[#fff1cc] border-[#b57a17]'
          : 'bg-[#fffdf7] border-[#d6bc94]';
      const kickBtn = isConn
        ? `<button data-kick-slot="${slot.slotIndex}" class="ml-auto w-6 h-6 rounded-md bg-[#ffe6e1] hover:bg-[#b82924] text-[#8a231c] hover:text-white text-[10px] font-black shrink-0 border border-[#d67a70]" title="Remove ${slot.guestName}">✕</button>`
        : '';

      rosterHtml += `
        <div class="p-2.5 rounded-xl ${boxClass} border-2 flex items-center gap-2">
          <span class="w-2.5 h-2.5 rounded-full ${dotClass} shrink-0"></span>
          <div class="min-w-0 truncate">
            <div class="font-display text-xs font-bold ${isConn || isJoining ? 'text-[#3b1e0d]' : 'text-[#967052]'} truncate">
              ${isConn ? slot.guestName : isJoining ? 'Joining...' : 'Open Seat'}
            </div>
            <div class="text-[10px] ${isConn ? 'text-[#14745e]' : isJoining ? 'text-[#8a5710]' : 'text-[#967052]'} font-bold">${slot.label}</div>
          </div>
          ${kickBtn}
        </div>
      `;
    });
  }
  rosterEl.innerHTML = rosterHtml;

  if (!isSolo) {
    rosterEl.querySelectorAll('[data-kick-slot]').forEach((btn) => {
      btn.addEventListener('click', () => disconnectHostSlot(Number(btn.dataset.kickSlot)));
    });
  }

  const connectedCount = isSolo ? 2 : netState.guestSlots.filter((s) => s.status === 'connected').length;
  const canLaunch = connectedCount >= 1;
  ['btn-launch-ek', 'btn-launch-uno', 'btn-launch-unonomercy', 'btn-launch-coup', 'btn-launch-loveletter', 'btn-launch-ludo'].forEach((id) => {
    const btn = document.getElementById(id);
    if (btn) btn.disabled = !canLaunch;
  });

  const hintEl = document.getElementById('host-start-hint');
  if (isSolo) {
    hintEl.innerHTML = `<strong class="text-[#14745e]">Solo Practice Ready!</strong> Pick any of the 6 games below to play against 2 bots.`;
  } else if (canLaunch) {
    hintEl.innerHTML = `<strong class="text-[#14745e]">${connectedCount + 1} Players connected!</strong> Choose any of the 6 games below to launch.`;
  } else {
    hintEl.innerHTML = `Share your <strong>Room Code</strong>, link, or QR code above — once 1 friend joins, you can launch!`;
  }

  if (isSolo) return;

  // Render Legacy Manual Fallback Seats in Warm Parchment
  const slotsContainer = document.getElementById('guest-slots-container');
  slotsContainer.innerHTML = '';

  netState.guestSlots.forEach((slot) => {
    const card = document.createElement('div');
    card.className = 'parch-card p-3.5 flex flex-col justify-between gap-3';

    if (slot.status === 'connected') {
      const modeTag = slot.transport === 'firebase' ? 'Firebase Live Sync' : 'Manual WebRTC Active';
      card.innerHTML = `
        <div class="flex items-center justify-between">
          <span class="font-display text-xs font-bold uppercase text-[#14745e]">${slot.label}</span>
          <span class="px-2 py-0.5 rounded-full bg-[#e0f2ec] text-[#0c4a3c] text-[10px] font-bold">● Connected</span>
        </div>
        <div class="py-2 text-center">
          <div class="font-display text-base font-bold text-[#3b1e0d]">${slot.guestName}</div>
          <div class="text-xs text-[#724b2e]">${modeTag}</div>
        </div>
        <button data-reset-slot="${slot.slotIndex}" class="parch-btn-sand w-full py-1.5 rounded-lg text-xs">
          Disconnect Seat
        </button>
      `;
    } else if (slot.status === 'empty' || slot.status === 'gathering') {
      card.innerHTML = `
        <div class="flex items-center justify-between">
          <span class="font-display text-xs font-bold uppercase text-[#4a2511]">${slot.label}</span>
          <span class="text-[10px] font-bold text-[#967052]">Empty</span>
        </div>
        <p class="text-xs text-[#724b2e]">Generate a manual SDP invite code for ${slot.label}.</p>
        <button data-gen-invite="${slot.slotIndex}" ${slot.status === 'gathering' ? 'disabled' : ''} class="parch-btn-amber w-full py-2 rounded-xl text-xs">
          ${slot.status === 'gathering' ? 'Gathering ICE...' : 'Generate Invite Code'}
        </button>
      `;
    } else if (slot.status === 'waiting_answer') {
      card.innerHTML = `
        <div class="flex items-center justify-between">
          <span class="font-display text-xs font-bold uppercase text-[#8a5710]">${slot.label}</span>
          <span class="text-[10px] font-bold text-[#8a5710]">Awaiting Reply</span>
        </div>
        <div class="space-y-1.5">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-bold text-[#4a2511]">1. Share Invite:</span>
            <button data-copy-invite="${slot.slotIndex}" class="parch-btn-amber px-2.5 py-1 rounded text-[11px]">Copy Invite</button>
          </div>
          <textarea readonly rows="2" class="parch-input font-mono-code text-[10px] p-2">${slot.offerCode}</textarea>
        </div>
        <div class="space-y-1.5 pt-1 border-t border-dashed border-[#c9ac82]">
          <span class="text-[11px] font-bold text-[#4a2511] block">2. Paste Guest Reply:</span>
          <textarea id="reply-input-${slot.slotIndex}" rows="2" placeholder="Paste Reply Code here..." class="parch-input font-mono-code text-[10px] p-2"></textarea>
          <button data-connect-slot="${slot.slotIndex}" class="parch-btn-teal w-full py-1.5 rounded-lg text-xs">Connect ${slot.label}</button>
        </div>
      `;
    } else {
      card.innerHTML = `
        <div class="flex items-center justify-between">
          <span class="font-display text-xs font-bold uppercase text-[#14745e]">${slot.label}</span>
          <span class="text-[10px] font-bold text-[#14745e]">Connecting...</span>
        </div>
        <div class="py-4 text-center text-xs text-[#724b2e]">Establishing P2P link...</div>
      `;
    }
    slotsContainer.appendChild(card);
  });

  slotsContainer.querySelectorAll('[data-gen-invite]').forEach((btn) => {
    btn.addEventListener('click', () => hostGenerateInvite(Number(btn.dataset.genInvite)));
  });
  slotsContainer.querySelectorAll('[data-copy-invite]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.copyInvite);
      copyTextToClipboard(netState.guestSlots[idx].offerCode, `Copied ${netState.guestSlots[idx].label} Invite Code!`);
    });
  });
  slotsContainer.querySelectorAll('[data-connect-slot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.connectSlot);
      const val = document.getElementById(`reply-input-${idx}`).value;
      hostAcceptReply(idx, val);
    });
  });
  slotsContainer.querySelectorAll('[data-reset-slot]').forEach((btn) => {
    btn.addEventListener('click', () => disconnectHostSlot(Number(btn.dataset.resetSlot)));
  });
}

export function initLobbyUI({ onLaunchGame, onCleanupGames }) {
  lobbyCallbacks = { onLaunchGame, onCleanupGames };

  const mainNameInput = document.getElementById('player-name-input');
  const guestNameInput = document.getElementById('guest-name-input');
  const guestCodeInput = document.getElementById('guest-room-code-input');

  // Home screen live deck showcase + Swap Game cycler (cycles all 6 games)
  const cycleNextGame = () => {
    const idx = GAME_ORDER.indexOf(featuredGameKey);
    const nextKey = GAME_ORDER[(idx + 1) % GAME_ORDER.length];
    setFeaturedGame(nextKey);
  };
  setFeaturedGame('ek');
  document.querySelectorAll('[data-select-featured="next"]').forEach((deck) => {
    deck.addEventListener('click', cycleNextGame);
    deck.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        cycleNextGame();
      }
    });
  });
  document.querySelectorAll('[data-swap-cycle="next"]').forEach((bubble) => {
    bubble.addEventListener('click', (e) => {
      e.stopPropagation();
      cycleNextGame();
    });
  });

  // Home dock & corner buttons
  const playHeroBtn = document.getElementById('btn-home-play');
  if (playHeroBtn) {
    playHeroBtn.addEventListener('click', () => {
      if (netState.mode === 'host') {
        const participants = getActiveParticipants();
        if (participants.length >= 2) {
          closeParchmentHub();
          onLaunchGame(featuredGameKey, participants);
          return;
        }
        openParchmentHub('party');
        return;
      }
      netState.mode = 'solo';
      netState.localPlayerId = 'p1';
      netState.localName = getSanitizedName('You');
      closeParchmentHub();
      onLaunchGame(featuredGameKey, getActiveParticipants());
    });
  }

  document.getElementById('btn-dock-games').addEventListener('click', () => openParchmentHub('games'));
  document.getElementById('btn-dock-party').addEventListener('click', () => openParchmentHub('party'));
  document.getElementById('btn-top-party-room').addEventListener('click', () => openParchmentHub('party'));
  document.getElementById('btn-dock-rules').addEventListener('click', () => openParchmentHub('rules'));
  document.getElementById('btn-dock-solo').addEventListener('click', () => {
    netState.mode = 'solo';
    netState.localPlayerId = 'p1';
    netState.localName = getSanitizedName('You');
    closeParchmentHub();
    onLaunchGame(featuredGameKey, getActiveParticipants());
  });

  // Parchment Hub close & tab switching
  document.getElementById('btn-close-parchment-hub').addEventListener('click', closeParchmentHub);
  document.getElementById('parchment-hub-modal').addEventListener('click', (e) => {
    if (e.target.id === 'parchment-hub-modal') closeParchmentHub();
  });
  document.querySelectorAll('[data-hub-tab]').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => openParchmentHub(tabBtn.dataset.hubTab));
  });

  // Sync nickname inputs
  if (mainNameInput && guestNameInput) {
    mainNameInput.addEventListener('input', () => {
      if (guestNameInput.value !== mainNameInput.value) guestNameInput.value = mainNameInput.value;
    });
    guestNameInput.addEventListener('input', () => {
      if (mainNameInput.value !== guestNameInput.value) mainNameInput.value = guestNameInput.value;
    });
  }

  if (guestCodeInput) {
    guestCodeInput.addEventListener('input', () => {
      guestCodeInput.value = formatRoomCode(guestCodeInput.value);
    });
    guestCodeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        netState.localName = getSanitizedName('Guest');
        guestJoinByRoomCode(guestCodeInput.value);
      }
    });
  }

  document.getElementById('btn-choose-host').addEventListener('click', () => {
    netState.mode = 'host';
    netState.localPlayerId = 'p1';
    netState.localName = getSanitizedName('Player 1');
    document.getElementById('role-select-card').classList.add('hidden');
    document.getElementById('host-panel').classList.remove('hidden');
    hostStartQuickRoom();
    renderHostLobby();
  });

  document.getElementById('btn-choose-guest').addEventListener('click', () => {
    netState.mode = 'guest';
    netState.localName = getSanitizedName('Guest');
    if (guestNameInput && mainNameInput) guestNameInput.value = mainNameInput.value;
    document.getElementById('role-select-card').classList.add('hidden');
    document.getElementById('guest-panel').classList.remove('hidden');
    renderGuestStatus();
  });

  document.getElementById('btn-solo-bots').addEventListener('click', () => {
    netState.mode = 'solo';
    netState.localPlayerId = 'p1';
    netState.localName = getSanitizedName('You');
    document.getElementById('role-select-card').classList.add('hidden');
    document.getElementById('host-panel').classList.remove('hidden');
    renderHostLobby();
  });

  document.getElementById('btn-host-back').addEventListener('click', () => {
    hostCloseRoom();
    netState.mode = null;
    document.getElementById('host-panel').classList.add('hidden');
    document.getElementById('role-select-card').classList.remove('hidden');
    updateTopPartyPill();
  });

  document.getElementById('btn-guest-back').addEventListener('click', () => {
    guestDisconnect(true);
    netState.mode = null;
    clearRoomParamFromUrl();
    const banner = document.getElementById('guest-invite-banner');
    if (banner) banner.classList.add('hidden');
    document.getElementById('guest-panel').classList.add('hidden');
    document.getElementById('role-select-card').classList.remove('hidden');
    updateTopPartyPill();
  });

  // Host Quick-Join Controls
  document.getElementById('btn-copy-room-code').addEventListener('click', () => {
    if (!netState.room.code) return;
    copyTextToClipboard(formatRoomCode(netState.room.code), `Copied Room Code ${formatRoomCode(netState.room.code)}!`);
  });
  document.getElementById('btn-regen-room-code').addEventListener('click', () => {
    hostStartQuickRoom();
    showToast('Generated a fresh room code.', 'info');
  });
  document.getElementById('btn-copy-invite-link').addEventListener('click', () => {
    const url = document.getElementById('host-invite-link-input').value;
    if (!url) return;
    copyTextToClipboard(url, 'Invite link copied! Send it to friends.');
  });
  document.getElementById('btn-share-invite-link').addEventListener('click', async () => {
    const url = document.getElementById('host-invite-link-input').value;
    if (!url || typeof navigator.share !== 'function') return;
    try {
      await navigator.share({
        title: 'Join my Tabletop Arcade party!',
        text: `Join Room ${formatRoomCode(netState.room.code)} for 6 tabletop party games:`,
        url
      });
    } catch (e) {}
  });

  // Guest Quick-Join Controls
  document.getElementById('btn-join-room-code').addEventListener('click', () => {
    netState.localName = getSanitizedName('Guest');
    guestJoinByRoomCode(guestCodeInput ? guestCodeInput.value : '');
  });
  document.getElementById('btn-guest-disconnect').addEventListener('click', () => {
    guestDisconnect(false);
  });

  // Launch Games from Hub
  [
    ['btn-launch-ek', 'ek'],
    ['btn-launch-uno', 'uno'],
    ['btn-launch-unonomercy', 'unonomercy'],
    ['btn-launch-coup', 'coup'],
    ['btn-launch-loveletter', 'loveletter'],
    ['btn-launch-ludo', 'ludo']
  ].forEach(([btnId, gameKey]) => {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    btn.addEventListener('click', () => {
      const participants = getActiveParticipants();
      if (participants.length < 2) return;
      closeParchmentHub();
      onLaunchGame(gameKey, participants);
    });
  });

  // Legacy Manual Fallback Controls
  document.getElementById('btn-paste-offer').addEventListener('click', async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        document.getElementById('guest-offer-input').value = text;
        showToast('Pasted from clipboard!', 'info');
      } else {
        showToast('Use Ctrl+V / long-press Paste inside the box.', 'warn');
      }
    } catch (e) {
      showToast('Use Ctrl+V / long-press Paste inside the box.', 'warn');
    }
  });
  document.getElementById('btn-generate-answer').addEventListener('click', () => {
    const code = document.getElementById('guest-offer-input').value;
    if (!code.trim()) {
      showToast('Paste the Host Invite Code first.', 'warn');
      return;
    }
    netState.localName = getSanitizedName('Guest');
    guestCreateReply(code);
  });
  document.getElementById('btn-copy-answer').addEventListener('click', () => {
    const ans = document.getElementById('guest-answer-output').value;
    copyTextToClipboard(ans, 'Reply Code copied! Send it back to the Host.');
  });

  // Auto-open Guest Quick-Join inside Parchment Hub when landing via ?room=CODE invite link or QR code
  try {
    const params = new URLSearchParams(window.location.search);
    const roomParam = normalizeRoomCode(params.get('room') || '');
    if (roomParam.length === 6) {
      const formatted = formatRoomCode(roomParam);
      netState.mode = 'guest';
      document.getElementById('role-select-card').classList.add('hidden');
      document.getElementById('guest-panel').classList.remove('hidden');

      const banner = document.getElementById('guest-invite-banner');
      const bannerText = document.getElementById('guest-invite-banner-text');
      if (banner && bannerText) {
        bannerText.textContent = `Invited to Room ${formatted} — enter your nickname and tap Join!`;
        banner.classList.remove('hidden');
      }
      if (guestCodeInput) guestCodeInput.value = formatted;
      renderGuestStatus();
      openParchmentHub('party');
      if (guestNameInput) guestNameInput.focus();
    }
  } catch (e) {}
}
