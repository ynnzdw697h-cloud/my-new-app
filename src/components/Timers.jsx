import { useEffect, useState } from 'react';
import { TIMER_PRESETS } from '../data/timers';
import { formatClock, formatDuration } from '../data/cookSteps';
import { removeTimer, restoreTimer, secondsLeft, startTimer, useNow, useTimers } from '../utils/timerStore';
import { UndoToast } from './PrepCelebrations';
import TimeDial from './TimeDial';
import { X } from 'lucide-react';
import { useTimerShortcuts } from '../utils/timerShortcuts';
import { usePush } from '../utils/push';
import { PushMenuRow } from './PushControls';
import IphoneRing from './IphoneRing';
import { isIos, startIphoneTimer, useIphoneRing } from '../utils/iphoneTimer';

const card = { background: 'var(--bg-card)', border: '1px solid var(--border)' };
const rowButton = 'min-h-[48px] px-5 rounded-xl text-lg font-semibold text-text-primary flex-shrink-0 transition-colors duration-150 active:bg-white/20';

// With the iPhone ring on, the dial is only needed for adding a shortcut
function Foldable({ folded, title, children }) {
  if (!folded) return children;
  return (
    <details>
      <summary className="min-h-[56px] flex items-center text-lg font-semibold text-text-secondary">{title}</summary>
      {children}
    </details>
  );
}

export default function Timers({ color }) {
  const timers = useTimers();
  const now = useNow(timers.length > 0);
  const [custom, setCustom] = useState(0); // seconds
  const [label, setLabel] = useState('');
  const { shortcuts, add, remove, restore } = useTimerShortcuts();
  const { status: pushStatus } = usePush();
  const name = label.trim();
  const [iphoneRing, setIphoneRing] = useIphoneRing();

  // With the iPhone ring on, the Clock app runs the timer instead of this app.
  // Called straight from a tap, so the phone allows opening the shortcut.
  function start(timerName, seconds) {
    if (iphoneRing) startIphoneTimer(seconds);
    else startTimer(timerName, seconds);
  }
  const [toast, setToast] = useState(null); // { id, text, undoable, undo }
  const sorted = [...timers].sort((a, b) => a.endAt - b.endAt);

  useEffect(() => {
    if (!toast) return undefined;
    const id = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(id);
  }, [toast]);

  function cancel(timer) {
    removeTimer(timer.id);
    setToast({ id: timer.id, text: `${timer.name}: הטיימר בוטל`, undoable: true, undo: () => restoreTimer(timer) });
  }

  function saveShortcut() {
    add(name, custom);
    setToast({ id: `saved-${Date.now()}`, text: `${name}: נוסף להפעלה מהירה`, undoable: false });
    setCustom(0);
    setLabel('');
  }

  function deleteShortcut(shortcut) {
    remove(shortcut.id);
    setToast({ id: `removed-${shortcut.id}`, text: `${shortcut.name}: הקיצור נמחק`, undoable: true, undo: () => restore(shortcut) });
  }

  function submitCustom(e) {
    e.preventDefault();
    if (!custom) return;
    start(name || `טיימר ${formatDuration(custom)}`, custom);
    setCustom(0);
    setLabel('');
  }

  return (
    <div className="px-4 md:px-6 py-4 space-y-6 max-w-2xl">
      {sorted.length > 0 && (
        <ul className="space-y-2">
          {sorted.map(t => {
            const left = secondsLeft(t, now);
            return (
              <li key={t.id} className="flex items-center gap-3 min-h-[72px] rounded-xl px-4 py-2" style={left ? card : { ...card, border: '2px solid #F59E0B' }}>
                <span className="flex-1 min-w-0 text-lg font-medium text-text-primary break-words">
                  {t.name}{!left && ' · הזמן נגמר'}
                  {left > 0 && t.push && <span className="block text-base font-normal text-text-secondary">תגיע התראה</span>}
                </span>
                <span className="text-3xl font-bold tabular-nums text-text-primary" dir="ltr">{formatClock(left)}</span>
                <button type="button" onClick={() => (left ? cancel(t) : removeTimer(t.id))} className={rowButton} style={card}>
                  {left ? 'ביטול' : 'עצור'}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {isIos() && <IphoneRing on={iphoneRing} onChange={setIphoneRing} color={color} />}

      <section className="space-y-2">
        <h2 className="text-lg font-semibold text-text-secondary">הפעלה מהירה</h2>
        {TIMER_PRESETS.map(p => (
          <button key={p.id} type="button" onClick={() => start(p.name, p.minutes * 60)} className="w-full flex items-center gap-3 min-h-[72px] rounded-xl px-4 text-right text-lg transition-colors duration-150 active:bg-white/10" style={card}>
            <span className="flex-1 font-medium text-text-primary">{p.name}</span>
            <span className="text-text-secondary">{p.minutes} דק׳</span>
          </button>
        ))}
        {shortcuts.map(s => (
          <div key={s.id} className="flex items-stretch gap-2">
            <button type="button" onClick={() => start(s.name, s.seconds)} className="flex-1 min-w-0 flex items-center gap-3 min-h-[72px] rounded-xl px-4 text-right text-lg transition-colors duration-150 active:bg-white/10" style={card}>
              <span className="flex-1 min-w-0 font-medium text-text-primary break-words">{s.name}</span>
              <span className="text-text-secondary flex-shrink-0">{formatDuration(s.seconds)}</span>
            </button>
            <button type="button" onClick={() => deleteShortcut(s)} aria-label={`מחיקת הקיצור ${s.name}`} className="w-14 rounded-xl flex items-center justify-center text-text-secondary flex-shrink-0 active:bg-white/10" style={card}>
              <X size={22} aria-hidden="true" />
            </button>
          </div>
        ))}
        {iphoneRing && (
          <button type="button" onClick={() => startIphoneTimer()} className="w-full min-h-[72px] rounded-xl px-4 text-lg font-bold text-white" style={{ background: color }}>
            זמן אחר
          </button>
        )}
      </section>

      <Foldable folded={iphoneRing} title="קיצור חדש">
      <form onSubmit={submitCustom} className="space-y-2">
        {!iphoneRing && <h2 className="text-lg font-semibold text-text-secondary">זמן אחר</h2>}
        <label htmlFor="timer-label" className="block text-base text-text-secondary">למה הטיימר? (לא חובה)</label>
        <input
          id="timer-label"
          value={label}
          onChange={e => setLabel(e.target.value)}
          maxLength={30}
          placeholder="למשל: פוקצ׳ה בתנור"
          autoComplete="off"
          enterKeyHint="done"
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
          className="w-full min-h-[56px] rounded-xl px-4 text-lg text-text-primary"
          style={{ background: 'var(--bg-inset)', border: '1px solid var(--border-md)' }}
        />
        <TimeDial seconds={custom} onChange={setCustom} color={color} />
        <button type="button" onClick={saveShortcut} disabled={!name || !custom} className="w-full min-h-[56px] rounded-xl text-lg font-semibold text-text-primary disabled:text-text-secondary transition-colors duration-150 active:bg-white/10" style={card}>
          {name && custom ? 'שמור כקיצור' : 'לשמירה כקיצור: כתוב שם ובחר זמן'}
        </button>
      </form>
      </Foldable>

      {!iphoneRing && <div className="space-y-2">
        <p className="text-base text-text-secondary">
          {pushStatus === 'on'
            ? 'כשהטלפון נעול או האפליקציה סגורה תגיע התראה (לא צלצול הפעמון). במצב שקט לא יהיה צליל.'
            : 'בלי התראות, הטיימר לא מצלצל כשהטלפון נעול או כשהאפליקציה סגורה.'}
        </p>
        {pushStatus === 'off' && <PushMenuRow />}
      </div>}

      <UndoToast toast={toast} onUndo={() => { toast.undo(); setToast(null); }} />
    </div>
  );
}
