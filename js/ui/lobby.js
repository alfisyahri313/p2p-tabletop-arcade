/**
 * Persistent WebRTC arcade lobby, roster renderer, and view transitions.
 */
import { copyTextToClipboard, showToast } from '../core/utils.js';
import {
  broadcastToGuests,
  getActiveParticipants,
  guestCreateReply,
  hostAcceptReply,
  hostGenerateInvite,
  netState
} from '../core/network.js';

let lobbyCallbacks = {
  onLaunchGame: () => {},
  onCleanupGames: () => {}
};

export function getSanitizedName(fallback) {
  const input = document.getElementById('player-name-input');
  const raw = input ? input.value.trim() : '';
  return raw ? raw.slice(0, 16) : fallback;
}

export function returnRoomToHub() {
  lobbyCallbacks.onCleanupGames();
  netState.activeGame = null;
  if (netState.mode === 'host') {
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
  }
}

export function renderHostLobby() {
  const isSolo = netState.mode === 'solo';
  document.getElementById('host-mode-badge').textContent = isSolo ? 'Solo Practice Room' : 'Host Control Room';
  document.getElementById('guest-slots-wrapper').classList.toggle('hidden', isSolo);

  const rosterEl = document.getElementById('host-roster-list');
  let rosterHtml = `
    <div class="p-2.5 rounded-lg bg-emerald-950/70 border border-emerald-500/40 flex items-center gap-2">
      <span class="w-2.5 h-2.5 rounded-full bg-emerald-400"></span>
      <div class="truncate">
        <div class="text-xs font-extrabold text-white truncate">${netState.localName}</div>
        <div class="text-[10px] text-emerald-300 font-semibold">Player 1 (You)</div>
      </div>
    </div>
  `;

  if (isSolo) {
    ['Bot Whiskers', 'Bot Boom'].forEach((bName, i) => {
      rosterHtml += `
        <div class="p-2.5 rounded-lg bg-purple-950/60 border border-purple-500/40 flex items-center gap-2">
          <span class="w-2.5 h-2.5 rounded-full bg-purple-400"></span>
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
      rosterHtml += `
        <div class="p-2.5 rounded-lg ${isConn ? 'bg-emerald-950/70 border-emerald-500/40' : 'bg-slate-900/70 border-slate-800'} border flex items-center gap-2">
          <span class="w-2.5 h-2.5 rounded-full ${isConn ? 'bg-emerald-400' : 'bg-slate-600'}"></span>
          <div class="truncate">
            <div class="text-xs font-extrabold ${isConn ? 'text-white' : 'text-slate-500'} truncate">
              ${isConn ? slot.guestName : 'Open Seat'}
            </div>
            <div class="text-[10px] ${isConn ? 'text-emerald-300' : 'text-slate-500'} font-semibold">${slot.label}</div>
          </div>
        </div>
      `;
    });
  }
  rosterEl.innerHTML = rosterHtml;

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
    hintEl.innerHTML = `Connect at least <strong class="text-white">1 Guest (Player 2)</strong> above to unlock the Game Library.`;
  }

  if (isSolo) return;

  const slotsContainer = document.getElementById('guest-slots-container');
  slotsContainer.innerHTML = '';

  netState.guestSlots.forEach((slot) => {
    const card = document.createElement('div');
    card.className = 'bg-slate-950/85 border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3';

    if (slot.status === 'connected') {
      card.innerHTML = `
        <div class="flex items-center justify-between">
          <span class="text-xs font-black uppercase text-emerald-400">${slot.label}</span>
          <span class="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">● Connected</span>
        </div>
        <div class="py-3 text-center">
          <div class="text-base font-black text-white">${slot.guestName}</div>
          <div class="text-xs text-slate-400 mt-1">WebRTC Link Active</div>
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
        <p class="text-xs text-slate-400">Generate a WebRTC invite code for ${slot.label}.</p>
        <button
          data-gen-invite="${slot.slotIndex}"
          ${slot.status === 'gathering' ? 'disabled' : ''}
          class="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-950 font-extrabold text-xs shadow transition"
        >
          ${slot.status === 'gathering' ? 'Gathering ICE...' : 'Generate Invite Code'}
        </button>
      `;
    } else {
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
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.resetSlot);
      const s = netState.guestSlots[idx];
      if (s.pc) try { s.pc.close(); } catch (e) {}
      s.status = 'empty';
      s.offerCode = '';
      s.guestName = '';
      renderHostLobby();
    });
  });
}

export function initLobbyUI({ onLaunchGame, onCleanupGames }) {
  lobbyCallbacks = { onLaunchGame, onCleanupGames };

  document.getElementById('btn-choose-host').addEventListener('click', () => {
    netState.mode = 'host';
    netState.localPlayerId = 'p1';
    netState.localName = getSanitizedName('Player 1');
    document.getElementById('role-select-card').classList.add('hidden');
    document.getElementById('host-panel').classList.remove('hidden');
    renderHostLobby();
  });

  document.getElementById('btn-choose-guest').addEventListener('click', () => {
    netState.mode = 'guest';
    netState.localName = getSanitizedName('Guest');
    document.getElementById('role-select-card').classList.add('hidden');
    document.getElementById('guest-panel').classList.remove('hidden');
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
    document.getElementById('host-panel').classList.add('hidden');
    document.getElementById('role-select-card').classList.remove('hidden');
  });

  document.getElementById('btn-guest-back').addEventListener('click', () => {
    document.getElementById('guest-panel').classList.add('hidden');
    document.getElementById('role-select-card').classList.remove('hidden');
  });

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
}
