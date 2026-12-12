import { useEffect, useState } from 'react';
import { CalendarX, MessageSquare } from 'lucide-react';
import { EmptyState, Sheet, SkeletonList } from '../ui';
import { useFirestoreDoc } from '../../hooks/useFirestoreDoc';
import { useChefId } from '../../hooks/useChefId';
import {
  SCHEDULE_CHEFS, SCHEDULE_SHIFTS, SCHEDULE_STATIONS, SCHEDULE_STATION_INFO, DAY_NAMES, DAY_LETTERS, PUBLIC_DOCS,
  weekStartOf, nextWeekStart, weekDays, weekLabel, shortDate, parseSlotKey, slotKey, iso, slotStart, defaultSlotStart, shiftStart, defaultStart, fmtTime,
} from '../../data/schedule';
import { addDays } from '../../data/shifts';
import { shiftsOf } from '../../utils/scheduler';
import { Tabs, WeekPicker } from './parts';
import { Avatar, GroupHeader, GroupRow, boardGroups } from './PeopleGrid';
import { TimeOffTab } from './TimeOff';
import { ShiftSubmitBody } from './ShiftSubmit';

const AMBER = '#F59E0B';
const MINE = '#5ee3a8';
const nameOf = id => SCHEDULE_CHEFS.find(c => c.id === id)?.displayName || id;
const shiftName = id => SCHEDULE_SHIFTS.find(s => s.id === id);
// Which tab "הסידור שלי" opens on (set by the home card before navigating)
export const MY_SCHEDULE_TAB = 'mySchedule.tab';
// When this cook last opened "הסידור שלי": a publish after that with a change for them shows "עודכן" at home
export const MY_SCHEDULE_SEEN = 'mySchedule.seenAt';
// "כל הצוות": one day at a time or the whole week as a table (remembered on this device)
const TEAM_VIEW = 'mySchedule.teamView';

// A cook's shifts in one published week, from today on, with time, notes and who else works that shift.
export function weekShifts(week, pub, chefId, today = iso(new Date())) {
  if (!pub) return [];
  const days = weekDays(week);
  return shiftsOf(pub.slots, chefId).map(s => {
    const detail = pub.details?.[slotKey(s.day, s.shift, s.station, s.n)] || {};
    return {
      ...s, week, date: days[s.day],
      time: detail.time || slotStart(pub.times, s.day, s.shift, s.station),
      note: detail.note, dayNote: pub.dayNotes?.[s.day],
    };
  }).filter(s => s.date >= today);
}

// Everyone in one shift of a published week, in station order
export function crewOf(pub, day, shift) {
  return Object.entries(pub?.slots || {})
    .map(([key, chefId]) => ({ ...parseSlotKey(key), key, chefId, ...(pub.details?.[key] || {}) }))
    .filter(s => s.day === day && s.shift === shift)
    .sort((a, b) => SCHEDULE_STATIONS.indexOf(a.station) - SCHEDULE_STATIONS.indexOf(b.station) || a.n - b.n)
    .map(s => ({ ...s, time: s.time || slotStart(pub.times, day, shift, s.station) }));
}

export const dayWord = (date, today = iso(new Date())) => (
  date === today ? 'היום' : date === addDays(today, 1) ? 'מחר' : DAY_NAMES[new Date(`${date}T12:00`).getDay()]
);

// The time block in the station's color, as on the manager board
export function ShiftBlock({ station, shift, time, big }) {
  const color = SCHEDULE_STATION_INFO[station].color;
  const changed = time !== defaultSlotStart(shift, station);
  return (
    <span className={`${big ? 'min-h-[56px] px-3' : 'min-h-[48px] px-2.5'} rounded-md flex flex-col justify-center items-start min-w-0`}
      style={{ backgroundColor: `${color}1F`, borderInlineStart: `3px solid ${color}` }}>
      <span className={`${big ? 'text-xl' : 'text-lg'} font-semibold tabular-nums`} style={{ color: changed ? AMBER : '#fff' }}>{fmtTime(time)}</span>
      <span className="text-sm truncate max-w-full" style={{ color: 'var(--text-2)' }}>{shiftName(shift).short} · {SCHEDULE_STATION_INFO[station].name}</span>
    </span>
  );
}

// Date column of a row: day letter over the date, today in green
function DateCol({ date, today }) {
  const d = new Date(`${date}T12:00`);
  const isToday = date === today;
  return (
    <span className="w-12 flex-shrink-0 flex flex-col items-center justify-center">
      <span className="text-sm" style={{ color: isToday ? MINE : 'var(--text-3, rgba(255,255,255,0.45))' }}>{isToday ? 'היום' : DAY_LETTERS[d.getDay()]}</span>
      <span className="text-xl font-semibold tabular-nums" style={{ color: isToday ? MINE : '#fff' }}>{d.getDate()}</span>
    </span>
  );
}

// One of my shifts: date, time block, who else, notes. Tap: everyone in that shift.
export function MyShiftRow({ s, today, onTap }) {
  return (
    <button type="button" onClick={onTap}
      aria-label={`${dayWord(s.date, today)} ${shortDate(s.date)}, ${shiftName(s.shift).name} ${fmtTime(s.time)}, ${SCHEDULE_STATION_INFO[s.station].name}`}
      className="w-full min-h-[72px] py-3 flex items-start gap-3 text-right active:bg-white/5"
      style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
      <DateCol date={s.date} today={today} />
      <span className="flex-1 min-w-0 space-y-1.5">
        <ShiftBlock station={s.station} shift={s.shift} time={s.time} />
        {s.mates.length > 0 && <span className="block text-base text-text-secondary truncate">עם {s.mates.map(nameOf).join(', ')}</span>}
        {s.dayNote && <span className="block text-base font-medium" style={{ color: AMBER }}>{s.dayNote}</span>}
        {s.note && <span className="flex items-center gap-1.5 text-base" style={{ color: AMBER }}><MessageSquare size={14} strokeWidth={2} className="flex-shrink-0" />{s.note}</span>}
      </span>
    </button>
  );
}

// Everyone in one shift (sheet content)
export function CrewList({ crew, me }) {
  return (
    <div>
      {crew.map(c => {
        const mine = c.chefId === me;
        return (
          <div key={c.key} className="min-h-[64px] py-2 flex items-center gap-3" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
            <Avatar id={c.chefId} station={c.station} />
            <span className="flex-1 min-w-0">
              <span className="block text-lg font-semibold truncate" style={{ color: mine ? MINE : '#fff' }}>{nameOf(c.chefId)}</span>
              {mine && <span className="block text-sm" style={{ color: MINE }}>אתה</span>}
              {c.note && <span className="block text-sm truncate" style={{ color: AMBER }}>{c.note}</span>}
            </span>
            <span className="w-28 flex-shrink-0"><ShiftBlock station={c.station} shift={c.shift} time={c.time} /></span>
          </div>
        );
      })}
    </div>
  );
}

// הסידור שלי: my shifts, the whole team, and the weekly submission, in one place.
export default function MySchedule({ user }) {
  const chefId = useChefId(user);
  useEffect(() => { localStorage.setItem(MY_SCHEDULE_SEEN, String(Date.now())); }, []);
  const [tab, setTab] = useState(() => {
    const t = sessionStorage.getItem(MY_SCHEDULE_TAB);
    sessionStorage.removeItem(MY_SCHEDULE_TAB);
    return ['mine', 'team', 'submit', 'timeoff'].includes(t) ? t : 'mine';
  });
  const inSchedule = !!chefId && SCHEDULE_CHEFS.some(c => c.id === chefId);
  const tabs = [
    ...(inSchedule ? [{ id: 'mine', label: 'שלי' }] : []),
    { id: 'team', label: 'כל הצוות' },
    ...(inSchedule ? [{ id: 'submit', label: 'הגשה' }, { id: 'timeoff', label: 'חופש' }] : []),
  ];
  const current = tabs.some(t => t.id === tab) ? tab : 'team';
  const [teamView, setTeamViewState] = useState(() => (localStorage.getItem(TEAM_VIEW) === 'week' ? 'week' : 'day'));
  const setTeamView = v => { localStorage.setItem(TEAM_VIEW, v); setTeamViewState(v); };
  const wide = current === 'team' && teamView === 'week';
  return (
    <div className={`p-5 md:p-6 space-y-4 mx-auto ${wide ? 'max-w-none' : 'max-w-xl'}`} dir="rtl">
      {chefId === undefined ? <SkeletonList /> : (
        <>
          {tabs.length > 1 && <Tabs tabs={tabs} value={current} onChange={setTab} />}
          {current === 'mine' && <MineTab chefId={chefId} />}
          {current === 'team' && <TeamTab me={chefId} view={teamView} setView={setTeamView} />}
          {current === 'submit' && <ShiftSubmitBody user={user} />}
          {current === 'timeoff' && <TimeOffTab chefId={chefId} />}
        </>
      )}
    </div>
  );
}

function MineTab({ chefId }) {
  const thisWeek = weekStartOf();
  const nextWeek = nextWeekStart();
  const [pubThis, , a] = useFirestoreDoc(PUBLIC_DOCS.published(thisWeek), null);
  const [pubNext, , b] = useFirestoreDoc(PUBLIC_DOCS.published(nextWeek), null);
  const [open, setOpen] = useState(null); // shift whose crew is shown
  if (!a.loaded || !b.loaded) return <SkeletonList />;
  const today = iso(new Date());
  const weeks = [[thisWeek, pubThis, 'השבוע'], [nextWeek, pubNext, 'שבוע הבא']];
  const pubOf = week => (week === thisWeek ? pubThis : pubNext);
  return (
    <>
      {weeks.map(([week, pub, label]) => {
        const shifts = weekShifts(week, pub, chefId, today);
        return (
          <section key={week} className="rounded-xl px-4 pt-3 pb-1" style={{ background: 'var(--bg-card-solid)', border: '1px solid var(--border)' }}>
            <div className="flex items-baseline justify-between gap-2 pb-2" style={{ borderBottom: '1px solid var(--border)' }}>
              <span className="text-lg font-semibold text-text-primary">{label}</span>
              <span className="text-sm text-text-tertiary tabular-nums" dir="ltr">{weekLabel(week)}</span>
            </div>
            {!pub && <p className="py-4 text-lg text-text-secondary">הסידור עוד לא פורסם.</p>}
            {pub && !shifts.length && <p className="py-4 text-lg text-text-secondary">אין לך משמרות{week === thisWeek ? ' מהיום עד סוף השבוע' : ' בשבוע הזה'}.</p>}
            {shifts.map(s => <MyShiftRow key={`${s.date}-${s.shift}-${s.station}`} s={s} today={today} onTap={() => setOpen(s)} />)}
          </section>
        );
      })}
      <Sheet open={!!open} onClose={() => setOpen(null)} title={open ? `${dayWord(open.date, today)} ${shortDate(open.date)} · ${shiftName(open.shift).name}` : ''}>
        {open && (
          <div className="space-y-3">
            <p className="text-base text-text-secondary">מי עובד איתך</p>
            <CrewList crew={crewOf(pubOf(open.week), open.day, open.shift)} me={chefId} />
          </div>
        )}
      </Sheet>
    </>
  );
}

function TeamTab({ me, view, setView }) {
  const [week, setWeek] = useState(() => weekStartOf());
  return (
    <div className="space-y-3">
      <WeekPicker week={week} setWeek={setWeek} ahead={1} />
      <div>
        <div className="grid grid-cols-2 p-1 rounded-xl md:w-80 md:mx-auto" role="radiogroup" aria-label="תצוגה" style={{ background: 'var(--bg-inset)', border: '1px solid var(--border)' }}>
          {[['day', 'יום'], ['week', 'שבוע']].map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={view === id} onClick={() => setView(id)}
              className="min-h-[48px] px-4 rounded-lg text-base font-medium transition-colors duration-150"
              style={{ background: view === id ? 'var(--bg-elevated, #272727)' : 'transparent', color: view === id ? '#fff' : 'var(--text-2)' }}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {view === 'week' ? <TeamTable key={week} week={week} me={me} /> : <TeamWeek key={week} week={week} me={me} />}
    </div>
  );
}

// The published week as a table, the same look as the manager board: a station title row, under it
// a row per cook who works that station this week, the shift as a colored block in the day's cell.
export function TeamTable({ week, me }) {
  const [published, , state] = useFirestoreDoc(PUBLIC_DOCS.published(week), null);
  if (!state.loaded) return <SkeletonList />;
  if (!published) {
    return <EmptyState icon={CalendarX} title="הסידור לשבוע הזה עוד לא פורסם" description="כשהמנהלים יפרסמו אותו, הוא יופיע כאן." />;
  }
  const days = weekDays(week);
  const today = iso(new Date());
  const all = Object.entries(published.slots || {}).map(([key, chefId]) => {
    const s = parseSlotKey(key);
    const detail = published.details?.[key] || {};
    return { ...s, key, chefId, note: detail.note, time: detail.time || slotStart(published.times, s.day, s.shift, s.station) };
  });
  const assignments = Object.fromEntries(all.map(s => [s.key, { chefId: s.chefId }]));
  const groups = boardGroups({ slots: all, assignments, profiles: {} })
    .map(g => ({ ...g, cooks: [...g.cooks].sort((a, b) => (b === me) - (a === me)) }));
  const byShift = (a, b) => SCHEDULE_SHIFTS.findIndex(x => x.id === a.shift) - SCHEDULE_SHIFTS.findIndex(x => x.id === b.shift);
  const cols = { gridTemplateColumns: '132px repeat(7, minmax(72px, 1fr))' };
  const CARD = 'var(--bg-card-solid)';
  const line = { borderColor: 'var(--border)' };
  const sticky = bg => ({ position: 'sticky', insetInlineStart: 0, zIndex: 1, background: bg });
  return (
    <div className="rounded-xl overflow-x-auto" style={{ background: CARD, border: '1px solid var(--border)' }}>
      <div className="grid min-w-[640px]" style={cols} role="table" aria-label={`סידור השבוע ${weekLabel(week)}`}>
        <div className="border-b" style={{ ...line, ...sticky('var(--bg-inset)') }} />
        {days.map((isoDay, d) => {
          const note = published.dayNotes?.[d];
          return (
            <div key={isoDay} className="border-b border-s px-1 py-2 text-center min-w-0" style={{ ...line, background: 'var(--bg-inset)' }} role="columnheader">
              <div className="flex items-baseline justify-center gap-1.5">
                <span className="text-sm text-text-tertiary">{DAY_LETTERS[d]}</span>
                <span className="text-base font-semibold tabular-nums" style={{ color: isoDay === today ? MINE : '#fff' }}>{shortDate(isoDay)}</span>
              </div>
              {note && <div className="mt-1 mx-auto max-w-full px-2 rounded text-xs font-medium truncate" style={{ color: AMBER, background: 'rgba(245,158,11,0.10)' }} title={note}>{note}</div>}
            </div>
          );
        })}
        {groups.map(g => (
          <div key={g.station} className="contents">
            <GroupRow station={g.station} count={g.cooks.length} />
            {g.cooks.map(id => {
              const mine = id === me;
              const rowBg = mine ? 'rgba(94,227,168,0.06)' : undefined;
              return (
                <div key={id} className="contents" role="row">
                  <div className="border-b px-3 py-1.5 flex flex-col justify-center min-w-0" style={{ ...line, ...sticky(mine ? '#1a2620' : CARD) }} role="rowheader">
                    <span className="block text-sm font-semibold truncate" style={{ color: mine ? MINE : '#fff' }}>{nameOf(id)}</span>
                    {mine && <span className="block text-xs" style={{ color: MINE }}>אתה</span>}
                  </div>
                  {days.map((isoDay, d) => {
                    const shifts = all.filter(s => s.chefId === id && s.day === d && s.station === g.station).sort(byShift);
                    return (
                      <div key={isoDay} className="border-b border-s p-1 flex flex-col justify-center gap-1 min-w-0 min-h-[46px]" style={{ ...line, background: rowBg }} role="cell">
                        {shifts.map(s => <TableChip key={s.key} s={s} />)}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

// One shift in the week table: arrival time and shift on one line, in the station's color (as on the board)
function TableChip({ s }) {
  const color = SCHEDULE_STATION_INFO[s.station].color;
  const changed = s.time !== defaultSlotStart(s.shift, s.station);
  return (
    <span title={s.note || undefined}
      aria-label={`${shiftName(s.shift).name} ${fmtTime(s.time)}, ${SCHEDULE_STATION_INFO[s.station].name}`}
      className="min-h-[36px] px-2 rounded-md flex items-center gap-1.5 min-w-0"
      style={{ backgroundColor: `${color}1F`, borderInlineStart: `3px solid ${color}` }}>
      <span className="text-sm font-semibold tabular-nums flex-shrink-0" style={{ color: changed ? AMBER : '#fff' }}>{fmtTime(s.time)}</span>
      {s.note && <MessageSquare size={11} strokeWidth={2} className="flex-shrink-0" style={{ color: AMBER }} />}
      <span className="hidden md:inline text-xs truncate min-w-0" style={{ color: 'var(--text-2)' }}>{shiftName(s.shift).short}</span>
    </span>
  );
}

// The published week, one day at a time, each shift under its station (read-only)
export function TeamWeek({ week, me }) {
  const [published, , state] = useFirestoreDoc(PUBLIC_DOCS.published(week), null);
  const days = weekDays(week);
  const today = iso(new Date());
  const [day, setDay] = useState(() => Math.max(0, days.indexOf(today)));
  if (!state.loaded) return <SkeletonList />;
  if (!published) {
    return <EmptyState icon={CalendarX} title="הסידור לשבוע הזה עוד לא פורסם" description="כשהמנהלים יפרסמו אותו, הוא יופיע כאן." />;
  }
  const working = (d, shift) => crewOf(published, d, shift);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-7 gap-0.5 p-1 rounded-2xl" role="tablist" aria-label="יום" style={{ background: 'var(--bg-inset)', border: '1px solid var(--border)' }}>
        {days.map((isoDay, d) => {
          const sel = d === day;
          const mine = SCHEDULE_SHIFTS.some(sh => working(d, sh.id).some(c => c.chefId === me));
          return (
            <button key={isoDay} type="button" role="tab" aria-selected={sel} aria-label={`${DAY_NAMES[d]} ${shortDate(isoDay)}`} onClick={() => setDay(d)}
              className="min-h-[56px] rounded-xl flex flex-col items-center justify-center transition-colors duration-150"
              style={{ background: sel ? 'var(--bg-elevated, #272727)' : 'transparent' }}>
              <span className="text-xs" style={{ color: sel ? 'var(--text-2)' : 'var(--text-3, rgba(255,255,255,0.45))' }}>{DAY_LETTERS[d]}</span>
              <span className="text-base font-semibold tabular-nums" style={{ color: isoDay === today ? MINE : sel ? '#fff' : 'var(--text-2)' }}>{shortDate(isoDay).split('.')[0]}</span>
              <span aria-hidden="true" className="w-1 h-1 rounded-full mt-0.5" style={{ background: mine ? MINE : 'transparent' }} />
            </button>
          );
        })}
      </div>

      <div className="rounded-xl px-4 pt-4 pb-2" style={{ background: 'var(--bg-card-solid)', border: '1px solid var(--border)' }}>
        <div className="text-h3 text-text-primary">{DAY_NAMES[day]} <span className="text-base font-normal text-text-tertiary tabular-nums">{shortDate(days[day])}</span></div>
        {published.dayNotes?.[day] && <p className="pt-2 text-lg font-medium" style={{ color: AMBER }}>{published.dayNotes[day]}</p>}
        {SCHEDULE_SHIFTS.map(sh => {
          const crew = working(day, sh.id);
          const start = shiftStart(published.times, day, sh.id);
          return (
            <div key={sh.id}>
              <GroupHeader station="off" count={crew.length}
                label={<>{sh.name} <span className="font-normal tabular-nums" style={{ color: start !== defaultStart(sh.id) ? AMBER : 'var(--text-2)' }}>· {fmtTime(start)}</span></>} />
              {crew.length ? <CrewList crew={crew} me={me} /> : <p className="py-3 text-base text-text-dis">אין שיבוץ</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
