/**
 * Persistent multiplayer room manager supporting:
 * 1. Primary Firebase Firestore real-time relay (6-char room code / invite link / QR code)
 *    — works over standard HTTPS/443 across Wi-Fi, 4G/5G CGNAT, and symmetric NATs with ZERO timeouts.
 * 2. Offline / firewall Manual WebRTC SDP copy-paste fallback.
 * Both transports expose identical sendToHost / broadcastToGuests APIs.
 */
import { showToast, encodeSignalToken, decodeSignalToken } from './utils.js';
import {
  fbCloseAndDeleteRoom,
  fbCreateRoom,
  fbJoinRoom,
  fbKickGuestFromRoom,
  fbLeaveRoom,
  fbSendGuestAction,
  fbSubscribeGuestRoom,
  fbSubscribeHostRoom,
  fbUpdateRoomStatus,
  fbWritePlayerState,
  signInWithGoogleForParty
} from './firebase-relay.js';

export const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ],
  iceCandidatePoolSize: 10
};

const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generateRoomCode() {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return code;
}

export function normalizeRoomCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

export function formatRoomCode(raw) {
  const clean = normalizeRoomCode(raw);
  if (clean.length <= 3) return clean;
  return `${clean.slice(0, 3)}-${clean.slice(3)}`;
}

export function buildInviteUrl(rawCode) {
  const clean = normalizeRoomCode(rawCode);
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  if (clean) url.searchParams.set('room', clean);
  return url.toString();
}

export const netState = {
  mode: null, // 'host' | 'guest' | 'solo'
  activeGame: null, // null | 'ek' | 'uno'
  localPlayerId: 'p1',
  localName: 'Player 1',
  room: {
    code: '',
    status: 'idle', // 'idle' | 'signing_in' | 'creating' | 'ready' | 'unavailable' | 'error'
    errorMsg: '',
    unsub: null,
    stateSeq: { p2: 0, p3: 0, p4: 0 }
  },
  guestSlots: [
    { slotIndex: 0, playerId: 'p2', label: 'Player 2', pc: null, dc: null, uid: '', transport: null, status: 'empty', offerCode: '', guestName: '' },
    { slotIndex: 1, playerId: 'p3', label: 'Player 3', pc: null, dc: null, uid: '', transport: null, status: 'empty', offerCode: '', guestName: '' },
    { slotIndex: 2, playerId: 'p4', label: 'Player 4', pc: null, dc: null, uid: '', transport: null, status: 'empty', offerCode: '', guestName: '' }
  ],
  guestPeer: {
    pc: null,
    dc: null,
    unsub: null,
    transport: null,
    roomCode: '',
    hostUid: '',
    hostName: '',
    status: 'idle', // 'idle' | 'signing_in' | 'gathering' | 'connecting' | 'connected' | 'unavailable' | 'error'
    stage: '',
    errorMsg: ''
  }
};

let handlers = {
  onLobbyChange: () => {},
  onHostMessage: () => {},
  onGuestMessage: () => {},
  onReturnToLobby: () => {},
  onGuestStatusChange: () => {}
};

export function registerNetworkHandlers(newHandlers) {
  handlers = { ...handlers, ...newHandlers };
}

function parseIncoming(raw) {
  if (raw && typeof raw === 'object') return raw;
  return JSON.parse(raw);
}

function resetSlot(slot) {
  slot.pc = null;
  slot.dc = null;
  slot.uid = '';
  slot.transport = null;
  slot.status = 'empty';
  slot.offerCode = '';
  slot.guestName = '';
}

function sendOnSlot(slot, payload) {
  if (slot.status !== 'connected') return;
  try {
    if (slot.transport === 'firebase' && netState.room.code && slot.uid) {
      const nextSeq = (netState.room.stateSeq[slot.playerId] || 0) + 1;
      netState.room.stateSeq[slot.playerId] = nextSeq;
      fbWritePlayerState(netState.room.code, slot.playerId, slot.uid, payload, nextSeq);
    } else if (slot.dc && slot.dc.readyState === 'open') {
      slot.dc.send(JSON.stringify(payload));
    }
  } catch (err) {
    console.error('Failed to send payload to slot', slot.playerId, err);
  }
}

export function setRoomGameStatus(status, activeGame = '') {
  if (netState.mode === 'host' && netState.room.code && netState.room.status === 'ready') {
    fbUpdateRoomStatus(netState.room.code, status, activeGame);
  }
}

export function disconnectHostSlot(slotIndex) {
  const slot = netState.guestSlots[slotIndex];
  if (!slot) return;
  const wasFirebase = slot.transport === 'firebase';
  const guestUid = slot.uid;
  const playerId = slot.playerId;

  if (slot.pc) {
    try { slot.pc.close(); } catch (e) {}
  }
  resetSlot(slot);
  handlers.onLobbyChange();

  if (wasFirebase && netState.room.code && guestUid) {
    fbKickGuestFromRoom(netState.room.code, guestUid, playerId);
  }
}

export function hostCloseRoom() {
  if (netState.room.unsub) {
    try { netState.room.unsub(); } catch (e) {}
    netState.room.unsub = null;
  }

  const seatedPids = netState.guestSlots
    .filter((s) => s.transport === 'firebase' && s.status === 'connected')
    .map((s) => s.playerId);

  const oldCode = netState.room.code;

  netState.guestSlots.forEach((slot) => {
    if (slot.pc) {
      try { slot.pc.close(); } catch (e) {}
    }
    resetSlot(slot);
  });

  netState.room.code = '';
  netState.room.status = 'idle';
  netState.room.errorMsg = '';
  netState.room.stateSeq = { p2: 0, p3: 0, p4: 0 };

  if (oldCode) {
    fbCloseAndDeleteRoom(oldCode, seatedPids).catch(() => {});
  }
}

function formatAuthError(err) {
  const code = err && err.code ? err.code : '';
  if (code === 'auth/popup-blocked') {
    return 'Popup blocked — allow popups for this site and click Host/Join again.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Google Sign-In was cancelled. Tap again when ready to host or join.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This domain is not yet authorized for Google Sign-In. Wait ~60s and reload.';
  }
  return err && err.message ? err.message : 'Unable to sign in with Google.';
}

function syncHostSlotsFromRoomDoc(roomData) {
  if (!roomData) return;
  const playersMap = roomData.players || {};
  const seatUids = Array.isArray(roomData.seatUids) ? roomData.seatUids : [];
  const activeGuestUids = seatUids.filter((uid) => uid !== roomData.hostUid);

  // Track previous connected guest UIDs for join/leave toasts
  const prevByUid = new Map();
  netState.guestSlots.forEach((s) => {
    if (s.transport === 'firebase' && s.uid) prevByUid.set(s.uid, s.guestName);
  });

  // Reset firebase-managed slots only (preserve any manual WebRTC fallback seats)
  netState.guestSlots.forEach((slot) => {
    if (slot.transport === 'firebase') resetSlot(slot);
  });

  activeGuestUids.forEach((uid) => {
    const entry = playersMap[uid];
    if (!entry || !entry.playerId) return;
    const slot = netState.guestSlots.find((s) => s.playerId === entry.playerId);
    if (!slot) return;
    slot.transport = 'firebase';
    slot.uid = uid;
    slot.status = 'connected';
    slot.guestName = String(entry.name || slot.label).slice(0, 16);

    if (!prevByUid.has(uid)) {
      showToast(`${slot.guestName} (${slot.label}) joined the party!`, 'success');
    }
    prevByUid.delete(uid);
  });

  // Notify for guests who left
  prevByUid.forEach((oldName) => {
    showToast(`${oldName || 'A player'} left the room.`, 'error');
  });

  handlers.onLobbyChange();
}

export async function hostStartQuickRoom(retryCount = 0) {
  hostCloseRoom();

  const code = generateRoomCode();
  netState.room.code = code;
  netState.room.errorMsg = '';
  netState.room.status = 'signing_in';
  handlers.onLobbyChange();

  try {
    await signInWithGoogleForParty();
  } catch (err) {
    console.error('Host Google Sign-In error:', err);
    netState.room.status = 'error';
    netState.room.errorMsg = formatAuthError(err);
    handlers.onLobbyChange();
    return;
  }

  netState.room.status = 'creating';
  handlers.onLobbyChange();

  try {
    await fbCreateRoom(code, netState.localName);
  } catch (err) {
    if (err && err.code === 'ROOM_EXISTS' && retryCount < 3) {
      return hostStartQuickRoom(retryCount + 1);
    }
    console.error('Firebase room create error:', err);
    netState.room.status = 'error';
    netState.room.errorMsg = err && err.message
      ? `Could not create room: ${err.message}`
      : 'Could not create party room. Try New Code or Manual Fallback.';
    handlers.onLobbyChange();
    return;
  }

  netState.room.status = 'ready';
  netState.room.errorMsg = '';
  netState.room.stateSeq = { p2: 0, p3: 0, p4: 0 };

  netState.room.unsub = fbSubscribeHostRoom(code, {
    onRoomData: (roomData) => {
      if (netState.room.code !== code) return;
      if (!roomData) return;
      syncHostSlotsFromRoomDoc(roomData);
    },
    onGuestAction: (playerId, msg) => {
      if (netState.room.code !== code) return;
      handlers.onHostMessage(playerId, msg);
    },
    onError: (err) => {
      console.error('Host room subscription error:', err);
      const codeHint = err && err.code ? ` (${err.code})` : '';
      netState.room.status = 'error';
      netState.room.errorMsg = `Lost sync with Firebase room${codeHint}. Try New Code.`;
      handlers.onLobbyChange();
    }
  });

  handlers.onLobbyChange();
  showToast(`Room ${formatRoomCode(code)} is live!`, 'success');
}

export async function guestDisconnect(silent = false) {
  const gp = netState.guestPeer;
  if (gp.unsub) {
    try { gp.unsub(); } catch (e) {}
    gp.unsub = null;
  }
  const oldRoomCode = gp.roomCode;
  const wasFirebase = gp.transport === 'firebase' && gp.status === 'connected';

  if (gp.pc) {
    try { gp.pc.close(); } catch (e) {}
  }
  gp.pc = null;
  gp.dc = null;
  gp.transport = null;
  gp.hostUid = '';
  gp.hostName = '';
  gp.status = 'idle';
  gp.stage = '';
  gp.errorMsg = '';

  if (wasFirebase && oldRoomCode) {
    fbLeaveRoom(oldRoomCode).catch(() => {});
  }
  if (!silent) handlers.onGuestStatusChange();
}

export async function guestJoinByRoomCode(rawCode) {
  const code = normalizeRoomCode(rawCode);
  if (code.length !== 6) {
    netState.guestPeer.status = 'error';
    netState.guestPeer.errorMsg = 'Enter a valid 6-character room code (e.g., K7M-9P2).';
    handlers.onGuestStatusChange();
    return;
  }

  await guestDisconnect(true);
  netState.guestPeer.roomCode = code;
  netState.guestPeer.errorMsg = '';
  netState.guestPeer.status = 'connecting';
  netState.guestPeer.stage = 'signing_in';
  handlers.onGuestStatusChange();

  try {
    await signInWithGoogleForParty();
  } catch (err) {
    console.error('Guest Google Sign-In error:', err);
    netState.guestPeer.status = 'error';
    netState.guestPeer.stage = '';
    netState.guestPeer.errorMsg = formatAuthError(err);
    handlers.onGuestStatusChange();
    return;
  }

  netState.guestPeer.stage = 'joining';
  handlers.onGuestStatusChange();

  let joined;
  try {
    joined = await fbJoinRoom(code, netState.localName);
  } catch (err) {
    console.error('Firebase join error:', err);
    netState.guestPeer.status = 'error';
    netState.guestPeer.stage = '';
    const errCode = err && err.code ? err.code : '';
    if (errCode === 'ROOM_NOT_FOUND') {
      netState.guestPeer.errorMsg = `Room ${formatRoomCode(code)} not found. Double-check the code with the Host.`;
    } else if (errCode === 'ROOM_CLOSED') {
      netState.guestPeer.errorMsg = `Room ${formatRoomCode(code)} has already been closed.`;
    } else if (errCode === 'ROOM_FULL') {
      netState.guestPeer.errorMsg = `Room ${formatRoomCode(code)} is full (max 4 players).`;
    } else if (errCode === 'GAME_IN_PROGRESS') {
      netState.guestPeer.errorMsg = `Room ${formatRoomCode(code)} is currently in a match. Wait for the Host to return to the lobby.`;
    } else if (errCode === 'IS_HOST') {
      netState.guestPeer.errorMsg = `You are already the Host of room ${formatRoomCode(code)}. Open a different account/device to join as a guest.`;
    } else {
      netState.guestPeer.errorMsg = `Unable to join room: ${err && err.message ? err.message : 'connection error'}.`;
    }
    handlers.onGuestStatusChange();
    return;
  }

  netState.localPlayerId = joined.playerId;
  netState.guestPeer.transport = 'firebase';
  netState.guestPeer.hostUid = joined.hostUid;
  netState.guestPeer.hostName = joined.hostName || 'Host';
  netState.guestPeer.status = 'connected';
  netState.guestPeer.stage = 'connected';
  netState.guestPeer.errorMsg = '';

  netState.guestPeer.unsub = fbSubscribeGuestRoom(code, joined.playerId, {
    onRoomData: (roomData) => {
      if (netState.guestPeer.roomCode !== code) return;
      if (!roomData || roomData.status === 'closed') {
        const wasConnected = netState.guestPeer.status === 'connected';
        guestDisconnect(true);
        if (wasConnected) {
          showToast('Host closed the party room.', 'error');
          handlers.onReturnToLobby();
        }
        handlers.onGuestStatusChange();
        return;
      }
      // Detect if Host kicked this guest
      const myUid = joined.user.uid;
      if (Array.isArray(roomData.seatUids) && !roomData.seatUids.includes(myUid)) {
        guestDisconnect(true);
        showToast('You were removed from the room by the Host.', 'warn');
        handlers.onReturnToLobby();
        handlers.onGuestStatusChange();
        return;
      }
      if (roomData.hostName) {
        netState.guestPeer.hostName = roomData.hostName;
      }
      handlers.onGuestStatusChange();
    },
    onStateMessage: (msg) => {
      if (netState.guestPeer.roomCode !== code) return;
      handlers.onGuestMessage(msg);
    },
    onError: (err) => {
      console.error('Guest room subscription error:', err);
    }
  });

  showToast(`Joined ${joined.hostName}'s party room!`, 'success');
  handlers.onGuestStatusChange();
}

// --------------------------------------------------------------------------
// MANUAL SDP COPY-PASTE FALLBACK (preserved verbatim for offline/firewalls)
// --------------------------------------------------------------------------
export function waitForIceGathering(pc, timeoutMs = 1500) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      pc.removeEventListener('icegatheringstatechange', onStateChange);
      resolve();
    };
    const onStateChange = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    pc.addEventListener('icegatheringstatechange', onStateChange);
    setTimeout(finish, timeoutMs);
  });
}

function setupHostDataChannel(slot, dc) {
  dc.onopen = () => {
    slot.status = 'connected';
    slot.transport = 'manual';
    if (!slot.guestName) slot.guestName = slot.label;
    handlers.onLobbyChange();
    showToast(`${slot.guestName} (${slot.label}) joined the Arcade Room!`, 'success');
    dc.send(JSON.stringify({
      type: 'WELCOME',
      assignedPlayerId: slot.playerId,
      hostName: netState.localName
    }));
  };

  dc.onmessage = (event) => {
    try {
      const msg = parseIncoming(event.data);
      handlers.onHostMessage(slot.playerId, msg);
    } catch (e) {
      console.error('Malformed message from guest', e);
    }
  };

  dc.onclose = () => {
    if (slot.dc !== dc) return;
    resetSlot(slot);
    handlers.onLobbyChange();
  };
}

export async function hostGenerateInvite(slotIndex) {
  const slot = netState.guestSlots[slotIndex];
  if (slot.pc) {
    try { slot.pc.close(); } catch (e) {}
  }

  slot.status = 'gathering';
  slot.transport = 'manual';
  slot.offerCode = '';
  handlers.onLobbyChange();

  const pc = new RTCPeerConnection(RTC_CONFIG);
  const dc = pc.createDataChannel('arcade-p2p', { ordered: true });
  slot.pc = pc;
  slot.dc = dc;

  setupHostDataChannel(slot, dc);

  pc.onconnectionstatechange = () => {
    if (slot.pc !== pc) return;
    if (['disconnected', 'failed', 'closed'].includes(pc.connectionState)) {
      if (slot.status === 'connected') {
        showToast(`${slot.guestName || slot.label} disconnected.`, 'error');
      }
      resetSlot(slot);
      handlers.onLobbyChange();
    }
  };

  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceGathering(pc, 1500);

    slot.offerCode = encodeSignalToken({
      v: 2,
      seat: slot.playerId,
      hostName: netState.localName,
      sdp: pc.localDescription
    });
    slot.status = 'waiting_answer';
    handlers.onLobbyChange();
    showToast(`Invite code ready for ${slot.label}!`, 'success');
  } catch (err) {
    console.error(err);
    resetSlot(slot);
    handlers.onLobbyChange();
    showToast('Failed to generate WebRTC invite.', 'error');
  }
}

export async function hostAcceptReply(slotIndex, replyToken) {
  const slot = netState.guestSlots[slotIndex];
  if (!slot.pc) {
    showToast('Generate an invite code first.', 'warn');
    return;
  }
  try {
    const data = decodeSignalToken(replyToken);
    if (!data || !data.sdp || data.sdp.type !== 'answer') {
      throw new Error('Invalid reply code.');
    }
    slot.guestName = (data.guestName || slot.label).slice(0, 16);
    await slot.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
    slot.status = 'connecting';
    handlers.onLobbyChange();
    showToast(`Connecting to ${slot.guestName}...`, 'info');
  } catch (err) {
    console.error(err);
    showToast('Invalid Reply Code. Copy the full text from Guest.', 'error');
  }
}

export async function guestCreateReply(offerToken) {
  try {
    const data = decodeSignalToken(offerToken);
    if (!data || !data.sdp || data.sdp.type !== 'offer') {
      throw new Error('Invalid Invite Code.');
    }

    if (netState.guestPeer.pc) {
      try { netState.guestPeer.pc.close(); } catch (e) {}
    }

    netState.localPlayerId = data.seat || 'p2';
    const pc = new RTCPeerConnection(RTC_CONFIG);
    netState.guestPeer.pc = pc;
    netState.guestPeer.transport = 'manual';
    netState.guestPeer.status = 'gathering';

    pc.ondatachannel = (event) => {
      const dc = event.channel;
      netState.guestPeer.dc = dc;
      dc.onopen = () => {
        netState.guestPeer.status = 'connected';
        const statusEl = document.getElementById('guest-connection-status');
        if (statusEl) {
          statusEl.innerHTML = `<span class="w-3 h-3 rounded-full bg-emerald-400"></span><span class="text-emerald-300 font-bold">Connected to ${data.hostName || 'Host'}! Waiting for Host to launch a game...</span>`;
        }
        showToast('Connected to Arcade Room!', 'success');
        dc.send(JSON.stringify({ type: 'HELLO', name: netState.localName }));
      };
      dc.onmessage = (ev) => {
        try {
          const msg = parseIncoming(ev.data);
          handlers.onGuestMessage(msg);
        } catch (e) {
          console.error('Bad message from host', e);
        }
      };
      dc.onclose = () => {
        showToast('Disconnected from Host.', 'error');
        handlers.onReturnToLobby();
      };
    };

    await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitForIceGathering(pc, 1500);

    const replyCode = encodeSignalToken({
      v: 2,
      guestName: netState.localName,
      sdp: pc.localDescription
    });
    const outEl = document.getElementById('guest-answer-output');
    const boxEl = document.getElementById('guest-answer-box');
    if (outEl) outEl.value = replyCode;
    if (boxEl) boxEl.classList.remove('hidden');
    showToast('Reply code ready! Send it back to the Host.', 'success');
  } catch (err) {
    console.error(err);
    showToast('Invalid Invite Code. Paste the full code from Host.', 'error');
  }
}

export function sendToHost(payload) {
  const gp = netState.guestPeer;
  try {
    if (gp.transport === 'firebase' && gp.roomCode && gp.hostUid) {
      fbSendGuestAction(gp.roomCode, gp.hostUid, netState.localPlayerId, payload);
    } else if (gp.dc && gp.dc.readyState === 'open') {
      gp.dc.send(JSON.stringify(payload));
    }
  } catch (err) {
    console.error('Failed to send message to host', err);
  }
}

export function broadcastToGuests(buildMsgForPlayerFn) {
  if (netState.mode !== 'host') return;
  netState.guestSlots.forEach((slot) => {
    if (slot.status === 'connected') {
      sendOnSlot(slot, buildMsgForPlayerFn(slot.playerId));
    }
  });
}

export function getActiveParticipants() {
  if (netState.mode === 'solo') {
    return [
      { id: 'p1', name: netState.localName, isBot: false },
      { id: 'p2', name: 'Bot Whiskers', isBot: true },
      { id: 'p3', name: 'Bot Boom', isBot: true }
    ];
  }
  const connected = netState.guestSlots.filter((s) => s.status === 'connected');
  return [
    { id: 'p1', name: netState.localName, isBot: false },
    ...connected.map((s) => ({
      id: s.playerId,
      name: s.guestName || s.label,
      isBot: false
    }))
  ];
}
