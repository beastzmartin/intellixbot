import React from 'react';
import { Skeleton } from '@/components/ui/Skeleton';
import { cn } from '@/lib/utils';

/**
 * Layout-shaped placeholders for the work pages. Each one matches the block it stands in for
 * (same heights, gaps and borders) so nothing jumps when the data arrives.
 * Widths vary per row so the page reads as content, not a grid of identical bars.
 */

const ROW_WIDTHS = ['w-3/5', 'w-2/5', 'w-1/2', 'w-2/3', 'w-1/3', 'w-[55%]', 'w-[45%]', 'w-3/4'];

function Region({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      <div aria-hidden>{children}</div>
    </div>
  );
}

export function PageHeaderSkeleton({ actions = 2 }: { actions?: number }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="space-y-2">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-3 w-56" />
      </div>
      <div className="flex items-center gap-2">
        {Array.from({ length: actions }).map((_, i) => (
          <Skeleton key={i} className={cn('h-9', i === actions - 1 ? 'w-28' : 'w-24')} />
        ))}
      </div>
    </div>
  );
}

export function StatStripSkeleton({ count = 4 }: { count?: number }) {
  const cols = count >= 5 ? 'sm:grid-cols-5' : count === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-4';
  return (
    <div className={cn('grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-surface', cols)}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={cn('space-y-2 px-4 py-3', i % 2 === 1 && 'border-l border-border', i >= 2 && 'max-sm:border-t max-sm:border-border', i > 0 && 'sm:border-l sm:border-border')}>
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-6 w-10" />
        </div>
      ))}
    </div>
  );
}

export function FilterBarSkeleton() {
  return (
    <div className="flex items-center gap-2">
      <Skeleton className="h-8 w-full max-w-xs" />
      <Skeleton className="h-8 w-20" />
      <Skeleton className="ml-auto h-8 w-40" />
    </div>
  );
}

export function ListSkeleton({ rows = 8, leading = 'check' }: { rows?: number; leading?: 'check' | 'avatar' | 'emblem' | 'none' }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex min-h-[52px] items-center gap-3 border-b border-border px-4 py-2.5 last:border-b-0">
          {leading === 'check' && <Skeleton className="h-4 w-4 rounded" />}
          {leading === 'avatar' && <Skeleton className="h-7 w-7 rounded-full" />}
          {leading === 'emblem' && <Skeleton className="h-8 w-8 rounded-lg" />}
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className={cn('h-3.5', ROW_WIDTHS[i % ROW_WIDTHS.length])} />
            <Skeleton className={cn('h-2.5', i % 2 ? 'w-1/4' : 'w-1/5')} />
          </div>
          <div className="hidden items-center gap-3 sm:flex">
            <Skeleton className="h-3 w-14" />
            <Skeleton className="h-6 w-6 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CardGridSkeleton({ cards = 6, className }: { cards?: number; className?: string }) {
  return (
    <div className={cn('grid gap-4 sm:grid-cols-2 xl:grid-cols-3', className)}>
      {Array.from({ length: cards }).map((_, i) => (
        <div key={i} className="space-y-4 rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center gap-3">
            <Skeleton className="h-9 w-9 rounded-lg" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className={cn('h-3.5', ROW_WIDTHS[i % ROW_WIDTHS.length])} />
              <Skeleton className="h-2.5 w-1/3" />
            </div>
          </div>
          <Skeleton className="h-1.5 w-full rounded-full" />
          <div className="flex items-center justify-between">
            <div className="flex">
              <Skeleton className="h-6 w-6 rounded-full" />
              <Skeleton className="-ml-1.5 h-6 w-6 rounded-full" />
            </div>
            <Skeleton className="h-3 w-16" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function BoardSkeleton({ columns = 4 }: { columns?: number }) {
  return (
    <div className="flex gap-3 overflow-hidden">
      {Array.from({ length: columns }).map((_, c) => (
        <div key={c} className="w-72 shrink-0 space-y-2 rounded-xl border border-border bg-muted/40 p-2.5">
          <div className="flex items-center justify-between px-1 py-1">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-3 w-5" />
          </div>
          {Array.from({ length: 3 - (c % 2) }).map((_, i) => (
            <div key={i} className="space-y-2 rounded-lg border border-border bg-surface p-3">
              <Skeleton className={cn('h-3.5', ROW_WIDTHS[(c + i) % ROW_WIDTHS.length])} />
              <Skeleton className="h-2.5 w-1/3" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function TabsSkeleton({ tabs = 6 }: { tabs?: number }) {
  return (
    <div className="flex gap-4 border-b border-border pb-2">
      {Array.from({ length: tabs }).map((_, i) => (
        <Skeleton key={i} className="h-4 w-16" />
      ))}
    </div>
  );
}

/** Full work-page placeholder: header, figures, filters, then a list, grid or board. */
export function WorkPageSkeleton({
  label,
  stats = 4,
  body = 'list',
  leading,
  className,
}: {
  label: string;
  stats?: number;
  body?: 'list' | 'grid' | 'board';
  leading?: 'check' | 'avatar' | 'emblem' | 'none';
  className?: string;
}) {
  return (
    <Region label={label} className={cn('space-y-4', className)}>
      <div className="space-y-4">
        <PageHeaderSkeleton />
        {stats > 0 && <StatStripSkeleton count={stats} />}
        <FilterBarSkeleton />
        {body === 'grid' ? <CardGridSkeleton /> : body === 'board' ? <BoardSkeleton /> : <ListSkeleton leading={leading} />}
      </div>
    </Region>
  );
}

/** Detail page placeholder: breadcrumb, hero header, tabs, then two columns. */
export function DetailPageSkeleton({ label, className }: { label: string; className?: string }) {
  return (
    <Region label={label} className={cn('space-y-5', className)}>
      <div className="space-y-5">
        <Skeleton className="h-3 w-48" />
        <div className="flex items-center gap-4 rounded-xl border border-border bg-surface p-5">
          <Skeleton className="h-12 w-12 rounded-xl" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-1/3" />
            <Skeleton className="h-3 w-1/2" />
          </div>
          <Skeleton className="hidden h-9 w-28 sm:block" />
        </div>
        <TabsSkeleton />
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <StatStripSkeleton count={4} />
            <ListSkeleton rows={5} />
          </div>
          <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
            <Skeleton className="h-4 w-24" />
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-2">
                <Skeleton className="h-7 w-7 rounded-full" />
                <Skeleton className={cn('h-3', ROW_WIDTHS[i])} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </Region>
  );
}
