import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TimeOffTab, TimeOffAdmin } from './TimeOff';

let mockStore = {};
jest.mock('../../hooks/useFirestoreDoc', () => ({
  useFirestoreDoc: (docId, fallback) => [mockStore[docId] ?? fallback, () => {}, { loaded: true, error: null }],
}));
jest.mock('../../context/TenantContext', () => ({ useTenantId: () => 't' }));
const mockAdd = jest.fn(() => Promise.resolve());
const mockUpdate = jest.fn(() => Promise.resolve());
jest.mock('../../utils/timeOffApi', () => ({ addTimeOff: (...a) => mockAdd(...a), updateTimeOff: (...a) => mockUpdate(...a) }));
const mockNotify = jest.fn();
jest.mock('../../utils/push', () => ({ notifyTimeOff: (...a) => mockNotify(...a) }));
jest.mock('../ui/Sheet', () => ({
  Sheet: ({ open, title, children }) => (open ? <div role="dialog" aria-label={title}>{children}</div> : null),
  canAutoFocus: () => false,
}));

beforeEach(() => {
  mockStore = {}; mockAdd.mockClear(); mockUpdate.mockClear(); mockNotify.mockClear();
  jest.useFakeTimers(); jest.setSystemTime(new Date('2026-12-06T10:00:00'));
});
afterEach(() => jest.useRealTimers());

test('cook: ask for days off; a close date is marked late', async () => {
  render(<TimeOffTab chefId="ofek" />);
  expect(screen.getByText('אין בקשות חופש')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'בקשת חופש' }));
  fireEvent.change(screen.getByLabelText('מתאריך'), { target: { value: '2026-12-09' } });
  expect(screen.getByLabelText('עד תאריך')).toHaveValue('2026-12-09');
  expect(screen.getByText(/תסומן "באיחור"/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('עד תאריך'), { target: { value: '2026-12-10' } });
  fireEvent.click(screen.getByRole('button', { name: 'שליחת הבקשה' }));
  await waitFor(() => expect(mockAdd).toHaveBeenCalled());
  expect(mockAdd.mock.calls[0][2]).toMatchObject({ from: '2026-12-09', to: '2026-12-10', status: 'pending', late: true });
});

test('cook: sees status and the manager message, can cancel', async () => {
  mockStore.time_off_ofek = { requests: [
    { id: '1', from: '2026-12-20', to: '2026-12-22', status: 'approved', message: 'תהנה' },
    { id: '2', from: '2026-11-01', to: '2026-11-02', status: 'approved' },
  ] };
  render(<TimeOffTab chefId="ofek" />);
  expect(screen.getByText('20.12 עד 22.12')).toBeInTheDocument();
  expect(screen.getByText('אושר')).toBeInTheDocument();
  expect(screen.getByText('מהמנהל: תהנה')).toBeInTheDocument();
  expect(screen.getByText('חופשים קודמים')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'ביטול הבקשה' }));
  await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('t', 'ofek', '1', { status: 'cancelled' }));
});

test('manager: approve with a message, the cook is notified', async () => {
  const timeOff = { keshem: [{ id: '5', from: '2026-12-09', to: '2026-12-09', status: 'pending', late: true, note: 'רופא' }] };
  render(<TimeOffAdmin timeOff={timeOff} loaded />);
  expect(screen.getByText('באיחור')).toBeInTheDocument();
  expect(screen.getByText('רופא')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('הודעה לקסם ברכה'), { target: { value: 'בסדר' } });
  fireEvent.click(screen.getByRole('button', { name: 'אישור החופש של קסם ברכה' }));
  await waitFor(() => expect(mockNotify).toHaveBeenCalled());
  expect(mockUpdate.mock.calls[0].slice(0, 3)).toEqual(['t', 'keshem', '5']);
  expect(mockUpdate.mock.calls[0][3]).toMatchObject({ status: 'approved', message: 'בסדר' });
  expect(mockNotify.mock.calls[0][2]).toBe(true);
});
