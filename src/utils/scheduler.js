// Weekly schedule logic: which cook may take which slot, auto-assign, and warnings.
// Pure functions, no Firestore. Used by the board for highlighting, manual placement and auto-fill.
import { SCHEDULE_SHIFTS, SCHEDULE_STATIONS, SCHEDULE_STATION_INFO, OPTIONAL_STATIONS, STATION_STARTS, slotKey, parseSlotKey, shiftKey, slotStart, fmtTime, AVAIL, DAY_LETTERS } from '../data/schedule';

export const SENIOR_LEVEL = 7;

// All slots the template asks for, in board order.
export function allSlots(template) {
  const out = [];
  template.days.forEach((day, d) => {
    SCHEDULE_SHIFTS.forEach(({ id: shift }) => {
      SCHEDULE_STATIONS.forEach(station => {
        const n = Number(day?.[shift]?.[station] || 0);
        for (let i = 0; i < n; i++) out.push({ key: slotKey(d, shift, station, i), day: d, shift, station });
      });
    });
  });
  return out;
}

// assignments: { [slotKey]: { chefId, auto?, reason? } }
export function countFor(assignments, chefId) {
  return Object.values(assignments).filter(a => a?.chefId === chefId).length;
}

// ── Rules read from the free-text notes ──
// { chefId, type, days: [] = every day, shifts: [] = both, time: 'HH:MM', station }
export function rulesFor(rules, chefId, slot, type) {
  return (rules || []).filter(r => r.chefId === chefId && r.type === type
    && (!r.days?.length || r.days.includes(slot.day))
    && (!r.shifts?.length || r.shifts.includes(slot.shift)));
}
// The later time the cook can arrive at this slot, or null when they are on time
export function lateArrival(chefId, slot, rules, times) {
  const start = slotStart(times, slot.day, slot.shift, slot.station);
  const late = rulesFor(rules, chefId, slot, 'arrive').map(r => r.time).filter(t => t > start).sort();
  return late.length ? late[late.length - 1] : null;
}
const leaveAt = (chefId, slot, rules) => rulesFor(rules, chefId, slot, 'leave').map(r => r.time).sort()[0] || null;

/**
 * The assignment with arrival time / finishing note taken from the rules.
 * What a manager typed (time, note, manualTime, manualNote) is never replaced.
 */
export function withNoteDetails(a, slot, rules, times) {
  const next = { ...a };
  if (next.timeFromNote) { delete next.time; delete next.timeFromNote; }
  if (next.noteFromNote) { delete next.note; delete next.noteFromNote; }
  const late = lateArrival(a.chefId, slot, rules, times);
  if (late && !next.time && !next.manualTime) { next.time = late; next.timeFromNote = true; }
  const leave = leaveAt(a.chefId, slot, rules);
  if (leave && !next.note && !next.manualNote) { next.note = `מסיים ב-${fmtTime(leave)}`; next.noteFromNote = true; }
  return next;
}
export function applyRules(assignments, slots, rules, times) {
  const out = { ...assignments };
  for (const slot of slots) if (out[slot.key]) out[slot.key] = withNoteDetails(out[slot.key], slot, rules, times);
  return out;
}

function cookShifts(assignments, chefId, ignoreKey) {
  const set = new Set();
  for (const [k, a] of Object.entries(assignments)) {
    if (k === ignoreKey || a?.chefId !== chefId) continue;
    const { day, shift } = parseSlotKey(k);
    set.add(shiftKey(day, shift));
  }
  return set;
}

/**
 * Why `chefId` can't take `slot` (null = allowed).
 * ctx: { profiles: {chefId: profile}, availability: {chefId: {shifts}}, assignments }
 */
export function blockReason(chefId, slot, ctx, ignoreKey = slot.key) {
  const profile = ctx.profiles[chefId];
  if (!profile || profile.inSchedule === false) return 'לא בסידור';
  if (!(profile.ratings?.[slot.station] > 0)) return 'לא עובד בפס הזה';
  if (ctx.offDays?.[chefId]?.has(slot.day)) return 'בחופש';
  const avail = ctx.availability[chefId];
  if (!avail) return 'לא הגיש משמרות';
  if (!(avail.shifts?.[shiftKey(slot.day, slot.shift)] > 0)) return 'סימן שלא יכול';
  if (rulesFor(ctx.rules, chefId, slot, 'block').length) return 'לפי ההערה: לא יכול';
  // A station with its own arrival time (evening checker) cannot start later
  const late = STATION_STARTS[`${slot.shift}-${slot.station}`] && lateArrival(chefId, slot, ctx.rules, ctx.times);
  if (late) return `לפי ההערה: מגיע רק ב-${fmtTime(late)}`;
  const mine = cookShifts(ctx.assignments, chefId, ignoreKey);
  if (mine.has(shiftKey(slot.day, slot.shift))) return 'כבר משובץ במשמרת הזו';
  const max = Number(profile.max ?? 6);
  if (mine.size >= max) return `הגיע למקסימום (${max})`;
  return null;
}

export function availabilityOf(chefId, slot, ctx) {
  return ctx.availability[chefId]?.shifts?.[shiftKey(slot.day, slot.shift)] || AVAIL.NO;
}

const isWeekend = day => day >= 5;

// Score of a cook for a slot (higher = better).
function score(chefId, slot, ctx) {
  const p = ctx.profiles[chefId];
  const count = countFor(ctx.assignments, chefId);
  let s = p.ratings[slot.station];
  if (availabilityOf(chefId, slot, ctx) === AVAIL.PREFER) s += 3;
  if (count < Number(p.min || 0)) s += 2;
  s -= count * 1.5;
  // How many shifts the cook asked for this week
  const wanted = Number(ctx.availability[chefId]?.wanted || 0);
  if (wanted) s += count < wanted ? 2 : -5;
  const has = type => rulesFor(ctx.rules, chefId, slot, type);
  if (has('prefer').length) s += 3;
  if (has('avoid').length) s -= 3;
  if (has('station').some(r => r.station === slot.station)) s += 3;
  if (has('avoid_station').some(r => r.station === slot.station)) s -= 3;
  if (isWeekend(slot.day)) {
    const weekends = Object.entries(ctx.assignments).filter(([k, a]) => a?.chefId === chefId && isWeekend(parseSlotKey(k).day)).length;
    s -= weekends * 1.5;
  }
  return s;
}

function reasonFor(chefId, slot, ctx) {
  const p = ctx.profiles[chefId];
  const parts = [`רמה ${p.ratings[slot.station]}`];
  if (availabilityOf(chefId, slot, ctx) === AVAIL.PREFER) parts.push('ביקש להעדיף');
  parts.push(`${countFor(ctx.assignments, chefId)}/${p.max ?? 6} משמרות`);
  const late = lateArrival(chefId, slot, ctx.rules, ctx.times);
  if (late) parts.push(`לפי ההערה מגיע ב-${fmtTime(late)}`);
  return parts.join(' · ');
}

/**
 * Fill empty slots. Existing assignments (manual or earlier) are kept as they are.
 * Returns { assignments, filled: number, unfilled: slot[] }.
 */
export function autoAssign({ template, assignments, profiles, availability, rules = [], times = {}, offDays = {} }) {
  const result = { ...assignments };
  const ctx = { profiles, availability, assignments: result, rules, times, offDays };
  const chefIds = Object.keys(profiles);
  let empty = allSlots(template).filter(s => !result[s.key]);
  const unfilled = [];
  let filled = 0;

  const candidates = slot => chefIds.filter(id => !blockReason(id, slot, ctx));
  while (empty.length) {
    // Hardest slot first: the one with the fewest possible cooks
    empty.sort((a, b) => candidates(a).length - candidates(b).length);
    const slot = empty.shift();
    const list = candidates(slot);
    if (!list.length) { unfilled.push(slot); continue; }
    // Cooks who can arrive on time come first
    const late = id => (lateArrival(id, slot, rules, times) ? 1 : 0);
    list.sort((a, b) => late(a) - late(b) || score(b, slot, ctx) - score(a, slot, ctx) || a.localeCompare(b));
    const chefId = list[0];
    result[slot.key] = { chefId, auto: true, reason: '' };
    result[slot.key].reason = reasonFor(chefId, slot, ctx);
    result[slot.key] = withNoteDetails(result[slot.key], slot, rules, times);
    filled++;
  }
  return { assignments: result, filled, unfilled };
}

/**
 * Warnings for the current board (manual or auto). Each: { level: 'error'|'warn', text, key? }
 */
export function scheduleWarnings({ template, assignments, profiles, availability, rules = [], times = {}, offDays = {}, chefName = id => id }) {
  const out = [];
  const slots = allSlots(template);
  const ctx = { profiles, availability, assignments, rules, times, offDays };
  const label = (d, shift) => `יום ${DAY_LETTERS[d]} ${SCHEDULE_SHIFTS.find(s => s.id === shift).name}`;

  for (const slot of slots) {
    const a = assignments[slot.key];
    if (!a && OPTIONAL_STATIONS.includes(slot.station)) continue;
    if (!a) { out.push({ level: 'warn', key: slot.key, text: `${label(slot.day, slot.shift)}, ${SCHEDULE_STATION_INFO[slot.station]?.name}: לא משובץ` }); continue; }
    const why = blockReason(a.chefId, slot, ctx);
    if (why) out.push({ level: 'error', key: slot.key, text: `${chefName(a.chefId)} ב${label(slot.day, slot.shift)}: ${why}` });
  }
  // Each shift with people needs at least one senior cook
  for (let d = 0; d < 7; d++) {
    for (const { id: shift } of SCHEDULE_SHIFTS) {
      const here = slots.filter(s => s.day === d && s.shift === shift && assignments[s.key]);
      if (!here.length) continue;
      const hasSenior = here.some(s => {
        const p = profiles[assignments[s.key].chefId];
        return p && (p.senior || p.ratings?.[s.station] >= SENIOR_LEVEL);
      });
      if (!hasSenior) out.push({ level: 'warn', text: `${label(d, shift)}: אין טבח בכיר (רמה ${SENIOR_LEVEL}+)` });
    }
  }
  // A station where everyone arrives late: the same station of the earlier shift has to stay longer
  for (let d = 0; d < 7; d++) {
    for (const { id: shift, short } of SCHEDULE_SHIFTS) {
      for (const station of SCHEDULE_STATIONS) {
        if (OPTIONAL_STATIONS.includes(station)) continue;
        const here = slots.filter(s => s.day === d && s.shift === shift && s.station === station && assignments[s.key]);
        const start = slotStart(times, d, shift, station);
        if (!here.length || !here.every(s => assignments[s.key].time > start)) continue;
        const at = here.map(s => assignments[s.key].time).sort()[0];
        const name = SCHEDULE_STATION_INFO[station].name;
        let text = `יום ${DAY_LETTERS[d]}: טבח ${name} ${short} מגיע ב-${fmtTime(at)}.`;
        if (shift === 'evening') {
          const covered = slots.some(s => s.day === d && s.shift === 'morning' && s.station === station && assignments[s.key]);
          text += covered ? ` ${name} בוקר ימשוך קצת יותר.` : ' ואין מי שימשוך מהבוקר.';
        }
        out.push({ level: 'warn', text });
      }
    }
  }
  // Minimum shifts asked by the manager
  for (const [id, p] of Object.entries(profiles)) {
    if (p.inSchedule === false || !availability[id]) continue;
    const n = countFor(assignments, id);
    if (n < Number(p.min || 0)) out.push({ level: 'warn', text: `${chefName(id)}: ${n} משמרות, פחות מהמינימום (${p.min})` });
  }
  return out;
}

// ── Published schedule ──
// The published board is { slots: { [slotKey]: chefId }, publishedAt }.
export function publishedSlots(assignments) {
  return Object.fromEntries(Object.entries(assignments).filter(([, a]) => a?.chefId && !a.auto).map(([k, a]) => [k, a.chefId]));
}
// A cook's own arrival time / note per slot, for the published schedule (approved placements only)
export function publishedDetails(assignments) {
  return Object.fromEntries(Object.entries(assignments)
    .filter(([, a]) => a?.chefId && !a.auto && (a.time || a.note))
    .map(([k, a]) => [k, { ...(a.time ? { time: a.time } : {}), ...(a.note ? { note: a.note } : {}) }]));
}
// One cook's shifts in a published week, in order, with who else works that shift.
export function shiftsOf(slots, chefId) {
  const mine = Object.entries(slots || {}).filter(([, id]) => id === chefId).map(([key]) => parseSlotKey(key));
  const shiftOrder = { morning: 0, evening: 1 };
  return mine
    .sort((a, b) => a.day - b.day || shiftOrder[a.shift] - shiftOrder[b.shift])
    .map(s => ({
      ...s,
      mates: Object.entries(slots)
        .filter(([key, id]) => id !== chefId && key.startsWith(`${s.day}-${s.shift}-`))
        .map(([, id]) => id)
        .filter((id, i, all) => all.indexOf(id) === i),
    }));
}
