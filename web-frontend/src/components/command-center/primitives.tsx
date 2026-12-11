'use client';

import React from 'react';
import { AlertTriangle, Lock, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';

/** A titled block with an optional right-hand action. Flat: one border, no nested cards. */
export function Panel({
  title,
  hint,
  action,
  children,
  className,
}: {
  title?: React.ReactNode;
  hint?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-lg border border-border bg-card', className)}>
      {(title || action) && (
        <header className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3">
          <div className="min-w-0">
            {title && <h2 className="text-[13px] font-semibold text-foreground">{title}</h2>}
            {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
          </div>
          {action}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

/** One number with its label; `note` says what the number means (denominator, window, source). */
export function Metric({
  label,
  value,
  note,
  tone = 'default',
}: {
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  tone?: 'default' | 'success' | 'warning' | 'destructive' | 'muted';
}) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={cn(
          'mt-0.5 truncate text-lg font-semibold tabular-nums',
          tone === 'success' && 'text-success',
          tone === 'warning' && 'text-warning',
          tone === 'destructive' && 'text-destructive',
          tone === 'muted' && 'text-muted-foreground',
          tone === 'default' && 'text-foreground',
        )}
      >
        {value}
      </p>
      {note && <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{note}</p>}
    </div>
  );
}

export type Tone = 'ok' | 'warn' | 'bad' | 'off' | 'info';

export function StatusDot({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-foreground">
      <span
        aria-hidden
        className={cn(
          'h-2 w-2 shrink-0 rounded-full',
          tone === 'ok' && 'bg-success',
          tone === 'warn' && 'bg-warning',
          tone === 'bad' && 'bg-destructive',
          tone === 'off' && 'bg-muted-foreground/40',
          tone === 'info' && 'bg-info',
        )}
      />
      {label}
    </span>
  );
}

export function Restricted({ what }: { what: string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-dashed border-border px-4 py-5 text-xs text-muted-foreground">
      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      <p>
        {what} is not shown because your role does not include it. A workspace owner can grant it in Roles &amp; permissions.
      </p>
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">
      <span className="inline-flex items-center gap-2">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
        {message}
      </span>
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          Try again
        </Button>
      )}
    </div>
  );
}

export function Empty({ title, detail, action }: { title: string; detail?: string; action?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center">
      <p className="text-[13px] font-medium text-foreground">{title}</p>
      {detail && <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">{detail}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function LoadingBlock({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

/** "Updated 3 min ago"; turns amber after `staleAfterMs`. */
export function Freshness({ at, staleAfterMs = 5 * 60_000, onRefresh, busy }: { at: string | null; staleAfterMs?: number; onRefresh?: () => void; busy?: boolean }) {
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!at) return null;
  const age = Date.now() - new Date(at).getTime();
  const stale = age > staleAfterMs;
  const mins = Math.max(0, Math.round(age / 60_000));
  return (
    <span className={cn('inline-flex items-center gap-2 text-[11px]', stale ? 'text-warning' : 'text-muted-foreground')}>
      {mins === 0 ? 'Updated just now' : `Updated ${mins} min ago`}
      {stale && ' · may be out of date'}
      {onRefresh && (
        <button type="button" onClick={onRefresh} disabled={busy} className="inline-flex items-center gap-1 rounded px-1 text-foreground hover:bg-muted disabled:opacity-50" aria-label="Refresh">
          <RefreshCw className={cn('h-3 w-3', busy && 'animate-spin')} aria-hidden />
          Refresh
        </button>
      )}
    </span>
  );
}

export function Toast({ notice, onClose }: { notice: { tone: 'success' | 'error'; text: string } | null; onClose: () => void }) {
  React.useEffect(() => {
    if (!notice || notice.tone === 'error') return;
    const t = setTimeout(onClose, 4000);
    return () => clearTimeout(t);
  }, [notice, onClose]);
  if (!notice) return null;
  return (
    <div
      role={notice.tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-xs',
        notice.tone === 'success' ? 'border-success/30 bg-success/5 text-success' : 'border-destructive/30 bg-destructive/5 text-destructive',
      )}
    >
      <span>{notice.text}</span>
      <button type="button" onClick={onClose} className="text-current opacity-70 hover:opacity-100" aria-label="Dismiss">
        ×
      </button>
    </div>
  );
}

/** Reads an API error into one line (the server sends RFC 7807 problem details). */
export function errorMessage(e: unknown): string {
  const err = e as { message?: string; errors?: { message?: string } };
  return err?.errors?.message || err?.message || 'Something went wrong. Try again.';
}

export function fieldIssues(e: unknown): Record<string, string> {
  const issues = (e as { errors?: { fieldIssues?: Array<{ field?: string; message?: string }> } })?.errors?.fieldIssues;
  if (!Array.isArray(issues)) return {};
  return Object.fromEntries(issues.filter((i) => i?.field).map((i) => [String(i.field), String(i.message || '')]));
}
