'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  CheckSquare,
  Search,
  CheckCircle2,
  AlertTriangle,
  FileCheck,
  Sliders,
  Paperclip,
  RefreshCw,
  Download,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { tasksApi } from '@/lib/api/tasks.api';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';

export default function ChecklistsReviewPage() {
  const router = useRouter();
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();

  const [loading, setLoading] = useState(true);
  const [showPage, setShowPage] = useState(true);
  const [policy, setPolicy] = useState<any>(null);
  const [items, setItems] = useState<any[]>([]);

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  const [reviewItem, setReviewItem] = useState<any>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [submittingDecision, setSubmittingDecision] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<{ url: string; mime: string; name: string } | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl?.url) URL.revokeObjectURL(previewUrl.url);
    };
  }, [previewUrl]);

  const handleOpenOrDownloadProofAttachment = async (att: any, inlinePreview = true) => {
    if (!att?.attachmentId) return;
    try {
      const { blob, contentType } = await tasksApi.downloadTaskAttachmentBlob(
        att.attachmentId,
        inlinePreview,
      );
      const url = URL.createObjectURL(blob);
      if (
        inlinePreview &&
        (contentType.startsWith('image/') ||
          contentType.startsWith('video/') ||
          contentType.startsWith('audio/'))
      ) {
        if (previewUrl?.url) URL.revokeObjectURL(previewUrl.url);
        setPreviewUrl({ url, mime: contentType, name: att.fileName || 'proof-media' });
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = att.fileName || 'checklist-proof';
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch {
      setReviewError('Unable to load attachment preview.');
    }
  };

  const loadQueue = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      setLoading(true);
      const res = await tasksApi.getChecklistReviewQueue(activeWorkspaceId, {
        status: statusFilter,
        search: search || undefined,
      });
      setShowPage(res.showPage);
      setPolicy(res.policy);
      setItems(res.items || []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch, statusFilter, search]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onChanged = () => loadQueue();
    window.addEventListener('task:created', onChanged);
    window.addEventListener('task:updated', onChanged);
    return () => {
      window.removeEventListener('task:created', onChanged);
      window.removeEventListener('task:updated', onChanged);
    };
  }, [loadQueue]);

  useRealtimeChannel(activeWorkspaceId ? `workspace:${activeWorkspaceId}` : null, {
    'checklist.updated': () => loadQueue(),
    'checklist.review.decision': () => loadQueue(),
    'task.updated': () => loadQueue(),
    'task.created': () => loadQueue(),
  });

  const handleReviewDecision = async (decision: 'APPROVE' | 'REQUEST_CHANGES') => {
    if (!reviewItem) return;
    if (decision === 'REQUEST_CHANGES' && !decisionNote.trim()) {
      setReviewError('Please enter clear revision instructions when requesting changes.');
      return;
    }
    try {
      setSubmittingDecision(true);
      setReviewError(null);
      await tasksApi.reviewChecklistItem(reviewItem.id, {
        decision,
        comment: decision === 'APPROVE' ? decisionNote.trim() || undefined : undefined,
        rejectionReason: decision === 'REQUEST_CHANGES' ? decisionNote.trim() : undefined,
      });
      setReviewItem(null);
      setDecisionNote('');
      await loadQueue();
    } catch (err: any) {
      setReviewError(err?.message || 'Review decision failed');
    } finally {
      setSubmittingDecision(false);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-5">
        <div>
          <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center gap-2.5">
            <CheckSquare className="w-6 h-6 text-primary" />
            <span>Checklists & Proof Reviews</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Review submitted checklist item proofs, approve individual checks, or request revisions with full audit history.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadQueue} className="text-xs gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => router.push('/settings/tasks?tab=checklists')}
            className="text-xs gap-1.5"
          >
            <Sliders className="w-3.5 h-3.5" /> Checklist Settings
          </Button>
        </div>
      </div>

      {!showPage ? (
        <div className="p-8 rounded-2xl border border-dashed border-border bg-card text-center space-y-3">
          <AlertTriangle className="w-7 h-7 mx-auto text-amber-500" />
          <h2 className="text-sm font-bold text-foreground">Checklists Page Is Hidden by Workspace Policy</h2>
          <p className="text-xs text-muted-foreground max-w-md mx-auto">
            Your workspace administrator turned off &ldquo;Show the page&rdquo; in Tasks Settings &rarr; Checklists. Existing proof submissions remain safely preserved.
          </p>
          <Button size="sm" onClick={() => router.push('/settings/tasks?tab=checklists')}>
            Manage in Tasks Settings
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'ALL', label: 'All Checks' },
                { id: 'SUBMITTED_FOR_REVIEW', label: 'Awaiting Review' },
                { id: 'CHANGES_REQUESTED', label: 'Changes Requested' },
                { id: 'APPROVED', label: 'Approved' },
                { id: 'PENDING', label: 'Pending' },
              ].map((st) => (
                <button
                  key={st.id}
                  onClick={() => setStatusFilter(st.id)}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                    statusFilter === st.id
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search checklist items..."
                className="pl-8 h-8 text-xs"
              />
            </div>
          </div>

          {policy && (
            <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground">
              <Badge variant="outline">Auto-complete: {policy.autoCompleteMode}</Badge>
              <Badge variant="outline">
                Block while open: {policy.blockCompletionWhileOpen ? 'On' : 'Off'}
              </Badge>
              <Badge variant="outline">
                Approve each check: {policy.requireApprovalEachItem ? 'Required' : 'Optional'}
              </Badge>
              <Badge variant="outline">
                Proof required: {policy.requireProof ? 'Mandatory' : 'Per Item'}
              </Badge>
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-xs text-muted-foreground">Loading checklist queue...</div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-border rounded-2xl bg-card text-xs text-muted-foreground">
              <FileCheck className="w-7 h-7 mx-auto mb-2 opacity-60" />
              No checklist items matching the current filter.
            </div>
          ) : (
            <div className="space-y-2.5">
              {items.map((item) => {
                const task = item.checklist?.task;
                const latestSub = item.submissions?.[0];
                return (
                  <div
                    key={item.id}
                    className="p-4 rounded-2xl border border-border bg-card flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-primary">
                          {task?.taskKey || 'TASK'}
                        </span>
                        <span className="text-sm font-bold text-foreground">{item.title}</span>
                        <Badge
                          variant={
                            item.approvalStatus === 'APPROVED'
                              ? 'success'
                              : item.approvalStatus === 'SUBMITTED_FOR_REVIEW'
                                ? 'warning'
                                : item.approvalStatus === 'CHANGES_REQUESTED'
                                  ? 'destructive'
                                  : 'secondary'
                          }
                          className="text-[10px]"
                        >
                          {item.approvalStatus}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Task: {task?.title}
                        {task?.project ? ` • Project: ${task.project.name}` : ''}
                      </p>
                      {latestSub && (
                        <div className="text-[11px] bg-muted/40 p-2 rounded-lg border border-border/60 space-y-1">
                          <span className="font-semibold">
                            Latest Proof (v{latestSub.version}) by{' '}
                            {latestSub.submittedBy?.displayName || 'Member'}:
                          </span>
                          {latestSub.comment && <p className="text-foreground">{latestSub.comment}</p>}
                          {latestSub.attachments?.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {latestSub.attachments.map((att: any, i: number) => (
                                <button
                                  key={att.attachmentId || i}
                                  type="button"
                                  onClick={() => void handleOpenOrDownloadProofAttachment(att, true)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border border-border bg-background text-foreground hover:bg-muted"
                                >
                                  {att.attachmentId ? (
                                    <Download className="w-2.5 h-2.5 text-primary" />
                                  ) : (
                                    <Paperclip className="w-2.5 h-2.5" />
                                  )}
                                  <span>{att.fileName}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => router.push(`/tasks/${task?.id}`)}
                        className="text-xs"
                      >
                        Open Task
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => {
                          setReviewItem(item);
                          setDecisionNote('');
                          setReviewError(null);
                        }}
                        className="text-xs gap-1.5"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Review
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Checklist Item Review Dialog */}
      <Dialog open={Boolean(reviewItem)} onOpenChange={(o) => !o && setReviewItem(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Review Checklist Item</DialogTitle>
          </DialogHeader>
          {reviewItem && (
            <div className="space-y-3 text-xs">
              <p className="font-bold text-foreground">{reviewItem.title}</p>
              {reviewItem.submissions?.[0]?.attachments?.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {reviewItem.submissions[0].attachments.map((att: any, idx: number) => (
                    <button
                      key={att.attachmentId || idx}
                      type="button"
                      onClick={() => void handleOpenOrDownloadProofAttachment(att, true)}
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-muted px-2 py-1 text-[11px] hover:bg-surface-hover"
                    >
                      <Download className="h-3 w-3 text-primary" />
                      <span>Preview / Download: {att.fileName}</span>
                    </button>
                  ))}
                </div>
              )}
              {previewUrl && (
                <div className="rounded-xl border border-border bg-muted/20 p-2 space-y-1.5">
                  <p className="text-[11px] font-medium truncate">{previewUrl.name}</p>
                  {previewUrl.mime.startsWith('image/') ? (
                    <img src={previewUrl.url} alt={previewUrl.name} className="max-h-44 rounded object-contain" />
                  ) : previewUrl.mime.startsWith('video/') ? (
                    <video controls src={previewUrl.url} className="max-h-44 w-full rounded" />
                  ) : previewUrl.mime.startsWith('audio/') ? (
                    <audio controls src={previewUrl.url} className="h-8 w-full" />
                  ) : null}
                </div>
              )}
              {reviewError && (
                <div className="p-2.5 rounded-lg bg-rose-500/10 text-rose-500 border border-rose-500/30">
                  {reviewError}
                </div>
              )}
              <div>
                <label className="font-semibold block mb-1">
                  Review Note / Revision Reason (mandatory for Request Changes)
                </label>
                <textarea
                  rows={3}
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-border bg-input text-foreground text-xs"
                  placeholder="Enter approval comment or what changes are needed..."
                />
              </div>
              <DialogFooter>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={submittingDecision}
                  onClick={() => handleReviewDecision('REQUEST_CHANGES')}
                >
                  Request Changes
                </Button>
                <Button
                  size="sm"
                  disabled={submittingDecision}
                  onClick={() => handleReviewDecision('APPROVE')}
                >
                  Approve Check
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
