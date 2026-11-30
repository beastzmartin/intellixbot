'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowRight, AlertCircle, Info, ShieldAlert } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Skeleton } from '@/components/ui/Skeleton';
import { cn } from '@/lib/utils';
import { canOpenRoute } from '@/lib/workspace/route-access';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export type MetricTone = 'default' | 'indigo' | 'emerald' | 'amber' | 'rose' | 'sky';

const TONE_MAP: Record<MetricTone, string> = {
  default: 'bg-surface-hover text-foreground border-border',
  indigo: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20',
  emerald: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
  amber: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20',
  rose: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20',
  sky: 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20',
};

export interface DashboardMetricCardProps {
  label: string;
  value: string | number | null | undefined;
  sublabel?: string;
  icon: React.ComponentType<{ className?: string }>;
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
  icon: Icon,
  tone = 'default',
  href: target,
  onClick,
  unavailableLabel = 'N/A',
  widgetId,
}: DashboardMetricCardProps) {
  const { hasPermission } = useWorkspace();
  const href = canOpenRoute(target, hasPermission) ? target : undefined;
  const displayValue =
    value === null || value === undefined || Number.isNaN(value as number)
      ? unavailableLabel
      : value;

  const inner = (
    <Card
      data-widget-id={widgetId}
      className={cn(
        'h-full border border-border bg-card transition-all',
        (href || onClick) && 'hover:border-primary/40 hover:shadow-sm cursor-pointer group',
      )}
    >
      <CardContent className="p-4 flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground truncate">
            {label}
          </p>
          <p className="text-2xl font-extrabold text-foreground tracking-tight leading-none pt-0.5">
            {displayValue}
          </p>
          {sublabel && (
            <p className="text-[11px] text-muted-foreground truncate">{sublabel}</p>
          )}
        </div>
        <div
          className={cn(
            'w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 transition-transform',
            TONE_MAP[tone],
            (href || onClick) && 'group-hover:scale-105',
          )}
        >
          <Icon className="h-4 w-4" />
        </div>
      </CardContent>
    </Card>
  );

  if (href) {
    return (
      <Link href={href} className="block focus:outline-none focus:ring-2 focus:ring-primary rounded-2xl">
        {inner}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="w-full text-left focus:outline-none focus:ring-2 focus:ring-primary rounded-2xl"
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
  actionLabel = 'View All',
  headerRight,
  widgetId,
  className,
  isEmpty,
  emptyTitle = 'No records found',
  emptyDescription = 'Items matching this authorized view will appear here automatically.',
  emptyAction,
  error,
  children,
}: {
  title: string;
  description?: string;
  icon?: React.ComponentType<{ className?: string }>;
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
      className={cn('border border-border bg-card shadow-xs flex flex-col', className)}
    >
      <CardHeader className="pb-3 border-b border-border/60 flex flex-row items-center justify-between gap-3">
        <div className="min-w-0 flex items-center gap-2.5">
          {Icon && (
            <div className="w-8 h-8 rounded-lg bg-surface-hover border border-border flex items-center justify-center shrink-0 text-primary">
              <Icon className="h-4 w-4" />
            </div>
          )}
          <div className="min-w-0">
            <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
              <span className="truncate">{title}</span>
              {badgeText !== undefined && badgeText !== null && (
                <Badge variant="default" className="text-[10px] px-1.5 py-0 font-bold">
                  {badgeText}
                </Badge>
              )}
            </CardTitle>
            {description && (
              <CardDescription className="text-xs text-muted-foreground truncate mt-0.5">
                {description}
              </CardDescription>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {headerRight}
          {actionHref && (
            <Link
              href={actionHref}
              className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
            >
              <span>{actionLabel}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      </CardHeader>
      <CardContent className="p-4 flex-1">
        {error ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-600 dark:text-rose-400 flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : isEmpty ? (
          <div className="rounded-xl border border-dashed border-border py-8 px-4 text-center space-y-1.5">
            <p className="text-xs font-semibold text-foreground">{emptyTitle}</p>
            <p className="text-[11px] text-muted-foreground max-w-sm mx-auto">{emptyDescription}</p>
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
        'rounded-xl border p-3.5 flex items-start gap-2.5 text-xs',
        tone === 'warning'
          ? 'border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-300'
          : 'border-border bg-surface-hover/50 text-muted-foreground',
      )}
    >
      <Icon className="h-4 w-4 shrink-0 mt-0.5" />
      <div className="space-y-0.5">
        <p className="font-semibold text-foreground">{title}</p>
        <p>{message}</p>
      </div>
    </div>
  );
}

export function DashboardLoadingGrid() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading authorized dashboard">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-24 w-full rounded-2xl" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Skeleton className="h-72 lg:col-span-8 rounded-2xl" />
        <Skeleton className="h-72 lg:col-span-4 rounded-2xl" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Skeleton className="h-64 rounded-2xl" />
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    </div>
  );
}
