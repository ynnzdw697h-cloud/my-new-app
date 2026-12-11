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
    requireAuth: async req => (req.headers.chef ? { chefId: req.headers.chef, displayName: req.headers.chef, admin: req.headers.admin === '1' } : null),
  };
});

const handler = require('../../api/push');

async function call(chef, body, extra = {}) {
  const out = {};
  const res = { status: c => { out.status = c; return res; }, json: b => { out.body = b; return res; } };
  await handler({ method: 'POST', headers: { chef, host: 'app.example', ...extra }, body }, res);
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

test('schedule: manager only, to the chosen cooks only, once per version', async () => {
  await call('a', { action: 'subscribe', subscription: device('a') });
  await call('b', { action: 'subscribe', subscription: device('b') });
  const body = { action: 'schedule', week: '2026-12-06', version: 1765000000000, chefIds: ['b'], update: true };
  expect((await call('a', body)).status).toBe(403); // a cook cannot send it
  const out = await call('a', body, { admin: '1' });
  expect(out.body).toEqual({ sent: 1 });
  expect(mockSend).toHaveBeenCalledTimes(1);
  const [sub, payload] = mockSend.mock.calls[0];
  expect(sub.endpoint).toBe(device('b').endpoint);
  expect(JSON.parse(payload).notification).toMatchObject({ title: 'הסידור עודכן', body: 'יש שינוי במשמרות שלך בשבוע של 6.12', navigate: 'https://app.example/?view=my_schedule' });
  expect((await call('a', body, { admin: '1' })).body.duplicate).toBe(true);
  expect((await call('a', { ...body, chefIds: [] }, { admin: '1' })).status).toBe(400);
});

test('time off: manager only, to that cook only', async () => {
  await call('a', { action: 'subscribe', subscription: device('a') });
  await call('b', { action: 'subscribe', subscription: device('b') });
  const body = { action: 'timeOff', chefId: 'b', id: '5', from: '2026-12-20', to: '2026-12-22', approved: true, message: 'תהנה' };
  expect((await call('a', body)).status).toBe(403);
  expect((await call('a', body, { admin: '1' })).body).toEqual({ sent: 1 });
  const [sub, payload] = mockSend.mock.calls[0];
  expect(sub.endpoint).toBe(device('b').endpoint);
  expect(JSON.parse(payload).notification).toMatchObject({ title: 'החופש אושר', body: '20.12 עד 22.12 · תהנה' });
  expect((await call('a', body, { admin: '1' })).body.duplicate).toBe(true);
});
