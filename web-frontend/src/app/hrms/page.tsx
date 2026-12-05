'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BarChart3,
  Building2,
  CreditCard,
  FileWarning,
  Network,
  RefreshCw,
  SlidersHorizontal,
  UserCheck,
  UserPlus,
  Users,
  UsersRound,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrmsApi, type HrmsDashboardResponse, type HrmsSubscriptionState } from '@/lib/api/hrms.api';
import {
  DOC_CATEGORY_LABELS,
  EmployeeCodeTag,
  EmployeeStatusBadge,
  HrmsAccessBanner,
  HrmsPageHeader,
  STATUS_META,
} from '@/components/hrms/HrmsShell';
import { cn } from '@/lib/utils';

export default function HrmsDashboardPage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const [status, setStatus] = useState<HrmsSubscriptionState | null>(null);
  const [data, setData] = useState<HrmsDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const subState = await hrmsApi.getStatus(activeWorkspaceId);
      setStatus(subState);
      if (subState.isPersonal || !subState.available || subState.access === 'BLOCKED') {
        setData(null);
        return;
      }
      const dash = await hrmsApi.getDashboard(activeWorkspaceId);
      setData(dash);
    } catch (e: any) {
      setError(e?.message || 'Unable to load HRMS dashboard');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalHeadcount = data?.summary.totalHeadcount ?? 0;
  const seatLimit = data?.subscription.seatLimit ?? status?.seatLimit ?? null;
  const seatsUsed = data?.subscription.seatsUsed ?? status?.seatsUsed ?? 0;
  const seatPct = seatLimit && seatLimit > 0 ? Math.min(100, Math.round((seatsUsed / seatLimit) * 100)) : 0;

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
      <HrmsPageHeader
        title="HRMS overview"
        subtitle={
          activeWorkspace?.name
            ? `Workforce directory, organizational hierarchy, and employee compliance for ${activeWorkspace.name}`
            : 'Workforce directory, organizational hierarchy, and employee compliance'
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground transition-colors hover:bg-surface-hover"
            >
              <RefreshCw className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
              <span>Refresh</span>
            </button>
            {data && hasPermission('hrms.employees.create') && data.subscription.access === 'FULL' && (
              <Link
                href="/hrms/directory?add=1"
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
              >
                <UserPlus className="h-4 w-4" strokeWidth={1.5} />
                <span>Add employee</span>
              </Link>
            )}
          </>
        }
      />

      <HrmsAccessBanner state={data?.subscription || status} />

      {loading && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl border border-border bg-surface p-5">
              <div className="h-3 w-24 rounded bg-muted" />
              <div className="mt-4 h-7 w-16 rounded bg-muted" />
            </div>
          ))}
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-destructive/30 bg-surface p-5 text-sm text-destructive">
          {error}
        </div>
      )}

      {!loading && data && (
        <>
          {/* Stat cards — pure numbers, tabular-nums, no filler sparklines */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-border bg-surface p-5">
              <p className="text-xs font-medium text-muted-foreground">Total headcount</p>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                {data.summary.totalHeadcount}
              </p>
              <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                {data.summary.activeCount} active · {data.summary.probationCount} probation
              </p>
            </div>

            <div className="rounded-xl border border-border bg-surface p-5">
              <p className="text-xs font-medium text-muted-foreground">Login accounts</p>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                {data.summary.withLoginAccount}
              </p>
              <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                {data.summary.withoutLoginAccount} without login · {data.summary.unlinkedWorkspaceMembers} unlinked members
              </p>
            </div>

            <div className="rounded-xl border border-border bg-surface p-5">
              <p className="text-xs font-medium text-muted-foreground">Compliance attention</p>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                {data.summary.expiringDocumentsCount + data.summary.pendingAcknowledgmentsCount}
              </p>
              <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                {data.summary.expiringDocumentsCount} expiring docs · {data.summary.pendingAcknowledgmentsCount} unacknowledged
              </p>
            </div>

            <div className="rounded-xl border border-border bg-surface p-5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-muted-foreground">HRMS employee seats</p>
                <Link href="/billing" className="text-xs font-medium text-primary-ink hover:underline">
                  Billing
                </Link>
              </div>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                {seatsUsed}
                <span className="text-sm font-normal text-muted-foreground">
                  {seatLimit !== null ? ` / ${seatLimit}` : ' / Unlimited'}
                </span>
              </p>
              {seatLimit !== null && (
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      'h-full rounded-full transition-[width] duration-200',
                      seatPct >= 95 ? 'bg-destructive' : seatPct >= 80 ? 'bg-amber-500' : 'bg-primary',
                    )}
                    style={{ width: `${seatPct}%` }}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <Link href="/hrms/leave" className="rounded-xl border border-border bg-surface px-4 py-3.5 transition-colors hover:bg-surface-hover">
              <p className="text-xs text-muted-foreground">On leave today</p>
              <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">{data.summary.onLeaveTodayCount ?? 0}</p>
            </Link>
            <Link href="/hrms/approvals" className="rounded-xl border border-border bg-surface px-4 py-3.5 transition-colors hover:bg-surface-hover">
              <p className="text-xs text-muted-foreground">Pending leave approvals</p>
              <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">{data.summary.pendingLeaveRequestsCount ?? 0}</p>
            </Link>
            <Link href="/hrms/shifts" className="rounded-xl border border-border bg-surface px-4 py-3.5 transition-colors hover:bg-surface-hover">
              <p className="text-xs text-muted-foreground">Pending shift / WFH / OT</p>
              <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">{data.summary.pendingWorkforceRequestsCount ?? 0}</p>
            </Link>
            <Link href="/hrms/policies" className="rounded-xl border border-border bg-surface px-4 py-3.5 transition-colors hover:bg-surface-hover">
              <p className="text-xs text-muted-foreground">Active policies</p>
              <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">{data.summary.activePoliciesCount ?? 0}</p>
            </Link>
            <Link href="/hrms/holidays" className="rounded-xl border border-border bg-surface px-4 py-3.5 transition-colors hover:bg-surface-hover">
              <p className="text-xs text-muted-foreground">Holiday calendars</p>
              <p className="mt-1 text-sm font-medium text-primary-ink">Configure schedules</p>
            </Link>
          </div>

          {/* Primary visual moment: Headcount & Status distribution + Department breakdown */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <section className="rounded-xl border border-border bg-surface p-6 lg:col-span-2">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-medium text-foreground">Workforce composition</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Distribution across employment statuses and departments
                  </p>
                </div>
                <Link
                  href="/hrms/directory"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary-ink hover:underline"
                >
                  <span>Open directory</span>
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                </Link>
              </div>

              {totalHeadcount === 0 ? (
                <div className="mt-6 rounded-lg border border-dashed border-border p-8 text-center">
                  <p className="text-sm font-medium text-foreground">No employee records yet</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Add your first employee or link existing workspace members in the People Directory.
                  </p>
                  <Link
                    href="/hrms/directory?add=1"
                    className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
                  >
                    <UserPlus className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Add employee</span>
                  </Link>
                </div>
              ) : (
                <div className="mt-5 space-y-6">
                  {/* Stacked status bar */}
                  <div>
                    <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
                      {data.statusBreakdown.map((item) => {
                        const pct = Math.max(2, (item.count / totalHeadcount) * 100);
                        const dotColor = STATUS_META[item.status]?.dot || 'bg-zinc-400';
                        return (
                          <div
                            key={item.status}
                            className={cn('h-full border-r border-surface last:border-r-0', dotColor)}
                            style={{ width: `${pct}%` }}
                            title={`${STATUS_META[item.status]?.label || item.status}: ${item.count}`}
                          />
                        );
                      })}
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
                      {data.statusBreakdown.map((item) => (
                        <div key={item.status} className="flex items-center gap-2 text-xs">
                          <EmployeeStatusBadge status={item.status} />
                          <span className="font-mono text-muted-foreground tabular-nums">{item.count}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Department ranked bars */}
                  <div className="border-t border-border pt-5">
                    <div className="mb-3 flex items-center justify-between text-xs text-muted-foreground">
                      <span>Headcount by department</span>
                      <span className="font-mono tabular-nums">
                        {data.summary.departmentsCount} departments · {data.summary.branchesCount} branches
                      </span>
                    </div>
                    <div className="space-y-3">
                      {data.departmentBreakdown.slice(0, 6).map((dept) => {
                        const pct = Math.round((dept.count / totalHeadcount) * 100);
                        return (
                          <div key={dept.id} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-foreground">{dept.name}</span>
                              <span className="font-mono text-muted-foreground tabular-nums">
                                {dept.count} ({pct}%)
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                              <div
                                className="h-full rounded-full bg-primary"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* Quick navigation panel */}
            <section className="rounded-xl border border-border bg-surface p-6">
              <h2 className="text-sm font-medium text-foreground">HRMS portals & shortcuts</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">Direct entry to self-service, manager, analytics, and admin modules</p>
              <div className="mt-4 divide-y divide-border">
                {[
                  { href: '/hrms/me', label: 'My HR Portal', desc: 'Profile, leave, payslips, tax & tickets', Icon: UserCheck },
                  { href: '/hrms/team', label: 'Manager Hub', desc: 'Team availability, approvals & transfers', Icon: UsersRound },
                  { href: '/hrms/analytics', label: 'HR Analytics', desc: 'Workforce KPIs, reports & exports', Icon: BarChart3 },
                  { href: '/hrms/directory', label: 'People Directory', desc: 'Grid, list, table views & bulk ops', Icon: Users },
                  { href: '/hrms/org-chart', label: 'Organization Chart', desc: 'Reporting lines, branches & grades', Icon: Network },
                  { href: '/hrms/documents', label: 'Employee Documents', desc: 'Templates, versions & expiry alerts', Icon: FileWarning },
                  { href: '/hrms/settings', label: 'HR Settings', desc: 'Feature toggles, permissions & automation', Icon: SlidersHorizontal },
                  { href: '/billing', label: 'Subscription & Seats', desc: 'Manage HRMS seats & invoices', Icon: CreditCard },
                ].map(({ href, label, desc, Icon }) => (
                  <Link
                    key={href}
                    href={href}
                    className="flex items-center justify-between gap-3 py-3 transition-colors hover:text-primary-ink"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.5} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">{label}</p>
                        <p className="truncate text-xs text-muted-foreground">{desc}</p>
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.5} />
                  </Link>
                ))}
              </div>
            </section>
          </div>

          {/* Watchlists: Expiring documents + Probation ending soon + Recent joiners */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <section className="rounded-xl border border-border bg-surface p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-foreground">Expiring documents</h2>
                <Link href="/hrms/documents?status=EXPIRING_SOON" className="text-xs text-primary-ink hover:underline">
                  View all
                </Link>
              </div>
              {data.expiringDocuments.length === 0 ? (
                <p className="mt-4 text-xs text-muted-foreground">No documents expiring within reminder windows.</p>
              ) : (
                <ul className="mt-3 divide-y divide-border">
                  {data.expiringDocuments.map((doc: any) => (
                    <li key={doc.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-foreground">{doc.title}</p>
                        <p className="truncate text-muted-foreground">
                          {doc.employee?.fullName} · {DOC_CATEGORY_LABELS[doc.category] || doc.category}
                        </p>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 font-mono tabular-nums',
                          doc.computedStatus === 'EXPIRED' ? 'text-destructive' : 'text-amber-600 dark:text-amber-400',
                        )}
                      >
                        {doc.daysUntilExpiry !== null && doc.daysUntilExpiry < 0
                          ? `${Math.abs(doc.daysUntilExpiry)}d overdue`
                          : `${doc.daysUntilExpiry}d left`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-xl border border-border bg-surface p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-foreground">Probation reviews</h2>
                <Link href="/hrms/directory?status=PROBATION" className="text-xs text-primary-ink hover:underline">
                  Filter
                </Link>
              </div>
              {data.probationEndingSoon.length === 0 ? (
                <p className="mt-4 text-xs text-muted-foreground">No probations ending in the next 30 days.</p>
              ) : (
                <ul className="mt-3 divide-y divide-border">
                  {data.probationEndingSoon.map((emp: any) => (
                    <li key={emp.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                      <Link href={`/hrms/employees/${emp.id}`} className="min-w-0 hover:underline">
                        <p className="truncate font-medium text-foreground">{emp.fullName}</p>
                        <p className="truncate text-muted-foreground">{emp.designation || emp.department?.name || 'Employee'}</p>
                      </Link>
                      <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                        {emp.probationEndDate ? new Date(emp.probationEndDate).toISOString().slice(0, 10) : '—'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-xl border border-border bg-surface p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-foreground">Recent joiners</h2>
                <span className="font-mono text-xs text-muted-foreground">Last 30d</span>
              </div>
              {data.recentJoiners.length === 0 ? (
                <p className="mt-4 text-xs text-muted-foreground">No new hires recorded in the last 30 days.</p>
              ) : (
                <ul className="mt-3 divide-y divide-border">
                  {data.recentJoiners.map((emp: any) => (
                    <li key={emp.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                      <Link href={`/hrms/employees/${emp.id}`} className="min-w-0 hover:underline">
                        <p className="truncate font-medium text-foreground">{emp.fullName}</p>
                        <p className="truncate text-muted-foreground">{emp.department?.name || 'Unassigned'}</p>
                      </Link>
                      <EmployeeCodeTag code={emp.employeeCode} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {data.summary.unlinkedWorkspaceMembers > 0 && (
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <UserCheck className="h-4 w-4 text-primary-ink" strokeWidth={1.5} />
                <p className="text-sm text-foreground">
                  <span className="font-medium tabular-nums">{data.summary.unlinkedWorkspaceMembers}</span> active workspace{' '}
                  {data.summary.unlinkedWorkspaceMembers === 1 ? 'member does' : 'members do'} not have a linked HRMS employee record yet.
                </p>
              </div>
              <Link
                href="/hrms/directory?add=1"
                className="inline-flex h-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
              >
                Link members safely
              </Link>
            </div>
          )}

          {(hasPermission('hrms.payroll.view') || hasPermission('hrms.payslips.self') || hasPermission('hrms.expenses.apply')) && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {(hasPermission('hrms.payroll.view') || hasPermission('hrms.compensation.view') || hasPermission('hrms.payroll.prepare')) && (
                <Link href="/hrms/payroll" className="group flex items-center justify-between rounded-xl border border-border bg-surface px-5 py-4 transition-colors hover:bg-surface-hover">
                  <div>
                    <p className="text-sm font-medium text-foreground">Payroll &amp; compensation</p>
                    <p className="text-xs text-muted-foreground">Runs, salary structures, statutory rules, and reports</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" strokeWidth={1.5} />
                </Link>
              )}
              {(hasPermission('hrms.expenses.apply') || hasPermission('hrms.expenses.approve')) && (
                <Link href="/hrms/payroll/expenses" className="group flex items-center justify-between rounded-xl border border-border bg-surface px-5 py-4 transition-colors hover:bg-surface-hover">
                  <div>
                    <p className="text-sm font-medium text-foreground">Expenses, loans &amp; benefits</p>
                    <p className="text-xs text-muted-foreground">Reimbursement claims, advances, and insurance plans</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" strokeWidth={1.5} />
                </Link>
              )}
              {(hasPermission('hrms.payslips.self') || hasPermission('hrms.payroll.view')) && (
                <Link href="/hrms/payroll/payslips" className="group flex items-center justify-between rounded-xl border border-border bg-surface px-5 py-4 transition-colors hover:bg-surface-hover">
                  <div>
                    <p className="text-sm font-medium text-foreground">Payslips</p>
                    <p className="text-xs text-muted-foreground">Branded PDF payslips and salary statements</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" strokeWidth={1.5} />
                </Link>
              )}
            </div>
          )}

          {(hasPermission('hrms.recruitment.view') ||
            hasPermission('hrms.onboarding.view') ||
            hasPermission('hrms.performance.view') ||
            hasPermission('hrms.learning.view') ||
            hasPermission('hrms.assets.view') ||
            hasPermission('hrms.helpdesk.submit') ||
            hasPermission('hrms.offboarding.view')) && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {hasPermission('hrms.recruitment.view') && (
                <Link href="/hrms/recruitment" className="group flex items-center justify-between rounded-xl border border-border bg-surface px-4 py-3.5 transition-colors hover:bg-surface-hover">
                  <div>
                    <p className="text-sm font-medium text-foreground">Recruitment &amp; ATS</p>
                    <p className="text-xs text-muted-foreground">Pipeline, interviews, offers &amp; careers</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" strokeWidth={1.5} />
                </Link>
              )}
              {hasPermission('hrms.onboarding.view') && (
                <Link href="/hrms/onboarding" className="group flex items-center justify-between rounded-xl border border-border bg-surface px-4 py-3.5 transition-colors hover:bg-surface-hover">
                  <div>
                    <p className="text-sm font-medium text-foreground">Onboarding &amp; probation</p>
                    <p className="text-xs text-muted-foreground">Checklists, pre-joining &amp; confirmations</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" strokeWidth={1.5} />
                </Link>
              )}
              {hasPermission('hrms.performance.view') && (
                <Link href="/hrms/performance" className="group flex items-center justify-between rounded-xl border border-border bg-surface px-4 py-3.5 transition-colors hover:bg-surface-hover">
                  <div>
                    <p className="text-sm font-medium text-foreground">Performance &amp; OKRs</p>
                    <p className="text-xs text-muted-foreground">Goals, 360 reviews, PIPs &amp; appraisals</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" strokeWidth={1.5} />
                </Link>
              )}
              {(hasPermission('hrms.learning.view') || hasPermission('hrms.assets.view') || hasPermission('hrms.helpdesk.submit') || hasPermission('hrms.offboarding.view')) && (
                <Link href={hasPermission('hrms.learning.view') ? '/hrms/learning' : hasPermission('hrms.assets.view') ? '/hrms/assets' : hasPermission('hrms.helpdesk.submit') ? '/hrms/helpdesk' : '/hrms/offboarding'} className="group flex items-center justify-between rounded-xl border border-border bg-surface px-4 py-3.5 transition-colors hover:bg-surface-hover">
                  <div>
                    <p className="text-sm font-medium text-foreground">Learning, assets &amp; exit</p>
                    <p className="text-xs text-muted-foreground">Skills, equipment, helpdesk &amp; offboarding</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" strokeWidth={1.5} />
                </Link>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
