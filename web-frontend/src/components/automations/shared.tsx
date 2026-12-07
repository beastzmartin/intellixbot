'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Search } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { STATUS_LABEL } from '@/lib/automations/quick-rules';

export const inputClass =
  'h-9 w-full rounded-lg border border-input-border bg-surface px-3 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';
export const textareaClass =
  'w-full rounded-lg border border-input-border bg-surface px-3 py-2 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const TONE: Record<string, string> = {
  ACTIVE: 'bg-success', SUCCEEDED: 'bg-success',
  PAUSED: 'bg-muted-foreground', DRAFT: 'bg-muted-foreground/50', SKIPPED: 'bg-muted-foreground/50', CANCELLED: 'bg-muted-foreground/50', ARCHIVED: 'bg-muted-foreground/30', PENDING: 'bg-muted-foreground/30',
  ERROR: 'bg-destructive', FAILED: 'bg-destructive', UNKNOWN: 'bg-warning',
  PARTIAL: 'bg-warning', WAITING: 'bg-info', QUEUED: 'bg-info', RUNNING: 'bg-info',
};

/** Quiet status: a dot plus a word. Colour only carries meaning. */
export function StatusPill({ status, className }: { status: string; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs text-muted-foreground', className)}>
      <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', TONE[status] || 'bg-muted-foreground/50')} />
      <span className="text-foreground">{STATUS_LABEL[status] || status}</span>
    </span>
  );
}

export function FieldLabel({ label, htmlFor, hint, children, error }: { label: string; htmlFor?: string; hint?: string; children: React.ReactNode; error?: string }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-xs font-medium text-foreground">
        {label}
      </label>
      {children}
      {error ? <p className="text-xs text-destructive">{error}</p> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function Select({ value, onChange, options, placeholder, className, ariaLabel, disabled, id }: {
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string; disabled?: boolean }>;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
  id?: string;
}) {
  return (
    <select id={id} aria-label={ariaLabel} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'pr-8', className)}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Multi-select of people or values with checkboxes and a filter. */
export function MultiPick({ value, onChange, options, ariaLabel, emptyText = 'Nothing to choose' }: {
  value: string[];
  onChange: (v: string[]) => void;
  options: Array<{ value: string; label: string }>;
  ariaLabel: string;
  emptyText?: string;
}) {
  const [q, setQ] = useState('');
  const shown = options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase()));
  const picked = new Set(value);
  return (
    <div className="rounded-lg border border-input-border bg-surface" role="group" aria-label={ariaLabel}>
      {options.length > 6 && (
        <div className="border-b border-border-subtle p-1.5">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter" aria-label={`Filter ${ariaLabel}`} className="h-7 w-full rounded-md bg-transparent px-2 text-[13px] focus:outline-none" />
        </div>
      )}
      <div className="max-h-40 overflow-y-auto p-1">
        {!shown.length && <p className="px-2 py-1.5 text-xs text-muted-foreground">{emptyText}</p>}
        {shown.map((o) => (
          <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-surface-hover">
            <input type="checkbox" checked={picked.has(o.value)} onChange={() => onChange(picked.has(o.value) ? value.filter((v) => v !== o.value) : [...value, o.value])} />
            <span className="truncate">{o.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

export interface PickerItem {
  key: string;
  label: string;
  description: string;
  group: string;
  disabledReason?: string;
}

/** Searchable, keyboard-friendly list in a dialog (triggers and actions). Unavailable items stay visible but locked. */
export function PickerDialog({ open, onClose, title, items, onPick, selected }: {
  open: boolean;
  onClose: () => void;
  title: string;
  items: PickerItem[];
  onPick: (key: string) => void;
  selected?: string;
}) {
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setQ('');
      setCursor(0);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return items.filter((i) => !s || `${i.label} ${i.description} ${i.group}`.toLowerCase().includes(s));
  }, [items, q]);
  const selectable = shown.filter((i) => !i.disabledReason);
  const groups = useMemo(() => {
    const m = new Map<string, PickerItem[]>();
    for (const i of shown) m.set(i.group, [...(m.get(i.group) || []), i]);
    return Array.from(m.entries()).sort((a, b) => Number(a[1].every((i) => i.disabledReason)) - Number(b[1].every((i) => i.disabledReason)));
  }, [shown]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(c + 1, selectable.length - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
    if (e.key === 'Enter' && selectable[cursor]) { e.preventDefault(); onPick(selectable[cursor].key); }
  };
  const activeKey = selectable[cursor]?.key;
  return (
    <Dialog open={open} onClose={onClose} title={title} className="max-w-lg">
      <div className="space-y-3 px-5 py-4" onKeyDown={onKey}>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input ref={inputRef} value={q} onChange={(e) => { setQ(e.target.value); setCursor(0); }} placeholder="Search" aria-label="Search" className={cn(inputClass, 'pl-9')} />
        </div>
        <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1" role="listbox" aria-label={title}>
          {!shown.length && <p className="py-6 text-center text-sm text-muted-foreground">Nothing matches “{q}”.</p>}
          {groups.map(([group, list]) => (
            <div key={group}>
              <p className="mb-1 px-1 text-xs font-medium text-muted-foreground">{group}</p>
              <div className="space-y-0.5">
                {list.map((i) => (
                  <button
                    key={i.key}
                    type="button"
                    role="option"
                    aria-selected={i.key === selected}
                    aria-disabled={Boolean(i.disabledReason)}
                    disabled={Boolean(i.disabledReason)}
                    onClick={() => onPick(i.key)}
                    title={i.disabledReason}
                    className={cn(
                      'flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-left',
                      i.disabledReason ? 'cursor-not-allowed opacity-60' : 'hover:bg-surface-hover',
                      i.key === activeKey && 'bg-surface-hover',
                      i.key === selected && 'ring-1 ring-primary/40',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                        {i.label}
                        {i.disabledReason && <Lock className="h-3 w-3 text-muted-foreground" aria-label="Not available" />}
                      </span>
                      <span className="block text-xs text-muted-foreground">{i.disabledReason || i.description}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Dialog>
  );
}

export function ConfirmDialog({ open, title, body, confirmLabel, destructive, busy, onConfirm, onClose }: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <div className="px-5 py-4">
        <p className="text-sm text-muted-foreground">{body}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant={destructive ? 'destructive' : 'primary'} loading={busy} onClick={onConfirm}>{confirmLabel}</Button>
        </div>
      </div>
    </Dialog>
  );
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const ms = Date.now() - new Date(iso).getTime();
  const m = Math.round(ms / 60_000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} d ago`;
  return new Date(iso).toLocaleDateString();
}

export function errorMessage(err: unknown, fallback = 'Something went wrong. Try again.'): string {
  const e = err as { detail?: string; message?: string };
  return e?.detail || e?.message || fallback;
}

/** Field issues the server attached to a 400 (publish), if any. */
export function fieldIssues(err: unknown): Array<{ path: string; message: string; severity: 'ERROR' | 'WARNING' }> {
  const e = err as { errors?: { fieldIssues?: unknown } };
  return Array.isArray(e?.errors?.fieldIssues) ? (e.errors!.fieldIssues as Array<{ path: string; message: string; severity: 'ERROR' | 'WARNING' }>) : [];
}
