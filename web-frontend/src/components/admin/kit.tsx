'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, RefreshCw, Search, X, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { Modal } from '@/components/auth/AuthDialogs';
import { Notice } from '@/components/auth/AuthShell';
import { apiClient } from '@/lib/api/client';
import { label, num, queryString, toneOf } from '@/lib/admin/format';
import { cn } from '@/lib/utils';
import { useLiveRefresh } from '@/lib/hooks/useLiveRefresh';

// ------------------------------------------------------------------ Data

export type Row = Record<string, any>;
export interface PageData {
  items: Row[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

export const adminGet = <T,>(path: string): Promise<T> => apiClient<T>(`/platform${path}`, { method: 'GET' });
export const adminSend = <T = any,>(method: 'POST' | 'PUT' | 'PATCH', path: string, body: object = {}): Promise<T> =>
  apiClient<T>(`/platform${path}`, { method, body: JSON.stringify(body) });

/** Loads once per path, ignores out-of-order answers, and keeps the old data visible while reloading. */
/** Loads an admin endpoint. `live` (ms) refreshes it in the background while the tab is visible. */
export function useAdmin<T>(path: string | null, opts?: { live?: number }) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await adminGet<T>(path);
      if (n === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) setError((e as Error).message);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void reload();
    return () => {
      seq.current++;
    };
  }, [reload]);
  useLiveRefresh(reload, opts?.live ?? 0, Boolean(path && opts?.live));
  return { data, error, loading, reload, setData };
}

// ---------------------------------------------------------------- Layout

export function PageHeader({ title, hint, actions, icon: Icon }: { title: string; hint?: string; actions?: React.ReactNode; icon?: LucideIcon }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3.5">
        {Icon && (
          <span aria-hidden className="mt-0.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary-ink shadow-sm ring-1 ring-inset ring-primary/15">
            <Icon className="h-5 w-5" strokeWidth={1.75} />
          </span>
        )}
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {hint && <p className="mt-1 max-w-2xl text-[13px] text-muted-foreground">{hint}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Panel({ title, hint, actions, children, className }: { title?: string; hint?: string; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-2xl border border-border/80 bg-surface/95 shadow-[0_4px_24px_-4px_rgba(15,23,42,0.05),0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-[0_4px_24px_-4px_rgba(0,0,0,0.3)]', className)}>
      {title && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4">
          <div>
            <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
            {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
          </div>
          {actions}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Stat({ name, value, note, title }: { name: string; value: React.ReactNode; note?: React.ReactNode; title?: string }) {
  return (
    <div className="min-w-0 py-3" title={title}>
      <dt className="text-xs text-muted-foreground">{name}</dt>
      <dd className="mt-1 truncate text-xl font-bold tabular-nums tracking-tight">{value}</dd>
      {note && <dd className="mt-0.5 text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
}

export function Status({ value }: { value?: string | null }) {
  return value ? <Badge variant={toneOf(value)}>{label(value)}</Badge> : <span className="text-muted-foreground">—</span>;
}

export function Facts({ items }: { items: Array<[string, React.ReactNode]> }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{k}</dt>
          <dd className="mt-0.5 break-words">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function LoadState({ error, loading, onRetry, children, has }: { error: string | null; loading: boolean; has: boolean; onRetry: () => void; children: React.ReactNode }) {
  if (error && !has) {
    return (
      <Notice>
        {error}
        <button type="button" onClick={onRetry} className="ml-2 font-medium underline">
          Try again
        </button>
      </Notice>
    );
  }
  if (loading && !has) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading">
        <Skeleton className="h-24" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  return <>{children}</>;
}

export function Meter({ used, limit, name }: { used: number; limit: number | null; name: string }) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div>
      <div className="flex justify-between gap-3 text-xs">
        <span className="truncate">{name}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">
          {num(used)} {limit === null || limit >= 1_000_000 ? '· Unlimited' : `of ${num(limit)}`}
        </span>
      </div>
      {limit !== null && limit < 1_000_000 && (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={name}>
          <div
            className={cn('h-full rounded-full transition-[width] duration-500 ease-out', pct >= 100 ? 'bg-gradient-to-r from-rose-500 to-red-500' : pct >= 80 ? 'bg-gradient-to-r from-amber-400 to-orange-500' : 'bg-gradient-to-r from-indigo-500 to-violet-500')}
            style={{ width: `${Math.max(pct, used ? 2 : 0)}%` }}
          />
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Form

const control =
  'w-full rounded-xl border border-border bg-input px-3 text-sm shadow-[inset_0_1px_2px_rgba(15,23,42,0.04)] outline-none transition-[border-color,box-shadow] duration-150 focus:border-primary focus:ring-4 focus:ring-primary/10 disabled:opacity-60';

export function Field({
  name,
  value,
  onChange,
  type = 'text',
  hint,
  error,
  placeholder,
  disabled,
  rows,
  required,
  autoComplete,
  spellCheck,
}: {
  name: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  hint?: string;
  error?: string;
  placeholder?: string;
  disabled?: boolean;
  rows?: number;
  required?: boolean;
  autoComplete?: string;
  spellCheck?: boolean;
}) {
  const id = useId();
  const descIds = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {name}
        {required && <span className="text-destructive"> *</span>}
      </label>
      {rows ? (
        <textarea
          id={id}
          rows={rows}
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          autoComplete={autoComplete}
          spellCheck={spellCheck}
          aria-invalid={error ? true : undefined}
          aria-describedby={descIds}
          onChange={(e) => onChange(e.target.value)}
          className={cn(control, 'py-2', error && 'border-destructive focus:border-destructive')}
        />
      ) : (
        <input
          id={id}
          type={type}
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          autoComplete={autoComplete}
          spellCheck={spellCheck}
          aria-invalid={error ? true : undefined}
          aria-describedby={descIds}
          onChange={(e) => onChange(e.target.value)}
          className={cn(control, 'h-10', error && 'border-destructive focus:border-destructive')}
        />
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      )}
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Choice({ name, value, onChange, options, hint, disabled }: { name: string; value: string; onChange: (v: string) => void; options: Array<[string, string]>; hint?: string; disabled?: boolean }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {name}
      </label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={cn(control, 'h-10')}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Check({ name, checked, onChange, hint, disabled }: { name: string; checked: boolean; onChange: (v: boolean) => void; hint?: string; disabled?: boolean }) {
  return (
    <label className={cn('flex items-start gap-2.5 text-sm', disabled && 'opacity-60')}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--primary)]" />
      <span>
        {name}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}

// --------------------------------------------------------------- Dialogs

/** Confirms an action. Audited actions ask for the reason that is stored with them. */
export function ActionDialog({ title, description, confirm, danger, reason = true, onClose, onConfirm, children, disabled }: {
  title: string;
  description?: string;
  confirm: string;
  danger?: boolean;
  reason?: boolean;
  disabled?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<unknown>;
  children?: React.ReactNode;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={title} description={description} onClose={() => !busy && onClose()}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await onConfirm(text.trim());
            onClose();
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        {children}
        {reason && <Field name="Reason" required rows={2} value={text} onChange={setText} hint="Saved in the audit log. At least 5 characters." />}
        {error && <Notice>{error}</Notice>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant={danger ? 'destructive' : 'primary'} loading={busy} disabled={disabled || (reason && text.trim().length < 5)}>
            {confirm}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function Drawer({ title, subtitle, onClose, children }: { title: string; subtitle?: React.ReactNode; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        // A dialog opened from inside handles its own Escape
        if (e.target !== ref.current) return;
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
      className="fixed inset-y-0 left-auto right-0 m-0 h-full max-h-none w-full max-w-2xl overflow-y-auto border-l border-border bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50"
    >
      <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-border bg-background px-6 py-4">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-bold">{title}</h2>
          {subtitle && <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">{subtitle}</div>}
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="space-y-5 p-6">{children}</div>
    </dialog>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: Array<[T, string]>; value: T; onChange: (v: T) => void }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (i: number, e: React.KeyboardEvent<HTMLButtonElement>) => {
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const [k] = tabs[next];
    onChange(k);
    refs.current[next]?.focus();
  };
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <div className="inline-flex min-w-max items-center gap-1 rounded-xl border border-border/60 bg-muted/70 p-1" role="tablist">
        {tabs.map(([k, l], i) => (
          <button
            key={k}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={value === k}
            tabIndex={value === k ? 0 : -1}
            onClick={() => onChange(k)}
            onKeyDown={(e) => onKeyDown(i, e)}
            className={cn(
              'h-8 whitespace-nowrap rounded-lg px-3 text-[13px] font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              value === k ? 'bg-surface text-foreground shadow-[0_1px_3px_rgba(15,23,42,0.08)] ring-1 ring-border/70' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

// ----------------------------------------------------------------- Table

export interface Column {
  key: string;
  name: string;
  render?: (r: Row) => React.ReactNode;
  sort?: boolean;
  right?: boolean;
}
export interface Filter {
  key: string;
  name: string;
  options: Array<[string, string]>;
}

export function PlainTable({ columns, rows, empty, onRow }: { columns: Column[]; rows: Row[]; empty: string; onRow?: (r: Row) => void }) {
  if (!rows.length) return <p className="py-8 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-max text-left text-sm">
        <thead>
          <tr className="border-b border-border text-xs text-muted-foreground">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cn('px-3 py-2 font-medium', c.right && 'text-right')}>
                {c.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <RowView key={r.id || i} r={r} columns={columns} onRow={onRow} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RowView({ r, columns, onRow }: { r: Row; columns: Column[]; onRow?: (r: Row) => void }) {
  return (
    <tr className={cn('border-b border-border last:border-0', onRow && 'hover:bg-surface-hover')}>
      {columns.map((c, i) => {
        const content = c.render ? c.render(r) : (r[c.key] ?? '—');
        return (
          <td key={c.key} className={cn('max-w-72 px-3 py-2.5 align-top', c.right && 'text-right tabular-nums')}>
            {onRow && i === 0 ? (
              <button type="button" onClick={() => onRow(r)} className="block max-w-full truncate text-left font-medium text-primary hover:underline">
                {content}
              </button>
            ) : (
              content
            )}
          </td>
        );
      })}
    </tr>
  );
}

/** Server-driven list: search, filters, sorting, and pages are all applied by the backend. */
export function DataTable({ path, columns, filters = [], searchable = true, empty = 'Nothing here yet.', onRow, reloadKey = 0, params = {}, initial = {}, bulk, pick }: {
  path: string;
  columns: Column[];
  filters?: Filter[];
  searchable?: boolean;
  empty?: string;
  onRow?: (r: Row) => void;
  reloadKey?: number;
  params?: Record<string, string>;
  initial?: Record<string, string>;
  bulk?: (selected: Row[], clear: () => void) => React.ReactNode;
  pick?: (d: any) => PageData;
}) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [f, setF] = useState<Record<string, string>>(initial);
  const [sort, setSort] = useState<{ key: string; order: 'asc' | 'desc' } | null>(null);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Row[]>([]);
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(text.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [text]);
  const url = `${path}${queryString({ ...params, ...f, search, page, limit: 25, sort: sort?.key, order: sort?.order })}`;
  const { data: raw, error, loading, reload } = useAdmin<any>(url);
  useEffect(() => {
    if (reloadKey) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);
  useEffect(() => setSelected([]), [url]);
  const data: PageData | null = raw ? (pick ? pick(raw) : raw) : null;
  const rows = data?.items || [];
  const cols: Column[] = bulk
    ? [
        ...columns,
        {
          key: '__pick',
          name: 'Select',
          render: (r) => (
            <input type="checkbox" aria-label="Select row" checked={selected.some((s) => s.id === r.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, r] : s.filter((x) => x.id !== r.id)))} className="h-4 w-4 accent-[var(--primary)]" />
          ),
        },
      ]
    : columns;

  return (
    <section className="rounded-2xl border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        {searchable && (
          <label className="flex h-9 min-w-48 flex-1 items-center gap-2 rounded-xl border border-border bg-input px-3 focus-within:border-primary">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search" aria-label="Search" className="w-full bg-transparent text-sm outline-none" />
          </label>
        )}
        {filters.map((x) => (
          <select
            key={x.key}
            aria-label={x.name}
            value={f[x.key] || ''}
            onChange={(e) => {
              setF({ ...f, [x.key]: e.target.value });
              setPage(1);
            }}
            className="h-9 rounded-xl border border-border bg-input px-2.5 text-sm outline-none focus:border-primary"
          >
            <option value="">{x.name}</option>
            {x.options.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        ))}
        <button type="button" onClick={() => void reload()} aria-label="Refresh" className="rounded-lg p-2 text-muted-foreground hover:bg-surface-hover hover:text-foreground">
          <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
        </button>
      </div>
      {bulk && selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-hover px-4 py-2 text-sm">
          <span>{selected.length} selected</span>
          {bulk(selected, () => {
            setSelected([]);
            void reload();
          })}
        </div>
      )}
      {error && <Notice className="m-3">{error}</Notice>}
      {loading && !data ? (
        <div className="space-y-2 p-4" aria-busy="true">
          {[1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-9" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        !error && <p className="px-4 py-12 text-center text-sm text-muted-foreground">{search || Object.values(f).some(Boolean) ? 'Nothing matches these filters.' : empty}</p>
      ) : (
        <div className={cn('overflow-x-auto', loading && 'opacity-60')}>
          <table className="w-full min-w-max text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                {cols.map((c) => (
                  <th key={c.key} scope="col" className={cn('px-3 py-2.5 font-medium', c.right && 'text-right')} aria-sort={sort?.key === c.key ? (sort.order === 'asc' ? 'ascending' : 'descending') : undefined}>
                    {c.sort ? (
                      <button type="button" className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setSort(sort?.key === c.key && sort.order === 'desc' ? { key: c.key, order: 'asc' } : { key: c.key, order: 'desc' })}>
                        {c.name}
                        {sort?.key === c.key && (sort.order === 'asc' ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
                      </button>
                    ) : (
                      c.name
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <RowView key={r.id || i} r={r} columns={cols} onRow={onRow} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.meta.total > 0 && (
        <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
          <span>
            {num(data.meta.total)} total · page {data.meta.page} of {data.meta.totalPages}
          </span>
          <span className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <Button size="sm" variant="secondary" disabled={page >= data.meta.totalPages} onClick={() => setPage(page + 1)}>
              Next
            </Button>
          </span>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- Charts

/** Validated for both themes: separation, contrast, and chroma. Assigned in this order, never cycled. */
export const SERIES = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)'];

export function Columns({ labels, series, format = num, height = 150 }: { labels: string[]; series: Array<{ name: string; values: number[] }>; format?: (n: number) => string; height?: number }) {
  const [at, setAt] = useState<number | null>(null);
  const shown = series.slice(0, 4);
  const max = Math.max(0, ...shown.flatMap((s) => s.values));
  if (!max) return <p className="flex items-center justify-center rounded-xl border border-dashed border-border text-sm text-muted-foreground" style={{ height }}>No records in this period.</p>;
  const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' });
  const i = at ?? labels.length - 1;
  return (
    <figure>
      <figcaption className="mb-2 flex min-h-5 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-live="polite">
        <span>{monthName(labels[i])}</span>
        {shown.map((s, k) => (
          <span key={s.name} className="inline-flex items-center gap-1.5">
            {shown.length > 1 && <span className="h-2 w-2 rounded-sm" style={{ background: SERIES[k] }} />}
            {shown.length > 1 && s.name} <strong className="font-semibold text-foreground">{format(s.values[i])}</strong>
          </span>
        ))}
      </figcaption>
      <div className="flex items-stretch border-b border-border" style={{ height }} onMouseLeave={() => setAt(null)}>
        {labels.map((m, x) => (
          <button key={m} type="button" onMouseEnter={() => setAt(x)} onFocus={() => setAt(x)} onBlur={() => setAt(null)} aria-label={`${monthName(m)}: ${shown.map((s) => `${s.name} ${format(s.values[x])}`).join(', ')}`} className={cn('flex min-w-0 flex-1 cursor-default items-end justify-center gap-0.5 rounded-t px-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring', at === x && 'bg-surface-hover')}>
            {shown.map((s, k) => (
              <span key={s.name} className="w-full max-w-4 rounded-t" style={{ height: `${s.values[x] ? Math.max(2, (s.values[x] / max) * 100) : 0}%`, background: SERIES[k] }} />
            ))}
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
        <span>{monthName(labels[0])}</span>
        <span>{monthName(labels[labels.length - 1])}</span>
      </div>
    </figure>
  );
}

export function Bars({ items, format = num, empty = 'No records yet.' }: { items: Array<{ name: string; value: number }>; format?: (n: number) => string; empty?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-2.5">
      {items.map((i) => (
        <li key={i.name} title={`${i.name}: ${format(i.value)}`}>
          <div className="flex justify-between gap-3 text-xs">
            <span className="truncate">{i.name}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{format(i.value)}</span>
          </div>
          <div className="mt-1 h-2 rounded-r bg-muted">
            <div className="h-full rounded-r" style={{ width: `${i.value ? Math.max(1, (i.value / max) * 100) : 0}%`, background: SERIES[0] }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
