'use client';

import React, { useEffect, useState } from 'react';
import { Eye, Layers, Play } from 'lucide-react';
import { hrApi, type EmployeeProfile } from '@/lib/api/hr.api';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';

export interface BulkOperationsPanelProps {
  workspaceId: string;
  employees: EmployeeProfile[];
  departments: Array<{ id: string; name: string }>;
  canEdit: boolean;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

const ACTION_TYPES = [
  { value: 'CREATE_MISSING', label: 'Create Missing Days' },
  { value: 'CORRECT_PUNCHES', label: 'Correct Check-In / Check-Out' },
  { value: 'ADD_PUNCHES', label: 'Add Punches' },
  { value: 'RESOLVE_DISCREPANCIES', label: 'Resolve Open Discrepancies' },
  { value: 'SUBMIT_REGULARIZATION', label: 'Submit Batch Regularizations' },
  { value: 'APPROVE_RECORDS', label: 'Batch Approve Verified Records' },
  { value: 'UPDATE_WORK_MODE', label: 'Update Work Mode' },
  { value: 'APPLY_ADJUSTMENTS', label: 'Apply Adjustments' },
] as const;

export function BulkOperationsPanel({
  workspaceId,
  employees,
  departments,
  canEdit,
  onSuccess,
  onError,
}: BulkOperationsPanelProps) {
  const [actionType, setActionType] = useState<string>('CORRECT_PUNCHES');
  const [processingMode, setProcessingMode] = useState<'ALL_OR_NOTHING' | 'PARTIAL_SUCCESS'>('PARTIAL_SUCCESS');
  const [departmentId, setDepartmentId] = useState('');
  const [selectedEmpIds, setSelectedEmpIds] = useState<string[]>([]);
  const [fromDate, setFromDate] = useState(new Date().toISOString().slice(0, 10));
  const [toDate, setToDate] = useState(new Date().toISOString().slice(0, 10));
  const [defaultStatus, setDefaultStatus] = useState('PRESENT');
  const [defaultWorkMode, setDefaultWorkMode] = useState('ON_SITE');
  const [defaultCheckInTime, setDefaultCheckInTime] = useState('09:00');
  const [defaultCheckOutTime, setDefaultCheckOutTime] = useState('18:00');
  const [reason, setReason] = useState('');
  const [submitForApproval, setSubmitForApproval] = useState(false);

  const [preview, setPreview] = useState<any>(null);
  const [jobs, setJobs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [executing, setExecuting] = useState(false);

  const loadJobs = async () => {
    try {
      const data = await hrApi.listBulkOperationJobs(workspaceId);
      setJobs(Array.isArray(data) ? data : []);
    } catch {
      // silent load fallback
    }
  };

  useEffect(() => {
    loadJobs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  const toggleEmp = (id: string) => {
    setSelectedEmpIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const buildPayload = () => ({
    actionType,
    processingMode,
    departmentId: departmentId || undefined,
    employeeIds: selectedEmpIds.length > 0 ? selectedEmpIds : undefined,
    fromDate,
    toDate,
    defaultStatus,
    defaultWorkMode,
    defaultCheckInTime: actionType === 'UPDATE_WORK_MODE' || actionType === 'APPROVE_RECORDS' ? undefined : defaultCheckInTime,
    defaultCheckOutTime: actionType === 'UPDATE_WORK_MODE' || actionType === 'APPROVE_RECORDS' ? undefined : defaultCheckOutTime,
    reason: reason.trim(),
    submitForApproval,
    idempotencyKey: `web-bulk-${actionType}-${fromDate}-${toDate}-${selectedEmpIds.length}-${Date.now()}`,
  });

  const handlePreview = async () => {
    if (!reason.trim()) {
      onError('Provide an audit reason for the bulk batch.');
      return;
    }
    setLoading(true);
    try {
      const payload = buildPayload();
      delete (payload as any).idempotencyKey;
      const res = await hrApi.previewBulkOperations(workspaceId, payload);
      setPreview(res);
    } catch (err: any) {
      onError(err?.message || 'Bulk preview failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleExecute = async () => {
    if (!reason.trim()) {
      onError('Provide an audit reason before executing.');
      return;
    }
    setExecuting(true);
    try {
      const res = await hrApi.executeBulkOperations(workspaceId, buildPayload());
      if (res.status === 'PENDING_APPROVAL') {
        onSuccess('Bulk batch routed for Maker-Checker approval.');
      } else {
        onSuccess(`Bulk batch finished (${res.status}): ${res.job?.succeededItems ?? 0} applied, ${res.job?.skippedLockedItems ?? 0} locked skipped.`);
      }
      setPreview(null);
      await loadJobs();
    } catch (err: any) {
      onError(err?.message || 'Bulk execution failed.');
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Layers className="h-4 w-4" />
            Bulk Attendance Operations &amp; Spreadsheet Preview
          </CardTitle>
          <CardDescription>
            Target scoped employees across date ranges with policy-enforced Maker-Checker thresholds and locked-period protection.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label htmlFor="bulk-act" className="block font-medium mb-1">Action Mode</label>
              <select
                id="bulk-act"
                value={actionType}
                onChange={(e) => setActionType(e.target.value)}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                {ACTION_TYPES.map((a) => (
                  <option key={a.value} value={a.value}>{a.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bulk-proc" className="block font-medium mb-1">Failure Mode</label>
              <select
                id="bulk-proc"
                value={processingMode}
                onChange={(e) => setProcessingMode(e.target.value as any)}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="PARTIAL_SUCCESS">Partial Success (Skip Locked/Invalid)</option>
                <option value="ALL_OR_NOTHING">All-or-Nothing Strict</option>
              </select>
            </div>
            <div>
              <label htmlFor="bulk-dept" className="block font-medium mb-1">Department Filter</label>
              <select
                id="bulk-dept"
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="">All Scoped Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bulk-mode" className="block font-medium mb-1">Work Mode</label>
              <select
                id="bulk-mode"
                value={defaultWorkMode}
                onChange={(e) => setDefaultWorkMode(e.target.value)}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="ON_SITE">On Site</option>
                <option value="REMOTE">Remote</option>
                <option value="HYBRID">Hybrid</option>
                <option value="FIELD">Field</option>
              </select>
            </div>
            <div>
              <label htmlFor="bulk-from" className="block font-medium mb-1">From Date</label>
              <Input id="bulk-from" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            </div>
            <div>
              <label htmlFor="bulk-to" className="block font-medium mb-1">To Date</label>
              <Input id="bulk-to" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </div>
            <div>
              <label htmlFor="bulk-in" className="block font-medium mb-1">Check-In (UTC)</label>
              <Input id="bulk-in" type="time" value={defaultCheckInTime} onChange={(e) => setDefaultCheckInTime(e.target.value)} />
            </div>
            <div>
              <label htmlFor="bulk-out" className="block font-medium mb-1">Check-Out (UTC)</label>
              <Input id="bulk-out" type="time" value={defaultCheckOutTime} onChange={(e) => setDefaultCheckOutTime(e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div>
              <label htmlFor="bulk-status" className="block font-medium mb-1">Target Status</label>
              <select
                id="bulk-status"
                value={defaultStatus}
                onChange={(e) => setDefaultStatus(e.target.value)}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="PRESENT">Present</option>
                <option value="LATE">Late</option>
                <option value="HALF_DAY">Half Day</option>
                <option value="ABSENT">Absent</option>
                <option value="REMOTE">Remote</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label htmlFor="bulk-reason" className="block font-medium mb-1">Audit Reason</label>
              <Input
                id="bulk-reason"
                placeholder="Required explanation for bulk mutation..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium">
              Specific Employees ({selectedEmpIds.length === 0 ? 'All in filter' : `${selectedEmpIds.length} selected`})
            </span>
            <div className="max-h-36 overflow-y-auto rounded-md border border-border p-2 grid grid-cols-2 md:grid-cols-4 gap-1.5 text-xs">
              {employees.map((e) => (
                <label key={e.id} className="inline-flex items-center gap-1.5 truncate cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedEmpIds.includes(e.id)}
                    onChange={() => toggleEmp(e.id)}
                  />
                  <span className="truncate">{e.fullName}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={submitForApproval}
                onChange={(e) => setSubmitForApproval(e.target.checked)}
              />
              <span>Force Maker-Checker Approval Routing</span>
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={handlePreview} disabled={loading || executing}>
                <Eye className="h-4 w-4 mr-1.5" />
                {loading ? 'Generating Preview...' : 'Preview Affected Rows'}
              </Button>
              {canEdit && (
                <Button type="button" onClick={handleExecute} disabled={executing || loading}>
                  <Play className="h-4 w-4 mr-1.5" />
                  {executing ? 'Processing...' : 'Execute Bulk Operation'}
                </Button>
              )}
            </div>
          </div>

          {(loading || executing) && (
            <div role="status" aria-live="polite" className="space-y-1 text-xs text-muted-foreground">
              <progress className="w-full h-1.5 rounded overflow-hidden" />
              <span>Evaluating batch against workspace policies and period locks...</span>
            </div>
          )}

          {preview && (
            <div className="space-y-3 pt-2 border-t border-border">
              <div className="flex flex-wrap gap-2 text-xs tabular-nums">
                <Badge variant="outline">Total: {preview.summary.totalItems}</Badge>
                <Badge variant="outline">Ready: {preview.summary.readyCount}</Badge>
                <Badge variant="outline">Locked Skipped: {preview.summary.lockedCount}</Badge>
                <Badge variant="outline">Invalid: {preview.summary.invalidCount}</Badge>
                {preview.makerChecker?.requiresApproval && (
                  <Badge variant="secondary">Maker-Checker Approval Required</Badge>
                )}
              </div>
              <div
                className="max-h-72 overflow-auto rounded-lg border border-border"
                style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 280px' }}
              >
                <table className="w-full text-xs">
                  <thead className="bg-muted/40 text-left border-b border-border sticky top-0">
                    <tr>
                      <th className="py-2 px-3 font-medium">Employee</th>
                      <th className="py-2 px-3 font-medium">Date</th>
                      <th className="py-2 px-3 font-medium">Result</th>
                      <th className="py-2 px-3 font-medium">Before → After</th>
                      <th className="py-2 px-3 font-medium">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border tabular-nums">
                    {(preview.items || []).map((row: any, idx: number) => (
                      <tr key={`${row.employeeId}-${row.dateKey}-${idx}`}>
                        <td className="py-2 px-3 font-medium">{row.fullName} ({row.employeeCode})</td>
                        <td className="py-2 px-3">{row.dateKey}</td>
                        <td className="py-2 px-3">
                          <Badge variant={row.status === 'READY' ? 'outline' : 'destructive'}>{row.status}</Badge>
                        </td>
                        <td className="py-2 px-3">
                          {row.before?.status || 'NONE'} → {row.after?.status || '—'} ({row.deltas?.workMinutesDelta >= 0 ? '+' : ''}
                          {row.deltas?.workMinutesDelta ?? 0}m)
                        </td>
                        <td className="py-2 px-3 text-muted-foreground">{row.error || 'Valid'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {jobs.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Recent Bulk Operation Jobs</CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead className="bg-muted/30 border-b border-border text-left">
                <tr>
                  <th className="py-2 px-3 font-medium">Action</th>
                  <th className="py-2 px-3 font-medium">Status</th>
                  <th className="py-2 px-3 font-medium">Counts</th>
                  <th className="py-2 px-3 font-medium">Reason</th>
                  <th className="py-2 px-3 font-medium">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {jobs.slice(0, 12).map((j: any) => (
                  <tr key={j.id}>
                    <td className="py-2 px-3 font-medium">{j.actionType}</td>
                    <td className="py-2 px-3"><Badge variant="outline">{j.status}</Badge></td>
                    <td className="py-2 px-3">
                      {j.succeededItems}/{j.totalItems} ok · {j.skippedLockedItems} locked · {j.failedItems} failed
                    </td>
                    <td className="py-2 px-3 text-muted-foreground">{j.reason || '—'}</td>
                    <td className="py-2 px-3 text-muted-foreground">{new Date(j.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
