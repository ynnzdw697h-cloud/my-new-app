import { useState } from 'react';
import { Plane } from 'lucide-react';
import { Button, EmptyState, Sheet, SkeletonList } from '../ui';
import { UndoToast } from '../PrepCelebrations';
import { useFirestoreDoc } from '../../hooks/useFirestoreDoc';
import { useTenantId } from '../../context/TenantContext';
import { SCHEDULE_CHEFS, PUBLIC_DOCS, iso } from '../../data/schedule';
import { NOTICE_DAYS, STATUS, isLate, newRequest, rangeLabel, dayCount } from '../../utils/timeOff';
import { addTimeOff, updateTimeOff } from '../../utils/timeOffApi';
import { notifyTimeOff } from '../../utils/push';

const nameOf = id => SCHEDULE_CHEFS.find(c => c.id === id)?.displayName || id;
const card = { background: 'var(--bg-card-solid)', border: '1px solid var(--border)' };
const field = { background: 'var(--bg-inset)', border: '1px solid var(--border)' };
const inputClass = 'w-full min-h-[56px] px-4 rounded-2xl text-lg text-text-primary outline-none';
const byFrom = (a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0);

function StatusPill({ status }) {
  const s = STATUS[status] || STATUS.pending;
  return <span className="px-2.5 py-0.5 rounded-full text-sm font-semibold flex-shrink-0" style={{ color: s.color, border: `1px solid ${s.color}` }}>{s.text}</span>;
}

function useToast() {
  const [toast, setToast] = useState(null);
  const show = (text, undo) => {
    setToast({ id: Date.now(), text, undoable: !!undo, undo });
    setTimeout(() => setToast(t => (t && t.text === text ? null : t)), 5000);
  };
  const onUndo = () => { toast?.undo?.(); setToast(null); };
  return { toast, show, onUndo };
}

// ── Cook: "הסידור שלי" → "חופש" ──
export function TimeOffTab({ chefId }) {
  const tenantId = useTenantId();
  const [saved, , state] = useFirestoreDoc(PUBLIC_DOCS.timeOff(chefId), null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState(false);
  const { toast, show, onUndo } = useToast();
  const today = iso(new Date());

  if (!state.loaded) return <SkeletonList />;
  const all = saved?.requests || [];
  const current = all.filter(r => r.to >= today && r.status !== 'cancelled').sort(byFrom);
  const past = all.filter(r => r.to < today && r.status === 'approved').sort(byFrom).reverse().slice(0, 5);

  const run = async (task, text, undo) => {
    setError(false);
    try { await task(); if (text) show(text, undo); } catch (_) { setError(true); }
  };
  const send = form => run(() => addTimeOff(tenantId, chefId, newRequest(form)), 'הבקשה נשלחה למנהל').then(() => setAsking(false));
  const cancel = r => run(() => updateTimeOff(tenantId, chefId, r.id, { status: 'cancelled' }), `הבקשה ל-${rangeLabel(r)} בוטלה`,
    () => run(() => updateTimeOff(tenantId, chefId, r.id, { status: r.status })));

  return (
    <div className="space-y-4">
      <Button fullWidth icon={Plane} onClick={() => setAsking(true)}>בקשת חופש</Button>
      {error && <p className="text-base text-sem-danger">השמירה נכשלה. בדוק חיבור לאינטרנט ונסה שוב.</p>}

      {current.length === 0 ? (
        <EmptyState icon={Plane} title="אין בקשות חופש" description={`כדאי לבקש לפחות ${NOTICE_DAYS} ימים מראש.`} />
      ) : (
        <ul className="space-y-2">
          {current.map(r => (
            <li key={r.id} className="rounded-xl px-4 py-3 space-y-1" style={card}>
              <div className="flex items-center gap-3">
                <span className="flex-1 text-lg font-semibold text-text-primary tabular-nums">{rangeLabel(r)}</span>
                <StatusPill status={r.status} />
              </div>
              <p className="text-base text-text-secondary">
                <span className="tabular-nums">{dayCount(r)}</span> {dayCount(r) === 1 ? 'יום' : 'ימים'}{r.note && ` · ${r.note}`}
              </p>
              {r.message && <p className="text-base text-text-secondary">מהמנהל: {r.message}</p>}
              {(r.status === 'pending' || r.status === 'approved') && (
                <button type="button" onClick={() => cancel(r)} className="min-h-[44px] text-base text-text-tertiary hover:text-text-primary">ביטול הבקשה</button>
              )}
            </li>
          ))}
        </ul>
      )}

      {past.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-text-secondary px-1">חופשים קודמים</p>
          <ul className="rounded-xl overflow-hidden" style={card}>
            {past.map((r, i) => (
              <li key={r.id} className="px-4 min-h-[48px] flex items-center text-base text-text-secondary tabular-nums" style={{ borderTop: i ? '1px solid var(--border)' : undefined }}>{rangeLabel(r)}</li>
            ))}
          </ul>
        </div>
      )}

      <Sheet open={asking} onClose={() => setAsking(false)} title="בקשת חופש">
        {asking && <RequestForm today={today} onSend={send} />}
      </Sheet>
      <UndoToast toast={toast} onUndo={onUndo} />
    </div>
  );
}

function RequestForm({ today, onSend }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const ready = from && from >= today && (!to || to >= from);
  const late = from && isLate(from, today);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-2">
          <label htmlFor="off-from" className="text-label text-text-secondary block">מתאריך</label>
          <input id="off-from" type="date" min={today} value={from} onChange={e => { setFrom(e.target.value); if (!to || to < e.target.value) setTo(e.target.value); }}
            className={inputClass} style={field} />
        </div>
        <div className="space-y-2">
          <label htmlFor="off-to" className="text-label text-text-secondary block">עד תאריך</label>
          <input id="off-to" type="date" min={from || today} value={to} onChange={e => setTo(e.target.value)} className={inputClass} style={field} />
        </div>
      </div>
      {late && (
        <p className="text-base" style={{ color: '#F59E0B' }}>
          פחות מ-<span className="tabular-nums">{NOTICE_DAYS}</span> ימים מראש. אפשר לשלוח, והבקשה תסומן "באיחור".
        </p>
      )}
      <div className="space-y-2">
        <label htmlFor="off-note" className="text-label text-text-secondary block">סיבה (לא חובה)</label>
        <textarea id="off-note" rows={2} maxLength={200} value={note} onChange={e => setNote(e.target.value)} placeholder="למשל: חתונה של אח שלי"
          className="w-full px-4 py-3 rounded-2xl resize-none text-lg text-text-primary placeholder:text-text-tertiary outline-none" style={field} />
      </div>
      <Button fullWidth disabled={!ready || sending} onClick={async () => { setSending(true); await onSend({ from, to: to || from, note }); setSending(false); }}>
        {sending ? 'שולח…' : 'שליחת הבקשה'}
      </Button>
    </div>
  );
}

// ── Manager: "סידור עבודה" → "חופשים" ──
export function TimeOffAdmin({ timeOff, loaded }) {
  const tenantId = useTenantId();
  const [error, setError] = useState(false);
  const { toast, show, onUndo } = useToast();
  const today = iso(new Date());
  if (!loaded) return <SkeletonList />;

  const rows = Object.entries(timeOff).flatMap(([chefId, list]) => list.map(r => ({ ...r, chefId })));
  const pending = rows.filter(r => r.status === 'pending' && r.to >= today).sort(byFrom);
  const approved = rows.filter(r => r.status === 'approved' && r.to >= today).sort(byFrom);

  async function decide(r, approve, message) {
    setError(false);
    const patch = { status: approve ? 'approved' : 'declined', decidedAt: new Date().toISOString(), message: message.trim() };
    try {
      await updateTimeOff(tenantId, r.chefId, r.id, patch);
      notifyTimeOff(r.chefId, { ...r, ...patch }, approve);
      show(`${approve ? 'החופש אושר' : 'הבקשה נדחתה'}: ${nameOf(r.chefId)} ${rangeLabel(r)}`);
    } catch (_) { setError(true); }
  }

  return (
    <div className="space-y-5">
      {error && <p className="text-base text-sem-danger">השמירה נכשלה. בדוק חיבור לאינטרנט ונסה שוב.</p>}
      <section className="space-y-2">
        <h2 className="text-base font-semibold text-text-primary px-1">מחכות לאישור <span className="tabular-nums text-text-tertiary">{pending.length}</span></h2>
        {pending.length === 0
          ? <EmptyState compact icon={Plane} title="אין בקשות חדשות" />
          : <ul className="space-y-2">{pending.map(r => <PendingRow key={`${r.chefId}-${r.id}`} r={r} onDecide={decide} />)}</ul>}
      </section>
      {approved.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-text-primary px-1">חופשים מאושרים</h2>
          <ul className="rounded-xl overflow-hidden" style={card}>
            {approved.map((r, i) => (
              <li key={`${r.chefId}-${r.id}`} className="px-4 min-h-[56px] flex items-center gap-3" style={{ borderTop: i ? '1px solid var(--border)' : undefined }}>
                <span className="flex-1 text-lg text-text-primary">{nameOf(r.chefId)}</span>
                <span className="text-base text-text-secondary tabular-nums">{rangeLabel(r)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <UndoToast toast={toast} onUndo={onUndo} />
    </div>
  );
}

function PendingRow({ r, onDecide }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async approve => { setBusy(true); await onDecide(r, approve, message); setBusy(false); };
  return (
    <li className="rounded-xl px-4 py-4 space-y-3" style={card}>
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-lg font-semibold text-text-primary">{nameOf(r.chefId)}</span>
        <span className="text-lg text-text-primary tabular-nums">{rangeLabel(r)}</span>
        <span className="text-base text-text-tertiary"><span className="tabular-nums">{dayCount(r)}</span> {dayCount(r) === 1 ? 'יום' : 'ימים'}</span>
        {r.late && <span className="px-2.5 py-0.5 rounded-full text-sm font-semibold" style={{ color: '#F59E0B', border: '1px solid #F59E0B' }}>באיחור</span>}
      </div>
      {r.note && <p className="text-base text-text-secondary">{r.note}</p>}
      <input value={message} onChange={e => setMessage(e.target.value)} maxLength={120} placeholder="הודעה לטבח (לא חובה)" aria-label={`הודעה ל${nameOf(r.chefId)}`}
        className="w-full min-h-[48px] px-4 rounded-xl text-base text-text-primary placeholder:text-text-tertiary outline-none" style={field} />
      <div className="grid grid-cols-2 gap-2">
        <Button disabled={busy} onClick={() => go(true)} ariaLabel={`אישור החופש של ${nameOf(r.chefId)}`}>אישור</Button>
        <Button variant="secondary" disabled={busy} onClick={() => go(false)} ariaLabel={`דחיית החופש של ${nameOf(r.chefId)}`}>דחייה</Button>
      </div>
    </li>
  );
}
