import React from 'react';
import { AlarmClock, FileCheck2, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface TaskKpiStats {
  open: number;
  overdue: number;
  awaitingApproval: number;
  completed: number;
}

type Accent = 'indigo' | 'rose' | 'amber' | 'emerald';

const ACCENT: Record<Accent, { card: string; pill: string; bar: string; art: string; selected: string }> = {
  indigo: {
    card: 'border-indigo-200/80 from-indigo-50 dark:border-indigo-400/20 dark:from-indigo-500/[0.12]',
    pill: 'border-indigo-200 bg-white/70 text-indigo-700 dark:border-indigo-400/25 dark:bg-indigo-400/10 dark:text-indigo-200',
    bar: 'bg-indigo-500',
    art: 'text-indigo-500',
    selected: 'ring-indigo-500/50',
  },
  rose: {
    card: 'border-rose-200/80 from-rose-50 dark:border-rose-400/20 dark:from-rose-500/[0.12]',
    pill: 'border-rose-200 bg-white/70 text-rose-700 dark:border-rose-400/25 dark:bg-rose-400/10 dark:text-rose-200',
    bar: 'bg-rose-500',
    art: 'text-rose-500',
    selected: 'ring-rose-500/50',
  },
  amber: {
    card: 'border-amber-200/80 from-amber-50 dark:border-amber-400/20 dark:from-amber-500/[0.12]',
    pill: 'border-amber-200 bg-white/70 text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-200',
    bar: 'bg-amber-500',
    art: 'text-amber-500',
    selected: 'ring-amber-500/50',
  },
  emerald: {
    card: 'border-emerald-200/80 from-emerald-50 dark:border-emerald-400/20 dark:from-emerald-500/[0.12]',
    pill: 'border-emerald-200 bg-white/70 text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-400/10 dark:text-emerald-200',
    bar: 'bg-emerald-500',
    art: 'text-emerald-500',
    selected: 'ring-emerald-500/50',
  },
};

/** Ornament only: a fixed curve, not a chart of the workspace's history. */
function Wave({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 96 32" fill="none" aria-hidden="true" className={className}>
      <path d="M0 26C10 26 13 17 23 18S37 25 47 18 60 7 70 10 84 5 96 3V32H0Z" fill="currentColor" opacity="0.1" />
      <path d="M0 26C10 26 13 17 23 18S37 25 47 18 60 7 70 10 84 5 96 3" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" opacity="0.55" />
    </svg>
  );
}

interface CardDef {
  key: string;
  label: string;
  value: number;
  hint: string;
  pill: string;
  accent: Accent;
  watermark?: LucideIcon;
  /** No single status filter matches it, so it stays a plain figure. */
  readOnly?: boolean;
}

/** The four headline figures on the Tasks page. Each one (except Open) is also the filter that lists those tasks. */
export function TaskKpiCards({
  stats,
  loading,
  selected,
  onSelect,
}: {
  stats: TaskKpiStats;
  loading?: boolean;
  selected?: string | null;
  onSelect: (key: string | null) => void;
}) {
  const cards: CardDef[] = [
    { key: 'OPEN', label: 'Open', value: stats.open, hint: 'Not started or in progress', pill: 'Open', accent: 'indigo', readOnly: true },
    {
      key: 'OVERDUE',
      label: 'Overdue',
      value: stats.overdue,
      hint: 'Past the due time',
      pill: stats.overdue > 0 ? 'Needs attention' : '✓ No overdue tasks',
      accent: 'rose',
      watermark: AlarmClock,
    },
    {
      key: 'AWAITING_APPROVAL',
      label: 'Awaiting approval',
      value: stats.awaitingApproval,
      hint: 'Submitted for review',
      pill: `${stats.awaitingApproval} pending`,
      accent: 'amber',
      watermark: FileCheck2,
    },
    { key: 'COMPLETED', label: 'Completed', value: stats.completed, hint: 'Done in this view', pill: 'Completed', accent: 'emerald' },
  ];

  return (
    <div role="group" aria-label="Task summary" className="grid grid-cols-2 gap-3 xl:grid-cols-4 xl:gap-4">
      {cards.map((c) => {
        const tone = ACCENT[c.accent];
        const active = selected === c.key;
        const Watermark = c.watermark;
        const shell = cn(
          'group relative flex min-w-0 sm:min-h-[116px] flex-col overflow-hidden rounded-[14px] border bg-surface bg-gradient-to-br to-transparent px-4 pb-4 pt-3.5 text-left shadow-card',
          tone.card,
        );
        const body = (
          <>
            {Watermark ? (
              <Watermark aria-hidden strokeWidth={1.25} className={cn('pointer-events-none absolute -bottom-3 right-1 h-20 w-20 opacity-[0.09]', tone.art)} />
            ) : (
              <Wave className={cn('pointer-events-none absolute bottom-3 right-4 h-7 w-16 max-sm:hidden', tone.art)} />
            )}
            <span className="flex w-full items-start justify-between gap-2">
              <span className="truncate text-[13px] font-medium text-foreground">{c.label}</span>
              {!loading && (
                <span className={cn('inline-flex h-5 shrink-0 max-sm:hidden items-center whitespace-nowrap rounded-full border px-2 text-[11px] font-medium leading-none', tone.pill)}>
                  {c.pill}
                </span>
              )}
            </span>
            <span className="relative mt-2 text-[28px] font-bold leading-none tracking-tight tabular-nums text-foreground">
              {loading ? '–' : c.value}
            </span>
            <span className="relative mt-2 truncate text-xs sm:pr-16 text-muted-foreground">{c.hint}</span>
            <span
              aria-hidden
              className={cn('absolute inset-x-0 bottom-0 h-0.5 transition-opacity duration-150', tone.bar, active ? 'opacity-100' : 'opacity-40 group-hover:opacity-80')}
            />
          </>
        );
        return c.readOnly ? (
          <div key={c.key} className={shell}>
            {body}
          </div>
        ) : (
          <button
            key={c.key}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(active ? null : c.key)}
            className={cn(
              shell,
              'transition-[box-shadow,transform] duration-150 ease-unslop hover:-translate-y-px hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active && cn('ring-2', tone.selected),
            )}
          >
            {body}
          </button>
        );
      })}
    </div>
  );
}
