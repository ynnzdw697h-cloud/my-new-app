import { startIphoneTimer, SHORTCUT_INSTALL_URL } from '../utils/iphoneTimer';

const card = { background: 'var(--bg-card)', border: '1px solid var(--border)' };

// Switch + one-time setup instructions for ringing through the iPhone's Clock
export default function IphoneRing({ on, onChange, color }) {
  return (
    <section className="rounded-xl" style={card}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => onChange(!on)}
        className="w-full flex items-center gap-3 min-h-[64px] px-4 text-right text-lg font-medium text-text-primary"
      >
        <span className="flex-1">צלצול של האייפון</span>
        <span className="text-base text-text-secondary">{on ? 'פעיל' : 'כבוי'}</span>
        <span aria-hidden="true" className="relative w-12 h-7 rounded-full flex-shrink-0 transition-colors duration-150" style={{ background: on ? color : 'rgba(255,255,255,0.18)' }}>
          <span className="absolute top-1 w-5 h-5 rounded-full bg-white transition-all duration-150" style={{ right: on ? 24 : 4 }} />
        </span>
      </button>
      {on && (
        <div className="px-4 pb-4 space-y-3" style={{ borderTop: '1px solid var(--border)' }}>
          <p className="text-base text-text-secondary pt-3">
            הטיימר רץ בשעון של האייפון ומצלצל גם כשהטלפון נעול. הוא לא מופיע כאן באפליקציה.
          </p>
          <a href={SHORTCUT_INSTALL_URL} target="_blank" rel="noreferrer" className="w-full min-h-[52px] rounded-xl flex items-center justify-center text-lg font-semibold text-text-primary" style={card}>
            הוסף את הקיצור לטלפון
          </a>
          <p className="text-base text-text-secondary">פעם אחת בטלפון הזה: לוחצים, בוחרים <bdi>Add Shortcut</bdi>, וחוזרים לכאן.</p>
          <button type="button" onClick={() => startIphoneTimer(5)} className="w-full min-h-[52px] rounded-xl text-lg font-semibold text-text-primary" style={card}>
            בדיקה: טיימר של 5 שניות
          </button>
        </div>
      )}
    </section>
  );
}
