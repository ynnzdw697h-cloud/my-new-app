// Tests for the server-side notification rules (api/_pushlib.js)
const { validEndpoint, cleanSubscription, recipients, announcementPayload } = require('../../api/_pushlib');

const staticChefs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

test('only real push services are accepted', () => {
  expect(validEndpoint('https://web.push.apple.com/abc')).toBe(true);
  expect(validEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
  expect(validEndpoint('http://web.push.apple.com/abc')).toBe(false);
  expect(validEndpoint('https://evil.example.com/abc')).toBe(false);
  expect(validEndpoint('https://push.apple.com.evil.example/abc')).toBe(false);
  expect(validEndpoint('https://localhost/abc')).toBe(false);
});

test('a registration without keys is rejected, extra fields are dropped', () => {
  const endpoint = 'https://web.push.apple.com/x';
  expect(cleanSubscription({ endpoint })).toBeNull();
  expect(cleanSubscription({ endpoint, extra: 1, keys: { p256dh: 'p', auth: 'a' } }))
    .toEqual({ endpoint, keys: { p256dh: 'p', auth: 'a' } });
});

test('not sent to the author or to a deactivated or unknown chef', () => {
  const subs = ['a', 'b', 'c', 'new', 'gone'].map(chefId => ({ chefId }));
  const docs = [{ id: 'c', active: false }, { id: 'new' }];
  expect(recipients(subs, 'a', docs, staticChefs).map(s => s.chefId)).toEqual(['b', 'new']);
});

test('long text is shortened', () => {
  const p = announcementPayload('5', 'קידר', 'א'.repeat(500));
  expect(p.title).toBe('הודעה מקידר');
  expect(Array.from(p.body)).toHaveLength(181);
  expect(p.view).toBe('announcements');
});
