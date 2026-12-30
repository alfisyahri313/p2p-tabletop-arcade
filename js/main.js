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
  initUnmUI,
  unmApplyClientState,
  unmCleanupTimers,
  unmDispatchAction,
  unmInitMatch,
  unmProcessAction,
  unmResetClientView
} from './games/uno-no-mercy.js';
import {
  coupApplyClientState,
  coupCleanupTimers,
  coupDispatchAction,
  coupInitMatch,
  coupProcessAction,
  coupResetClientView,
  initCoupUI
} from './games/coup.js';
import {
  initLlUI,
  llApplyClientState,
  llCleanupTimers,
  llDispatchAction,
  llInitMatch,
  llProcessAction,
  llResetClientView
} from './games/loveletter.js';
import {
  initLudoUI,
  ludoApplyClientState,
  ludoCleanupTimers,
  ludoDispatchAction,
  ludoInitMatch,
  ludoProcessAction,
  ludoResetClientView
} from './games/ludo.js';
import {
  getSanitizedName,
  initLobbyUI,
  renderGuestStatus,
  renderHostLobby,
  returnRoomToHub,
  returnToLobbyView
} from './ui/lobby.js';
import { initShowcaseUI } from './ui/showcase.js';

function cleanupGames() {
  ekCleanupTimers();
  unmCleanupTimers();
  coupCleanupTimers();
  llCleanupTimers();
  ludoCleanupTimers();
  ekResetClientView();
  unoResetClientView();
  unmResetClientView();
  coupResetClientView();
  llResetClientView();
  ludoResetClientView();
}

function launchGame(gameKey, participants) {
  cleanupGames();
  if (netState.mode === 'host') {
    setRoomGameStatus('playing', gameKey);
  }
  if (gameKey === 'ek') ekInitMatch(participants, true);
  else if (gameKey === 'uno') unoInitMatch(participants, true);
  else if (gameKey === 'unonomercy') unmInitMatch(participants, true);
  else if (gameKey === 'coup') coupInitMatch(participants, true);
  else if (gameKey === 'loveletter') llInitMatch(participants, true);
  else if (gameKey === 'ludo') ludoInitMatch(participants, true);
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
    } else if (msg.type === 'UNM_ACTION') {
      unmProcessAction(fromPlayerId, msg.action);
    } else if (msg.type === 'COUP_ACTION') {
      coupProcessAction(fromPlayerId, msg.action);
    } else if (msg.type === 'LL_ACTION') {
      llProcessAction(fromPlayerId, msg.action);
    } else if (msg.type === 'LUDO_ACTION') {
      ludoProcessAction(fromPlayerId, msg.action);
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
      if (netState.activeGame !== 'ek') cleanupGames();
      netState.activeGame = 'ek';
      ekApplyClientState(msg);
    } else if (msg.type === 'UNO_STATE') {
      if (netState.activeGame !== 'uno') cleanupGames();
      netState.activeGame = 'uno';
      unoApplyClientState(msg);
    } else if (msg.type === 'UNM_STATE') {
      if (netState.activeGame !== 'unonomercy') cleanupGames();
      netState.activeGame = 'unonomercy';
      unmApplyClientState(msg);
    } else if (msg.type === 'COUP_STATE') {
      if (netState.activeGame !== 'coup') cleanupGames();
      netState.activeGame = 'coup';
      coupApplyClientState(msg);
    } else if (msg.type === 'LL_STATE') {
      if (netState.activeGame !== 'loveletter') cleanupGames();
      netState.activeGame = 'loveletter';
      llApplyClientState(msg);
    } else if (msg.type === 'LUDO_STATE') {
      if (netState.activeGame !== 'ludo') cleanupGames();
      netState.activeGame = 'ludo';
      ludoApplyClientState(msg);
    }
  }
});

initLobbyUI({ onLaunchGame: launchGame, onCleanupGames: cleanupGames });
initShowcaseUI({ getSanitizedName, onLaunchGame: launchGame });
initEkUI({ onReturnHub: handleReturnFromGame });
initUnoUI({ onReturnHub: handleReturnFromGame });
initUnmUI({ onReturnHub: handleReturnFromGame });
initCoupUI({ onReturnHub: handleReturnFromGame });
initLlUI({ onReturnHub: handleReturnFromGame });
initLudoUI({ onReturnHub: handleReturnFromGame });

// Shared Winner Modal Actions
document.getElementById('btn-play-again').addEventListener('click', () => {
  if (netState.activeGame === 'ek') ekDispatchAction({ type: 'NEXT_ROUND' });
  else if (netState.activeGame === 'uno') unoDispatchAction({ type: 'NEXT_ROUND' });
  else if (netState.activeGame === 'unonomercy') unmDispatchAction({ type: 'NEXT_ROUND' });
  else if (netState.activeGame === 'coup') coupDispatchAction({ type: 'NEXT_ROUND' });
  else if (netState.activeGame === 'loveletter') llDispatchAction({ type: 'NEXT_ROUND' });
  else if (netState.activeGame === 'ludo') ludoDispatchAction({ type: 'NEXT_ROUND' });
});

document.getElementById('btn-modal-hub').addEventListener('click', () => {
  returnRoomToHub();
});
