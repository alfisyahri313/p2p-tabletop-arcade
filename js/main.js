/**
 * P2P Tabletop Arcade entry point wiring core services, WebRTC callbacks, UI views, and games.
 */
import { initAudioToggle } from './core/audio.js';
import { initVisualFX } from './core/fx.js';
import { showToast } from './core/utils.js';
import { netState, registerNetworkHandlers, setRoomGameStatus } from './core/network.js';
import {
  ekApplyClientState,
  ekCleanupTimers,
  ekDispatchAction,
  ekInitMatch,
  ekProcessAction,
  ekResetClientView,
  initEkUI
} from './games/exploding-kittens.js';
import {
  initUnoUI,
  unoApplyClientState,
  unoDispatchAction,
  unoInitMatch,
  unoProcessAction,
  unoResetClientView
} from './games/uno.js';
import {
  getSanitizedName,
  initLobbyUI,
  renderGuestStatus,
  renderHostLobby,
  returnRoomToHub,
  returnToLobbyView
} from './ui/lobby.js';
import { initShowcaseUI } from './ui/showcase.js';

function launchGame(gameKey, participants) {
  if (netState.mode === 'host') {
    setRoomGameStatus('playing', gameKey);
  }
  if (gameKey === 'ek') {
    ekInitMatch(participants, true);
  } else if (gameKey === 'uno') {
    unoInitMatch(participants, true);
  }
}

function cleanupGames() {
  ekCleanupTimers();
  ekResetClientView();
  unoResetClientView();
}

function handleReturnFromGame() {
  if (netState.mode === 'guest') returnToLobbyView();
  else returnRoomToHub();
}

initAudioToggle();
initVisualFX();

registerNetworkHandlers({
  onLobbyChange: () => renderHostLobby(),
  onGuestStatusChange: () => renderGuestStatus(),
  onReturnToLobby: () => returnToLobbyView(),
  onHostMessage: (fromPlayerId, msg) => {
    if (msg.type === 'HELLO') {
      const slot = netState.guestSlots.find((s) => s.playerId === fromPlayerId);
      if (slot && msg.name) {
        slot.guestName = msg.name.slice(0, 16);
        renderHostLobby();
      }
    } else if (msg.type === 'EK_ACTION') {
      ekProcessAction(fromPlayerId, msg.action);
    } else if (msg.type === 'UNO_ACTION') {
      unoProcessAction(fromPlayerId, msg.action);
    }
  },
  onGuestMessage: (msg) => {
    if (msg.type === 'WELCOME') {
      netState.localPlayerId = msg.assignedPlayerId;
    } else if (msg.type === 'RETURN_TO_HUB') {
      netState.activeGame = null;
      returnToLobbyView();
      showToast('Host returned the room to the Arcade Hub.', 'info');
    } else if (msg.type === 'EK_STATE') {
      netState.activeGame = 'ek';
      ekApplyClientState(msg);
    } else if (msg.type === 'UNO_STATE') {
      netState.activeGame = 'uno';
      unoApplyClientState(msg);
    }
  }
});

initLobbyUI({ onLaunchGame: launchGame, onCleanupGames: cleanupGames });
initShowcaseUI({ getSanitizedName, onLaunchGame: launchGame });
initEkUI({ onReturnHub: handleReturnFromGame });
initUnoUI({ onReturnHub: handleReturnFromGame });

// Shared Winner Modal Actions
document.getElementById('btn-play-again').addEventListener('click', () => {
  if (netState.activeGame === 'ek') ekDispatchAction({ type: 'NEXT_ROUND' });
  else if (netState.activeGame === 'uno') unoDispatchAction({ type: 'NEXT_ROUND' });
});

document.getElementById('btn-modal-hub').addEventListener('click', () => {
  returnRoomToHub();
});
