import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Wand2, CheckCheck, X, AlertTriangle, Send, Eraser, Clock, MessageSquare, ChevronDown, Plus } from 'lucide-react';
import { Button, Sheet, SkeletonList } from '../ui';
import { UndoToast } from '../PrepCelebrations';
import { useFirestoreDoc } from '../../hooks/useFirestoreDoc';
import {
  SCHEDULE_CHEFS, SCHEDULE_SHIFTS, SCHEDULE_STATIONS, SCHEDULE_STATION_INFO, DAY_NAMES, AVAIL, ADMIN_DOCS, PUBLIC_DOCS,
  weekDays, weekLabel, shortDate, iso, shiftKey, shiftStart, slotStart, defaultStart, fmtTime, STATION_STARTS, OPTIONAL_STATIONS, DAY_LETTERS,
} from '../../data/schedule';
import { allSlots, autoAssign, blockReason, availabilityOf, countFor, scheduleWarnings, publishedSlots, publishedDetails, applyRules, withNoteDetails } from '../../utils/scheduler';
import { collectNotes, notesChanged, activeRules, ruleId } from '../../utils/scheduleNotes';
import { readNotes } from '../../utils/scheduleNotesApi';
import NotesReview from './NotesReview';
import { SubmissionDetail } from './Submissions';
import { StationDot } from './parts';

const TOAST_MS = 5000;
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
export default function ScheduleBoard({ week, template, profiles, availability, availabilityLoaded }) {
  const [draft, setDraft, draftState] = useFirestoreDoc(ADMIN_DOCS.draft(week), { assignments: {} }, 'admin');
  const [published, setPublished, publishedState] = useFirestoreDoc(PUBLIC_DOCS.published(week), null);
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
  const ctx = useMemo(() => ({ profiles, availability, assignments, rules, times }), [profiles, availability, assignments, rules, times]);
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
    const { assignments: next, filled, unfilled } = autoAssign({ template, assignments: current, profiles: inSchedule, availability, rules: useRules, times });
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
  function clearAll() {
    const n = Object.keys(assignments).length;
    change({}, `הלוח נוקה (${n} משבצות)`, { autoRan: false });
  }
  function clearAuto() {
    const next = Object.fromEntries(Object.entries(assignments).filter(([, a]) => !a?.auto));
    change(next, `${autoCount} הצעות נמחקו`, { autoRan: false });
  }

  const warnings = useMemo(() => scheduleWarnings({ template, assignments, profiles, availability, rules, times, chefName: nameOf }), [template, assignments, profiles, availability, rules, times]);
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
  function publish() {
    const before = published;
    setPublished({ week, slots: toPublish, details: detailsToPublish, times, dayNotes, publishedAt: new Date().toISOString() });
    const n = Object.keys(toPublish).length;
    showToast(`${before ? 'הסידור עודכן' : 'הסידור פורסם'}: ${n} משמרות${emptyCount ? `, ${emptyCount} ריקות` : ''}`, () => setPublished(before));
  }

  if (!draftState.loaded || !availabilityLoaded || !publishedState.loaded) return <SkeletonList />;
  if (!slots.length) return <p className="text-base text-text-secondary">אין משבצות. קבע בלשונית כוח אדם כמה טבחים צריך בכל משמרת.</p>;

  const days = weekDays(week);
  const openSlotObj = openKey ? slots.find(sl => sl.key === openKey) : null;
  const submitted = SCHEDULE_CHEFS.filter(c => availability[c.id]).length;
  const slotFor = (slot, compact) => (
    <Slot key={slot.key} slot={slot} missing={!!draft?.autoRan && !assignments[slot.key] && isRequired(slot)} a={assignments[slot.key]} start={slotStart(times, slot.day, slot.shift, slot.station)} selected={dragging} ctx={ctx} compact={compact} onTap={() => setOpenKey(slot.key)}
      onDragStart={e => dragStart(e, assignments[slot.key].chefId, slot.key)} onDragEnd={dragEnd} onDrop={() => drop(slot)} />
  );

  // On a computer the actions sit beside the table, on a phone above the days
  const actions = (
    <div className={wide ? 'flex flex-col gap-2 items-stretch' : 'flex flex-wrap gap-2'}>
      <Button variant="secondary" size="sm" icon={Wand2} onClick={runAuto}>שיבוץ אוטומטי</Button>
      {autoCount > 0 && <Button variant="secondary" size="sm" icon={CheckCheck} onClick={approveAll}>אישור {autoCount} הצעות</Button>}
      {autoCount > 0 && <Button variant="ghost" size="sm" icon={X} onClick={clearAuto}>מחיקת הצעות</Button>}
      {stored && notes.length > 0 && <Button variant="ghost" size="sm" icon={MessageSquare} onClick={() => setReview({ mode: 'edit', ...stored })}>כללים מההערות</Button>}
      {Object.keys(assignments).length > 0 && <Button variant="ghost" size="sm" icon={Eraser} onClick={clearAll}>ניקוי הלוח</Button>}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Cooks: shifts so far, across the full width. On a computer, drag a name onto a slot. */}
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          {SCHEDULE_CHEFS.map(c => {
            const sent = !!availability[c.id];
            return (
              <button
                type="button"
                key={c.id}
                onClick={() => setCookId(c.id)}
                draggable
                onDragStart={e => dragStart(e, c.id)}
                onDragEnd={dragEnd}
                className="min-h-[48px] px-3 rounded-xl flex items-center gap-2 text-base font-semibold cursor-pointer"
                style={{ background: 'var(--bg-card-solid)', color: sent ? '#fff' : 'var(--text-2)', border: '1px solid var(--border)' }}
              >
                {c.displayName}
                <span className="tabular-nums font-medium" style={{ opacity: 0.7 }}>
                  {sent ? `${countFor(assignments, c.id)}/${profiles[c.id]?.max ?? 6}` : 'לא הגיש'}
                </span>
                {availability[c.id]?.note && <MessageSquare size={15} strokeWidth={2} aria-label="יש הערה" style={{ color: '#F59E0B' }} />}
              </button>
            );
          })}
        </div>
        <p className="text-base text-text-secondary">
          לוחצים על שם כדי לראות מה הוגש. לוחצים על משבצת ובוחרים טבח מהרשימה (במחשב אפשר גם לגרור). הגישו <span className="tabular-nums">{submitted}</span> מתוך <span className="tabular-nums">{SCHEDULE_CHEFS.length}</span>.
        </p>
      </div>

      {!wide && actions}

      {wide ? (
        <div className="grid gap-4 items-start" style={{ gridTemplateColumns: 'minmax(0,1fr) 300px' }}>
          <WeekGrid days={days} slots={slots} assignments={assignments} dayNotes={dayNotes} onDayNote={setNoteDay} times={times} onTime={setTimeKey} renderSlot={slot => slotFor(slot, true)} />
          <div className="space-y-4">
            {actions}
            {/* Checks */}
            <div className="rounded-xl px-5 py-4 space-y-2" style={{ background: 'var(--bg-card-solid)', border: '1px solid var(--border)' }}>
              <div className="text-h3 text-text-primary">בדיקות</div>
              <p className="text-base text-text-secondary">
                {emptyCount ? <><span className="tabular-nums">{emptyCount}</span> משבצות עוד ריקות.</> : 'כל המשבצות מלאות.'}
              </p>
              {marked.length > 0 && (
                <p className="text-base" style={{ color: '#F87171' }}>חסרות <span className="tabular-nums">{marked.length}</span>: {marked.map(missingName).join(', ')}.</p>
              )}
              {stored && notesChanged(notes, stored) && <p className="text-base" style={{ color: '#F59E0B' }}>יש הערות שהשתנו מאז האישור. "שיבוץ אוטומטי" יקרא אותן.</p>}
              {problems.length === 0
                ? <p className="text-base" style={{ color: '#5ee3a8' }}>אין בעיות בשיבוץ.</p>
                : problems.map((w, i) => (
                    <p key={i} className="flex items-start gap-2 text-base" style={{ color: w.level === 'error' ? '#F87171' : '#F59E0B' }}>
                      <AlertTriangle size={18} strokeWidth={1.75} className="flex-shrink-0 mt-1" />{w.text}
                    </p>
                  ))}
            </div>


            {/* Publish */}
            <div className="rounded-xl px-5 py-4 space-y-3" style={{ background: 'var(--bg-card-solid)', border: '1px solid var(--border)' }}>
              <div className="flex items-center justify-between gap-3">
                <span className="text-h3 text-text-primary">פרסום לטבחים</span>
                {!published ? <span className="text-base" style={{ color: '#F59E0B' }}>עוד לא פורסם</span>
                  : changedSincePublish ? <span className="text-base" style={{ color: '#F59E0B' }}>יש שינויים שלא פורסמו</span>
                  : <span className="text-base" style={{ color: '#5ee3a8' }}>פורסם</span>}
              </div>
              {published && <p className="text-base text-text-secondary">פורסם לאחרונה: <span className="tabular-nums">{stamp(published.publishedAt)}</span></p>}
              {autoCount > 0
                ? <p className="text-base text-text-secondary">קודם צריך לאשר או למחוק את <span className="tabular-nums">{autoCount}</span> ההצעות האוטומטיות.</p>
                : <p className="text-base text-text-secondary">אחרי הפרסום כל טבח רואה את המשמרות שלו במסך הבית.</p>}
              <Button fullWidth icon={Send} onClick={publish} disabled={autoCount > 0 || !Object.keys(toPublish).length || (published && !changedSincePublish) || !!publishedState.error}>
                {published ? 'עדכון הסידור' : 'פרסום הסידור'}
              </Button>
              {publishedState.error && <p className="text-base text-sem-danger">הפרסום נכשל. בדוק חיבור לאינטרנט ונסה שוב.</p>}
            </div>
          </div>
        </div>
      ) : (
        <>
        {/* Days */}
        {days.map((isoDay, d) => (
          <div key={isoDay} className="rounded-xl px-4 py-4 space-y-3" style={{ background: 'var(--bg-card-solid)', border: '1px solid var(--border)' }}>
            <div className="text-h3 text-text-primary">{DAY_NAMES[d]} <span className="text-base font-normal text-text-tertiary tabular-nums">{shortDate(isoDay)}</span></div>
            <DayNoteButton day={d} text={dayNotes[d]} onTap={setNoteDay} />
            {SCHEDULE_SHIFTS.map(sh => {
              const shiftSlots = slots.filter(s => s.day === d && s.shift === sh.id && s.station !== 'trainee');
              if (!shiftSlots.length) return null;
              return (
                <div key={sh.id} className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-base text-text-secondary">{sh.name}</span>
                    <TimeChip day={d} shift={sh.id} times={times} onTap={setTimeKey} />
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {shiftSlots.map(slot => slotFor(slot, false))}
                  </div>
                </div>
              );
            })}
            {slots.some(s => s.day === d && s.station === 'trainee') && (
              <TraineeFold count={slots.filter(s => s.day === d && s.station === 'trainee' && assignments[s.key]).length}>
                {SCHEDULE_SHIFTS.map(sh => {
                  const trainees = slots.filter(s => s.day === d && s.shift === sh.id && s.station === 'trainee');
                  if (!trainees.length) return null;
                  return (
                    <div key={sh.id} className="space-y-2">
                      <span className="text-base text-text-secondary">{sh.name}</span>
                      <div className="grid grid-cols-4 gap-2">{trainees.map(s => slotFor(s, false))}</div>
                    </div>
                  );
                })}
              </TraineeFold>
            )}
          </div>
        ))}

        {/* Checks */}
        <div className="rounded-xl px-5 py-4 space-y-2" style={{ background: 'var(--bg-card-solid)', border: '1px solid var(--border)' }}>
          <div className="text-h3 text-text-primary">בדיקות</div>
          <p className="text-base text-text-secondary">
            {emptyCount ? <><span className="tabular-nums">{emptyCount}</span> משבצות עוד ריקות.</> : 'כל המשבצות מלאות.'}
          </p>
          {marked.length > 0 && (
            <p className="text-base" style={{ color: '#F87171' }}>חסרות <span className="tabular-nums">{marked.length}</span>: {marked.map(missingName).join(', ')}.</p>
          )}
          {stored && notesChanged(notes, stored) && <p className="text-base" style={{ color: '#F59E0B' }}>יש הערות שהשתנו מאז האישור. "שיבוץ אוטומטי" יקרא אותן.</p>}
          {problems.length === 0
            ? <p className="text-base" style={{ color: '#5ee3a8' }}>אין בעיות בשיבוץ.</p>
            : problems.map((w, i) => (
                <p key={i} className="flex items-start gap-2 text-base" style={{ color: w.level === 'error' ? '#F87171' : '#F59E0B' }}>
                  <AlertTriangle size={18} strokeWidth={1.75} className="flex-shrink-0 mt-1" />{w.text}
                </p>
              ))}
        </div>


        {/* Publish */}
        <div className="rounded-xl px-5 py-4 space-y-3" style={{ background: 'var(--bg-card-solid)', border: '1px solid var(--border)' }}>
          <div className="flex items-center justify-between gap-3">
            <span className="text-h3 text-text-primary">פרסום לטבחים</span>
            {!published ? <span className="text-base" style={{ color: '#F59E0B' }}>עוד לא פורסם</span>
              : changedSincePublish ? <span className="text-base" style={{ color: '#F59E0B' }}>יש שינויים שלא פורסמו</span>
              : <span className="text-base" style={{ color: '#5ee3a8' }}>פורסם</span>}
          </div>
          {published && <p className="text-base text-text-secondary">פורסם לאחרונה: <span className="tabular-nums">{stamp(published.publishedAt)}</span></p>}
          {autoCount > 0
            ? <p className="text-base text-text-secondary">קודם צריך לאשר או למחוק את <span className="tabular-nums">{autoCount}</span> ההצעות האוטומטיות.</p>
            : <p className="text-base text-text-secondary">אחרי הפרסום כל טבח רואה את המשמרות שלו במסך הבית.</p>}
          <Button fullWidth icon={Send} onClick={publish} disabled={autoCount > 0 || !Object.keys(toPublish).length || (published && !changedSincePublish) || !!publishedState.error}>
            {published ? 'עדכון הסידור' : 'פרסום הסידור'}
          </Button>
          {publishedState.error && <p className="text-base text-sem-danger">הפרסום נכשל. בדוק חיבור לאינטרנט ונסה שוב.</p>}
        </div>
        </>
      )}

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
      <UndoToast toast={toast} onUndo={handleUndo} />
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

function Slot({ slot, missing, a, start, selected, ctx, compact, onTap, onDragStart, onDragEnd, onDrop }) {
  const info = SCHEDULE_STATION_INFO[slot.station];
  let style = { background: 'var(--bg-inset)', border: '1px dashed var(--border-strong, rgba(255,255,255,0.18))', color: 'var(--text-dis)' };
  if (missing) style = { background: 'rgba(248,113,113,0.14)', border: '2px solid #F87171', color: '#F87171' };
  if (a) style = a.auto
    ? { background: 'rgba(245,158,11,0.10)', border: '1.5px dashed #F59E0B', color: '#fff' }
    : { background: 'var(--bg-elevated, #272727)', border: '1px solid var(--border-strong, rgba(255,255,255,0.18))', color: '#fff' };

  let dim = false;
  if (selected) {
    if (a?.chefId === selected) style = { ...style, outline: '2px solid #fff', outlineOffset: 1 };
    else if (blockReason(selected, slot, ctx)) dim = true;
    else {
      const pref = availabilityOf(selected, slot, ctx) === AVAIL.PREFER;
      style = pref
        ? { background: '#10B981', border: '1.5px solid #10B981', color: '#0b2a1e' }
        : { background: 'rgba(16,185,129,0.10)', border: '1.5px solid rgba(16,185,129,0.5)', color: a ? '#fff' : '#7fd3a3' };
    }
  }

  const who = a ? (compact ? nameOf(a.chefId).split(' ')[0] : nameOf(a.chefId)) : missing ? 'חסר' : 'ריק';
  return (
    <button
      type="button"
      onClick={onTap}
      draggable={!!a}
      onDragStart={a ? onDragStart : undefined}
      onDragEnd={onDragEnd}
      onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
      onDrop={e => { e.preventDefault(); onDrop(); }}
      title={[a?.time && a.time !== start ? `הגעה ${fmtTime(a.time)}` : '', a?.note, a?.reason].filter(Boolean).join(' · ') || undefined}
      aria-label={`${info.name}: ${a ? nameOf(a.chefId) : missing ? 'חסר' : 'ריק'}${a?.auto ? ' (הצעה)' : ''}`}
      className={`${compact ? 'min-h-[40px] w-full' : 'min-h-[60px]'} px-1 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-opacity duration-150 min-w-0`}
      style={{ ...style, opacity: dim ? 0.35 : 1 }}
    >
      {!compact && <span className="flex items-center gap-1 text-xs whitespace-nowrap" style={{ opacity: 0.85 }}><StationDot station={slot.station} size={8} />{info.name.replace('פס ', '')}</span>}
      <span className="text-base font-semibold truncate max-w-full">{who}</span>
      {a && (a.time || a.note) && (
        <span className="flex items-center gap-1 text-xs font-semibold max-w-full min-w-0" style={{ color: '#F59E0B' }}>
          {a.time && <span className="tabular-nums">{fmtTime(a.time)}</span>}
          {a.note && (compact || a.time ? <MessageSquare size={11} strokeWidth={2} className="flex-shrink-0" /> : <span className="truncate font-medium">{a.note}</span>)}
        </span>
      )}
    </button>
  );
}

// "6.12 14:30"
function stamp(isoTime) {
  const t = new Date(isoTime);
  return `${t.getDate()}.${t.getMonth() + 1} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
}

// The whole week in one table: days across, each shift's stations down the side.
function WeekGrid({ days, slots, assignments, dayNotes, onDayNote, times, onTime, renderSlot }) {
  const cols = { gridTemplateColumns: '92px repeat(7, minmax(0, 1fr))' };
  const todayIso = iso(new Date());
  return (
    <div className="rounded-xl p-3 space-y-1" style={{ background: 'var(--bg-card-solid)', border: '1px solid var(--border)' }}>
      <div className="grid gap-1.5 items-end" style={cols}>
        <div />
        {days.map((isoDay, d) => (
          <div key={isoDay} className="text-center pb-1">
            <div className="text-base font-semibold" style={{ color: isoDay === todayIso ? '#5ee3a8' : undefined }}>{DAY_NAMES[d]}</div>
            <div className="text-sm text-text-tertiary tabular-nums">{shortDate(isoDay)}</div>
            <DayNoteButton day={d} text={dayNotes[d]} onTap={onDayNote} compact />
          </div>
        ))}
      </div>
      {SCHEDULE_SHIFTS.map(sh => {
        const stations = SCHEDULE_STATIONS.filter(st => st !== 'trainee' && slots.some(s => s.shift === sh.id && s.station === st));
        if (!stations.length) return null;
        return (
          <div key={sh.id} className="space-y-1 pt-2" style={{ borderTop: '1px solid var(--border)' }}>
            <div className="grid gap-1.5 items-center" style={cols}>
              <div className="text-base font-medium text-text-secondary">{sh.name}</div>
              {days.map((isoDay, d) => <TimeChip key={isoDay} day={d} shift={sh.id} times={times} onTap={onTime} compact />)}
            </div>
            {stations.map(st => (
              <div key={st} className="grid gap-1.5" style={cols}>
                <div className="flex items-center gap-1.5 text-sm text-text-secondary min-w-0">
                  <StationDot station={st} size={8} /><span className="truncate">{SCHEDULE_STATION_INFO[st].name}</span>
                  {STATION_STARTS[`${sh.id}-${st}`] && <span className="tabular-nums text-text-tertiary">{fmtTime(STATION_STARTS[`${sh.id}-${st}`])}</span>}
                </div>
                {days.map((isoDay, d) => {
                  const cell = slots.filter(s => s.day === d && s.shift === sh.id && s.station === st);
                  return (
                    <div key={isoDay} className="flex flex-col gap-1 min-w-0">
                      {cell.length ? cell.map(renderSlot) : <div className="min-h-[40px] rounded-xl" style={{ background: 'rgba(255,255,255,0.02)' }} />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        );
      })}
      {slots.some(s => s.station === 'trainee') && (
        <TraineeFold count={slots.filter(s => s.station === 'trainee' && assignments[s.key]).length}>
          {SCHEDULE_SHIFTS.map(sh => {
            if (!slots.some(s => s.shift === sh.id && s.station === 'trainee')) return null;
            return (
              <div key={sh.id} className="grid gap-1.5" style={cols}>
                <div className="flex items-center gap-1.5 text-sm text-text-secondary min-w-0">
                  <StationDot station="trainee" size={8} /><span className="truncate">{sh.name}</span>
                </div>
                {days.map((isoDay, d) => (
                  <div key={isoDay} className="flex flex-col gap-1 min-w-0">
                    {slots.filter(s => s.day === d && s.shift === sh.id && s.station === 'trainee').map(renderSlot)}
                  </div>
                ))}
              </div>
            );
          })}
        </TraineeFold>
      )}
    </div>
  );
}

// Trainee slots sit at the end, closed until tapped; the title says how many are placed.
function TraineeFold({ count, children }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-2 pt-1" style={{ borderTop: '1px solid var(--border)' }}>
      <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open}
        className="w-full min-h-[48px] flex items-center justify-between gap-2 text-base text-text-secondary">
        <span>{SCHEDULE_STATION_INFO.trainee.name}{count > 0 && <span className="tabular-nums"> ({count})</span>}</span>
        <ChevronDown size={20} strokeWidth={1.75} className="transition-transform duration-150" style={{ transform: open ? 'rotate(180deg)' : 'none' }} />
      </button>
      {open && children}
    </div>
  );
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
