'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, ClipboardCheck, Clock, Plus, XCircle } from 'lucide-react';
import { myWorkplaceApi } from '@/lib/api/my-workplace.api';
import { Button } from '@/components/ui/Button';

export function MyWorkplaceRequestsPanel({ workspaceId }: { workspaceId: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  // Workforce request composer
  const [composeOpen, setComposeOpen] = useState(false);
  const [reqType, setReqType] = useState<'WORK_FROM_HOME' | 'ON_DUTY' | 'OVERTIME' | 'ATTENDANCE_REGULARIZATION' | 'SHIFT_CHANGE'>('WORK_FROM_HOME');
  const [targetDate, setTargetDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [title, setTitle] = useState('');
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await myWorkplaceApi.getRequests(workspaceId, {
        source: sourceFilter,
        status: statusFilter,
      });
      setData(res);
    } catch (e: any) {
      setError(e?.message || 'Unable to load request center.');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, sourceFilter, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmitWorkforce = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await myWorkplaceApi.submitWorkforceRequest(workspaceId, {
        requestType: reqType,
        targetDate,
        title: title.trim() || `${reqType.replace(/_/g, ' ')} Request`,
        reason: reason.trim() || undefined,
      });
      setTitle('');
      setReason('');
      setComposeOpen(false);
      setNotice('Request submitted into approval workflow.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to submit request.');
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async (item: any) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (item.source === 'LEAVE') {
        await myWorkplaceApi.cancelLeave(workspaceId, item.id, 'Withdrawn by requester');
      } else {
        await myWorkplaceApi.withdrawWorkforceRequest(workspaceId, item.id, 'Withdrawn by requester');
      }
      setNotice('Request withdrawn.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to withdraw request.');
    } finally {
      setBusy(false);
    }
  };

  const counts = data?.counts || { total: 0, pending: 0, approved: 0, rejected: 0, awaitingMyApprovalCount: 0 };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <ClipboardCheck className="h-4 w-4 text-primary" />
            Unified Request & Approval Center
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Track status, workflow stages, and history across your authorized leave, attendance, expense, profile, and support requests.
          </p>
        </div>
        {data?.canSubmit?.workforceRequest && (
          <Button type="button" size="sm" onClick={() => setComposeOpen((prev) => !prev)}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            New Workforce Request
          </Button>
        )}
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-600">
          {error}
        </div>
      )}

      {/* Metrics Row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-3">
          <div className="text-[11px] text-muted-foreground">Total Requests</div>
          <div className="mt-1 text-lg font-bold text-foreground">{counts.total}</div>
        </div>
        <div className="rounded-xl border border-border bg-card p-3">
          <div className="text-[11px] text-muted-foreground">In Review / Pending</div>
          <div className="mt-1 text-lg font-bold text-amber-600 dark:text-amber-400">{counts.pending}</div>
        </div>
        <div className="rounded-xl border border-border bg-card p-3">
          <div className="text-[11px] text-muted-foreground">Approved / Resolved</div>
          <div className="mt-1 text-lg font-bold text-emerald-600 dark:text-emerald-400">{counts.approved}</div>
        </div>
        <div className="rounded-xl border border-border bg-card p-3">
          <div className="text-[11px] text-muted-foreground">Rejected / Cancelled</div>
          <div className="mt-1 text-lg font-bold text-muted-foreground">{counts.rejected}</div>
        </div>
      </div>

      {/* Inline Composer */}
      {composeOpen && (
        <form onSubmit={handleSubmitWorkforce} className="rounded-2xl border border-border bg-card p-4 space-y-3">
          <h4 className="text-xs font-semibold text-foreground">Submit Workforce Request</h4>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="mw-req-type" className="block text-xs font-medium text-foreground">Type</label>
              <select
                id="mw-req-type"
                value={reqType}
                onChange={(e) => setReqType(e.target.value as any)}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              >
                <option value="WORK_FROM_HOME">Work From Home (WFH)</option>
                <option value="ON_DUTY">On-Duty / Field Visit</option>
                <option value="OVERTIME">Overtime Claim</option>
                <option value="ATTENDANCE_REGULARIZATION">Attendance Regularization</option>
                <option value="SHIFT_CHANGE">Shift Change</option>
              </select>
            </div>
            <div>
              <label htmlFor="mw-req-date" className="block text-xs font-medium text-foreground">Target Date</label>
              <input
                id="mw-req-date"
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="mw-req-title" className="block text-xs font-medium text-foreground">Summary Title</label>
              <input
                id="mw-req-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Client site visit"
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="mw-req-reason" className="block text-xs font-medium text-foreground">Reason</label>
              <textarea
                id="mw-req-reason"
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setComposeOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={busy}>
              Submit Request
            </Button>
          </div>
        </form>
      )}

      {/* Pending Approvals Waiting On Actor (for Project Managers / Approvers) */}
      {Array.isArray(data?.pendingApprovals) && data.pendingApprovals.length > 0 && (
        <section className="rounded-2xl border border-primary/25 bg-primary/5 p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-foreground">
              Waiting on Your Approval ({data.pendingApprovals.length})
            </h4>
            <Link href="/approvals" className="text-xs font-medium text-primary hover:underline">
              Open Approval Inbox
            </Link>
          </div>
          <div className="space-y-1.5">
            {data.pendingApprovals.slice(0, 5).map((app: any) => (
              <div key={app.id} className="flex items-center justify-between rounded-lg bg-background px-3 py-2 text-xs">
                <div>
                  <span className="font-medium text-foreground">{app.title}</span>
                  <span className="ml-2 text-muted-foreground">
                    Requested by {app.requestedBy?.displayName || 'Team Member'}
                  </span>
                </div>
                <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  {app.status}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Filter by request source"
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
        >
          <option value="ALL">All Categories</option>
          <option value="LEAVE">Leave Applications</option>
          <option value="ATTENDANCE_CORRECTION">Attendance Corrections</option>
          <option value="WORKFORCE_REQUEST">Workforce (WFH / OD / OT)</option>
          <option value="PROFILE_CORRECTION">Profile Corrections</option>
          <option value="EXPENSE">Expense Claims</option>
          <option value="DOCUMENT_REQUEST">Document / Letter Requests</option>
          <option value="HELPDESK">HR Helpdesk</option>
          <option value="APPROVAL">Workflow Approvals</option>
        </select>
        <select
          aria-label="Filter by request status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
        >
          <option value="ALL">All Statuses</option>
          <option value="PENDING">Pending</option>
          <option value="IN_REVIEW">In Review</option>
          <option value="APPROVED">Approved</option>
          <option value="REJECTED">Rejected</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
      </div>

      {/* Unified Timeline List */}
      {loading ? (
        <div className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">Loading requests...</div>
      ) : !data?.items?.length ? (
        <div className="rounded-2xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">
          No requests found matching the active filter.
        </div>
      ) : (
        <div className="space-y-2.5">
          {data.items.map((item: any) => (
            <div key={`${item.source}-${item.id}`} className="rounded-2xl border border-border bg-card p-4 space-y-2">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {item.category}
                    </span>
                    <span className="text-xs font-semibold text-foreground">{item.title}</span>
                  </div>
                  {item.reason && <p className="mt-1 text-xs text-muted-foreground">{item.reason}</p>}
                  {item.reviewComment && (
                    <p className="mt-1 text-xs text-foreground">
                      Reviewer Note: <span className="text-muted-foreground">{item.reviewComment}</span>
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="rounded-md bg-muted px-2.5 py-1 text-[11px] font-semibold text-foreground">
                    {item.status}
                  </span>
                  {item.canWithdraw && item.status === 'PENDING' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void handleWithdraw(item)}
                    >
                      Withdraw
                    </Button>
                  )}
                </div>
              </div>

              {Array.isArray(item.approvalStages) && item.approvalStages.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-border/60">
                  {item.approvalStages.map((s: any, idx: number) => (
                    <span
                      key={`${item.id}-st-${idx}`}
                      className="inline-flex items-center gap-1 rounded-md bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground"
                    >
                      {s.status === 'APPROVED' ? (
                        <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                      ) : s.status === 'REJECTED' ? (
                        <XCircle className="h-3 w-3 text-rose-500" />
                      ) : (
                        <Clock className="h-3 w-3 text-amber-500" />
                      )}
                      {s.name || `Stage ${idx + 1}`}: {s.status}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
