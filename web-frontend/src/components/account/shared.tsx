'use client';

import React from 'react';
import { AccountSecurity } from '@/lib/api/account.api';

export interface TabProps {
  security: AccountSecurity;
  reload: () => Promise<void>;
}

export function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-6">
      <h2 className="text-base font-semibold">{title}</h2>
      {description && <p className="mt-1 max-w-prose text-sm text-muted-foreground">{description}</p>}
      {children && <div className="mt-5">{children}</div>}
    </section>
  );
}

export function Row({
  title,
  detail,
  badge,
  children,
}: {
  title: React.ReactNode;
  detail?: React.ReactNode;
  badge?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 py-4 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {title}
          {badge}
        </div>
        {detail && <div className="mt-0.5 break-words text-sm text-muted-foreground">{detail}</div>}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never';

export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.');

/** A step-up prompt that was dismissed is not an error worth shouting about. */
export const isCancelled = (e: unknown) => (e as { code?: string })?.code === 'REAUTH_REQUIRED';
