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
        'h-full rounded-xl border border-border bg-surface shadow-card transition-colors duration-150 ease-unslop',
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
  widgetId?: string;
  className?: string;
  isEmpty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  error?: string | null;
  children?: React.ReactNode;
}) {
  return (
    <Card
      data-widget-id={widgetId}
      className={cn('rounded-[14px] border border-border bg-surface shadow-card flex flex-col', className)}
    >
      <CardHeader className="px-5 py-3.5 border-b border-border flex flex-row items-center justify-between gap-3">
        <div className="min-w-0">
          <CardTitle className="text-sm font-medium text-foreground flex items-center gap-2">
            {Icon && (
              <Icon className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden />
            )}
            <span className="truncate">{title}</span>
            {badgeText !== undefined && badgeText !== null && (
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {badgeText}
              </span>
            )}
          </CardTitle>
          {description && (
            <CardDescription className="text-xs text-muted-foreground truncate mt-0.5">
              {description}
            </CardDescription>
          )}
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          {headerRight}
          {actionHref && (
            <Link
              href={actionHref}
              className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              <span>{actionLabel}</span>
              <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
            </Link>
          )}
        </div>
      </CardHeader>
      <CardContent className="p-5 flex-1">
        {error ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive-ink flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.5} />
            <span>{error}</span>
          </div>
        ) : isEmpty ? (
          <div className="rounded-lg border border-dashed border-border py-8 px-4 text-center space-y-1">
            <p className="text-xs font-medium text-foreground">{emptyTitle}</p>
            <p className="text-xs text-muted-foreground max-w-sm mx-auto">{emptyDescription}</p>
            {emptyAction && <div className="pt-2">{emptyAction}</div>}
          </div>
        ) : (
          children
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
          <Skeleton key={i} className="h-[104px] sm:h-[116px] w-full rounded-[14px]" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Skeleton className="h-72 lg:col-span-8 rounded-[14px]" />
        <Skeleton className="h-72 lg:col-span-4 rounded-[14px]" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Skeleton className="h-60 rounded-[14px]" />
        <Skeleton className="h-60 rounded-[14px]" />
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
