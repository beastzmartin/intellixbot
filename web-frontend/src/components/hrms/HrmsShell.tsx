'use client';

import React from 'react';
import Link from 'next/link';
import { AlertTriangle, CreditCard, Lock, ShieldCheck } from 'lucide-react';
import type { HrmsSubscriptionState } from '@/lib/api/hrms.api';
import { cn } from '@/lib/utils';

export const STATUS_META: Record<string, { label: string; dot: string; tone: string }> = {
  ACTIVE: { label: 'Active', dot: 'bg-emerald-500', tone: 'text-emerald-700 dark:text-emerald-400' },
  PROBATION: { label: 'Probation', dot: 'bg-amber-500', tone: 'text-amber-700 dark:text-amber-400' },
  INTERNSHIP: { label: 'Internship', dot: 'bg-sky-500', tone: 'text-sky-700 dark:text-sky-400' },
  CONTRACTUAL: { label: 'Contractual', dot: 'bg-indigo-500', tone: 'text-indigo-700 dark:text-indigo-400' },
  ON_LEAVE: { label: 'On leave', dot: 'bg-zinc-400', tone: 'text-muted-foreground' },
  SUSPENDED: { label: 'Suspended', dot: 'bg-orange-500', tone: 'text-orange-700 dark:text-orange-400' },
  RESIGNED: { label: 'Resigned', dot: 'bg-zinc-400', tone: 'text-muted-foreground' },
  TERMINATED: { label: 'Terminated', dot: 'bg-red-500', tone: 'text-red-700 dark:text-red-400' },
  DEACTIVATED: { label: 'Deactivated', dot: 'bg-zinc-400', tone: 'text-muted-foreground' },
};

export const EMPLOYMENT_TYPE_LABELS: Record<string, string> = {
  FULL_TIME: 'Full-time',
  PART_TIME: 'Part-time',
  CONTRACTUAL: 'Contractual',
  CONTRACT: 'Contract',
  INTERNSHIP: 'Internship',
  INTERN: 'Intern',
  FREELANCE: 'Freelance',
  CONSULTANT: 'Consultant',
};

export const DOC_CATEGORY_LABELS: Record<string, string> = {
  OFFER_LETTER: 'Offer letter',
  APPOINTMENT_LETTER: 'Appointment letter',
  CONTRACT: 'Contract',
  EXPERIENCE_LETTER: 'Experience letter',
  RELIEVING_LETTER: 'Relieving letter',
  NDA: 'NDA',
  CERTIFICATE: 'Certificate',
  IDENTITY: 'Identity',
  PAYSLIP: 'Payslip',
  POLICY: 'Policy',
  OTHER: 'Other',
};

export function EmployeeCodeTag({ code, className }: { code: string; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground tabular-nums',
        className,
      )}
    >
      {code}
    </span>
  );
}

export function EmployeeStatusBadge({ status }: { status: string }) {
  const meta = STATUS_META[status] || { label: status.replace(/_/g, ' ').toLowerCase(), dot: 'bg-zinc-400', tone: 'text-muted-foreground' };
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium', meta.tone)}>
      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', meta.dot)} aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}

export function HrmsAccessBanner({ state }: { state?: HrmsSubscriptionState | null }) {
  if (!state) return null;

  if (state.isPersonal) {
    return (
      <div className="rounded-xl border border-border bg-surface p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              <ShieldCheck className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
              <span>HRMS is built for organizational workspaces</span>
            </div>
            <p className="text-sm text-muted-foreground">
              Personal workspaces stay free and unaffected. Switch to or create a business workspace to subscribe to HRMS.
            </p>
          </div>
          <Link
            href="/workspaces"
            className="inline-flex h-9 items-center justify-center rounded-lg border border-border bg-surface px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-surface-hover"
          >
            View workspaces
          </Link>
        </div>
      </div>
    );
  }

  if (!state.available || state.access === 'BLOCKED') {
    return (
      <div className="rounded-xl border border-border bg-surface p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400" strokeWidth={1.5} />
              <span>{state.available ? 'HRMS subscription expired' : 'HRMS module not active'}</span>
            </div>
            <p className="text-sm text-muted-foreground">
              {state.reason || 'Activate HRMS in Billing to manage employee records, org structure, and documents. Existing data is always preserved.'}
            </p>
          </div>
          <Link
            href="/billing"
            className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            <CreditCard className="h-4 w-4" strokeWidth={1.5} />
            <span>Manage in Billing</span>
          </Link>
        </div>
      </div>
    );
  }

  if (state.access === 'READ_ONLY' || state.access === 'RESTRICTED_SELF_SERVICE') {
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5 text-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" strokeWidth={1.5} />
          <div>
            <p className="font-medium">
              {state.access === 'READ_ONLY' ? 'Read-only mode' : 'Self-service read-only mode'}
            </p>
            <p className="text-xs text-muted-foreground">{state.reason}</p>
          </div>
        </div>
        <Link
          href="/billing"
          className="inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover"
        >
          Renew subscription
        </Link>
      </div>
    );
  }

  if (state.status === 'TRIAL' && state.trialDaysLeft !== null) {
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-4 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between">
        <span className="text-muted-foreground">
          HRMS trial active · <span className="font-medium text-foreground tabular-nums">{state.trialDaysLeft} days remaining</span>
          {state.seatLimit !== null && (
            <> · <span className="font-mono tabular-nums">{state.seatsUsed}/{state.seatLimit}</span> employee seats used</>
          )}
        </span>
        <Link href="/billing" className="font-medium text-primary-ink hover:underline">
          Upgrade in Billing
        </Link>
      </div>
    );
  }

  return null;
}

export function HrmsPageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">{title}</h1>
        {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function HrmsShell({
  title,
  subtitle,
  actions,
  subscriptionState,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  subscriptionState?: HrmsSubscriptionState | null;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <HrmsPageHeader title={title} subtitle={subtitle} actions={actions} />
      {subscriptionState && <HrmsAccessBanner state={subscriptionState} />}
      {children}
    </div>
  );
}
