'use client';

import React from 'react';
import { PageLoader } from './PageLoader';
import { useLoaderConfig } from './LoaderProvider';
import { LOADER_STYLES } from '@/lib/site/loaderConfig';

/** Side-by-side preview of every loading style with the saved colour and text. */
export function LoaderPreview() {
  const cfg = useLoaderConfig();
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      {LOADER_STYLES.map((s) => {
        const active = s.value === cfg.style;
        return (
          <div
            key={s.value}
            className={`relative overflow-hidden rounded-lg border bg-background p-3 ${active ? 'border-primary ring-1 ring-primary' : 'border-border'}`}
          >
            <div className="relative flex h-28 items-center justify-center overflow-hidden rounded-md bg-surface">
              {s.value === 'BAR' ? (
                <div className="absolute inset-x-0 top-0 h-[3px] overflow-hidden" style={{ ['--atmp-loader' as string]: cfg.color || 'var(--primary)' }}>
                  <div className="atmp-loader-bar__fill h-full" />
                </div>
              ) : (
                <div className="origin-center scale-[0.6]">
                  <PageLoader variant="inline" immediate override={{ style: s.value, enabled: true }} />
                </div>
              )}
            </div>
            <p className="mt-2 text-xs font-medium text-foreground">
              {s.label} {active && <span className="text-primary">· in use</span>}
            </p>
            <p className="text-[11px] text-muted-foreground">{s.hint}</p>
          </div>
        );
      })}
    </div>
  );
}
