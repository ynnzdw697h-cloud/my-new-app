import { Button } from '../ui';
import { SCHEDULE_CHEFS } from '../../data/schedule';
import { ruleText } from '../../utils/scheduleNotes';

const nameOf = id => SCHEDULE_CHEFS.find(c => c.id === id)?.displayName || id;
const CARD = { background: 'var(--bg-card-solid)', border: '1px solid var(--border)' };

// "מה הבנתי מההערות": every cook's note as written, with the rules read from it. Unticked rules are ignored.
export default function NotesReview({ review, confirmLabel, onToggle, onConfirm, onSkip }) {
  if (review.loading) return <p className="text-lg text-text-secondary" role="status">קורא את ההערות…</p>;
  if (review.error) {
    return (
      <div className="space-y-3">
        <p className="text-lg" style={{ color: '#F59E0B' }}>ההערות לא נקראו. אפשר לשבץ בלעדיהן, או לסגור ולנסות שוב.</p>
        <Button fullWidth onClick={onSkip}>שיבוץ בלי ההערות</Button>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {review.notes.map(note => {
        const rules = review.rules.map((r, i) => ({ r, i })).filter(x => x.r.chefId === note.chefId);
        const unclear = review.unclear.filter(u => u.chefId === note.chefId);
        return (
          <div key={note.chefId} className="rounded-xl px-4 py-4 space-y-2" style={CARD}>
            <div className="text-lg font-semibold text-text-primary">{nameOf(note.chefId)}</div>
            {note.weekNote && <p className="text-base text-text-secondary">כתב לשבוע: "{note.weekNote}"</p>}
            {note.managerNote && <p className="text-base text-text-secondary">הערה לשיבוץ: "{note.managerNote}"</p>}
            {rules.map(({ r, i }) => (
              <label key={i} className="flex items-center gap-3 min-h-[48px] text-lg text-text-primary">
                <input type="checkbox" className="w-6 h-6 flex-shrink-0" checked={!r.off} onChange={() => onToggle(i)} />
                {ruleText(r)}
              </label>
            ))}
            {unclear.map((u, i) => (
              <p key={i} className="text-base" style={{ color: '#F59E0B' }}>
                לא הצלחתי לתרגם{u.quote ? `: "${u.quote}"` : ' חלק מההערה'}. תחליט אתה.
              </p>
            ))}
            {!rules.length && !unclear.length && <p className="text-base text-text-tertiary">אין בהערה משהו שמשפיע על השיבוץ.</p>}
          </div>
        );
      })}
      <Button fullWidth onClick={onConfirm}>{confirmLabel}</Button>
    </div>
  );
}
