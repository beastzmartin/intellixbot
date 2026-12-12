'use client';

import React, { useRef, useState } from 'react';
import { CornerDownLeft, Loader2, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * "Add a task" line at the top of a list group. Enter creates it with that group's defaults; Tab (or "More")
 * opens the full composer with the title already filled. Nothing is sent for an empty title.
 */
export function QuickAddRow({
  label = 'Add a task',
  onCreate,
  onOpenComposer,
  className,
}: {
  label?: string;
  /** Throws (with a readable message) when the task could not be created. */
  onCreate: (title: string) => Promise<void>;
  onOpenComposer: (title: string) => void;
  className?: string;
}) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const submit = async () => {
    const title = value.trim();
    if (!title || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate(title);
      setValue('');
      inputRef.current?.focus();
    } catch (err) {
      setError((err as { message?: string })?.message || 'The task could not be created. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn('border-b border-border px-4 py-1.5', className)}>
      <div className="flex items-center gap-3">
        <span className="inline-flex h-4 w-4 shrink-0" aria-hidden />
        <span className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center text-muted-foreground" aria-hidden>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} /> : <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />}
        </span>
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void submit();
            } else if (e.key === 'Tab' && !e.shiftKey && value.trim()) {
              e.preventDefault();
              onOpenComposer(value.trim());
              setValue('');
            } else if (e.key === 'Escape') {
              setValue('');
              (e.target as HTMLInputElement).blur();
            }
          }}
          disabled={busy}
          maxLength={255}
          placeholder={label}
          aria-label={label}
          className="h-8 min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
        {value.trim() && !busy && (
          <span className="hidden shrink-0 items-center gap-2 text-[11px] text-muted-foreground sm:inline-flex">
            <span className="inline-flex items-center gap-1">
              <CornerDownLeft className="h-3 w-3" strokeWidth={1.75} aria-hidden /> to add
            </span>
            <button type="button" onClick={() => { onOpenComposer(value.trim()); setValue(''); }} className="rounded px-1 hover:bg-surface-hover hover:text-foreground">
              Tab for more
            </button>
          </span>
        )}
      </div>
      {error && <p role="alert" className="mt-1 pl-[3.25rem] text-xs text-destructive-ink">{error}</p>}
    </div>
  );
}
