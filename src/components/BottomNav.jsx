import { useBackClose } from '../hooks/useBackClose';
import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlarmClock, Timer, Fish, ShoppingCart, LogOut, NotebookText, Megaphone, CalendarRange, CalendarCheck, CalendarClock } from 'lucide-react';
import { STATIONS } from '../data/stations';

/* ── Role → navigation profile mapping ── */
export function navForProfile(role) {
  // Lead / admin: full access including station overview
  if (role === 'admin') {
    return {
      main: [
        { id: 'dashboard', label: 'בית',     Icon: HomeIcon },
        { id: 'prep',      label: 'צ׳ק ליסט', Icon: CheckIcon },
        { id: 'recipes',   label: 'מתכונים', Icon: BookIcon },
        { id: 'shift',     label: 'חוסרים',  Icon: NoteIcon },
        { id: 'supplier',  label: 'ספקים',   Icon: TruckIcon },
      ],
      more: [
        { id: 'timers',        label: 'טיימר',               Icon: AlarmClock },
        { id: 'team_schedule', label: 'סידור עבודה',         Icon: CalendarClock },
        { id: 'schedule',      label: 'בניית סידור',         Icon: CalendarRange },
        { id: 'shift_submit',  label: 'הגשת משמרות',         Icon: CalendarCheck },
        { id: 'shift_log',     label: 'יומן משמרת',          Icon: NotebookText },
        { id: 'announcements', label: 'הודעות לצוות',        Icon: Megaphone },
        { id: 'weekly',       label: 'משימות שבועיות',      Icon: CalIcon },
        { id: 'prep_tracker', label: 'תפוגה ובזבוז',         Icon: Timer },
        { id: 'proteins',     label: 'ספירת חיות', Icon: Fish },
        { id: 'checker_hub',  label: 'קבלת סחורה',           Icon: InboxIcon },
      ],
    };
  }

  // Checker: intake-focused
  if (role === 'checker') {
    return {
      main: [
        { id: 'checker_hub', label: 'קבלה',  Icon: InboxIcon },
        { id: 'supplier',    label: 'ספקים', Icon: TruckIcon },
      ],
      more: [],
    };
  }

  // Line (default — cold/hot chef)
  return {
    main: [
      { id: 'dashboard', label: 'בית',     Icon: HomeIcon },
      { id: 'prep',      label: 'צ׳ק ליסט', Icon: CheckIcon },
      { id: 'recipes',   label: 'מתכונים', Icon: BookIcon },
      { id: 'weekly',    label: 'שבועי',   Icon: CalIcon },
      { id: 'shift',     label: 'חוסרים',  Icon: NoteIcon },
    ],
    more: [
      { id: 'timers',        label: 'טיימר',                Icon: AlarmClock },
      { id: 'team_schedule', label: 'סידור עבודה',          Icon: CalendarClock },
      { id: 'shift_submit',  label: 'הגשת משמרות',          Icon: CalendarCheck },
      { id: 'shift_log',     label: 'יומן משמרת',           Icon: NotebookText },
      { id: 'announcements', label: 'הודעות לצוות',         Icon: Megaphone },
      { id: 'prep_tracker', label: 'תפוגה ובזבוז',          Icon: Timer },
      { id: 'proteins',     label: 'ספירת חיות', Icon: Fish },
      { id: 'supplier',     label: 'הזמנות ספקים',          Icon: ShoppingCart },
    ],
  };
}

// Small status dot: something is waiting on that screen (never a number)
function Dot({ className = '' }) {
  return (
    <span className={`absolute w-2 h-2 rounded-full ${className}`} style={{ background: '#F59E0B' }}>
      <span className="sr-only">יש חדש</span>
    </span>
  );
}

export default function BottomNav({ currentView, onNavigate, station, onLogout, role, badges = {} }) {
  const [showMore, setShowMore] = useState(false);
  useBackClose(showMore, () => setShowMore(false));
  const st = STATIONS[station] || STATIONS['cold'];

  const { main: mainNav, more: moreNav } = navForProfile(role);

  const inMore = moreNav.some(item => item.id === currentView);
  const moreBadge = moreNav.some(item => badges[item.id]);

  function go(id) {
    onNavigate(id);
    setShowMore(false);
  }

  return (
    <>
      {/* More overlay */}
      <AnimatePresence>
        {showMore && (
          <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-40"
            style={{ background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(8px)' }}
            onClick={() => setShowMore(false)}
          />
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="fixed bottom-24 inset-x-4 z-50 rounded-3xl overflow-y-auto overscroll-contain"
            style={{ maxHeight: 'calc(100dvh - 112px - env(safe-area-inset-top, 0px))', background: '#1a1a23', border: '1px solid rgba(255,255,255,0.1)', boxShadow: '0 -8px 40px rgba(0,0,0,0.6)' }}
          >
            <div className="p-2">
              {moreNav.map(item => (
                <button
                  key={item.id}
                  onClick={() => go(item.id)}
                  aria-current={currentView === item.id ? 'page' : undefined}
                  className="w-full flex items-center gap-4 px-4 min-h-[64px] rounded-xl text-right transition-colors duration-150 active:bg-white/5"
                  style={{ background: currentView === item.id ? 'rgba(255,255,255,0.06)' : 'transparent' }}
                >
                  <span
                    className="w-11 h-11 flex items-center justify-center rounded-2xl flex-shrink-0"
                    style={{ background: 'rgba(255,255,255,0.06)' }}
                  >
                    <item.Icon size={20} style={{ color: currentView === item.id ? st.color : 'rgba(255,255,255,0.6)' }} strokeWidth={1.5} />
                  </span>
                  <span className="text-lg font-medium" style={{ color: currentView === item.id ? st.color : '#fff' }}>{item.label}</span>
                  {badges[item.id] && <span className="relative w-2 h-2 mr-auto ml-2"><Dot className="inset-0" /></span>}
                </button>
              ))}

              <div style={{ height: '1px', background: 'rgba(255,255,255,0.07)', margin: '4px 8px' }} />

              <button
                onClick={() => { setShowMore(false); onLogout(); }}
                className="w-full flex items-center gap-4 px-4 min-h-[64px] rounded-xl text-right transition-colors duration-150 active:bg-white/5"
              >
                <span
                  className="w-11 h-11 flex items-center justify-center rounded-2xl flex-shrink-0"
                  style={{ background: 'rgba(255,255,255,0.06)' }}
                >
                  <LogOut size={20} style={{ color: 'rgba(255,255,255,0.6)' }} strokeWidth={1.5} />
                </span>
                <span style={{ color: 'rgba(255,255,255,0.7)' }} className="font-medium text-lg">
                  התנתק
                </span>
              </button>
            </div>
          </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Nav bar */}
      <nav
        className="fixed bottom-0 inset-x-0 z-30 pb-safe"
        style={{
          background: 'rgba(18,18,18,0.94)',
          backdropFilter: 'blur(28px)',
          WebkitBackdropFilter: 'blur(28px)',
          borderTop: '1px solid rgba(255,255,255,0.07)',
        }}
      >
        <div className="flex items-center justify-around max-w-lg mx-auto px-2" style={{ height: '76px' }}>
          {mainNav.map(({ id, label, Icon }) => {
            const active = currentView === id;
            return (
              <button
                key={id}
                onClick={() => go(id)}
                aria-current={active ? 'page' : undefined}
                className="relative flex flex-col items-center justify-center gap-1 flex-1 h-full transition-colors duration-150"
              >
                {/* Active marker: a short line at the top of the tab */}
                <span
                  className="absolute top-0 h-[3px] w-8 rounded-b-full transition-opacity duration-150"
                  style={{ background: st.color, opacity: active ? 1 : 0 }}
                />
                <div className="relative w-12 h-10 flex items-center justify-center">
                  <Icon active={active} color={st.color} />
                  {badges[id] && <Dot className="top-1 right-2" />}
                </div>
                <span
                  className="text-sm font-semibold transition-colors duration-150"
                  style={{ color: active ? st.color : 'rgba(255,255,255,0.62)' }}
                >
                  {label}
                </span>
              </button>
            );
          })}

          {/* More — only shown when there are overflow items */}
          {moreNav.length > 0 && (<button
            onClick={() => setShowMore(v => !v)}
            aria-expanded={showMore}
            className="relative flex flex-col items-center justify-center gap-1 flex-1 h-full transition-colors duration-150"
          >
            <span
              className="absolute top-0 h-[3px] w-8 rounded-b-full transition-opacity duration-150"
              style={{ background: st.color, opacity: inMore ? 1 : 0 }}
            />
            <div className="relative w-12 h-10 flex items-center justify-center">
              <MoreIcon active={showMore || inMore} />
              {moreBadge && <Dot className="top-1 right-2" />}
            </div>
            <span
              className="text-sm font-semibold transition-colors duration-150"
              style={{ color: inMore ? st.color : showMore ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.62)' }}
            >
              עוד
            </span>
          </button>)}
        </div>
      </nav>
    </>
  );
}

/* ─── Icons ─── */

function HomeIcon({ active, color }) {
  const c = active ? color : 'rgba(255,255,255,0.55)';
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9.5z"/>
      <path d="M9 21V12h6v9"/>
    </svg>
  );
}

function CheckIcon({ active, color }) {
  const c = active ? color : 'rgba(255,255,255,0.55)';
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 11l3 3L22 4"/>
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
    </svg>
  );
}

function BookIcon({ active, color }) {
  const c = active ? color : 'rgba(255,255,255,0.55)';
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
    </svg>
  );
}

function CalIcon({ active, color }) {
  const c = active ? color : 'rgba(255,255,255,0.55)';
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2"/>
      <line x1="16" y1="2" x2="16" y2="6"/>
      <line x1="8" y1="2" x2="8" y2="6"/>
      <line x1="3" y1="10" x2="21" y2="10"/>
    </svg>
  );
}

function NoteIcon({ active, color }) {
  const c = active ? color : 'rgba(255,255,255,0.55)';
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14,2 14,8 20,8"/>
      <line x1="16" y1="13" x2="8" y2="13"/>
      <line x1="16" y1="17" x2="8" y2="17"/>
    </svg>
  );
}

function InboxIcon({ active, color }) {
  const c = active ? color : 'rgba(255,255,255,0.55)';
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/>
      <path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>
    </svg>
  );
}

function TruckIcon({ active, color }) {
  const c = active ? color : 'rgba(255,255,255,0.55)';
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1" y="3" width="15" height="13"/>
      <polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/>
      <circle cx="5.5" cy="18.5" r="2.5"/>
      <circle cx="18.5" cy="18.5" r="2.5"/>
    </svg>
  );
}

function MoreIcon({ active }) {
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill={active ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.55)'} stroke="none">
      <circle cx="5"  cy="12" r="2"/>
      <circle cx="12" cy="12" r="2"/>
      <circle cx="19" cy="12" r="2"/>
    </svg>
  );
}
