import React from 'react';
import { cn } from '@/lib/utils';
import { TONE_CLASSES, completionTone, type Tone } from '@/lib/ui/status-tokens';

/** Thin progress bar with an optional percentage. Tone follows the completion share unless given. */
export function ProgressBar({
  value,
  tone,
  showValue = true,
  label = 'Progress',
  className,
}: {
  /** 0–100. */
  value: number | null | undefined;
  tone?: Tone;
  showValue?: boolean;
  label?: string;
  className?: string;
}) {
  const pct = Math.max(0, Math.min(100, Math.round(value ?? 0)));
  const t = tone ?? completionTone(value);
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
      >
        <div className={cn('h-full rounded-full transition-[width] duration-200 ease-out', TONE_CLASSES[t].dot)} style={{ width: `${pct}%` }} />
      </div>
      {showValue && <span className="w-8 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{pct}%</span>}
    </div>
  );
}
