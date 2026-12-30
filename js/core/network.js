/**
 * Persistent serverless WebRTC manager supporting:
 * 1. Primary PeerJS Quick-Join via 6-char room code / invite link / QR code
 * 2. Offline / firewall Manual SDP copy-paste fallback
 * Both transports expose identical sendToHost / broadcastToGuests APIs.
 */
import { showToast, encodeSignalToken, decodeSignalToken } from './utils.js';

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
const PEER_PREFIX = 'pta-arcade-v1-';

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
    status: 'idle', // 'idle' | 'creating' | 'ready' | 'unavailable' | 'error'
    errorMsg: '',
    peer: null,
    keepaliveTimer: null
  },
  guestSlots: [
    { slotIndex: 0, playerId: 'p2', label: 'Player 2', pc: null, dc: null, peerConn: null, transport: null, status: 'empty', offerCode: '', guestName: '' },
    { slotIndex: 1, playerId: 'p3', label: 'Player 3', pc: null, dc: null, peerConn: null, transport: null, status: 'empty', offerCode: '', guestName: '' },
    { slotIndex: 2, playerId: 'p4', label: 'Player 4', pc: null, dc: null, peerConn: null, transport: null, status: 'empty', offerCode: '', guestName: '' }
  ],
  guestPeer: {
    pc: null,
    dc: null,
    peer: null,
    peerConn: null,
    transport: null,
    roomCode: '',
    hostName: '',
    status: 'idle', // 'idle' | 'gathering' | 'connecting' | 'connected' | 'unavailable' | 'error'
    stage: '', // 'signaling' | 'dialing' | 'ice_checking' | 'ice_failed' | 'connected'
    errorMsg: '',
    connectTimer: null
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
  slot.peerConn = null;
  slot.transport = null;
  slot.status = 'empty';
  slot.offerCode = '';
  slot.guestName = '';
}

function sendOnSlot(slot, payload) {
  if (slot.status !== 'connected') return;
  try {
    if (slot.transport === 'peerjs' && slot.peerConn && slot.peerConn.open) {
      slot.peerConn.send(payload);
    } else if (slot.dc && slot.dc.readyState === 'open') {
      slot.dc.send(JSON.stringify(payload));
    }
  } catch (err) {
    console.error('Failed to send payload to slot', slot.playerId, err);
  }
}

export function disconnectHostSlot(slotIndex) {
  const slot = netState.guestSlots[slotIndex];
  if (!slot) return;
  if (slot.peerConn) {
    try { slot.peerConn.close(); } catch (e) {}
  }
  if (slot.pc) {
    try { slot.pc.close(); } catch (e) {}
  }
  resetSlot(slot);
  handlers.onLobbyChange();
}

function clearHostKeepalive() {
  if (netState.room.keepaliveTimer) {
    clearInterval(netState.room.keepaliveTimer);
    netState.room.keepaliveTimer = null;
  }
}

function tryReconnectHostPeer() {
  const peer = netState.room.peer;
  if (!peer || peer.destroyed) return;
  if (peer.disconnected) {
    try {
      peer.reconnect();
    } catch (e) {}
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && netState.mode === 'host') {
      tryReconnectHostPeer();
    }
  });
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (netState.mode === 'host') tryReconnectHostPeer();
  });
}

export function hostCloseRoom() {
  clearHostKeepalive();
  netState.guestSlots.forEach((slot) => {
    if (slot.peerConn) {
      try { slot.peerConn.close(); } catch (e) {}
    }
    if (slot.pc) {
      try { slot.pc.close(); } catch (e) {}
    }
    resetSlot(slot);
  });

  if (netState.room.peer) {
    try { netState.room.peer.destroy(); } catch (e) {}
    netState.room.peer = null;
  }
  netState.room.code = '';
  netState.room.status = 'idle';
  netState.room.errorMsg = '';
}

export function hostStartQuickRoom(retryCount = 0) {
  clearHostKeepalive();
  if (netState.room.peer) {
    try { netState.room.peer.destroy(); } catch (e) {}
    netState.room.peer = null;
  }

  const code = generateRoomCode();
  netState.room.code = code;
  netState.room.errorMsg = '';

  if (typeof window.Peer !== 'function') {
    netState.room.status = 'unavailable';
    netState.room.errorMsg = 'Quick-Join signaling is unavailable on this network — use Manual Fallback below.';
    handlers.onLobbyChange();
    return;
  }

  netState.room.status = 'creating';
  handlers.onLobbyChange();

  let peer;
  try {
    peer = new window.Peer(PEER_PREFIX + code.toLowerCase(), {
      config: RTC_CONFIG,
      debug: 1
    });
  } catch (err) {
    console.error(err);
    netState.room.status = 'unavailable';
    netState.room.errorMsg = 'Could not initialize PeerJS Quick-Join — use Manual Fallback below.';
    handlers.onLobbyChange();
    return;
  }

  netState.room.peer = peer;

  peer.on('open', () => {
    if (netState.room.peer !== peer) return;
    netState.room.status = 'ready';
    netState.room.errorMsg = '';
    handlers.onLobbyChange();

    clearHostKeepalive();
    netState.room.keepaliveTimer = setInterval(() => {
      if (netState.room.peer !== peer || peer.destroyed) {
        clearHostKeepalive();
        return;
      }
      if (peer.disconnected) {
        try { peer.reconnect(); } catch (e) {}
      }
    }, 10000);
  });

  peer.on('connection', (conn) => {
    const slot = netState.guestSlots.find((s) => s.status === 'empty');
    if (!slot) {
      conn.on('open', () => {
        try { conn.send({ type: 'ROOM_FULL' }); } catch (e) {}
        setTimeout(() => {
          try { conn.close(); } catch (e) {}
        }, 250);
      });
      return;
    }

    slot.peerConn = conn;
    slot.transport = 'peerjs';
    slot.status = 'connecting';
    const metaName = conn.metadata && conn.metadata.name ? String(conn.metadata.name).trim() : '';
    slot.guestName = (metaName || slot.label).slice(0, 16);
    handlers.onLobbyChange();

    const watchHostIce = () => {
      const pc = conn.peerConnection;
      if (!pc) return;
      pc.addEventListener('iceconnectionstatechange', () => {
        if (slot.peerConn !== conn) return;
        if (pc.iceConnectionState === 'failed') {
          showToast(`Direct P2P to ${slot.guestName} blocked by NAT/firewall. Try same Wi-Fi or Manual Fallback.`, 'warn');
        }
      });
    };
    setTimeout(watchHostIce, 0);

    conn.on('open', () => {
      if (slot.peerConn !== conn) return;
      slot.status = 'connected';
      handlers.onLobbyChange();
      showToast(`${slot.guestName} (${slot.label}) joined the party!`, 'success');
      sendOnSlot(slot, {
        type: 'WELCOME',
        assignedPlayerId: slot.playerId,
        hostName: netState.localName
      });
    });

    conn.on('data', (raw) => {
      try {
        const msg = parseIncoming(raw);
        handlers.onHostMessage(slot.playerId, msg);
      } catch (e) {
        console.error('Malformed PeerJS message from guest', e);
      }
    });

    const handleDrop = () => {
      if (slot.peerConn !== conn) return;
      const wasConnected = slot.status === 'connected';
      const oldName = slot.guestName || slot.label;
      resetSlot(slot);
      handlers.onLobbyChange();
      if (wasConnected) {
        showToast(`${oldName} left the room.`, 'error');
      }
    };

    conn.on('close', handleDrop);
    conn.on('error', handleDrop);
  });

  peer.on('disconnected', () => {
    if (netState.room.peer !== peer || peer.destroyed) return;
    setTimeout(() => tryReconnectHostPeer(), 800);
  });

  peer.on('error', (err) => {
    if (netState.room.peer !== peer) return;
    if (err && err.type === 'unavailable-id' && retryCount < 3) {
      hostStartQuickRoom(retryCount + 1);
      return;
    }
    console.error('PeerJS host error:', err);
    if (err && (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error' || err.type === 'socket-closed')) {
      netState.room.status = 'unavailable';
      netState.room.errorMsg = 'Signaling server unreachable — expand Manual Fallback below.';
    } else {
      netState.room.status = 'error';
      netState.room.errorMsg = `Room error: ${err && err.message ? err.message : 'Unable to open room'}. Try New Code or Manual Fallback.`;
    }
    handlers.onLobbyChange();
  });
}

function clearGuestTimer() {
  if (netState.guestPeer.connectTimer) {
    clearTimeout(netState.guestPeer.connectTimer);
    netState.guestPeer.connectTimer = null;
  }
}

export function guestDisconnect(silent = false) {
  clearGuestTimer();
  const gp = netState.guestPeer;
  if (gp.peerConn) {
    try { gp.peerConn.close(); } catch (e) {}
  }
  if (gp.peer) {
    try { gp.peer.destroy(); } catch (e) {}
  }
  if (gp.pc) {
    try { gp.pc.close(); } catch (e) {}
  }
  gp.pc = null;
  gp.dc = null;
  gp.peer = null;
  gp.peerConn = null;
  gp.transport = null;
  gp.hostName = '';
  gp.status = 'idle';
  gp.stage = '';
  gp.errorMsg = '';
  if (!silent) handlers.onGuestStatusChange();
}

export function guestJoinByRoomCode(rawCode) {
  const code = normalizeRoomCode(rawCode);
  if (code.length !== 6) {
    netState.guestPeer.status = 'error';
    netState.guestPeer.errorMsg = 'Enter a valid 6-character room code (e.g., K7M-9P2).';
    handlers.onGuestStatusChange();
    return;
  }

  guestDisconnect(true);
  netState.guestPeer.roomCode = code;
  netState.guestPeer.errorMsg = '';

  if (typeof window.Peer !== 'function') {
    netState.guestPeer.status = 'unavailable';
    netState.guestPeer.errorMsg = 'Quick-Join signaling is unavailable on this network — expand Manual Fallback below.';
    handlers.onGuestStatusChange();
    return;
  }

  netState.guestPeer.status = 'connecting';
  netState.guestPeer.stage = 'signaling';
  handlers.onGuestStatusChange();

  let peer;
  try {
    peer = new window.Peer(undefined, {
      config: RTC_CONFIG,
      debug: 1
    });
  } catch (err) {
    console.error(err);
    netState.guestPeer.status = 'unavailable';
    netState.guestPeer.errorMsg = 'Could not initialize PeerJS Quick-Join — expand Manual Fallback below.';
    handlers.onGuestStatusChange();
    return;
  }

  netState.guestPeer.peer = peer;
  netState.guestPeer.connectTimer = setTimeout(() => {
    if (netState.guestPeer.peer !== peer || netState.guestPeer.status === 'connected') return;
    const stage = netState.guestPeer.stage;
    guestDisconnect(true);
    netState.guestPeer.roomCode = code;
    netState.guestPeer.status = 'error';
    if (stage === 'signaling') {
      netState.guestPeer.errorMsg = `Signaling server (0.peerjs.com) timed out. Check your internet connection or expand Manual Fallback below.`;
    } else if (stage === 'ice_checking' || stage === 'ice_failed') {
      netState.guestPeer.errorMsg = `Direct P2P to room ${formatRoomCode(code)} was blocked by NAT/mobile carrier firewall (no TURN relay). Connect both devices to the same Wi-Fi or use Manual Fallback.`;
    } else {
      netState.guestPeer.errorMsg = `Room ${formatRoomCode(code)} did not respond in time. Make sure the Host tab is open and active, then retry.`;
    }
    handlers.onGuestStatusChange();
  }, 25000);

  peer.on('open', () => {
    if (netState.guestPeer.peer !== peer) return;
    netState.guestPeer.stage = 'dialing';
    handlers.onGuestStatusChange();

    const conn = peer.connect(PEER_PREFIX + code.toLowerCase(), {
      reliable: true,
      serialization: 'json',
      metadata: { name: netState.localName }
    });
    netState.guestPeer.peerConn = conn;
    netState.guestPeer.transport = 'peerjs';

    const attachIceDiagnostics = () => {
      const pc = conn.peerConnection;
      if (!pc || netState.guestPeer.peerConn !== conn) return;
      if (pc.iceConnectionState === 'checking') {
        netState.guestPeer.stage = 'ice_checking';
        handlers.onGuestStatusChange();
      }
      pc.addEventListener('iceconnectionstatechange', () => {
        if (netState.guestPeer.peerConn !== conn || netState.guestPeer.status === 'connected') return;
        const iceState = pc.iceConnectionState;
        if (iceState === 'checking') {
          netState.guestPeer.stage = 'ice_checking';
          handlers.onGuestStatusChange();
        } else if (iceState === 'failed') {
          clearGuestTimer();
          guestDisconnect(true);
          netState.guestPeer.roomCode = code;
          netState.guestPeer.stage = 'ice_failed';
          netState.guestPeer.status = 'error';
          netState.guestPeer.errorMsg = `Direct P2P to room ${formatRoomCode(code)} was blocked by NAT/firewall (symmetric NAT or cellular CGNAT). Try connecting both devices to the same Wi-Fi.`;
          handlers.onGuestStatusChange();
        }
      });
    };
    setTimeout(attachIceDiagnostics, 0);

    conn.on('open', () => {
      if (netState.guestPeer.peerConn !== conn) return;
      clearGuestTimer();
      netState.guestPeer.status = 'connected';
      netState.guestPeer.stage = 'connected';
      netState.guestPeer.errorMsg = '';
      showToast('Connected to party room!', 'success');
      conn.send({ type: 'HELLO', name: netState.localName });
      handlers.onGuestStatusChange();
    });

    conn.on('data', (raw) => {
      try {
        const msg = parseIncoming(raw);
        if (msg.type === 'ROOM_FULL') {
          guestDisconnect(true);
          netState.guestPeer.roomCode = code;
          netState.guestPeer.status = 'error';
          netState.guestPeer.errorMsg = `Room ${formatRoomCode(code)} is full (max 4 players).`;
          handlers.onGuestStatusChange();
          return;
        }
        if (msg.type === 'WELCOME' && msg.hostName) {
          netState.guestPeer.hostName = msg.hostName;
          handlers.onGuestStatusChange();
        }
        handlers.onGuestMessage(msg);
      } catch (e) {
        console.error('Bad PeerJS message from host', e);
      }
    });

    conn.on('close', () => {
      if (netState.guestPeer.peerConn !== conn) return;
      const wasConnected = netState.guestPeer.status === 'connected';
      guestDisconnect(true);
      if (wasConnected) {
        showToast('Disconnected from Host.', 'error');
        handlers.onReturnToLobby();
      }
      handlers.onGuestStatusChange();
    });

    conn.on('error', (err) => {
      if (netState.guestPeer.peerConn !== conn) return;
      clearGuestTimer();
      console.error('PeerJS guest connection error:', err);
      netState.guestPeer.status = 'error';
      netState.guestPeer.errorMsg = `Could not connect to room ${formatRoomCode(code)}.`;
      handlers.onGuestStatusChange();
    });
  });

  peer.on('disconnected', () => {
    if (netState.guestPeer.peer !== peer || peer.destroyed || netState.guestPeer.status === 'connected') return;
    try { peer.reconnect(); } catch (e) {}
  });

  peer.on('error', (err) => {
    if (netState.guestPeer.peer !== peer) return;
    clearGuestTimer();
    console.error('PeerJS guest error:', err);
    if (err && err.type === 'peer-unavailable') {
      netState.guestPeer.status = 'error';
      netState.guestPeer.errorMsg = `Room ${formatRoomCode(code)} not found. Double-check the code or make sure Host is online.`;
    } else if (err && (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error' || err.type === 'socket-closed')) {
      netState.guestPeer.status = 'unavailable';
      netState.guestPeer.errorMsg = 'Signaling server unreachable — expand Manual Fallback below.';
    } else {
      netState.guestPeer.status = 'error';
      netState.guestPeer.errorMsg = `Unable to join: ${err && err.message ? err.message : 'connection failed'}.`;
    }
    handlers.onGuestStatusChange();
  });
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
    if (gp.transport === 'peerjs' && gp.peerConn && gp.peerConn.open) {
      gp.peerConn.send(payload);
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
