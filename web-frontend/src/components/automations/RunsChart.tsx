'use client';

import React from 'react';

/**
 * Runs per day, stacked: succeeded (accent) on failed (error tone). Other outcomes (cancelled, skipped) are left out
 * of the bars, as they are of the success rate.
 */
export function RunsChart({ series }: { series: Array<{ date: string; succeeded: number; failed: number }> }) {
  const max = Math.max(1, ...series.map((d) => d.succeeded + d.failed));
  const ticks = Array.from(new Set([0, Math.round(max / 2), max]));
  const H = 160;
  const label = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const every = Math.max(1, Math.ceil(series.length / 8));
  const total = series.reduce((n, d) => n + d.succeeded + d.failed, 0);
  return (
    <figure aria-label={`${total} finished runs over ${series.length} days`}>
      <div className="flex gap-3">
        <div className="flex h-40 flex-col justify-between py-0.5 text-right font-mono text-[10px] text-muted-foreground tabular-nums">
          {[...ticks].reverse().map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
        <div className="relative h-40 flex-1">
          {ticks.map((t) => (
            <div key={t} className="absolute inset-x-0 border-t border-border" style={{ bottom: `${(t / max) * 100}%` }} />
          ))}
          <div className="absolute inset-0 flex items-end gap-1">
            {series.map((d) => {
              const s = (d.succeeded / max) * H;
              const f = (d.failed / max) * H;
              return (
                <div key={d.date} className="flex h-full flex-1 flex-col justify-end" title={`${label(d.date)}: ${d.succeeded} succeeded, ${d.failed} failed`}>
                  {d.failed > 0 && <div className="w-full rounded-t-[3px] bg-destructive/70" style={{ height: f }} />}
                  {d.succeeded > 0 && <div className={`w-full bg-primary ${d.failed > 0 ? '' : 'rounded-t-[3px]'}`} style={{ height: s }} />}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="ml-8 mt-2 flex gap-1 pl-3 font-mono text-[10px] text-muted-foreground">
        {series.map((d, i) => (
          <span key={d.date} className="flex-1 truncate text-center">{i % every === 0 ? label(d.date) : ''}</span>
        ))}
      </div>
      <figcaption className="mt-3 flex gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-primary" />Succeeded</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-destructive/70" />Failed</span>
      </figcaption>
    </figure>
  );
}
