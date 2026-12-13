'use client';

import { useEffect, useRef } from 'react';
import { nextRowIndex, shortcutKey, shouldHandleShortcut } from '@/lib/ui/shortcuts';

/**
 * Single-key page shortcuts. Built in:
 * - `/` focuses the page's search box (`[data-page-search]`),
 * - `j` / `k` move focus to the next / previous row opener (`[data-row-open]`); Enter then opens it.
 * Pages add their own keys (e.g. `n` new task, `p` new project). Nothing fires while typing or in a dialog.
 */
export function useShortcuts(handlers: Record<string, (() => void) | undefined>, enabled = true) {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const dialogOpen = Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]'));
      if (!shouldHandleShortcut(e, e.target as HTMLElement | null, dialogOpen)) return;
      const key = shortcutKey(e);
      const own = ref.current[key];
      if (own) {
        e.preventDefault();
        own();
        return;
      }
      if (key === '/') {
        const search = document.querySelector<HTMLInputElement>('[data-page-search]');
        if (search) {
          e.preventDefault();
          search.focus();
          search.select();
        }
        return;
      }
      if (key === 'j' || key === 'k') {
        const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-row-open]'));
        if (!rows.length) return;
        e.preventDefault();
        const current = rows.findIndex((r) => r === document.activeElement);
        const next = rows[nextRowIndex(current, rows.length, key === 'j' ? 1 : -1)];
        next?.focus();
        next?.scrollIntoView({ block: 'nearest' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}
