/**
 * Firebase Auth (Google Sign-In) + Firestore Enterprise real-time room relay.
 * Uses standard HTTPS/WSS (port 443) so multiplayer works reliably across
 * Wi-Fi, 4G/5G cellular CGNAT, and symmetric NATs with zero ICE/TURN timeouts.
 */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getFirestore,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';

let app = null;
let auth = null;
let db = null;
let initPromise = null;
let currentUser = null;
let authListeners = new Set();

export async function ensureFirebaseReady() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const res = await fetch('./firebase-applet-config.json');
    if (!res.ok) throw new Error('Missing firebase-applet-config.json');
    const cfg = await res.json();
    app = initializeApp(cfg);
    auth = getAuth(app);
    db = cfg.firestoreDatabaseId
      ? getFirestore(app, cfg.firestoreDatabaseId)
      : getFirestore(app);

    await new Promise((resolve) => {
      const unsub = onAuthStateChanged(auth, (user) => {
        currentUser = user || null;
        authListeners.forEach((fn) => fn(currentUser));
        unsub();
        resolve();
      });
    });

    onAuthStateChanged(auth, (user) => {
      currentUser = user || null;
      authListeners.forEach((fn) => fn(currentUser));
    });

    return { app, auth, db, config: cfg };
  })();
  return initPromise;
}

export function onFirebaseAuthChange(listener) {
  authListeners.add(listener);
  if (auth) listener(currentUser);
  return () => authListeners.delete(listener);
}

export function getFirebaseUser() {
  return currentUser;
}

export async function signInWithGoogleForParty() {
  await ensureFirebaseReady();
  if (auth.currentUser) return auth.currentUser;

  // Firebase Auth authorizes localhost, not numeric 127.0.0.1
  if (window.location.hostname === '127.0.0.1') {
    const standalone = new URL(window.location.href);
    standalone.hostname = 'localhost';
    window.location.replace(standalone.toString());
    throw new Error('Redirecting to localhost for Google Sign-In...');
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  currentUser = cred.user;
  return cred.user;
}

export async function signOutFirebase() {
  await ensureFirebaseReady();
  await signOut(auth);
  currentUser = null;
}

function makeRoomRef(roomCode) {
  return doc(db, 'rooms', roomCode);
}

function makeStateRef(roomCode, playerId) {
  return doc(db, 'rooms', roomCode, 'states', playerId);
}

function makeActionsCol(roomCode) {
  return collection(db, 'rooms', roomCode, 'actions');
}

function logFirestoreError(error, operationType, path) {
  const u = auth ? auth.currentUser : null;
  const info = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u ? u.uid : null,
      email: u ? u.email : null,
      emailVerified: u ? u.emailVerified : null
    }
  };
  console.error('Firestore Error:', JSON.stringify(info));
}

export async function fbCreateRoom(roomCode, hostName) {
  await ensureFirebaseReady();
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const safeName = String(hostName || 'Player 1').trim().slice(0, 24) || 'Player 1';
  const ref = makeRoomRef(roomCode);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const err = new Error('ROOM_EXISTS');
      err.code = 'ROOM_EXISTS';
      throw err;
    }

    await setDoc(ref, {
      hostUid: user.uid,
      hostName: safeName,
      status: 'lobby',
      activeGame: '',
      seatUids: [user.uid],
      players: {
        [user.uid]: { playerId: 'p1', name: safeName }
      },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    return { roomCode, user };
  } catch (err) {
    if (err.code !== 'ROOM_EXISTS') logFirestoreError(err, 'create', `rooms/${roomCode}`);
    throw err;
  }
}

export async function fbUpdateRoomStatus(roomCode, status, activeGame = '') {
  if (!db || !auth || !auth.currentUser) return;
  try {
    await updateDoc(makeRoomRef(roomCode), {
      status,
      activeGame,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    logFirestoreError(err, 'update', `rooms/${roomCode}`);
  }
}

export async function fbKickGuestFromRoom(roomCode, guestUid, playerId) {
  if (!db || !auth || !auth.currentUser) return;
  const ref = makeRoomRef(roomCode);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const data = snap.data();
    const newUids = (data.seatUids || []).filter((uid) => uid !== guestUid);
    const newPlayers = { ...(data.players || {}) };
    delete newPlayers[guestUid];

    await updateDoc(ref, {
      seatUids: newUids,
      players: newPlayers,
      updatedAt: serverTimestamp()
    });
    if (playerId) {
      await deleteDoc(makeStateRef(roomCode, playerId)).catch(() => {});
    }
  } catch (err) {
    logFirestoreError(err, 'update', `rooms/${roomCode}`);
  }
}

export async function fbCloseAndDeleteRoom(roomCode) {
  if (!db || !auth || !auth.currentUser || !roomCode) return;
  try {
    await updateDoc(makeRoomRef(roomCode), {
      status: 'closed',
      activeGame: '',
      updatedAt: serverTimestamp()
    });
  } catch (e) {}

  await Promise.allSettled(
    ['p2', 'p3', 'p4'].map((pid) => deleteDoc(makeStateRef(roomCode, pid)))
  );
  await deleteDoc(makeRoomRef(roomCode)).catch(() => {});
}

export function fbSubscribeHostRoom(roomCode, { onRoomData, onGuestAction, onError }) {
  const hostUid = auth && auth.currentUser ? auth.currentUser.uid : '';
  if (!db || !hostUid) {
    if (onError) onError(new Error('Host auth not resolved before subscribing.'));
    return () => {};
  }

  const unsubRoom = onSnapshot(
    makeRoomRef(roomCode),
    (snap) => {
      if (!snap.exists()) {
        onRoomData(null);
        return;
      }
      onRoomData(snap.data());
    },
    (err) => {
      logFirestoreError(err, 'get', `rooms/${roomCode}`);
      if (onError) onError(err);
    }
  );

  const actionsQuery = query(makeActionsCol(roomCode), where('hostUid', '==', hostUid));

  const unsubActions = onSnapshot(
    actionsQuery,
    (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type !== 'added') return;
        const actionDoc = change.doc;
        const data = actionDoc.data();
        if (data && data.playerId && data.payloadJson) {
          try {
            const msg = JSON.parse(data.payloadJson);
            onGuestAction(data.playerId, msg, data.senderUid);
          } catch (e) {
            console.error('Bad action JSON', e);
          }
        }
        deleteDoc(actionDoc.ref).catch(() => {});
      });
    },
    (err) => {
      logFirestoreError(err, 'list', `rooms/${roomCode}/actions`);
      if (onError) onError(err);
    }
  );

  return () => {
    unsubRoom();
    unsubActions();
  };
}

export async function fbWritePlayerState(roomCode, playerId, recipientUid, payloadObj, seq) {
  if (!db || !auth || !auth.currentUser) return;
  try {
    await setDoc(makeStateRef(roomCode, playerId), {
      hostUid: auth.currentUser.uid,
      recipientUid,
      payloadJson: JSON.stringify(payloadObj),
      seq,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    logFirestoreError(err, 'write', `rooms/${roomCode}/states/${playerId}`);
  }
}

export async function fbJoinRoom(roomCode, guestName) {
  await ensureFirebaseReady();
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const safeName = String(guestName || 'Guest').trim().slice(0, 24) || 'Guest';
  const ref = makeRoomRef(roomCode);

  const snap = await getDoc(ref);
  if (!snap.exists()) {
    const err = new Error('ROOM_NOT_FOUND');
    err.code = 'ROOM_NOT_FOUND';
    throw err;
  }

  const data = snap.data();
  if (data.status === 'closed') {
    const err = new Error('ROOM_CLOSED');
    err.code = 'ROOM_CLOSED';
    throw err;
  }

  if (data.hostUid === user.uid) {
    const err = new Error('IS_HOST');
    err.code = 'IS_HOST';
    throw err;
  }

  // Already seated (e.g., page reload or retry)
  if (Array.isArray(data.seatUids) && data.seatUids.includes(user.uid)) {
    const existingEntry = data.players[user.uid];
    return {
      roomCode,
      hostUid: data.hostUid,
      hostName: data.hostName,
      playerId: existingEntry.playerId,
      user
    };
  }

  if (data.status !== 'lobby') {
    const err = new Error('GAME_IN_PROGRESS');
    err.code = 'GAME_IN_PROGRESS';
    throw err;
  }

  const existingUids = data.seatUids || [];
  if (existingUids.length >= 4) {
    const err = new Error('ROOM_FULL');
    err.code = 'ROOM_FULL';
    throw err;
  }

  const usedIds = new Set(Object.values(data.players || {}).map((p) => p.playerId));
  const assignedId = ['p2', 'p3', 'p4'].find((id) => !usedIds.has(id));
  if (!assignedId) {
    const err = new Error('ROOM_FULL');
    err.code = 'ROOM_FULL';
    throw err;
  }

  const newUids = [...existingUids, user.uid];
  const newPlayers = {
    ...(data.players || {}),
    [user.uid]: { playerId: assignedId, name: safeName }
  };

  try {
    await updateDoc(ref, {
      seatUids: newUids,
      players: newPlayers,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    logFirestoreError(err, 'update', `rooms/${roomCode}`);
    throw err;
  }

  return {
    roomCode,
    hostUid: data.hostUid,
    hostName: data.hostName,
    playerId: assignedId,
    user
  };
}

export async function fbLeaveRoom(roomCode) {
  if (!db || !auth || !auth.currentUser || !roomCode) return;
  const uid = auth.currentUser.uid;
  const ref = makeRoomRef(roomCode);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const data = snap.data();
    if (data.hostUid === uid || !data.seatUids.includes(uid)) return;
    const newUids = data.seatUids.filter((id) => id !== uid);
    const newPlayers = { ...(data.players || {}) };
    delete newPlayers[uid];
    await updateDoc(ref, {
      seatUids: newUids,
      players: newPlayers,
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    logFirestoreError(err, 'update', `rooms/${roomCode}`);
  }
}

export function fbSubscribeGuestRoom(roomCode, playerId, { onRoomData, onStateMessage, onError }) {
  const myUid = auth && auth.currentUser ? auth.currentUser.uid : '';
  if (!db || !myUid) {
    if (onError) onError(new Error('Guest auth not resolved before subscribing.'));
    return () => {};
  }

  let lastSeq = -1;

  const unsubRoom = onSnapshot(
    makeRoomRef(roomCode),
    (snap) => {
      if (!snap.exists()) {
        onRoomData(null);
        return;
      }
      onRoomData(snap.data());
    },
    (err) => {
      logFirestoreError(err, 'get', `rooms/${roomCode}`);
      if (onError) onError(err);
    }
  );

  const statesQuery = query(
    collection(db, 'rooms', roomCode, 'states'),
    where('recipientUid', '==', myUid)
  );

  const unsubState = onSnapshot(
    statesQuery,
    (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type === 'removed') return;
        const d = change.doc;
        if (d.id !== playerId) return;
        const data = d.data();
        if (!data || !data.payloadJson) return;
        if (typeof data.seq === 'number' && data.seq <= lastSeq) return;
        if (typeof data.seq === 'number') lastSeq = data.seq;
        try {
          const msg = JSON.parse(data.payloadJson);
          onStateMessage(msg);
        } catch (e) {
          console.error('Bad state JSON', e);
        }
      });
    },
    (err) => {
      logFirestoreError(err, 'list', `rooms/${roomCode}/states`);
      if (onError) onError(err);
    }
  );

  return () => {
    unsubRoom();
    unsubState();
  };
}

export async function fbSendGuestAction(roomCode, hostUid, playerId, payloadObj) {
  if (!db || !auth || !auth.currentUser) return;
  try {
    await addDoc(makeActionsCol(roomCode), {
      hostUid,
      senderUid: auth.currentUser.uid,
      playerId,
      payloadJson: JSON.stringify(payloadObj),
      createdAt: serverTimestamp()
    });
  } catch (err) {
    logFirestoreError(err, 'create', `rooms/${roomCode}/actions`);
    throw err;
  }
}
