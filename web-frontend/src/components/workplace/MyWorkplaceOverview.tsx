'use client';

import React from 'react';
import {
  Award,
  BookOpenCheck,
  Briefcase,
  CalendarClock,
  CalendarDays,
  CalendarOff,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Inbox,
  Laptop,
  LifeBuoy,
  Receipt,
  ShieldAlert,
  UserCheck,
  BarChart3,
  ArrowRight,
  Info,
} from 'lucide-react';
import type { MyWorkplaceOverviewResponse } from '@/lib/api/my-workplace.api';
import type { MyWorkplaceFeatureKey } from '@/lib/workspace/my-workplace-access';
import { Button } from '@/components/ui/Button';

export type WorkplaceSectionTab =
  | 'overview'
  | 'requests'
  | 'profile'
  | 'attendance'
  | 'shifts'
  | 'leave'
  | 'holidays'
  | 'payslips'
  | 'expenses'
  | 'assets'
  | 'documents'
  | 'policies'
  | 'helpdesk'
  | 'grievances'
  | 'onboarding'
  | 'training'
  | 'reports';

const FEATURE_ICONS: Record<MyWorkplaceFeatureKey, React.ComponentType<{ className?: string }>> = {
  profile: UserCheck,
  attendance: Clock,
  shifts: CalendarClock,
  leave: CalendarOff,
  holidays: CalendarDays,
  payslips: FileSpreadsheet,
  expenses: Receipt,
  assets: Laptop,
  documents: FileText,
  policies: BookOpenCheck,
  helpdesk: LifeBuoy,
  grievances: ShieldAlert,
  onboarding: CheckCircle2,
  training: GraduationCap,
  requests: ClipboardCheck,
  reports: BarChart3,
};

function renderSummaryText(key: MyWorkplaceFeatureKey, summary: any): string {
  if (!summary) return 'Ready to use';
  switch (key) {
    case 'attendance':
      return summary.today?.status
        ? `Today: ${summary.today.status} · ${summary.presentDaysThisMonth ?? 0} days this month`
        : `${summary.presentDaysThisMonth ?? 0} present days this month`;
    case 'leave':
      return `${summary.totalAvailableDays ?? 0} days available · ${summary.pendingCount ?? 0} pending`;
    case 'shifts':
      return summary.nextShift
        ? `Next shift: ${String(summary.nextShift.date).slice(0, 10)} (${summary.nextShift.shift?.startTime || '--:--'})`
        : `${summary.upcomingCount ?? 0} upcoming shifts`;
    case 'holidays':
      return summary.nextHoliday
        ? `Next: ${summary.nextHoliday.name} (${String(summary.nextHoliday.date).slice(0, 10)})`
        : 'View company holiday calendar';
    case 'payslips':
      return summary.latest
        ? `Latest (${summary.latest.periodKey}): ${summary.latest.currency} ${summary.latest.netPay}`
        : `${summary.publishedCount ?? 0} published payslips`;
    case 'expenses':
      return `${summary.pendingCount ?? 0} pending claims · ${summary.totalCount ?? 0} total`;
    case 'assets':
      return `${summary.activeAssignedCount ?? 0} assigned · ${summary.unacknowledgedCount ?? 0} awaiting ack`;
    case 'documents':
      return `${summary.totalCount ?? 0} documents · ${summary.pendingAcknowledgmentCount ?? 0} need acknowledgment`;
    case 'policies':
      return `${summary.pendingAcknowledgmentCount ?? 0} pending acknowledgments`;
    case 'helpdesk':
      return `${summary.openCount ?? 0} open support tickets`;
    case 'grievances':
      return `${summary.activeTrackedCount ?? 0} tracked cases (encrypted)`;
    case 'onboarding':
      return `${summary.openTaskCount ?? 0} open onboarding tasks`;
    case 'training':
      return `${summary.activeEnrollmentCount ?? 0} active courses`;
    case 'requests':
      return `${summary.pending ?? 0} pending · ${summary.approved ?? 0} approved${summary.awaitingMyApprovalCount ? ` · ${summary.awaitingMyApprovalCount} to review` : ''}`;
    case 'reports':
      return `${summary.completedTasksCount ?? 0} completed tasks · ${summary.ownReportCount ?? 0} saved reports`;
    default:
      return 'View details';
  }
}

export function MyWorkplaceOverview({
  overview,
  onSelectTab,
}: {
  overview: MyWorkplaceOverviewResponse;
  onSelectTab: (tab: WorkplaceSectionTab) => void;
}) {
  const emp = overview.employee;
  const visibleFeatures = overview.enabledFeatures.filter((k) => k !== 'profile');

  return (
    <div className="space-y-6">
      {/* Employee Self-Service Identity Header */}
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        {overview.employeeLinked && emp ? (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary font-semibold text-base">
                {emp.fullName
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((p) => p[0])
                  .join('')
                  .toUpperCase()}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-foreground">{emp.fullName}</h2>
                  <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                    {emp.employeeCode}
                  </span>
                  {emp.status && (
                    <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                      {emp.status}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {[
                    emp.designationRef?.name || emp.designation,
                    emp.department?.name,
                    emp.branch?.name,
                    emp.workMode,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Workspace Member'}
                </p>
                {emp.primaryManagerEmployee && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Reporting Manager: <span className="font-medium text-foreground">{emp.primaryManagerEmployee.fullName}</span>
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {overview.features.profile && (
                <Button type="button" variant="secondary" size="sm" onClick={() => onSelectTab('profile')}>
                  <UserCheck className="mr-1.5 h-3.5 w-3.5" />
                  My Profile
                </Button>
              )}
              {overview.features.requests && (
                <Button type="button" size="sm" onClick={() => onSelectTab('requests')}>
                  <Inbox className="mr-1.5 h-3.5 w-3.5" />
                  Request Center
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-3">
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-foreground">Personal Workspace Profile Not Yet Linked</h2>
              <p className="text-xs text-muted-foreground">
                Your workspace account is active for authorized self-service modules (attendance, leave, requests, and personal reports). Ask HR or a workspace administrator to link an employee record when payroll or HR document features are enabled.
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Actionable Alerts */}
      {(() => {
        const actions: Array<{ label: string; count: number; tab: WorkplaceSectionTab }> = [];
        if (overview.summaries.policies?.pendingAcknowledgmentCount > 0) {
          actions.push({
            label: 'Policies awaiting acknowledgment',
            count: overview.summaries.policies.pendingAcknowledgmentCount,
            tab: 'policies',
          });
        }
        if (overview.summaries.documents?.pendingAcknowledgmentCount > 0) {
          actions.push({
            label: 'Documents requiring signature/ack',
            count: overview.summaries.documents.pendingAcknowledgmentCount,
            tab: 'documents',
          });
        }
        if (overview.summaries.assets?.unacknowledgedCount > 0) {
          actions.push({
            label: 'Assigned assets to confirm receipt',
            count: overview.summaries.assets.unacknowledgedCount,
            tab: 'assets',
          });
        }
        if (overview.summaries.onboarding?.openTaskCount > 0) {
          actions.push({
            label: 'Open onboarding tasks',
            count: overview.summaries.onboarding.openTaskCount,
            tab: 'onboarding',
          });
        }
        if (overview.summaries.requests?.awaitingMyApprovalCount > 0) {
          actions.push({
            label: 'Team requests waiting on your decision',
            count: overview.summaries.requests.awaitingMyApprovalCount,
            tab: 'requests',
          });
        }
        if (actions.length === 0) return null;
        return (
          <section className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
              Requires Your Attention
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {actions.map((a) => (
                <button
                  key={`${a.tab}-${a.label}`}
                  type="button"
                  onClick={() => onSelectTab(a.tab)}
                  className="flex items-center justify-between rounded-xl border border-amber-500/20 bg-background px-3 py-2 text-left text-xs transition hover:border-amber-500/50"
                >
                  <span className="font-medium text-foreground">{a.label}</span>
                  <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
                    {a.count}
                  </span>
                </button>
              ))}
            </div>
          </section>
        );
      })()}

      {/* Authorized & Entitled Feature Cards */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <Briefcase className="h-4 w-4 text-muted-foreground" />
            Your Enabled Self-Service Modules
          </h3>
          <span className="text-xs text-muted-foreground">
            {overview.enabledFeatures.length} enabled
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {visibleFeatures.map((key) => {
            const Icon = FEATURE_ICONS[key] || Award;
            const summary = overview.summaries?.[key];
            const labels: Record<MyWorkplaceFeatureKey, string> = {
              profile: 'My Profile',
              attendance: 'My Attendance',
              shifts: 'My Shifts & Schedule',
              leave: 'My Leave',
              holidays: 'My Holidays',
              payslips: 'My Payslips',
              expenses: 'My Expenses & Benefits',
              assets: 'My Assigned Assets',
              documents: 'My Documents',
              policies: 'Company Policies',
              helpdesk: 'HR Helpdesk',
              grievances: 'Confidential Grievances',
              onboarding: 'My Onboarding',
              training: 'My Training & Skills',
              requests: 'Requests & Approvals',
              reports: 'My Personal Reports',
            };
            return (
              <button
                key={key}
                type="button"
                onClick={() => onSelectTab(key)}
                className="group flex flex-col justify-between rounded-2xl border border-border bg-card p-4 text-left transition hover:border-primary/40 hover:shadow-sm"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-muted text-foreground">
                      <Icon className="h-4 w-4" />
                    </div>
                    <ArrowRight className="h-4 w-4 text-muted-foreground opacity-0 transition group-hover:opacity-100" />
                  </div>
                  <h4 className="mt-3 text-sm font-semibold text-foreground">{labels[key]}</h4>
                  <p className="mt-1 text-xs text-muted-foreground">{renderSummaryText(key, summary)}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
