'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ActiveFilter {
  key: string;
  /** e.g. "Status: In progress". */
  label: string;
}

/**
 * Search + removable chips for the filters in force + a "Filters" button that opens the
 * module's own filter drawer. Search is debounced; the parent owns all state (and the URL).
 */
export function FilterBar({
  search,
  onSearch,
  placeholder = 'Search',
  filters = [],
  onRemoveFilter,
  onClearAll,
  onOpenFilters,
  trailing,
  debounceMs = 250,
  className,
}: {
  search: string;
  onSearch: (value: string) => void;
  placeholder?: string;
  filters?: ActiveFilter[];
  onRemoveFilter?: (key: string) => void;
  onClearAll?: () => void;
  onOpenFilters?: () => void;
  /** Saved views, sort, etc. */
  trailing?: React.ReactNode;
  debounceMs?: number;
  className?: string;
}) {
  const [draft, setDraft] = useState(search);
  const latest = useRef(onSearch);
  latest.current = onSearch;

  // Follow outside changes (e.g. "Clear all", back button) without fighting the person typing.
  useEffect(() => setDraft(search), [search]);

  useEffect(() => {
    if (draft === search) return;
    const t = setTimeout(() => latest.current(draft), debounceMs);
    return () => clearTimeout(t);
  }, [draft, search, debounceMs]);

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 sm:max-w-xs">
          <span className="sr-only">{placeholder}</span>
          <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
          <input
            type="search"
            data-page-search
            title={`${placeholder} (/)`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && draft) {
                e.stopPropagation();
                setDraft('');
                latest.current('');
              }
            }}
            placeholder={placeholder}
            className="h-8 w-full rounded-lg border border-border bg-input pl-8 pr-2.5 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
        {onOpenFilters && (
          <button
            type="button"
            onClick={onOpenFilters}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <SlidersHorizontal aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
            Filters
            {filters.length > 0 && (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold tabular-nums text-primary-foreground">
                {filters.length}
              </span>
            )}
          </button>
        )}
        {trailing}
      </div>
      {filters.length > 0 && (
        <ul className="flex flex-wrap items-center gap-1.5" aria-label="Active filters">
          {filters.map((f) => (
            <li key={f.key}>
              <span className="inline-flex h-6 items-center gap-1 rounded-full border border-border bg-surface pl-2.5 pr-1 text-xs text-foreground">
                {f.label}
                {onRemoveFilter && (
                  <button
                    type="button"
                    onClick={() => onRemoveFilter(f.key)}
                    aria-label={`Remove filter ${f.label}`}
                    className="inline-flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                  >
                    <X aria-hidden className="h-3 w-3" strokeWidth={1.75} />
                  </button>
                )}
              </span>
            </li>
          ))}
          {onClearAll && filters.length > 1 && (
            <li>
              <button type="button" onClick={onClearAll} className="h-6 rounded-full px-2 text-xs text-muted-foreground hover:text-foreground">
                Clear all
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
