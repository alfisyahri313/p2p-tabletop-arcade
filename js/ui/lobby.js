/**
 * Persistent WebRTC arcade lobby (PeerJS Quick-Join + Manual Fallback), roster renderer, and view transitions.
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

export function getSanitizedName(fallback) {
  const input = document.getElementById('player-name-input');
  const guestInput = document.getElementById('guest-name-input');
  const raw = ((input && input.value.trim()) || (guestInput && guestInput.value.trim()) || '');
  return raw ? raw.slice(0, 16) : fallback;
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
  qrBox.innerHTML = '<span class="text-[10px] font-bold text-slate-500 leading-tight px-1">QR unavailable offline — share the link or code</span>';
}

export function renderGuestStatus() {
  const statusEl = document.getElementById('guest-quick-status');
  const joinBtn = document.getElementById('btn-join-room-code');
  const disconnectBtn = document.getElementById('btn-guest-disconnect');
  const fallbackDetails = document.getElementById('guest-manual-fallback');
  if (!statusEl || !joinBtn || !disconnectBtn) return;

  const gp = netState.guestPeer;

  if (gp.status === 'idle') {
    statusEl.classList.add('hidden');
    joinBtn.disabled = false;
    joinBtn.textContent = '⚡ Join Party Room';
    disconnectBtn.classList.add('hidden');
  } else if (gp.status === 'connecting') {
    const stageText = gp.stage === 'signing_in'
      ? 'Signing in with Google...'
      : gp.stage === 'joining'
        ? `Joining room <strong>${formatRoomCode(gp.roomCode)}</strong>...`
        : `Connecting to room <strong>${formatRoomCode(gp.roomCode)}</strong>...`;
    statusEl.className = 'rounded-xl border border-sky-500/40 bg-sky-950/60 text-sky-200 px-3.5 py-2.5 text-xs sm:text-sm font-semibold flex items-center gap-2';
    statusEl.innerHTML = `<span class="w-2.5 h-2.5 rounded-full bg-sky-400 animate-ping shrink-0"></span><span>${stageText}</span>`;
    joinBtn.disabled = true;
    joinBtn.textContent = gp.stage === 'signing_in' ? 'Sign In...' : 'Joining...';
    disconnectBtn.classList.remove('hidden');
  } else if (gp.status === 'connected') {
    const hostLabel = gp.hostName ? `${gp.hostName}'s Room` : `Room ${formatRoomCode(gp.roomCode)}`;
    statusEl.className = 'rounded-xl border border-emerald-500/50 bg-emerald-950/70 text-emerald-200 px-3.5 py-2.5 text-xs sm:text-sm font-bold flex items-center gap-2';
    statusEl.innerHTML = `<span class="w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0"></span><span>Connected to ${hostLabel}! Waiting for Host to launch a game...</span>`;
    joinBtn.disabled = true;
    joinBtn.textContent = '● Connected';
    disconnectBtn.classList.remove('hidden');
  } else if (gp.status === 'unavailable' || gp.status === 'error') {
    statusEl.className = 'rounded-xl border border-rose-500/45 bg-rose-950/70 text-rose-200 px-3.5 py-2.5 text-xs sm:text-sm font-semibold';
    statusEl.textContent = gp.errorMsg || 'Unable to join room.';
    joinBtn.disabled = false;
    joinBtn.textContent = '⚡ Join Party Room';
    disconnectBtn.classList.add('hidden');
    if (gp.status === 'unavailable' && fallbackDetails) {
      fallbackDetails.open = true;
    }
  } else {
    statusEl.classList.add('hidden');
    joinBtn.disabled = false;
    joinBtn.textContent = '⚡ Join Party Room';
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

  const modalIds = [
    'ek-game-view',
    'uno-game-view',
    'winner-modal',
    'ek-defuse-modal',
    'ek-future-modal',
    'ek-target-modal',
    'ek-favor-give-modal',
    'color-picker-modal'
  ];
  modalIds.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });

  document.getElementById('lobby-view').classList.remove('hidden');
  if (netState.mode === 'host' || netState.mode === 'solo') {
    document.getElementById('role-select-card').classList.add('hidden');
    document.getElementById('host-panel').classList.remove('hidden');
    renderHostLobby();
  } else if (netState.mode === 'guest') {
    document.getElementById('role-select-card').classList.add('hidden');
    document.getElementById('guest-panel').classList.remove('hidden');
    renderGuestStatus();
  }
}

export function renderHostLobby() {
  const isSolo = netState.mode === 'solo';
  document.getElementById('host-mode-badge').textContent = isSolo ? 'Solo Practice Room' : 'Host Control Room';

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
      pill.textContent = '● Room Live — Ready for Friends';
      pill.className = 'px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[11px] font-bold';
      errEl.classList.add('hidden');
    } else if (status === 'signing_in') {
      pill.textContent = '◌ Signing in with Google...';
      pill.className = 'px-2.5 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/40 text-sky-200 text-[11px] font-bold';
      errEl.classList.add('hidden');
    } else if (status === 'creating') {
      pill.textContent = '◌ Opening Room...';
      pill.className = 'px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[11px] font-bold';
      errEl.classList.add('hidden');
    } else if (status === 'unavailable') {
      pill.textContent = '⚠ Offline — Use Manual Fallback';
      pill.className = 'px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[11px] font-bold';
      errEl.textContent = errorMsg || 'Quick-Join signaling is unavailable — use Manual Fallback below.';
      errEl.classList.remove('hidden');
      if (manualFallback) manualFallback.open = true;
    } else if (status === 'error') {
      pill.textContent = '⚠ Room Error';
      pill.className = 'px-2.5 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/40 text-rose-300 text-[11px] font-bold';
      errEl.textContent = errorMsg || 'Could not open Quick-Join room.';
      errEl.classList.remove('hidden');
    } else {
      pill.textContent = '◌ Preparing Room...';
      pill.className = 'px-2.5 py-0.5 rounded-full bg-slate-800 border border-slate-600 text-slate-300 text-[11px] font-bold';
      errEl.classList.add('hidden');
    }
  }

  // Roster
  const rosterEl = document.getElementById('host-roster-list');
  let rosterHtml = `
    <div class="p-2.5 rounded-lg bg-emerald-950/70 border border-emerald-500/40 flex items-center gap-2">
      <span class="w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0"></span>
      <div class="truncate">
        <div class="text-xs font-extrabold text-white truncate">${netState.localName}</div>
        <div class="text-[10px] text-emerald-300 font-semibold">Player 1 (Host)</div>
      </div>
    </div>
  `;

  if (isSolo) {
    ['Bot Whiskers', 'Bot Boom'].forEach((bName, i) => {
      rosterHtml += `
        <div class="p-2.5 rounded-lg bg-purple-950/60 border border-purple-500/40 flex items-center gap-2">
          <span class="w-2.5 h-2.5 rounded-full bg-purple-400 shrink-0"></span>
          <div class="truncate">
            <div class="text-xs font-extrabold text-white truncate">${bName}</div>
            <div class="text-[10px] text-purple-300 font-semibold">AI Bot ${i + 1}</div>
          </div>
        </div>
      `;
    });
  } else {
    netState.guestSlots.forEach((slot) => {
      const isConn = slot.status === 'connected';
      const isJoining = slot.status === 'connecting';
      const dotClass = isConn ? 'bg-emerald-400' : isJoining ? 'bg-sky-400 animate-ping' : 'bg-slate-600';
      const borderClass = isConn ? 'bg-emerald-950/70 border-emerald-500/40' : isJoining ? 'bg-sky-950/50 border-sky-500/40' : 'bg-slate-900/70 border-slate-800';
      const kickBtn = isConn
        ? `<button data-kick-slot="${slot.slotIndex}" class="ml-auto w-6 h-6 rounded-md bg-slate-800/90 hover:bg-rose-600 text-slate-300 hover:text-white text-[10px] font-black shrink-0" title="Remove ${slot.guestName}">✕</button>`
        : '';

      rosterHtml += `
        <div class="p-2.5 rounded-lg ${borderClass} border flex items-center gap-2">
          <span class="w-2.5 h-2.5 rounded-full ${dotClass} shrink-0"></span>
          <div class="min-w-0 truncate">
            <div class="text-xs font-extrabold ${isConn || isJoining ? 'text-white' : 'text-slate-500'} truncate">
              ${isConn ? slot.guestName : isJoining ? 'Joining...' : 'Open Seat'}
            </div>
            <div class="text-[10px] ${isConn ? 'text-emerald-300' : isJoining ? 'text-sky-300' : 'text-slate-500'} font-semibold">${slot.label}</div>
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
  document.getElementById('btn-launch-ek').disabled = !canLaunch;
  document.getElementById('btn-launch-uno').disabled = !canLaunch;

  const hintEl = document.getElementById('host-start-hint');
  if (isSolo) {
    hintEl.innerHTML = `<strong class="text-purple-300">Solo Practice Ready!</strong> Pick either game below to test against 2 AI bots.`;
  } else if (canLaunch) {
    hintEl.innerHTML = `<strong class="text-emerald-400">${connectedCount + 1} Players connected!</strong> Choose any game below to launch for the room.`;
  } else {
    hintEl.innerHTML = `Share your <strong class="text-amber-300">Room Code</strong>, link, or QR code above — once 1 friend joins, you can launch!`;
  }

  if (isSolo) return;

  // Render Legacy Manual Fallback Seats
  const slotsContainer = document.getElementById('guest-slots-container');
  slotsContainer.innerHTML = '';

  netState.guestSlots.forEach((slot) => {
    const card = document.createElement('div');
    card.className = 'bg-slate-950/85 border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3';

    if (slot.status === 'connected') {
      const modeTag = slot.transport === 'firebase' ? 'Firebase Live Sync' : 'Manual WebRTC Active';
      card.innerHTML = `
        <div class="flex items-center justify-between">
          <span class="text-xs font-black uppercase text-emerald-400">${slot.label}</span>
          <span class="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">● Connected</span>
        </div>
        <div class="py-3 text-center">
          <div class="text-base font-black text-white">${slot.guestName}</div>
          <div class="text-xs text-slate-400 mt-1">${modeTag}</div>
        </div>
        <button data-reset-slot="${slot.slotIndex}" class="w-full py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300">
          Disconnect Seat
        </button>
      `;
    } else if (slot.status === 'empty' || slot.status === 'gathering') {
      card.innerHTML = `
        <div class="flex items-center justify-between">
          <span class="text-xs font-black uppercase text-slate-300">${slot.label}</span>
          <span class="text-[10px] font-semibold text-slate-500">Empty</span>
        </div>
        <p class="text-xs text-slate-400">Generate a manual SDP invite code for ${slot.label}.</p>
        <button
          data-gen-invite="${slot.slotIndex}"
          ${slot.status === 'gathering' ? 'disabled' : ''}
          class="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-950 font-extrabold text-xs shadow transition"
        >
          ${slot.status === 'gathering' ? 'Gathering ICE...' : 'Generate Invite Code'}
        </button>
      `;
    } else if (slot.status === 'waiting_answer') {
      card.innerHTML = `
        <div class="flex items-center justify-between">
          <span class="text-xs font-black uppercase text-amber-400">${slot.label}</span>
          <span class="text-[10px] font-bold text-amber-300">Awaiting Reply</span>
        </div>
        <div class="space-y-1.5">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-bold text-slate-300">1. Share Invite:</span>
            <button data-copy-invite="${slot.slotIndex}" class="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-[11px]">
              Copy Invite
            </button>
          </div>
          <textarea readonly rows="2" class="w-full p-2 rounded-lg bg-slate-900 border border-slate-700 text-[10px] font-mono text-amber-200">${slot.offerCode}</textarea>
        </div>
        <div class="space-y-1.5 pt-1 border-t border-slate-800">
          <span class="text-[11px] font-bold text-slate-300 block">2. Paste Guest Reply:</span>
          <textarea id="reply-input-${slot.slotIndex}" rows="2" placeholder="Paste Reply Code here..." class="w-full p-2 rounded-lg bg-slate-900 border border-slate-700 text-[10px] font-mono text-emerald-300"></textarea>
          <button data-connect-slot="${slot.slotIndex}" class="w-full py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs">
            Connect ${slot.label}
          </button>
        </div>
      `;
    } else {
      card.innerHTML = `
        <div class="flex items-center justify-between">
          <span class="text-xs font-black uppercase text-sky-400">${slot.label}</span>
          <span class="text-[10px] font-bold text-sky-300">Connecting...</span>
        </div>
        <div class="py-4 text-center text-xs text-slate-300">Establishing P2P link...</div>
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

  // Keep nickname inputs synchronized across lobby & quick-join panel
  if (mainNameInput && guestNameInput) {
    mainNameInput.addEventListener('input', () => {
      if (guestNameInput.value !== mainNameInput.value) guestNameInput.value = mainNameInput.value;
    });
    guestNameInput.addEventListener('input', () => {
      if (mainNameInput.value !== guestNameInput.value) mainNameInput.value = guestNameInput.value;
    });
  }

  // Format room code cleanly as XXX-XXX while typing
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
    document.getElementById('host-panel').classList.add('hidden');
    document.getElementById('role-select-card').classList.remove('hidden');
  });

  document.getElementById('btn-guest-back').addEventListener('click', () => {
    guestDisconnect(true);
    clearRoomParamFromUrl();
    const banner = document.getElementById('guest-invite-banner');
    if (banner) banner.classList.add('hidden');
    document.getElementById('guest-panel').classList.add('hidden');
    document.getElementById('role-select-card').classList.remove('hidden');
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
        title: 'Join my P2P Tabletop Arcade party!',
        text: `Join Room ${formatRoomCode(netState.room.code)} for Exploding Kittens & UNO:`,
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
  document.getElementById('btn-launch-ek').addEventListener('click', () => {
    const participants = getActiveParticipants();
    if (participants.length < 2) return;
    onLaunchGame('ek', participants);
  });

  document.getElementById('btn-launch-uno').addEventListener('click', () => {
    const participants = getActiveParticipants();
    if (participants.length < 2) return;
    onLaunchGame('uno', participants);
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

  // Auto-open Guest Quick-Join when landing via ?room=CODE invite link or QR code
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
      if (guestNameInput) guestNameInput.focus();
    }
  } catch (e) {}
}
