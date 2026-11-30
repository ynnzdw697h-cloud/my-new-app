
import { render, screen, fireEvent } from '@testing-library/react';
import ScheduleBoard from './ScheduleBoard';

// In-memory stand-in for Firestore
let mockStore = {};
jest.mock('../../hooks/useFirestoreDoc', () => ({
  useFirestoreDoc: (docId, fallback) => {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const [v, setV] = require('react').useState(mockStore[docId] ?? fallback);
    const set = u => setV(prev => { const next = typeof u === 'function' ? u(prev) : u; mockStore[docId] = next; return next; });
    return [v, set, { loaded: true, error: null }];
  },
}));
jest.mock('../../utils/scheduleNotesApi', () => ({ readNotes: jest.fn() }));
jest.mock('framer-motion', () => {
  const React = require('react');
  return {
    AnimatePresence: ({ children }) => <>{children}</>,
    motion: new Proxy({}, { get: () => React.forwardRef(({ initial, animate, exit, transition, ...p }, ref) => <div ref={ref} {...p} />) }),
    useReducedMotion: () => true,
  };
});

const WEEK = '2026-12-06';
// Only Sunday morning, one hot + one cold cook needed
const template = {
  days: Array.from({ length: 7 }, (_, i) => ({
    morning: i === 0 ? { hot: 1, cold: 1, air: 0, checker: 0 } : {},
    evening: {},
  })),
  deadline: { day: 4, hour: 12 },
};
const prof = ratings => ({ ratings, note: '', min: 0, max: 6, senior: true, inSchedule: true });
const profiles = { ofek: prof({ hot: 8 }), keshem: prof({ cold: 7, hot: 5 }) };
const availability = {
  ofek:   { shifts: { '0-morning': 2 }, submittedAt: 'x' },
  keshem: { shifts: { '0-morning': 1 }, submittedAt: 'x' },
};

function renderBoard() {
  return render(<ScheduleBoard week={WEEK} template={template} profiles={profiles} availability={availability} availabilityLoaded />);
}
const draft = () => mockStore[`draft_${WEEK}`]?.assignments || {};

beforeEach(() => { mockStore = {}; });

jest.mock('../ui/Sheet', () => ({
  Sheet: ({ open, title, children }) => (open ? <div role="dialog" aria-label={title}>{children}</div> : null),
  canAutoFocus: () => false,
}));

test('tap a slot: the list shows who prefers, who can, who cannot', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'פס חם: ריק' }));
  const names = screen.getAllByRole('button', { name: /: (מעדיף|יכול|לא יכול|לא הגיש|לא עובד בפס הזה)$/ }).map(b => b.getAttribute('aria-label'));
  expect(names[0]).toBe('אופק: מעדיף');
  expect(names[1]).toBe('קסם ברכה: יכול');
  expect(names).toContain('דורון: לא הגיש');
});

test('tap a slot, pick a name: the cook is placed', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'פס חם: ריק' }));
  fireEvent.click(screen.getByRole('button', { name: 'אופק: מעדיף' }));
  expect(draft()['0-morning-hot-0']).toEqual({ chefId: 'ofek' });
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('picking a cook against a rule places them and offers undo', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'פס קר: ריק' }));
  fireEvent.click(screen.getByRole('button', { name: 'אופק: לא עובד בפס הזה' }));
  expect(draft()['0-morning-cold-0']).toEqual({ chefId: 'ofek' });
  expect(screen.getByText(/שובץ למרות: לא עובד בפס הזה/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'ביטול' }));
  expect(draft()['0-morning-cold-0']).toBeUndefined();
});

test('auto-assign, approve, then remove from the slot list with undo', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'שיבוץ אוטומטי' }));
  expect(draft()['0-morning-hot-0']).toMatchObject({ chefId: 'ofek', auto: true });
  expect(draft()['0-morning-cold-0']).toMatchObject({ chefId: 'keshem', auto: true });
  fireEvent.click(screen.getByRole('button', { name: 'אישור 2 הצעות' }));
  expect(draft()['0-morning-hot-0']).toEqual({ chefId: 'ofek' });

  fireEvent.click(screen.getByRole('button', { name: 'פס חם: אופק' }));
  fireEvent.click(screen.getByRole('button', { name: 'הוצאת אופק מהמשבצת' }));
  expect(draft()['0-morning-hot-0']).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: 'ביטול' }));
  expect(draft()['0-morning-hot-0']).toEqual({ chefId: 'ofek' });
});

const dt = () => ({ setData: () => {}, getData: () => '', effectAllowed: '', dropEffect: '' });

test('drag a cook onto a slot, then drag them to another slot', () => {
  renderBoard();
  fireEvent.dragStart(screen.getAllByText('קסם ברכה')[0], { dataTransfer: dt() });
  fireEvent.drop(screen.getByRole('button', { name: 'פס קר: ריק' }), { dataTransfer: dt() });
  expect(draft()['0-morning-cold-0']).toEqual({ chefId: 'keshem' });

  // Move keshem (hot level 5) from cold to hot in the same shift: allowed, old slot emptied
  fireEvent.dragStart(screen.getByRole('button', { name: 'פס קר: קסם ברכה' }), { dataTransfer: dt() });
  fireEvent.drop(screen.getByRole('button', { name: 'פס חם: ריק' }), { dataTransfer: dt() });
  expect(draft()['0-morning-hot-0']).toEqual({ chefId: 'keshem' });
  expect(draft()['0-morning-cold-0']).toBeUndefined();
});

test('publish: only after suggestions are approved, then cooks get the slots', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'שיבוץ אוטומטי' }));
  expect(screen.getByRole('button', { name: 'פרסום הסידור' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'אישור 2 הצעות' }));
  fireEvent.click(screen.getByRole('button', { name: 'פרסום הסידור' }));
  expect(mockStore[`schedule_published_${WEEK}`].slots).toEqual({ '0-morning-hot-0': 'ofek', '0-morning-cold-0': 'keshem' });
  expect(screen.getByRole('button', { name: 'עדכון הסידור' })).toBeDisabled();

  // A change after publishing can be published again
  fireEvent.click(screen.getByRole('button', { name: 'פס חם: אופק' }));
  fireEvent.click(screen.getByRole('button', { name: 'הוצאת אופק מהמשבצת' }));
  expect(screen.getByText('יש שינויים שלא פורסמו')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'עדכון הסידור' }));
  expect(mockStore[`schedule_published_${WEEK}`].slots).toEqual({ '0-morning-cold-0': 'keshem' });
});

test('clear the whole board in one tap, with undo', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'שיבוץ אוטומטי' }));
  fireEvent.click(screen.getByRole('button', { name: 'ניקוי הלוח' }));
  expect(draft()).toEqual({});
  expect(screen.getByText('הלוח נוקה (2 משבצות)')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'ביטול' }));
  expect(Object.keys(draft())).toHaveLength(2);
});

test('change the arrival time of one shift, then back to the usual time', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'שעת הגעה ראשון בוקר: 7:45' }));
  fireEvent.change(screen.getByLabelText('שעת הגעה לכל המשמרת ביום הזה'), { target: { value: '09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'שמירה' }));
  expect(mockStore[`draft_${WEEK}`].times).toEqual({ '0-morning': '09:00' });
  fireEvent.click(screen.getByRole('button', { name: 'שעת הגעה ראשון בוקר: 9:00' }));
  fireEvent.click(screen.getByRole('button', { name: 'חזרה לשעה הרגילה (7:45)' }));
  expect(mockStore[`draft_${WEEK}`].times).toEqual({});
});

test('a cook gets their own time and note, and both are published', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'פס חם: ריק' }));
  fireEvent.click(screen.getByRole('button', { name: 'אופק: מעדיף' }));
  fireEvent.click(screen.getByRole('button', { name: 'פס חם: אופק' }));
  fireEvent.change(screen.getByLabelText(/שעת הגעה של אופק/), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText(/הערה לאופק/), { target: { value: 'אחרי הספק ' } });
  fireEvent.click(screen.getByRole('button', { name: 'שמירת שעה והערה' }));
  expect(draft()['0-morning-hot-0']).toEqual({ chefId: 'ofek', time: '10:00', note: 'אחרי הספק' });

  fireEvent.click(screen.getByRole('button', { name: 'פרסום הסידור' }));
  expect(mockStore[`schedule_published_${WEEK}`].details).toEqual({ '0-morning-hot-0': { time: '10:00', note: 'אחרי הספק' } });

  // Replacing the cook drops the note; the board shows unpublished changes
  fireEvent.click(screen.getByRole('button', { name: 'פס חם: אופק' }));
  fireEvent.click(screen.getByRole('button', { name: 'קסם ברכה: יכול' }));
  expect(draft()['0-morning-hot-0']).toEqual({ chefId: 'keshem' });
  expect(screen.getByText('יש שינויים שלא פורסמו')).toBeInTheDocument();
});

test('notes are read, approved, and the late cook gets their time', async () => {
  const { readNotes } = require('../../utils/scheduleNotesApi');
  readNotes.mockResolvedValue({ rules: [{ chefId: 'ofek', type: 'arrive', days: [0], shifts: ['morning'], time: '10:00', station: '' }], unclear: [] });
  const noted = { ...availability, ofek: { ...availability.ofek, note: 'רק מ-10' } };
  render(<ScheduleBoard week={WEEK} template={template} profiles={profiles} availability={noted} availabilityLoaded />);
  fireEvent.click(screen.getByRole('button', { name: 'שיבוץ אוטומטי' }));
  const approve = await screen.findByRole('button', { name: 'שבץ לפי זה' });
  expect(draft()).toEqual({}); // nothing is placed before approval
  fireEvent.click(approve);
  expect(draft()['0-morning-hot-0']).toMatchObject({ chefId: 'ofek', time: '10:00' });

  // The same note is not read again
  fireEvent.click(screen.getByRole('button', { name: 'שיבוץ אוטומטי' }));
  expect(readNotes).toHaveBeenCalledTimes(1);

  fireEvent.dragStart(screen.getByRole('button', { name: /פס חם: אופק/ }), { dataTransfer: dt() });
  fireEvent.drop(screen.getByRole('button', { name: /פס קר: קסם ברכה/ }), { dataTransfer: dt() });
  expect(draft()['0-morning-cold-0']).toMatchObject({ chefId: 'ofek', time: '10:00' }); // same shift, still applies
});

test('when the notes cannot be read, the board can still be filled', async () => {
  require('../../utils/scheduleNotesApi').readNotes.mockRejectedValue(new Error('x'));
  const noted = { ...availability, ofek: { ...availability.ofek, note: 'משהו' } };
  render(<ScheduleBoard week={WEEK} template={template} profiles={profiles} availability={noted} availabilityLoaded />);
  fireEvent.click(screen.getByRole('button', { name: 'שיבוץ אוטומטי' }));
  fireEvent.click(await screen.findByRole('button', { name: 'שיבוץ בלי ההערות' }));
  expect(draft()['0-morning-hot-0']).toMatchObject({ chefId: 'ofek' });
});

test('missing slots are marked after auto-assign; trainee is folded and not counted', () => {
  const t = { ...template, days: template.days.map((d, i) => (i === 0 ? { morning: { hot: 1, trainee: 1, air: 1 } } : d)) };
  render(<ScheduleBoard week={WEEK} template={t} profiles={profiles} availability={availability} availabilityLoaded />);
  expect(screen.queryByRole('button', { name: /התלמדות פס קר: / })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'שיבוץ אוטומטי' }));
  expect(screen.getByRole('button', { name: 'פס אוויר: חסר' })).toBeInTheDocument();
  expect(screen.getByText(/^חסרות/, { selector: 'p' }).textContent).toBe('חסרות 1: אוויר א׳ בוקר.');
  fireEvent.click(screen.getByRole('button', { name: 'התלמדות פס קר' }));
  expect(screen.getByRole('button', { name: 'התלמדות פס קר: ריק' })).toBeInTheDocument();
});

test('tap a cook name: what they submitted, with the note', () => {
  const noted = { ...availability, ofek: { ...availability.ofek, wanted: 3, note: 'ערבים רק מ-4:30' } };
  render(<ScheduleBoard week={WEEK} template={template} profiles={profiles} availability={noted} availabilityLoaded />);
  fireEvent.click(screen.getByRole('button', { name: /^אופק.*0\/6/ }));
  const sheet = screen.getByRole('dialog');
  expect(sheet).toHaveTextContent('בוקר: מעדיף');
  expect(sheet).toHaveTextContent('3 משמרות');
  expect(sheet).toHaveTextContent('הערה: ערבים רק מ-4:30');
});

test('dragging to another shift drops the time that came from the note', () => {
  const t = { ...template, days: template.days.map((d, i) => (i === 0 ? { morning: { hot: 1 }, evening: { hot: 1 } } : d)) };
  mockStore[`draft_${WEEK}`] = { assignments: { '0-morning-hot-0': { chefId: 'ofek', time: '10:00', timeFromNote: true } } };
  render(<ScheduleBoard week={WEEK} template={t} profiles={profiles} availability={availability} availabilityLoaded />);
  fireEvent.dragStart(screen.getByRole('button', { name: 'פס חם: אופק' }), { dataTransfer: dt() });
  fireEvent.drop(screen.getByRole('button', { name: 'פס חם: ריק' }), { dataTransfer: dt() });
  expect(draft()['0-evening-hot-0']).toEqual({ chefId: 'ofek' });
});

test('computer table: trainee is last and folded', () => {
  const original = window.matchMedia;
  window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  const t = { ...template, days: template.days.map((d, i) => (i === 0 ? { morning: { hot: 1, trainee: 1 }, evening: { hot: 1 } } : d)) };
  render(<ScheduleBoard week={WEEK} template={t} profiles={profiles} availability={availability} availabilityLoaded />);
  const fold = screen.getByRole('button', { name: 'התלמדות פס קר' });
  expect(fold).toHaveAttribute('aria-expanded', 'false');
  const evening = screen.getAllByText('משמרת ערב')[0];
  expect(evening.compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByRole('button', { name: /התלמדות פס קר: / })).toBeNull();
  fireEvent.click(fold);
  expect(screen.getByRole('button', { name: 'התלמדות פס קר: ריק' })).toBeInTheDocument();
  window.matchMedia = original;
});

test('write a note on a day: it is published to the cooks', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'פס חם: ריק' }));
  fireEvent.click(screen.getByRole('button', { name: 'אופק: מעדיף' }));
  fireEvent.click(screen.getByRole('button', { name: 'פרסום הסידור' }));
  fireEvent.click(screen.getByRole('button', { name: 'הערה ליום שלישי' }));
  fireEvent.change(screen.getByLabelText(/הערה ליום הזה/), { target: { value: 'אירוע ראמן' } });
  fireEvent.click(screen.getByRole('button', { name: 'שמירה' }));
  fireEvent.click(screen.getByRole('button', { name: 'עדכון הסידור' }));
  expect(mockStore[`schedule_published_${WEEK}`].dayNotes).toEqual({ 2: 'אירוע ראמן' });
});
