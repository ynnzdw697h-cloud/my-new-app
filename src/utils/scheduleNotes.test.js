import { autoAssign, blockReason, scheduleWarnings, withNoteDetails } from './scheduler';
import { activeRules, notesChanged } from './scheduleNotes';
import { defaultProfile, slotKey } from '../data/schedule';

jest.mock('../../api/_team', () => ({ requireAuth: jest.fn() }));
jest.mock('@anthropic-ai/sdk', () => {
  const create = jest.fn();
  function Anthropic() { return { beta: { messages: { create } } }; }
  return { __esModule: true, default: Anthropic, create };
});

const prof = (ratings, extra = {}) => ({ ...defaultProfile(), ratings, ...extra });
const shifts = keys => ({ shifts: Object.fromEntries(keys.map(k => [k, 1])) });
const rule = (chefId, type, extra = {}) => ({ chefId, type, days: [], shifts: [], time: '', station: '', ...extra });
const arrive = chefId => rule(chefId, 'arrive', { shifts: ['evening'], time: '16:30' });
const template = counts => ({ days: Array.from({ length: 7 }, (_, d) => (d === 1 ? counts : {})) });
const HOT = slotKey(1, 'evening', 'hot', 0);
const slot = { key: HOT, day: 1, shift: 'evening', station: 'hot' };

test('an on-time cook comes first, even with a lower rating', () => {
  const { assignments } = autoAssign({
    template: template({ evening: { hot: 1 } }), assignments: {}, rules: [arrive('a')],
    profiles: { a: prof({ hot: 9 }), b: prof({ hot: 3 }) }, availability: { a: shifts(['1-evening']), b: shifts(['1-evening']) },
  });
  expect(assignments[HOT].chefId).toBe('b');
});

test('a late cook who is the only one gets their time, with a short handover warning', () => {
  const t = template({ morning: { hot: 1 }, evening: { hot: 1 } });
  const profiles = { a: prof({ hot: 9 }), m: prof({ hot: 5 }) };
  const availability = { a: shifts(['1-evening']), m: shifts(['1-morning']) };
  const rules = [arrive('a')];
  const { assignments } = autoAssign({ template: t, assignments: {}, profiles, availability, rules });
  expect(assignments[HOT]).toMatchObject({ chefId: 'a', time: '16:30', timeFromNote: true });
  const texts = a => scheduleWarnings({ template: t, assignments: a, profiles, availability, rules }).map(w => w.text);
  expect(texts(assignments)).toContain('יום ב׳: טבח פס חם ערב מגיע ב-16:30. פס חם בוקר ימשוך קצת יותר.');
  expect(texts({ [HOT]: assignments[HOT] })).toContain('יום ב׳: טבח פס חם ערב מגיע ב-16:30. ואין מי שימשוך מהבוקר.');
});

test('a note cannot open a shift marked as not available, and a late cook skips the 12:00 checker', () => {
  const ctx = { profiles: { a: prof({ hot: 9, checker: 9 }) }, availability: { a: shifts([]) }, assignments: {}, rules: [rule('a', 'prefer')] };
  expect(blockReason('a', slot, ctx)).toBe('סימן שלא יכול');
  const checker = { key: slotKey(1, 'evening', 'checker', 0), day: 1, shift: 'evening', station: 'checker' };
  expect(blockReason('a', checker, { ...ctx, availability: { a: shifts(['1-evening']) }, rules: [arrive('a')] })).toMatch('מגיע רק');
});

test('a time the manager typed is never replaced', () => {
  expect(withNoteDetails({ chefId: 'a', time: '15:30' }, slot, [arrive('a')], {}).time).toBe('15:30');
  expect(withNoteDetails({ chefId: 'a', manualTime: true }, slot, [arrive('a')], {}).time).toBeUndefined();
  expect(withNoteDetails({ chefId: 'a', time: '16:30', timeFromNote: true }, slot, [], {}).time).toBeUndefined();
});

test('the number of shifts a cook asked for counts', () => {
  const t = { days: Array.from({ length: 7 }, (_, d) => (d < 2 ? { morning: { hot: 1 } } : {})) };
  const both = shifts(['0-morning', '1-morning']);
  const { assignments } = autoAssign({
    template: t, assignments: {},
    profiles: { a: prof({ hot: 9 }), b: prof({ hot: 6 }) }, availability: { a: { ...both, wanted: 1 }, b: both },
  });
  expect(Object.values(assignments).map(x => x.chefId).sort()).toEqual(['a', 'b']);
});

test('approved rules stop counting once the note changes or they are switched off', () => {
  const note = { chefId: 'a', weekNote: 'x', managerNote: '' };
  const stored = { notes: [note], rules: [arrive('a'), { ...rule('a', 'block'), off: true }] };
  expect(notesChanged([note], stored)).toBe(false);
  expect(activeRules([note], stored)).toEqual([arrive('a')]);
  expect(notesChanged([{ ...note, weekNote: 'y' }], stored)).toBe(true);
  expect(activeRules([{ ...note, weekNote: 'y' }], stored)).toEqual([]);
});

describe('/api/schedule-notes', () => {
  const handler = require('../../api/schedule-notes');
  const { requireAuth } = require('../../api/_team');
  const { create } = require('@anthropic-ai/sdk');
  const call = async body => {
    const res = { status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await handler({ method: 'POST', body, headers: {} }, res);
    return res;
  };
  const notes = [{ chefId: 'andrei', weekNote: 'ערבים רק מ-4:30', managerNote: '' }];
  const reply = (data, stop = 'end_turn') => ({ stop_reason: stop, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(data) }] });
  beforeEach(() => { create.mockReset(); requireAuth.mockResolvedValue({ admin: true }); jest.spyOn(console, 'error').mockImplementation(() => {}); });

  test('only a manager', async () => {
    requireAuth.mockResolvedValue({ admin: false });
    expect((await call({ notes })).code).toBe(403);
    expect(create).not.toHaveBeenCalled();
  });

  test('sends codes instead of names, and drops or flags bad rules', async () => {
    create.mockResolvedValue(reply({
      rules: [
        { cook: 'c1', type: 'arrive', days: [], shifts: [], time: '16:30', station: '' },
        { cook: 'c1', type: 'arrive', days: [], shifts: [], time: '4pm', station: '' },
        { cook: 'c9', type: 'block', days: [], shifts: [], time: '', station: '' },
        { cook: 'c1', type: 'block', days: [12], shifts: [], time: '', station: '' },
      ],
      unclear: [],
    }));
    const res = await call({ notes });
    expect(create.mock.calls[0][0].messages[0].content).not.toContain('andrei');
    expect(res.body.rules).toEqual([{ chefId: 'andrei', type: 'arrive', days: [], shifts: ['evening'], time: '16:30', station: '' }]);
    expect(res.body.unclear).toHaveLength(2);
  });

  test('an hour written as 4:30 is read as the afternoon', async () => {
    const r = (shifts, time) => ({ cook: 'c1', type: 'arrive', days: [], shifts, time, station: '' });
    create.mockResolvedValue(reply({ rules: [r(['evening'], '04:30'), r([], '04:30'), r(['evening'], '08:00')], unclear: [] }));
    const res = await call({ notes });
    expect(res.body.rules.map(x => [x.shifts[0], x.time])).toEqual([['evening', '16:30'], ['evening', '16:30'], ['evening', '20:00']]);
  });

  test('a refusal or a broken reply means the notes were not read', async () => {
    create.mockResolvedValue(reply({}, 'refusal'));
    expect((await call({ notes })).code).toBe(502);
  });
});
