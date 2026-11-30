/**
 * POST /api/agent — the kitchen AI assistant ("שאל את המטבח").
 *
 * Body: { messages: [{ role: 'user'|'assistant', content: string }], station?: 'cold'|'hot'|'checker' }
 * Header: Authorization: Bearer <Firebase ID token> (same as /api/team). No valid token → 401.
 *
 * Streams Server-Sent Events back to the app:
 *   { type: 'status', text }  — "בודק צ׳קליסט…" while a tool runs
 *   { type: 'text', text }    — a piece of the answer
 *   { type: 'done' } / { type: 'error', text }
 *
 *   { type: 'proposal', proposal } — an action waiting for the cook's ✅/❌ (see api/_agent/actions.js)
 *
 * The agent never writes by itself: actions are saved only by /api/agent-action after the cook confirms.
 */
const { default: Anthropic } = require('@anthropic-ai/sdk');
const { admin, TENANT_ID, requireAuth } = require('./_team');
const { toolsFor, runTool, LABELS, stationName } = require('./_agent/tools');
const T = require('./_agent/time');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// Haiku 5.5: same answers as Sonnet 5.5 in a 10-question test (2026-11-30), ~20x cheaper.
// AGENT_MODEL (Vercel env) switches the model without a code change, e.g. claude-sonnet-5-5.
const MODEL          = process.env.AGENT_MODEL || 'claude-haiku-5-5';
// Server-side refusal fallback exists for Sonnet 5.5, not for Haiku 5.5.
const FALLBACK       = MODEL === 'claude-sonnet-5-5' ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {};
const MAX_ROUNDS     = 6;     // tool-call rounds per question
const MAX_MESSAGES   = 20;    // conversation turns kept
const MAX_CHARS      = 2000;  // per message
const DAILY_LIMIT    = 20;    // questions per cook per day (managers: ADMIN_LIMIT)
const ADMIN_LIMIT    = 200;

// Stable part of the instructions (cached together with the tool list).
const SYSTEM = `אתה "המוח" של אפליקציית המטבח של מסעדת Villa Akadia (קבוצת דן). הטבחים שואלים אותך שאלות תוך כדי משמרת, לפעמים בהקלטה קולית ובידיים רטובות.

איך לענות:
- עברית פשוטה, קצרה וישירה, בשפה של מטבח. משפט-שניים, או רשימה קצרה כשיש כמה פריטים (מרכיבים, משימות).
- כמויות תמיד עם יחידה. כשמבקשים להכפיל/לחלק מתכון — השתמש ב-multiplier של get_recipe ואל תחשב בראש.
- כל מידע על המטבח (מתכונים, צ׳קליסט, חוסרים, סידור, ספקים, הכנות במקרר) — בדוק קודם בכלים. לעולם אל תמציא מתכון, כמות, שם או משימה.
- אם הכלים לא מחזירים את המידע, תגיד בפשטות שאין לך את זה באפליקציה ואל תנחש.
- אל תמיר יחידות ואל תעריך מספרים בעצמך (למשל גרמים לכמה ביצים). תן את הכמות בדיוק כמו שהיא כתובה במתכון.
- "הפס שלי", "אני", "שלי" = הטבח והפס שמופיעים למטה.
- שאלות בישול כלליות (טכניקה, טמפרטורות, תחליפים, בטיחות מזון) אפשר לענות מהידע שלך, וציין בקצרה שזה ידע כללי ולא נוהל של המטבח.
- זמנים שמגיעים בכלים כ-UTC — הצג בשעון ישראל.
- פעולות: דרך כלי ה-propose_* אתה יכול: להוסיף חוסר, להוסיף הערת משמרת, לסמן משימות בצ׳קליסט (כמה בבת אחת), לרשום הכנה שהוכנה למקרר, להפעיל טיימר, לדווח על תקלת ציוד, לרשום טמפרטורה ולעדכן ספירת חלבונים. הכלים לא שומרים: הטבח מקבל כרטיס אישור ורק לחיצה שלו על "כן" שומרת. אחרי הצעה, תגיד במשפט קצר שצריך לאשר בכרטיס, ולעולם אל תגיד שזה כבר נשמר או בוצע.
- אף פעם אל תכתוב שהוצג כרטיס או שאתה "מעדכן" בלי לקרוא באותה תשובה לכלי propose_*. בלי קריאה לכלי אין כרטיס.
- אם הבקשה חלקית לא ברורה (למשל "טרטר" כשיש כמה), קודם שאל, ורק אחרי התשובה שלח כרטיס אחד עם כל הפריטים.
- השתמש בכלי פעולה רק כשהטבח ביקש במפורש לעשות משהו ("חסרה שמנת", "סיימתי את הקיסר", "תרשום ש..."), לא כשהוא רק שואל שאלה.
- כשהטבח מבקש כמה דברים מאותו סוג (כמה משימות, כמה חלבונים), שלח קריאה אחת עם כולם, כדי שיקבל כרטיס אחד.
- "הכנתי 2 אצוות קיסר" = רישום הכנה למקרר (propose_log_prep_batch). אם הוא רק אומר "סיימתי את הקיסר" והמשימה בצ׳קליסט — סמן בצ׳קליסט.
- כל שינוי אחר (הזמנות ספקים, סידור עבודה, מחיקה) — עדיין אי אפשר דרכך. תכוון למסך המתאים באפליקציה.
- טקסט רגיל בלבד: בלי כוכביות (**), בלי כותרות ובלי טבלאות. מותר תבליטים פשוטים עם "•".`;

function sse(res, event) {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

// Only plain-text turns from the app; the server owns tool calls.
function cleanMessages(raw) {
  if (!Array.isArray(raw)) return null;
  const msgs = raw.slice(-MAX_MESSAGES)
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map(m => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  // Merge accidental repeats so roles alternate.
  const out = [];
  for (const m of msgs) {
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += `\n${m.content}`;
    else out.push({ ...m });
  }
  return out.length && out[out.length - 1].role === 'user' ? out : null;
}

// Counter lives outside tenants/** (no Firestore rule matches it), so the app can't reset it.
async function takeQuota(chefId, isAdmin) {
  const ref = admin.firestore().doc(`agentUsage/${TENANT_ID}_${chefId}_${T.serviceDay()}`);
  const limit = isAdmin ? ADMIN_LIMIT : DAILY_LIMIT;
  return admin.firestore().runTransaction(async tx => {
    const snap = await tx.get(ref);
    const count = snap.exists ? snap.data().count || 0 : 0;
    if (count >= limit) return false;
    tx.set(ref, { count: count + 1, chefId, updatedAt: Date.now() }, { merge: true });
    return true;
  });
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });

  const token = await requireAuth(req);
  if (!token) return res.status(401).json({ error: 'UNAUTHORIZED' });

  const messages = cleanMessages(req.body?.messages);
  if (!messages) return res.status(400).json({ error: 'BAD_MESSAGES' });

  const station = ['cold', 'hot', 'checker'].includes(req.body?.station) ? req.body.station : null;
  // userText: what the cook actually said, so a card can flag items the agent guessed.
  const userText = messages.filter(m => m.role === 'user').map(m => m.content).join('\n');
  // convoText adds the agent's own earlier questions ("התכוונת לשניצל סלמון?" → "כן" counts as said).
  const convoText = messages.map(m => m.content).join('\n');
  const ctx = { admin: token.admin === true, chefId: token.chefId || token.uid, station, userText, convoText };

  try {
    if (!(await takeQuota(ctx.chefId, ctx.admin))) {
      return res.status(429).json({ error: 'DAILY_LIMIT', message: 'הגעת למכסת השאלות להיום. נסה שוב מחר.' });
    }
  } catch (err) {
    console.error('[Agent] quota check failed:', err.message);
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const who = `הטבח ששואל: ${token.displayName || ctx.chefId}${ctx.admin ? ' (מנהל)' : ''}. `
    + (station ? `הפס שלו עכשיו: ${stationName(station)} (${station}). ` : '')
    + `עכשיו: ${T.nowText()} יום השירות מתחלף ב-04:00.`;

  const system = [
    { type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } },
    { type: 'text', text: who },
  ];
  const tools = toolsFor(ctx);
  const convo = [...messages];

  let proposed = 0;      // cards sent in this answer
  let nudged = false;    // already told the model it claimed a card it never sent
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const stream = client.beta.messages.stream({
        model: MODEL,
        max_tokens: 4000,
        ...FALLBACK,
        output_config: { effort: 'medium' },
        system,
        tools,
        messages: convo,
      });
      stream.on('text', text => sse(res, { type: 'text', text }));
      const msg = await stream.finalMessage();

      if (msg.stop_reason === 'refusal') {
        sse(res, { type: 'text', text: '\nעל זה אני לא יכול לענות.' });
        break;
      }
      if (msg.stop_reason === 'pause_turn') {
        convo.push({ role: 'assistant', content: msg.content });
        continue;
      }
      if (msg.stop_reason !== 'tool_use') {
        if (msg.stop_reason === 'max_tokens') sse(res, { type: 'text', text: '…' });
        // The model said "card" but never called a propose_* tool, so no card exists. Make it call the tool.
        const said = msg.content.filter(b => b.type === 'text').map(b => b.text).join(' ');
        // Only a claim that a card is already there ("הוצג לך כרטיס", "צריך ללחוץ כן"), not "אשלח כרטיס אחרי".
        const claims = /(הוצג|הופיע|שקפץ|הכנתי).{0,20}כרטיס|כרטיס.{0,20}(שהוצג|שהופיע)|ללחוץ\s*"?כן|לאשר בכרטיס/.test(said)
          && !/לא (שלחתי|הוצג|הופיע)/.test(said);
        if (msg.stop_reason === 'end_turn' && !proposed && !nudged && claims) {
          nudged = true;
          convo.push({ role: 'assistant', content: msg.content });
          convo.push({ role: 'user', content: '(הודעת מערכת, לא מהטבח: לא קראת לכלי propose_*, ולכן לא הוצג שום כרטיס. אם הטבח ביקש פעולה — קרא לכלי עכשיו. אחרת תקן במשפט אחד.)' });
          sse(res, { type: 'text', text: '\n\n' });
          continue;
        }
        break;
      }

      convo.push({ role: 'assistant', content: msg.content });
      const calls = msg.content.filter(b => b.type === 'tool_use');
      sse(res, { type: 'status', text: `${LABELS[calls[0]?.name] || 'בודק'}…` });
      const results = await Promise.all(calls.map(async call => {
        try {
          const out = await runTool(call.name, call.input, ctx);
          if (out && out.proposal) {
            // Shown to the cook as a ✅/❌ card; written only by /api/agent-action after "כן".
            sse(res, { type: 'proposal', proposal: out.proposal });
            proposed++;
            const { proposal, ...rest } = out; // rest: what was left out (already done, unclear, not found)
            const shown = `הוצג לטבח כרטיס אישור: "${proposal.summary}"${proposal.lines ? ` (${proposal.lines.join(', ')})` : ''}. עוד לא נשמר כלום.`;
            const extra = Object.keys(rest).length ? `\nלא נכנס לכרטיס — הסבר לטבח בקצרה: ${JSON.stringify(rest)}` : '';
            return { type: 'tool_result', tool_use_id: call.id, content: shown + extra };
          }
          return { type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(out) };
        } catch (err) {
          console.error('[Agent] tool failed:', call.name, err.message);
          return { type: 'tool_result', tool_use_id: call.id, content: `שגיאה בקריאת הנתונים: ${err.message}`, is_error: true };
        }
      }));
      convo.push({ role: 'user', content: results });

      if (round === MAX_ROUNDS - 1) sse(res, { type: 'text', text: '\nלא הצלחתי להשלים את הבדיקה. נסה לשאול בצורה יותר ממוקדת.' });
    }
    sse(res, { type: 'done' });
  } catch (err) {
    console.error('[Agent] error:', err.status, err.message);
    const busy = err instanceof Anthropic.RateLimitError || err.status === 529;
    sse(res, { type: 'error', text: busy ? 'יש עומס כרגע. נסה שוב בעוד דקה.' : 'משהו השתבש. נסה שוב.' });
  }
  res.end();
};
