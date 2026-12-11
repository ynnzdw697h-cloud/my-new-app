// Phone notifications, client side. One shared state for the home card and the menu.
import { useEffect, useSyncExternalStore } from 'react';
import { auth } from '../firebase';

/* status: 'hidden' (not available) | 'ios-browser' | 'denied' | 'off' | 'on' */
let state = { status: 'hidden', busy: false, error: false, optedOut: false };
const listeners = new Set();
function setState(patch) {
  state = { ...state, ...patch };
  listeners.forEach(l => l());
}
const subscribeStore = l => { listeners.add(l); return () => listeners.delete(l); };
const getState = () => state;

let publicKey = null;
let registration = null;

async function call(body, options) {
  const user = auth.currentUser;
  if (!user) throw new Error('UNAUTHORIZED');
  const res = await fetch('/api/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify(body),
    ...options,
  });
  if (!res.ok) throw new Error('PUSH_FAILED');
  return res.json();
}

// "The cook turned notifications off on this phone" is remembered per cook
const offKey = () => `push_off_${auth.currentUser?.uid}`;
function readOptOut() {
  try { return localStorage.getItem(offKey()) === '1'; } catch (_) { return false; }
}
function writeOptOut(off) {
  try {
    if (off) localStorage.setItem(offKey(), '1');
    else localStorage.removeItem(offKey());
  } catch (_) { /* ignore */ }
}

function isIosBrowserTab() {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const installed = navigator.standalone === true
    || window.matchMedia?.('(display-mode: standalone)').matches === true;
  return ios && !installed;
}

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function keyBytes(base64url) {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=');
  return Uint8Array.from(atob(base64), c => c.charCodeAt(0));
}

const createSubscription = () =>
  registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });

// Runs when the app opens: finds out the status and refreshes this device's registration.
// Everything slow happens here, so the enable button can ask the phone right away (iPhone needs that).
export async function initPush() {
  setState({ status: 'hidden', busy: false, error: false, optedOut: false }); // not the previous cook's
  try {
    await auth.authStateReady?.();
    if (!auth.currentUser) return;
    publicKey = (await call({ action: 'key' })).publicKey; // fails until the server has its keys
    if (isIosBrowserTab()) { setState({ status: 'ios-browser' }); return; }
    if (!supported()) { setState({ status: 'hidden' }); return; }
    await navigator.serviceWorker.register('/sw.js');
    registration = await navigator.serviceWorker.ready;
    const optedOut = readOptOut();
    if (Notification.permission === 'denied') { setState({ status: 'denied', optedOut }); return; }
    let status = 'off';
    if (Notification.permission === 'granted' && !optedOut) {
      try {
        const sub = await registration.pushManager.getSubscription() || await createSubscription();
        await call({ action: 'subscribe', subscription: sub.toJSON() });
        status = 'on';
      } catch (_) { /* the button stays, a tap will register again */ }
    }
    setState({ status, optedOut, busy: false, error: false });
  } catch (_) {
    setState({ status: 'hidden' });
  }
}

export async function enablePush() {
  if (state.busy || !registration) return;
  setState({ busy: true, error: false });
  try {
    // Must be the first step after the tap
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      setState({ busy: false, status: permission === 'denied' ? 'denied' : 'off' });
      return;
    }
    let sub;
    try {
      sub = await createSubscription();
    } catch (_) {
      // An old registration with a different server key blocks a new one
      await (await registration.pushManager.getSubscription())?.unsubscribe();
      sub = await createSubscription();
    }
    await call({ action: 'subscribe', subscription: sub.toJSON(), welcome: true });
    writeOptOut(false);
    setState({ busy: false, status: 'on', optedOut: false });
  } catch (_) {
    setState({ busy: false, error: true });
  }
}

const currentSubscription = async () =>
  (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();

// Logout: tells the server to forget this device without making the screen wait for it.
// The phone's own registration stays, so the next login registers it again without asking.
export async function forgetDevice() {
  try {
    const sub = await currentSubscription();
    if (!sub) return;
    await auth.currentUser?.getIdToken(); // so the request below starts while still signed in
    call({ action: 'unsubscribe', endpoint: sub.endpoint }, { keepalive: true })
      .catch(() => { /* offline: the next login on this phone replaces the record */ });
    await new Promise(r => setTimeout(r, 0));
  } catch (_) { /* never block logout */ }
}

// Turned off by choice: cancel on the phone too, so it stops even if the server is unreachable
export async function disablePush() {
  if (state.busy) return;
  setState({ busy: true, error: false });
  writeOptOut(true);
  try {
    const sub = await currentSubscription();
    if (sub) {
      await call({ action: 'unsubscribe', endpoint: sub.endpoint }).catch(() => {});
      await sub.unsubscribe();
    }
  } catch (_) { /* the choice is saved either way */ }
  setState({ busy: false, status: 'off', optedOut: true });
}

export async function notifyTeam(id, text) {
  try { await call({ action: 'notify', id, text }); } catch (_) { /* the announcement itself is saved */ }
}

// The manager published the week: tell these cooks (the server sends each version once)
export async function notifySchedule(week, version, chefIds, update) {
  if (!chefIds.length) return;
  try { await call({ action: 'schedule', week, version, chefIds, update }); } catch (_) { /* the schedule itself is published */ }
}

// A manager decided on a cook's time off: tell the cook
export async function notifyTimeOff(chefId, request, approved) {
  const { id, from, to, message } = request;
  try { await call({ action: 'timeOff', chefId, id, from, to, approved, message }); } catch (_) { /* the decision itself is saved */ }
}

// Kitchen timers: ring this phone when the app is closed or locked.
// One request at a time, so a quick "cancel" never overtakes its "start".
let timerQueue = Promise.resolve();
function inOrder(task) {
  timerQueue = timerQueue.then(task).catch(() => false);
  return timerQueue;
}

// Resolves to true only when the server confirmed it will notify
export const timerPushStart = (id, name, endAt) => inOrder(async () => {
  if (state.status !== 'on') return false;
  const sub = await currentSubscription();
  if (!sub) return false;
  const seconds = Math.ceil((endAt - Date.now()) / 1000);
  if (seconds < 1) return false;
  await call({ action: 'timerStart', id, name, seconds, endpoint: sub.endpoint }, { keepalive: true });
  return true;
});

export const timerPushStop = id => inOrder(async () => {
  if (state.status !== 'on') return false;
  await call({ action: 'timerStop', id }, { keepalive: true });
  return true;
});

export function usePush() {
  return useSyncExternalStore(subscribeStore, getState);
}

export function usePushInit() {
  useEffect(() => { initPush(); }, []);
}
