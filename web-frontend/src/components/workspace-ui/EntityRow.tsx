'use client';

import React from 'react';
import { cn } from '@/lib/utils';

/**
 * Dense list row shared by tasks, projects, ideas and departments.
 * Slots: leading (checkbox / emblem / avatar), title, meta line, trailing (assignees, due, progress, status),
 * and quick actions that appear on hover or keyboard focus.
 */
export function EntityRow({
  leading,
  title,
  meta,
  trailing,
  actions,
  selected,
  accent,
  onOpen,
  href,
  onPrefetch,
  className,
}: {
  leading?: React.ReactNode;
  title: React.ReactNode;
  meta?: React.ReactNode;
  trailing?: React.ReactNode;
  actions?: React.ReactNode;
  selected?: boolean;
  /** Thin left accent, e.g. for overdue rows. */
  accent?: 'danger' | 'warning' | null;
  onOpen?: () => void;
  /** When set, the title is a link (open in new tab works). */
  href?: string;
  /** Called on hover/focus so the detail can load before the click. */
  onPrefetch?: () => void;
  className?: string;
}) {
  const titleNode = href ? (
    <a href={href} onClick={(e) => { if (onOpen && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); onOpen(); } }} className="truncate text-[13px] font-medium text-foreground after:absolute after:inset-0 focus-visible:outline-none">
      {title}
    </a>
  ) : onOpen ? (
    <button type="button" onClick={onOpen} className="truncate text-left text-[13px] font-medium text-foreground after:absolute after:inset-0 focus-visible:outline-none">
      {title}
    </button>
  ) : (
    <span className="truncate text-[13px] font-medium text-foreground">{title}</span>
  );

  return (
    <div
      onMouseEnter={onPrefetch}
      onFocus={onPrefetch}
      aria-selected={selected}
      className={cn(
        'group relative flex min-h-[52px] items-center gap-3 border-b border-border px-4 py-2.5 transition-colors duration-150 last:border-b-0 hover:bg-surface-hover focus-within:bg-surface-hover',
        selected && 'bg-primary/5',
        accent === 'danger' && 'shadow-[inset_2px_0_0_rgb(var(--destructive-rgb))]',
        accent === 'warning' && 'shadow-[inset_2px_0_0_rgb(var(--warning-rgb))]',
        className,
      )}
    >
      {leading && <div className="relative z-10 flex shrink-0 items-center">{leading}</div>}
      <div className="flex min-w-0 flex-1 flex-col">
        {titleNode}
        {meta && <div className="mt-0.5 flex min-w-0 items-center gap-2 truncate text-xs text-muted-foreground">{meta}</div>}
      </div>
      {trailing && <div className="relative z-10 hidden shrink-0 items-center gap-3 sm:flex">{trailing}</div>}
      {actions && (
        <div className="relative z-10 flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 max-sm:opacity-100">
          {actions}
        </div>
      )}
    </div>
  );
}
