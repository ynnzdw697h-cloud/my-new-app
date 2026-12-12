import { MessageSquare, Plus, X } from 'lucide-react';
import {
  SCHEDULE_CHEFS, SCHEDULE_SHIFTS, SCHEDULE_STATIONS, SCHEDULE_STATION_INFO, DAY_NAMES, DAY_LETTERS, AVAIL,
  shortDate, iso, slotStart, fmtTime,
} from '../../data/schedule';
import { blockReason, availabilityOf, countFor } from '../../utils/scheduler';

// The board in the shape of 7shifts: a row per cook, a column per day, the shift in the cell.
// Computer: the week, cooks grouped by the station they work most. Phone: one day, every shift
// listed under its own station (a cook with two shifts in two stations appears in both).

const SHIFT_ORDER = { morning: 0, evening: 1 };
const STATION_ORDER = [...SCHEDULE_STATIONS.filter(st => st !== 'trainee'), 'trainee'];
const GREY = '#9CA3AF';
const AMBER = '#F59E0B';
const RED = '#F87171';
// Diagonal lines over the shift's color: not published yet (approved by the user as the 7shifts draft look)
const HATCH = 'repeating-linear-gradient(135deg, rgba(255,255,255,0.11) 0 4px, transparent 4px 9px)';
const nameOf = id => SCHEDULE_CHEFS.find(c => c.id === id)?.displayName || id;
const colorOf = station => SCHEDULE_STATION_INFO[station]?.color || GREY;
const byShift = (a, b) => SHIFT_ORDER[a.shift] - SHIFT_ORDER[b.shift];
const byShiftStation = (a, b) => byShift(a, b) || SCHEDULE_STATIONS.indexOf(a.station) - SCHEDULE_STATIONS.indexOf(b.station);
const stationShort = station => SCHEDULE_STATION_INFO[station].name.replace('פס ', '');

// What a cook submitted for a day they are not placed on: "לא יכול", "רק בוקר", "רק ערב" (empty if open or not submitted)
export function offLabel(id, day, ctx) {
  if (ctx.offDays?.[id]?.has(day)) return 'בחופש';
  if (!ctx.availability[id]) return '';
  const no = shift => availabilityOf(id, { day, shift }, ctx) === AVAIL.NO;
  const m = no('morning'); const e = no('evening');
  return m && e ? 'לא יכול' : m ? 'רק ערב' : e ? 'רק בוקר' : '';
}

// The station a cook is rated highest on (ties: board order). Trainee never counts as main.
export function mainStation(profile) {
  let best = null; let top = 0;
  SCHEDULE_STATIONS.filter(st => st !== 'trainee').forEach(st => {
    const r = Number(profile?.ratings?.[st] || 0);
    if (r > top) { top = r; best = st; }
  });
  return best;
}

const boardCooks = (assignments, profiles) => {
  const placed = new Set(Object.values(assignments).map(a => a?.chefId).filter(Boolean));
  return SCHEDULE_CHEFS.filter(c => placed.has(c.id) || (profiles[c.id] && profiles[c.id].inSchedule !== false)).map(c => c.id);
};

// Week groups, by station: a cook gets a row under every station they have a level on (from their
// profile) and every station they work this week; that row shows only that station's shifts.
// `hidden` = { station: [ids] } the manager took off for this week. Every placed slot is in exactly one row.
export function boardGroups({ slots, assignments, profiles, hidden = {} }) {
  const order = [...STATION_ORDER, 'other'];
  const worksOn = {};
  slots.forEach(s => {
    const id = assignments[s.key]?.chefId;
    if (id) (worksOn[id] = worksOn[id] || new Set()).add(s.station);
  });
  const cooks = boardCooks(assignments, profiles);
  // Every station the cook has a level on, unless the manager took them off it for this week
  const canWork = (id, st) => Number(profiles[id]?.ratings?.[st] || 0) > 0 && !(hidden[st] || []).includes(id);
  return order.map(st => ({
    station: st,
    cooks: cooks.filter(id => worksOn[id]?.has(st) || (st === 'other'
      ? !worksOn[id] && !STATION_ORDER.some(s2 => canWork(id, s2))
      : canWork(id, st))),
    open: st === 'other' ? [] : slots.filter(s => s.station === st && !assignments[s.key]),
  })).filter(g => g.cooks.length || g.open.length);
}

// One day: every slot of the day under its own station (open ones first in each shift),
// then the cooks who do not work that day.
export function dayGroups({ slots, assignments, profiles, day }) {
  const today = slots.filter(s => s.day === day);
  const groups = STATION_ORDER.map(st => ({
    station: st,
    rows: today.filter(s => s.station === st)
      .sort((a, b) => byShift(a, b) || (assignments[a.key] ? 1 : 0) - (assignments[b.key] ? 1 : 0)),
  })).filter(g => g.rows.length);
  const working = new Set(today.map(s => assignments[s.key]?.chefId).filter(Boolean));
  const off = boardCooks(assignments, profiles).filter(id => !working.has(id));
  return { groups, off };
}

// A cook's placed slots on one day, morning first
export function cookDay(slots, assignments, chefId, day) {
  return slots.filter(s => s.day === day && assignments[s.key]?.chefId === chefId).sort(byShift);
}

const initials = id => nameOf(id).split(' ').filter(Boolean).slice(0, 2).map(w => w[0]).join('');

export function Avatar({ id, station, size = 40, open, missing }) {
  const color = missing ? RED : open ? 'rgba(255,255,255,0.3)' : colorOf(station);
  return (
    <span aria-hidden="true" className="flex-shrink-0 rounded-full flex items-center justify-center font-semibold"
      style={{
        width: size, height: size, fontSize: size * 0.38,
        background: open ? 'transparent' : `${color}29`, color,
        border: open ? `1.5px dashed ${color}` : 'none',
      }}>
      {open ? '' : initials(id)}
    </span>
  );
}

export function GroupHeader({ station, count, span, label }) {
  const color = colorOf(station);
  return (
    <div className={`flex items-center gap-2 ${span ? 'pt-3 pb-1.5' : 'pt-4 pb-2'}`} style={{ gridColumn: span, borderBottom: '1px solid var(--border)' }}>
      <span aria-hidden="true" className="w-1 h-5 rounded-full" style={{ background: color }} />
      <span className="text-base font-semibold text-text-primary">{label || SCHEDULE_STATION_INFO[station]?.name || 'בלי פס ראשי'}</span>
      {count != null && <span className="text-sm text-text-tertiary tabular-nums">{count}</span>}
    </div>
  );
}

// One placed shift: a block in the station's color with the arrival time.
// Diagonal lines = not published yet (or changed since). Amber dashed = auto suggestion.
export function ShiftChip({ slot, a, times, draft, big, showStation, dragging, ctx, onTap, onDragStart, onDragEnd, onDrop }) {
  const info = SCHEDULE_STATION_INFO[slot.station];
  const color = a.auto ? AMBER : info.color;
  const start = slotStart(times, slot.day, slot.shift, slot.station);
  const time = a.time || start;
  const sh = SCHEDULE_SHIFTS.find(s => s.id === slot.shift);
  let dim = false;
  let ring;
  if (dragging) {
    if (dragging === a.chefId) ring = '0 0 0 2px #fff';
    else if (blockReason(dragging, slot, ctx)) dim = true;
    else ring = '0 0 0 2px #10B981';
  }
  return (
    <button
      type="button"
      onClick={e => { e.stopPropagation(); onTap(); }}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
      onDrop={e => { e.preventDefault(); e.stopPropagation(); onDrop(); }}
      title={[a.note, a.reason].filter(Boolean).join(' · ') || undefined}
      aria-label={`${nameOf(a.chefId)}: ${info.name}, ${sh.name} ${fmtTime(time)}${a.auto ? ' (הצעה)' : draft ? ' (טיוטה)' : ''}`}
      className={`${big ? 'min-h-[52px] px-3 flex-col items-start justify-center' : 'min-h-[36px] px-2 items-center justify-start gap-1.5'} w-full rounded-md flex text-right transition-opacity duration-150 min-w-0`}
      style={{
        backgroundColor: `${color}1F`,
        backgroundImage: draft && !a.auto ? HATCH : undefined,
        borderInlineStart: `3px solid ${color}`,
        outline: a.auto ? `1px dashed ${AMBER}` : undefined, outlineOffset: -1,
        boxShadow: ring, opacity: dim ? 0.35 : 1,
      }}
    >
      <span className={`flex items-center gap-1.5 ${big ? 'max-w-full' : 'flex-shrink-0'}`}>
        <span className={`${big ? 'text-lg' : 'text-sm'} font-semibold tabular-nums`} style={{ color: a.time && a.time !== start ? AMBER : '#fff' }}>{fmtTime(time)}</span>
        {a.note && <MessageSquare size={big ? 14 : 11} strokeWidth={2} className="flex-shrink-0" style={{ color: AMBER }} />}
      </span>
      <span className={`${big ? 'text-sm' : 'text-xs flex-1'} truncate max-w-full min-w-0`} style={{ color: 'var(--text-2)' }}>
        {big ? `${sh.short} · ${info.name}` : `${sh.short}${showStation ? ` · ${stationShort(slot.station)}` : ''}${a.auto ? ' · הצעה' : ''}`}
      </span>
    </button>
  );
}

// An empty slot in the week grid. Red "חסר" after auto-assign could not fill it; green while a cook that fits is dragged.
export function OpenChip({ slot, missing, times, showStation, dragging, ctx, onTap, onDrop }) {
  const sh = SCHEDULE_SHIFTS.find(s => s.id === slot.shift);
  const info = SCHEDULE_STATION_INFO[slot.station];
  let look = missing
    ? { border: `1px dashed ${RED}`, color: RED, background: 'rgba(248,113,113,0.06)' }
    : { border: '1px dashed rgba(255,255,255,0.22)', color: 'var(--text-2)', background: 'transparent' };
  let dim = false;
  if (dragging) {
    if (blockReason(dragging, slot, ctx)) dim = true;
    else look = availabilityOf(dragging, slot, ctx) === AVAIL.PREFER
      ? { border: '1px solid #10B981', background: 'rgba(16,185,129,0.35)', color: '#fff' }
      : { border: '1px solid rgba(16,185,129,0.6)', background: 'rgba(16,185,129,0.10)', color: '#7fd3a3' };
  }
  return (
    <button
      type="button"
      onClick={onTap}
      onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
      onDrop={e => { e.preventDefault(); onDrop(); }}
      aria-label={`${info.name}, ${sh.name}: ${missing ? 'חסר' : 'פתוחה'}`}
      className="min-h-[36px] w-full px-2 rounded-md flex items-center gap-1.5 text-right transition-opacity duration-150 min-w-0"
      style={{ ...look, opacity: dim ? 0.35 : 1 }}
    >
      <span className="text-sm font-semibold tabular-nums flex-shrink-0">{fmtTime(slotStart(times, slot.day, slot.shift, slot.station))}</span>
      <span className="text-xs truncate min-w-0 flex-1">{sh.short}{showStation ? ` · ${stationShort(slot.station)}` : ''}</span>
    </button>
  );
}

const subLine = (id, assignments, profiles, availability) => (availability[id]
  ? `${countFor(assignments, id)}/${profiles[id]?.max ?? 6} משמרות` : 'לא הגיש');

// Name cell: avatar, name, shifts so far / max (or "לא הגיש"), a note marker.
// Tap = what they submitted; on a computer, drag onto an open slot.
function CookName({ id, station, assignments, profiles, availability, big, onTap, onDragStart, onDragEnd }) {
  const sent = !!availability[id];
  return (
    <button
      type="button"
      onClick={onTap}
      draggable={!!onDragStart}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={`${big ? 'min-h-[64px] gap-3' : 'min-h-[40px] gap-2'} w-full flex items-center text-right cursor-pointer min-w-0`}
    >
      <Avatar id={id} station={station} size={big ? 40 : 28} />
      <span className="min-w-0 flex flex-col">
        <span className={`${big ? 'text-lg' : 'text-sm'} font-semibold flex items-center gap-1.5 max-w-full`} style={{ color: sent ? '#fff' : 'var(--text-2)' }}>
          <span className="truncate">{nameOf(id)}</span>
          {availability[id]?.note && <MessageSquare size={13} strokeWidth={2} aria-label="יש הערה" style={{ color: AMBER }} className="flex-shrink-0" />}
        </span>
        <span className={`${big ? 'text-sm' : 'text-xs'} tabular-nums`} style={{ color: sent ? 'var(--text-3, rgba(255,255,255,0.45))' : AMBER }}>
          {subLine(id, assignments, profiles, availability)}
        </span>
      </span>
    </button>
  );
}

// Computer: the whole week, as a 7shifts table: lines between every cell, a row per cook,
// the shift as a colored block in the day's cell. renderDayHead(d) draws the times and note.
export function PeopleGrid({ mode = 'stations', days, slots, assignments, profiles, availability, times, isDraft, missing, dragging, ctx, on, renderDayHead, hidden }) {
  const cols = { gridTemplateColumns: '176px repeat(7, minmax(0, 1fr))' };
  // By cook: one row per cook with all their shifts; open shifts of every station on top
  const groups = mode === 'people'
    ? [{ station: 'all', cooks: boardCooks(assignments, profiles), open: slots.filter(s => !assignments[s.key]) }]
    : boardGroups({ slots, assignments, profiles, hidden });
  const todayIso = iso(new Date());
  const firstRow = {};
  groups.forEach(g => g.cooks.forEach(id => { if (!firstRow[id]) firstRow[id] = g.station; }));
  const LINE = '1px solid var(--border)';
  const cell = { borderColor: 'var(--border)' };
  const nameCell = cell;
  const CELL = 'border-b border-s';
  const NAME = 'border-b';
  const count = (d, shift) => slots.filter(s => s.day === d && s.shift === shift && s.station !== 'trainee' && assignments[s.key]).length;
  return (
    <div className="rounded-xl overflow-hidden" style={{ background: 'var(--bg-card-solid)', border: LINE }}>
      <div className="grid" style={cols}>
        <div className={NAME} style={{ ...nameCell, background: 'var(--bg-inset)' }} />
        {days.map((isoDay, d) => {
          const today = isoDay === todayIso;
          return (
            <div key={isoDay} className={`${CELL} px-1 py-2 text-center min-w-0`} style={{ ...cell, background: 'var(--bg-inset)' }}>
              <div className="flex items-baseline justify-center gap-1.5">
                <span className="text-sm text-text-tertiary">{DAY_LETTERS[d]}</span>
                <span className="text-base font-semibold tabular-nums" style={{ color: today ? '#5ee3a8' : '#fff' }}>{shortDate(isoDay)}</span>
              </div>
              {renderDayHead(d)}
            </div>
          );
        })}

        {groups.map(g => (
          <div key={g.station} className="contents">
            <GroupRow station={g.station} count={g.cooks.length} label={g.station === 'all' ? 'כל הטבחים' : undefined} />
            {g.station !== 'other' && g.open.length > 0 && (
              <>
                <div className={`${NAME} px-3 py-1 flex items-center gap-2 text-sm text-text-tertiary`} style={nameCell}>
                  <Avatar station={g.station} size={26} open />משמרות פתוחות
                </div>
                {days.map((isoDay, d) => (
                  <div key={isoDay} className={`${CELL} p-1 flex flex-col gap-1 min-w-0`} style={cell}>
                    {g.open.filter(s => s.day === d).sort(byShiftStation).map(s => (
                      <OpenChip key={s.key} slot={s} missing={missing(s)} times={times} showStation={g.station === 'all'} dragging={dragging} ctx={ctx}
                        onTap={() => on.openSlot(s)} onDrop={() => on.drop(s)} />
                    ))}
                  </div>
                ))}
              </>
            )}
            {g.cooks.map(id => (
              <div key={id} className="contents">
                <div className={`${NAME} group ps-3 pe-1 flex items-center gap-1 min-w-0`} style={nameCell}>
                  <div className="flex-1 min-w-0">
                    <CookName id={id} station={g.station} assignments={assignments} profiles={profiles} availability={availability}
                      onTap={() => on.cook(id)} onDragStart={e => on.dragStart(e, id)} onDragEnd={on.dragEnd} />
                  </div>
                  {/* A row with no shifts can be taken off this station for this week */}
                  {on.hide && g.station !== 'all' && g.station !== 'other' && !slots.some(s => s.station === g.station && assignments[s.key]?.chefId === id) && (
                    <button type="button" onClick={() => on.hide(id, g.station)} title="הסרה מהפס לשבוע הזה"
                      aria-label={`הסרת ${nameOf(id)} מ${SCHEDULE_STATION_INFO[g.station].name} לשבוע הזה`}
                      className="flex-shrink-0 w-9 h-9 rounded-md flex items-center justify-center text-text-tertiary opacity-40 transition-opacity duration-150 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-white/5 hover:text-text-primary">
                      <X size={15} strokeWidth={1.75} />
                    </button>
                  )}
                </div>
                {days.map((isoDay, d) => {
                  const mine = cookDay(slots, assignments, id, d).filter(s => g.station === 'all' || s.station === g.station);
                  // "לא יכול" belongs to the cook, not to a station: once, and only if they work nowhere that day
                  const offText = firstRow[id] === g.station && !cookDay(slots, assignments, id, d).length ? offLabel(id, d, ctx) : '';
                  return (
                    <div key={isoDay} className={`${CELL} p-1 flex flex-col justify-center gap-1 min-w-0`} style={cell}>
                      {mine.map(s => (
                        <ShiftChip key={s.key} slot={s} a={assignments[s.key]} times={times} draft={isDraft(s.key)} showStation={g.station === 'all'} dragging={dragging} ctx={ctx}
                          onTap={() => on.openSlot(s)} onDragStart={e => on.dragStart(e, id, s.key)} onDragEnd={on.dragEnd} onDrop={() => on.drop(s)} />
                      ))}
                      {!mine.length && (
                        <button type="button" onClick={() => on.cell(id, d, g.station)} aria-label={`שיבוץ ${nameOf(id)} ביום ${DAY_NAMES[d]}`}
                          className="group min-h-[36px] w-full rounded-md flex items-center justify-center text-text-tertiary transition-colors duration-150 hover:bg-white/5">
                          {offText && <span className="text-xs text-text-dis group-hover:hidden">{offText}</span>}
                          <Plus size={15} strokeWidth={1.75} className="hidden group-hover:block group-focus-visible:block" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        ))}

        <div className="px-3 py-2 text-sm text-text-tertiary" style={{ background: 'var(--bg-inset)' }}>משובצים בוקר / ערב</div>
        {days.map((isoDay, d) => (
          <div key={isoDay} className="border-s py-2 text-center text-sm text-text-secondary tabular-nums" style={{ borderColor: 'var(--border)', background: 'var(--bg-inset)' }}>
            {count(d, 'morning')} / {count(d, 'evening')}
          </div>
        ))}
      </div>
    </div>
  );
}

// A station's title row across the whole table
export function GroupRow({ station, count, label }) {
  return (
    <div className="px-3 py-1.5 flex items-center gap-2" style={{ gridColumn: '1 / -1', borderBottom: '1px solid var(--border)', background: 'rgba(255,255,255,0.025)' }}>
      <span aria-hidden="true" className="w-2 h-2 rounded-full" style={{ background: colorOf(station) }} />
      <span className="text-sm font-semibold text-text-primary">{label || SCHEDULE_STATION_INFO[station]?.name || 'בלי פס ראשי'}</span>
      {count != null && <span className="text-sm text-text-tertiary tabular-nums">{count}</span>}
    </div>
  );
}

// Phone: one day at a time. By station: each shift is a row under its station.
// By cook: open shifts on top, then a row per cook with all their shifts that day.
export function PeopleDay({ mode = 'stations', day, setDay, days, slots, assignments, profiles, availability, times, isDraft, missing, ctx, on, dayHead }) {
  const { groups, off } = dayGroups({ slots, assignments, profiles, day });
  const todayIso = iso(new Date());
  const count = shift => slots.filter(s => s.day === day && s.shift === shift && s.station !== 'trainee' && assignments[s.key]).length;
  const row = 'grid items-center gap-3 min-h-[68px] py-2';
  const rowCols = { gridTemplateColumns: 'minmax(0,1fr) 128px', borderBottom: '1px solid rgba(255,255,255,0.05)' };
  const byCook = mode === 'people';

  const openRow = s => {
    const miss = missing(s);
    const sh = SCHEDULE_SHIFTS.find(x => x.id === s.shift);
    return (
      <button key={s.key} type="button" onClick={() => on.openSlot(s)} className={`${row} w-full text-right`} style={rowCols}
        aria-label={`${SCHEDULE_STATION_INFO[s.station].name}, ${sh.name}: ${miss ? 'חסר' : 'פתוחה'}`}>
        <span className="flex items-center gap-3 min-w-0">
          <Avatar station={s.station} open missing={miss} />
          <span className="flex flex-col min-w-0">
            <span className="text-lg font-semibold" style={{ color: miss ? RED : 'var(--text-2)' }}>{miss ? 'חסר' : 'משמרת פתוחה'}</span>
            <span className="text-sm text-text-tertiary">לחץ כדי לשבץ</span>
          </span>
        </span>
        <span className="min-h-[52px] px-3 rounded-md flex flex-col justify-center items-start"
          style={{ border: `1px dashed ${miss ? RED : 'rgba(255,255,255,0.22)'}`, borderInlineStart: byCook ? `3px solid ${colorOf(s.station)}` : undefined }}>
          <span className="text-lg font-semibold tabular-nums" style={{ color: miss ? RED : 'var(--text-2)' }}>{fmtTime(slotStart(times, s.day, s.shift, s.station))}</span>
          <span className="text-sm text-text-tertiary truncate max-w-full">{sh.short}{byCook ? ` · ${stationShort(s.station)}` : ''}</span>
        </span>
      </button>
    );
  };
  const addButton = id => {
    const offText = offLabel(id, day, ctx);
    return (
      <button type="button" onClick={() => on.cell(id, day)} aria-label={`שיבוץ ${nameOf(id)} ביום ${DAY_NAMES[day]}`}
        className="min-h-[52px] rounded-md flex flex-col items-center justify-center text-base text-text-secondary active:bg-white/5"
        style={{ border: '1px solid var(--border)' }}>
        <span className="flex items-center gap-1.5"><Plus size={16} strokeWidth={1.75} />שיבוץ</span>
        {offText && <span className="text-xs text-text-tertiary">{offText}</span>}
      </button>
    );
  };

  let body;
  if (byCook) {
    const open = slots.filter(s => s.day === day && !assignments[s.key]).sort(byShiftStation);
    const cooks = boardCooks(assignments, profiles);
    body = (
      <>
        {open.length > 0 && (
          <div>
            <GroupHeader station="off" label="משמרות פתוחות" count={open.length} />
            {open.map(openRow)}
          </div>
        )}
        <div>
          <GroupHeader station="off" label="טבחים" count={cooks.length} />
          {cooks.map(id => {
            const mine = cookDay(slots, assignments, id, day);
            return (
              <div key={id} className={row} style={rowCols}>
                <CookName id={id} station={mine[0]?.station || mainStation(profiles[id])} assignments={assignments} profiles={profiles} availability={availability} big onTap={() => on.cook(id)} />
                {mine.length
                  ? <div className="flex flex-col gap-1.5">{mine.map(s => <ShiftChip key={s.key} slot={s} a={assignments[s.key]} times={times} draft={isDraft(s.key)} big ctx={ctx} onTap={() => on.openSlot(s)} onDrop={() => {}} />)}</div>
                  : addButton(id)}
              </div>
            );
          })}
        </div>
      </>
    );
  } else {
    body = (
      <>
        {groups.map(g => (
          <div key={g.station}>
            <GroupHeader station={g.station} count={g.rows.filter(s => assignments[s.key]).length} />
            {g.rows.map(s => {
              const a = assignments[s.key];
              if (!a) return openRow(s);
              return (
                <div key={s.key} className={row} style={rowCols}>
                  <CookName id={a.chefId} station={s.station} assignments={assignments} profiles={profiles} availability={availability} big onTap={() => on.cook(a.chefId)} />
                  <ShiftChip slot={s} a={a} times={times} draft={isDraft(s.key)} big ctx={ctx} onTap={() => on.openSlot(s)} onDrop={() => {}} />
                </div>
              );
            })}
          </div>
        ))}
        {off.length > 0 && (
          <div>
            <GroupHeader station="off" label="לא עובדים היום" count={off.length} />
            {off.map(id => (
              <div key={id} className={row} style={rowCols}>
                <CookName id={id} station={mainStation(profiles[id])} assignments={assignments} profiles={profiles} availability={availability} big onTap={() => on.cook(id)} />
                {addButton(id)}
              </div>
            ))}
          </div>
        )}
      </>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-7 gap-0.5 p-1 rounded-2xl" role="tablist" aria-label="יום" style={{ background: 'var(--bg-inset)', border: '1px solid var(--border)' }}>
        {days.map((isoDay, d) => {
          const sel = d === day;
          const red = slots.some(s => s.day === d && !assignments[s.key] && missing(s));
          return (
            <button key={isoDay} type="button" role="tab" aria-selected={sel} onClick={() => setDay(d)}
              className="min-h-[52px] rounded-xl flex flex-col items-center justify-center transition-colors duration-150"
              style={{ background: sel ? 'var(--bg-elevated, #272727)' : 'transparent' }}>
              <span className="text-xs" style={{ color: sel ? 'var(--text-2)' : 'var(--text-3, rgba(255,255,255,0.45))' }}>{DAY_LETTERS[d]}</span>
              <span className="text-base font-semibold tabular-nums" style={{ color: isoDay === todayIso ? '#5ee3a8' : sel ? '#fff' : 'var(--text-2)' }}>{shortDate(isoDay).split('.')[0]}</span>
              <span aria-hidden="true" className="w-1 h-1 rounded-full mt-0.5" style={{ background: red ? RED : 'transparent' }} />
            </button>
          );
        })}
      </div>

      <div className="rounded-xl px-4 pt-4 pb-2" style={{ background: 'var(--bg-card-solid)', border: '1px solid var(--border)' }}>
        <div className="flex items-baseline justify-between gap-2 pb-3">
          <span className="text-h3 text-text-primary">{DAY_NAMES[day]} <span className="text-base font-normal text-text-tertiary tabular-nums">{shortDate(days[day])}</span></span>
          <span className="text-sm text-text-secondary tabular-nums">בוקר {count('morning')} · ערב {count('evening')}</span>
        </div>
        {dayHead}
        {body}
      </div>
    </div>
  );
}
