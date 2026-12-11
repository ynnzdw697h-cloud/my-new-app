// Limits PIN guessing: wrong PINs are counted per network address.
// 10 wrong PINs within 15 minutes block that address for 30 minutes.
// The decision logic is pure (no Firebase) so it can be unit-tested.
const crypto = require('crypto');

const MAX_FAILS = 10;
const WINDOW_MS = 15 * 60 * 1000;
const BLOCK_MS  = 30 * 60 * 1000;

function isBlocked(state, now) {
  return !!state && (state.blockedUntil || 0) > now;
}

// The state after one more wrong PIN: { windowStart, fails, blockedUntil }
function afterFail(state, now) {
  const s = state || {};
  const fresh = s.windowStart == null || now - s.windowStart > WINDOW_MS;
  const fails = (fresh ? 0 : s.fails || 0) + 1;
  const windowStart = fresh ? now : s.windowStart;
  if (fails >= MAX_FAILS) return { windowStart: now, fails: 0, blockedUntil: now + BLOCK_MS };
  return { windowStart, fails, blockedUntil: s.blockedUntil || 0 };
}

// The caller's address on Vercel. Stored only as a hash.
function clientKey(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = String(req.headers['x-real-ip'] || '').trim() || fwd || (req.socket && req.socket.remoteAddress) || 'unknown';
  return crypto.createHash('sha256').update(ip).digest('hex').slice(0, 32);
}

// getDb: returns the admin Firestore. path: a collection only the server can reach.
// If the counter can't be read or written, login keeps working (logged, not blocked).
function pinLimiter(getDb, path) {
  const ref = req => getDb().doc(`${path}/${clientKey(req)}`);
  return {
    async blocked(req) {
      try {
        const snap = await ref(req).get();
        return isBlocked(snap.exists ? snap.data() : null, Date.now());
      } catch (err) {
        console.error('[RateLimit] read failed:', err.message);
        return false;
      }
    },
    // Records a wrong PIN. Returns true when this one started a block.
    async fail(req) {
      try {
        const r = ref(req);
        return await getDb().runTransaction(async tx => {
          const snap = await tx.get(r);
          const now = Date.now();
          const next = afterFail(snap.exists ? snap.data() : null, now);
          tx.set(r, next);
          return isBlocked(next, now);
        });
      } catch (err) {
        console.error('[RateLimit] write failed:', err.message);
        return false;
      }
    },
  };
}

module.exports = { MAX_FAILS, WINDOW_MS, BLOCK_MS, isBlocked, afterFail, clientKey, pinLimiter };
