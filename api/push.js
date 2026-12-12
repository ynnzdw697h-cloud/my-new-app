/**
 * POST /api/push  { action, ... }   — phone notifications (signed-in chefs only)
 *
 *   key                                  -> { publicKey }
 *   subscribe   {subscription, welcome}  save this device; welcome sends a confirmation to it
 *   unsubscribe {endpoint}               forget this device
 *   notify      {id, text}               tell everybody else about a new team announcement (once per id)
 *   schedule    {week, version, chefIds, update}  manager only: the week was published, tell these cooks (once per version)
 *   timeOff     {chefId, id, from, to, approved, message}  manager only: tell the cook about the decision (once per decision)
 *   timerStart  {id,name,seconds,endpoint}  ring this device when a kitchen timer ends (see _timerpush.js)
 *   timerStop   {id}                     the timer was cancelled or stopped
 *
 * Devices are stored in teamServer/{tenant}/pushSubs (no app user can read that path).
 *
 * Required env vars: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (without them the app hides notifications)
 */
const { admin, TENANT_ID, STATIC_CHEFS, loadDocs, requireAuth } = require('./_team');
const { cleanSubscription, validEndpoint, subId, isActiveChef, recipients, announcementPayload, schedulePayload, timeOffPayload } = require('./_pushlib');
const { subsCol, setupPush, send } = require('./_pushsend');
const { startTimerPush, stopTimerPush } = require('./_timerpush');

const sentCol = () => admin.firestore().collection(`teamServer/${TENANT_ID}/pushSent`);
const fail = (res, status, error) => res.status(status).json({ error });

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return fail(res, 405, 'METHOD_NOT_ALLOWED');
  const body = req.body || {};
  const { action } = body;

  try {
    const user = await requireAuth(req);
    if (!user) return fail(res, 401, 'UNAUTHORIZED');

    if (!setupPush()) return fail(res, 503, 'NOT_CONFIGURED');

    if (action === 'key') return res.status(200).json({ publicKey: process.env.VAPID_PUBLIC_KEY });

    if (action === 'unsubscribe') {
      if (!validEndpoint(body.endpoint)) return fail(res, 400, 'BAD_SUBSCRIPTION');
      await subsCol().doc(subId(body.endpoint)).delete();
      return res.status(200).json({ ok: true });
    }

    const docs = await loadDocs();
    // Sessions from before the app added these claims: take them from the uid and the team list
    const chefId = user.chefId || String(user.uid || '').split(':')[1];
    const name = user.displayName
      || (docs.find(d => d.id === chefId) || STATIC_CHEFS.find(c => c.id === chefId) || {}).displayName;
    if (!isActiveChef(chefId, docs, STATIC_CHEFS)) return fail(res, 403, 'FORBIDDEN');

    if (action === 'subscribe') {
      const subscription = cleanSubscription(body.subscription);
      if (!subscription) return fail(res, 400, 'BAD_SUBSCRIPTION');
      // The address this device uses the app from: a tapped notification opens it
      const origin = req.headers.host ? `https://${req.headers.host}` : null;
      await subsCol().doc(subId(subscription.endpoint)).set({
        chefId, subscription, origin, updatedAt: Date.now(),
      });
      if (body.welcome) await send({ subscription, origin }, { title: 'ההתראות פעילות', body: 'כאן יופיעו הודעות לצוות', tag: 'welcome' });
      return res.status(200).json({ ok: true });
    }

    if (action === 'notify') {
      const id = String(body.id || '');
      const text = String(body.text || '').trim();
      if (!/^\d{1,20}$/.test(id) || !text) return fail(res, 400, 'MISSING_FIELDS');
      try {
        await sentCol().doc(id).create({ chefId, at: Date.now() }); // fails if already sent
      } catch (err) {
        if (err.code !== 6) throw err; // 6 = already exists
        return res.status(200).json({ sent: 0, duplicate: true });
      }
      const all = (await subsCol().get()).docs.map(d => d.data());
      const payload = announcementPayload(id, name, text);
      const targets = recipients(all, chefId, docs, STATIC_CHEFS);
      console.log('[Push] notify', { registered: all.length, targets: targets.length });
      const results = await Promise.all(targets.map(s => send(s, payload)));
      return res.status(200).json({ sent: results.filter(Boolean).length });
    }

    if (action === 'schedule') {
      // Only the manager publishes (the same claim the manager's schedule documents need)
      if (user.admin !== true) return fail(res, 403, 'FORBIDDEN');
      const week = String(body.week || '');
      const version = String(body.version || '');
      const ids = Array.isArray(body.chefIds) ? body.chefIds.map(String).slice(0, 100) : [];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(week) || !/^\d{1,15}$/.test(version) || !ids.length) return fail(res, 400, 'MISSING_FIELDS');
      try {
        await sentCol().doc(`schedule-${week}-${version}`).create({ chefId, at: Date.now() }); // fails if already sent
      } catch (err) {
        if (err.code !== 6) throw err;
        return res.status(200).json({ sent: 0, duplicate: true });
      }
      const wanted = new Set(ids);
      const all = (await subsCol().get()).docs.map(d => d.data());
      const targets = recipients(all, chefId, docs, STATIC_CHEFS).filter(s => wanted.has(s.chefId));
      const payload = schedulePayload(week, !!body.update);
      console.log('[Push] schedule', { week, cooks: ids.length, targets: targets.length });
      const results = await Promise.all(targets.map(s => send(s, payload)));
      return res.status(200).json({ sent: results.filter(Boolean).length });
    }

    if (action === 'timeOff') {
      if (user.admin !== true) return fail(res, 403, 'FORBIDDEN');
      const cook = String(body.chefId || '');
      const id = String(body.id || '');
      const day = /^\d{4}-\d{2}-\d{2}$/;
      if (!cook || !/^\d{1,20}$/.test(id) || !day.test(String(body.from)) || !day.test(String(body.to))) return fail(res, 400, 'MISSING_FIELDS');
      const approved = !!body.approved;
      try {
        await sentCol().doc(`timeoff-${cook}-${id}-${approved ? 'yes' : 'no'}`).create({ chefId, at: Date.now() });
      } catch (err) {
        if (err.code !== 6) throw err;
        return res.status(200).json({ sent: 0, duplicate: true });
      }
      const all = (await subsCol().get()).docs.map(d => d.data());
      const targets = all.filter(s => s.chefId === cook && isActiveChef(s.chefId, docs, STATIC_CHEFS));
      const payload = timeOffPayload(id, body.from, body.to, approved, body.message);
      const results = await Promise.all(targets.map(s => send(s, payload)));
      return res.status(200).json({ sent: results.filter(Boolean).length });
    }

    if (action === 'timerStart' || action === 'timerStop') {
      const [status, result] = await (action === 'timerStart' ? startTimerPush : stopTimerPush)(chefId, body);
      return res.status(status).json(result);
    }

    return fail(res, 400, 'UNKNOWN_ACTION');
  } catch (err) {
    console.error('[Push] failed:', err);
    return fail(res, 500, 'SERVER_ERROR');
  }
};
