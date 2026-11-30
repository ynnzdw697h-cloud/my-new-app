// Kitchen timers. They live on this phone only (localStorage, no Firestore) and are
// kept as end times, so they stay correct after a refresh or a locked screen.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { unlockAudio } from './beep';
import { timerPushStart, timerPushStop } from './push';

const KEY = 'villa_akadia_timers';
const STALE_MS = 2 * 60 * 60 * 1000; // finished long ago: not worth ringing about

export const timerAudio = { current: null };

function load() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return list.filter(t => t && t.id && t.endAt > Date.now() - STALE_MS);
  } catch (_) {
    return [];
  }
}

let timers = load();
const listeners = new Set();

function commit(next) {
  timers = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch (_) { /* ignore */ }
  listeners.forEach(l => l());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Asks the server to notify this phone, and marks the timer once it confirmed
function schedulePush({ id, name, endAt }) {
  timerPushStart(id, name, endAt).then(ok => {
    if (ok) commit(timers.map(t => (t.id === id ? { ...t, push: true } : t)));
  });
}

export function startTimer(name, seconds) {
  unlockAudio(timerAudio);
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const timer = { id, name, endAt: Date.now() + seconds * 1000 };
  commit([...timers, timer]);
  schedulePush(timer);
}

export function removeTimer(id) {
  commit(timers.filter(t => t.id !== id));
  timerPushStop(id);
}

export function restoreTimer(timer) {
  if (timers.some(t => t.id === timer.id)) return;
  const restored = { ...timer, push: false };
  commit([...timers, restored]);
  schedulePush(restored);
}

export function useTimers() {
  return useSyncExternalStore(subscribe, () => timers);
}

export function secondsLeft(timer, now) {
  return Math.max(0, Math.ceil((timer.endAt - now) / 1000));
}

// The current time, refreshed while `active`
export function useNow(active) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return undefined;
    const update = () => setNow(Date.now());
    update();
    const id = setInterval(update, 250);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', update);
    };
  }, [active]);
  return now;
}
