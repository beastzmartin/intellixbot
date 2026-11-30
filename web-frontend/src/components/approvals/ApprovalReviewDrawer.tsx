'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  X,
  FileCheck2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RotateCcw,
  UserCheck,
  Send,
  ExternalLink,
  MessageSquare,
  History,
  FileText,
  Clock,
  Shield,
  Layers,
  ChevronRight,
  Paperclip,
  Check,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import {
  ApprovalRequest,
  ApprovalDecision,
  ApprovalComment,
  ApprovalAuditLog,
  approvalsApi,
} from '@/lib/api/approvals.api';

interface ApprovalReviewDrawerProps {
  request: ApprovalRequest | null;
  isOpen: boolean;
  onClose: () => void;
  onRefresh: () => void;
  currentUserId?: string;
  isWorkspaceOwner?: boolean;
}

export function ApprovalReviewDrawer({
  request,
  isOpen,
  onClose,
  onRefresh,
  currentUserId,
  isWorkspaceOwner = false,
}: ApprovalReviewDrawerProps) {
  const [activeTab, setActiveTab] = useState<'EVIDENCE' | 'PIPELINE' | 'COMMENTS' | 'AUDIT'>('EVIDENCE');
  const [commentText, setCommentText] = useState('');
  const [isInternalComment, setIsInternalComment] = useState(false);
  const [submittingComment, setSubmittingComment] = useState(false);

  // Decision state
  const [decisionAction, setDecisionAction] = useState<'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'RESUBMIT' | 'WITHDRAW' | null>(null);
  const [feedbackNote, setFeedbackNote] = useState('');
  const [evidenceUpdate, setEvidenceUpdate] = useState('');
  const [isActionSubmitting, setIsActionSubmitting] = useState(false);

  if (!isOpen || !request) return null;

  const isRequester = request.requestedById === currentUserId;
  const isPending = request.status === 'PENDING' || request.status === 'IN_REVIEW';
  const isChangesRequested = request.status === 'CHANGES_REQUESTED';
  const canDecide = isPending && (!isRequester || isWorkspaceOwner || request.workflow?.allowSelfApproval);

  const handleDecisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionAction) return;

    try {
      setIsActionSubmitting(true);
      if (decisionAction === 'APPROVE') {
        await approvalsApi.submitDecision(request.id, {
          decision: 'APPROVE',
          comment: feedbackNote.trim() || undefined,
        });
      } else if (decisionAction === 'REJECT') {
        await approvalsApi.submitDecision(request.id, {
          decision: 'REJECT',
          rejectionReason: feedbackNote.trim() || 'Rejected by approver',
        });
      } else if (decisionAction === 'REQUEST_CHANGES') {
        await approvalsApi.submitDecision(request.id, {
          decision: 'REQUEST_CHANGES',
          revisionInstructions: feedbackNote.trim() || 'Please submit updated evidence.',
        });
      } else if (decisionAction === 'RESUBMIT') {
        await approvalsApi.resubmitRequest(request.id, {
          notes: feedbackNote.trim() || undefined,
          evidenceDescription: evidenceUpdate.trim() || undefined,
        });
      } else if (decisionAction === 'WITHDRAW') {
        await approvalsApi.withdrawRequest(request.id, feedbackNote.trim() || 'Withdrawn by requester');
      }

      setDecisionAction(null);
      setFeedbackNote('');
      setEvidenceUpdate('');
      onRefresh();
      onClose();
    } catch (err: any) {
      alert(err?.message || 'Failed to submit approval action.');
    } finally {
      setIsActionSubmitting(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;

    try {
      setSubmittingComment(true);
      await approvalsApi.addComment(request.id, commentText.trim(), isInternalComment);
      setCommentText('');
      onRefresh();
    } catch (err: any) {
      alert('Failed to add discussion note.');
    } finally {
      setSubmittingComment(false);
    }
  };

  const evidenceUrls: string[] = request.evidenceUrls
    ? typeof request.evidenceUrls === 'string'
      ? JSON.parse(request.evidenceUrls)
      : request.evidenceUrls
    : [];

  return (
    <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex justify-end">
      <div className="bg-card border-l border-border w-full max-w-2xl h-full shadow-2xl flex flex-col text-xs animate-in slide-in-from-right duration-200">
        {/* Header */}
        <div className="p-5 border-b border-border flex items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full border ${
                  request.status === 'APPROVED'
                    ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20'
                    : request.status === 'REJECTED'
                    ? 'bg-rose-500/10 text-rose-600 border-rose-500/20'
                    : request.status === 'CHANGES_REQUESTED'
                    ? 'bg-amber-500/10 text-amber-600 border-amber-500/20'
                    : 'bg-primary/10 text-primary border-primary/20'
                }`}
              >
                {request.status}
              </span>
              <Badge variant="outline" className="text-[10px] uppercase font-mono">
                {request.module}
              </Badge>
              {request.priority && (
                <span className="font-semibold text-muted-foreground">{request.priority}</span>
              )}
            </div>
            <h2 className="text-base font-extrabold text-foreground truncate">
              {request.title || request.task?.title || 'Approval Sign-off'}
            </h2>
            <div className="text-[11px] text-muted-foreground flex items-center gap-2 mt-1">
              <span>Submitted by <strong>{request.requester.displayName}</strong></span>
              <span>•</span>
              <span>Stage {request.currentStage} of {request.totalStages}</span>
              <span>•</span>
              <span>v{request.submissionVersion}</span>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Connected Entity Card */}
        {request.task && (
          <div className="px-5 py-3 bg-muted/30 border-b border-border flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <FileCheck2 className="w-4 h-4 text-primary shrink-0" />
              <div className="truncate">
                <span className="font-mono font-bold text-primary mr-1.5">{request.task.taskKey}:</span>
                <span className="font-semibold text-foreground">{request.task.title}</span>
              </div>
            </div>
            <Link
              href={`/tasks/${request.task.id}`}
              className="text-xs font-semibold text-primary hover:underline flex items-center gap-1 shrink-0 ml-2"
            >
              <span>Inspect Task</span>
              <ExternalLink className="w-3 h-3" />
            </Link>
          </div>
        )}

        {/* Tabs Bar */}
        <div className="flex items-center gap-2 px-5 border-b border-border text-xs bg-card">
          <button
            onClick={() => setActiveTab('EVIDENCE')}
            className={`py-3 font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'EVIDENCE' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Evidence & Details</span>
          </button>
          <button
            onClick={() => setActiveTab('PIPELINE')}
            className={`py-3 font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'PIPELINE' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Approval Pipeline</span>
          </button>
          <button
            onClick={() => setActiveTab('COMMENTS')}
            className={`py-3 font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'COMMENTS' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Discussion ({request.comments?.length ?? 0})</span>
          </button>
          <button
            onClick={() => setActiveTab('AUDIT')}
            className={`py-3 font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === 'AUDIT' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Audit Trail</span>
          </button>
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {activeTab === 'EVIDENCE' && (
            <div className="space-y-4">
              <div>
                <label className="font-semibold text-muted-foreground uppercase text-[10px] tracking-wider block mb-1">
                  Submission Notes
                </label>
                <div className="p-3.5 bg-muted/40 rounded-xl border border-border text-foreground leading-relaxed">
                  {request.notes || 'No submission notes provided.'}
                </div>
              </div>

              {request.evidenceDescription && (
                <div>
                  <label className="font-semibold text-muted-foreground uppercase text-[10px] tracking-wider block mb-1">
                    Completion Evidence Description
                  </label>
                  <div className="p-3.5 bg-muted/40 rounded-xl border border-border text-foreground leading-relaxed">
                    {request.evidenceDescription}
                  </div>
                </div>
              )}

              {/* Supporting URLs / Links */}
              {evidenceUrls.length > 0 && (
                <div>
                  <label className="font-semibold text-muted-foreground uppercase text-[10px] tracking-wider block mb-1">
                    Supporting Links & Screenshots
                  </label>
                  <div className="space-y-1.5">
                    {evidenceUrls.map((url, idx) => (
                      <a
                        key={idx}
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        className="p-2.5 rounded-lg border border-border bg-background hover:bg-muted/40 flex items-center justify-between transition-colors group"
                      >
                        <span className="truncate text-primary font-mono">{url}</span>
                        <ExternalLink className="w-3.5 h-3.5 text-muted-foreground group-hover:text-primary shrink-0 ml-2" />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {/* Revision Instructions if returned */}
              {request.revisionNotes && (
                <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-xl text-amber-700 dark:text-amber-400 space-y-1">
                  <span className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    <span>Revision Instructions from Approver</span>
                  </span>
                  <p className="mt-1 leading-relaxed">{request.revisionNotes}</p>
                </div>
              )}

              {/* Rejection Reason if rejected */}
              {request.rejectionReason && (
                <div className="p-4 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-700 dark:text-rose-400 space-y-1">
                  <span className="font-bold flex items-center gap-1.5">
                    <XCircle className="w-4 h-4" />
                    <span>Rejection Reason</span>
                  </span>
                  <p className="mt-1 leading-relaxed">{request.rejectionReason}</p>
                </div>
              )}
            </div>
          )}

          {activeTab === 'PIPELINE' && (
            <div className="space-y-6">
              <div className="space-y-4">
                {(request.workflowStages || []).map((stage, idx) => {
                  const stageIndex = stage.stageIndex || idx + 1;
                  const isCurrent = request.currentStage === stageIndex && isPending;
                  const isCompleted = request.currentStage > stageIndex || request.status === 'APPROVED';
                  const stageDecision = request.decisions?.find((d) => d.stageIndex === stageIndex);

                  return (
                    <div
                      key={stageIndex}
                      className={`p-4 rounded-xl border transition-all ${
                        isCurrent
                          ? 'border-primary bg-primary/5 ring-1 ring-primary/40'
                          : isCompleted
                          ? 'border-emerald-500/30 bg-emerald-500/5'
                          : 'border-border/70 bg-card'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-5 h-5 rounded-full flex items-center justify-center font-bold text-[10px] ${
                              isCompleted
                                ? 'bg-emerald-600 text-white'
                                : isCurrent
                                ? 'bg-primary text-white'
                                : 'bg-muted text-muted-foreground'
                            }`}
                          >
                            {isCompleted ? <Check className="w-3 h-3" /> : stageIndex}
                          </span>
                          <span className="font-bold text-foreground">{stage.name}</span>
                        </div>
                        <span className="text-[11px] font-semibold text-muted-foreground">
                          {isCompleted
                            ? 'Approved'
                            : isCurrent
                            ? 'In Review'
                            : 'Pending previous stage'}
                        </span>
                      </div>

                      <div className="text-[11px] text-muted-foreground space-y-1">
                        <p>Approver Type: <strong>{stage.approverType}</strong></p>
                        {stageDecision && (
                          <div className="mt-2 p-2.5 rounded-lg bg-background border border-border">
                            <div className="flex items-center justify-between font-semibold text-foreground">
                              <span>Decided by {stageDecision.approver?.displayName || 'Approver'}</span>
                              <span className="text-[10px] text-muted-foreground">
                                {new Date(stageDecision.decidedAt).toLocaleString()}
                              </span>
                            </div>
                            {stageDecision.comment && (
                              <p className="mt-1 text-muted-foreground">{stageDecision.comment}</p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'COMMENTS' && (
            <div className="space-y-4 flex flex-col h-full">
              <div className="space-y-3 flex-1 overflow-y-auto">
                {(!request.comments || request.comments.length === 0) ? (
                  <p className="text-center text-muted-foreground py-6">
                    No discussion notes on this request yet.
                  </p>
                ) : (
                  request.comments.map((comment) => (
                    <div
                      key={comment.id}
                      className={`p-3 rounded-xl border ${
                        comment.isInternalOnly
                          ? 'border-amber-500/30 bg-amber-500/5'
                          : 'border-border bg-background'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <div className="flex items-center gap-1.5 font-semibold text-foreground">
                          <Avatar
                            name={comment.author.displayName}
                            src={comment.author.avatarUrl || undefined}
                            size="sm"
                            className="h-5 w-5"
                          />
                          <span>{comment.author.displayName}</span>
                        </div>
                        <span className="text-[10px] text-muted-foreground">
                          {new Date(comment.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <p className="text-foreground leading-relaxed">{comment.content}</p>
                    </div>
                  ))
                )}
              </div>

              {/* Comment Input */}
              <form onSubmit={handleAddComment} className="pt-2 border-t border-border space-y-2">
                <textarea
                  rows={2}
                  placeholder="Type a review note or discussion comment..."
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  className="w-full bg-background border border-border rounded-lg p-2.5 text-xs outline-none focus:ring-1 focus:ring-primary text-foreground"
                />
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-muted-foreground text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isInternalComment}
                      onChange={(e) => setIsInternalComment(e.target.checked)}
                      className="rounded border-border text-primary"
                    />
                    <span>Internal note (hide from clients)</span>
                  </label>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!commentText.trim() || submittingComment}
                    className="h-7 text-xs gap-1"
                  >
                    <Send className="w-3 h-3" />
                    <span>Send Note</span>
                  </Button>
                </div>
              </form>
            </div>
          )}

          {activeTab === 'AUDIT' && (
            <div className="space-y-3">
              {(!request.auditLogs || request.auditLogs.length === 0) ? (
                <p className="text-center text-muted-foreground py-6">No audit records available.</p>
              ) : (
                request.auditLogs.map((log) => (
                  <div key={log.id} className="p-3 bg-muted/30 border border-border rounded-xl">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-foreground">{log.action}</span>
                      <span className="text-[10px] text-muted-foreground">
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      <span>By {log.actor.displayName}</span>
                      {log.notes && <p className="text-foreground mt-1">{log.notes}</p>}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-border bg-card flex flex-col gap-3">
          {/* Action Modals / Forms */}
          {decisionAction && (
            <form onSubmit={handleDecisionSubmit} className="p-3 bg-muted/40 border border-border rounded-xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-foreground">
                  {decisionAction === 'APPROVE' && 'Confirm Approval'}
                  {decisionAction === 'REJECT' && 'Decline Request with Reason'}
                  {decisionAction === 'REQUEST_CHANGES' && 'Specify Required Changes'}
                  {decisionAction === 'RESUBMIT' && 'Resubmit with Corrections'}
                  {decisionAction === 'WITHDRAW' && 'Withdraw Approval Request'}
                </span>
                <button
                  type="button"
                  onClick={() => setDecisionAction(null)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  ✕
                </button>
              </div>

              {decisionAction === 'RESUBMIT' && (
                <div>
                  <label className="text-muted-foreground font-medium block mb-1">
                    Updated Evidence Description
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Describe how the requested changes were addressed..."
                    value={evidenceUpdate}
                    onChange={(e) => setEvidenceUpdate(e.target.value)}
                    className="w-full bg-background border border-border rounded-lg p-2 text-xs outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
              )}

              <div>
                <label className="text-muted-foreground font-medium block mb-1">
                  {decisionAction === 'REJECT'
                    ? 'Mandatory Rejection Reason'
                    : decisionAction === 'REQUEST_CHANGES'
                    ? 'Mandatory Revision Instructions'
                    : 'Notes / Comments (Optional)'}
                </label>
                <textarea
                  rows={2}
                  required={decisionAction === 'REJECT' || decisionAction === 'REQUEST_CHANGES'}
                  placeholder="Enter comments or instructions..."
                  value={feedbackNote}
                  onChange={(e) => setFeedbackNote(e.target.value)}
                  className="w-full bg-background border border-border rounded-lg p-2 text-xs outline-none focus:ring-1 focus:ring-primary"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDecisionAction(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isActionSubmitting}
                  className={
                    decisionAction === 'APPROVE'
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : decisionAction === 'REJECT'
                      ? 'bg-rose-600 hover:bg-rose-700 text-white'
                      : ''
                  }
                >
                  Confirm {decisionAction}
                </Button>
              </div>
            </form>
          )}

          {/* Buttons Row */}
          {!decisionAction && (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                {isRequester && isPending && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setDecisionAction('WITHDRAW')}
                    className="text-xs text-muted-foreground"
                  >
                    Withdraw
                  </Button>
                )}
                {isRequester && isChangesRequested && (
                  <Button
                    size="sm"
                    onClick={() => setDecisionAction('RESUBMIT')}
                    className="text-xs bg-amber-600 hover:bg-amber-700 text-white gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Resubmit Corrections</span>
                  </Button>
                )}
              </div>

              {canDecide && (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setDecisionAction('REQUEST_CHANGES')}
                    className="text-xs text-amber-600 border-amber-500/30 hover:bg-amber-500/10"
                  >
                    Request Changes
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setDecisionAction('REJECT')}
                    className="text-xs text-rose-600 border-rose-500/30 hover:bg-rose-500/10"
                  >
                    Reject
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setDecisionAction('APPROVE')}
                    className="text-xs bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 font-bold shadow-xs"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Approve</span>
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
