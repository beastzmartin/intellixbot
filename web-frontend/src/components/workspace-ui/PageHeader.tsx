import React from 'react';
import { cn } from '@/lib/utils';

/**
 * Work-page header: title, one line of context, and the page's actions on the right
 * (search, view switcher, one primary action). Same on Tasks, Ideas, Projects and Departments.
 */
export function PageHeader({
  title,
  context,
  leading,
  actions,
  className,
}: {
  title: React.ReactNode;
  /** e.g. "Acme Workspace · 128 tasks". */
  context?: React.ReactNode;
  /** Optional emblem or icon before the title. */
  leading?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn('flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between', className)}>
      <div className="flex min-w-0 items-center gap-3">
        {leading}
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold tracking-tight text-foreground">{title}</h1>
          {context && <p className="mt-0.5 truncate text-xs text-muted-foreground">{context}</p>}
        </div>
      </div>
      {/* One row beside the title from small screens up; the title truncates instead of the buttons wrapping */}
      {actions && <div className="flex flex-wrap items-center gap-2 max-sm:w-full sm:shrink-0 sm:flex-nowrap">{actions}</div>}
    </header>
  );
}
