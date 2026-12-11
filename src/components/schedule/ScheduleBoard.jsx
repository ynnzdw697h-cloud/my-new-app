import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Wand2, CheckCheck, X, AlertTriangle, Send, Eraser, Clock, MessageSquare, Plus, Copy } from 'lucide-react';
import { Button, Sheet, SkeletonList } from '../ui';
import { UndoToast } from '../PrepCelebrations';
import { useFirestoreDoc } from '../../hooks/useFirestoreDoc';
import {
  SCHEDULE_CHEFS, SCHEDULE_SHIFTS, SCHEDULE_STATIONS, SCHEDULE_STATION_INFO, DAY_NAMES, AVAIL, ADMIN_DOCS, PUBLIC_DOCS,
  weekDays, weekLabel, shortDate, iso, shiftKey, shiftStart, slotStart, defaultStart, fmtTime, OPTIONAL_STATIONS, DAY_LETTERS,
} from '../../data/schedule';
import { allSlots, autoAssign, blockReason, availabilityOf, countFor, scheduleWarnings, publishedSlots, publishedDetails, applyRules, withNoteDetails } from '../../utils/scheduler';
import { collectNotes, notesChanged, activeRules, ruleId } from '../../utils/scheduleNotes';
import { readNotes } from '../../utils/scheduleNotesApi';
import NotesReview from './NotesReview';
import { SubmissionDetail } from './Submissions';
import { StationDot, Tabs } from './parts';
import { PeopleGrid, PeopleDay } from './PeopleGrid';
import { publishChanges, workingCooks } from '../../utils/publishDiff';
import { notifySchedule } from '../../utils/push';
import { addDays } from '../../data/shifts';
import { offDaysOf } from '../../utils/timeOff';

const TOAST_MS = 5000;
const EMPTY = {};
const WIDE_QUERY = '(min-width: 1024px)';

// Computer screen: the week is shown as one wide table instead of day cards.
function useIsWide() {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia?.(WIDE_QUERY).matches;
  const [wide, setWide] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia?.(WIDE_QUERY);
    if (!mq) return undefined;
    const on = () => setWide(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return wide;
}
const nameOf = id => SCHEDULE_CHEFS.find(c => c.id === id)?.displayName || id;
const isRequired = slot => !OPTIONAL_STATIONS.includes(slot.station);
// "אוויר ב׳ ערב"
const missingName = slot => `${SCHEDULE_STATION_INFO[slot.station].name.replace('פס ', '')} ${DAY_LETTERS[slot.day]} ${SCHEDULE_SHIFTS.find(s => s.id === slot.shift).short}`;

// לוח שיבוץ: tap a slot, then pick a cook from the list (colored by what each cook submitted).
// On a computer a cook can also be dragged from the top row, or from slot to slot.
export default function ScheduleBoard({ week, template, profiles, availability, availabilityLoaded, timeOff = EMPTY }) {
  const [draft, setDraft, draftState] = useFirestoreDoc(ADMIN_DOCS.draft(week), { assignments: {} }, 'admin');
  const [published, setPublished, publishedState] = useFirestoreDoc(PUBLIC_DOCS.published(week), null);
  // Last week as it was published, to start this one from it
  const [lastWeek] = useFirestoreDoc(PUBLIC_DOCS.published(addDays(week, -7)), null);
  const [openKey, setOpenKey] = useState(null); // slot whose cook list is open
  const [timeKey, setTimeKey] = useState(null); // shift ("0-morning") whose arrival time is being changed
  const [dragging, setDragging] = useState(null); // chefId being dragged (lights up slots)
  const [toast, setToast] = useState(null);
  const wide = useIsWide();
  const toastTimer = useRef(null);

  const slots = useMemo(() => allSlots(template), [template]);
  // Only slots that still exist in the staffing template (a lowered count leaves old keys behind)
  const assignments = useMemo(() => {
    const all = draft?.assignments || {};
    return Object.fromEntries(slots.filter(s => all[s.key]).map(s => [s.key, all[s.key]]));
  }, [draft, slots]);
  const times = useMemo(() => draft?.times || {}, [draft]);
  // Free-text notes, and the rules the managers approved from them
  const notes = useMemo(() => collectNotes(profiles, availability), [profiles, availability]);
  const stored = draft?.noteRules;
  const rules = useMemo(() => activeRules(notes, stored), [notes, stored]);
  const [review, setReview] = useState(null); // the "what I understood" sheet
  const readRef = useRef(0); // drops a reading that finishes after the sheet was closed
  const closeReview = () => { readRef.current += 1; setReview(null); };
  const [cookId, setCookId] = useState(null); // cook whose submission is open
  const [noteDay, setNoteDay] = useState(null); // day index whose note is being written
  const [view, setView] = useState('stations'); // 'stations': shifts under their station; 'people': a row per cook
  const [cellPick, setCellPick] = useState(null); // { id, day }: placing a cook from their empty day cell
  const [phoneDay, setPhoneDay] = useState(() => Math.max(0, weekDays(week).indexOf(iso(new Date()))));
  const [showChecks, setShowChecks] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false); // the publish window: what changed, who gets a notification
  // Approved time off this week: { chefId: Set(day) }, blocks the cook on those days
  const offDays = useMemo(() => offDaysOf(timeOff, week), [timeOff, week]);
  const ctx = useMemo(() => ({ profiles, availability, assignments, rules, times, offDays }), [profiles, availability, assignments, rules, times, offDays]);
  const autoCount = slots.filter(s => assignments[s.key]?.auto).length;

  const showToast = useCallback((text, undo) => {
    clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), text, undoable: !!undo, undo });
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  function handleUndo() {
    toast?.undo?.();
    clearTimeout(toastTimer.current);
    setToast(null);
  }

  const save = next => setDraft(prev => ({ ...(prev || {}), assignments: next, updatedAt: new Date().toISOString() }));
  // Arrival time of one shift on one day (empty = back to the usual time)
  function saveTime(key, value) {
    const [d, shift] = key.split('-');
    const next = { ...times };
    if (!value || value === defaultStart(shift)) delete next[key]; else next[key] = value;
    setDraft(prev => ({ ...(prev || {}), times: next, assignments: applyRules(assignments, slots, rules, next), updatedAt: new Date().toISOString() }));
    showToast(`${DAY_NAMES[Number(d)]} ${SCHEDULE_SHIFTS.find(s => s.id === shift).short}: הגעה ב-${fmtTime(next[key] || defaultStart(shift))}`);
  }
  // A note about the whole day (event, closing early). Cooks see it once published.
  const dayNotes = useMemo(() => draft?.dayNotes || {}, [draft]);
  function saveDayNote(d, text) {
    const next = { ...dayNotes };
    if (text) next[d] = text; else delete next[d];
    setDraft(prev => ({ ...(prev || {}), dayNotes: next, updatedAt: new Date().toISOString() }));
    showToast(text ? `ההערה ליום ${DAY_NAMES[d]} נשמרה` : `ההערה ליום ${DAY_NAMES[d]} הוסרה`);
  }
  // Cooks taken off a station's rows for this week only ({ station: [ids] }); next week starts from the profiles
  const hidden = useMemo(() => draft?.hidden || {}, [draft]);
  function hideRow(id, station) {
    const before = hidden;
    const write = h => setDraft(prev => ({ ...(prev || {}), hidden: h, updatedAt: new Date().toISOString() }));
    write({ ...hidden, [station]: [...(hidden[station] || []), id] });
    showToast(`${nameOf(id)} הוסר מ${SCHEDULE_STATION_INFO[station].name} לשבוע הזה`, () => write(before));
  }
  // A cook's own arrival time and note in one slot
  function saveDetails(slot, { time, note }) {
    const a = assignments[slot.key];
    if (!a) return;
    const next = { ...a };
    const start = slotStart(times, slot.day, slot.shift, slot.station);
    // Changing a value that came from the cook's note makes it the manager's own
    if (a.timeFromNote && time !== a.time) { delete next.timeFromNote; next.manualTime = true; }
    if (a.noteFromNote && note !== a.note) { delete next.noteFromNote; next.manualNote = true; }
    if (time && time !== start) next.time = time; else delete next.time;
    if (note) next.note = note; else delete next.note;
    save({ ...assignments, [slot.key]: next });
    showToast(`נשמר ל${nameOf(a.chefId)}`);
  }
  // Change the board and offer to undo it. `extra` are other fields of the draft that change with it.
  function change(next, text, extra = {}) {
    const before = assignments;
    const beforeExtra = Object.fromEntries(Object.keys(extra).map(k => [k, draft?.[k] ?? false]));
    const write = (a, more) => setDraft(prev => ({ ...(prev || {}), ...more, assignments: a, updatedAt: new Date().toISOString() }));
    write(next, extra);
    showToast(text, () => write(before, beforeExtra));
  }

  // Put chefId in slot (fromKey: the slot they are moved out of). Placing against a rule is allowed, with undo.
  function place(slot, chefId, fromKey) {
    const next = { ...assignments };
    // A cook moved by dragging keeps their own time and note
    const moved = fromKey ? assignments[fromKey] : null;
    if (fromKey) delete next[fromKey];
    const why = blockReason(chefId, slot, { ...ctx, assignments: next });
    // A time or note that came from the cook's note belongs to the old slot, so it is worked out again
    next[slot.key] = withNoteDetails({
      chefId,
      ...(moved?.time && !moved.timeFromNote ? { time: moved.time } : {}),
      ...(moved?.note && !moved.noteFromNote ? { note: moved.note } : {}),
    }, slot, rules, times);
    const prev = assignments[slot.key];
    if (why) change(next, `${nameOf(chefId)} שובץ למרות: ${why}`);
    else if (prev && prev.chefId !== chefId) change(next, `${nameOf(chefId)} במקום ${nameOf(prev.chefId)}`);
    else if (fromKey) change(next, `${nameOf(chefId)} הועבר`);
    else save(next);
  }
  function clearSlot(slot) {
    const current = assignments[slot.key];
    if (!current) return;
    const next = { ...assignments };
    delete next[slot.key];
    change(next, `${nameOf(current.chefId)} הוצא מהמשבצת`);
  }

  // ── Mouse dragging (computer) ──
  const dragRef = useRef(null); // { chefId, fromKey }
  function dragStart(e, chefId, fromKey) {
    dragRef.current = { chefId, fromKey };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', chefId);
    setDragging(chefId);
  }
  function dragEnd() {
    dragRef.current = null;
    setDragging(null);
  }
  function drop(slot) {
    const d = dragRef.current;
    dragEnd();
    if (!d || d.fromKey === slot.key || assignments[slot.key]?.chefId === d.chefId) return;
    place(slot, d.chefId, d.fromKey);
  }

  // Fill the empty slots with these rules. noteRules: what to keep with the draft, when it was just approved.
  function fill(useRules, noteRules, suffix = '') {
    const inSchedule = Object.fromEntries(
      SCHEDULE_CHEFS.filter(c => profiles[c.id]).map(c => [c.id, profiles[c.id]]),
    );
    const current = applyRules(assignments, slots, useRules, times);
    const { assignments: next, filled, unfilled } = autoAssign({ template, assignments: current, profiles: inSchedule, availability, rules: useRules, times, offDays });
    const missing = unfilled.filter(isRequired).length;
    const text = filled ? `שובצו ${filled} משבצות${missing ? `, ${missing} חסרות` : ''}`
      : missing ? 'לא נמצא טבח מתאים למשבצות הריקות' : 'אין משבצות ריקות';
    change(next, text + suffix, { autoRan: true, ...(noteRules ? { noteRules } : {}) });
  }
  // Ask the model to read the notes, then show what it understood. Nothing is placed before approval.
  async function read() {
    const id = ++readRef.current;
    setReview({ mode: 'fill', loading: true });
    try {
      const result = await readNotes(notes);
      if (id !== readRef.current) return;
      const off = new Set((stored?.rules || []).filter(r => r.off).map(ruleId));
      setReview({ mode: 'fill', notes, unclear: result.unclear, rules: result.rules.map(r => (off.has(ruleId(r)) ? { ...r, off: true } : r)) });
    } catch (_) {
      if (id === readRef.current) setReview({ mode: 'fill', error: true });
    }
  }
  function runAuto() {
    if (notesChanged(notes, stored)) read();
    else fill(rules);
  }
  function confirmReview() {
    const noteRules = { notes: review.notes, rules: review.rules, unclear: review.unclear };
    const useRules = activeRules(notes, noteRules);
    if (review.mode === 'fill') fill(useRules, noteRules);
    else change(applyRules(assignments, slots, useRules, times), 'הכללים מההערות עודכנו', { noteRules });
    closeReview();
  }
  const toggleRule = i => setReview(v => ({ ...v, rules: v.rules.map((r, n) => (n === i ? { ...r, off: !r.off } : r)) }));
  function approveAll() {
    // eslint-disable-next-line no-unused-vars
    const next = Object.fromEntries(Object.entries(assignments).map(([k, a]) => { if (!a?.auto) return [k, a]; const { auto, reason, ...rest } = a; return [k, rest]; }));
    change(next, `${autoCount} הצעות אושרו`);
  }
  // Start from last week: the same cook in the same slot, as suggestions to approve.
  // A cook who submitted "cannot" for that shift this week, is on approved time off, or is no longer in the schedule, is left out
  // (one who has not submitted yet is copied: the manager sees it).
  function copyLastWeek() {
    const next = {};
    let skipped = 0;
    slots.forEach(slot => {
      const id = lastWeek?.slots?.[slot.key];
      if (!id) return;
      if (profiles[id]?.inSchedule === false || offDays[id]?.has(slot.day) || (availability[id] && availabilityOf(id, slot, ctx) === AVAIL.NO)) { skipped += 1; return; }
      next[slot.key] = { chefId: id, auto: true, reason: 'כמו בשבוע הקודם' };
    });
    const n = Object.keys(next).length;
    change(next, `הועתקו ${n} משמרות מהשבוע הקודם${skipped ? `, ${skipped} דולגו כי הטבח לא יכול או בחופש` : ''}`);
  }
  function clearAll() {
    const n = Object.keys(assignments).length;
    change({}, `הלוח נוקה (${n} משבצות)`, { autoRan: false });
  }
  function clearAuto() {
    const next = Object.fromEntries(Object.entries(assignments).filter(([, a]) => !a?.auto));
    change(next, `${autoCount} הצעות נמחקו`, { autoRan: false });
  }

  const warnings = useMemo(() => scheduleWarnings({ template, assignments, profiles, availability, rules, times, offDays, chefName: nameOf }), [template, assignments, profiles, availability, rules, times, offDays]);
  // Trainee slots may stay empty, so they are never counted as missing
  const empty = slots.filter(s => !assignments[s.key] && isRequired(s));
  const emptyCount = empty.length;
  const marked = draft?.autoRan ? empty : [];
  const problems = warnings.filter(w => !(w.level === 'warn' && w.key));

  // Publish what is on the board (approved placements only) so cooks see it
  const toPublish = publishedSlots(assignments);
  const detailsToPublish = publishedDetails(assignments);
  const same = (x, y) => JSON.stringify(x || {}) === JSON.stringify(y || {});
  const changedSincePublish = !!published
    && (!same(published.slots, toPublish) || !same(published.details, detailsToPublish) || !same(published.times, times) || !same(published.dayNotes, dayNotes));
  const nextPublished = { slots: toPublish, details: detailsToPublish, times, dayNotes };
  // Who has something new: on a first publish everyone on the board, after that only real changes
  const changes = published ? publishChanges(published, nextPublished) : {};
  const changedFor = published ? Object.keys(changes) : workingCooks(toPublish);
  // notifyIds: the cooks who get a phone notification (none = publish quietly)
  function publish(notifyIds) {
    const before = published;
    const version = Date.now();
    setPublished({ week, ...nextPublished, publishedAt: new Date(version).toISOString(), version, changedFor });
    setPublishOpen(false);
    if (notifyIds.length) notifySchedule(week, version, notifyIds, !!before);
    const n = Object.keys(toPublish).length;
    const text = `${before ? 'הסידור עודכן' : 'הסידור פורסם'}: ${n} משמרות${emptyCount ? `, ${emptyCount} ריקות` : ''}`;
    // A notification cannot be taken back, so undo is offered only for a quiet publish
    if (notifyIds.length) showToast(`${text} · התראה ל-${notifyIds.length} טבחים`);
    else showToast(text, () => setPublished(before));
  }

  if (!draftState.loaded || !availabilityLoaded || !publishedState.loaded) return <SkeletonList />;
  if (!slots.length) return <p className="text-base text-text-secondary">אין משבצות. קבע בלשונית כוח אדם כמה טבחים צריך בכל משמרת.</p>;

  const days = weekDays(week);
  const openSlotObj = openKey ? slots.find(sl => sl.key === openKey) : null;

  const isMissing = slot => !!draft?.autoRan && !assignments[slot.key] && isRequired(slot);
  // Hatched chip: this placement is not what the cooks see yet
  const isDraft = key => {
    const a = assignments[key];
    if (!published || !a || a.auto) return !published;
    return published.slots?.[key] !== a.chefId || !same(published.details?.[key], detailsToPublish[key]);
  };
  const slotChanges = published
    ? [...new Set([...Object.keys(published.slots || {}), ...Object.keys(toPublish)])]
      .filter(k => published.slots?.[k] !== toPublish[k] || !same(published.details?.[k], detailsToPublish[k])).length
    : 0;
  const publishDisabled = autoCount > 0 || !Object.keys(toPublish).length || (published && !changedSincePublish) || !!publishedState.error;
  const grid = {
    openSlot: s => setOpenKey(s.key),
    cook: id => setCookId(id),
    cell: (id, day, station) => setCellPick({ id, day, station }),
    hide: hideRow,
    dragStart, dragEnd, drop,
  };

  // On a computer the actions sit beside the table, on a phone above the days
  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" size="sm" icon={Wand2} onClick={runAuto}>שיבוץ אוטומטי</Button>
      {!Object.keys(assignments).length && Object.keys(lastWeek?.slots || {}).length > 0 && (
        <Button variant="ghost" size="sm" icon={Copy} onClick={copyLastWeek}>העתקה מהשבוע הקודם</Button>
      )}
      {autoCount > 0 && <Button variant="secondary" size="sm" icon={CheckCheck} onClick={approveAll}>אישור {autoCount} הצעות</Button>}
      {autoCount > 0 && <Button variant="ghost" size="sm" icon={X} onClick={clearAuto}>מחיקת הצעות</Button>}
      {stored && notes.length > 0 && <Button variant="ghost" size="sm" icon={MessageSquare} onClick={() => setReview({ mode: 'edit', ...stored })}>כללים מההערות</Button>}
      {Object.keys(assignments).length > 0 && <Button variant="ghost" size="sm" icon={Eraser} onClick={clearAll}>ניקוי הלוח</Button>}
    </div>
  );

  const card = { background: 'var(--bg-card-solid)', border: '1px solid var(--border)' };
  // The same problem of one cook on many shifts is one line: "קסם ברכה: הגיע למקסימום (6) · א׳ בוקר, ג׳ בוקר"
  const problemGroups = [];
  const byCook = new Map();
  problems.forEach(w => {
    const a = w.key && assignments[w.key];
    const why = a ? w.text.slice(w.text.lastIndexOf(': ') + 2) : null;
    if (!why) { problemGroups.push(w); return; }
    const g = `${a.chefId}|${why}`;
    const slot = slots.find(x => x.key === w.key);
    const when = `${DAY_LETTERS[slot.day]} ${SCHEDULE_SHIFTS.find(x => x.id === slot.shift).short}`;
    if (byCook.has(g)) { byCook.get(g).when.push(when); return; }
    const item = { level: w.level, chef: a.chefId, why, when: [when] };
    byCook.set(g, item);
    problemGroups.push(item);
  });
  problemGroups.forEach(g => { if (g.chef) g.text = `${nameOf(g.chef)}: ${g.why} · ${g.when.join(', ')}`; });
  const checksCard = (
    <div className="space-y-3">
      <p className="text-base text-text-secondary">
        {emptyCount ? <><span className="tabular-nums">{emptyCount}</span> משבצות עוד ריקות.</> : 'כל המשבצות מלאות.'}
      </p>
      {marked.length > 0 && (
        <p className="text-base" style={{ color: '#F87171' }}>
          {marked.length <= 4 ? <>חסרות <span className="tabular-nums">{marked.length}</span>: {marked.map(missingName).join(', ')}.</>
            : <>חסרות <span className="tabular-nums">{marked.length}</span> משבצות. הן מסומנות באדום בלוח.</>}
        </p>
      )}
      {stored && notesChanged(notes, stored) && <p className="text-base" style={{ color: '#F59E0B' }}>יש הערות שהשתנו מאז האישור. "שיבוץ אוטומטי" יקרא אותן.</p>}
      {problemGroups.length === 0
        ? <p className="text-base" style={{ color: '#5ee3a8' }}>אין בעיות בשיבוץ.</p>
        : problemGroups.map((w, i) => (
            <p key={i} className="flex items-start gap-2 text-base" style={{ color: w.level === 'error' ? '#F87171' : '#F59E0B' }}>
              <AlertTriangle size={18} strokeWidth={1.75} className="flex-shrink-0 mt-1" />{w.text}
            </p>
          ))}
    </div>
  );
  // Top bar, as in 7shifts: status, warnings, publish
  const amber = '#F59E0B';
  const status = !published ? { text: 'טיוטה · עוד לא פורסם', color: amber }
    : changedSincePublish ? { text: slotChanges ? `${slotChanges} שינויים שלא פורסמו` : 'יש שינויים שלא פורסמו', color: amber }
    : { text: 'פורסם', color: '#5ee3a8' };
  const viewSwitch = (
    <div role="tablist" aria-label="תצוגה" className="flex p-1 rounded-lg" style={{ background: 'var(--bg-inset)', border: '1px solid var(--border)' }}>
      {[{ id: 'stations', label: 'לפי פסים' }, { id: 'people', label: 'לפי טבחים' }].map(t => (
        <button key={t.id} type="button" role="tab" aria-selected={view === t.id} onClick={() => setView(t.id)}
          className="min-h-[36px] px-3 rounded-md text-base font-medium transition-colors duration-150"
          style={{ background: view === t.id ? 'var(--bg-elevated, #272727)' : 'transparent', color: view === t.id ? '#fff' : 'var(--text-2)' }}>
          {t.label}
        </button>
      ))}
    </div>
  );
  const topBar = (
    <div className="rounded-xl px-4 py-3 flex flex-wrap items-center gap-3" style={card}>
      {wide && viewSwitch}
      <span className="min-h-[40px] px-3 rounded-lg flex items-center text-base font-semibold" style={{ color: status.color, border: `1px solid ${status.color}` }}>{status.text}</span>
      <button type="button" onClick={() => setShowChecks(true)}
        className="min-h-[40px] px-3 rounded-lg flex items-center gap-1.5 text-base"
        style={{ color: problemGroups.length ? (problemGroups.some(w => w.level === 'error') ? '#F87171' : amber) : '#5ee3a8', border: '1px solid var(--border)' }}>
        {problemGroups.length ? <><AlertTriangle size={16} strokeWidth={1.75} /><span className="tabular-nums">{problemGroups.length}</span> אזהרות</> : 'אין אזהרות'}
      </button>
      {published && <span className="text-base text-text-tertiary">פורסם: <span className="tabular-nums">{stamp(published.publishedAt)}</span></span>}
      <div className="flex-1" />
      {wide && actions}
      {autoCount > 0 && <span className="text-base text-text-secondary">קודם לאשר או למחוק <span className="tabular-nums">{autoCount}</span> הצעות</span>}
      <Button icon={Send} onClick={() => setPublishOpen(true)} disabled={publishDisabled}>{published ? 'פרסום השינויים' : 'פרסום הסידור'}</Button>
      {publishedState.error && <p className="w-full text-base text-sem-danger">הפרסום נכשל. בדוק חיבור לאינטרנט ונסה שוב.</p>}
    </div>
  );
  const gridProps = { days, slots, assignments, profiles, availability, times, isDraft, missing: isMissing, ctx, on: grid, hidden };
  const peopleView = (
    <>
      {topBar}
      {wide ? (
        <>
          <PeopleGrid {...gridProps} mode={view} dragging={dragging}
            renderDayHead={d => <DayHead day={d} times={times} note={dayNotes[d]} onTime={setTimeKey} onNote={setNoteDay} />} />
        </>
      ) : (
        <>
          {actions}
          <PeopleDay {...gridProps} mode={view} day={phoneDay} setDay={setPhoneDay}
            dayHead={(
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  {SCHEDULE_SHIFTS.map(sh => (
                    <div key={sh.id} className="flex items-center justify-between gap-2">
                      <span className="text-base text-text-secondary">{sh.short}</span>
                      <TimeChip day={phoneDay} shift={sh.id} times={times} onTap={setTimeKey} />
                    </div>
                  ))}
                </div>
                <DayNoteButton day={phoneDay} text={dayNotes[phoneDay]} onTap={setNoteDay} />
              </div>
            )} />
        </>
      )}
    </>
  );

  return (
    <div className="space-y-4">
      {!wide && <Tabs tabs={[{ id: 'stations', label: 'לפי פסים' }, { id: 'people', label: 'לפי טבחים' }]} value={view} onChange={setView} />}
      {peopleView}

      <Sheet open={!!openSlotObj} onClose={() => setOpenKey(null)} title={openSlotObj ? slotTitle(openSlotObj, days) : ''}>
        {openSlotObj && (
          <CookPicker
            key={`${openSlotObj.key}-${assignments[openSlotObj.key]?.chefId || ''}`}
            slot={openSlotObj}
            current={assignments[openSlotObj.key]}
            start={slotStart(times, openSlotObj.day, openSlotObj.shift, openSlotObj.station)}
            onSaveDetails={d => saveDetails(openSlotObj, d)}
            ctx={ctx}
            onPick={id => { place(openSlotObj, id); setOpenKey(null); }}
            onClear={() => { clearSlot(openSlotObj); setOpenKey(null); }}
            onClose={() => setOpenKey(null)}
          />
        )}
      </Sheet>
      <Sheet open={!!timeKey} onClose={() => setTimeKey(null)} title={timeKey ? `${DAY_NAMES[Number(timeKey.split('-')[0])]} ${shortDate(days[Number(timeKey.split('-')[0])])} · ${SCHEDULE_SHIFTS.find(s => s.id === timeKey.split('-')[1]).name}` : ''}>
        {timeKey && (
          <ShiftTimeEditor
            key={timeKey}
            value={times[timeKey] || defaultStart(timeKey.split('-')[1])}
            usual={defaultStart(timeKey.split('-')[1])}
            onSave={v => { saveTime(timeKey, v); setTimeKey(null); }}
          />
        )}
      </Sheet>
      <Sheet open={noteDay !== null} onClose={() => setNoteDay(null)} title={noteDay !== null ? `${DAY_NAMES[noteDay]} ${shortDate(days[noteDay])}` : ''}>
        {noteDay !== null && (
          <DayNoteEditor key={noteDay} value={dayNotes[noteDay] || ''} onSave={v => { saveDayNote(noteDay, v); setNoteDay(null); }} />
        )}
      </Sheet>
      <Sheet open={publishOpen} onClose={() => setPublishOpen(false)} title={published ? 'פרסום השינויים' : 'פרסום הסידור'}>
        {publishOpen && (
          <PublishWindow first={!published} changes={changes} working={workingCooks(toPublish)}
            shiftCount={Object.keys(toPublish).length} emptyCount={emptyCount} onPublish={publish} />
        )}
      </Sheet>

      <Sheet open={!!cookId} onClose={() => setCookId(null)} title={cookId ? `${nameOf(cookId)} · ${weekLabel(week)}` : ''}>
        {cookId && (
          <div className="space-y-4">
            {availability[cookId]
              ? <SubmissionDetail data={availability[cookId]} week={week} />
              : <p className="text-lg" style={{ color: '#F59E0B' }}>עוד לא הגיש משמרות לשבוע הזה.</p>}
            {profiles[cookId]?.note && <p className="text-lg text-text-secondary">הערה לשיבוץ (שלכם): {profiles[cookId].note}</p>}
          </div>
        )}
      </Sheet>
      <Sheet open={!!review} onClose={closeReview} title="מה הבנתי מההערות">
        {review && (
          <NotesReview review={review} confirmLabel={review.mode === 'fill' ? 'שבץ לפי זה' : 'שמירה'} onToggle={toggleRule} onConfirm={confirmReview}
            onSkip={() => { fill(rules, undefined, ' · ההערות לא נקראו'); closeReview(); }} />
        )}
      </Sheet>
      <Sheet open={!!cellPick} onClose={() => setCellPick(null)} title={cellPick ? `${nameOf(cellPick.id)} · ${DAY_NAMES[cellPick.day]} ${shortDate(days[cellPick.day])}` : ''}>
        {cellPick && (
          <CellPicker cookId={cellPick.id} day={cellPick.day} station={cellPick.station} slots={slots} ctx={ctx} times={times}
            onPick={slot => { place(slot, cellPick.id); setCellPick(null); }} />
        )}
      </Sheet>
      <Sheet open={showChecks} onClose={() => setShowChecks(false)} title="בדיקות">{showChecks && checksCard}</Sheet>
      <UndoToast toast={toast} onUndo={handleUndo} />
    </div>
  );
}

// Week table head under the date: both arrival times as plain text, and the day's note. Tap to change.
function DayHead({ day, times, note, onTime, onNote }) {
  return (
    <div className="flex flex-col items-center gap-0.5">
      <div className="flex items-center justify-center gap-1 text-sm tabular-nums">
        {SCHEDULE_SHIFTS.map((sh, i) => {
          const t = shiftStart(times, day, sh.id);
          const changed = t !== defaultStart(sh.id);
          return (
            <span key={sh.id} className="contents">
              {i > 0 && <span aria-hidden="true" className="text-text-dis">·</span>}
              <button type="button" onClick={() => onTime(shiftKey(day, sh.id))}
                aria-label={`שעת הגעה ${DAY_NAMES[day]} ${sh.short}: ${fmtTime(t)}`}
                className="min-h-[28px] px-1 rounded hover:bg-white/5" style={{ color: changed ? '#F59E0B' : 'var(--text-3, rgba(255,255,255,0.5))' }}>
                {fmtTime(t)}
              </button>
            </span>
          );
        })}
        <button type="button" onClick={() => onNote(day)} aria-label={`הערה ליום ${DAY_NAMES[day]}${note ? `: ${note}` : ''}`}
          className="min-h-[28px] px-1 rounded hover:bg-white/5 flex items-center" style={{ color: note ? '#F59E0B' : 'var(--text-3, rgba(255,255,255,0.4))' }}>
          <MessageSquare size={14} strokeWidth={1.75} />
        </button>
      </div>
      {note && (
        <button type="button" onClick={() => onNote(day)} tabIndex={-1} aria-hidden="true"
          className="max-w-full px-2 rounded text-xs font-medium truncate" style={{ color: '#F59E0B', background: 'rgba(245,158,11,0.10)' }}>
          {note}
        </button>
      )}
    </div>
  );
}

// Arrival time of one shift on one day; tap to change it.
function TimeChip({ day, shift, times, onTap, compact }) {
  const t = shiftStart(times, day, shift);
  const changed = t !== defaultStart(shift);
  return (
    <button
      type="button"
      onClick={() => onTap(shiftKey(day, shift))}
      aria-label={`שעת הגעה ${DAY_NAMES[day]} ${SCHEDULE_SHIFTS.find(s => s.id === shift).short}: ${fmtTime(t)}`}
      className={`${compact ? 'min-h-[32px] w-full justify-center text-sm' : 'min-h-[40px] px-3 text-base'} rounded-lg flex items-center gap-1.5 tabular-nums transition-opacity active:opacity-70`}
      style={{ background: 'var(--bg-inset)', border: `1px solid ${changed ? '#F59E0B' : 'var(--border)'}`, color: changed ? '#F59E0B' : 'var(--text-2)' }}
    >
      <Clock size={compact ? 13 : 15} strokeWidth={1.75} />{fmtTime(t)}
    </button>
  );
}

const TIME_INPUT = 'w-full min-h-[56px] px-4 rounded-2xl text-lg text-text-primary outline-none tabular-nums';
const INPUT_STYLE = { background: 'var(--bg-inset)', border: '1px solid var(--border)', colorScheme: 'dark' };

function ShiftTimeEditor({ value, usual, onSave }) {
  const [v, setV] = useState(value);
  return (
    <div className="space-y-3">
      <label htmlFor="shift-time" className="text-label text-text-secondary block">שעת הגעה לכל המשמרת ביום הזה</label>
      <input id="shift-time" type="time" value={v} onChange={e => setV(e.target.value)} className={TIME_INPUT} style={INPUT_STYLE} dir="ltr" />
      <Button fullWidth onClick={() => onSave(v)} disabled={!v}>שמירה</Button>
      {value !== usual && <Button variant="ghost" fullWidth size="sm" onClick={() => onSave('')}>חזרה לשעה הרגילה ({fmtTime(usual)})</Button>}
    </div>
  );
}

function DayNoteButton({ day, text, onTap, compact }) {
  return (
    <button
      type="button"
      onClick={() => onTap(day)}
      aria-label={`הערה ליום ${DAY_NAMES[day]}${text ? `: ${text}` : ''}`}
      className={`${compact ? 'min-h-[32px] w-full justify-center text-sm mt-1' : 'min-h-[48px] w-full px-3 text-base'} rounded-lg flex items-center gap-1.5 min-w-0 transition-opacity active:opacity-70`}
      style={{ background: text ? 'rgba(245,158,11,0.10)' : 'transparent', border: `1px ${text ? 'solid #F59E0B' : 'dashed var(--border)'}`, color: text ? '#F59E0B' : 'var(--text-2)' }}
    >
      {!text && <Plus size={compact ? 13 : 16} strokeWidth={1.75} className="flex-shrink-0" />}
      <span className="break-words min-w-0">{text || (compact ? 'הערה' : 'הערה ליום')}</span>
    </button>
  );
}

function DayNoteEditor({ value, onSave }) {
  const [v, setV] = useState(value);
  return (
    <div className="space-y-3">
      <label htmlFor="day-note" className="text-label text-text-secondary block">הערה ליום הזה. הטבחים יראו אותה אחרי הפרסום.</label>
      <input id="day-note" type="text" maxLength={100} value={v} onChange={e => setV(e.target.value)} placeholder="למשל: אירוע ראמן, סוגרים ב-20:00"
        className="w-full min-h-[56px] px-4 rounded-2xl text-lg text-text-primary placeholder:text-text-tertiary outline-none" style={INPUT_STYLE} />
      <Button fullWidth onClick={() => onSave(v.trim())} disabled={v.trim() === value}>שמירה</Button>
      {value && <Button variant="ghost" fullWidth size="sm" onClick={() => onSave('')}>הסרת ההערה</Button>}
    </div>
  );
}

// A cook's own arrival time and note for this slot
function SlotDetails({ current, start, onSave }) {
  const [time, setTime] = useState(current.time || start);
  const [note, setNote] = useState(current.note || '');
  const dirty = time !== (current.time || start) || note.trim() !== (current.note || '');
  const first = nameOf(current.chefId).split(' ')[0];
  return (
    <div className="rounded-xl px-4 py-4 space-y-3" style={{ background: 'var(--bg-card-solid)', border: '1px solid var(--border)' }}>
      <div className="space-y-1.5">
        <label htmlFor="slot-time" className="text-label text-text-secondary block">שעת הגעה של {first} <span className="text-text-tertiary">(רגיל: {fmtTime(start)})</span></label>
        <input id="slot-time" type="time" value={time} onChange={e => setTime(e.target.value)} className={TIME_INPUT} style={INPUT_STYLE} dir="ltr" />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="slot-note" className="text-label text-text-secondary block">הערה ל{first} (לא חובה)</label>
        <input id="slot-note" type="text" maxLength={80} value={note} onChange={e => setNote(e.target.value)} placeholder="למשל: מסיים ב-20:00"
          className="w-full min-h-[56px] px-4 rounded-2xl text-lg text-text-primary placeholder:text-text-tertiary outline-none" style={INPUT_STYLE} />
      </div>
      {dirty && <Button fullWidth size="sm" onClick={() => onSave({ time, note: note.trim() })}>שמירת שעה והערה</Button>}
    </div>
  );
}

// "6.12 14:30"
function stamp(isoTime) {
  const t = new Date(isoTime);
  return `${t.getDate()}.${t.getMonth() + 1} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
}

function slotTitle(slot, days) {
  return `${DAY_NAMES[slot.day]} ${shortDate(days[slot.day])} · ${SCHEDULE_SHIFTS.find(s => s.id === slot.shift).name} · ${SCHEDULE_STATION_INFO[slot.station].name}`;
}

// Every cook for one slot, best first, colored by what they submitted.
const KIND_ORDER = { here: 0, pref: 1, can: 2, blocked: 3, no: 4, none: 5 };
const KIND_LOOK = {
  here:    { row: { background: 'var(--bg-elevated, #272727)', border: '2px solid #fff' },                   label: '#fff' },
  pref:    { row: { background: '#10B981', border: '1.5px solid #10B981', color: '#0b2a1e' },                label: '#0b2a1e' },
  can:     { row: { background: 'rgba(16,185,129,0.10)', border: '1.5px solid rgba(16,185,129,0.5)' },      label: '#7fd3a3' },
  blocked: { row: { background: 'var(--bg-inset)', border: '1px solid var(--border)' },                     label: '#F87171' },
  no:      { row: { background: 'var(--bg-inset)', border: '1px solid var(--border)' },                     label: 'var(--text-dis)' },
  none:    { row: { background: 'var(--bg-inset)', border: '1px dashed var(--border)' },                    label: '#F59E0B' },
};

export function cookOptions(slot, ctx, currentId) {
  return SCHEDULE_CHEFS.map(c => {
    const level = Number(ctx.profiles[c.id]?.ratings?.[slot.station] || 0);
    const v = availabilityOf(c.id, slot, ctx);
    let kind; let label;
    if (c.id === currentId) { kind = 'here'; label = 'משובץ כאן'; }
    else if (!ctx.availability[c.id]) { kind = 'none'; label = 'לא הגיש'; }
    else {
      const why = blockReason(c.id, slot, ctx);
      if (!why) { kind = v === AVAIL.PREFER ? 'pref' : 'can'; label = v === AVAIL.PREFER ? 'מעדיף' : 'יכול'; }
      else if (v === AVAIL.NO) { kind = 'no'; label = 'לא יכול'; }
      else { kind = 'blocked'; label = why; }
    }
    return { id: c.id, name: c.displayName, level, kind, label };
  }).sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.level - a.level || a.name.localeCompare(b.name, 'he'));
}

function CookPicker({ slot, current, start, ctx, onPick, onClear, onClose, onSaveDetails }) {
  const options = cookOptions(slot, ctx, current?.chefId);
  const stationName = SCHEDULE_STATION_INFO[slot.station].name;
  return (
    <div className="space-y-2">
      {current && <SlotDetails current={current} start={start} onSave={onSaveDetails} />}
      {current?.auto && current.reason && <p className="text-base text-text-secondary">הצעה אוטומטית: {current.reason}</p>}
      {options.map(o => {
        const look = KIND_LOOK[o.kind];
        const strong = o.kind === 'pref';
        return (
          <button
            key={o.id}
            type="button"
            onClick={() => (o.kind === 'here' ? onClose() : onPick(o.id))}
            aria-label={`${o.name}: ${o.label}`}
            className="w-full min-h-[64px] px-4 rounded-xl flex items-center justify-between gap-3 text-right transition-opacity duration-150 active:opacity-80"
            style={{ color: '#fff', ...look.row }}
          >
            <span className="min-w-0">
              <span className="block text-lg font-semibold truncate">{o.name}</span>
              <span className="block text-sm" style={{ opacity: strong ? 0.85 : 0.6 }}>
                {o.level ? `רמה ${o.level} ב${stationName}` : `לא עובד ב${stationName}`} · {countFor(ctx.assignments, o.id)}/{ctx.profiles[o.id]?.max ?? 6} משמרות
              </span>
            </span>
            <span className={`flex-shrink-0 text-base ${strong ? 'font-bold' : 'font-medium'}`} style={{ color: look.label }}>
              {o.label}
            </span>
          </button>
        );
      })}
      {current && <Button variant="danger" fullWidth size="sm" onClick={onClear}>הוצאת {nameOf(current.chefId)} מהמשבצת</Button>}
      <p className="text-sm text-text-tertiary pt-1">אפשר לבחור גם מי שמסומן באדום. אחרי השיבוץ יופיע כפתור ביטול.</p>
    </div>
  );
}

// From a cook's empty day cell: the day's open slots, colored by what this cook submitted.
function CellPicker({ cookId, day, station, slots, ctx, times, onPick }) {
  const order = { morning: 0, evening: 1 };
  const open = slots.filter(s => s.day === day && !ctx.assignments[s.key])
    // The station of the row that was tapped comes first
    .sort((a, b) => (b.station === station) - (a.station === station) || order[a.shift] - order[b.shift] || SCHEDULE_STATIONS.indexOf(a.station) - SCHEDULE_STATIONS.indexOf(b.station));
  if (!open.length) return <p className="text-lg text-text-secondary">אין משבצות פתוחות ביום הזה. אפשר להוסיף משבצות בלשונית כוח אדם.</p>;
  return (
    <div className="space-y-2">
      {open.map(slot => {
        const o = cookOptions(slot, ctx).find(x => x.id === cookId);
        const look = KIND_LOOK[o.kind];
        const sh = SCHEDULE_SHIFTS.find(x => x.id === slot.shift);
        return (
          <button key={slot.key} type="button" onClick={() => onPick(slot)} aria-label={`${SCHEDULE_STATION_INFO[slot.station].name}, ${sh.name}: ${o.label}`}
            className="w-full min-h-[64px] px-4 rounded-xl flex items-center justify-between gap-3 text-right transition-opacity duration-150 active:opacity-80"
            style={{ color: '#fff', ...look.row }}>
            <span className="min-w-0 flex items-center gap-2">
              <StationDot station={slot.station} />
              <span className="text-lg font-semibold truncate">{SCHEDULE_STATION_INFO[slot.station].name}</span>
              <span className="text-base tabular-nums" style={{ opacity: 0.75 }}>{sh.short} {fmtTime(slotStart(times, slot.day, slot.shift, slot.station))}</span>
            </span>
            <span className={`flex-shrink-0 text-base ${o.kind === 'pref' ? 'font-bold' : 'font-medium'}`} style={{ color: look.label }}>{o.label}</span>
          </button>
        );
      })}
      <p className="text-sm text-text-tertiary pt-1">אפשר לבחור גם משבצת שמסומנת באדום. אחרי השיבוץ יופיע כפתור ביטול.</p>
    </div>
  );
}

// Before publishing: what changed for whom, and who gets a notification on their phone (as in 7shifts:
// only the cooks with a change by default, or everyone working this week, or nobody).
function PublishWindow({ first, changes, working, shiftCount, emptyCount, onPublish }) {
  const order = id => SCHEDULE_CHEFS.findIndex(c => c.id === id);
  const changed = Object.keys(changes).sort((a, b) => order(a) - order(b));
  const options = [
    ...(first ? [] : [{ id: 'changed', label: 'רק מי שהשתנה לו משהו', ids: changed }]),
    { id: 'all', label: 'כל מי שעובד השבוע', ids: working },
    { id: 'none', label: 'בלי התראה', ids: [] },
  ];
  const [choice, setChoice] = useState(first || !changed.length ? (first ? 'all' : 'none') : 'changed');
  const picked = options.find(o => o.id === choice);
  const card = { background: 'var(--bg-inset)', border: '1px solid var(--border)' };
  return (
    <div className="space-y-5">
      {first ? (
        <p className="text-base text-text-secondary">
          <span className="tabular-nums">{shiftCount}</span> משמרות ל-<span className="tabular-nums">{working.length}</span> טבחים
          {emptyCount > 0 && <>, <span className="tabular-nums">{emptyCount}</span> משבצות ריקות</>}. כל טבח יראה את המשמרות שלו ב"הסידור שלי".
        </p>
      ) : changed.length ? (
        <div className="space-y-2">
          <p className="text-base text-text-secondary">מה השתנה ל-<span className="tabular-nums">{changed.length}</span> טבחים</p>
          <ul className="rounded-xl overflow-hidden" style={card}>
            {changed.map((id, i) => (
              <li key={id} className="px-4 py-3" style={{ borderTop: i ? '1px solid var(--border)' : undefined }}>
                <p className="text-base font-semibold text-text-primary">{nameOf(id)}</p>
                {changes[id].map((line, j) => <p key={j} className="text-sm text-text-secondary">{line}</p>)}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-base text-text-secondary">השתנו רק שעות או הערות שאף טבח לא משובץ בהן.</p>
      )}

      <div className="space-y-2">
        <p id="publish-notify" className="text-base font-medium text-text-primary">התראה לטלפון</p>
        <div role="radiogroup" aria-labelledby="publish-notify" className="rounded-xl overflow-hidden" style={card}>
          {options.map((o, i) => (
            <button key={o.id} type="button" role="radio" aria-checked={choice === o.id} onClick={() => setChoice(o.id)}
              className="w-full min-h-[56px] px-4 flex items-center gap-3 text-right transition-colors duration-150 hover:bg-white/5"
              style={{ borderTop: i ? '1px solid var(--border)' : undefined }}>
              <span aria-hidden="true" className="w-5 h-5 rounded-full flex-shrink-0 flex items-center justify-center"
                style={{ border: `2px solid ${choice === o.id ? '#5ee3a8' : 'var(--text-3, rgba(255,255,255,0.45))'}` }}>
                {choice === o.id && <span className="w-2.5 h-2.5 rounded-full" style={{ background: '#5ee3a8' }} />}
              </span>
              <span className="flex-1 text-base text-text-primary">{o.label}</span>
              {o.id !== 'none' && <span className="text-base text-text-tertiary tabular-nums">{o.ids.length}</span>}
            </button>
          ))}
        </div>
        <p className="text-sm text-text-tertiary">טבח שלא הפעיל התראות יראה את השינוי כשייכנס לאפליקציה.</p>
      </div>

      <Button icon={Send} fullWidth onClick={() => onPublish(picked.ids)}>פרסום</Button>
    </div>
  );
}
