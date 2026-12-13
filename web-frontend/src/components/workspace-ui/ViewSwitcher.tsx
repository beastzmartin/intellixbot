'use client';

import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ViewOption<K extends string> {
  key: K;
  label: string;
  icon: LucideIcon;
}

/** Segmented List / Board / Table / Calendar / Timeline switch. Labels hide on small screens; icons stay. */
export function ViewSwitcher<K extends string>({
  options,
  value,
  onChange,
  label = 'View',
  className,
}: {
  options: ReadonlyArray<ViewOption<K>>;
  value: K;
  onChange: (key: K) => void;
  label?: string;
  className?: string;
}) {
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const i = options.findIndex((o) => o.key === value);
    const next = options[(i + (e.key === 'ArrowRight' ? 1 : options.length - 1)) % options.length];
    if (next) onChange(next.key);
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className={cn('inline-flex items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5', className)}>
      {options.map(({ key, label: text, icon: Icon }) => {
        const active = key === value;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={text}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(key)}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active ? 'bg-surface text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span className="hidden md:inline">{text}</span>
          </button>
        );
      })}
    </div>
  );
}
