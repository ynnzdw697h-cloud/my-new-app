// Read-only tools the kitchen AI agent can call. Each one reads the same data the app screens show:
// the built-in lists in src/data/*.js plus the live Firestore docs under tenants/{tenantId}/kitchen/*.
// Tools never write anything (stage 1). Manager-only data is checked here, by the token's admin claim.

const { admin, TENANT_ID, loadDocs, STATIC_CHEFS } = require('../_team');
const T = require('./time');
const { ACTION_TOOLS, ACTION_LABELS } = require('./actions');

// Plain-data files only (no imports inside them), loaded straight from the app source
// so the agent never has its own copy of recipes or tasks.
const { RECIPES }        = require('../../src/data/recipes.js');
const { PREP_TASKS }     = require('../../src/data/prepTasks.js');
const { MAIN_DISHES }    = require('../../src/data/mainDishes.js');
const { SHELF_LIFE, DEFAULT_SHELF_LIFE } = require('../../src/data/shelfLife.js');
const { STATIONS }       = require('../../src/data/stations.js');
const { WEEKLY_TASKS, DAYS } = require('../../src/data/weeklyTasks.js');
const { STEP_OVERRIDES } = require('../../src/data/stepOverrides.js');
const { SUPPLIERS }      = require('../../src/data/suppliers.js');

const db = () => admin.firestore();
const kitchenDoc = id => db().doc(`tenants/${TENANT_ID}/kitchen/${id}`);

// Most app docs are { data: <value> } (useFirestoreArray / useFirestoreSet / useFirestoreDoc).
async function readData(id, fallback) {
  const snap = await kitchenDoc(id).get();
  if (!snap.exists) return fallback;
  const v = snap.data().data;
  return v === undefined ? fallback : v;
}
async function readRaw(id) {
  const snap = await kitchenDoc(id).get();
  return snap.exists ? snap.data() : null;
}

const STATION_NAMES = {
  ...Object.fromEntries(Object.values(STATIONS).map(s => [s.id, s.name])),
  trainee: 'התלמדות פס קר',
  air: 'פס אוויר',
};
const stationName = id => STATION_NAMES[id] || id;
const editKey = id => String(id).replace(/\./g, '_');
const norm = s => String(s || '').toLowerCase().replace(/[׳'"״`]/g, '').replace(/\s+/g, ' ').trim();
const matches = (text, q) => !q || norm(text).includes(norm(q));

// ── Recipes ──────────────────────────────────────────────────────────────────

async function allRecipes() {
  const [custom, edits] = await Promise.all([readData('custom_recipes', []), readRaw('recipe_edits')]);
  return [...RECIPES, ...custom].map(r => {
    const e = edits && edits[editKey(r.id)];
    return e ? { ...r, ...e } : r;
  });
}

function findOne(list, query) {
  const q = norm(query);
  return list.find(r => String(r.id) === String(query))
    || list.find(r => norm(r.name) === q)
    || list.find(r => norm(r.name).includes(q))
    || list.find(r => q.includes(norm(r.name)));
}

function stepText(s) {
  if (typeof s === 'string') return s;
  return s?.text || s?.title || JSON.stringify(s);
}

async function search_recipes({ query }) {
  const list = await allRecipes();
  const found = list.filter(r =>
    matches(r.name, query) || matches(r.category, query) || matches(stationName(r.station), query)
    || (r.ingredients || []).some(i => matches(i.name, query)));
  return {
    count: found.length,
    recipes: found.slice(0, 40).map(r => ({
      id: r.id, name: r.name, station: stationName(r.station), category: r.category,
      uses_ingredient: query && !matches(r.name, query) ? true : undefined,
    })),
  };
}

async function get_recipe({ recipe, multiplier }) {
  const list = await allRecipes();
  const r = findOne(list, recipe);
  if (!r) return { error: `לא נמצא מתכון בשם "${recipe}". נסה search_recipes.` };
  const k = Number(multiplier) > 0 ? Number(multiplier) : 1;
  const stepsDoc = await readRaw('recipe_steps');
  const edited = stepsDoc && Array.isArray(stepsDoc[editKey(r.id)]) ? stepsDoc[editKey(r.id)] : null;
  const steps = edited || STEP_OVERRIDES[r.id] || STEP_OVERRIDES[editKey(r.id)] || r.steps || [];
  const sl = SHELF_LIFE[r.id] || DEFAULT_SHELF_LIFE;
  const round = n => Math.round(n * 100) / 100;
  return {
    id: r.id, name: r.name, station: stationName(r.station), category: r.category,
    description: r.description || undefined, notes: r.notes || undefined, prepTime: r.prepTime,
    amount_for: `${round((r.batches || 1) * k)} ${r.batchUnit || 'אצווה'}`,
    multiplier: k,
    ingredients: (r.ingredients || []).map(i => ({ name: i.name, amount: round(Number(i.amount) * k), unit: i.unit })),
    steps: steps.map(stepText),
    shelf_life_hours: sl.hours,
    shelf_life_note: sl.hasDryKit ? 'יש להפריד ערכת יבש 24 שעות לפני תפוגה' : undefined,
  };
}

// ── Dishes ───────────────────────────────────────────────────────────────────

async function get_dishes({ query }) {
  const custom = await readData('custom_dishes', []);
  const list = [...MAIN_DISHES, ...custom];
  const found = list.filter(d => matches(d.name, query) || matches(d.category, query)
    || (d.directIngredients || []).some(i => matches(i.name, query))
    || (d.subRecipes || []).some(s => matches(s.name, query)));
  if (!found.length) return { error: `לא נמצאה מנה שמתאימה ל-"${query}".`, all_dishes: list.map(d => d.name) };
  return {
    dishes: found.slice(0, 6).map(d => ({
      name: d.name, category: d.category, station: stationName(d.station), description: d.description,
      allergens: d.allergens, sellingPrice: d.sellingPrice,
      ingredients: (d.directIngredients || []).map(i => `${i.name} ${i.qty ?? ''} ${i.unit ?? ''}`.trim()),
      sub_recipes: (d.subRecipes || []).map(s => `${s.name}${s.portionDesc ? ` (${s.portionDesc})` : ''}`),
      steps: (d.steps || d.assemblySteps || []).map(stepText),
    })),
  };
}

// ── Prep checklist ───────────────────────────────────────────────────────────

async function get_prep_status({ station, day }) {
  if (!PREP_TASKS[station] && !STATIONS[station]) return { error: `פס לא מוכר: ${station}. אפשרויות: cold, hot, checker` };
  const d = day || T.serviceDay();
  const [done, subs, custom, hidden, inProgress, stuck] = await Promise.all([
    readData(`prep_tasks_${station}_${d}`, []),
    readData(`prep_subs_${station}_${d}`, []),
    readData(`custom_prep_${station}`, []),
    readData(`hidden_prep_${station}`, []),
    readData(`prep_progress_${station}_${d}`, []),
    readData(`prep_stuck_${station}_${d}`, []),
  ]);
  const doneSet = new Set([...done, ...subs]);
  const hiddenSet = new Set(hidden);
  const tasks = [...(PREP_TASKS[station] || []).filter(t => !hiddenSet.has(t.id)), ...custom];
  const status = t => {
    if (t.subItems) {
      const n = t.subItems.filter(s => doneSet.has(s.id)).length;
      if (n === t.subItems.length) return 'בוצע';
      const left = t.subItems.filter(s => !doneSet.has(s.id)).map(s => s.label || s.name || s.id);
      return `חלקי (${n}/${t.subItems.length}), נשאר: ${left.join(', ')}`;
    }
    if (doneSet.has(t.id)) return 'בוצע';
    if (stuck.includes(t.id)) return 'תקוע';
    if (inProgress.includes(t.id)) return 'בתהליך';
    return 'לא בוצע';
  };
  const byShift = {};
  tasks.forEach(t => {
    (byShift[t.shift || 'כללי'] ||= []).push({ task: t.task, details: t.details || undefined, status: status(t) });
  });
  // Counted like the app's progress bar (computePrepProgress): each sub-item is one item.
  const itemIds = tasks.flatMap(t => (t.subItems ? t.subItems.map(s => s.id) : [t.id]));
  const finished = itemIds.filter(id => doneSet.has(id)).length;
  return {
    station: stationName(station), day: d,
    done_items: `${finished}/${itemIds.length}`,
    done_tasks: `${tasks.filter(t => status(t) === 'בוצע').length}/${tasks.length}`,
    note: 'done_items הוא המספר שמופיע בפס ההתקדמות באפליקציה',
    tasks_by_shift: byShift,
  };
}

async function get_weekly_tasks({ station, day }) {
  const st = station || 'cold';
  const today = T.serviceDay();
  const week = T.weekStart(today);
  const dayName = day || DAYS?.[T.dayIndex(today)] || T.DAY_NAMES[T.dayIndex(today)];
  const [completed, custom, hidden] = await Promise.all([
    readData(`weekly_${st}_${week}`, []),
    readData(`custom_weekly_${st}`, []),
    readData(`hidden_weekly_${st}`, []),
  ]);
  const hiddenSet = new Set(hidden);
  const doneSet = new Set(completed);
  const tasks = [...WEEKLY_TASKS.filter(t => !hiddenSet.has(t.id)), ...custom]
    .filter(t => !day || t.day === dayName || t.day === day);
  return {
    station: stationName(st), week_starting: week, day: day ? dayName : 'כל השבוע',
    tasks: tasks.map(t => ({ day: t.day, task: t.task, category: t.category, notes: t.notes || undefined, done: doneSet.has(t.id) })),
  };
}

// ── Shortages, notes, faults, announcements ─────────────────────────────────

const MISSING_LABEL = { reported: 'דווח', ordered: 'הוזמן', arrived: 'הגיע' };

async function get_shortages({ include_arrived }) {
  const items = await readData('missing_items', []);
  const today = T.serviceDay();
  const yesterday = T.addDays(today, -1);
  const list = items
    .filter(i => {
      const st = i.status || 'reported';
      if (st !== 'arrived') return true;
      return include_arrived && T.serviceDayOfMs(Number(i.id)) >= yesterday;
    })
    .map(i => ({
      item: i.text, status: MISSING_LABEL[i.status || 'reported'], reported_by: i.author,
      day: T.serviceDayOfMs(Number(i.id)), time: i.time,
    }));
  return { today, open_count: list.filter(i => i.status !== 'הגיע').length, items: list };
}

async function get_shift_notes({ days_back }) {
  const back = Math.min(Math.max(Number(days_back) || 1, 0), 7);
  const from = T.addDays(T.serviceDay(), -back);
  const [notes, faults] = await Promise.all([readData('shift_notes', []), readData('equipment_faults', [])]);
  return {
    from_day: from,
    notes: notes.filter(n => T.serviceDayOfMs(Number(n.id)) >= from)
      .map(n => ({ text: n.text, by: n.author, day: T.serviceDayOfMs(Number(n.id)), time: n.time })),
    open_equipment_faults: faults.filter(f => f.status !== 'fixed').map(f => ({ text: f.text, by: f.author, day: f.day, time: f.time })),
  };
}

async function get_announcements() {
  const list = await readData('announcements', []);
  return {
    announcements: list.filter(a => !a.removed).slice(-10)
      .map(a => ({ text: a.text, by: a.author, day: a.day, time: a.time })),
  };
}

// ── Protein count & prepared batches ─────────────────────────────────────────

async function get_protein_count() {
  const items = await readData('protein_count', []);
  return { items: items.map(i => ({ name: i.name, qty: i.qty })) };
}

async function get_prepared_batches() {
  const batches = await readData('prep_batches_index', []);
  const now = Date.now();
  const active = batches.filter(b => b.status !== 'consumed' && b.status !== 'wasted');
  return {
    note: 'זמנים ב-UTC; תמיר לשעון ישראל בתשובה',
    batches: active.slice(0, 60).map(b => ({
      name: b.recipeName, amount: `${b.batches} ${b.batchUnit || ''}`.trim(), station: stationName(b.station),
      prepared_by: b.preparedBy, prepared_at: b.preparedAt, expires_at: b.expiresAt,
      hours_left: b.expiresAt ? Math.round((Date.parse(b.expiresAt) - now) / 360000) / 10 : undefined,
      dry_kit_pending: b.hasDryKit && !b.dryKitDone ? true : undefined,
    })),
  };
}

// ── Suppliers ────────────────────────────────────────────────────────────────

async function get_supplier_info({ supplier }) {
  const sup = supplier ? SUPPLIERS.find(s => s.id === supplier || matches(s.name, supplier) || matches(s.type, supplier)) : null;
  if (!sup) return { suppliers: SUPPLIERS.map(s => ({ id: s.id, name: s.name, type: s.type })) };
  const [catalog, order, custom] = await Promise.all([
    readData('supplier_catalog', []),
    readRaw(`order_${sup.id}`),
    readData(`custom_items_${sup.id}`, []),
  ]);
  const items = catalog.filter(i => i.supplier === sup.id && i.active !== false);
  const byId = Object.fromEntries([...items, ...custom].map(i => [i.id, i]));
  const quantities = order?.quantities || {};
  const ordered = Object.entries(quantities).filter(([, q]) => Number(q) > 0)
    .map(([id, q]) => ({ item: byId[id]?.name || id, qty: q, unit: byId[id]?.unit }));
  return {
    supplier: sup.name, type: sup.type,
    current_order: ordered,
    catalog: items.slice(0, 150).map(i => ({ name: i.name, unit: i.unit, category: i.category, standing_qty: i.standing_qty ?? undefined })),
  };
}

// ── Schedule ─────────────────────────────────────────────────────────────────

async function chefNames() {
  const names = Object.fromEntries(STATIC_CHEFS.map(c => [c.id, c.displayName]));
  try { (await loadDocs()).forEach(d => { if (d.displayName) names[d.id] = d.displayName; }); } catch { /* built-in names */ }
  return names;
}

const SHIFT_NAMES = { morning: 'בוקר', evening: 'ערב' };
const SHIFT_STARTS = { morning: '07:45', evening: '14:45' };
const STATION_STARTS = { 'evening-checker': '12:00' };

async function get_schedule({ week }) {
  const ws = T.weekStart(T.serviceDay());
  const start = week === 'next' ? T.addDays(ws, 7) : ws;
  const [pub, names] = await Promise.all([readData(`schedule_published_${start}`, null), chefNames()]);
  if (!pub) return { week_starting: start, published: false, message: 'הסידור לשבוע הזה עוד לא פורסם' };
  const rows = Object.entries(pub.slots || {}).map(([key, chefId]) => {
    const [d, shift, station] = key.split('-');
    const det = pub.details?.[key] || {};
    const time = det.time || STATION_STARTS[`${shift}-${station}`] || pub.times?.[`${d}-${shift}`] || SHIFT_STARTS[shift];
    return {
      d: Number(d), date: T.addDays(start, Number(d)), day: T.DAY_NAMES[Number(d)], shift: SHIFT_NAMES[shift] || shift,
      station: stationName(station), cook: names[chefId] || chefId, arrive: time, note: det.note || undefined,
    };
  }).sort((a, b) => a.d - b.d || a.shift.localeCompare(b.shift));
  return { week_starting: start, published: true, shifts: rows.map(({ d, ...r }) => r) };
}

// Manager only. Profiles hold cook ratings, so this is checked against the token, never the client.
async function get_manager_schedule_data({ week }, ctx) {
  if (!ctx.admin) return { error: 'המידע הזה זמין רק למנהלים.' };
  const ws = T.weekStart(T.serviceDay());
  const start = week === 'this' ? ws : T.addDays(ws, 7);
  const col = id => db().doc(`tenantsAdmin/${TENANT_ID}/schedule/${id}`).get().then(s => (s.exists ? s.data().data : null));
  const names = await chefNames();
  const [profiles, draft] = await Promise.all([col('profiles'), col(`draft_${start}`)]);
  const ids = Object.keys(names);
  const avail = await Promise.all(ids.map(id => readData(`shift_avail_${start}_${id}`, null)));
  return {
    week_starting: start,
    cook_profiles: Object.fromEntries(Object.entries(profiles || {}).map(([id, p]) => [names[id] || id, p])),
    draft: draft ? Object.entries(draft.assignments || {}).map(([key, a]) => {
      const [d, shift, station] = key.split('-');
      return { day: T.DAY_NAMES[Number(d)], shift: SHIFT_NAMES[shift] || shift, station: stationName(station), cook: names[a.chefId] || a.chefId || 'ריק' };
    }) : null,
    submissions: ids.map((id, i) => avail[i] && { cook: names[id], shifts: avail[i].shifts, wanted: avail[i].wanted, note: avail[i].note })
      .filter(Boolean),
    submissions_legend: 'shifts: "<יום 0=ראשון>-<morning|evening>": 0 לא יכול, 1 יכול, 2 מעדיף',
  };
}

// ── Definitions ──────────────────────────────────────────────────────────────

const str = description => ({ type: 'string', description });
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const STATION_PARAM = { type: 'string', enum: ['cold', 'hot', 'checker'], description: 'cold = פס קר, hot = פס חם, checker = צ׳קר' };

const TOOLS = [
  { name: 'search_recipes', run: search_recipes,
    description: 'חיפוש מתכונים (הכנות, רטבים, צירים, בצקים) לפי שם, קטגוריה, פס או מרכיב. מחזיר רשימת שמות. שאילתה ריקה מחזירה את כל המתכונים.',
    input_schema: obj({ query: str('מילת חיפוש, למשל "קיסר", "ציר", "שום". מחרוזת ריקה = הכל') }, ['query']) },
  { name: 'get_recipe', run: get_recipe,
    description: 'מתכון מלא: מרכיבים וכמויות, שלבי הכנה וחיי מדף. אפשר להכפיל/לחלק עם multiplier (2 = כפול, 0.5 = חצי).',
    input_schema: obj({ recipe: str('שם המתכון או המזהה שלו'), multiplier: { type: 'number', description: 'כמה אצוות. ברירת מחדל 1' } }, ['recipe']) },
  { name: 'get_dishes', run: get_dishes,
    description: 'מנות מהתפריט (הרכבה): מרכיבים, תתי-מתכונים, אלרגנים, מחיר. חיפוש לפי שם מנה, קטגוריה או מרכיב.',
    input_schema: obj({ query: str('שם מנה, קטגוריה או מרכיב') }, ['query']) },
  { name: 'get_prep_status', run: get_prep_status,
    description: 'מצב הצ׳קליסט היומי של פס: מה בוצע, מה בתהליך, מה תקוע ומה נשאר, לפי הכנות בוקר/צהריים.',
    input_schema: obj({ station: STATION_PARAM, day: str('תאריך YYYY-MM-DD. ברירת מחדל: היום') }, ['station']) },
  { name: 'get_weekly_tasks', run: get_weekly_tasks,
    description: 'משימות שבועיות (הכנות שעושים ביום קבוע בשבוע) ומה כבר סומן השבוע.',
    input_schema: obj({ station: STATION_PARAM, day: str('שם יום בעברית, למשל "שני". בלי = כל השבוע') }) },
  { name: 'get_shortages', run: get_shortages,
    description: 'רשימת החוסרים שהטבחים דיווחו, עם סטטוס: דווח / הוזמן / הגיע.',
    input_schema: obj({ include_arrived: { type: 'boolean', description: 'לכלול גם מה שהגיע אתמול/היום' } }) },
  { name: 'get_shift_notes', run: get_shift_notes,
    description: 'הערות משמרת (העברת משמרת) ותקלות ציוד פתוחות.',
    input_schema: obj({ days_back: { type: 'integer', description: 'כמה ימים אחורה, 0-7. ברירת מחדל 1' } }) },
  { name: 'get_announcements', run: get_announcements,
    description: 'הודעות מהמנהלים לצוות.', input_schema: obj({}) },
  { name: 'get_protein_count', run: get_protein_count,
    description: 'ספירת החלבונים האחרונה (טרטרים, פילה דג וכו׳).', input_schema: obj({}) },
  { name: 'get_prepared_batches', run: get_prepared_batches,
    description: 'הכנות שהוכנו ונמצאות במקרר: מי הכין, מתי, ומתי פג התוקף.', input_schema: obj({}) },
  { name: 'get_supplier_info', run: get_supplier_info,
    description: 'ספקים: רשימת ספקים, קטלוג המוצרים של ספק וההזמנה הפתוחה שלו. בלי ספק = רשימת הספקים.',
    input_schema: obj({ supplier: str('שם או מזהה ספק, למשל "עלה עלה" או "ירקות"') }) },
  { name: 'get_schedule', run: get_schedule,
    description: 'סידור העבודה שפורסם: מי עובד באיזו משמרת, באיזה פס ומתי מגיעים.',
    input_schema: obj({ week: { type: 'string', enum: ['this', 'next'], description: 'השבוע או השבוע הבא' } }) },
];

const ADMIN_TOOLS = [
  { name: 'get_manager_schedule_data', run: get_manager_schedule_data,
    description: 'למנהלים בלבד: טיוטת הסידור, הגשות זמינות של הטבחים ופרופילי טבחים (דירוגים לפי פס, הערות).',
    input_schema: obj({ week: { type: 'string', enum: ['this', 'next'], description: 'ברירת מחדל: השבוע הבא' } }) },
];

function toolsFor(ctx) {
  return [...TOOLS, ...(ctx.admin ? ADMIN_TOOLS : []), ...ACTION_TOOLS]
    .map(({ name, description, input_schema }) => ({ name, description, input_schema }));
}

const LABELS = {
  search_recipes: 'מחפש מתכונים', get_recipe: 'פותח מתכון', get_dishes: 'בודק מנות',
  get_prep_status: 'בודק צ׳קליסט', get_weekly_tasks: 'בודק משימות שבועיות', get_shortages: 'בודק חוסרים',
  get_shift_notes: 'קורא הערות משמרת', get_announcements: 'קורא הודעות', get_protein_count: 'בודק ספירת חלבונים',
  get_prepared_batches: 'בודק הכנות במקרר', get_supplier_info: 'בודק ספקים', get_schedule: 'בודק סידור עבודה',
  get_manager_schedule_data: 'בודק נתוני מנהל',
  ...ACTION_LABELS,
};

async function runTool(name, input, ctx) {
  const tool = [...TOOLS, ...ADMIN_TOOLS, ...ACTION_TOOLS].find(t => t.name === name);
  if (!tool) return { error: `כלי לא מוכר: ${name}` };
  return tool.run(input || {}, ctx);
}

module.exports = { toolsFor, runTool, LABELS, stationName, allRecipes, findOne };
