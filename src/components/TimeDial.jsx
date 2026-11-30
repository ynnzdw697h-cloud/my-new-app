import { useRef, useState } from 'react';
import { formatClock, formatDuration } from '../data/cookSteps';
import { tick, unlockAudio } from '../utils/beep';
import { timerAudio } from '../utils/timerStore';

// Round kitchen-timer dial: drag the white knob. Minutes and seconds are set separately.
const R = 108;
const CIRCLE = 2 * Math.PI * R;
const UNITS = [{ id: 'min', label: 'דקות' }, { id: 'sec', label: 'שניות' }];

export default function TimeDial({ seconds, onChange, color }) {
  const [unit, setUnit] = useState('min');
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef(false);
  const min = Math.floor(seconds / 60);
  const sec = seconds % 60;
  const value = unit === 'min' ? min : sec;
  // The latest value, readable between renders while the finger moves
  const valueRef = useRef(value);
  valueRef.current = value;

  function set(next) {
    if (next === valueRef.current) return;
    valueRef.current = next;
    tick(timerAudio);
    onChange(unit === 'min' ? next * 60 + sec : min * 60 + next);
  }

  function valueAt(e) {
    const box = e.currentTarget.getBoundingClientRect();
    let angle = Math.atan2(e.clientX - box.left - box.width / 2, -(e.clientY - box.top - box.height / 2));
    if (angle < 0) angle += 2 * Math.PI;
    return Math.round((angle / (2 * Math.PI)) * 60) % 60;
  }

  function onPointerDown(e) {
    unlockAudio(timerAudio);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = true;
    setDragging(true);
    set(valueAt(e));
  }

  function onPointerMove(e) {
    if (!dragRef.current) return;
    let next = valueAt(e);
    // Stop at the ends instead of jumping between 0 and 59
    if (valueRef.current > 45 && next < 15) next = 59;
    else if (valueRef.current < 15 && next > 45) next = 0;
    set(next);
  }

  function onPointerEnd() {
    dragRef.current = false;
    setDragging(false);
  }

  function onKeyDown(e) {
    const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    set(Math.max(0, Math.min(59, value + step)));
  }

  // Under the finger the dial follows at once; a tap or a unit switch glides there
  const glide = dragging ? 'none' : 'transform 200ms ease-out, stroke-dasharray 200ms ease-out';

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        {UNITS.map(u => (
          <button
            key={u.id}
            type="button"
            onClick={() => setUnit(u.id)}
            aria-pressed={unit === u.id}
            className="min-h-[52px] rounded-xl text-lg font-semibold text-text-primary transition-colors duration-150"
            style={{ background: unit === u.id ? `${color}2e` : 'var(--bg-card)', border: `1px solid ${unit === u.id ? color : 'var(--border)'}` }}
          >
            {u.label}
          </button>
        ))}
      </div>
      <svg
        viewBox="0 0 260 260"
        className="block w-full max-w-[280px] mx-auto rounded-full cursor-grab select-none"
        style={{ touchAction: 'none' }}
        role="slider"
        tabIndex={0}
        aria-label={unit === 'min' ? 'דקות' : 'שניות'}
        aria-valuemin={0}
        aria-valuemax={59}
        aria-valuenow={value}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={onKeyDown}
      >
        <circle cx="130" cy="130" r={R} fill="none" stroke="var(--bg-elevated)" strokeWidth="22" />
        <circle
          cx="130" cy="130" r={R} fill="none" stroke={color} strokeWidth="22" transform="rotate(-90 130 130)"
          className="motion-reduce:!transition-none"
          style={{ strokeDasharray: `${(value / 60) * CIRCLE} ${CIRCLE}`, transition: glide }}
        />
        <g className="motion-reduce:!transition-none" style={{ transform: `rotate(${value * 6}deg)`, transformOrigin: '130px 130px', transition: glide }}>
          <circle cx="130" cy={130 - R} r="18" fill="#fff" />
        </g>
        <text x="130" y="148" textAnchor="middle" fill="var(--text)" fontSize="52" fontWeight="700" direction="ltr">
          {formatClock(seconds)}
        </text>
      </svg>
      <button
        type="submit"
        disabled={!seconds}
        className="w-full min-h-[64px] rounded-xl text-xl font-bold text-white disabled:text-text-secondary"
        style={{ background: seconds ? color : 'var(--bg-elevated)' }}
      >
        {seconds ? `התחל ${formatDuration(seconds)}` : 'סובב כדי לבחור זמן'}
      </button>
    </div>
  );
}
