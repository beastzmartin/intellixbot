'use client';

import { useEffect, useRef } from 'react';

/**
 * Keeps a view current while it is on screen: calls `refresh` every `intervalMs` while the tab is visible, and
 * once straight away when the tab becomes visible again after at least half an interval. Nothing runs while the
 * tab is hidden, so idle tabs cost no requests.
 */
export function useLiveRefresh(refresh: () => unknown, intervalMs = 30_000, enabled = true) {
  const fn = useRef(refresh);
  fn.current = refresh;
  useEffect(() => {
    if (!enabled || intervalMs <= 0 || typeof document === 'undefined') return;
    let last = Date.now();
    const run = () => {
      last = Date.now();
      void fn.current();
    };
    const timer = window.setInterval(() => {
      if (!document.hidden) run();
    }, intervalMs);
    const onVisible = () => {
      if (!document.hidden && Date.now() - last >= intervalMs / 2) run();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [intervalMs, enabled]);
}
