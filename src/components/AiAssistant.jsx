import { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChefHat, X, Mic, Send, Trash2, Check } from 'lucide-react';
import { auth } from '../firebase';
import { useBackClose } from '../hooks/useBackClose';
import { useHaptic } from '../hooks/useHaptic';
import { startTimer } from '../utils/timerStore';

// "שאל את המטבח" — the AI assistant. A round button on every screen opens a full-screen chat.
// The answers come from /api/agent, which reads the app's real data (recipes, checklist,
// shortages, schedule, suppliers). It can also add a shortage, add a shift note or tick a checklist
// task, but only through a card the cook confirms with "כן" (see api/_agent/actions.js).

const SUGGESTIONS = [
  'מה נשאר לי בצ׳קליסט?',
  'מה חסר היום?',
  'מי עובד מחר?',
  'כמה שמן לרוטב קיסר כפול 2?',
];

const ERRORS = {
  401: 'צריך להתחבר מחדש כדי לדבר עם העוזר.',
  429: 'הגעת למכסת השאלות להיום. נסה שוב מחר.',
};

const SpeechRecognition = typeof window !== 'undefined'
  && (window.SpeechRecognition || window.webkitSpeechRecognition);

// The chat shows plain text: drop markdown bold/headings if the model adds them.
const plain = t => (t || '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,6}\s*/gm, '');

const storageKey = user => `ai_chat_${user}`;
function loadChat(user) {
  try { return JSON.parse(sessionStorage.getItem(storageKey(user)) || '[]'); } catch { return []; }
}

// What the agent sees of an earlier answer: its text plus what happened to each action card.
const PROPOSAL_NOTE = { pending: 'ממתין לאישור', done: 'הטבח אישר ונשמר', cancelled: 'הטבח ביטל', error: 'השמירה נכשלה', replaced: 'הוחלף בכרטיס חדש' };
function historyText(m) {
  const notes = (m.proposals || []).map(p => `[${PROPOSAL_NOTE[p.state] || PROPOSAL_NOTE.pending}: ${p.summary}]`);
  return [m.content, ...notes].filter(Boolean).join('\n');
}

async function confirmAction(proposal) {
  // Timers live on this phone, so they start here and never reach the server.
  if (proposal.kind === 'start_timer') {
    const { name, seconds } = proposal.payload || {};
    if (!(seconds > 0)) throw new Error('BAD_PAYLOAD');
    startTimer(name, seconds);
    return `הטיימר רץ: ${name}`;
  }
  const user = auth.currentUser;
  if (!user) throw new Error('UNAUTHORIZED');
  const res = await fetch('/api/agent-action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify({ kind: proposal.kind, payload: proposal.payload }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'SAVE_FAILED');
  return data.message;
}

// Sends the conversation and calls onEvent for every streamed event.
async function askAgent(messages, station, onEvent) {
  const user = auth.currentUser;
  if (!user) throw Object.assign(new Error('UNAUTHORIZED'), { status: 401 });
  const res = await fetch('/api/agent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify({ messages, station }),
  });
  if (!res.ok || !res.body) throw Object.assign(new Error('HTTP'), { status: res.status });

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 2);
      if (line.startsWith('data: ')) {
        try { onEvent(JSON.parse(line.slice(6))); } catch { /* partial event */ }
      }
    }
  }
}

export default function AiAssistant({ user, station, className = '', style }) {
  const [open, setOpen]         = useState(false);
  const [messages, setMessages] = useState(() => loadChat(user));
  const [input, setInput]       = useState('');
  const [busy, setBusy]         = useState(false);
  const [status, setStatus]     = useState('');
  const [listening, setListening] = useState(false);
  const listRef  = useRef(null);
  const recRef   = useRef(null);
  const vibrate  = useHaptic();

  const close = useCallback(() => { recRef.current?.abort(); setOpen(false); }, []);
  useBackClose(open, close);

  useEffect(() => {
    try { sessionStorage.setItem(storageKey(user), JSON.stringify(messages.slice(-30))); } catch { /* ignore */ }
  }, [user, messages]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, status, open]);

  const send = useCallback(async text => {
    const q = (text || '').trim();
    if (!q || busy) return;
    vibrate();
    setInput('');
    const kept = messages.filter(m => !m.error);
    const history = [...kept.map(m => ({ role: m.role, content: m.role === 'assistant' ? historyText(m) : m.content })), { role: 'user', content: q }];
    setMessages([...kept, { role: 'user', content: q }, { role: 'assistant', content: '' }]);
    setBusy(true);
    setStatus('חושב…');

    const update = fn => setMessages(prev => {
      const next = [...prev];
      next[next.length - 1] = fn(next[next.length - 1]);
      return next;
    });

    try {
      await askAgent(history.slice(-20), station, ev => {
        if (ev.type === 'text') { setStatus(''); update(m => ({ ...m, content: m.content + ev.text })); }
        else if (ev.type === 'status') setStatus(ev.text);
        else if (ev.type === 'proposal') {
          // A new card replaces any older card of the same kind still waiting for an answer,
          // so the cook never has two protein-count cards to choose between.
          setMessages(prev => prev.map((m, i) => {
            const old = (m.proposals || []).map(p => (p.state === 'pending' && p.kind === ev.proposal.kind ? { ...p, state: 'replaced' } : p));
            return i === prev.length - 1
              ? { ...m, proposals: [...old, { ...ev.proposal, state: 'pending' }] }
              : (m.proposals ? { ...m, proposals: old } : m);
          }));
        }
        else if (ev.type === 'error') update(m => ({ ...m, content: m.content || ev.text, error: !m.content }));
      });
    } catch (err) {
      const msg = ERRORS[err.status] || 'אין חיבור לעוזר כרגע. נסה שוב.';
      update(m => ({ ...m, content: m.content || msg, error: !m.content }));
    } finally {
      update(m => (m.content ? m : { ...m, content: 'לא התקבלה תשובה. נסה שוב.', error: true }));
      setBusy(false);
      setStatus('');
    }
  }, [busy, messages, station, vibrate]);

  // ✅ / ❌ on an action card
  const setProposal = (msgIndex, id, patch) => setMessages(prev => prev.map((m, i) => (i !== msgIndex ? m : {
    ...m, proposals: m.proposals.map(p => (p.id === id ? { ...p, ...patch } : p)),
  })));

  async function answerProposal(msgIndex, p, yes) {
    vibrate();
    if (!yes) { setProposal(msgIndex, p.id, { state: 'cancelled' }); return; }
    setProposal(msgIndex, p.id, { state: 'saving' });
    try {
      const result = await confirmAction(p);
      setProposal(msgIndex, p.id, { state: 'done', result });
    } catch {
      setProposal(msgIndex, p.id, { state: 'error' });
    }
  }

  // Speech: keeps listening through short pauses and sends only after 2 seconds of silence,
  // so a cook who stops to think mid-sentence isn't cut off. Tapping the mic again sends at once.
  const SILENCE_MS = 2000;
  const MAX_LISTEN_MS = 60000;
  function toggleMic() {
    if (!SpeechRecognition) return;
    if (listening) { recRef.current?.stop(); return; }
    const rec = new SpeechRecognition();
    rec.lang = 'he-IL';
    rec.interimResults = true;
    rec.continuous = true;
    let finalText = '';
    let silence = null;
    const stopSoon = () => { clearTimeout(silence); silence = setTimeout(() => rec.stop(), SILENCE_MS); };
    const hardStop = setTimeout(() => rec.stop(), MAX_LISTEN_MS);
    rec.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += `${e.results[i][0].transcript} `;
        else interim += e.results[i][0].transcript;
      }
      setInput((finalText + interim).trim());
      stopSoon();
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => {
      clearTimeout(silence);
      clearTimeout(hardStop);
      setListening(false);
      recRef.current = null;
      if (finalText.trim()) send(finalText);
    };
    recRef.current = rec;
    vibrate();
    setListening(true);
    // Before the first word there is more time to start talking.
    try { rec.start(); silence = setTimeout(() => rec.stop(), 6000); } catch { setListening(false); }
  }

  const empty = messages.length === 0;

  return (
    <>
      <button
        onClick={() => { vibrate(); setOpen(true); }}
        aria-label="שאל את המטבח"
        className={`fixed z-40 w-16 h-16 rounded-full flex items-center justify-center active:scale-95 transition-transform ${className}`}
        style={{
          background: 'linear-gradient(135deg, #8B5CF6, #3B82F6)',
          boxShadow: '0 8px 24px rgba(59,130,246,0.35)',
          ...style,
        }}
      >
        <ChefHat size={30} color="#fff" strokeWidth={2} />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 40 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-50 flex flex-col"
            style={{ background: 'var(--bg)', height: '100dvh' }}
            dir="rtl"
            role="dialog"
            aria-label="שאל את המטבח"
          >
            {/* Header */}
            <header
              className="flex-shrink-0 flex items-center gap-3 px-4"
              style={{ paddingTop: 'env(safe-area-inset-top, 0px)', minHeight: 'calc(64px + env(safe-area-inset-top, 0px))', borderBottom: '1px solid var(--border)' }}
            >
              <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0"
                style={{ background: 'linear-gradient(135deg, #8B5CF6, #3B82F6)' }}>
                <ChefHat size={22} color="#fff" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-h3 text-text-primary font-black">שאל את המטבח</div>
                <div className="text-sm" style={{ color: 'var(--text-3)' }}>מתכונים, צ׳קליסט, חוסרים, סידור וספקים</div>
              </div>
              {!empty && (
                <button onClick={() => setMessages([])} disabled={busy} aria-label="שיחה חדשה"
                  className="w-12 h-12 rounded-2xl flex items-center justify-center active:bg-white/10"
                  style={{ color: 'var(--text-2)' }}>
                  <Trash2 size={22} />
                </button>
              )}
              <button onClick={close} aria-label="סגור"
                className="w-12 h-12 rounded-2xl flex items-center justify-center active:bg-white/10"
                style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}>
                <X size={24} />
              </button>
            </header>

            {/* Conversation */}
            <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-5 space-y-4">
              {empty && (
                <div className="space-y-4 pt-4">
                  <p className="text-xl font-bold text-text-primary">היי {user}, מה תרצה לדעת?</p>
                  <p className="text-base" style={{ color: 'var(--text-2)' }}>
                    אפשר לכתוב או ללחוץ על המיקרופון ולדבר.
                  </p>
                  <div className="grid gap-3">
                    {SUGGESTIONS.map(s => (
                      <button key={s} onClick={() => send(s)}
                        className="text-right text-lg font-semibold rounded-2xl px-5 min-h-[60px] active:bg-white/10"
                        style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((m, i) => (
                <div key={i} className={`flex flex-col gap-2 ${m.role === 'user' ? 'items-start' : 'items-end'}`}>
                  <div
                    dir="auto"
                    className="max-w-[88%] rounded-2xl px-4 py-3 text-lg leading-relaxed whitespace-pre-wrap break-words"
                    style={m.role === 'user'
                      ? { background: 'rgba(59,130,246,0.22)', color: 'var(--text)' }
                      : { background: 'var(--bg-card-solid)', border: '1px solid var(--border)', color: m.error ? 'var(--danger)' : 'var(--text)' }}
                  >
                    {plain(m.content) || (busy && i === messages.length - 1 ? (status || 'חושב…') : '')}
                  </div>
                  {(m.proposals || []).map(p => (
                    <ActionCard key={p.id} p={p} onAnswer={yes => answerProposal(i, p, yes)} />
                  ))}
                </div>
              ))}
              {busy && status && messages[messages.length - 1]?.content && (
                <div className="text-base" style={{ color: 'var(--text-3)' }}>{status}</div>
              )}
            </div>

            {/* Input */}
            <form
              onSubmit={e => { e.preventDefault(); send(input); }}
              className="flex-shrink-0 flex items-end gap-2 px-3 pt-3"
              style={{ borderTop: '1px solid var(--border)', paddingBottom: 'calc(12px + env(safe-area-inset-bottom, 0px))' }}
            >
              {SpeechRecognition && (
                <button type="button" onClick={toggleMic} disabled={busy}
                  aria-label={listening ? 'עצור הקלטה' : 'דבר'}
                  className={`w-14 h-14 flex-shrink-0 rounded-2xl flex items-center justify-center active:scale-95 transition-transform ${listening ? 'animate-pulse' : ''}`}
                  style={{
                    background: listening ? 'var(--danger)' : 'var(--bg-elevated)',
                    border: '1px solid var(--border)', color: '#fff',
                  }}>
                  <Mic size={26} />
                </button>
              )}
              <textarea
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input); } }}
                placeholder={listening ? 'מקשיב…' : 'כתוב שאלה…'}
                rows={1}
                dir="auto"
                className="flex-1 min-h-[56px] max-h-32 resize-none rounded-2xl px-4 py-3.5 text-lg outline-none"
                style={{ background: 'var(--bg-card-solid)', border: '1px solid var(--border-md)', color: 'var(--text)' }}
              />
              <button type="submit" disabled={busy || !input.trim()} aria-label="שלח"
                className="w-14 h-14 flex-shrink-0 rounded-2xl flex items-center justify-center active:scale-95 transition-transform disabled:opacity-40"
                style={{ background: 'var(--info)', color: '#fff' }}>
                <Send size={24} style={{ transform: 'scaleX(-1)' }} />
              </button>
            </form>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

// An action the assistant wants to save. Nothing is written until the cook taps "כן".
function ActionCard({ p, onAnswer }) {
  const pending = p.state === 'pending';
  const color = { done: 'var(--success)', cancelled: 'var(--text-3)', replaced: 'var(--text-3)', error: 'var(--danger)' }[p.state] || 'var(--warning)';
  const label = {
    saving: 'שומר…',
    done: `✅ ${p.result || 'נשמר'}`,
    cancelled: 'בוטל, לא נשמר כלום',
    replaced: 'הוחלף בכרטיס החדש למטה',
    error: 'השמירה נכשלה. אפשר לעשות את זה במסך עצמו.',
  }[p.state];
  return (
    <div className="w-[88%] rounded-2xl px-4 py-4 space-y-3"
      style={{ background: 'var(--bg-card-solid)', border: `1.5px solid ${color}` }}>
      <div className="text-lg font-bold leading-snug" dir="auto" style={{ color: 'var(--text)' }}>{p.summary}</div>
      {p.lines && (
        <ul className="space-y-1 text-base" dir="auto" style={{ color: 'var(--text-2)' }}>
          {p.lines.map(l => <li key={l}>• {l}</li>)}
        </ul>
      )}
      {pending ? (
        <div className="grid grid-cols-2 gap-3">
          <button onClick={() => onAnswer(true)}
            className="min-h-[56px] rounded-2xl text-lg font-bold flex items-center justify-center gap-2 active:scale-95 transition-transform"
            style={{ background: 'var(--success)', color: '#0b0b0b' }}>
            <Check size={22} strokeWidth={3} /> כן
          </button>
          <button onClick={() => onAnswer(false)}
            className="min-h-[56px] rounded-2xl text-lg font-bold flex items-center justify-center gap-2 active:scale-95 transition-transform"
            style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border-md)', color: 'var(--text)' }}>
            <X size={22} strokeWidth={3} /> לא
          </button>
        </div>
      ) : (
        <div className="text-base font-semibold" style={{ color }}>{label}</div>
      )}
    </div>
  );
}
