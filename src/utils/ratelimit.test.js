// Tests for the wrong-PIN limit (api/_ratelimit.js)
const { MAX_FAILS, WINDOW_MS, BLOCK_MS, isBlocked, afterFail, clientKey } = require('../../api/_ratelimit');

const MIN = 60 * 1000;

function failTimes(n, start = 0, gap = 1000) {
  let s = null;
  for (let i = 0; i < n; i++) s = afterFail(s, start + i * gap);
  return s;
}

test('limits are 10 wrong PINs in 15 minutes, then 30 minutes blocked', () => {
  expect(MAX_FAILS).toBe(10);
  expect(WINDOW_MS).toBe(15 * MIN);
  expect(BLOCK_MS).toBe(30 * MIN);
});

test('9 wrong PINs do not block', () => {
  const s = failTimes(9);
  expect(s.fails).toBe(9);
  expect(isBlocked(s, 9000)).toBe(false);
});

test('the 10th wrong PIN blocks for 30 minutes', () => {
  const s = failTimes(10);
  const at = 9000;
  expect(isBlocked(s, at)).toBe(true);
  expect(isBlocked(s, at + 30 * MIN - 1)).toBe(true);
  expect(isBlocked(s, at + 30 * MIN)).toBe(false);
});

test('wrong PINs spread over more than 15 minutes start counting again', () => {
  let s = failTimes(9);
  s = afterFail(s, 16 * MIN);
  expect(s.fails).toBe(1);
  expect(isBlocked(s, 16 * MIN)).toBe(false);
});

test('after a block ends, counting starts from zero', () => {
  let s = failTimes(10);
  s = afterFail(s, 9000 + 31 * MIN);
  expect(s.fails).toBe(1);
  expect(isBlocked(s, 9000 + 31 * MIN)).toBe(false);
});

test('no record is not blocked', () => {
  expect(isBlocked(null, 0)).toBe(false);
});

test('address is stored as a hash, the same address gives the same key', () => {
  const a = clientKey({ headers: { 'x-forwarded-for': '1.2.3.4, 10.0.0.1' } });
  const b = clientKey({ headers: { 'x-forwarded-for': '1.2.3.4' } });
  const c = clientKey({ headers: { 'x-forwarded-for': '5.6.7.8' } });
  expect(a).toBe(b);
  expect(a).not.toBe(c);
  expect(a).not.toContain('1.2.3.4');
});
