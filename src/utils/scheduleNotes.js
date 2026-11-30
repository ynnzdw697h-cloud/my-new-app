// The free-text notes of a week: what to send for reading, and how to show the rules that came back.
import { SCHEDULE_CHEFS, SCHEDULE_SHIFTS, SCHEDULE_STATION_INFO, DAY_LETTERS, fmtTime } from '../data/schedule';

// Cooks who submitted and have something written, theirs or the manager's
export function collectNotes(profiles, availability) {
  return SCHEDULE_CHEFS
    .filter(c => profiles[c.id] && profiles[c.id].inSchedule !== false && availability[c.id])
    .map(c => ({ chefId: c.id, weekNote: (availability[c.id].note || '').trim(), managerNote: (profiles[c.id].note || '').trim() }))
    .filter(n => n.weekNote || n.managerNote);
}

const same = (a, b) => !!b && a.weekNote === b.weekNote && a.managerNote === b.managerNote;

// stored: { notes, rules, unclear } saved with the week's draft after the manager approved
export const notesChanged = (notes, stored) => notes.some(n => !same(n, stored?.notes?.find(s => s.chefId === n.chefId)));

// Approved rules that still count: switched on, and the note they came from was not edited since
export function activeRules(notes, stored) {
  const fresh = new Set(notes.filter(n => same(n, stored?.notes?.find(s => s.chefId === n.chefId))).map(n => n.chefId));
  return (stored?.rules || []).filter(r => !r.off && fresh.has(r.chefId));
}

export const ruleId = r => [r.chefId, r.type, r.days.join(''), r.shifts.join(''), r.time, r.station].join('|');

export function ruleText(r) {
  const shift = r.shifts.length === 1 ? SCHEDULE_SHIFTS.find(s => s.id === r.shifts[0]).short : '';
  const days = r.days.length ? r.days.map(d => DAY_LETTERS[d]).join(', ') : 'כל הימים';
  const when = `${shift ? `${shift}, ` : ''}${days}`;
  const station = SCHEDULE_STATION_INFO[r.station]?.name;
  switch (r.type) {
    case 'arrive': return `מגיע מ-${fmtTime(r.time)} (${when})`;
    case 'leave':  return `מסיים ב-${fmtTime(r.time)} (${when})`;
    case 'block':  return `לא יכול (${when})`;
    case 'prefer': return `מעדיף לעבוד (${when})`;
    case 'avoid':  return `מעדיף לא לעבוד (${when})`;
    case 'station': return `עדיף ב${station}`;
    default: return `פחות ב${station}`;
  }
}
