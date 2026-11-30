// The cook's own quick-start timers, kept on this phone only
import { useState } from 'react';

const KEY = 'villa_akadia_timer_shortcuts';

function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]').filter(s => s && s.id && s.name && s.seconds > 0);
  } catch (_) {
    return [];
  }
}

export function useTimerShortcuts() {
  const [shortcuts, setShortcuts] = useState(load);
  function update(change) {
    setShortcuts(prev => {
      const next = change(prev);
      try { localStorage.setItem(KEY, JSON.stringify(next)); } catch (_) { /* ignore */ }
      return next;
    });
  }
  return {
    shortcuts,
    // Saving a name that already exists replaces its time
    add: (name, seconds) => update(prev => [...prev.filter(s => s.name !== name), { id: `${Date.now()}`, name, seconds }]),
    remove: id => update(prev => prev.filter(s => s.id !== id)),
    restore: shortcut => update(prev => (prev.some(s => s.id === shortcut.id) ? prev : [...prev, shortcut])),
  };
}
