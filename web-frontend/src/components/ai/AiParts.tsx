'use client';

/** Small pieces every AI surface shares: loading, errors with retry, notices and the result footer. */
import React from 'react';
import { AlertCircle, Info, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import type { AiResultMeta } from '@/lib/api/ai-ideas.api';
import { cn } from '@/lib/utils';

export function AiLoading({ label, lines = 3 }: { label: string; lines?: number }) {
  return (
    <div className="space-y-2" role="status" aria-live="polite">
      <p className="text-xs text-muted-foreground">{label}</p>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cn('h-4', i === lines - 1 ? 'w-2/3' : 'w-full')} />
      ))}
    </div>
  );
}

export function AiError({ message, onRetry, busy }: { message: string; onRetry?: () => void; busy?: boolean }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[13px] text-destructive">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry && (
        <Button type="button" variant="ghost" size="sm" onClick={onRetry} loading={busy} className="-my-1 shrink-0">
          <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} /> Try again
        </Button>
      )}
    </div>
  );
}

export function AiNotice({ children, tone = 'muted' }: { children: React.ReactNode; tone?: 'muted' | 'warning' }) {
  return (
    <p className={cn('flex items-start gap-1.5 text-xs', tone === 'warning' ? 'text-warning' : 'text-muted-foreground')}>
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
      <span>{children}</span>
    </p>
  );
}

/** Model and cache of one answer: small, so it informs without competing with the content. */
export function AiMetaLine({ meta, note }: { meta: AiResultMeta | null | undefined; note?: string }) {
  if (!meta) return note ? <p className="text-[11px] text-muted-foreground">{note}</p> : null;
  return (
    <p className="text-[11px] tabular-nums text-muted-foreground">
      {note ? `${note} · ` : ''}Written by AI with {meta.model.split('/').pop()}
      {meta.cached ? ' · from cache' : ''}
      {meta.fallbackUsed ? ' · fallback model' : ''}
    </p>
  );
}

/** One item per line; bullets typed by habit are removed. */
export function LinesField({ id, label, value, onChange, rows = 3 }: { id: string; label: string; value: string[]; onChange: (v: string[]) => void; rows?: number }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-muted-foreground">{label}</label>
      <textarea
        id={id}
        rows={rows}
        value={value.join('\n')}
        onChange={(e) => onChange(e.target.value.split('\n').map((l) => l.replace(/^\s*[-•]\s*/, '')))}
        className="w-full rounded-lg border border-border bg-input px-3 py-2 text-[13px] leading-relaxed text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <p className="mt-0.5 text-[11px] text-muted-foreground">One per line</p>
    </div>
  );
}

export const aiInputClass =
  'w-full rounded-lg border border-border bg-input px-3 py-2 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring';
