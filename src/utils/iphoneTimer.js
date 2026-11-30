// Starts the iPhone's own Clock timer, which rings even when the phone is locked.
// A web app cannot do that itself: it asks a shortcut the cook creates once in the
// Shortcuts app (name below; it takes the number of seconds as its input).
import { useState } from 'react';

export const SHORTCUT_NAME = 'KitchenTimer';
// iCloud share link of that shortcut: a cook adds it with one tap instead of building it
export const SHORTCUT_INSTALL_URL = 'https://www.icloud.com/shortcuts/bfff04fb5aee4d2e972309868e6b7bd0';
const KEY = 'villa_akadia_iphone_ring'; // per phone: the shortcut exists on this phone

// Without a time, the iPhone shows its own picker to swipe and choose one
export const shortcutUrl = seconds =>
  `shortcuts://run-shortcut?name=${SHORTCUT_NAME}${seconds ? `&input=text&text=${Math.round(seconds)}` : ''}`;

export function isIos() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

// Must be called straight from a tap
export function startIphoneTimer(seconds) {
  window.location.href = shortcutUrl(seconds);
}

export function useIphoneRing() {
  const [on, setOn] = useState(() => {
    try { return localStorage.getItem(KEY) === '1'; } catch (_) { return false; }
  });
  function set(next) {
    setOn(next);
    try {
      if (next) localStorage.setItem(KEY, '1');
      else localStorage.removeItem(KEY);
    } catch (_) { /* ignore */ }
  }
  return [isIos() && on, set];
}
