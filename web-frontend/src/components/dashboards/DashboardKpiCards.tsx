'use client';

import React from 'react';
import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { canOpenRoute } from '@/lib/workspace/route-access';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export type KpiAccent = 'indigo' | 'rose' | 'amber' | 'emerald' | 'sky' | 'slate';

const ACCENT: Record<
  KpiAccent,
  { card: string; pill: string; bar: string; art: string; selected: string }
> = {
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
  sky: {
    card: 'border-sky-200/80 from-sky-50 dark:border-sky-400/20 dark:from-sky-500/[0.12]',
    pill: 'border-sky-200 bg-white/70 text-sky-800 dark:border-sky-400/25 dark:bg-sky-400/10 dark:text-sky-200',
    bar: 'bg-sky-500',
    art: 'text-sky-500',
    selected: 'ring-sky-500/50',
  },
  slate: {
    card: 'border-slate-200/80 from-slate-50 dark:border-slate-400/20 dark:from-slate-500/[0.10]',
    pill: 'border-slate-200 bg-white/70 text-slate-700 dark:border-slate-400/25 dark:bg-slate-400/10 dark:text-slate-200',
    bar: 'bg-slate-400 dark:bg-slate-500',
    art: 'text-slate-500',
    selected: 'ring-slate-400/50',
  },
};

/** Ornament only: a fixed curve matching TaskKpiCards. */
function Wave({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 96 32" fill="none" aria-hidden="true" className={className}>
      <path d="M0 26C10 26 13 17 23 18S37 25 47 18 60 7 70 10 84 5 96 3V32H0Z" fill="currentColor" opacity="0.1" />
      <path d="M0 26C10 26 13 17 23 18S37 25 47 18 60 7 70 10 84 5 96 3" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" opacity="0.55" />
    </svg>
  );
}

export interface DashboardKpiCardProps {
  label: string;
  value: string | number | null | undefined;
  unavailableLabel?: string;
  hint?: string;
  pill?: string;
  accent?: KpiAccent;
  watermark?: LucideIcon | React.ComponentType<{ className?: string; strokeWidth?: string | number }>;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  loading?: boolean;
  widgetId?: string;
}

export function DashboardKpiCard({
  label,
  value,
  unavailableLabel = '—',
  hint,
  pill,
  accent = 'indigo',
  watermark: Watermark,
  href: target,
  onClick,
  active = false,
  loading = false,
  widgetId,
}: DashboardKpiCardProps) {
  const { hasPermission } = useWorkspace();
  const href = canOpenRoute(target, hasPermission) ? target : undefined;
  const tone = ACCENT[accent] || ACCENT.indigo;
  const displayValue =
    value === null || value === undefined || (typeof value === 'number' && Number.isNaN(value))
      ? unavailableLabel
      : value;

  const shell = cn(
    'group relative flex min-w-0 sm:min-h-[116px] flex-col overflow-hidden rounded-[14px] border bg-surface/95 bg-gradient-to-br to-transparent px-4 pb-4 pt-3.5 text-left shadow-card',
    tone.card,
  );

  const body = (
    <>
      {Watermark ? (
        <Watermark
          aria-hidden="true"
          strokeWidth={1.25}
          className={cn('pointer-events-none absolute -bottom-3 right-1 h-20 w-20 opacity-[0.09]', tone.art)}
        />
      ) : (
        <Wave className={cn('pointer-events-none absolute bottom-3 right-4 h-7 w-16 max-sm:hidden', tone.art)} />
      )}
      <span className="flex w-full items-start justify-between gap-2">
        <span className="truncate text-[13px] font-medium text-foreground">{label}</span>
        {!loading && pill && (
          <span
            className={cn(
              'inline-flex h-5 shrink-0 max-sm:hidden items-center whitespace-nowrap rounded-full border px-2 text-[11px] font-medium leading-none',
              tone.pill,
            )}
          >
            {pill}
          </span>
        )}
      </span>
      <span className="relative mt-2 text-[28px] font-bold leading-none tracking-tight tabular-nums text-foreground">
        {loading ? '—' : displayValue}
      </span>
      {hint && (
        <span className="relative mt-2 truncate text-xs sm:pr-16 text-muted-foreground">{hint}</span>
      )}
      <span
        aria-hidden="true"
        className={cn(
          'absolute inset-x-0 bottom-0 h-0.5 transition-opacity duration-150',
          tone.bar,
          active ? 'opacity-100' : 'opacity-40 group-hover:opacity-80',
        )}
      />
    </>
  );

  const interactiveCls = cn(
    shell,
    'transition-[box-shadow,transform] duration-150 ease-unslop hover:-translate-y-px hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    active && cn('ring-2', tone.selected),
  );

  if (href) {
    return (
      <Link href={href} data-widget-id={widgetId} className={interactiveCls}>
        {body}
      </Link>
    );
  }

  if (onClick) {
    return (
      <button
        type="button"
        data-widget-id={widgetId}
        aria-pressed={active}
        onClick={onClick}
        className={interactiveCls}
      >
        {body}
      </button>
    );
  }

  return (
    <div data-widget-id={widgetId} className={shell}>
      {body}
    </div>
  );
}

export function DashboardKpiGrid({
  columns = 4,
  ariaLabel = 'Dashboard summary',
  className,
  children,
}: {
  columns?: 4 | 6;
  ariaLabel?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        columns === 6
          ? 'grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6'
          : 'grid grid-cols-2 gap-3 xl:grid-cols-4 xl:gap-4',
        className,
      )}
    >
      {children}
    </div>
  );
}

export interface DashboardKpiItem extends DashboardKpiCardProps {
  key: string;
}

export function DashboardKpiCards({
  items,
  columns,
  loading,
  ariaLabel = 'Dashboard summary',
  className,
}: {
  items: DashboardKpiItem[];
  columns?: 4 | 6;
  loading?: boolean;
  ariaLabel?: string;
  className?: string;
}) {
  const resolvedCols = columns ?? (items.length >= 6 ? 6 : 4);
  return (
    <DashboardKpiGrid columns={resolvedCols} ariaLabel={ariaLabel} className={className}>
      {items.map(({ key, ...props }) => (
        <DashboardKpiCard key={key} loading={loading} {...props} />
      ))}
    </DashboardKpiGrid>
  );
}
