'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { ShieldAlert, Check, X, HelpCircle, Eye, Send } from 'lucide-react';
import { hrApi, AttendanceVerificationReviewItem } from '@/lib/api/hr.api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';

export interface VerificationReviewQueueProps {
  workspaceId: string;
  canApprove: boolean;
  onInspectRecord?: (recordId: string) => void;
  onMessage?: (type: 'success' | 'error', text: string) => void;
}

export function VerificationReviewQueue({
  workspaceId,
  canApprove,
  onInspectRecord,
  onMessage,
}: VerificationReviewQueueProps) {
  const [reviews, setReviews] = useState<AttendanceVerificationReviewItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('PENDING');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [commentById, setCommentById] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const list = await hrApi.listVerificationReviews(workspaceId, {
        status: statusFilter === 'ALL' ? undefined : statusFilter,
        queueCategory: categoryFilter === 'ALL' ? undefined : categoryFilter,
      });
      setReviews(Array.isArray(list) ? list : []);
    } catch {
      setReviews([]);
    } finally {
      setLoading(false);
    }
  }, [workspaceId, statusFilter, categoryFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDecision = async (reviewId: string, decision: 'APPROVE' | 'REJECT' | 'REQUEST_MORE_EVIDENCE') => {
    const reason = (commentById[reviewId] || '').trim();
    if (reason.length < 3) {
      onMessage?.('error', 'Audit comment (min 3 characters) is required for every verification decision.');
      return;
    }
    try {
      setBusyId(reviewId);
      await hrApi.decideVerificationReview(workspaceId, reviewId, { decision, reason });
      setCommentById((p) => ({ ...p, [reviewId]: '' }));
      await load();
      onMessage?.('success', `Verification review marked ${decision.toLowerCase()}.`);
    } catch (err: any) {
      onMessage?.('error', err?.message || 'Unable to process verification decision.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAppeal = async (reviewId: string) => {
    const reason = (commentById[reviewId] || '').trim();
    if (reason.length < 5) {
      onMessage?.('error', 'Provide an appeal reason (min 5 characters).');
      return;
    }
    try {
      setBusyId(reviewId);
      await hrApi.appealVerificationReview(workspaceId, reviewId, reason);
      setCommentById((p) => ({ ...p, [reviewId]: '' }));
      await load();
      onMessage?.('success', 'Appeal submitted for HR/manager review.');
    } catch (err: any) {
      onMessage?.('error', err?.message || 'Unable to submit appeal.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <CardTitle className="text-base flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-muted-foreground" />
            <span>Verification Exceptions & Risk Review Queue</span>
          </CardTitle>
          <CardDescription className="text-xs">
            Risk flags never auto-deduct pay. Reviewers inspect factor evidence, GPS spoofing/network checks, or employee appeals here.
          </CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            aria-label="Filter verification queue category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="h-8 rounded-lg border border-border bg-input px-2 text-xs text-foreground"
          >
            <option value="ALL">All Categories</option>
            <option value="FAILED_VERIFICATION">Failed Verification</option>
            <option value="SUSPICIOUS">Suspicious Signals</option>
            <option value="PENDING_OFFLINE">Pending Offline Sync</option>
            <option value="DEVICE_TRUST">Device Trust</option>
            <option value="LOCATION_DISCREPANCY">Location Discrepancy</option>
            <option value="SELFIE_FALLBACK">Selfie Fallback</option>
          </select>
          <select
            aria-label="Filter verification review status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-8 rounded-lg border border-border bg-input px-2 text-xs text-foreground"
          >
            <option value="PENDING">Pending</option>
            <option value="APPEALED">Appealed</option>
            <option value="MORE_EVIDENCE_REQUESTED">More Evidence Requested</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="ALL">All Statuses</option>
          </select>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="p-8 text-center text-xs text-muted-foreground">Loading verification queue...</div>
        ) : reviews.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted-foreground">
            No verification exception items match this filter.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {reviews.map((rev) => (
              <div key={rev.id} className="p-4 space-y-2.5 text-xs hover:bg-muted/20">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">
                      {rev.employee?.fullName || [rev.employee?.firstName, rev.employee?.lastName].filter(Boolean).join(' ') || 'Member'}
                    </span>
                    {rev.employee?.employeeCode && (
                      <span className="font-mono text-[11px] text-muted-foreground">{rev.employee.employeeCode}</span>
                    )}
                    <Badge variant="outline" className="text-[10px]">{rev.queueCategory.replace(/_/g, ' ')}</Badge>
                    <Badge
                      variant={
                        rev.riskLevel === 'CRITICAL' || rev.riskLevel === 'HIGH'
                          ? 'destructive'
                          : rev.riskLevel === 'MEDIUM'
                            ? 'warning'
                            : 'secondary'
                      }
                      className="text-[10px]"
                    >
                      {rev.riskLevel} ({rev.riskScore})
                    </Badge>
                    <Badge
                      variant={rev.status === 'APPROVED' ? 'default' : rev.status === 'REJECTED' ? 'destructive' : 'warning'}
                      className="text-[10px]"
                    >
                      {rev.status}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {String(rev.attendanceRecord?.date || rev.createdAt).slice(0, 10)}
                    </span>
                    {onInspectRecord && (
                      <Button type="button" size="sm" variant="ghost" onClick={() => onInspectRecord(rev.attendanceRecordId)} className="h-7 text-[11px] gap-1">
                        <Eye className="w-3 h-3" /> Timeline
                      </Button>
                    )}
                  </div>
                </div>

                {(rev.riskSignals || rev.reasonCodes || []).length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {(rev.riskSignals || rev.reasonCodes || []).map((rc: any) => (
                      <span key={typeof rc === 'string' ? rc : rc?.code} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                        {typeof rc === 'string' ? rc : rc?.code}
                      </span>
                    ))}
                  </div>
                )}

                {rev.decisionReason && (
                  <p className="text-[11px] text-foreground">Reviewer note: {rev.decisionReason}</p>
                )}
                {rev.appealReason && (
                  <p className="text-[11px] text-muted-foreground">Employee appeal: {rev.appealReason}</p>
                )}

                {(rev.status === 'PENDING' || rev.status === 'APPEALED' || rev.status === 'MORE_EVIDENCE_REQUESTED') && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                    <Input
                      aria-label="Decision comment or appeal explanation"
                      value={commentById[rev.id] || ''}
                      onChange={(e) => setCommentById((p) => ({ ...p, [rev.id]: e.target.value }))}
                      placeholder={canApprove ? 'Mandatory reviewer note...' : 'Explain / appeal reason...'}
                      className="h-8 text-[11px] sm:max-w-xs"
                    />
                    {canApprove ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button type="button" size="sm" loading={busyId === rev.id} onClick={() => void handleDecision(rev.id, 'APPROVE')} className="h-7 text-[11px] gap-1">
                          <Check className="w-3 h-3" /> Approve
                        </Button>
                        <Button type="button" size="sm" variant="outline" loading={busyId === rev.id} onClick={() => void handleDecision(rev.id, 'REQUEST_MORE_EVIDENCE')} className="h-7 text-[11px] gap-1">
                          <HelpCircle className="w-3 h-3" /> Request Evidence
                        </Button>
                        <Button type="button" size="sm" variant="destructive" loading={busyId === rev.id} onClick={() => void handleDecision(rev.id, 'REJECT')} className="h-7 text-[11px] gap-1">
                          <X className="w-3 h-3" /> Reject
                        </Button>
                      </div>
                    ) : (
                      <Button type="button" size="sm" variant="secondary" loading={busyId === rev.id} onClick={() => void handleAppeal(rev.id)} className="h-7 text-[11px] gap-1">
                        <Send className="w-3 h-3" /> Appeal Decision
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
