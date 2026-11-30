import { useEffect } from 'react';
import { beep, unlockAudio } from '../utils/beep';
import { removeTimer, timerAudio, useNow, useTimers } from '../utils/timerStore';

// Shown on every screen with a top bar: rings and shows each finished timer
// until the cook taps "עצור". Also keeps the screen on while a timer runs.
export default function TimerAlerts({ className = '', style }) {
  const timers = useTimers();
  const now = useNow(timers.length > 0);
  const done = timers.filter(t => t.endAt <= now);
  const running = timers.length > done.length;
  const doneKey = done.map(t => t.id).join();

  // Ring now and every 3 seconds; the sound gives up after 2 minutes, the message stays
  useEffect(() => {
    if (!doneKey) return undefined;
    let n = 0;
    beep(timerAudio);
    const id = setInterval(() => {
      n += 1;
      if (n > 40) { clearInterval(id); return; }
      beep(timerAudio);
    }, 3000);
    return () => clearInterval(id);
  }, [doneKey]);

  // After a refresh there was no tap yet, so the first tap anywhere allows the sound
  const hasTimers = timers.length > 0;
  useEffect(() => {
    if (!hasTimers) return undefined;
    const unlock = () => unlockAudio(timerAudio);
    document.addEventListener('pointerdown', unlock);
    return () => document.removeEventListener('pointerdown', unlock);
  }, [hasTimers]);

  // Keep the screen from locking (where the phone supports it)
  useEffect(() => {
    if (!running || !navigator.wakeLock) return undefined;
    let lock = null;
    let stopped = false;
    async function acquire() {
      if (document.visibilityState !== 'visible') return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (stopped) next.release(); else lock = next;
      } catch (_) { /* ignore */ }
    }
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', acquire);
      lock?.release().catch(() => {});
    };
  }, [running]);

  if (!done.length) return null;

  return (
    <div className={`px-3 py-2 space-y-2 ${className}`} style={style} role="alert">
      {done.map(t => (
        <div key={t.id} className="flex items-center gap-3 min-h-[64px] rounded-xl px-4" style={{ background: '#2b2210', border: '2px solid #F59E0B' }}>
          <span className="flex-1 min-w-0 text-lg font-semibold text-text-primary">{t.name}: הזמן נגמר</span>
          <button type="button" onClick={() => removeTimer(t.id)} className="min-h-[48px] px-5 rounded-xl text-lg font-semibold" style={{ background: '#F59E0B', color: '#121212' }}>
            עצור
          </button>
        </div>
      ))}
    </div>
  );
}
