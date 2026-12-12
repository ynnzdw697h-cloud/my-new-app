import { weekDays, iso, shortDate } from '../data/schedule';
import { addDays } from '../data/shifts';

// Time off: a cook asks for a range of days, a manager approves or declines.
// Approved days block that cook on the board and in auto-assign.

export const NOTICE_DAYS = 7; // asked later than this is still allowed, marked "באיחור"

export const isLate = (from, today = iso(new Date())) => from < addDays(today, NOTICE_DAYS);

export function newRequest({ from, to, note }, now = new Date()) {
  return {
    id: String(now.getTime()),
    from, to: to < from ? from : to,
    note: (note || '').trim(),
    status: 'pending',
    late: isLate(from, iso(now)),
    createdAt: now.toISOString(),
  };
}

// "6.12" or "6.12 עד 9.12" (words, not a dash: a dash between dates flips in Hebrew text)
export const rangeLabel = r => (r.from === r.to ? shortDate(r.from) : `${shortDate(r.from)} עד ${shortDate(r.to)}`);

// Days in the range (a long trip still costs only a few dozen strings)
export const dayCount = r => {
  let n = 0; for (let d = r.from; d <= r.to && n < 400; d = addDays(d, 1)) n += 1;
  return n;
};

// { chefId: Set(day index 0-6) } of approved time off in this week
export function offDaysOf(timeOff, week) {
  const days = weekDays(week);
  const out = {};
  Object.entries(timeOff || {}).forEach(([id, requests]) => {
    (requests || []).filter(r => r.status === 'approved').forEach(r => {
      days.forEach((d, i) => { if (d >= r.from && d <= r.to) (out[id] = out[id] || new Set()).add(i); });
    });
  });
  return out;
}

export const STATUS = {
  pending:   { text: 'ממתין לאישור', color: '#F59E0B' },
  approved:  { text: 'אושר', color: '#5ee3a8' },
  declined:  { text: 'נדחה', color: '#F87171' },
  cancelled: { text: 'בוטל', color: 'rgba(255,255,255,0.45)' },
};
