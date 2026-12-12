import { render, screen, fireEvent } from '@testing-library/react';
import MyShifts from './MyShifts';
import { TeamWeek, TeamTable, weekShifts } from './MySchedule';

let mockStore = {};
jest.mock('../../hooks/useFirestoreDoc', () => ({
  useFirestoreDoc: (docId, fallback) => [mockStore[docId] ?? fallback, () => {}, { loaded: true, error: null }],
}));
jest.mock('../../hooks/useChefId', () => ({ useChefId: () => 'ofek' }));
jest.mock('../ui/Sheet', () => ({
  Sheet: ({ open, title, children }) => (open ? <div role="dialog" aria-label={title}>{children}</div> : null),
  canAutoFocus: () => false,
}));

const WEEK = '2026-12-06';
beforeEach(() => {
  mockStore = {};
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-06T05:45:00')); // Sunday, 2 hours before the morning shift
});
afterEach(() => jest.useRealTimers());

// ── Team tab: one day at a time ──
test('team: not published yet', () => {
  render(<TeamWeek week={WEEK} me="ofek" />);
  expect(screen.getByText('הסידור לשבוע הזה עוד לא פורסם')).toBeInTheDocument();
});

test('team: who works each shift, me marked, own times and notes, the day note', () => {
  mockStore[`schedule_published_${WEEK}`] = {
    slots: { '0-morning-hot-0': 'ofek', '0-morning-cold-0': 'keshem', '0-evening-checker-0': 'andrei' },
    details: { '0-morning-cold-0': { time: '10:00', note: 'אחרי הספק' } },
    dayNotes: { 0: 'אירוע ראמן' },
  };
  render(<TeamWeek week={WEEK} me="ofek" />);
  expect(screen.getByText('אתה')).toBeInTheDocument();
  expect(screen.getByText('קסם ברכה')).toBeInTheDocument();
  expect(screen.getByText('10:00')).toBeInTheDocument();
  expect(screen.getByText('אחרי הספק')).toBeInTheDocument();
  expect(screen.getByText('12:00')).toBeInTheDocument(); // evening checker
  expect(screen.getByText('אירוע ראמן')).toBeInTheDocument();
  // Another day
  fireEvent.click(screen.getByRole('tab', { name: 'שני 7.12' }));
  expect(screen.getAllByText('אין שיבוץ')).toHaveLength(2);
});

test('team table: by station like the board, me first in each, shifts in the day columns', () => {
  mockStore[`schedule_published_${WEEK}`] = {
    slots: { '0-morning-cold-0': 'keshem', '0-morning-hot-0': 'ofek', '2-evening-cold-0': 'ofek' },
    dayNotes: { 2: 'אירוע ראמן' },
  };
  render(<TeamTable week={WEEK} me="ofek" />);
  const rows = screen.getAllByRole('rowheader');
  // Under each station: hot has me; cold has me first, then קסם
  expect(rows.map(r => r.textContent)).toEqual(['אופקאתה', 'אופקאתה', 'קסם ברכה']);
  expect(screen.getByLabelText(/משמרת ערב 14:45, פס קר/)).toBeInTheDocument();
  expect(screen.getByText('אירוע ראמן')).toBeInTheDocument();
});

test('my shifts from today on, with who else works', () => {
  const pub = { slots: { '0-morning-hot-0': 'ofek', '0-morning-cold-0': 'keshem', '2-evening-cold-0': 'ofek' } };
  const shifts = weekShifts(WEEK, pub, 'ofek', '2026-12-06');
  expect(shifts.map(s => [s.date, s.shift, s.time])).toEqual([['2026-12-06', 'morning', '07:45'], ['2026-12-08', 'evening', '14:45']]);
  expect(shifts[0].mates).toEqual(['keshem']);
  expect(weekShifts(WEEK, pub, 'ofek', '2026-12-07')).toHaveLength(1);
});

// ── Home card ──
test('home: the next shift is big with a countdown; tap shows who works with me', () => {
  mockStore[`schedule_published_${WEEK}`] = { slots: { '0-morning-hot-0': 'ofek', '0-morning-cold-0': 'keshem', '2-evening-cold-0': 'ofek' } };
  mockStore[`shift_avail_2026-12-13_ofek`] = { submittedAt: 'x' };
  render(<MyShifts user="אופק" onNavigate={() => {}} />);
  expect(screen.getByText(/המשמרת הבאה · היום/)).toBeInTheDocument();
  expect(screen.getByText('בעוד 2 שעות')).toBeInTheDocument();
  expect(screen.getByText('עם קסם ברכה')).toBeInTheDocument();
  fireEvent.click(screen.getByText(/המשמרת הבאה/));
  expect(screen.getByRole('dialog')).toHaveTextContent('קסם ברכה');
  expect(screen.getByRole('dialog')).toHaveTextContent('אופקאתה');
});

test('home: the submit reminder opens "הסידור שלי" on the submission tab', () => {
  const onNavigate = jest.fn();
  render(<MyShifts user="אופק" onNavigate={onNavigate} />);
  fireEvent.click(screen.getByText(/עוד לא הגשת משמרות/));
  expect(onNavigate).toHaveBeenCalledWith('my_schedule');
  expect(sessionStorage.getItem('mySchedule.tab')).toBe('submit');
});

test('home: "עודכן" when a publish changed my shifts after I last opened "הסידור שלי"', () => {
  localStorage.setItem('mySchedule.seenAt', '100');
  mockStore[`schedule_published_${WEEK}`] = { slots: { '0-morning-hot-0': 'ofek' }, version: 200, changedFor: ['ofek'] };
  mockStore[`shift_avail_2026-12-13_ofek`] = { submittedAt: 'x' };
  const { unmount } = render(<MyShifts user="אופק" onNavigate={() => {}} />);
  expect(screen.getByText('עודכן')).toBeInTheDocument();
  unmount();
  localStorage.setItem('mySchedule.seenAt', '300');
  render(<MyShifts user="אופק" onNavigate={() => {}} />);
  expect(screen.queryByText('עודכן')).toBeNull();
});
