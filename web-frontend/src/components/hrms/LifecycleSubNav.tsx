'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Briefcase,
  GraduationCap,
  Laptop,
  LifeBuoy,
  LogOut,
  type LucideIcon,
  Target,
  UserPlus,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

interface LifecycleNavTab {
  href: string;
  label: string;
  icon: LucideIcon;
  anyPermissions: string[];
}

const LIFECYCLE_TABS: LifecycleNavTab[] = [
  { href: '/hrms/recruitment', label: 'Recruitment', icon: Briefcase, anyPermissions: ['hrms.recruitment.view', 'hrms.recruitment.manage'] },
  { href: '/hrms/onboarding', label: 'Onboarding', icon: UserPlus, anyPermissions: ['hrms.onboarding.view', 'hrms.onboarding.manage'] },
  { href: '/hrms/performance', label: 'Performance', icon: Target, anyPermissions: ['hrms.performance.view', 'hrms.performance.manage'] },
  { href: '/hrms/learning', label: 'Learning & skills', icon: GraduationCap, anyPermissions: ['hrms.learning.view', 'hrms.learning.manage'] },
  { href: '/hrms/assets', label: 'Assets', icon: Laptop, anyPermissions: ['hrms.assets.view', 'hrms.assets.manage'] },
  { href: '/hrms/helpdesk', label: 'Helpdesk & grievances', icon: LifeBuoy, anyPermissions: ['hrms.helpdesk.submit', 'hrms.helpdesk.manage', 'hrms.grievances.submit', 'hrms.grievances.manage'] },
  { href: '/hrms/offboarding', label: 'Offboarding', icon: LogOut, anyPermissions: ['hrms.offboarding.view', 'hrms.offboarding.manage'] },
];

export function LifecycleSubNav() {
  const pathname = usePathname();
  const { hasPermission } = useWorkspace();
  const visible = LIFECYCLE_TABS.filter((t) => t.anyPermissions.some((p) => hasPermission(p)));
  if (visible.length === 0) return null;

  return (
    <nav
      aria-label="Employee lifecycle navigation"
      className="-mx-1 flex items-center gap-1 overflow-x-auto border-b border-border pb-2"
    >
      {visible.map((tab) => {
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

export function LifecycleStatusBadge({ status }: { status: string }) {
  const s = (status || '').toUpperCase();
  const tone =
    ['HIRED', 'COMPLETED', 'CONFIRMED', 'APPROVED', 'ACCEPTED', 'ACTIVE', 'CLEARED', 'RESOLVED', 'PUBLISHED', 'ACKNOWLEDGED', 'OPEN', 'AVAILABLE', 'CONVERTED', 'APPLIED', 'ON_TRACK'].includes(s)
      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300'
      : ['PENDING', 'PENDING_APPROVAL', 'PENDING_SELF', 'PENDING_MANAGER', 'PENDING_CALIBRATION', 'PENDING_REVIEW', 'IN_PROGRESS', 'ASSIGNED', 'SCHEDULED', 'SENT', 'NOTICE_PERIOD', 'CLEARANCE_IN_PROGRESS', 'READY_FOR_FNF', 'UNDER_INVESTIGATION', 'EXPIRING_SOON'].includes(s)
        ? 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-300'
        : ['REJECTED', 'DECLINED', 'TERMINATED', 'ESCALATED', 'ISSUE_FLAGGED', 'EXPIRED', 'AT_RISK', 'DAMAGED', 'LOST', 'OVERDUE', 'CRITICAL', 'HIGH'].includes(s)
          ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-300'
          : 'border-border bg-muted/40 text-muted-foreground';

  return (
    <span className={cn('inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium', tone)}>
      {s.replace(/_/g, ' ')}
    </span>
  );
}

/** Accessible single-row tablist following Modern Web Guidance (aria-selected + border underline). */
export function SectionTabBar<T extends string>({
  label,
  tabs,
  active,
  onSelect,
}: {
  label: string;
  tabs: Array<{ id: T; label: string; count?: number }>;
  active: T;
  onSelect: (id: T) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex items-center gap-1 overflow-x-auto border-b border-border"
    >
      {tabs.map((t) => {
        const selected = t.id === active;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onSelect(t.id)}
            className={cn(
              'relative shrink-0 px-3 py-2 text-xs font-medium transition-colors',
              selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <span>{t.label}</span>
            {t.count !== undefined && (
              <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                {t.count}
              </span>
            )}
            {selected && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 border-b-2 border-foreground"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
