// Pure helpers for push notifications (no Firebase here, so they are easy to test).
const crypto = require('crypto');

// The server sends requests to this address, so only the real push services are allowed.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /(^|\.)push\.apple\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)notify\.windows\.com$/,
];

function validEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && PUSH_HOSTS.some(h => h.test(url.hostname));
  } catch (_) {
    return false;
  }
}

// Keeps only what is needed to send, or null if the registration is not usable
function cleanSubscription(sub) {
  const keys = sub && sub.keys;
  if (!keys || !validEndpoint(sub.endpoint)) return null;
  if (typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') return null;
  return { endpoint: sub.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

// One record per device: registering again (or another cook on the same phone) replaces it
const subId = endpoint => crypto.createHash('sha256').update(endpoint).digest('hex');

// A chef with a Firestore record follows it; a built-in chef without one is active
function isActiveChef(chefId, docs, staticChefs) {
  const doc = docs.find(d => d.id === chefId);
  if (doc) return doc.active !== false;
  return staticChefs.some(c => c.id === chefId);
}

// Everybody's devices except the author's, and never a deactivated chef's
function recipients(subs, authorId, docs, staticChefs) {
  return subs.filter(s => s.chefId !== authorId && isActiveChef(s.chefId, docs, staticChefs));
}

const MAX_BODY = 180;

function announcementPayload(id, author, text) {
  const chars = Array.from(text.trim());
  return {
    title: `הודעה מ${author}`,
    body: chars.length > MAX_BODY ? `${chars.slice(0, MAX_BODY).join('')}…` : chars.join(''),
    view: 'announcements',
    tag: `announcement-${id}`,
  };
}

// The manager published the week ("2026-12-06"). A cook with a change gets "עודכן"; a first publish says it is out.
// One tag per week, so a later update replaces the earlier notification on the phone.
function schedulePayload(week, update) {
  const [, m, d] = String(week).split('-').map(Number);
  const date = `${d}.${m}`;
  return {
    title: update ? 'הסידור עודכן' : 'הסידור פורסם',
    body: update ? `יש שינוי במשמרות שלך בשבוע של ${date}` : `המשמרות שלך לשבוע של ${date} מחכות לך`,
    view: 'my_schedule',
    tag: `schedule-${week}`,
  };
}

// A manager decided on a cook's time off ("2026-12-20".."2026-12-22")
function timeOffPayload(id, from, to, approved, message) {
  const day = d => { const [, m, dd] = String(d).split('-').map(Number); return `${dd}.${m}`; };
  const range = from === to ? day(from) : `${day(from)} עד ${day(to)}`;
  const note = Array.from(String(message || '').trim()).slice(0, 120).join('');
  return {
    title: approved ? 'החופש אושר' : 'בקשת החופש נדחתה',
    body: note ? `${range} · ${note}` : range,
    view: 'my_schedule',
    tag: `timeoff-${id}`,
  };
}

// iPhone (iOS 18.4+) opens the "navigate" address by itself when the notification is tapped.
// Its own tap handling in a service worker is unreliable there. Other browsers get the
// same message through public/sw.js.
function pushMessage({ title, body, view, tag }, origin) {
  if (!origin) return { title, body, view, tag };
  return {
    web_push: 8030, // marks the standard "declarative" format
    notification: {
      title, body, tag, lang: 'he', dir: 'rtl',
      navigate: view ? `${origin}/?view=${view}` : `${origin}/`,
    },
  };
}

// A finished kitchen timer. A different tag each time, so every repeat alerts again.
function timerPayload(id, name, n) {
  return {
    title: `${name}: הזמן נגמר`,
    body: n > 1 ? 'תזכורת' : 'וילה אכדיה',
    view: 'timers',
    tag: `timer-${id}-${n}`,
  };
}

module.exports = { validEndpoint, cleanSubscription, subId, isActiveChef, recipients, announcementPayload, schedulePayload, timeOffPayload, timerPayload, pushMessage };
