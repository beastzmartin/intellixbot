'use client';

import React, { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { cn } from '@/lib/utils';
import { money } from '@/lib/admin/format';
import { protectedObjectUrl, QuoteLine } from '@/lib/api/billing.api';

/**
 * One tick per purchased seat, filled when someone holds it. Large counts collapse into a proportional bar,
 * so the strip never wraps or overflows.
 */
export function SeatStrip({ seats, assigned, pending, className }: { seats: number; assigned: number; pending?: number | null; className?: string }) {
  const label = `${assigned} of ${seats} seats assigned${pending != null && pending !== seats ? `, ${pending} from renewal` : ''}`;
  if (seats > 40) {
    const pct = seats ? Math.min(100, (assigned / seats) * 100) : 0;
    return (
      <div className={cn('h-2 w-full max-w-[200px] overflow-hidden rounded-sm bg-border', className)} role="img" aria-label={label}>
        <div className="h-full bg-foreground/70" style={{ width: `${pct}%` }} />
      </div>
    );
  }
  return (
    <div className={cn('flex flex-wrap gap-[3px]', className)} role="img" aria-label={label} title={label}>
      {Array.from({ length: seats }, (_, i) => {
        const leaving = pending != null && i >= pending;
        return (
          <span
            key={i}
            className={cn(
              'h-3 w-[6px] rounded-[2px]',
              i < assigned ? 'bg-foreground/75' : 'bg-border-strong/70',
              leaving && 'opacity-35',
            )}
          />
        );
      })}
    </div>
  );
}

/**
 * The price breakdown as a statement slip: every line, discount and tax, ending in the amount due.
 * Dashed rules separate items, discounts and totals, like a printed receipt.
 */
export function Statement({
  lines,
  currency,
  subtotalMinor,
  discountMinor,
  taxDetails,
  totalMinor,
  heading,
  meta,
  footer,
}: {
  lines: QuoteLine[];
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  taxDetails: Array<{ name: string; rateBps: number; amountMinor: number }>;
  totalMinor: number;
  heading?: string;
  meta?: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const charges = lines.filter((l) => l.amountMinor >= 0);
  const credits = lines.filter((l) => l.amountMinor < 0);
  const couponMinor = discountMinor + credits.reduce((n, l) => n + l.amountMinor, 0);
  return (
    <figure className="relative rounded-xl border border-border bg-surface font-mono text-[13px] leading-5 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_8px_24px_-12px_rgb(0_0_0/0.12)]">
      <div className="px-5 pb-4 pt-5">
        {heading && <figcaption className="font-sans text-sm font-medium text-foreground">{heading}</figcaption>}
        {meta && <div className="mt-1 font-sans text-xs text-muted-foreground">{meta}</div>}
        <dl className="mt-4 space-y-2">
          {charges.map((l, i) => (
            <div key={i} className="flex items-baseline justify-between gap-4">
              <dt className="min-w-0 text-foreground/80">
                {l.description}
                {l.quantity > 1 && <span className="text-muted-foreground"> · {l.quantity} × {money(l.unitMinor, currency)}</span>}
              </dt>
              <dd className="shrink-0 tabular-nums text-foreground">{money(l.amountMinor, currency)}</dd>
            </div>
          ))}
        </dl>
        <div className="my-3 border-t border-dashed border-border-strong" />
        <dl className="space-y-1.5">
          <Row name="Subtotal" value={money(subtotalMinor, currency)} />
          {credits.map((l, i) => (
            <Row key={i} name={l.description} value={`−${money(-l.amountMinor, currency)}`} tone="good" />
          ))}
          {couponMinor > 0 && <Row name="Coupon" value={`−${money(couponMinor, currency)}`} tone="good" />}
          {taxDetails.map((t) => (
            <Row key={t.name} name={`${t.name} ${t.rateBps / 100}%`} value={money(t.amountMinor, currency)} />
          ))}
        </dl>
        <div className="my-3 border-t border-dashed border-border-strong" />
        <div className="flex items-baseline justify-between gap-4">
          <span className="font-sans text-sm text-foreground/80">Amount due</span>
          <span className="text-xl tabular-nums text-foreground">{money(totalMinor, currency)}</span>
        </div>
      </div>
      {footer && <div className="border-t border-border px-5 py-3 font-sans text-xs text-muted-foreground">{footer}</div>}
    </figure>
  );
}

function Row({ name, value, tone }: { name: string; value: string; tone?: 'good' }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="min-w-0 text-muted-foreground">{name}</dt>
      <dd className={cn('shrink-0 tabular-nums', tone === 'good' ? 'text-success' : 'text-foreground')}>{value}</dd>
    </div>
  );
}

/** An image or PDF behind authentication, shown inline. */
export function ProtectedFile({ path, alt, className }: { path: string; alt: string; className?: string }) {
  const [file, setFile] = useState<{ url: string; type: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    let live = true;
    protectedObjectUrl(path).then(
      (f) => {
        url = f.url;
        if (live) setFile(f);
        else URL.revokeObjectURL(f.url);
      },
      (e) => live && setError((e as Error).message),
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  if (error) return <p className="text-xs text-muted-foreground">{error}</p>;
  if (!file) return <div className={cn('animate-none rounded-lg bg-muted', className)} aria-busy="true" />;
  if (file.type === 'application/pdf') {
    return (
      <a href={file.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-surface-hover">
        <FileText className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} /> Open PDF proof
      </a>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={file.url} alt={alt} className={cn('rounded-lg border border-border object-contain', className)} />;
}

export const dateOnly = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const daysUntil = (d: string | null | undefined) => (d ? Math.ceil((new Date(d).getTime() - Date.now()) / 86_400_000) : null);
