/**
 * Persistent serverless WebRTC star-topology manager (callback-driven to avoid circular imports).
 */
import { showToast, encodeSignalToken, decodeSignalToken } from './utils.js';

export const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

export const netState = {
  mode: null, // 'host' | 'guest' | 'solo'
  activeGame: null, // null | 'ek' | 'uno'
  localPlayerId: 'p1',
  localName: 'Player 1',
  guestSlots: [
    { slotIndex: 0, playerId: 'p2', label: 'Player 2', pc: null, dc: null, status: 'empty', offerCode: '', guestName: '' },
    { slotIndex: 1, playerId: 'p3', label: 'Player 3', pc: null, dc: null, status: 'empty', offerCode: '', guestName: '' },
    { slotIndex: 2, playerId: 'p4', label: 'Player 4', pc: null, dc: null, status: 'empty', offerCode: '', guestName: '' }
  ],
  guestPeer: {
    pc: null,
    dc: null,
    status: 'idle'
  }
};

let handlers = {
  onLobbyChange: () => {},
  onHostMessage: () => {},
  onGuestMessage: () => {},
  onReturnToLobby: () => {}
};

export function registerNetworkHandlers(newHandlers) {
  handlers = { ...handlers, ...newHandlers };
}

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
      const msg = JSON.parse(event.data);
      handlers.onHostMessage(slot.playerId, msg);
    } catch (e) {
      console.error('Malformed message from guest', e);
    }
  };

  dc.onclose = () => {
    slot.status = 'empty';
    handlers.onLobbyChange();
  };
}

export async function hostGenerateInvite(slotIndex) {
  const slot = netState.guestSlots[slotIndex];
  if (slot.pc) {
    try { slot.pc.close(); } catch (e) {}
  }

  slot.status = 'gathering';
  slot.offerCode = '';
  handlers.onLobbyChange();

  const pc = new RTCPeerConnection(RTC_CONFIG);
  const dc = pc.createDataChannel('arcade-p2p', { ordered: true });
  slot.pc = pc;
  slot.dc = dc;

  setupHostDataChannel(slot, dc);

  pc.onconnectionstatechange = () => {
    if (['disconnected', 'failed', 'closed'].includes(pc.connectionState)) {
      if (slot.status === 'connected') {
        showToast(`${slot.guestName || slot.label} disconnected.`, 'error');
      }
      slot.status = 'empty';
      slot.offerCode = '';
      slot.guestName = '';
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
    slot.status = 'empty';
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
          const msg = JSON.parse(ev.data);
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
  const dc = netState.guestPeer.dc;
  if (dc && dc.readyState === 'open') {
    dc.send(JSON.stringify(payload));
  }
}

export function broadcastToGuests(buildMsgForPlayerFn) {
  if (netState.mode !== 'host') return;
  netState.guestSlots.forEach((slot) => {
    if (slot.status === 'connected' && slot.dc && slot.dc.readyState === 'open') {
      const payload = buildMsgForPlayerFn(slot.playerId);
      slot.dc.send(JSON.stringify(payload));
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
