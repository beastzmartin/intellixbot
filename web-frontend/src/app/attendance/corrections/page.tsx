'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { FileEdit, Plus, Check, X, ArrowLeft, Clock, ShieldAlert, ClipboardCheck } from 'lucide-react';
import { UnifiedApprovalCenterPanel } from '@/components/attendance/operations/UnifiedApprovalCenterPanel';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  hrApi,
  AttendanceCorrectionItem,
  AttendanceRecord,
  AttendanceTrustedDeviceItem,
  AttendanceVerificationReviewItem,
  EmployeeProfile,
  MyAttendanceAllowancesResponse,
} from '@/lib/api/hr.api';
import { VerificationReviewQueue } from '@/components/attendance/verification/VerificationReviewQueue';
import { VerificationEvidenceDrawer } from '@/components/attendance/verification/VerificationEvidenceDrawer';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { TIMEZONE_NOT_LOADED, useAttendanceTimezone } from '@/lib/attendance/useAttendanceTimezone';
import { wallTimeOf, wallTimeToUtcIso } from '@/lib/attendance/wallTime';

export default function AttendanceCorrectionsPage() {
  const { activeWorkspaceId, workspaceEpoch, hasPermission } = useWorkspace();
  const timezone = useAttendanceTimezone(activeWorkspaceId);
  const canCreate = hasPermission('attendance.create');
  const canApprove = hasPermission('attendance.approve');
  const canEdit = hasPermission('attendance.edit');

  const [requests, setRequests] = useState<AttendanceCorrectionItem[]>([]);
  const [myAllowances, setMyAllowances] = useState<MyAttendanceAllowancesResponse | null>(null);
  const [employees, setEmployees] = useState<EmployeeProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [activeTab, setActiveTab] = useState<'regularizations' | 'verification-reviews' | 'unified-ops'>('regularizations');
  const [timelineRecordId, setTimelineRecordId] = useState<string | null>(null);
  const [reviewSummary, setReviewSummary] = useState<AttendanceVerificationReviewItem[]>([]);
  const [pendingDevices, setPendingDevices] = useState<AttendanceTrustedDeviceItem[]>([]);
  const [openDiscrepancies, setOpenDiscrepancies] = useState<AttendanceRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [openModal, setOpenModal] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkEmployeeIds, setBulkEmployeeIds] = useState<string[]>([]);
  const [bulkForm, setBulkForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    status: 'PRESENT',
    checkInTime: '09:00',
    checkOutTime: '18:00',
    workMode: 'ON_SITE',
    reason: '',
  });
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [form, setForm] = useState({
    employeeId: '',
    correctionCategory: 'MISSED_PUNCH',
    targetDate: new Date().toISOString().slice(0, 10),
    checkInTime: '',
    checkOutTime: '',
    workMode: 'ON_SITE',
    reason: '',
    proofUrl: '',
    attachmentAssetId: '',
    attachmentName: '',
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const dateParam = params.get('date');
    const employeeParam = params.get('employeeId');
    const categoryParam = params.get('category');
    const workModeParam = params.get('workMode');
    const checkInParam = params.get('checkIn');
    const checkOutParam = params.get('checkOut');
    const shouldOpen = params.get('open') === '1' || Boolean(dateParam || employeeParam || categoryParam);
    if (dateParam || employeeParam || categoryParam || workModeParam || checkInParam || checkOutParam) {
      setForm((prev) => ({
        ...prev,
        targetDate: dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : prev.targetDate,
        employeeId: employeeParam || prev.employeeId,
        correctionCategory: categoryParam || prev.correctionCategory,
        workMode: workModeParam && ['ON_SITE', 'REMOTE', 'FIELD'].includes(workModeParam) ? workModeParam : prev.workMode,
        checkInTime: checkInParam && /^\d{2}:\d{2}$/.test(checkInParam) ? checkInParam : prev.checkInTime,
        checkOutTime: checkOutParam && /^\d{2}:\d{2}$/.test(checkOutParam) ? checkOutParam : prev.checkOutTime,
      }));
      if (shouldOpen && canCreate) {
        setOpenModal(true);
      }
    }
  }, [canCreate]);

  const notify = (type: 'success' | 'error', text: string) => {
    setMsg({ type, text });
    setTimeout(() => setMsg(null), 4000);
  };

  const loadCorrections = useCallback(async () => {
    if (!activeWorkspaceId) {
      setRequests([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const list = await hrApi.listCorrections(activeWorkspaceId, {
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
      });
      setRequests(Array.isArray(list) ? list : []);
    } catch {
      setRequests([]);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch, statusFilter]);

  useEffect(() => {
    loadCorrections();
  }, [loadCorrections]);

  useEffect(() => {
    if (!activeWorkspaceId) return;
    hrApi.getMyAttendancePolicyAllowances(activeWorkspaceId).then(setMyAllowances).catch(() => null);
    if (canEdit) {
      hrApi.listEmployees(activeWorkspaceId).then((emps) => setEmployees(Array.isArray(emps) ? emps : [])).catch(() => null);
    }
    if (activeTab === 'verification-reviews') {
      Promise.allSettled([
        hrApi.listVerificationReviews(activeWorkspaceId),
        canApprove ? hrApi.listWorkspaceTrustedDevices(activeWorkspaceId, { status: 'PENDING' }) : Promise.resolve([]),
        canApprove ? hrApi.listAttendance(activeWorkspaceId, { discrepancyStatus: 'OPEN' }) : Promise.resolve([]),
      ]).then(([revRes, devRes, discRes]) => {
        setReviewSummary(revRes.status === 'fulfilled' && Array.isArray(revRes.value) ? revRes.value : []);
        setPendingDevices(devRes.status === 'fulfilled' && Array.isArray(devRes.value) ? devRes.value : []);
        setOpenDiscrepancies(discRes.status === 'fulfilled' && Array.isArray(discRes.value) ? discRes.value : []);
      });
    }
  }, [activeWorkspaceId, canEdit, canApprove, activeTab]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !form.reason.trim()) return;
    if (!timezone) {
      notify('error', TIMEZONE_NOT_LOADED);
      return;
    }
    const requestedCheckInAt = wallTimeToUtcIso(form.targetDate, form.checkInTime, timezone);
    const requestedCheckOutAt = wallTimeToUtcIso(form.targetDate, form.checkOutTime, timezone, requestedCheckInAt);
    if (!requestedCheckInAt && !requestedCheckOutAt) {
      notify('error', 'Enter the check-in or check-out time that has to be corrected.');
      return;
    }
    try {
      setSubmitting(true);
      await hrApi.submitCorrection(activeWorkspaceId, {
        ...(form.employeeId ? { employeeId: form.employeeId } : {}),
        targetDate: form.targetDate,
        requestedCheckInAt,
        requestedCheckOutAt,
        workMode: form.workMode,
        correctionCategory: form.correctionCategory || undefined,
        reason: form.reason.trim(),
        proofUrl: form.proofUrl.trim() || undefined,
        attachmentAssetId: form.attachmentAssetId || undefined,
      });
      setOpenModal(false);
      setForm((prev) => ({ ...prev, reason: '', proofUrl: '', attachmentAssetId: '', attachmentName: '' }));
      await loadCorrections();
      notify('success', 'Regularization request submitted for approval.');
    } catch (err: any) {
      notify('error', err?.message || 'Failed to submit regularization request');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !bulkForm.reason.trim() || bulkEmployeeIds.length === 0) return;
    if (!timezone) {
      notify('error', TIMEZONE_NOT_LOADED);
      return;
    }
    try {
      setSubmitting(true);
      const inIso = wallTimeToUtcIso(bulkForm.date, bulkForm.checkInTime, timezone);
      const outIso = wallTimeToUtcIso(bulkForm.date, bulkForm.checkOutTime, timezone, inIso);
      const res = await hrApi.bulkCorrect(activeWorkspaceId, {
        reason: bulkForm.reason.trim(),
        items: bulkEmployeeIds.map((employeeId) => ({
          employeeId,
          date: bulkForm.date,
          status: bulkForm.status,
          checkInAt: inIso,
          checkOutAt: outIso,
          workMode: bulkForm.workMode,
        })),
      });
      setBulkOpen(false);
      setBulkEmployeeIds([]);
      setBulkForm((p) => ({ ...p, reason: '' }));
      await loadCorrections();
      notify(
        'success',
        res.status === 'PENDING_APPROVAL'
          ? 'Sent for approval. Attendance changes once another approver confirms it.'
          : `Bulk corrected ${res.processed} attendance record(s).`,
      );
    } catch (err: any) {
      notify('error', err?.message || 'Bulk correction failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecide = async (id: string, decision: 'APPROVE' | 'REJECT') => {
    if (!activeWorkspaceId) return;
    try {
      const result = await hrApi.decideCorrection(activeWorkspaceId, id, { decision });
      await loadCorrections();
      notify(
        'success',
        result?.status === 'IN_REVIEW'
          ? 'Approved. The next approver still has to decide; attendance has not changed yet.'
          : `Correction ${decision === 'APPROVE' ? 'approved and attendance recalculated' : 'rejected'}.`,
      );
    } catch (err: any) {
      notify('error', err?.message || 'Failed to process decision');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
            <Link href="/attendance" className="hover:text-foreground inline-flex items-center gap-1">
              <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Attendance Dashboard</span>
            </Link>
            <span>/</span>
            <Link href="/attendance/calendar" className="hover:text-foreground">
              Calendar &amp; Matrix
            </Link>
            <span>/</span>
            <span className="text-foreground">Corrections</span>
          </div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2.5">
            <FileEdit className="w-5 h-5 text-muted-foreground" strokeWidth={1.5} />
            <span>Attendance Corrections & Regularizations</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Unified regularization workflow synced with Approval Engine, raw punch audit history, and Payroll retro adjustments.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="corr-status-filter" className="sr-only">
            Filter status
          </label>
          <select
            id="corr-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-8 rounded-lg border border-border bg-input px-2.5 text-xs text-foreground"
          >
            <option value="ALL">All Requests</option>
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
          </select>

          <Link
            href="/attendance/operations"
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border bg-card hover:bg-muted/40 text-xs font-medium"
          >
            <ClipboardCheck className="w-3.5 h-3.5 text-muted-foreground" />
            <span>Operations Center</span>
          </Link>
          {canEdit && (
            <Button size="sm" variant="outline" onClick={() => setBulkOpen(true)} className="gap-1.5 text-xs">
              <span>Bulk Regularize</span>
            </Button>
          )}
          {canCreate && (
            <Button size="sm" onClick={() => setOpenModal(true)} className="gap-1.5 text-xs">
              <Plus className="w-4 h-4" strokeWidth={1.5} />
              <span>Request Correction</span>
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
              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-400'
              : 'bg-destructive/10 border-destructive/20 text-destructive'
          }`}
        >
          {msg.text}
        </div>
      )}

      {myAllowances?.effectivePolicy && myAllowances?.allowances && (
        <div className="rounded-lg border border-border bg-muted/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>
            Policy: <strong>{myAllowances.effectivePolicy.policyName || 'Default'}</strong> · Submission window:{' '}
            <strong>
              {myAllowances.effectivePolicy.regularizationSubmissionWindowDays != null
                ? `${myAllowances.effectivePolicy.regularizationSubmissionWindowDays} days`
                : 'Unlimited'}
            </strong>
          </span>
          <span className="text-muted-foreground">
            Monthly Quota Used: <strong className="text-foreground">{myAllowances.allowances.regularizationUsedThisMonth}</strong>
            {myAllowances.allowances.maxRegularizationRequestsPerMonth != null
              ? ` / ${myAllowances.allowances.maxRegularizationRequestsPerMonth}`
              : ' (Unlimited)'}
            {myAllowances.effectivePolicy.regularizationRequireEvidence ? ' · Supporting proof required' : ''}
          </span>
        </div>
      )}

      <div role="tablist" aria-label="Corrections and verification reviews" className="flex gap-2 border-b border-border pb-2 text-xs">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'regularizations'}
          onClick={() => setActiveTab('regularizations')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors ${
            activeTab === 'regularizations'
              ? 'bg-foreground text-background'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
          }`}
        >
          <FileEdit className="w-3.5 h-3.5" />
          <span>Regularization Requests ({requests.length})</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'verification-reviews'}
          onClick={() => setActiveTab('verification-reviews')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors ${
            activeTab === 'verification-reviews'
              ? 'bg-foreground text-background'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          <span>Verification &amp; Risk Review Queue</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'unified-ops'}
          onClick={() => setActiveTab('unified-ops')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors ${
            activeTab === 'unified-ops'
              ? 'bg-foreground text-background'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
          }`}
        >
          <ClipboardCheck className="w-3.5 h-3.5" />
          <span>Unified Approvals &amp; Disputes</span>
        </button>
      </div>

      {activeTab === 'unified-ops' && activeWorkspaceId ? (
        <UnifiedApprovalCenterPanel
          workspaceId={activeWorkspaceId}
          canApprove={canApprove}
          canCreate={canCreate}
          onSuccess={(t) => notify('success', t)}
          onError={(t) => notify('error', t)}
        />
      ) : null}

      {activeTab === 'verification-reviews' && activeWorkspaceId ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
            <Card className="p-3">
              <div className="text-muted-foreground">Open Reviews</div>
              <div className="text-lg font-bold tabular-nums mt-0.5">
                {reviewSummary.filter((r) => ['PENDING', 'APPEALED', 'MORE_EVIDENCE_REQUESTED'].includes(r.status)).length}
              </div>
            </Card>
            <Card className="p-3">
              <div className="text-muted-foreground">Failed / Suspicious</div>
              <div className="text-lg font-bold tabular-nums mt-0.5 text-destructive">
                {reviewSummary.filter((r) => ['FAILED_VERIFICATION', 'SUSPICIOUS'].includes(r.queueCategory) && r.status === 'PENDING').length}
              </div>
            </Card>
            <Card className="p-3">
              <div className="text-muted-foreground">Pending Offline Sync</div>
              <div className="text-lg font-bold tabular-nums mt-0.5">
                {reviewSummary.filter((r) => r.queueCategory === 'PENDING_OFFLINE' && r.status === 'PENDING').length}
              </div>
            </Card>
            <Card className="p-3">
              <div className="text-muted-foreground">Pending Devices</div>
              <div className="text-lg font-bold tabular-nums mt-0.5">{pendingDevices.length}</div>
            </Card>
            <Card className="p-3">
              <div className="text-muted-foreground">Location / Punch Flags</div>
              <div className="text-lg font-bold tabular-nums mt-0.5">{openDiscrepancies.length}</div>
            </Card>
          </div>

          {canApprove && pendingDevices.length > 0 && (
            <Card>
              <CardHeader className="py-3 border-b border-border flex flex-row items-center justify-between">
                <CardTitle className="text-sm">Pending Trusted Device Requests ({pendingDevices.length})</CardTitle>
                <Link href="/attendance/devices" className="text-xs underline text-muted-foreground hover:text-foreground">
                  Open Device Center
                </Link>
              </CardHeader>
              <CardContent className="p-0 divide-y divide-border text-xs">
                {pendingDevices.slice(0, 6).map((dev) => (
                  <div key={dev.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-medium text-foreground">
                        {dev.employee?.fullName || [dev.employee?.firstName, dev.employee?.lastName].filter(Boolean).join(' ') || 'Member'}
                      </span>{' '}
                      · {dev.deviceLabel || dev.platform} <Badge variant="warning" className="text-[10px]">{dev.status}</Badge>
                    </div>
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px]"
                        onClick={async () => {
                          await hrApi.decideTrustedDevice(activeWorkspaceId, dev.id, { decision: 'APPROVE', reason: 'Approved in Exception Center' });
                          setPendingDevices((prev) => prev.filter((x) => x.id !== dev.id));
                          notify('success', 'Trusted device approved.');
                        }}
                      >
                        Approve Device
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-[11px] text-destructive"
                        onClick={async () => {
                          await hrApi.decideTrustedDevice(activeWorkspaceId, dev.id, { decision: 'BLOCK', reason: 'Blocked in Exception Center' });
                          setPendingDevices((prev) => prev.filter((x) => x.id !== dev.id));
                          notify('success', 'Device blocked.');
                        }}
                      >
                        Block
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {canApprove && openDiscrepancies.length > 0 && (
            <Card>
              <CardHeader className="py-3 border-b border-border flex flex-row items-center justify-between">
                <CardTitle className="text-sm">Open Location &amp; Attendance Discrepancies ({openDiscrepancies.length})</CardTitle>
                <Link href="/attendance" className="text-xs underline text-muted-foreground hover:text-foreground">
                  Attendance Log
                </Link>
              </CardHeader>
              <CardContent className="p-0 divide-y divide-border text-xs">
                {openDiscrepancies.slice(0, 6).map((rec) => (
                  <div key={rec.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-medium text-foreground">{rec.employee?.fullName || 'Employee'}</span> ·{' '}
                      <span className="font-mono">{String(rec.date || '').slice(0, 10)}</span> ·{' '}
                      <Badge variant="warning" className="text-[10px]">{rec.discrepancyCode || 'DISCREPANCY'}</Badge>
                    </div>
                    <div className="flex gap-1.5">
                      <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={() => setTimelineRecordId(rec.id)}>
                        Inspect Evidence
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px]"
                        onClick={async () => {
                          await hrApi.resolveDiscrepancy(activeWorkspaceId, rec.id, {
                            resolutionStatus: 'WAIVED',
                            note: 'Waived via Exception & Verification Center',
                          });
                          setOpenDiscrepancies((prev) => prev.filter((x) => x.id !== rec.id));
                          notify('success', 'Discrepancy waived.');
                        }}
                      >
                        Waive Flag
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          <VerificationReviewQueue
            workspaceId={activeWorkspaceId}
            canApprove={canApprove}
            onInspectRecord={(rid) => setTimelineRecordId(rid)}
            onMessage={notify}
          />
          <VerificationEvidenceDrawer
            workspaceId={activeWorkspaceId}
            recordId={timelineRecordId}
            canApprove={canApprove}
            isOwnRecord={!canApprove}
            onClose={() => setTimelineRecordId(null)}
          />
        </div>
      ) : (
        <Card>
        <CardHeader className="border-b border-border pb-4">
          <CardTitle className="text-base">Regularization Queue</CardTitle>
          <CardDescription className="text-xs">
            Approving a regularization automatically recalculates work hours, overtime, and payroll payable days without erasing original punch evidence.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-10 text-center text-xs text-muted-foreground">Loading regularization requests...</div>
          ) : requests.length === 0 ? (
            <div className="p-10 text-center text-xs text-muted-foreground">
              No attendance regularization requests found for this filter.
            </div>
          ) : (
            <div className="divide-y divide-border">
              {requests.map((c) => {
                const payload = c.payload || {};
                const reqIn = payload.checkInAt || payload.requestedCheckInAt;
                const reqOut = payload.checkOutAt || payload.requestedCheckOutAt;
                return (
                  <div key={c.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-muted/20">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-foreground">
                          {c.employee?.fullName || 'Workspace Member'}
                        </span>
                        {c.employee?.employeeCode && (
                          <span className="text-[11px] font-mono text-muted-foreground">{c.employee.employeeCode}</span>
                        )}
                        <Badge
                          variant={
                            c.status === 'APPROVED' ? 'default' : ['PENDING', 'IN_REVIEW'].includes(c.status) ? 'warning' : 'destructive'
                          }
                          className="text-[10px]"
                        >
                          {c.status}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-3">
                        <span className="inline-flex items-center gap-1 font-mono text-foreground">
                          <Clock className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
                          {String(c.targetDate || '').slice(0, 10)}
                        </span>
                        {reqIn && <span className="font-mono">Check-in: {wallTimeOf(reqIn, timezone)}</span>}
                        {reqOut && <span className="font-mono">Check-out: {wallTimeOf(reqOut, timezone)}</span>}
                        {c.workMode && <span>Mode: {c.workMode}</span>}
                      </p>
                      <p className="text-xs text-foreground">{c.reason || c.title}</p>
                    </div>

                    {['PENDING', 'IN_REVIEW'].includes(c.status) && canApprove && (
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleDecide(c.id, 'REJECT')}
                          className="h-8 gap-1 text-xs"
                        >
                          <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                          <span>Reject</span>
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => handleDecide(c.id, 'APPROVE')}
                          className="h-8 gap-1 text-xs"
                        >
                          <Check className="w-3.5 h-3.5" strokeWidth={1.5} />
                          <span>Approve</span>
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
      )}

      <Dialog open={openModal} onClose={() => setOpenModal(false)} title="Submit Attendance Regularization">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="corr-date" className="block text-xs font-medium text-foreground mb-1">
                Attendance Date <span aria-hidden="true">*</span>
              </label>
              <Input
                id="corr-date"
                type="date"
                required
                value={form.targetDate}
                onChange={(e) => setForm({ ...form, targetDate: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="corr-mode" className="block text-xs font-medium text-foreground mb-1">
                Work Mode
              </label>
              <select
                id="corr-mode"
                value={form.workMode}
                onChange={(e) => setForm({ ...form, workMode: e.target.value })}
                className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
              >
                <option value="ON_SITE">On-site</option>
                <option value="REMOTE">Remote / WFH</option>
                <option value="FIELD">Field</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="corr-category" className="block text-xs font-medium text-foreground mb-1">
                Correction Category
              </label>
              <select
                id="corr-category"
                value={form.correctionCategory}
                onChange={(e) => setForm({ ...form, correctionCategory: e.target.value })}
                className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
              >
                <option value="MISSED_PUNCH">Missed Punch</option>
                <option value="MISSING_CHECK_IN">Missing Check-In</option>
                <option value="MISSING_CHECK_OUT">Missing Check-Out</option>
                <option value="WORKING_HOURS">Working Hours Adjustment</option>
                <option value="LATE_JUSTIFICATION">Late Arrival Justification</option>
                <option value="WORK_MODE">Work Mode Correction</option>
                <option value="OFFLINE_SYNC">Offline Sync Reconciliation</option>
              </select>
            </div>
            {canEdit && employees.length > 0 && (
              <div>
                <label htmlFor="corr-emp" className="block text-xs font-medium text-foreground mb-1">
                  Target Employee (optional for self)
                </label>
                <select
                  id="corr-emp"
                  value={form.employeeId}
                  onChange={(e) => setForm({ ...form, employeeId: e.target.value })}
                  className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
                >
                  <option value="">My attendance</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.employeeCode || emp.id.slice(0, 6)})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="corr-in" className="block text-xs font-medium text-foreground mb-1">
                Check-In Time
              </label>
              <Input
                id="corr-in"
                type="time"
                value={form.checkInTime}
                onChange={(e) => setForm({ ...form, checkInTime: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="corr-out" className="block text-xs font-medium text-foreground mb-1">
                Check-Out Time
              </label>
              <Input
                id="corr-out"
                type="time"
                value={form.checkOutTime}
                onChange={(e) => setForm({ ...form, checkOutTime: e.target.value })}
              />
            </div>
          </div>

          <div>
            <label htmlFor="corr-reason" className="block text-xs font-medium text-foreground mb-1">
              Reason <span aria-hidden="true">*</span>
            </label>
            <Input
              id="corr-reason"
              required
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              placeholder="Missed check-out punch / field visit / network outage..."
            />
          </div>

          <div>
            <label htmlFor="corr-proof" className="block text-xs font-medium text-foreground mb-1">
              Supporting Proof URL {myAllowances?.effectivePolicy?.regularizationRequireEvidence && !form.attachmentAssetId ? <span aria-hidden="true">*</span> : '(or Upload File Below)'}
            </label>
            <Input
              id="corr-proof"
              type="url"
              required={Boolean(myAllowances?.effectivePolicy?.regularizationRequireEvidence && !form.attachmentAssetId)}
              value={form.proofUrl}
              onChange={(e) => setForm({ ...form, proofUrl: e.target.value })}
              placeholder="https://... (ticket, email screenshot, client signoff)"
            />
          </div>

          <div>
            <label htmlFor="corr-proof-file" className="block text-xs font-medium text-foreground mb-1">
              Upload Supporting Evidence File
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="corr-proof-file"
                type="file"
                accept="image/*,.pdf"
                className="text-xs text-muted-foreground"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file || !activeWorkspaceId) return;
                  try {
                    const res = await hrApi.uploadCorrectionProof(activeWorkspaceId, file);
                    setForm((prev) => ({
                      ...prev,
                      attachmentAssetId: res.id,
                      attachmentName: res.originalFileName || file.name,
                    }));
                    notify('success', `Attached evidence: ${res.originalFileName || file.name}`);
                  } catch (err: any) {
                    notify('error', err?.message || 'Unable to upload correction proof file.');
                  }
                }}
              />
              {form.attachmentAssetId && (
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
                  Attached: {form.attachmentName || form.attachmentAssetId}
                </span>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpenModal(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={submitting}>
              Submit Request
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={bulkOpen} onClose={() => setBulkOpen(false)} title="Authorized Bulk Attendance Correction">
        <form onSubmit={handleBulkSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="bulk-date" className="block text-xs font-medium text-foreground mb-1">
                Date <span aria-hidden="true">*</span>
              </label>
              <Input
                id="bulk-date"
                type="date"
                required
                value={bulkForm.date}
                onChange={(e) => setBulkForm({ ...bulkForm, date: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="bulk-status" className="block text-xs font-medium text-foreground mb-1">
                Target Status
              </label>
              <select
                id="bulk-status"
                value={bulkForm.status}
                onChange={(e) => setBulkForm({ ...bulkForm, status: e.target.value })}
                className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
              >
                <option value="PRESENT">Present</option>
                <option value="REMOTE">Remote</option>
                <option value="HALF_DAY">Half Day</option>
                <option value="ABSENT">Absent</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="bulk-in" className="block text-xs font-medium text-foreground mb-1">
                Check-In Time
              </label>
              <Input
                id="bulk-in"
                type="time"
                value={bulkForm.checkInTime}
                onChange={(e) => setBulkForm({ ...bulkForm, checkInTime: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="bulk-out" className="block text-xs font-medium text-foreground mb-1">
                Check-Out Time
              </label>
              <Input
                id="bulk-out"
                type="time"
                value={bulkForm.checkOutTime}
                onChange={(e) => setBulkForm({ ...bulkForm, checkOutTime: e.target.value })}
              />
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-foreground mb-1">
              Employees ({bulkEmployeeIds.length} selected)
            </span>
            <div className="max-h-40 overflow-y-auto rounded-lg border border-border divide-y divide-border p-1 bg-surface">
              {employees.map((emp) => {
                const checked = bulkEmployeeIds.includes(emp.id);
                return (
                  <label key={emp.id} className="flex items-center gap-2 px-2 py-1.5 text-xs cursor-pointer hover:bg-muted/30 rounded">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setBulkEmployeeIds((prev) =>
                          checked ? prev.filter((id) => id !== emp.id) : [...prev, emp.id],
                        )
                      }
                    />
                    <span className="font-medium text-foreground">{emp.fullName}</span>
                    <span className="text-[11px] font-mono text-muted-foreground ml-auto">{emp.employeeCode}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="bulk-reason" className="block text-xs font-medium text-foreground mb-1">
              Mandatory Audit Reason <span aria-hidden="true">*</span>
            </label>
            <Input
              id="bulk-reason"
              required
              value={bulkForm.reason}
              onChange={(e) => setBulkForm({ ...bulkForm, reason: e.target.value })}
              placeholder="Office network outage / power failure bulk adjustment..."
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setBulkOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={submitting} disabled={bulkEmployeeIds.length === 0}>
              Apply Bulk Correction
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
