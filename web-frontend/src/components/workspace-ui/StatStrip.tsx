import React from 'react';
import { cn } from '@/lib/utils';
import { TONE_CLASSES, type Tone } from '@/lib/ui/status-tokens';

export interface StatItem {
  key: string;
  label: string;
  value: number | string | null;
  hint?: string;
  /** Colours the number only when it needs attention (e.g. overdue > 0). */
  tone?: Tone;
  /** Shown as a plain figure even when the strip is clickable (no single filter matches it). */
  readOnly?: boolean;
}

/**
 * Headline figures that double as filters: clicking one selects it, clicking again clears it.
 * Without `onSelect` the figures are plain read-only stats.
 */
export function StatStrip({
  items,
  selected,
  onSelect,
  loading,
  className,
  label = 'Summary',
}: {
  items: StatItem[];
  selected?: string | null;
  onSelect?: (key: string | null) => void;
  loading?: boolean;
  className?: string;
  label?: string;
}) {
  // Six figures go six-across only on wide screens; fewer go across from small screens up
  const wide = items.length >= 6;
  const cols = wide ? 'lg:grid-cols-6' : items.length === 5 ? 'sm:grid-cols-5' : items.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-4';
  return (
    <dl aria-label={label} className={cn('grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-surface', cols, className)}>
      {items.map((item, i) => {
        const active = selected === item.key;
        const value = loading || item.value == null ? '–' : item.value;
        const body = (
          <>
            <dt className="text-xs text-muted-foreground">{item.label}</dt>
            <dd
              className={cn(
                'mt-1 text-xl font-semibold tabular-nums tracking-tight text-foreground',
                item.tone && item.tone !== 'neutral' && TONE_CLASSES[item.tone].text,
              )}
            >
              {value}
            </dd>
            {item.hint && <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{item.hint}</p>}
          </>
        );
        const cell = cn(
          'relative min-w-0 px-4 py-3 text-left',
          i % 2 === 1 && 'border-l border-border',
          wide
            ? [i >= 2 && 'max-lg:border-t max-lg:border-border', i > 0 && 'lg:border-l lg:border-border']
            : [i >= 2 && 'max-sm:border-t max-sm:border-border', i > 0 && 'sm:border-l sm:border-border'],
        );
        if (!onSelect || item.readOnly) {
          return (
            <div key={item.key} className={cell}>
              {body}
            </div>
          );
        }
        return (
          <button
            key={item.key}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(active ? null : item.key)}
            className={cn(
              cell,
              'transition-colors duration-150 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              active && 'bg-surface-hover after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-primary',
            )}
          >
            {body}
          </button>
        );
      })}
    </dl>
  );
}
