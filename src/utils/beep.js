// Timer sound, shared by the timer screen and step-by-step cooking.

export function beep(ctxRef) {
  try { navigator.vibrate?.([300, 150, 300, 150, 600]); } catch (_) { /* ignore */ }
  const ctx = ctxRef.current;
  if (!ctx) return;
  try {
    // A clear bell: three rising notes, played twice. Soft start and long fade so it
    // is easy on the ears, with a quiet octave on top to carry over kitchen noise.
    const out = ctx.createDynamicsCompressor();
    out.connect(ctx.destination);
    [1047, 1319, 1568, 1047, 1319, 1568].forEach((note, i) => {
      const start = ctx.currentTime + i * 0.16 + (i > 2 ? 0.25 : 0);
      [[note, 0.6], [note * 2, 0.15]].forEach(([frequency, volume]) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.value = frequency; // sine wave
        g.gain.setValueAtTime(0.001, start);
        g.gain.exponentialRampToValueAtTime(volume, start + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
        o.connect(g); g.connect(out);
        o.start(start); o.stop(start + 0.52);
      });
    });
  } catch (_) { /* ignore */ }
}

// Phones only allow sound after a tap: call this from a tap handler
export function unlockAudio(ctxRef) {
  if (!ctxRef.current) {
    try { ctxRef.current = new (window.AudioContext || window.webkitAudioContext)(); } catch (_) { /* ignore */ }
  }
  ctxRef.current?.resume?.();
}

// Short click while turning the time dial
let lastTick = 0;
export function tick(ctxRef) {
  const ctx = ctxRef.current;
  const now = Date.now();
  if (!ctx || now - lastTick < 35) return;
  lastTick = now;
  try {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 1500;
    g.gain.setValueAtTime(0.08, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.025);
    o.connect(g); g.connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + 0.05);
  } catch (_) { /* ignore */ }
}
