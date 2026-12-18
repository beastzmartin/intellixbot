'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Bell,
  ClipboardCheck,
  Clock,
  FileEdit,
  FileSpreadsheet,
  Layers,
  Lock,
  Shield,
  Users,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  hrApi,
  type AttendanceOperationsOverview,
  type EmployeeProfile,
} from '@/lib/api/hr.api';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { UnifiedApprovalCenterPanel } from '@/components/attendance/operations/UnifiedApprovalCenterPanel';
import { MissingPunchResolutionPanel } from '@/components/attendance/operations/MissingPunchResolutionPanel';
import { ManualAttendanceOperationsPanel } from '@/components/attendance/operations/ManualAttendanceOperationsPanel';
import { BulkOperationsPanel } from '@/components/attendance/operations/BulkOperationsPanel';
import { ImportWizardPanel } from '@/components/attendance/operations/ImportWizardPanel';
import { SupervisorCrewPanel } from '@/components/attendance/operations/SupervisorCrewPanel';
import { AdjustmentLedgerPanel } from '@/components/attendance/operations/AdjustmentLedgerPanel';

type OpsTab =
  | 'approvals'
  | 'missing-punches'
  | 'manual'
  | 'bulk'
  | 'import'
  | 'supervisor'
  | 'ledger';

export default function AttendanceOperationsPage() {
  const { activeWorkspaceId, workspaceEpoch, hasPermission } = useWorkspace();
  const canCreate = hasPermission('attendance.create');
  const canEdit = hasPermission('attendance.edit') || hasPermission('attendance.manage');
  const canApprove = hasPermission('attendance.approve') || hasPermission('attendance.manage');

  const [activeTab, setActiveTab] = useState<OpsTab>('approvals');
  const [overview, setOverview] = useState<AttendanceOperationsOverview | null>(null);
  const [employees, setEmployees] = useState<EmployeeProfile[]>([]);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [sweeping, setSweeping] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const notify = (type: 'success' | 'error', text: string) => {
    setMsg({ type, text });
    if (type === 'success') {
      setTimeout(() => setMsg((p) => (p?.text === text ? null : p)), 6000);
    }
  };

  const loadWorkspaceData = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      const [ov, emps, filters] = await Promise.all([
        hrApi.getOperationsOverview(activeWorkspaceId).catch(() => null),
        hrApi.listEmployees(activeWorkspaceId).catch(() => []),
        hrApi.getAttendanceCommandCenterFilterOptions(activeWorkspaceId).catch(() => null),
      ]);
      setOverview(ov);
      setEmployees(Array.isArray(emps) ? emps : []);
      setDepartments(Array.isArray(filters?.departments) ? filters.departments : []);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData, workspaceEpoch]);

  const handleRunSlaSweep = async () => {
    if (!activeWorkspaceId) return;
    setSweeping(true);
    try {
      const res = await hrApi.runApprovalSlaSweep(activeWorkspaceId);
      notify(
        'success',
        `SLA Sweep checked ${res.checked} pending item(s): ${res.remindersSent} reminders sent, ${res.escalatedCount} escalated.`,
      );
      await loadWorkspaceData();
    } catch (err: any) {
      notify('error', err?.message || 'SLA sweep failed.');
    } finally {
      setSweeping(false);
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/attendance"
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground mb-1"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Attendance Command Center</span>
          </Link>
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5" />
            Workforce Operations &amp; Approval Center
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Centralized approvals, missing punches, multi-session adjustments, bulk spreadsheets, CSV/XLSX imports, crew logs, and ledger reversals.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/attendance/corrections"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border bg-card hover:bg-muted/40 text-xs font-medium"
          >
            <FileEdit className="h-3.5 w-3.5 text-muted-foreground" />
            Legacy Regularizations
          </Link>
          {canApprove && (
            <Button type="button" size="sm" variant="outline" onClick={handleRunSlaSweep} disabled={sweeping}>
              <Bell className="h-3.5 w-3.5 mr-1.5" />
              {sweeping ? 'Running SLA Sweep...' : 'Run SLA Sweep'}
            </Button>
          )}
        </div>
      </div>

      {msg && (
        <div
          role="status"
          aria-live="polite"
          className={`p-3 rounded-lg border text-xs ${
            msg.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-destructive/10 border-destructive/30 text-destructive'
          }`}
        >
          {msg.text}
        </div>
      )}

      {!loading && overview && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3 text-xs tabular-nums">
            <Card className="p-3">
              <div className="text-muted-foreground">Pending Approvals</div>
              <div className="text-lg font-bold mt-0.5">{overview.counts.pendingWorkforceRequests}</div>
            </Card>
            <Card className="p-3">
              <div className="text-muted-foreground">Verification Queue</div>
              <div className="text-lg font-bold mt-0.5">{overview.counts.verificationExceptions}</div>
            </Card>
            <Card className="p-3">
              <div className="text-muted-foreground">Missing / Anomalies</div>
              <div className="text-lg font-bold mt-0.5">{overview.counts.missingOrDiscrepancyDays}</div>
            </Card>
            <Card className="p-3">
              <div className="text-muted-foreground">Overdue SLAs</div>
              <div className="text-lg font-bold mt-0.5 text-amber-600 dark:text-amber-400">
                {overview.counts.overdueSlaCount}
              </div>
            </Card>
            <Card className="p-3">
              <div className="text-muted-foreground">Import Batches</div>
              <div className="text-lg font-bold mt-0.5">{overview.counts.importBatchesTotal}</div>
            </Card>
            <Card className="p-3">
              <div className="text-muted-foreground">Ledger Entries (30d)</div>
              <div className="text-lg font-bold mt-0.5">{overview.counts.adjustmentEntriesInRange}</div>
            </Card>
          </div>

          <div className="rounded-lg border border-border bg-muted/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
            <div className="flex flex-wrap items-center gap-2">
              <Lock className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="font-medium">Payroll Period {overview.payrollBlockers.periodKey}:</span>
              <Badge variant={overview.payrollBlockers.isLocked ? 'destructive' : 'outline'}>
                {overview.payrollBlockers.periodStatus}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-muted-foreground">
              <span>
                Open Discrepancies: <strong className="text-foreground">{overview.payrollBlockers.openDiscrepancyCount}</strong>
              </span>
              <span>
                Pending Approvals: <strong className="text-foreground">{overview.payrollBlockers.pendingApprovalsCount}</strong>
              </span>
              <span>
                Pending Retro Adjustments: <strong className="text-foreground">{overview.payrollBlockers.pendingRetroAdjustmentsCount}</strong>
              </span>
              <Link href="/hrms/leave" className="font-medium text-foreground underline-offset-4 hover:underline">
                Leave Conflicts →
              </Link>
              <Link href="/hrms/payroll/runs" className="font-medium text-foreground underline-offset-4 hover:underline">
                Payroll Readiness →
              </Link>
            </div>
          </div>
        </div>
      )}

      <div role="tablist" aria-label="Attendance Operations Sections" className="flex gap-1.5 overflow-x-auto pb-1 border-b border-border text-xs">
        {[
          { key: 'approvals', label: 'Unified Approvals & Disputes', icon: ClipboardCheck },
          { key: 'missing-punches', label: 'Missing Punch Queue', icon: Clock },
          { key: 'manual', label: 'Manual Entry & Sessions', icon: FileEdit },
          { key: 'bulk', label: 'Bulk Operations', icon: Layers },
          { key: 'import', label: 'XLSX / CSV Import', icon: FileSpreadsheet },
          { key: 'supervisor', label: 'Supervisor & Crew', icon: Users },
          { key: 'ledger', label: 'Adjustment Ledger', icon: Shield },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.key as OpsTab)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-t-md font-medium transition-colors ${
                active
                  ? 'bg-foreground text-background'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeWorkspaceId && (
        <div>
          {activeTab === 'approvals' && (
            <UnifiedApprovalCenterPanel
              workspaceId={activeWorkspaceId}
              canApprove={canApprove}
              canCreate={canCreate}
              onSuccess={(t) => {
                notify('success', t);
                loadWorkspaceData();
              }}
              onError={(t) => notify('error', t)}
            />
          )}
          {activeTab === 'missing-punches' && (
            <MissingPunchResolutionPanel
              workspaceId={activeWorkspaceId}
              canApprove={canApprove}
              onSuccess={(t) => {
                notify('success', t);
                loadWorkspaceData();
              }}
              onError={(t) => notify('error', t)}
            />
          )}
          {activeTab === 'manual' && (
            <ManualAttendanceOperationsPanel
              workspaceId={activeWorkspaceId}
              employees={employees}
              canEdit={canEdit}
              onSuccess={(t) => {
                notify('success', t);
                loadWorkspaceData();
              }}
              onError={(t) => notify('error', t)}
            />
          )}
          {activeTab === 'bulk' && (
            <BulkOperationsPanel
              workspaceId={activeWorkspaceId}
              employees={employees}
              departments={departments}
              canEdit={canEdit}
              onSuccess={(t) => {
                notify('success', t);
                loadWorkspaceData();
              }}
              onError={(t) => notify('error', t)}
            />
          )}
          {activeTab === 'import' && (
            <ImportWizardPanel
              workspaceId={activeWorkspaceId}
              canEdit={canEdit}
              onSuccess={(t) => {
                notify('success', t);
                loadWorkspaceData();
              }}
              onError={(t) => notify('error', t)}
            />
          )}
          {activeTab === 'supervisor' && (
            <SupervisorCrewPanel
              workspaceId={activeWorkspaceId}
              canEdit={canEdit}
              onSuccess={(t) => {
                notify('success', t);
                loadWorkspaceData();
              }}
              onError={(t) => notify('error', t)}
            />
          )}
          {activeTab === 'ledger' && (
            <AdjustmentLedgerPanel
              workspaceId={activeWorkspaceId}
              employees={employees}
              canApprove={canApprove}
              onSuccess={(t) => {
                notify('success', t);
                loadWorkspaceData();
              }}
              onError={(t) => notify('error', t)}
            />
          )}
        </div>
      )}
    </div>
  );
}
