// Kitchen timer notifications: three delayed queue messages per timer.
// A queued message cannot be cancelled, so each one checks the timer record before sending:
// cancelling or stopping a timer deletes the record.
const crypto = require('crypto');
const queue = require('@vercel/queue');
const { admin, TENANT_ID } = require('./_team');
const { validEndpoint, subId, timerPayload } = require('./_pushlib');
const { subsCol, setupPush, send } = require('./_pushsend');

const TOPIC = 'timer-ring';
const REPEAT_SECONDS = [0, 20, 40];
const MAX_SECONDS = 10 * 60 * 60;
const MAX_ACTIVE = 20;           // per cook
const TOO_LATE_MS = 5 * 60 * 1000;

const timersCol = () => admin.firestore().collection(`teamServer/${TENANT_ID}/pushTimers`);
const validId = id => typeof id === 'string' && /^[\w-]{1,40}$/.test(id);
const docId = (chefId, id) => `${chefId}_${id}`;

// Returns [status, body] for the HTTP handler
async function startTimerPush(chefId, { id, name, seconds, endpoint }) {
  const title = String(name || '').trim().slice(0, 40);
  if (!validId(id) || !title || !Number.isInteger(seconds) || seconds < 1 || seconds > MAX_SECONDS || !validEndpoint(endpoint)) {
    return [400, { error: 'BAD_TIMER' }];
  }
  // Only the cook's own registered device can be rung
  const sub = await subsCol().doc(subId(endpoint)).get();
  if (!sub.exists || sub.data().chefId !== chefId) return [409, { error: 'NOT_REGISTERED' }];

  const now = Date.now();
  const active = (await timersCol().get()).docs.map(d => d.data()).filter(t => t.chefId === chefId && t.endAt > now);
  if (active.length >= MAX_ACTIVE) return [429, { error: 'TOO_MANY' }];

  const key = docId(chefId, id);
  const run = crypto.randomUUID(); // messages of an earlier start (before an undo) are ignored
  const ref = timersCol().doc(key);
  await ref.set({ chefId, subId: subId(endpoint), name: title, endAt: now + seconds * 1000, run });
  try {
    for (const [i, extra] of REPEAT_SECONDS.entries()) {
      await queue.send(TOPIC, { key, id, run, n: i + 1 }, { delaySeconds: seconds + extra });
    }
  } catch (err) {
    await ref.delete();
    throw err;
  }
  return [200, { ok: true }];
}

async function stopTimerPush(chefId, { id }) {
  if (!validId(id)) return [400, { error: 'BAD_TIMER' }];
  await timersCol().doc(docId(chefId, id)).delete();
  return [200, { ok: true }];
}

// Queue consumer
async function ringTimer({ key, id, run, n }) {
  if (!setupPush()) return;
  const ref = timersCol().doc(key);
  const snap = await ref.get();
  if (!snap.exists || snap.data().run !== run) return; // cancelled, stopped or restarted
  const timer = snap.data();
  const sub = await subsCol().doc(timer.subId).get();
  // Logged out, notifications turned off, another cook on this phone, or far too late
  if (!sub.exists || sub.data().chefId !== timer.chefId || Date.now() - timer.endAt > TOO_LATE_MS) {
    await ref.delete();
    return;
  }
  await send(sub.data(), timerPayload(id, timer.name, n), { TTL: 5 * 60 });
  if (n >= REPEAT_SECONDS.length) await ref.delete();
}

module.exports = { startTimerPush, stopTimerPush, ringTimer, TOPIC };
