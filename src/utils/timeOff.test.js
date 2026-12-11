import { offDaysOf, isLate, newRequest, rangeLabel, dayCount } from './timeOff';

test('approved days inside the week only, pending and declined ignored', () => {
  const timeOff = {
    ofek: [{ from: '2026-12-05', to: '2026-12-07', status: 'approved' }, { from: '2026-12-10', to: '2026-12-10', status: 'pending' }],
    keshem: [{ from: '2026-12-12', to: '2026-12-20', status: 'approved' }, { from: '2026-12-08', to: '2026-12-08', status: 'declined' }],
  };
  const off = offDaysOf(timeOff, '2026-12-06');
  expect([...off.ofek]).toEqual([0, 1]);
  expect([...off.keshem]).toEqual([6]);
});

test('late = less than 7 days ahead; a new request is pending and keeps the order of dates', () => {
  expect(isLate('2026-12-12', '2026-12-06')).toBe(true);
  expect(isLate('2026-12-13', '2026-12-06')).toBe(false);
  const r = newRequest({ from: '2026-12-20', to: '2026-12-18', note: ' חתונה ' }, new Date('2026-12-06T10:00:00'));
  expect(r).toMatchObject({ from: '2026-12-20', to: '2026-12-20', note: 'חתונה', status: 'pending', late: false });
  expect(rangeLabel({ from: '2026-12-20', to: '2026-12-22' })).toBe('20.12 עד 22.12');
  expect(dayCount({ from: '2026-12-30', to: '2027-01-02' })).toBe(4);
});
