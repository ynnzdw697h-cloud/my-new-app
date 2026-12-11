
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
const mockNotify = jest.fn();
jest.mock('../../utils/push', () => ({ notifySchedule: (...a) => mockNotify(...a) }));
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

// The phone opens on today: pin the date to the board's Sunday
beforeEach(() => { mockStore = {}; mockNotify.mockReset(); jest.useFakeTimers(); jest.setSystemTime(new Date('2026-12-06T10:00:00')); });
afterEach(() => jest.useRealTimers());

jest.mock('../ui/Sheet', () => ({
  Sheet: ({ open, title, children }) => (open ? <div role="dialog" aria-label={title}>{children}</div> : null),
  canAutoFocus: () => false,
}));

test('tap a slot: the list shows who prefers, who can, who cannot', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'פס חם, משמרת בוקר: פתוחה' }));
  const names = screen.getAllByRole('button', { name: /: (מעדיף|יכול|לא יכול|לא הגיש|לא עובד בפס הזה)$/ }).map(b => b.getAttribute('aria-label'));
  expect(names[0]).toBe('אופק: מעדיף');
  expect(names[1]).toBe('קסם ברכה: יכול');
  expect(names).toContain('דורון: לא הגיש');
});

test('tap a slot, pick a name: the cook is placed', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'פס חם, משמרת בוקר: פתוחה' }));
  fireEvent.click(screen.getByRole('button', { name: 'אופק: מעדיף' }));
  expect(draft()['0-morning-hot-0']).toEqual({ chefId: 'ofek' });
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('picking a cook against a rule places them and offers undo', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'פס קר, משמרת בוקר: פתוחה' }));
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

  fireEvent.click(screen.getByRole('button', { name: /^אופק: פס חם/ }));
  fireEvent.click(screen.getByRole('button', { name: 'הוצאת אופק מהמשבצת' }));
  expect(draft()['0-morning-hot-0']).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: 'ביטול' }));
  expect(draft()['0-morning-hot-0']).toEqual({ chefId: 'ofek' });
});

// Dragging works on a computer screen
function wideScreen() {
  const original = window.matchMedia;
  window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  return () => { window.matchMedia = original; };
}
const dt = () => ({ setData: () => {}, getData: () => '', effectAllowed: '', dropEffect: '' });

test('drag a cook onto a slot, then drag them to another slot', () => {
  const restore = wideScreen();
  renderBoard();
  fireEvent.dragStart(screen.getAllByText('קסם ברכה')[0], { dataTransfer: dt() });
  fireEvent.drop(screen.getByRole('button', { name: 'פס קר, משמרת בוקר: פתוחה' }), { dataTransfer: dt() });
  expect(draft()['0-morning-cold-0']).toEqual({ chefId: 'keshem' });

  // Move keshem (hot level 5) from cold to hot in the same shift: allowed, old slot emptied
  fireEvent.dragStart(screen.getByRole('button', { name: /^קסם ברכה: פס קר/ }), { dataTransfer: dt() });
  fireEvent.drop(screen.getByRole('button', { name: 'פס חם, משמרת בוקר: פתוחה' }), { dataTransfer: dt() });
  expect(draft()['0-morning-hot-0']).toEqual({ chefId: 'keshem' });
  expect(draft()['0-morning-cold-0']).toBeUndefined();
  restore();
});

test('publish: only after suggestions are approved, then cooks get the slots', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'שיבוץ אוטומטי' }));
  expect(screen.getByRole('button', { name: 'פרסום הסידור' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'אישור 2 הצעות' }));
  fireEvent.click(screen.getByRole('button', { name: 'פרסום הסידור' })); fireEvent.click(screen.getByRole('button', { name: 'פרסום' }));
  expect(mockStore[`schedule_published_${WEEK}`].slots).toEqual({ '0-morning-hot-0': 'ofek', '0-morning-cold-0': 'keshem' });
  expect(screen.getByRole('button', { name: 'פרסום השינויים' })).toBeDisabled();

  // A change after publishing can be published again
  fireEvent.click(screen.getByRole('button', { name: /^אופק: פס חם/ }));
  fireEvent.click(screen.getByRole('button', { name: 'הוצאת אופק מהמשבצת' }));
  expect(screen.getByText(/שינויים שלא פורסמו$/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'פרסום השינויים' })); fireEvent.click(screen.getByRole('button', { name: 'פרסום' }));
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
  fireEvent.click(screen.getByRole('button', { name: 'פס חם, משמרת בוקר: פתוחה' }));
  fireEvent.click(screen.getByRole('button', { name: 'אופק: מעדיף' }));
  fireEvent.click(screen.getByRole('button', { name: /^אופק: פס חם/ }));
  fireEvent.change(screen.getByLabelText(/שעת הגעה של אופק/), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText(/הערה לאופק/), { target: { value: 'אחרי הספק ' } });
  fireEvent.click(screen.getByRole('button', { name: 'שמירת שעה והערה' }));
  expect(draft()['0-morning-hot-0']).toEqual({ chefId: 'ofek', time: '10:00', note: 'אחרי הספק' });

  fireEvent.click(screen.getByRole('button', { name: 'פרסום הסידור' })); fireEvent.click(screen.getByRole('button', { name: 'פרסום' }));
  expect(mockStore[`schedule_published_${WEEK}`].details).toEqual({ '0-morning-hot-0': { time: '10:00', note: 'אחרי הספק' } });

  // Replacing the cook drops the note; the board shows unpublished changes
  fireEvent.click(screen.getByRole('button', { name: /^אופק: פס חם/ }));
  fireEvent.click(screen.getByRole('button', { name: 'קסם ברכה: יכול' }));
  expect(draft()['0-morning-hot-0']).toEqual({ chefId: 'keshem' });
  expect(screen.getByText(/שינויים שלא פורסמו$/)).toBeInTheDocument();
});

test('notes are read, approved, and the late cook gets their time', async () => {
  const { readNotes } = require('../../utils/scheduleNotesApi');
  readNotes.mockResolvedValue({ rules: [{ chefId: 'ofek', type: 'arrive', days: [0], shifts: ['morning'], time: '10:00', station: '' }], unclear: [] });
  const noted = { ...availability, ofek: { ...availability.ofek, note: 'רק מ-10' } };
  const restore = wideScreen();
  render(<ScheduleBoard week={WEEK} template={template} profiles={profiles} availability={noted} availabilityLoaded />);
  fireEvent.click(screen.getByRole('button', { name: 'שיבוץ אוטומטי' }));
  const approve = await screen.findByRole('button', { name: 'שבץ לפי זה' });
  expect(draft()).toEqual({}); // nothing is placed before approval
  fireEvent.click(approve);
  expect(draft()['0-morning-hot-0']).toMatchObject({ chefId: 'ofek', time: '10:00' });

  // The same note is not read again
  fireEvent.click(screen.getByRole('button', { name: 'שיבוץ אוטומטי' }));
  expect(readNotes).toHaveBeenCalledTimes(1);

  fireEvent.dragStart(screen.getByRole('button', { name: /^אופק: פס חם/ }), { dataTransfer: dt() });
  fireEvent.drop(screen.getByRole('button', { name: /^קסם ברכה: פס קר/ }), { dataTransfer: dt() });
  expect(draft()['0-morning-cold-0']).toMatchObject({ chefId: 'ofek', time: '10:00' }); // same shift, still applies
  restore();
});

test('when the notes cannot be read, the board can still be filled', async () => {
  require('../../utils/scheduleNotesApi').readNotes.mockRejectedValue(new Error('x'));
  const noted = { ...availability, ofek: { ...availability.ofek, note: 'משהו' } };
  render(<ScheduleBoard week={WEEK} template={template} profiles={profiles} availability={noted} availabilityLoaded />);
  fireEvent.click(screen.getByRole('button', { name: 'שיבוץ אוטומטי' }));
  fireEvent.click(await screen.findByRole('button', { name: 'שיבוץ בלי ההערות' }));
  expect(draft()['0-morning-hot-0']).toMatchObject({ chefId: 'ofek' });
});

test('missing slots are marked after auto-assign; trainee is never missing', () => {
  const t = { ...template, days: template.days.map((d, i) => (i === 0 ? { morning: { hot: 1, trainee: 1, air: 1 } } : d)) };
  render(<ScheduleBoard week={WEEK} template={t} profiles={profiles} availability={availability} availabilityLoaded />);
  fireEvent.click(screen.getByRole('button', { name: 'שיבוץ אוטומטי' }));
  expect(screen.getByRole('button', { name: 'פס אוויר, משמרת בוקר: חסר' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /אזהרות/ }));
  expect(screen.getByText(/^חסרות/, { selector: 'p' }).textContent).toBe('חסרות 1: אוויר א׳ בוקר.');
  expect(screen.getByRole('button', { name: 'התלמדות פס קר, משמרת בוקר: פתוחה' })).toBeInTheDocument();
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
  const restore = wideScreen();
  render(<ScheduleBoard week={WEEK} template={t} profiles={profiles} availability={availability} availabilityLoaded />);
  fireEvent.dragStart(screen.getByRole('button', { name: /^אופק: פס חם/ }), { dataTransfer: dt() });
  fireEvent.drop(screen.getByRole('button', { name: 'פס חם, משמרת ערב: פתוחה' }), { dataTransfer: dt() });
  expect(draft()['0-evening-hot-0']).toEqual({ chefId: 'ofek' });
  restore();
});

test('computer, by station: a cook on two stations has a row in each, showing only that station', () => {
  const t = { ...template, days: template.days.map((d, i) => (i === 0 ? { morning: { hot: 1, cold: 1 }, evening: { cold: 1 } } : d)) };
  mockStore[`draft_${WEEK}`] = { assignments: { '0-morning-hot-0': { chefId: 'keshem' }, '0-evening-cold-0': { chefId: 'keshem' } } };
  const restore = wideScreen();
  render(<ScheduleBoard week={WEEK} template={t} profiles={profiles} availability={availability} availabilityLoaded />);
  expect(screen.getAllByText('קסם ברכה')).toHaveLength(2);
  const hot = screen.getByRole('button', { name: /^קסם ברכה: פס חם/ });
  const cold = screen.getByRole('button', { name: /^קסם ברכה: פס קר/ });
  const coldHeader = screen.getByText('פס קר', { selector: 'span' });
  expect(hot.compareDocumentPosition(coldHeader) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(coldHeader.compareDocumentPosition(cold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  // By cook: one row, both shifts
  fireEvent.click(screen.getByRole('tab', { name: 'לפי טבחים' }));
  expect(screen.getAllByText('קסם ברכה')).toHaveLength(1);
  expect(screen.getByRole('button', { name: /^קסם ברכה: פס חם/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^קסם ברכה: פס קר/ })).toBeInTheDocument();
  restore();
});

test('phone, by cook: open shifts on top, and a free day says what the cook can do', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('tab', { name: 'לפי טבחים' }));
  expect(screen.getByText('טבחים')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'פס חם, משמרת בוקר: פתוחה' })).toBeInTheDocument();
  // ofek submitted only Sunday morning
  expect(screen.getByRole('button', { name: 'שיבוץ אופק ביום ראשון' })).toHaveTextContent('רק בוקר');
});

test('write a note on a day: it is published to the cooks', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'פס חם, משמרת בוקר: פתוחה' }));
  fireEvent.click(screen.getByRole('button', { name: 'אופק: מעדיף' }));
  fireEvent.click(screen.getByRole('button', { name: 'פרסום הסידור' })); fireEvent.click(screen.getByRole('button', { name: 'פרסום' }));
  fireEvent.click(screen.getByRole('button', { name: 'הערה ליום ראשון' }));
  fireEvent.change(screen.getByLabelText(/הערה ליום הזה/), { target: { value: 'אירוע ראמן' } });
  fireEvent.click(screen.getByRole('button', { name: 'שמירה' }));
  fireEvent.click(screen.getByRole('button', { name: 'פרסום השינויים' })); fireEvent.click(screen.getByRole('button', { name: 'פרסום' }));
  expect(mockStore[`schedule_published_${WEEK}`].dayNotes).toEqual({ 0: 'אירוע ראמן' });
});

// ── Top bar and empty-day cells ──
test('people board: every empty slot is an open shift, every cook has a row', () => {
  renderBoard();
  expect(screen.getByRole('button', { name: 'פס חם, משמרת בוקר: פתוחה' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'פס קר, משמרת בוקר: פתוחה' })).toBeInTheDocument();
  expect(screen.getByText('טיוטה · עוד לא פורסם')).toBeInTheDocument();
  expect(screen.getAllByText('0/6 משמרות')).toHaveLength(2);
});

test('people board: tap a cook\'s empty day, pick a slot: placed as a draft chip', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'שיבוץ אופק ביום ראשון' }));
  fireEvent.click(screen.getByRole('button', { name: 'פס חם, משמרת בוקר: מעדיף' }));
  expect(draft()['0-morning-hot-0']).toEqual({ chefId: 'ofek' });
  expect(screen.getByRole('button', { name: 'אופק: פס חם, משמרת בוקר 7:45 (טיוטה)' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'פס חם, משמרת בוקר: פתוחה' })).toBeNull();
});

test('people board: a published shift is no longer hatched; a change shows in the top bar', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'פס חם, משמרת בוקר: פתוחה' }));
  fireEvent.click(screen.getByRole('button', { name: 'אופק: מעדיף' }));
  fireEvent.click(screen.getByRole('button', { name: 'פרסום הסידור' })); fireEvent.click(screen.getByRole('button', { name: 'פרסום' }));
  expect(screen.getByRole('button', { name: 'אופק: פס חם, משמרת בוקר 7:45' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'פס קר, משמרת בוקר: פתוחה' }));
  fireEvent.click(screen.getByRole('button', { name: 'קסם ברכה: יכול' }));
  expect(screen.getByText('1 שינויים שלא פורסמו')).toBeInTheDocument();
});

test('board: a cook has a row under every station they have a level on, and can be taken off one for this week', () => {
  const restore = wideScreen();
  renderBoard();
  // קסם: cold 7, hot 5 → in both stations without being placed anywhere
  expect(screen.getAllByRole('button', { name: /^שיבוץ קסם ברכה ביום ראשון$/ })).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'הסרת קסם ברכה מפס חם לשבוע הזה' }));
  expect(screen.getAllByRole('button', { name: /^שיבוץ קסם ברכה ביום ראשון$/ })).toHaveLength(1);
  expect(mockStore[`draft_${WEEK}`].hidden).toEqual({ hot: ['keshem'] });
  expect(screen.getByText('קסם ברכה הוסר מפס חם לשבוע הזה')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /ביטול/ }));
  expect(screen.getAllByRole('button', { name: /^שיבוץ קסם ברכה ביום ראשון$/ })).toHaveLength(2);
  restore();
});

test('publish window: first time tells everyone working; an update lists what changed and notifies only them', () => {
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'פס חם, משמרת בוקר: פתוחה' }));
  fireEvent.click(screen.getByRole('button', { name: 'אופק: מעדיף' }));
  fireEvent.click(screen.getByRole('button', { name: 'פס קר, משמרת בוקר: פתוחה' }));
  fireEvent.click(screen.getByRole('button', { name: 'קסם ברכה: יכול' }));
  fireEvent.click(screen.getByRole('button', { name: 'פרסום הסידור' }));
  const first = screen.getByRole('dialog', { name: 'פרסום הסידור' });
  expect(first).toHaveTextContent('2 משמרות ל-2 טבחים');
  expect(screen.getByRole('radio', { name: /כל מי שעובד השבוע/ })).toHaveAttribute('aria-checked', 'true');
  expect(screen.queryByRole('radio', { name: /רק מי שהשתנה/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'פרסום' }));
  const pub = mockStore[`schedule_published_${WEEK}`];
  expect(pub.changedFor.sort()).toEqual(['keshem', 'ofek']);
  expect(mockNotify).toHaveBeenCalledWith(WEEK, pub.version, expect.arrayContaining(['ofek', 'keshem']), false);
  expect(screen.getByText(/התראה ל-2 טבחים/)).toBeInTheDocument();

  // Take אופק off hot: only he changed
  mockNotify.mockReset();
  fireEvent.click(screen.getByRole('button', { name: /^אופק: פס חם/ }));
  fireEvent.click(screen.getByRole('button', { name: 'הוצאת אופק מהמשבצת' }));
  fireEvent.click(screen.getByRole('button', { name: 'פרסום השינויים' }));
  const dialog = screen.getByRole('dialog', { name: 'פרסום השינויים' });
  expect(dialog).toHaveTextContent('מה השתנה ל-1 טבחים');
  expect(dialog).toHaveTextContent('א׳ בוקר · פס חם: בוטלה');
  expect(screen.getByRole('radio', { name: /רק מי שהשתנה לו משהו/ })).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(screen.getByRole('radio', { name: 'בלי התראה' }));
  fireEvent.click(screen.getByRole('button', { name: 'פרסום' }));
  expect(mockNotify).not.toHaveBeenCalled();
  expect(mockStore[`schedule_published_${WEEK}`].changedFor).toEqual(['ofek']);
});

test('copy last week: only on an empty board, as suggestions, without a cook who cannot work', () => {
  mockStore['schedule_published_2026-11-29'] = { slots: { '0-morning-hot-0': 'ofek', '0-morning-cold-0': 'yamski' } };
  renderBoard();
  fireEvent.click(screen.getByRole('button', { name: 'העתקה מהשבוע הקודם' }));
  // דורון did not submit, so he is not "cannot": copied; אופק prefers: copied
  expect(draft()['0-morning-hot-0']).toEqual({ chefId: 'ofek', auto: true, reason: 'כמו בשבוע הקודם' });
  expect(draft()['0-morning-cold-0']).toMatchObject({ chefId: 'yamski', auto: true });
  expect(screen.queryByRole('button', { name: 'העתקה מהשבוע הקודם' })).toBeNull();
  expect(screen.getByRole('button', { name: 'אישור 2 הצעות' })).toBeInTheDocument();
});

test('copy last week skips a cook who said they cannot', () => {
  mockStore['schedule_published_2026-11-29'] = { slots: { '0-morning-hot-0': 'ofek' } };
  render(<ScheduleBoard week={WEEK} template={template} profiles={profiles}
    availability={{ ...availability, ofek: { shifts: { '0-morning': 0 }, submittedAt: 'x' } }} availabilityLoaded />);
  fireEvent.click(screen.getByRole('button', { name: 'העתקה מהשבוע הקודם' }));
  expect(draft()['0-morning-hot-0']).toBeUndefined();
  expect(screen.getByText('הועתקו 0 משמרות מהשבוע הקודם, 1 דולגו כי הטבח לא יכול או בחופש')).toBeInTheDocument();
});

test('approved time off: auto-assign skips the cook, the board says "בחופש"', () => {
  const restore = wideScreen();
  render(<ScheduleBoard week={WEEK} template={template} profiles={profiles} availability={availability} availabilityLoaded
    timeOff={{ ofek: [{ id: '1', from: '2026-12-06', to: '2026-12-06', status: 'approved' }] }} />);
  expect(screen.getAllByText('בחופש').length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: 'שיבוץ אוטומטי' }));
  expect(draft()['0-morning-hot-0']?.chefId).not.toBe('ofek');
  restore();
});
