/**
 * @jest-environment node
 */
// Timer notifications through /api/push, with a fake database, queue and push service
const mockStore = new Map();
const mockSend = jest.fn();
const mockPublish = jest.fn();

jest.mock('web-push', () => ({ setVapidDetails: () => {}, sendNotification: (...a) => mockSend(...a) }));
jest.mock('@vercel/queue', () => ({ send: (...a) => mockPublish(...a) }));
jest.mock('../../api/_team', () => {
  const col = path => ({
    doc: id => ({
      set: async v => { mockStore.set(`${path}/${id}`, v); },
      delete: async () => { mockStore.delete(`${path}/${id}`); },
      get: async () => ({ exists: mockStore.has(`${path}/${id}`), data: () => mockStore.get(`${path}/${id}`) }),
    }),
    get: async () => ({
      docs: [...mockStore].filter(([k]) => k.startsWith(`${path}/`)).map(([, v]) => ({ data: () => v })),
    }),
  });
  return {
    admin: { firestore: () => ({ collection: col }) },
    TENANT_ID: 't',
    STATIC_CHEFS: [{ id: 'a' }, { id: 'b' }],
    loadDocs: async () => [],
    requireAuth: async req => ({ chefId: req.headers.chef, displayName: req.headers.chef }),
  };
});

const handler = require('../../api/push');
const { ringTimer } = require('../../api/_timerpush');

async function call(chef, body) {
  const out = {};
  const res = { status: c => { out.status = c; return res; }, json: b => { out.body = b; return res; } };
  await handler({ method: 'POST', headers: { chef, host: 'app.example' }, body }, res);
  return out;
}
const device = name => ({ endpoint: `https://web.push.apple.com/${name}`, keys: { p256dh: 'p', auth: 'a' } });
const start = (chef = 'a', extra = {}) =>
  call(chef, { action: 'timerStart', id: 't1', name: 'ביצים', seconds: 60, endpoint: device(chef).endpoint, ...extra });
const messages = () => mockPublish.mock.calls.map(c => c[1]);

beforeEach(async () => {
  mockStore.clear();
  mockSend.mockReset().mockResolvedValue();
  mockPublish.mockReset().mockResolvedValue();
  process.env.VAPID_PUBLIC_KEY = 'pub';
  process.env.VAPID_PRIVATE_KEY = 'priv';
  await call('a', { action: 'subscribe', subscription: device('a') });
  await call('b', { action: 'subscribe', subscription: device('b') });
});

test('three delayed messages, each rings only the device that started it', async () => {
  expect((await start()).status).toBe(200);
  expect(mockPublish.mock.calls.map(c => c[2].delaySeconds)).toEqual([60, 80, 100]);
  for (const m of messages()) await ringTimer(m);
  expect(mockSend).toHaveBeenCalledTimes(3);
  expect(mockSend.mock.calls.every(c => c[0].endpoint.endsWith('/a'))).toBe(true);
  expect(JSON.parse(mockSend.mock.calls[0][1]).notification.navigate).toBe('https://app.example/?view=timers');
  expect([...mockStore.keys()].some(k => k.includes('pushTimers'))).toBe(false);
});

test('stopping silences the rest', async () => {
  await start();
  await ringTimer(messages()[0]);
  await call('a', { action: 'timerStop', id: 't1' });
  await ringTimer(messages()[1]);
  expect(mockSend).toHaveBeenCalledTimes(1);
});

test('after cancel and undo only the new messages ring', async () => {
  await start();
  await call('a', { action: 'timerStop', id: 't1' });
  await start();
  for (const m of messages()) await ringTimer(m);
  expect(mockSend).toHaveBeenCalledTimes(3);
});

test('refuses another cook\'s device and bad input; logout stops the ringing', async () => {
  expect((await start('a', { endpoint: device('b').endpoint })).status).toBe(409);
  expect((await start('a', { seconds: 0 })).status).toBe(400);
  expect(mockPublish).not.toHaveBeenCalled();
  await start();
  await call('a', { action: 'unsubscribe', endpoint: device('a').endpoint });
  await ringTimer(messages()[0]);
  expect(mockSend).not.toHaveBeenCalled();
});

test('a failed queue leaves no record behind', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockPublish.mockRejectedValue(new Error('down'));
  expect((await start()).status).toBe(500);
  expect([...mockStore.keys()].some(k => k.includes('pushTimers'))).toBe(false);
});
