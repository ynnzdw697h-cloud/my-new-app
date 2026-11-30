// Sending one notification to one registered device (used by /api/push and the timer queue)
const webpush = require('web-push');
const { admin, TENANT_ID } = require('./_team');
const { subId, pushMessage } = require('./_pushlib');

// Contact address the push services require
const SUBJECT = 'https://my-new-app-kohl-iota.vercel.app';
const SEND_OPTIONS = { TTL: 24 * 60 * 60, urgency: 'high', timeout: 8000 };

const subsCol = () => admin.firestore().collection(`teamServer/${TENANT_ID}/pushSubs`);

// False when the server has no keys yet
function setupPush() {
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return false;
  webpush.setVapidDetails(SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  return true;
}

// Returns true if delivered to the push service. A dead registration is deleted.
async function send({ subscription, origin }, payload, options) {
  const service = new URL(subscription.endpoint).hostname;
  const device = subId(subscription.endpoint).slice(0, 6);
  const format = origin ? 'declarative' : 'plain';
  try {
    const result = await webpush.sendNotification(subscription, JSON.stringify(pushMessage(payload, origin)), { ...SEND_OPTIONS, ...options });
    console.log('[Push] accepted', { service, device, format, status: result?.statusCode });
    return true;
  } catch (err) {
    if (err.statusCode === 404 || err.statusCode === 410) {
      await subsCol().doc(subId(subscription.endpoint)).delete();
    } else {
      console.error('[Push] send failed:', { service, device, format, status: err.statusCode || err.message, reason: err.body });
    }
    return false;
  }
}

module.exports = { subsCol, setupPush, send };
