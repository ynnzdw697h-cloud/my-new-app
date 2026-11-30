// Kitchen clock for the AI agent. Vercel runs in UTC, so everything here is computed
// in Israel time, matching the app's own helpers (usePrepState.getServiceDay, shifts.getCurrentShift).

const TZ = 'Asia/Jerusalem';
const DAY_ROLLOVER_HOUR = 4;   // service day rolls over at 04:00 (usePrepState.js)
const SHIFT_CHANGE_HOUR = 16;  // shifts.js
const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

// Wall-clock parts of `date` in Israel.
function israelParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = t => Number(parts.find(p => p.type === t).value);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), min: get('minute') };
}

const pad = n => String(n).padStart(2, '0');
const isoOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

function addDays(isoDay, n) {
  const [y, m, d] = isoDay.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return isoOf(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function dayIndex(isoDay) {
  const [y, m, d] = isoDay.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

// Sunday that starts the week containing isoDay.
function weekStart(isoDay) {
  return addDays(isoDay, -dayIndex(isoDay));
}

function serviceDay(date = new Date()) {
  const p = israelParts(date);
  const today = isoOf(p.y, p.m, p.d);
  return p.h < DAY_ROLLOVER_HOUR ? addDays(today, -1) : today;
}

function currentShift(date = new Date()) {
  const { h } = israelParts(date);
  return h >= SHIFT_CHANGE_HOUR || h < DAY_ROLLOVER_HOUR ? 'צהריים' : 'בוקר';
}

// Service day a Date.now() id belongs to (missing_items / shift_notes have no date field).
function serviceDayOfMs(ms) {
  return serviceDay(new Date(ms));
}

function nowText(date = new Date()) {
  const p = israelParts(date);
  const day = serviceDay(date);
  return `יום ${DAY_NAMES[dayIndex(day)]} ${p.d}.${p.m}.${p.y}, השעה ${pad(p.h)}:${pad(p.min)} (שעון ישראל). משמרת נוכחית: ${currentShift(date)}.`;
}

module.exports = { DAY_NAMES, addDays, dayIndex, weekStart, serviceDay, currentShift, serviceDayOfMs, nowText };
