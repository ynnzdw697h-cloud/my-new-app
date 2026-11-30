import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PushCard, PushMenuRow } from './PushControls';
import { initPush } from '../utils/push';
import { act } from 'react';

jest.mock('../firebase', () => ({
  auth: { currentUser: { uid: 'villa:ofek', getIdToken: async () => 't' } },
}));

const sub = { unsubscribe: async () => true, endpoint: 'https://web.push.apple.com/x', toJSON: () => ({ endpoint: 'https://web.push.apple.com/x' }) };
let calls;

function setup({ permission = 'default' } = {}) {
  calls = [];
  localStorage.clear();
  global.fetch = jest.fn(async (url, opts) => {
    calls.push(JSON.parse(opts.body));
    return { ok: true, json: async () => ({ publicKey: 'AAAA' }) };
  });
  let current = null;
  const registration = {
    pushManager: { getSubscription: async () => current, subscribe: async () => (current = sub) },
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { register: async () => {}, ready: Promise.resolve(registration), getRegistration: async () => registration },
  });
  window.PushManager = function PushManager() {};
  window.Notification = { permission, requestPermission: async () => (window.Notification.permission = 'granted') };
}

const open = async () => {
  render(<><PushCard /><PushMenuRow /></>);
  await act(() => initPush());
};

test('enable, then turn off from the menu', async () => {
  setup();
  await open();
  fireEvent.click(screen.getAllByRole('button', { name: 'הפעל התראות' })[0]);
  await screen.findByText('התראות פעילות');
  expect(screen.queryByText('התראות על הודעות לצוות')).toBeNull();
  expect(calls.find(c => c.action === 'subscribe').welcome).toBe(true);

  fireEvent.click(screen.getByText('התראות פעילות'));
  await waitFor(() => expect(calls.some(c => c.action === 'unsubscribe')).toBe(true));
  await screen.findByRole('button', { name: 'הפעל התראות' });
  expect(screen.queryByText('התראות על הודעות לצוות')).toBeNull(); // no nagging card after opting out
});

test('blocked phone gets an explanation', async () => {
  setup({ permission: 'denied' });
  await open();
  expect(screen.getByText('ההתראות חסומות')).toBeTruthy();
});

test('nothing is shown while the server has no keys', async () => {
  setup();
  global.fetch = jest.fn(async () => ({ ok: false, json: async () => ({}) }));
  await open();
  expect(screen.queryByRole('button')).toBeNull();
});
