import { useState } from 'react';
import { ChevronLeft, CalendarCheck, MessageSquare } from 'lucide-react';
import { Sheet } from '../ui';
import { useFirestoreDoc } from '../../hooks/useFirestoreDoc';
import { useChefId } from '../../hooks/useChefId';
import {
  SCHEDULE_CHEFS, SCHEDULE_SHIFTS, SCHEDULE_STATION_INFO, PUBLIC_DOCS,
  weekStartOf, nextWeekStart, weekLabel, shortDate, submissionWeek, iso, defaultSlotStart, fmtTime,
} from '../../data/schedule';
import { weekShifts, crewOf, dayWord, MyShiftRow, CrewList, MY_SCHEDULE_TAB, MY_SCHEDULE_SEEN } from './MySchedule';

const nameOf = id => SCHEDULE_CHEFS.find(c => c.id === id)?.displayName || id;
const AMBER = '#F59E0B';
const MORE_ROWS = 3;

// "בעוד 3 שעות" / "בעוד 40 דקות" / "התחיל ב-7:45"; only for the next 2 days
function countdown(date, time, now = new Date()) {
  const start = new Date(`${date}T${time}`);
  const min = Math.round((start - now) / 60000);
  if (min <= 0) return `התחיל ב-${fmtTime(time)}`;
  if (min < 60) return `בעוד ${min} דקות`;
  const h = Math.round(min / 60);
  return h <= 48 ? (h === 1 ? 'בעוד שעה' : `בעוד ${h} שעות`) : '';
}

// Dashboard card: my next shift big, the ones after it, and a reminder to submit.
export default function MyShifts({ user, onNavigate }) {
  const chefId = useChefId(user);
  if (!chefId || !SCHEDULE_CHEFS.some(c => c.id === chefId)) return null;
  return <MyShiftsCard chefId={chefId} onNavigate={onNavigate} />;
}

function MyShiftsCard({ chefId, onNavigate }) {
  const thisWeek = weekStartOf();
  const nextWeek = nextWeekStart();
  const [pubThis, , thisState] = useFirestoreDoc(PUBLIC_DOCS.published(thisWeek), null);
  const [pubNext, , nextState] = useFirestoreDoc(PUBLIC_DOCS.published(nextWeek), null);
  const [settings, , settingsState] = useFirestoreDoc(PUBLIC_DOCS.settings, null);
  const submitWeek = submissionWeek(new Date(), settings?.deadline);
  const [mySubmit, , submitState] = useFirestoreDoc(PUBLIC_DOCS.availability(submitWeek, chefId), null);
  const [open, setOpen] = useState(null);

  if (!thisState.loaded || !nextState.loaded || !settingsState.loaded || !submitState.loaded) return null;

  const today = iso(new Date());
  const upcoming = [...weekShifts(thisWeek, pubThis, chefId, today), ...weekShifts(nextWeek, pubNext, chefId, today)];
  const notSubmitted = !mySubmit?.submittedAt;
  if (!upcoming.length && !notSubmitted && !pubThis && !pubNext) return null;

  const [next, ...rest] = upcoming;
  const go = tab => { sessionStorage.setItem(MY_SCHEDULE_TAB, tab); onNavigate('my_schedule'); };
  const pubOf = week => (week === thisWeek ? pubThis : pubNext);
  const card = { background: 'var(--bg-card-solid)', border: '1px solid var(--border)' };
  // Published with a change for me since I last opened "הסידור שלי"
  const seenAt = Number(localStorage.getItem(MY_SCHEDULE_SEEN) || 0);
  const updated = [pubThis, pubNext].some(p => p?.changedFor?.includes(chefId) && Number(p.version) > seenAt);

  return (
    <section className="space-y-2">
      <h2 className="text-sm font-medium text-text-secondary px-1">המשמרות שלי</h2>

      {next && <NextShift s={next} today={today} onTap={() => setOpen(next)} />}
      {!next && (pubThis || pubNext) && (
        <div className="rounded-xl px-4 py-4 text-lg text-text-secondary" style={card}>אין לך משמרות בסידור שפורסם.</div>
      )}

      {(rest.length > 0 || pubThis || pubNext || notSubmitted) && (
        <div className="rounded-xl overflow-hidden" style={card}>
          {rest.length > 0 && (
            <div className="px-4">
              {rest.slice(0, MORE_ROWS).map(s => <MyShiftRow key={`${s.date}-${s.shift}-${s.station}`} s={s} today={today} onTap={() => setOpen(s)} />)}
            </div>
          )}
          {(pubThis || pubNext) && (
            <button type="button" onClick={() => go('mine')} className="w-full text-right px-4 min-h-[56px] flex items-center gap-3 active:bg-white/5"
              style={{ borderBottom: notSubmitted ? '1px solid var(--border)' : undefined }}>
              <span className="flex-1 text-lg text-text-secondary">
                {rest.length > MORE_ROWS ? <>עוד <span className="tabular-nums">{rest.length - MORE_ROWS}</span> משמרות · הסידור שלי</> : 'הסידור שלי'}
              </span>
              {updated && <span className="px-2.5 py-0.5 rounded-full text-sm font-semibold flex-shrink-0" style={{ color: AMBER, background: 'rgba(245,158,11,0.14)' }}>עודכן</span>}
              <ChevronLeft size={18} strokeWidth={1.5} className="text-text-tertiary flex-shrink-0" />
            </button>
          )}
          {notSubmitted && (
            <button type="button" onClick={() => go('submit')} className="w-full text-right px-4 min-h-[64px] flex items-center gap-3 active:bg-white/5">
              <CalendarCheck size={20} strokeWidth={1.5} className="flex-shrink-0" style={{ color: AMBER }} />
              <span className="flex-1 min-w-0 text-lg text-text-primary">
                עוד לא הגשת משמרות לשבוע <span className="tabular-nums" dir="ltr">{weekLabel(submitWeek)}</span>
              </span>
              <ChevronLeft size={18} strokeWidth={1.5} className="text-text-tertiary flex-shrink-0" />
            </button>
          )}
        </div>
      )}

      <Sheet open={!!open} onClose={() => setOpen(null)} title={open ? `${dayWord(open.date, today)} ${shortDate(open.date)} · ${SCHEDULE_SHIFTS.find(x => x.id === open.shift).name}` : ''}>
        {open && (
          <div className="space-y-3">
            <p className="text-base text-text-secondary">מי עובד איתך</p>
            <CrewList crew={crewOf(pubOf(open.week), open.day, open.shift)} me={chefId} />
          </div>
        )}
      </Sheet>
    </section>
  );
}

// The next shift, big: when, where, how long until it starts, and who else is on.
function NextShift({ s, today, onTap }) {
  const info = SCHEDULE_STATION_INFO[s.station];
  const changed = s.time !== defaultSlotStart(s.shift, s.station);
  const left = countdown(s.date, s.time);
  return (
    <button type="button" onClick={onTap}
      className="w-full text-right rounded-xl px-4 py-4 space-y-2 active:opacity-90"
      style={{ background: 'var(--bg-card-solid)', border: '1px solid var(--border)', borderInlineStart: `4px solid ${info.color}` }}>
      <span className="flex items-center justify-between gap-2">
        <span className="text-base text-text-secondary">המשמרת הבאה · {dayWord(s.date, today)} <span className="tabular-nums">{shortDate(s.date)}</span></span>
        {left && <span className="text-base text-text-secondary">{left}</span>}
      </span>
      <span className="flex items-end justify-between gap-3">
        <span className="text-4xl font-bold tabular-nums leading-none" style={{ color: changed ? AMBER : '#fff' }}>{fmtTime(s.time)}</span>
        <span className="flex items-center gap-2 text-lg font-semibold text-text-primary">
          <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full" style={{ background: info.color }} />
          {info.name} · {SCHEDULE_SHIFTS.find(x => x.id === s.shift).short}
        </span>
      </span>
      {s.mates.length > 0 && <span className="block text-base text-text-secondary">עם {s.mates.map(nameOf).join(', ')}</span>}
      {s.dayNote && <span className="block text-base font-medium" style={{ color: AMBER }}>{s.dayNote}</span>}
      {s.note && <span className="flex items-center gap-1.5 text-base" style={{ color: AMBER }}><MessageSquare size={14} strokeWidth={2} className="flex-shrink-0" />{s.note}</span>}
    </button>
  );
}
