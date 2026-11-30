// Stage 2: things the agent may DO, always behind the cook's confirmation.
//
// 1. During the chat the agent calls a propose_* tool. Nothing is written: the tool checks the request
//    and returns a proposal { kind, payload, summary }, which the app shows as a ✅ כן / ❌ לא card.
// 2. Only a tap on "כן" calls /api/agent-action, which runs execute() below. execute() checks the
//    payload again (it comes back from the phone) and writes it exactly like the app screens do:
//      missing_items → { id, text, author, time, status: 'reported' }   (ShiftNotes.jsx)
//      shift_notes   → { id, text, author, time }                        (ShiftNotes.jsx)
//      prep_tasks_<station>_<day> / prep_subs_… → { data: [ids] }       (usePrepState.js)

const crypto = require('crypto');
const { admin, TENANT_ID } = require('../_team');
const T = require('./time');
const { PREP_TASKS } = require('../../src/data/prepTasks.js');

const { FieldValue } = admin.firestore;
const kitchenDoc = id => admin.firestore().doc(`tenants/${TENANT_ID}/kitchen/${id}`);
const STATIONS = ['cold', 'hot', 'checker'];
const STATION_NAMES = { cold: 'פס קר', hot: 'פס חם', checker: 'צ׳קר' };
const MAX_TEXT = 200;

const norm = s => String(s || '').toLowerCase().replace(/[׳'"״`]/g, '').replace(/\s+/g, ' ').trim();
const cleanText = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);

async function readData(id, fallback) {
  const snap = await kitchenDoc(id).get();
  return snap.exists && snap.data().data !== undefined ? snap.data().data : fallback;
}

// "HH:MM" in Israel, like nowLabel() on the phone.
function nowLabel() {
  return new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
}

const proposal = (kind, payload, summary) => ({ proposal: { id: crypto.randomUUID(), kind, payload, summary } });

// ── Checklist lookup ─────────────────────────────────────────────────────────

// Every checkable thing at a station today: tasks without sub-items, and each sub-item.
async function checklistItems(station) {
  const [custom, hidden] = await Promise.all([
    readData(`custom_prep_${station}`, []),
    readData(`hidden_prep_${station}`, []),
  ]);
  const hiddenSet = new Set(hidden);
  const tasks = [...(PREP_TASKS[station] || []).filter(t => !hiddenSet.has(t.id)), ...custom];
  return tasks.map(t => ({
    id: t.id,
    label: t.task,
    subs: (t.subItems || []).map(s => ({ id: s.id, label: s.label || s.name || s.id })),
  }));
}

// Finds what the cook meant: a whole task, or one sub-item of it.
function resolveTask(items, query) {
  const q = norm(query);
  const hits = [];
  for (const t of items) {
    const tl = norm(t.label);
    if (tl === q) return [{ task: t }];
    if (tl.includes(q) || (q.length > 3 && q.includes(tl))) hits.push({ task: t });
    for (const s of t.subs) {
      const sl = norm(s.label);
      // "חיתוך מלפפון" should find the sub-item "מלפפון"
      if (sl === q || sl.includes(q) || (sl.length > 2 && q.includes(sl))) hits.push({ task: t, sub: s });
    }
  }
  return hits;
}

const describe = h => (h.sub ? `${h.task.label} — ${h.sub.label}` : h.task.label);

// ── Proposals (called by the agent; never write) ─────────────────────────────

async function propose_add_shortage({ item }) {
  const text = cleanText(item);
  if (!text) return { error: 'חסר שם של הפריט.' };
  return proposal('add_shortage', { text }, `להוסיף "${text}" לרשימת החוסרים?`);
}

async function propose_add_shift_note({ text }) {
  const t = cleanText(text);
  if (!t) return { error: 'ההערה ריקה.' };
  return proposal('add_shift_note', { text: t }, `להוסיף הערת משמרת: "${t}"?`);
}

async function propose_mark_prep_done({ station, task }) {
  if (!STATIONS.includes(station)) return { error: `פס לא מוכר: ${station}` };
  const items = await checklistItems(station);
  const hits = resolveTask(items, task);
  if (!hits.length) {
    return { error: `לא מצאתי משימה בשם "${task}" ב${STATION_NAMES[station]}.`, tasks: items.map(t => t.label) };
  }
  if (hits.length > 1) {
    return { ambiguous: true, message: 'יש כמה משימות מתאימות. שאל את הטבח לאיזו הוא התכוון.', options: hits.slice(0, 8).map(describe) };
  }
  const [hit] = hits;
  const day = T.serviceDay();
  const [doneTasks, doneSubs] = await Promise.all([
    readData(`prep_tasks_${station}_${day}`, []),
    readData(`prep_subs_${station}_${day}`, []),
  ]);
  const subIds = hit.sub ? [hit.sub.id] : hit.task.subs.map(s => s.id);
  const already = subIds.length ? subIds.every(id => doneSubs.includes(id)) : doneTasks.includes(hit.task.id);
  if (already) return { already_done: true, message: `"${describe(hit)}" כבר מסומן כבוצע היום.` };
  return proposal(
    'mark_prep_done',
    { station, taskId: hit.task.id, subId: hit.sub?.id || null },
    `לסמן כבוצע ב${STATION_NAMES[station]}: "${describe(hit)}"?`,
  );
}

// ── Execute (only after the cook tapped "כן") ────────────────────────────────

async function execute(kind, payload, who) {
  const author = who.displayName || who.chefId;

  if (kind === 'add_shortage' || kind === 'add_shift_note') {
    const text = cleanText(payload?.text);
    if (!text) throw new Error('BAD_PAYLOAD');
    const entry = { id: Date.now(), text, author, time: nowLabel() };
    if (kind === 'add_shortage') entry.status = 'reported';
    const docId = kind === 'add_shortage' ? 'missing_items' : 'shift_notes';
    await kitchenDoc(docId).set({ data: FieldValue.arrayUnion(entry) }, { merge: true });
    return kind === 'add_shortage' ? `נוסף לחוסרים: ${text}` : `נוספה הערת משמרת: ${text}`;
  }

  if (kind === 'mark_prep_done') {
    const { station, taskId, subId } = payload || {};
    if (!STATIONS.includes(station)) throw new Error('BAD_PAYLOAD');
    const task = (await checklistItems(station)).find(t => t.id === taskId);
    if (!task || (subId && !task.subs.some(s => s.id === subId))) throw new Error('BAD_PAYLOAD');
    const day = T.serviceDay();
    if (subId || task.subs.length) {
      // A task with sub-items is done when every sub-item is ticked (computePrepProgress).
      const ids = subId ? [subId] : task.subs.map(s => s.id);
      await kitchenDoc(`prep_subs_${station}_${day}`).set({ data: FieldValue.arrayUnion(...ids) }, { merge: true });
    } else {
      // Same as setTaskStatus(id, 'done'): done, and no longer "in progress" or "stuck".
      await Promise.all([
        kitchenDoc(`prep_tasks_${station}_${day}`).set({ data: FieldValue.arrayUnion(taskId) }, { merge: true }),
        kitchenDoc(`prep_progress_${station}_${day}`).set({ data: FieldValue.arrayRemove(taskId) }, { merge: true }),
        kitchenDoc(`prep_stuck_${station}_${day}`).set({ data: FieldValue.arrayRemove(taskId) }, { merge: true }),
      ]);
    }
    const sub = subId && task.subs.find(s => s.id === subId);
    return `סומן כבוצע: ${sub ? `${task.label} — ${sub.label}` : task.label}`;
  }

  throw new Error('UNKNOWN_ACTION');
}

// ── Definitions ──────────────────────────────────────────────────────────────

const obj = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false });
const NOTE = 'לא שומר כלום: מציג לטבח כרטיס אישור, ורק לחיצה שלו על "כן" שומרת.';

const ACTION_TOOLS = [
  { name: 'propose_add_shortage', run: propose_add_shortage,
    description: `הוספת פריט לרשימת החוסרים. ${NOTE} פריט אחד בכל קריאה; כמה פריטים = כמה קריאות.`,
    input_schema: obj({ item: { type: 'string', description: 'מה חסר, קצר וברור. למשל "שמנת 2 ליטר"' } }, ['item']) },
  { name: 'propose_add_shift_note', run: propose_add_shift_note,
    description: `הוספת הערת משמרת (העברת משמרת). ${NOTE}`,
    input_schema: obj({ text: { type: 'string', description: 'נוסח ההערה' } }, ['text']) },
  { name: 'propose_mark_prep_done', run: propose_mark_prep_done,
    description: `סימון משימה מהצ׳קליסט היומי כבוצעה (משימה שלמה או פריט אחד בתוכה). ${NOTE} אם חוזרות כמה אפשרויות — שאל את הטבח איזו.`,
    input_schema: obj({
      station: { type: 'string', enum: STATIONS, description: 'cold = פס קר, hot = פס חם, checker = צ׳קר' },
      task: { type: 'string', description: 'שם המשימה או הפריט כמו שהטבח אמר' },
    }, ['station', 'task']) },
];

const ACTION_LABELS = {
  propose_add_shortage: 'מכין הוספה לחוסרים',
  propose_add_shift_note: 'מכין הערת משמרת',
  propose_mark_prep_done: 'מחפש את המשימה בצ׳קליסט',
};

module.exports = { ACTION_TOOLS, ACTION_LABELS, execute };
