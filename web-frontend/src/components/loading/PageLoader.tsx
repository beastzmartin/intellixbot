'use client';

import React, { useEffect, useState } from 'react';
import { useLoaderConfig } from './LoaderProvider';
import type { LoaderConfig, LoaderStyle } from '@/lib/site/loaderConfig';

type Variant = 'page' | 'fullscreen' | 'inline';

/**
 * The loading screen every page uses. Its look comes from the Super Admin's
 * Platform Settings; `override` lets the admin preview a style before saving.
 */
export function PageLoader({
  variant = 'page',
  label,
  override,
  immediate = false,
}: {
  variant?: Variant;
  /** Accessible description, e.g. "Switching workspace". */
  label?: string;
  override?: Partial<LoaderConfig>;
  /** Skip the delay (used by previews). */
  immediate?: boolean;
}) {
  const base = useLoaderConfig();
  const cfg = { ...base, ...override };
  const [visible, setVisible] = useState(immediate || cfg.delayMs === 0);

  useEffect(() => {
    if (visible) return;
    const t = setTimeout(() => setVisible(true), cfg.delayMs);
    return () => clearTimeout(t);
  }, [visible, cfg.delayMs]);

  const text = label || cfg.text || 'Loading';
  const color = cfg.color || 'var(--primary)';
  const wrap =
    variant === 'fullscreen'
      ? 'fixed inset-0 z-50 flex items-center justify-center bg-background'
      : variant === 'page'
        ? 'flex min-h-[50vh] w-full items-center justify-center'
        : 'flex items-center justify-center py-6';

  if (!cfg.enabled && !override) {
    return <span className="sr-only" role="status">{text}</span>;
  }
  if (!visible) return <span className="sr-only" role="status">{text}</span>;

  // The bar style lives at the top of the window; the content area stays calm.
  if (cfg.style === 'BAR' && variant !== 'inline') {
    return (
      <div role="status" aria-live="polite" className={variant === 'fullscreen' ? 'fixed inset-0 z-50 bg-background' : 'min-h-[50vh]'}>
        <div className="atmp-loader-bar fixed inset-x-0 top-0 z-[60] h-[3px] overflow-hidden" style={{ ['--atmp-loader' as string]: color }}>
          <div className="atmp-loader-bar__fill h-full" />
        </div>
        <span className="sr-only">{text}</span>
      </div>
    );
  }

  return (
    <div role="status" aria-live="polite" className={wrap} style={{ ['--atmp-loader' as string]: color }}>
      <div className="flex flex-col items-center gap-3">
        <LoaderGlyph style={cfg.style} cfg={cfg} />
        {cfg.style !== 'SKELETON' && (cfg.text || label) ? <p className="text-[13px] text-muted-foreground">{text}</p> : <span className="sr-only">{text}</span>}
      </div>
    </div>
  );
}

function LoaderGlyph({ style, cfg }: { style: LoaderStyle; cfg: LoaderConfig }) {
  switch (style) {
    case 'SPINNER':
      return <span className="atmp-loader-spinner block h-8 w-8 rounded-full border-[3px] border-[color:var(--atmp-loader)] border-t-transparent" aria-hidden />;
    case 'DOTS':
      return (
        <span className="flex gap-1.5" aria-hidden>
          {[0, 1, 2].map((i) => (
            <span key={i} className="atmp-loader-dot block h-2.5 w-2.5 rounded-full" style={{ animationDelay: `${i * 160}ms` }} />
          ))}
        </span>
      );
    case 'LOGO':
      return cfg.showLogo && cfg.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cfg.logoUrl} alt="" className="atmp-loader-pulse h-12 w-12 rounded-xl object-contain" />
      ) : (
        <span className="atmp-loader-pulse flex h-12 w-12 items-center justify-center rounded-xl text-lg font-semibold text-white" style={{ background: 'var(--atmp-loader)' }} aria-hidden>
          {(cfg.appName || 'A').trim().charAt(0).toUpperCase()}
        </span>
      );
    case 'SKELETON':
      return (
        <div className="w-[min(640px,90vw)] space-y-3" aria-hidden>
          <div className="atmp-loader-shimmer h-6 w-1/3 rounded-md" />
          <div className="atmp-loader-shimmer h-4 w-2/3 rounded-md" />
          <div className="grid grid-cols-3 gap-3 pt-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="atmp-loader-shimmer h-20 rounded-lg" />
            ))}
          </div>
          <div className="atmp-loader-shimmer h-32 rounded-lg" />
        </div>
      );
    default:
      return <span className="atmp-loader-spinner block h-8 w-8 rounded-full border-[3px] border-[color:var(--atmp-loader)] border-t-transparent" aria-hidden />;
  }
}
