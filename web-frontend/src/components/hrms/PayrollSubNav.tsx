'use client';

import React, { useEffect, useId, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  FileSpreadsheet,
  Layers,
  type LucideIcon,
  PlayCircle,
  Receipt,
  SlidersHorizontal,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

interface PayrollNavTab {
  href: string;
  label: string;
  icon: LucideIcon;
  anyPermissions: string[];
}

const PAYROLL_TABS: PayrollNavTab[] = [
  {
    href: '/hrms/payroll',
    label: 'Overview',
    icon: Wallet,
    anyPermissions: ['hrms.payroll.view', 'hrms.compensation.view', 'hrms.payroll.prepare', 'hrms.payroll.approve'],
  },
  {
    href: '/hrms/payroll/structures',
    label: 'Salary structures',
    icon: Layers,
    anyPermissions: ['hrms.compensation.view', 'hrms.compensation.manage', 'hrms.payroll.prepare'],
  },
  {
    href: '/hrms/payroll/compensation',
    label: 'Employee compensation',
    icon: Users,
    anyPermissions: ['hrms.compensation.view', 'hrms.compensation.manage'],
  },
  {
    href: '/hrms/payroll/runs',
    label: 'Payroll runs',
    icon: PlayCircle,
    anyPermissions: ['hrms.payroll.view', 'hrms.payroll.prepare', 'hrms.payroll.approve', 'hrms.payroll.disburse'],
  },
  {
    href: '/hrms/payroll/expenses',
    label: 'Expenses & benefits',
    icon: Receipt,
    anyPermissions: ['hrms.expenses.apply', 'hrms.expenses.approve', 'hrms.loans.manage', 'hrms.payroll.view'],
  },
  {
    href: '/hrms/payroll/payslips',
    label: 'Payslips',
    icon: FileSpreadsheet,
    anyPermissions: ['hrms.payslips.self', 'hrms.payroll.view'],
  },
  {
    href: '/hrms/payroll/settings',
    label: 'Payroll settings',
    icon: SlidersHorizontal,
    anyPermissions: ['hrms.payroll.settings', 'hrms.payroll.approve'],
  },
];

export function PayrollSubNav() {
  const pathname = usePathname();
  const { hasPermission } = useWorkspace();

  const visibleTabs = PAYROLL_TABS.filter((t) => t.anyPermissions.some((p) => hasPermission(p)));
  if (visibleTabs.length === 0) return null;

  return (
    <nav
      aria-label="Payroll navigation"
      className="-mx-1 flex items-center gap-1 overflow-x-auto border-b border-border pb-2"
    >
      {visibleTabs.map((tab) => {
        const Icon = tab.icon;
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'inline-flex h-8 shrink-0 items-center gap-2 rounded-lg px-3 text-xs font-medium transition-colors',
              active
                ? 'bg-foreground text-background'
                : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
            )}
          >
            <Icon className="h-4 w-4 shrink-0" strokeWidth={1.5} />
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export function formatMoneyDisplay(value: string | number | null | undefined, currency = 'INR'): string {
  if (value === null || value === undefined || value === '') return '—';
  const raw = String(value);
  if (raw.includes('•')) return raw;
  const num = Number(raw);
  if (!Number.isFinite(num)) return raw;
  const sym = currency === 'INR' ? '₹' : currency === 'USD' ? '$' : currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : `${currency} `;
  const formatted = new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
  return `${sym}${formatted}`;
}

export function PayrollStatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; dot: string; tone: string }> = {
    DRAFT: { label: 'Draft', dot: 'bg-zinc-400', tone: 'text-muted-foreground' },
    CALCULATED: { label: 'Calculated', dot: 'bg-sky-500', tone: 'text-sky-700 dark:text-sky-400' },
    PENDING_APPROVAL: { label: 'Pending approval', dot: 'bg-amber-500', tone: 'text-amber-700 dark:text-amber-400' },
    APPROVED: { label: 'Approved', dot: 'bg-emerald-500', tone: 'text-emerald-700 dark:text-emerald-400' },
    LOCKED: { label: 'Locked', dot: 'bg-indigo-500', tone: 'text-indigo-700 dark:text-indigo-400' },
    FINALIZED: { label: 'Finalized', dot: 'bg-emerald-600', tone: 'text-emerald-700 dark:text-emerald-400' },
    VERIFIED: { label: 'Verified', dot: 'bg-emerald-600', tone: 'text-emerald-700 dark:text-emerald-400' },
    REVERSED: { label: 'Reversed', dot: 'bg-red-500', tone: 'text-red-700 dark:text-red-400' },
    REJECTED: { label: 'Rejected', dot: 'bg-red-500', tone: 'text-red-700 dark:text-red-400' },
    REIMBURSED: { label: 'Reimbursed', dot: 'bg-emerald-500', tone: 'text-emerald-700 dark:text-emerald-400' },
    REIMBURSEMENT_PENDING: { label: 'Approved · Payout pending', dot: 'bg-sky-500', tone: 'text-sky-700 dark:text-sky-400' },
    APPROVED_PENDING_DISBURSEMENT: { label: 'Approved · Not yet disbursed', dot: 'bg-sky-500', tone: 'text-sky-700 dark:text-sky-400' },
    DISBURSED: { label: 'Disbursed', dot: 'bg-emerald-600', tone: 'text-emerald-700 dark:text-emerald-400' },
    ENROLLED: { label: 'Enrolled', dot: 'bg-emerald-500', tone: 'text-emerald-700 dark:text-emerald-400' },
    CANCELLED: { label: 'Withdrawn / Cancelled', dot: 'bg-zinc-400', tone: 'text-muted-foreground' },
    ACTIVE: { label: 'Active', dot: 'bg-emerald-500', tone: 'text-emerald-700 dark:text-emerald-400' },
    CLOSED: { label: 'Closed', dot: 'bg-zinc-400', tone: 'text-muted-foreground' },
    PAID_RECONCILED: { label: 'Paid (verified)', dot: 'bg-emerald-600', tone: 'text-emerald-700 dark:text-emerald-400' },
    EXPORTED: { label: 'Exported', dot: 'bg-sky-500', tone: 'text-sky-700 dark:text-sky-400' },
    PENDING: { label: 'Pending', dot: 'bg-amber-500', tone: 'text-amber-700 dark:text-amber-400' },
  };
  const m = map[status] || { label: status.replace(/_/g, ' ').toLowerCase(), dot: 'bg-zinc-400', tone: 'text-muted-foreground' };
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium', m.tone)}>
      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', m.dot)} aria-hidden="true" />
      <span>{m.label}</span>
    </span>
  );
}

/**
 * Native <dialog> modal following Modern Web Guidance:
 * - Opened via showModal() (browser provides inert background, focus trap, Esc dismissal, top layer).
 * - No redundant role="dialog" or aria-modal.
 * - Uses overscroll-behavior: contain without mutating body overflow.
 */
export function NativeModalDialog({
  open,
  title,
  subtitle,
  onClose,
  maxWidthClass = 'max-w-xl',
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  maxWidthClass?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={cn(
        'm-auto w-[calc(100%-2rem)] rounded-2xl border border-border bg-surface p-0 text-foreground shadow-xl backdrop:bg-black/50 backdrop:overscroll-contain overscroll-contain',
        maxWidthClass,
      )}
    >
      <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
        <div className="min-w-0">
          <h1 id={titleId} className="text-base font-semibold tracking-tight text-foreground">
            {title}
          </h1>
          {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close dialog"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
        >
          <X className="h-4 w-4" strokeWidth={1.5} />
        </button>
      </div>
      <div className="max-h-[78vh] overflow-y-auto px-6 py-5">{children}</div>
    </dialog>
  );
}
