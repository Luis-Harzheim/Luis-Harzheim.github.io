import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { getDatabase, onValue, ref, set } from 'firebase/database';

const firebaseApp = initializeApp({
  apiKey: 'AIzaSyAxTfUV9VKi__qfyUTNmmVCzef6nrqob7o',
  authDomain: 'wakebattle-2d7d8.firebaseapp.com',
  databaseURL: 'https://wakebattle-2d7d8-default-rtdb.europe-west1.firebasedatabase.app',
  projectId: 'wakebattle-2d7d8',
  storageBucket: 'wakebattle-2d7d8.firebasestorage.app',
  messagingSenderId: '31161502435',
  appId: '1:31161502435:web:a2ac75c724d0de3390d3d6',
});

const auth = getAuth(firebaseApp);
const database = getDatabase(firebaseApp);
let identityPromise;

export function pairSyncReady() { return Boolean(firebaseApp.options.apiKey && firebaseApp.options.databaseURL); }

export async function getDeviceIdentity() {
  if (auth.currentUser) return auth.currentUser.uid;
  identityPromise ||= signInAnonymously(auth).then(credential => credential.user.uid).catch(error => {
    identityPromise = null;
    throw error;
  });
  return identityPromise;
}

export async function createPair() {
  const uid = await getDeviceIdentity();
  const code = crypto.randomUUID().replaceAll('-', '').slice(0, 24).toUpperCase();
  await set(ref(database, `pairs/${code}`), { owner: uid, alarm: null, sessions: {} });
  return code;
}

export async function joinPair(rawCode) {
  const uid = await getDeviceIdentity();
  const code = String(rawCode || '').replace(/[^a-f0-9]/gi, '').toUpperCase();
  if (code.length !== 24) throw new Error('Enter the 24-character invite code.');
  try {
    await set(ref(database, `pairs/${code}/partner`), uid);
  } catch (error) {
    if (error.code === 'PERMISSION_DENIED') throw new Error('That invite code is invalid or this pair already has two members.');
    throw error;
  }
  return { code, uid };
}

export async function publishSharedAlarm(code, alarm) {
  await getDeviceIdentity();
  const shared = {
    time: alarm.time,
    weekdays: alarm.weekdays,
    oneTimeAt: alarm.oneTimeAt || '',
    exerciseId: alarm.exerciseId,
    target: alarm.target,
    enabled: alarm.enabled !== false,
    completionMode: alarm.completionMode === 'both' ? 'both' : 'solo',
    updatedAt: new Date().toISOString(),
  };
  await set(ref(database, `pairs/${code}/alarm`), shared);
  return shared;
}

export async function removeSharedAlarm(code) {
  await getDeviceIdentity();
  await set(ref(database, `pairs/${code}/alarm`), null);
}

export async function markPairComplete(code, date) {
  const uid = await getDeviceIdentity();
  await set(ref(database, `pairs/${code}/sessions/${date}/${uid}`), { completedAt: new Date().toISOString() });
  const snapshot = await get(ref(database, `pairs/${code}/sessions/${date}`));
  return Object.keys(snapshot.val() || {}).length >= 2;
}

export function subscribeToPair(code, callback, onError = () => {}) {
  const unsubscribe = onValue(ref(database, `pairs/${code}`), snapshot => {
    const value = snapshot.val();
    if (value) callback(value);
  }, onError);
  return unsubscribe;
}
