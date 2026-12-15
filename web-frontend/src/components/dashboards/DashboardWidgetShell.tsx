'use client';

import React from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowUpRight, Info, ShieldAlert } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { PageHeaderSkeleton, FilterBarSkeleton, TabsSkeleton } from '@/components/workspace-ui/Skeletons';
import { cn } from '@/lib/utils';
import { canOpenRoute } from '@/lib/workspace/route-access';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export type MetricTone = 'default' | 'indigo' | 'emerald' | 'amber' | 'rose' | 'sky';

const DOT_TONE_MAP: Record<MetricTone, string> = {
  default: '',
  indigo: 'bg-primary',
  emerald: 'bg-success',
  amber: 'bg-warning',
  rose: 'bg-destructive',
  sky: 'bg-info',
};

export interface DashboardMetricCardProps {
  label: string;
  value: string | number | null | undefined;
  sublabel?: string;
  icon?: React.ComponentType<{ className?: string; strokeWidth?: string | number }>;
  tone?: MetricTone;
  href?: string;
  onClick?: () => void;
  unavailableLabel?: string;
  widgetId?: string;
}

export function DashboardMetricCard({
  label,
  value,
  sublabel,
  tone = 'default',
  href: target,
  onClick,
  unavailableLabel = '—',
  widgetId,
}: DashboardMetricCardProps) {
  const { hasPermission } = useWorkspace();
  const href = canOpenRoute(target, hasPermission) ? target : undefined;
  const displayValue =
    value === null || value === undefined || Number.isNaN(value as number)
      ? unavailableLabel
      : value;

  const interactive = Boolean(href || onClick);
  const dotClass = tone === 'rose' || tone === 'amber' ? DOT_TONE_MAP[tone] : '';

  const inner = (
    <Card
      data-widget-id={widgetId}
      className={cn(
        'h-full rounded-2xl border border-slate-200/75 bg-surface/95 shadow-card transition-colors duration-150 ease-unslop dark:border-border',
        interactive && 'hover:border-border-strong hover:bg-surface-hover/40 cursor-pointer group',
      )}
    >
      <CardContent className="p-4 flex flex-col justify-between gap-2.5 h-full">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 min-w-0 text-xs font-normal text-muted-foreground">
            {dotClass && (
              <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', dotClass)} aria-hidden="true" />
            )}
            <span className="truncate">{label}</span>
          </span>
          {interactive && (
            <ArrowUpRight
              className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-foreground"
              strokeWidth={1.5}
              aria-hidden
            />
          )}
        </div>

        <div className="text-[26px] sm:text-[28px] leading-none font-medium tabular-nums tracking-[-0.02em] text-foreground">
          {displayValue}
        </div>

        {sublabel && (
          <p className="text-xs text-muted-foreground tabular-nums truncate">{sublabel}</p>
        )}
      </CardContent>
    </Card>
  );

  if (href) {
    return (
      <Link href={href} className="block h-full rounded-xl focus:outline-none">
        {inner}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="w-full h-full text-left rounded-xl focus:outline-none"
      >
        {inner}
      </button>
    );
  }
  return inner;
}

export function DashboardSection({
  title,
  description,
  icon: Icon,
  badgeText,
  actionHref,
  actionLabel = 'View all',
  headerRight,
  footer,
  widgetId,
  className,
  isEmpty,
  emptyTitle = 'No records found',
  emptyDescription = 'Items matching this view will appear here automatically.',
  emptyAction,
  error,
  children,
}: {
  title: string;
  description?: string;
  icon?: React.ComponentType<{ className?: string; strokeWidth?: string | number }>;
  badgeText?: string | number;
  actionHref?: string;
  actionLabel?: string;
  headerRight?: React.ReactNode;
  footer?: React.ReactNode;
  widgetId?: string;
  className?: string;
  isEmpty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  error?: string | null;
  children?: React.ReactNode;
}) {
  const { hasPermission } = useWorkspace();
  const safeActionHref =
    actionHref && canOpenRoute(actionHref, hasPermission) ? actionHref : undefined;

  return (
    <Card
      data-widget-id={widgetId}
      className={cn(
        'flex h-full flex-col rounded-2xl border border-slate-200/75 bg-surface/95 backdrop-blur-[2px] shadow-card dark:border-border',
        className,
      )}
    >
      <CardHeader className="flex flex-row items-start justify-between gap-3 border-b border-border-subtle px-5 py-3.5">
        <div className="flex min-w-0 items-start gap-2.5">
          {Icon && (
            <span
              aria-hidden="true"
              className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-muted/60 text-primary-ink"
            >
              <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
            </span>
          )}
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2 text-[15px] font-semibold leading-snug tracking-[-0.01em] text-foreground">
              <span className="truncate">{title}</span>
              {badgeText !== undefined && badgeText !== null && (
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full border border-border/80 bg-muted/70 px-1.5 font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                  {badgeText}
                </span>
              )}
            </CardTitle>
            {description && (
              <CardDescription className="mt-0.5 truncate text-xs leading-normal text-muted-foreground">
                {description}
              </CardDescription>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-0.5">
          {headerRight}
          {safeActionHref && (
            <Link
              href={safeActionHref}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-primary-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="whitespace-nowrap">{actionLabel}</span>
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden />
            </Link>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col p-5">
        <div className="flex-1">
          {error ? (
            <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive-ink">
              <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.5} />
              <span>{error}</span>
            </div>
          ) : isEmpty ? (
            <div className="space-y-1.5 rounded-xl border border-dashed border-border bg-muted/20 px-4 py-8 text-center">
              <p className="text-xs font-medium text-foreground">{emptyTitle}</p>
              <p className="mx-auto max-w-sm text-xs text-muted-foreground">{emptyDescription}</p>
              {emptyAction && <div className="pt-2">{emptyAction}</div>}
            </div>
          ) : (
            children
          )}
        </div>
        {footer && (
          <div className="mt-4 border-t border-border-subtle pt-3.5">{footer}</div>
        )}
      </CardContent>
    </Card>
  );
}

export function DashboardUnavailableBanner({
  title,
  message,
  tone = 'info',
}: {
  title: string;
  message: string;
  tone?: 'info' | 'warning';
}) {
  const Icon = tone === 'warning' ? ShieldAlert : Info;
  return (
    <div
      className={cn(
        'rounded-[14px] border px-4 py-3 flex items-start gap-2.5 text-xs',
        tone === 'warning'
          ? 'border-warning/30 bg-warning/10 text-foreground'
          : 'border-border bg-surface text-muted-foreground',
      )}
    >
      <Icon
        className={cn('h-4 w-4 shrink-0 mt-0.5', tone === 'warning' ? 'text-warning-ink' : 'text-muted-foreground')}
        strokeWidth={1.5}
      />
      <div className="space-y-0.5">
        <p className="font-medium text-foreground">{title}</p>
        <p className="text-muted-foreground">{message}</p>
      </div>
    </div>
  );
}

export function DashboardLoadingGrid() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading dashboard">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4 xl:gap-4">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-[104px] sm:h-[116px] w-full rounded-2xl" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Skeleton className="h-72 lg:col-span-8 rounded-2xl" />
        <Skeleton className="h-72 lg:col-span-4 rounded-2xl" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Skeleton className="h-60 rounded-2xl" />
        <Skeleton className="h-60 rounded-2xl" />
      </div>
    </div>
  );
}

export function DashboardPageSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-4">
      <span className="sr-only">Loading dashboard</span>
      <div aria-hidden="true" className="space-y-4">
        <PageHeaderSkeleton actions={3} />
        <TabsSkeleton tabs={4} />
        <FilterBarSkeleton />
        <DashboardLoadingGrid />
      </div>
    </div>
  );
}
