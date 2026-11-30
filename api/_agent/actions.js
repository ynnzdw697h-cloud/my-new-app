// Things the agent may DO, always behind the cook's confirmation.
//
// 1. During the chat the agent calls a propose_* tool. Nothing is written: the tool checks the request
//    and returns a proposal { kind, payload, summary }, which the app shows as a ✅ כן / ❌ לא card.
// 2. Only a tap on "כן" saves it:
//    - start_timer runs on the phone (timers live on the device, utils/timerStore.js);
//    - everything else goes to /api/agent-action → execute() below, which checks the payload again
//      (it comes back from the phone) and writes exactly like the app screens do:
//        missing_items        { id, text, author, time, status: 'reported' }                (ShiftNotes.jsx)
//        shift_notes          { id, text, author, time }                                     (ShiftNotes.jsx)
//        equipment_faults     { id, text, author, time, day, shift, status: 'open' }        (ShiftLog.jsx)
//        prep_tasks/subs/progress/stuck_<station>_<day>  { data: [ids] }                    (usePrepState.js)
//        prep_temps_<station>_<day>  [{ taskId, value, min, max, by, time, outOfRange }]    (PrepChecklist.jsx)
//        prep_batches_index   [newest first] { id, recipeId, recipeName, ..., expiresAt }  (PrepTracker.jsx)
//        protein_count        full list [{ id, name, qty }]                                  (ProteinCount.jsx)

const crypto = require('crypto');
const { admin, TENANT_ID } = require('../_team');
const T = require('./time');
const { PREP_TASKS } = require('../../src/data/prepTasks.js');
const { SHELF_LIFE, DEFAULT_SHELF_LIFE } = require('../../src/data/shelfLife.js');

const { FieldValue } = admin.firestore;
const db = () => admin.firestore();
const kitchenDoc = id => db().doc(`tenants/${TENANT_ID}/kitchen/${id}`);
const STATIONS = ['cold', 'hot', 'checker'];
const STATION_NAMES = { cold: 'פס קר', hot: 'פס חם', checker: 'צ׳קר' };
const MAX_TEXT = 200;
const MAX_ITEMS = 15;

const norm = s => String(s || '').toLowerCase().replace(/[׳'"״`]/g, '').replace(/\s+/g, ' ').trim();
// Loose word match for spoken Hebrew: plurals ("שניצלים" ~ "שניצל") and small typos ("קאצו" ~ "קאטסו").
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length];
}
const wordsOf = s => norm(s).split(' ').filter(w => w.length >= 3);
function wordsMatch(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a))) return true;
  return Math.min(a.length, b.length) >= 4 && editDistance(a, b) <= 2;
}
// Every word the cook said has a close word in the item name ("טרטר טונה" needs both).
const looselyNames = (said, name) => {
  const sw = wordsOf(said), nw = wordsOf(name);
  return sw.length > 0 && sw.every(w => nw.some(n => wordsMatch(w, n)));
};

const cleanText = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
const fmt = n => String(Math.round(n * 100) / 100);

async function readData(id, fallback) {
  const snap = await kitchenDoc(id).get();
  return snap.exists && snap.data().data !== undefined ? snap.data().data : fallback;
}

// "HH:MM" in Israel, like nowLabel() on the phone.
function nowLabel() {
  return new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
}

const proposal = (kind, payload, summary, lines) => ({
  proposal: { id: crypto.randomUUID(), kind, payload, summary, ...(lines && lines.length > 1 ? { lines } : {}) },
});

// Read-modify-write of one { data: [...] } doc in a transaction.
async function updateList(docId, fn) {
  const ref = kitchenDoc(docId);
  await db().runTransaction(async tx => {
    const snap = await tx.get(ref);
    const list = snap.exists ? snap.data().data || [] : [];
    tx.set(ref, { data: fn(list) }, { merge: true });
  });
}

// ── Checklist lookup ─────────────────────────────────────────────────────────

// Every task at a station today (custom ones included, hidden ones left out).
async function checklistItems(station) {
  const [custom, hidden] = await Promise.all([
    readData(`custom_prep_${station}`, []),
    readData(`hidden_prep_${station}`, []),
  ]);
  const hiddenSet = new Set(hidden);
  return [...(PREP_TASKS[station] || []).filter(t => !hiddenSet.has(t.id)), ...custom].map(t => ({
    id: t.id,
    label: t.task,
    temp: t.type === 'temp' ? { min: t.min ?? null, max: t.max ?? null } : null,
    subs: (t.subItems || []).map(s => ({ id: s.id, label: s.label || s.name || s.id })),
  }));
}

// What the cook meant: a whole task, or one sub-item of it.
function resolveTask(items, query) {
  const q = norm(query);
  // An exact name wins: "מלפפון" is the sub-item "מלפפון", not "מלפפון חמוץ".
  const exact = items.flatMap(t => [
    ...(norm(t.label) === q ? [{ task: t }] : []),
    ...t.subs.filter(s => norm(s.label) === q).map(s => ({ task: t, sub: s })),
  ]);
  if (exact.length === 1) return exact;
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

async function propose_report_fault({ text }) {
  const t = cleanText(text);
  if (!t) return { error: 'חסר תיאור של התקלה.' };
  return proposal('report_fault', { text: t }, `לדווח על תקלת ציוד: "${t}"?`);
}

async function propose_mark_prep_done({ station, tasks }) {
  if (!STATIONS.includes(station)) return { error: `פס לא מוכר: ${station}` };
  const wanted = (Array.isArray(tasks) ? tasks : [tasks]).map(cleanText).filter(Boolean).slice(0, MAX_ITEMS);
  if (!wanted.length) return { error: 'לא צוין איזו משימה.' };
  const items = await checklistItems(station);
  const day = T.serviceDay();
  const [doneTasks, doneSubs] = await Promise.all([
    readData(`prep_tasks_${station}_${day}`, []),
    readData(`prep_subs_${station}_${day}`, []),
  ]);

  const picked = [], notFound = [], ambiguous = [], already = [], temps = [];
  for (const q of wanted) {
    const hits = resolveTask(items, q);
    if (!hits.length) { notFound.push(q); continue; }
    if (hits.length > 1) { ambiguous.push({ asked: q, options: hits.slice(0, 6).map(describe) }); continue; }
    const [hit] = hits;
    if (hit.task.temp) { temps.push(hit.task.label); continue; }
    const subIds = hit.sub ? [hit.sub.id] : hit.task.subs.map(s => s.id);
    const isDone = subIds.length ? subIds.every(id => doneSubs.includes(id)) : doneTasks.includes(hit.task.id);
    if (isDone) { already.push(describe(hit)); continue; }
    if (!picked.some(p => p.taskId === hit.task.id && p.subId === (hit.sub?.id || null))) {
      picked.push({ taskId: hit.task.id, subId: hit.sub?.id || null, label: describe(hit) });
    }
  }

  const report = {
    ...(notFound.length ? { not_found: notFound, all_tasks: items.map(t => t.label) } : {}),
    ...(ambiguous.length ? { ambiguous, message: 'שאל את הטבח לאיזו משימה התכוון.' } : {}),
    ...(already.length ? { already_done: already } : {}),
    ...(temps.length ? { temperature_tasks: temps, message_temp: 'אלה משימות טמפרטורה: צריך מספר, השתמש ב-propose_record_temperature.' } : {}),
  };
  if (!picked.length) return Object.keys(report).length ? report : { error: 'לא נמצא מה לסמן.' };

  const labels = picked.map(p => p.label);
  const summary = labels.length === 1
    ? `לסמן כבוצע ב${STATION_NAMES[station]}: "${labels[0]}"?`
    : `לסמן ${labels.length} משימות כבוצעו ב${STATION_NAMES[station]}?`;
  return {
    ...proposal('mark_prep_done', { station, items: picked.map(({ taskId, subId }) => ({ taskId, subId })) }, summary, labels),
    ...report,
  };
}

async function propose_record_temperature({ station, task, value }) {
  if (!STATIONS.includes(station)) return { error: `פס לא מוכר: ${station}` };
  const v = Number(value);
  if (!Number.isFinite(v) || v < -60 || v > 300) return { error: 'הטמפרטורה לא הגיונית.' };
  const items = (await checklistItems(station)).filter(t => t.temp);
  if (!items.length) return { error: `אין משימות טמפרטורה בצ׳קליסט של ${STATION_NAMES[station]}.` };
  const hits = task ? resolveTask(items, task) : (items.length === 1 ? [{ task: items[0] }] : []);
  if (hits.length !== 1) {
    return { ambiguous: true, message: 'לאיזו בדיקת טמפרטורה? שאל את הטבח.', options: items.map(t => t.label) };
  }
  const t = hits[0].task;
  const { min, max } = t.temp;
  const out = (min != null && v < min) || (max != null && v > max);
  const range = min != null && max != null ? ` (טווח ${min}–${max})` : '';
  return proposal('record_temperature', { station, taskId: t.id, value: v },
    `לרשום ${fmt(v)}° ב"${t.label}"${range}?${out ? ' ⚠️ מחוץ לטווח — המשימה תסומן כתקועה' : ''}`);
}

async function shelfLifeFor(recipeId) {
  const overrides = await readData('shelf_life_overrides', []);
  const base = SHELF_LIFE[recipeId] || DEFAULT_SHELF_LIFE;
  const o = overrides.find(x => x.id === recipeId);
  return o ? { ...base, hours: o.hours } : base;
}

async function propose_log_prep_batch({ recipe, batches }, ctx) {
  const { allRecipes, findOne } = require('./tools'); // lazy: tools.js requires this file
  const r = findOne(await allRecipes(), recipe);
  if (!r) return { error: `לא מצאתי מתכון בשם "${recipe}". חפש עם search_recipes.` };
  const n = Number(batches) > 0 ? Math.min(Number(batches), 50) : 1;
  const sl = await shelfLifeFor(r.id);
  const days = sl.hours >= 48 ? `${fmt(sl.hours / 24)} ימים` : `${sl.hours} שעות`;
  return proposal('log_prep_batch', { recipeId: r.id, batches: n, station: ctx?.station || null },
    `לרשום הכנה במקרר: ${fmt(n)} ${r.batchUnit || 'אצווה'} ${r.name}? (תוקף ${days})`);
}

async function propose_start_timer({ name, minutes }) {
  const m = Number(minutes);
  if (!Number.isFinite(m) || m <= 0 || m > 600) return { error: 'צריך מספר דקות בין 1 ל-600.' };
  const label = cleanText(name) || 'טיימר';
  return proposal('start_timer', { name: label, seconds: Math.round(m * 60) }, `להפעיל טיימר ${fmt(m)} דק׳ — ${label}?`);
}

async function proteinList() {
  return readData('protein_count', []);
}

async function propose_update_protein_count({ items }, ctx) {
  const said = norm(ctx?.convoText || ctx?.userText);
  const wanted = (Array.isArray(items) ? items : []).slice(0, MAX_ITEMS);
  if (!wanted.length) return { error: 'לא צוין מה לעדכן.' };
  const list = await proteinList();
  const changes = [], notFound = [];
  const guesses = [];
  for (const w of wanted) {
    const qty = Number(w?.qty);
    if (!Number.isFinite(qty) || qty < 0 || qty > 999) { notFound.push(`${w?.name} (כמות לא תקינה)`); continue; }
    const q = norm(w?.name);
    const exact = list.filter(i => norm(i.name) === q);
    // A new row, only when the cook asked to add it and said its name ("תוסיף שניצל דובר סול").
    if (w?.new && !exact.length) {
      const name = cleanText(w.name).slice(0, 60);
      if (!name || (said && !said.includes(norm(name)))) { notFound.push(`${w?.name} (פריט חדש: צריך את השם כמו שהטבח אמר)`); continue; }
      changes.push({ newName: name, qty: Math.round(qty), label: `➕ ${name}: ${Math.round(qty)} (פריט חדש)` });
      continue;
    }
    if (exact.length === 1) {
      // The cook never said this full name (the agent filled it in): mark it so the cook checks it.
      const guessed = said && !said.includes(norm(exact[0].name));
      changes.push({ id: exact[0].id, qty: Math.round(qty), guessed,
        label: `${exact[0].name}: ${Math.round(qty)} (היה ${exact[0].qty})${guessed ? ' ⚠️ לא נאמר בשם המלא' : ''}` });
      continue;
    }
    // Only the exact name goes on the card. "שניצל" is not assumed to be "שניצל סלמון": the cook is asked.
    const near = list.filter(i => norm(i.name).includes(q) || (q.length > 2 && q.includes(norm(i.name))) || looselyNames(w?.name, i.name));
    if (near.length) guesses.push({ asked: w?.name, qty: Math.round(qty), maybe: near.map(h => h.name) });
    else notFound.push(w?.name);
  }
  const report = {
    ...(notFound.length ? { not_found: notFound, all_items: list.map(i => i.name) } : {}),
    ...(guesses.length ? { not_exact: guesses, message: 'אל תניח. שאל את הטבח לאיזה פריט התכוון (בשם המלא מהרשימה), ורק אחרי התשובה שלח כרטיס אחד עם כל הפריטים.' } : {}),
  };
  // Nothing goes on a card until every name is clear, so the cook gets one card, not two.
  // The agent already got "ask the cook" in this answer and now sends names the cook never said:
  // it is guessing. Refuse, so the cook is really asked.
  if (ctx && ctx.proteinUnclear && changes.some(c => c.guessed)) {
    return { error: 'עוד לא שאלת את הטבח. אל תשלים שמות בעצמך: שאל אותו קודם, וחכה לתשובה שלו.' };
  }
  // One card with everything, or no card: anything unclear or unknown means ask first.
  if (guesses.length || notFound.length || !changes.length) {
    if (ctx) ctx.proteinUnclear = true;
    return { ...report, ...(changes.length ? { clear_so_far: changes.map(c => c.label) } : {}), message: 'לא נשלח כרטיס. שאל את הטבח על הפריטים שלא ברורים (הצע את השמות מהרשימה), ואחרי התשובה שלח קריאה אחת עם כל הפריטים.' };
  }
  const labels = changes.map(c => c.label);
  const check = changes.some(c => c.guessed) ? ' בדוק את מה שמסומן ⚠️' : '';
  const summary = (labels.length === 1 ? `לעדכן ספירת חלבונים — ${labels[0]}?` : `לעדכן ${labels.length} פריטים בספירת החלבונים?`) + check;
  return { ...proposal('update_protein_count', { items: changes.map(({ id, newName, qty }) => (newName ? { newName, qty } : { id, qty })) }, summary, labels), ...report };
}

// ── Execute (only after the cook tapped "כן") ────────────────────────────────

async function execute(kind, payload, who) {
  const author = who.displayName || who.chefId;
  const day = T.serviceDay();

  if (kind === 'add_shortage' || kind === 'add_shift_note' || kind === 'report_fault') {
    const text = cleanText(payload?.text);
    if (!text) throw new Error('BAD_PAYLOAD');
    const entry = { id: Date.now(), text, author, time: nowLabel() };
    if (kind === 'add_shortage') entry.status = 'reported';
    if (kind === 'report_fault') Object.assign(entry, { day, shift: T.currentShift(), status: 'open' });
    const docId = { add_shortage: 'missing_items', add_shift_note: 'shift_notes', report_fault: 'equipment_faults' }[kind];
    await kitchenDoc(docId).set({ data: FieldValue.arrayUnion(entry) }, { merge: true });
    return { add_shortage: `נוסף לחוסרים: ${text}`, add_shift_note: `נוספה הערת משמרת: ${text}`, report_fault: `דווחה תקלה: ${text}` }[kind];
  }

  if (kind === 'mark_prep_done') {
    const { station } = payload || {};
    // Older cards carried a single { taskId, subId }.
    const wanted = Array.isArray(payload?.items) ? payload.items.slice(0, MAX_ITEMS) : [{ taskId: payload?.taskId, subId: payload?.subId }];
    if (!STATIONS.includes(station) || !wanted.length) throw new Error('BAD_PAYLOAD');
    const tasks = await checklistItems(station);
    const subIds = [], taskIds = [], labels = [];
    for (const w of wanted) {
      const task = tasks.find(t => t.id === w.taskId);
      if (!task || task.temp || (w.subId && !task.subs.some(s => s.id === w.subId))) throw new Error('BAD_PAYLOAD');
      // A task with sub-items is done when every sub-item is ticked (computePrepProgress).
      if (w.subId) subIds.push(w.subId);
      else if (task.subs.length) subIds.push(...task.subs.map(s => s.id));
      else taskIds.push(task.id);
      labels.push(w.subId ? `${task.label} — ${task.subs.find(s => s.id === w.subId).label}` : task.label);
    }
    const writes = [];
    if (subIds.length) writes.push(kitchenDoc(`prep_subs_${station}_${day}`).set({ data: FieldValue.arrayUnion(...subIds) }, { merge: true }));
    if (taskIds.length) {
      // Same as setTaskStatus(id, 'done'): done, and no longer "in progress" or "stuck".
      writes.push(
        kitchenDoc(`prep_tasks_${station}_${day}`).set({ data: FieldValue.arrayUnion(...taskIds) }, { merge: true }),
        kitchenDoc(`prep_progress_${station}_${day}`).set({ data: FieldValue.arrayRemove(...taskIds) }, { merge: true }),
        kitchenDoc(`prep_stuck_${station}_${day}`).set({ data: FieldValue.arrayRemove(...taskIds) }, { merge: true }),
      );
    }
    await Promise.all(writes);
    return labels.length === 1 ? `סומן כבוצע: ${labels[0]}` : `סומנו ${labels.length} משימות כבוצעו`;
  }

  if (kind === 'record_temperature') {
    const { station, taskId } = payload || {};
    const value = Number(payload?.value);
    if (!STATIONS.includes(station) || !Number.isFinite(value)) throw new Error('BAD_PAYLOAD');
    const task = (await checklistItems(station)).find(t => t.id === taskId && t.temp);
    if (!task) throw new Error('BAD_PAYLOAD');
    const { min, max } = task.temp;
    const outOfRange = (min != null && value < min) || (max != null && value > max);
    const reading = { taskId, value, min, max, by: author, time: nowLabel(), outOfRange };
    await updateList(`prep_temps_${station}_${day}`, list => [...list.filter(r => r.taskId !== taskId), reading]);
    // Same as onTempCommit → setTaskStatus(id, outOfRange ? 'stuck' : 'done')
    await Promise.all([
      kitchenDoc(`prep_tasks_${station}_${day}`).set({ data: outOfRange ? FieldValue.arrayRemove(taskId) : FieldValue.arrayUnion(taskId) }, { merge: true }),
      kitchenDoc(`prep_stuck_${station}_${day}`).set({ data: outOfRange ? FieldValue.arrayUnion(taskId) : FieldValue.arrayRemove(taskId) }, { merge: true }),
      kitchenDoc(`prep_progress_${station}_${day}`).set({ data: FieldValue.arrayRemove(taskId) }, { merge: true }),
    ]);
    return `נרשם ${fmt(value)}° ב${task.label}${outOfRange ? ' — מחוץ לטווח, סומן כתקוע' : ''}`;
  }

  if (kind === 'log_prep_batch') {
    const { allRecipes } = require('./tools');
    const r = (await allRecipes()).find(x => String(x.id) === String(payload?.recipeId));
    const n = Number(payload?.batches);
    if (!r || !(n > 0 && n <= 50)) throw new Error('BAD_PAYLOAD');
    const sl = await shelfLifeFor(r.id);
    const now = Date.now();
    const batch = {
      id: `pb_${r.id}_${now}`,
      recipeId: r.id,
      recipeName: r.name,
      station: r.station || (STATIONS.includes(payload?.station) ? payload.station : 'cold'),
      batches: n,
      batchUnit: r.batchUnit,
      preparedBy: author,
      preparedAt: new Date(now).toISOString(),
      shelfLifeHours: sl.hours,
      expiresAt: new Date(now + sl.hours * 3600000).toISOString(),
      hasDryKit: sl.hasDryKit,
      dryKitDone: false,
    };
    await updateList('prep_batches_index', list => [batch, ...list]);
    return `נרשם במקרר: ${fmt(n)} ${r.batchUnit || 'אצווה'} ${r.name}`;
  }

  if (kind === 'update_protein_count') {
    const wanted = Array.isArray(payload?.items) ? payload.items.slice(0, MAX_ITEMS) : [];
    if (!wanted.length || wanted.some(w => !Number.isFinite(Number(w.qty)) || Number(w.qty) < 0 || Number(w.qty) > 999)) throw new Error('BAD_PAYLOAD');
    const ref = kitchenDoc('protein_count');
    let updated = 0;
    await db().runTransaction(async tx => {
      const snap = await tx.get(ref);
      const list = snap.exists ? snap.data().data || [] : [];
      const existing = wanted.filter(w => !w.newName);
      const byId = Object.fromEntries(existing.map(w => [w.id, Math.round(Number(w.qty))]));
      if (!Object.keys(byId).every(id => list.some(i => i.id === id))) throw new Error('BAD_PAYLOAD');
      // New rows go at the end, like "הוסף פריט" on the screen. A name that already exists just gets its count.
      const added = [];
      wanted.filter(w => w.newName).forEach((w, n) => {
        const name = cleanText(w.newName).slice(0, 60);
        if (!name) throw new Error('BAD_PAYLOAD');
        const same = list.find(i => norm(i.name) === norm(name));
        if (same) byId[same.id] = Math.round(Number(w.qty));
        else added.push({ id: `custom_${Date.now()}_${n}`, name, qty: Math.round(Number(w.qty)) });
      });
      updated = Object.keys(byId).length + added.length;
      tx.set(ref, { data: [...list.map(i => (i.id in byId ? { ...i, qty: byId[i.id] } : i)), ...added] });
    });
    return `ספירת החלבונים עודכנה (${updated} פריטים)`;
  }

  throw new Error('UNKNOWN_ACTION');
}

// ── Definitions ──────────────────────────────────────────────────────────────

const obj = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false });
const NOTE = 'לא שומר כלום: מציג לטבח כרטיס אישור, ורק לחיצה שלו על "כן" שומרת.';
const STATION = { type: 'string', enum: STATIONS, description: 'cold = פס קר, hot = פס חם, checker = צ׳קר. ברירת מחדל: הפס של הטבח' };

const ACTION_TOOLS = [
  { name: 'propose_add_shortage', run: propose_add_shortage,
    description: `הוספת פריט לרשימת החוסרים. ${NOTE} פריט אחד בכל קריאה; כמה פריטים = כמה קריאות.`,
    input_schema: obj({ item: { type: 'string', description: 'מה חסר, קצר וברור. למשל "שמנת 2 ליטר"' } }, ['item']) },
  { name: 'propose_add_shift_note', run: propose_add_shift_note,
    description: `הוספת הערת משמרת (העברת משמרת). ${NOTE}`,
    input_schema: obj({ text: { type: 'string', description: 'נוסח ההערה' } }, ['text']) },
  { name: 'propose_report_fault', run: propose_report_fault,
    description: `דיווח על תקלת ציוד (מקרר, תנור, טרמומיקס, משקל...). ${NOTE}`,
    input_schema: obj({ text: { type: 'string', description: 'מה התקלקל, קצר. למשל "טרמומיקס לא נדלק"' } }, ['text']) },
  { name: 'propose_mark_prep_done', run: propose_mark_prep_done,
    description: `סימון משימות מהצ׳קליסט היומי כבוצעו — אחת או כמה בבת אחת (משימה שלמה או פריט בתוכה). ${NOTE} כמה משימות = קריאה אחת עם כולן. אם חוזר ambiguous או not_found — שאל את הטבח.`,
    input_schema: obj({
      station: STATION,
      tasks: { type: 'array', items: { type: 'string' }, description: 'שמות המשימות או הפריטים כמו שהטבח אמר' },
    }, ['station', 'tasks']) },
  { name: 'propose_record_temperature', run: propose_record_temperature,
    description: `רישום טמפרטורה במשימת טמפרטורה בצ׳קליסט (מקרר, מקפיא...). מחוץ לטווח = המשימה תסומן כתקועה. ${NOTE}`,
    input_schema: obj({
      station: STATION,
      task: { type: 'string', description: 'שם הבדיקה, למשל "מקרר ירקות". אפשר ריק אם יש רק אחת' },
      value: { type: 'number', description: 'מעלות צלזיוס' },
    }, ['station', 'value']) },
  { name: 'propose_log_prep_batch', run: propose_log_prep_batch,
    description: `רישום הכנה שהוכנה ונכנסה למקרר (מסך ההכנות), עם תאריך תפוגה אוטומטי לפי המתכון. ${NOTE}`,
    input_schema: obj({
      recipe: { type: 'string', description: 'שם המתכון' },
      batches: { type: 'number', description: 'כמה אצוות. ברירת מחדל 1' },
    }, ['recipe']) },
  { name: 'propose_start_timer', run: propose_start_timer,
    description: `הפעלת טיימר בטלפון של הטבח. ${NOTE}`,
    input_schema: obj({
      name: { type: 'string', description: 'על מה הטיימר, למשל "ביצים רכות"' },
      minutes: { type: 'number', description: 'כמה דקות' },
    }, ['minutes']) },
  { name: 'propose_update_protein_count', run: propose_update_protein_count,
    description: `עדכון ספירת חלבונים: הכמות שנשארה עכשיו (לא תוספת). אפשר גם להוסיף פריט חדש לרשימה (new: true) כשהטבח ביקש. כמה פריטים = קריאה אחת. שים לב לאיזה פריט שייך כל מספר, בדיוק כמו שהטבח אמר. ${NOTE}`,
    input_schema: obj({
      items: { type: 'array', items: obj({
        name: { type: 'string' },
        qty: { type: 'number', description: 'כמה יש עכשיו' },
        new: { type: 'boolean', description: 'true רק לפריט שלא קיים ברשימה והטבח ביקש להוסיף אותו. השם בדיוק כמו שהטבח אמר' },
      }, ['name', 'qty']), description: 'הפריטים והכמויות' },
    }, ['items']) },
];

const ACTION_LABELS = {
  propose_add_shortage: 'מכין הוספה לחוסרים',
  propose_add_shift_note: 'מכין הערת משמרת',
  propose_report_fault: 'מכין דיווח תקלה',
  propose_mark_prep_done: 'מחפש את המשימות בצ׳קליסט',
  propose_record_temperature: 'מכין רישום טמפרטורה',
  propose_log_prep_batch: 'מכין רישום הכנה',
  propose_start_timer: 'מכין טיימר',
  propose_update_protein_count: 'מכין עדכון ספירה',
};

module.exports = { ACTION_TOOLS, ACTION_LABELS, execute };
