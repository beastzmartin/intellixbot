'use client';

import React, { useEffect, useState } from 'react';
import { Check, X, MessageSquare, ArrowUpRight, AlertTriangle, Plus, Send, RotateCcw } from 'lucide-react';
import { hrApi, type UnifiedApprovalItem } from '@/lib/api/hr.api';
import { TIMEZONE_NOT_LOADED, useAttendanceTimezone } from '@/lib/attendance/useAttendanceTimezone';
import { wallTimeToUtcIso } from '@/lib/attendance/wallTime';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { BeforeAfterComparisonCard } from './BeforeAfterComparisonCard';

export interface UnifiedApprovalCenterPanelProps {
  workspaceId: string;
  canApprove: boolean;
  canCreate: boolean;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

const TABS = [
  { key: 'ALL', label: 'All Visible' },
  { key: 'AWAITING_MY_APPROVAL', label: 'Pending Review' },
  { key: 'SUBMITTED_BY_ME', label: 'My Requests' },
  { key: 'CHANGES_REQUESTED', label: 'Changes Requested' },
  { key: 'OVERDUE', label: 'Overdue SLA' },
  { key: 'ESCALATED', label: 'Escalated' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
] as const;

export function UnifiedApprovalCenterPanel({
  workspaceId,
  canApprove,
  canCreate,
  onSuccess,
  onError,
}: UnifiedApprovalCenterPanelProps) {
  const timezone = useAttendanceTimezone(workspaceId);
  const [tab, setTab] = useState<string>('ALL');
  const [requestType, setRequestType] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<UnifiedApprovalItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [decisionNote, setDecisionNote] = useState('');
  const [commentText, setCommentText] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  // Dispute Modal
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeForm, setDisputeForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    disputeCategory: 'WRONG_TIMESTAMP',
    requestedCheckInAt: '',
    requestedCheckOutAt: '',
    reason: '',
    evidenceUrl: '',
  });

  const loadQueue = async () => {
    setLoading(true);
    try {
      const res = await hrApi.listUnifiedApprovals(workspaceId, { tab, requestType, search: search || undefined });
      setItems(res.items || []);
    } catch (err: any) {
      setItems([]);
      onError(err?.message || 'Unable to load approval queue.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setDetailId(null);
    setDetailData(null);
    setItems([]);
  }, [workspaceId]);

  useEffect(() => {
    loadQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, tab, requestType]);

  const openDetail = async (item: UnifiedApprovalItem) => {
    setDetailId(item.id);
    setDecisionNote('');
    setCommentText('');
    if (item.entityKind === 'VERIFICATION_REVIEW') {
      setDetailData({
        entityKind: 'VERIFICATION_REVIEW',
        request: item,
        comments: [],
        staleState: { isStale: false },
        actionsAllowed: { canApprove: item.canAct && canApprove, canReject: item.canAct && canApprove, canRequestChanges: item.canAct && canApprove },
      });
      return;
    }
    setDetailLoading(true);
    try {
      const res = await hrApi.getUnifiedApprovalDetail(workspaceId, item.id);
      setDetailData(res);
    } catch (err: any) {
      onError(err?.message || 'Unable to inspect approval details.');
      setDetailId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleDecision = async (decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES') => {
    if (!detailId) return;
    if (decision !== 'APPROVE' && !decisionNote.trim()) {
      onError('Enter a reason or clarification instruction before submitting.');
      return;
    }
    setBusyAction(true);
    try {
      await hrApi.decideUnifiedApproval(workspaceId, detailId, {
        decision,
        comment: decisionNote.trim() || undefined,
        entityKind: detailData?.entityKind || 'WORKFORCE_REQUEST',
      });
      onSuccess(`Decision "${decision}" recorded.`);
      setDetailId(null);
      await loadQueue();
    } catch (err: any) {
      onError(err?.message || 'Decision failed.');
      await loadQueue();
      if (detailData?.entityKind !== 'VERIFICATION_REVIEW') {
        await hrApi.getUnifiedApprovalDetail(workspaceId, detailId).then(setDetailData).catch(() => setDetailId(null));
      } else {
        setDetailId(null);
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleResubmit = async () => {
    if (!detailId) return;
    setBusyAction(true);
    try {
      await hrApi.resubmitUnifiedApproval(workspaceId, detailId, {
        remarks: decisionNote.trim() || undefined,
      });
      onSuccess('Request updated and resubmitted for approval.');
      setDetailId(null);
      await loadQueue();
    } catch (err: any) {
      onError(err?.message || 'Resubmission failed.');
      await loadQueue();
    } finally {
      setBusyAction(false);
    }
  };

  const handleAddComment = async () => {
    if (!detailId || !commentText.trim()) return;
    setBusyAction(true);
    try {
      await hrApi.addUnifiedApprovalComment(workspaceId, detailId, { comment: commentText.trim() });
      setCommentText('');
      const refreshed = await hrApi.getUnifiedApprovalDetail(workspaceId, detailId);
      setDetailData(refreshed);
    } catch (err: any) {
      onError(err?.message || 'Comment failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSubmitDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disputeForm.reason.trim()) {
      onError('Describe the attendance discrepancy or dispute.');
      return;
    }
    if (!timezone) {
      onError(TIMEZONE_NOT_LOADED);
      return;
    }
    const requestedCheckInAt = wallTimeToUtcIso(disputeForm.date, disputeForm.requestedCheckInAt, timezone);
    const requestedCheckOutAt = wallTimeToUtcIso(disputeForm.date, disputeForm.requestedCheckOutAt, timezone, requestedCheckInAt);
    setBusyAction(true);
    try {
      await hrApi.submitAttendanceDispute(workspaceId, {
        date: disputeForm.date,
        disputeCategory: disputeForm.disputeCategory,
        requestedCheckInAt,
        requestedCheckOutAt,
        reason: disputeForm.reason.trim(),
        evidenceUrls: disputeForm.evidenceUrl.trim() ? [disputeForm.evidenceUrl.trim()] : [],
      });
      onSuccess('Attendance dispute filed with comparison snapshot.');
      setDisputeOpen(false);
      setDisputeForm((p) => ({ ...p, reason: '', evidenceUrl: '' }));
      await loadQueue();
    } catch (err: any) {
      onError(err?.message || 'Unable to submit dispute.');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Unified Attendance Approval Center</CardTitle>
              <CardDescription>
                Review regularizations, manual entries, bulk jobs, CSV/XLSX imports, overtime, shift swaps, disputes &amp; verification alerts.
              </CardDescription>
            </div>
            {canCreate && (
              <Button type="button" size="sm" variant="outline" onClick={() => setDisputeOpen(true)}>
                <Plus className="h-3.5 w-3.5 mr-1.5" />
                Raise Attendance Dispute
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-3">
          <div className="flex gap-1.5 overflow-x-auto pb-1 border-b border-border">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`shrink-0 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  tab === t.key ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-2 items-center">
            <Input
              placeholder="Search employee name, code, or reason..."
              className="max-w-xs h-9 text-xs"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              aria-label="Filter request type"
              value={requestType}
              onChange={(e) => setRequestType(e.target.value)}
              className="h-9 rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="ALL">All Types</option>
              <option value="ATTENDANCE_REGULARIZATION">Regularization</option>
              <option value="ATTENDANCE_MANUAL">Manual Attendance</option>
              <option value="ATTENDANCE_BULK_ADJUSTMENT">Bulk Adjustment</option>
              <option value="ATTENDANCE_IMPORT_BATCH">Import Batch</option>
              <option value="ATTENDANCE_DISPUTE">Employee Dispute</option>
              <option value="ATTENDANCE_MISSING_PUNCH">Missing Punch Fix</option>
              <option value="OVERTIME">Overtime / Comp-Off</option>
              <option value="WORK_FROM_HOME">WFH / Remote</option>
              <option value="ON_DUTY">On Duty</option>
              <option value="SHIFT_EXCHANGE">Shift Exchange / Claim</option>
              <option value="VERIFICATION_REVIEW">Verification Exception</option>
            </select>
            <Button type="button" size="sm" variant="outline" onClick={loadQueue}>
              Apply
            </Button>
          </div>

          <div
            className="divide-y divide-border rounded-lg border border-border"
            style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 340px' }}
          >
            {loading ? (
              <p className="py-8 text-center text-xs text-muted-foreground">Loading unified approval items...</p>
            ) : items.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">No requests match this filter.</p>
            ) : (
              items.map((item) => (
                <div
                  key={`${item.entityKind}-${item.id}`}
                  className="p-3 flex flex-wrap items-center justify-between gap-3 hover:bg-muted/20 text-xs"
                >
                  <div className="space-y-1 min-w-[240px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-foreground">{item.title}</span>
                      <Badge variant={item.status === 'APPROVED' ? 'secondary' : item.status === 'REJECTED' ? 'destructive' : 'outline'}>
                        {item.status}
                      </Badge>
                      <Badge variant="outline">{item.requestType.replace(/_/g, ' ')}</Badge>
                      {item.isOverdue && <Badge variant="destructive">SLA Overdue</Badge>}
                      {item.escalationCount > 0 && <Badge variant="secondary">Escalated ×{item.escalationCount}</Badge>}
                    </div>
                    <p className="text-muted-foreground">
                      {item.employee?.fullName} ({item.employee?.employeeCode}) ·{' '}
                      <span className="tabular-nums">{item.targetDate || 'No date'}</span> · {item.reason || 'No note'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => openDetail(item)}>
                      Inspect &amp; Decide
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        variant="side"
        title="Approval Comparison & Discussion"
        description="Inspect policy thresholds, stale status, and before/after calculation diff."
      >
        {detailLoading ? (
          <p className="text-xs text-muted-foreground py-8 text-center">Loading detail snapshot...</p>
        ) : detailData ? (
          <div className="space-y-4 text-xs">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-sm">{detailData.request?.title}</span>
                <Badge variant="outline">{detailData.request?.status}</Badge>
              </div>
              <p className="text-muted-foreground">{detailData.request?.reason}</p>
            </div>

            {detailData.actionsAllowed?.selfApprovalBlocked && (
              <div className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                <span>Self-approval blocked: a separate reviewer must authorize this adjustment.</span>
              </div>
            )}

            <BeforeAfterComparisonCard
              before={detailData.comparison?.livePreview?.diff?.before || detailData.comparison?.savedBefore}
              after={detailData.comparison?.livePreview?.diff?.after || detailData.comparison?.savedAfter}
              deltas={detailData.comparison?.livePreview?.diff?.deltas}
              period={detailData.comparison?.livePreview?.period}
              isStale={detailData.staleState?.isStale}
            />

            <div className="space-y-2 border-t border-border pt-3">
              <label htmlFor="dec-note" className="block font-medium">Decision Reason / Clarification</label>
              <Input
                id="dec-note"
                placeholder="Comment, rejection reason, or requested evidence..."
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                {detailData.actionsAllowed?.canApprove && (
                  <Button type="button" size="sm" disabled={busyAction} onClick={() => handleDecision('APPROVE')}>
                    <Check className="h-3.5 w-3.5 mr-1" /> Approve
                  </Button>
                )}
                {detailData.actionsAllowed?.canRequestChanges && (
                  <Button type="button" size="sm" variant="outline" disabled={busyAction} onClick={() => handleDecision('REQUEST_CHANGES')}>
                    <MessageSquare className="h-3.5 w-3.5 mr-1" /> Request Changes
                  </Button>
                )}
                {detailData.actionsAllowed?.canReject && (
                  <Button type="button" size="sm" variant="destructive" disabled={busyAction} onClick={() => handleDecision('REJECT')}>
                    <X className="h-3.5 w-3.5 mr-1" /> Reject
                  </Button>
                )}
                {detailData.actionsAllowed?.canResubmit && (
                  <Button type="button" size="sm" disabled={busyAction} onClick={handleResubmit}>
                    <RotateCcw className="h-3.5 w-3.5 mr-1" /> Resubmit Updated Request
                  </Button>
                )}
                {detailData.actionsAllowed?.canDelegate && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busyAction}
                    onClick={async () => {
                      if (!detailId) return;
                      await hrApi.escalateUnifiedApproval(workspaceId, detailId, decisionNote || 'Escalated for review');
                      onSuccess('Escalated request.');
                      await loadQueue();
                    }}
                  >
                    <ArrowUpRight className="h-3.5 w-3.5 mr-1" /> Escalate
                  </Button>
                )}
              </div>
            </div>

            {detailData.entityKind !== 'VERIFICATION_REVIEW' && (
              <div className="space-y-2 border-t border-border pt-3">
                <span className="font-medium block">Clarification Thread ({detailData.comments?.length || 0})</span>
                <div className="max-h-40 overflow-y-auto space-y-2">
                  {(detailData.comments || []).map((c: any) => (
                    <div key={c.id} className="rounded border border-border bg-muted/20 p-2">
                      <div className="flex justify-between text-[11px] text-muted-foreground">
                        <span className="font-medium text-foreground">{c.author?.displayName || 'Participant'}</span>
                        <span>{new Date(c.createdAt).toLocaleString()}</span>
                      </div>
                      <p className="mt-1">{c.content}</p>
                    </div>
                  ))}
                </div>
                <div className="flex gap-2">
                  <Input
                    placeholder="Reply or ask for clarification..."
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                  />
                  <Button type="button" size="sm" variant="outline" disabled={busyAction || !commentText.trim()} onClick={handleAddComment}>
                    <Send className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={disputeOpen}
        onClose={() => setDisputeOpen(false)}
        title="Raise Attendance Dispute"
        description="Submit a timestamp, shift, leave, verification, or payable-unit dispute with full evidence."
      >
        <form onSubmit={handleSubmitDispute} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="dsp-date" className="block font-medium mb-1">Attendance Date</label>
              <Input
                id="dsp-date"
                type="date"
                required
                value={disputeForm.date}
                onChange={(e) => setDisputeForm((p) => ({ ...p, date: e.target.value }))}
              />
            </div>
            <div>
              <label htmlFor="dsp-cat" className="block font-medium mb-1">Dispute Category</label>
              <select
                id="dsp-cat"
                value={disputeForm.disputeCategory}
                onChange={(e) => setDisputeForm((p) => ({ ...p, disputeCategory: e.target.value }))}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="WRONG_TIMESTAMP">Wrong Timestamp / Reader Lag</option>
                <option value="MISSING_PUNCH">Missing Check-In / Check-Out</option>
                <option value="SHIFT_MISMATCH">Wrong Shift Assigned</option>
                <option value="LEAVE_OVERLAP">Leave / Holiday Overlap</option>
                <option value="POLICY_CALCULATION">Policy Calculation Dispute</option>
                <option value="VERIFICATION_APPEAL">Verification Exception Appeal</option>
                <option value="PAYROLL_PAYABLE">Payable Units / Overtime</option>
              </select>
            </div>
            <div>
              <label htmlFor="dsp-in" className="block font-medium mb-1">Correct check-in{timezone ? ` (${timezone})` : ''}</label>
              <Input
                id="dsp-in"
                type="time"
                value={disputeForm.requestedCheckInAt}
                onChange={(e) => setDisputeForm((p) => ({ ...p, requestedCheckInAt: e.target.value }))}
              />
            </div>
            <div>
              <label htmlFor="dsp-out" className="block font-medium mb-1">Correct check-out{timezone ? ` (${timezone})` : ''}</label>
              <Input
                id="dsp-out"
                type="time"
                value={disputeForm.requestedCheckOutAt}
                onChange={(e) => setDisputeForm((p) => ({ ...p, requestedCheckOutAt: e.target.value }))}
              />
            </div>
          </div>
          <div>
            <label htmlFor="dsp-reason" className="block font-medium mb-1">Explanation &amp; Context</label>
            <Input
              id="dsp-reason"
              required
              placeholder="Explain discrepancy and exact hours worked..."
              value={disputeForm.reason}
              onChange={(e) => setDisputeForm((p) => ({ ...p, reason: e.target.value }))}
            />
          </div>
          <div>
            <label htmlFor="dsp-proof" className="block font-medium mb-1">Supporting Proof URL (Optional)</label>
            <Input
              id="dsp-proof"
              placeholder="https://..."
              value={disputeForm.evidenceUrl}
              onChange={(e) => setDisputeForm((p) => ({ ...p, evidenceUrl: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDisputeOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busyAction}>{busyAction ? 'Submitting...' : 'Submit Dispute'}</Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
