/**
 * @jest-environment node
 */
// Tests for /api/push with a fake database and a fake push service
const mockStore = new Map();
const mockSend = jest.fn();

jest.mock('web-push', () => ({ setVapidDetails: () => {}, sendNotification: (...a) => mockSend(...a) }));
jest.mock('../../api/_team', () => {
  const col = path => ({
    doc: id => ({
      set: async v => { mockStore.set(`${path}/${id}`, v); },
      delete: async () => { mockStore.delete(`${path}/${id}`); },
      create: async v => {
        if (mockStore.has(`${path}/${id}`)) throw Object.assign(new Error('exists'), { code: 6 });
        mockStore.set(`${path}/${id}`, v);
      },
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
    requireAuth: async req => (req.headers.chef ? { chefId: req.headers.chef, displayName: req.headers.chef } : null),
  };
});

const handler = require('../../api/push');

async function call(chef, body) {
  const out = {};
  const res = { status: c => { out.status = c; return res; }, json: b => { out.body = b; return res; } };
  await handler({ method: 'POST', headers: { chef, host: 'app.example' }, body }, res);
  return out;
}
const device = name => ({ endpoint: `https://web.push.apple.com/${name}`, keys: { p256dh: 'p', auth: 'a' } });

beforeEach(() => {
  mockStore.clear();
  mockSend.mockReset().mockResolvedValue();
  process.env.VAPID_PUBLIC_KEY = 'pub';
  process.env.VAPID_PRIVATE_KEY = 'priv';
});

test('needs a signed-in chef, and the server keys', async () => {
  expect((await call(undefined, { action: 'key' })).status).toBe(401);
  delete process.env.VAPID_PRIVATE_KEY;
  expect((await call('a', { action: 'key' })).status).toBe(503);
});

test('announcement goes to the others only, and only once', async () => {
  await call('a', { action: 'subscribe', subscription: device('a') });
  await call('b', { action: 'subscribe', subscription: device('b') });
  expect(mockSend).not.toHaveBeenCalled();

  expect((await call('a', { action: 'notify', id: 7, text: 'hi' })).body).toEqual({ sent: 1 });
  expect(mockSend.mock.calls[0][0].endpoint).toContain('/b');
  expect((await call('a', { action: 'notify', id: 7, text: 'hi' })).body.duplicate).toBe(true);
  expect(mockSend).toHaveBeenCalledTimes(1);
});

test('a dead registration is removed, unsubscribe removes too', async () => {
  await call('b', { action: 'subscribe', subscription: device('b') });
  mockSend.mockRejectedValue({ statusCode: 410 });
  expect((await call('a', { action: 'notify', id: 8, text: 'hi' })).body.sent).toBe(0);
  expect([...mockStore.keys()].some(k => k.includes('pushSubs'))).toBe(false);

  await call('b', { action: 'subscribe', subscription: device('b') });
  await call('b', { action: 'unsubscribe', endpoint: device('b').endpoint });
  expect([...mockStore.keys()].some(k => k.includes('pushSubs'))).toBe(false);
});

test('tapping opens the announcements screen at the address the device registered from', async () => {
  await call('b', { action: 'subscribe', subscription: device('b') });
  await call('a', { action: 'notify', id: 9, text: 'hi' });
  const sent = JSON.parse(mockSend.mock.calls[0][1]);
  expect(sent.web_push).toBe(8030);
  expect(sent.notification.navigate).toBe('https://app.example/?view=announcements');
  expect(sent.notification.title).toBe('הודעה מa');
});
