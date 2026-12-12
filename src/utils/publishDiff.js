import { SCHEDULE_SHIFTS, SCHEDULE_STATION_INFO, DAY_LETTERS, fmtTime } from '../data/schedule';

// What changed for each cook between the published week and the one about to be published.
// prev / next: { slots: { key: chefId }, details: { key: { time, note } }, times, dayNotes }
// Returns { [chefId]: ['א׳ בוקר · פס חם: משמרת חדשה', ...] }, each cook's lines in day order.

const parse = key => { const [d, shift, station] = key.split('-'); return { day: Number(d), shift, station }; };
const shiftWord = id => SCHEDULE_SHIFTS.find(s => s.id === id)?.short || id;
const stationName = st => SCHEDULE_STATION_INFO[st]?.name || st;
const when = ({ day, shift }) => `${DAY_LETTERS[day]} ${shiftWord(shift)}`;
const same = (a, b) => JSON.stringify(a || {}) === JSON.stringify(b || {});

export function publishChanges(prev, next) {
  const out = {};
  const add = (id, order, text) => { (out[id] = out[id] || []).push({ order, text }); };
  const before = prev?.slots || {};
  const after = next?.slots || {};
  const cooks = new Set([...Object.values(before), ...Object.values(after)]);

  cooks.forEach(id => {
    const had = Object.keys(before).filter(k => before[k] === id);
    const has = Object.keys(after).filter(k => after[k] === id);
    const gone = had.filter(k => after[k] !== id);
    const fresh = has.filter(k => before[k] !== id);
    // Same day and shift, another station: one "moved" line instead of removed + added
    gone.forEach(k => {
      const g = parse(k);
      const toKey = fresh.find(f => { const p = parse(f); return p.day === g.day && p.shift === g.shift; });
      const order = g.day * 2 + (g.shift === 'evening' ? 1 : 0);
      if (toKey) {
        fresh.splice(fresh.indexOf(toKey), 1);
        add(id, order, `${when(g)}: עבר מ${stationName(g.station)} ל${stationName(parse(toKey).station)}`);
      } else add(id, order, `${when(g)} · ${stationName(g.station)}: בוטלה`);
    });
    fresh.forEach(k => { const p = parse(k); add(id, p.day * 2 + (p.shift === 'evening' ? 1 : 0), `${when(p)} · ${stationName(p.station)}: משמרת חדשה`); });
    // Kept the slot: their own time or note changed, or the shift's time changed for everyone
    has.filter(k => before[k] === id).forEach(k => {
      const p = parse(k);
      const order = p.day * 2 + (p.shift === 'evening' ? 1 : 0);
      const a = prev?.details?.[k] || {}; const b = next?.details?.[k] || {};
      const shiftKey = `${p.day}-${p.shift}`;
      const timeBefore = a.time || prev?.times?.[shiftKey];
      const timeAfter = b.time || next?.times?.[shiftKey];
      if (timeBefore !== timeAfter) add(id, order, `${when(p)}: הגעה ב-${timeAfter ? fmtTime(timeAfter) : 'בשעה הרגילה'}`);
      if ((a.note || '') !== (b.note || '')) add(id, order, `${when(p)}: ${b.note ? 'הערה חדשה' : 'ההערה הוסרה'}`);
    });
    // A new note on a day they work
    if (!same(prev?.dayNotes, next?.dayNotes)) {
      const days = [...new Set(has.map(k => parse(k).day))];
      days.filter(d => (prev?.dayNotes?.[d] || '') !== (next?.dayNotes?.[d] || '') && next?.dayNotes?.[d])
        .forEach(d => add(id, d * 2 + 0.5, `${DAY_LETTERS[d]}: הערה ליום`));
    }
  });

  return Object.fromEntries(Object.entries(out).map(([id, lines]) => [id, lines.sort((x, y) => x.order - y.order).map(l => l.text)]));
}

// Everyone with at least one shift in the week
export const workingCooks = slots => [...new Set(Object.values(slots || {}))];
