import { render, screen, fireEvent } from '@testing-library/react';
import Timers from '../components/Timers';
import { shortcutUrl } from './iphoneTimer';

jest.mock('./iphoneTimer', () => {
  const real = jest.requireActual('./iphoneTimer');
  return { ...real, startIphoneTimer: jest.fn() };
});
jest.mock('./push', () => ({ usePush: () => ({ status: 'hidden' }), timerPushStart: async () => false, timerPushStop: async () => false }));
jest.mock('../components/PushControls', () => ({ PushMenuRow: () => null }));
jest.mock('../components/PrepCelebrations', () => ({ UndoToast: () => null }));
const { startIphoneTimer } = require('./iphoneTimer');

const asDevice = ua => Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
beforeEach(() => { localStorage.clear(); startIphoneTimer.mockClear(); });

test('the link carries the seconds, or nothing so the iPhone asks', () => {
  expect(shortcutUrl(360)).toBe('shortcuts://run-shortcut?name=KitchenTimer&input=text&text=360');
  expect(shortcutUrl()).toBe('shortcuts://run-shortcut?name=KitchenTimer');
});

test('off by default; once switched on, the iPhone runs the timer instead of the app', () => {
  asDevice('iPhone');
  render(<Timers color="#3B82F6" />);
  fireEvent.click(screen.getByText('ביצים רכות'));
  expect(startIphoneTimer).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('switch'));
  expect(screen.getByRole('link', { name: 'הוסף את הקיצור לטלפון' }).href).toContain('icloud.com/shortcuts/');
  fireEvent.click(screen.getByText('ביצים קשות'));
  expect(startIphoneTimer).toHaveBeenCalledWith(600);
  const saved = JSON.parse(localStorage.getItem('villa_akadia_timers'));
  expect(saved.map(t => t.name)).toEqual(['ביצים רכות']); // only the one started before
  fireEvent.click(screen.getByText('זמן אחר'));
  expect(startIphoneTimer).toHaveBeenLastCalledWith();
});

test('no switch on other devices', () => {
  asDevice('Android');
  render(<Timers color="#3B82F6" />);
  expect(screen.queryByRole('switch')).toBeNull();
});
