'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useLoaderConfig } from './LoaderProvider';

/**
 * Thin progress bar at the top of the window for every page change in the app
 * (user app and Super Admin). Starts when an in-app link is clicked and
 * finishes when the new route renders. The App Router has no router events,
 * so link clicks and back/forward are observed directly.
 */
export function RouteProgress() {
  const cfg = useLoaderConfig();
  const pathname = usePathname();
  const search = useSearchParams();
  const [state, setState] = useState<'idle' | 'running' | 'done'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const started = useRef(false);

  useEffect(() => {
    const start = () => {
      if (started.current) return;
      started.current = true;
      if (timer.current) clearTimeout(timer.current);
      // Same delay as the page loader: instant navigations show nothing.
      timer.current = setTimeout(() => setState('running'), cfg.delayMs);
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.('a');
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      const href = a.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
      let url: URL;
      try {
        url = new URL(href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      start();
    };
    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', start);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('popstate', start);
    };
  }, [cfg.delayMs]);

  // New route rendered: finish the bar.
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (!started.current) return;
    started.current = false;
    setState((s) => (s === 'running' ? 'done' : 'idle'));
    const t = setTimeout(() => setState('idle'), 300);
    return () => clearTimeout(t);
  }, [pathname, search]);

  if (!cfg.enabled || state === 'idle') return null;
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-x-0 top-0 z-[70] h-[3px] overflow-hidden"
      style={{ ['--atmp-loader' as string]: cfg.color || 'var(--primary)' }}
    >
      <div className={state === 'done' ? 'atmp-loader-bar__done h-full' : 'atmp-loader-bar__fill h-full'} />
    </div>
  );
}
