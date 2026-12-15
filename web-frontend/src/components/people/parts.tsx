'use client';

import React, { useMemo, useState } from 'react';
import { Check, Copy, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';

/** Section of a form with a heading and optional explanation. */
export function Group({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-t border-border pt-5 first:border-0 first:pt-0">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      <div className="mt-3 space-y-4">{children}</div>
    </section>
  );
}

export function Select({
  label,
  value,
  onChange,
  children,
  hint,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
  hint?: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-foreground">{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 w-full rounded-xl border border-border bg-input px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/30 disabled:opacity-60"
      >
        {children}
      </select>
      {hint && <span className="mt-1.5 block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

export interface Option {
  id: string;
  label: string;
  detail?: string;
}

/** Searchable checklist for departments, projects, people, and tasks. */
export function MultiPick({
  label,
  options,
  value,
  onChange,
  empty,
  hint,
  disabled,
}: {
  label: string;
  options: Option[];
  value: string[];
  onChange: (v: string[]) => void;
  empty: string;
  hint?: React.ReactNode;
  disabled?: boolean;
}) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? options.filter((o) => `${o.label} ${o.detail || ''}`.toLowerCase().includes(t)) : options;
  }, [q, options]);
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium text-foreground">
        {label}
        {value.length > 0 && <span className="ml-1.5 text-muted-foreground">({value.length} selected)</span>}
      </legend>
      {options.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-3 py-2.5 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="rounded-xl border border-border bg-input">
          {options.length > 6 && (
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Search className="h-4 w-4 text-muted-foreground" aria-hidden />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search"
                aria-label={`Search ${label.toLowerCase()}`}
                className="h-9 w-full bg-transparent text-sm outline-none"
              />
            </div>
          )}
          <div className="max-h-44 overflow-y-auto p-1">
            {shown.map((o) => (
              <label
                key={o.id}
                className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-hover"
              >
                <input
                  type="checkbox"
                  checked={value.includes(o.id)}
                  onChange={(e) =>
                    onChange(e.target.checked ? [...value, o.id] : value.filter((x) => x !== o.id))
                  }
                  className="h-4 w-4 accent-[var(--primary)]"
                />
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.detail && <span className="shrink-0 text-xs text-muted-foreground">{o.detail}</span>}
              </label>
            ))}
            {shown.length === 0 && <p className="px-2 py-2 text-sm text-muted-foreground">No match.</p>}
          </div>
        </div>
      )}
      {hint && <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>}
    </fieldset>
  );
}

export function CopyLink({ url, label = 'Copy link' }: { url: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-xl border border-border bg-input p-1.5 pl-3">
      <code className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{url}</code>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setDone(true);
            setTimeout(() => setDone(false), 2000);
          } catch {
            window.prompt('Copy this link', url);
          }
        }}
      >
        {done ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        {done ? 'Copied' : label}
      </Button>
    </div>
  );
}

/** Full-height workspace dialog frame used by every Add Person flow. */
export function Sheet({
  title,
  subtitle,
  onClose,
  children,
  wide,
}: {
  title: string;
  subtitle?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const ref = React.useRef<HTMLDialogElement>(null);
  React.useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        // Nested dialogs and file pickers bubble their own cancel events
        if (e.target !== ref.current) return;
        e.preventDefault();
        onClose();
      }}
      className={cn(
        'fixed inset-0 m-auto flex max-h-[92vh] w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-2xl border border-border/80 bg-surface p-0 text-foreground shadow-[0_24px_64px_-16px_rgba(15,23,42,0.35),0_2px_6px_rgba(15,23,42,0.06)] backdrop:bg-slate-950/45 backdrop:backdrop-blur-[2px]',
        wide ? 'max-w-4xl' : 'max-w-2xl',
      )}
    >
      <header className="relative flex items-start justify-between gap-4 border-b border-border/70 bg-gradient-to-b from-primary/[0.04] to-transparent px-6 py-4">
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-brand-gradient opacity-80" />
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          {subtitle && <div className="mt-0.5 text-sm text-muted-foreground">{subtitle}</div>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-mr-1 rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </header>
      {children}
    </dialog>
  );
}
