'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Download,
  Paperclip,
  RefreshCw,
  Search,
  Sliders,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { Skeleton } from '@/components/ui/Skeleton';
import { tasksApi } from '@/lib/api/tasks.api';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { humanize } from '@/lib/tasks/task-format';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

const STATUS_FILTERS = [
  { id: 'ALL', label: 'All checks' },
  { id: 'SUBMITTED_FOR_REVIEW', label: 'Awaiting review' },
  { id: 'CHANGES_REQUESTED', label: 'Changes requested' },
  { id: 'APPROVED', label: 'Approved' },
  { id: 'PENDING', label: 'Pending' },
] as const;

export default function ChecklistsReviewPage() {
  const router = useRouter();
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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
    if (!activeWorkspaceId) {
      setItems([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const res = await tasksApi.getChecklistReviewQueue(activeWorkspaceId, {
        status: statusFilter,
        search: search || undefined,
      });
      setShowPage(res.showPage);
      setPolicy(res.policy);
      setItems(res.items || []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load checklist review queue.');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch, statusFilter, search]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onChanged = () => {
      void loadQueue();
    };
    window.addEventListener('task:created', onChanged);
    window.addEventListener('task:updated', onChanged);
    return () => {
      window.removeEventListener('task:created', onChanged);
      window.removeEventListener('task:updated', onChanged);
    };
  }, [loadQueue]);

  useRealtimeChannel(activeWorkspaceId ? `workspace:${activeWorkspaceId}` : null, {
    'checklist.updated': () => {
      void loadQueue();
    },
    'checklist.review.decision': () => {
      void loadQueue();
    },
    'task.updated': () => {
      void loadQueue();
    },
    'task.created': () => {
      void loadQueue();
    },
  });

  const handleReviewDecision = async (decision: 'APPROVE' | 'REQUEST_CHANGES') => {
    if (!reviewItem) return;
    if (decision === 'REQUEST_CHANGES' && !decisionNote.trim()) {
      setReviewError('Enter clear revision instructions when requesting changes.');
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
      setReviewError(err?.message || 'Review decision failed.');
    } finally {
      setSubmittingDecision(false);
    }
  };

  return (
    <div className="max-w-6xl space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-border pb-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2.5">
            <CheckSquare className="h-5 w-5 text-primary-ink" aria-hidden="true" />
            <h1 className="text-xl font-medium tracking-tight text-foreground">
              Checklists &amp; proof reviews
            </h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Review submitted checklist proofs, approve verified checks, or request revisions with audit traceability.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadQueue()}
            disabled={loading}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} aria-hidden="true" />
            Refresh
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => router.push('/settings/tasks?tab=checklists')}
          >
            <Sliders className="h-3.5 w-3.5" aria-hidden="true" />
            Checklist settings
          </Button>
        </div>
      </div>

      {!showPage ? (
        <div className="space-y-3 rounded-xl border border-dashed border-border bg-surface p-10 text-center">
          <AlertTriangle className="mx-auto h-7 w-7 text-warning" aria-hidden="true" />
          <h2 className="text-sm font-medium text-foreground">
            Checklists page is hidden by workspace policy
          </h2>
          <p className="mx-auto max-w-md text-xs text-muted-foreground">
            Your workspace administrator disabled &ldquo;Show the page&rdquo; in Tasks Settings. Existing proof submissions remain safely preserved.
          </p>
          <Button
            type="button"
            size="sm"
            onClick={() => router.push('/settings/tasks?tab=checklists')}
          >
            Manage in Tasks settings
          </Button>
        </div>
      ) : (
        <>
          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => void loadQueue()}>
                Retry
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div role="tablist" aria-label="Checklist approval status" className="flex flex-wrap gap-1.5">
              {STATUS_FILTERS.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === st.id}
                  onClick={() => setStatusFilter(st.id)}
                  className={cn(
                    'rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                    statusFilter === st.id
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-surface text-muted-foreground hover:border-border-strong hover:text-foreground',
                  )}
                >
                  {st.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search checklist items"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search checklist items..."
                className="h-8 w-full rounded-lg border border-input-border bg-input pl-9 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-primary"
              />
            </div>
          </div>

          {policy && (
            <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
              <Badge variant="outline">
                Auto-complete: {humanize(String(policy.autoCompleteMode || 'OFF'))}
              </Badge>
              <Badge variant="outline">
                Block while open: {policy.blockCompletionWhileOpen ? 'On' : 'Off'}
              </Badge>
              <Badge variant="outline">
                Approve each check: {policy.requireApprovalEachItem ? 'Required' : 'Optional'}
              </Badge>
              <Badge variant="outline">
                Proof: {policy.requireProof ? 'Mandatory' : 'Per item'}
              </Badge>
            </div>
          )}

          {loading ? (
            <div className="space-y-2.5" aria-busy="true" aria-label="Loading checklist items">
              <Skeleton className="h-24 rounded-xl" />
              <Skeleton className="h-24 rounded-xl" />
              <Skeleton className="h-24 rounded-xl" />
            </div>
          ) : items.length === 0 ? (
            <EmptyStatePanel
              variant="checklists"
              title="No checklist items match"
              description={
                search || statusFilter !== 'ALL'
                  ? 'Adjust your status tab or search term to inspect other checklist reviews.'
                  : 'Submitted checklist proofs from workspace tasks will appear here for sign-off.'
              }
            />
          ) : (
            <div className="space-y-2.5">
              {items.map((item) => {
                const task = item.checklist?.task;
                const latestSub = item.submissions?.[0];
                return (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-surface p-4 transition-colors hover:border-border-strong md:flex-row md:items-center"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-medium text-primary-ink tabular-nums">
                          {task?.taskKey || 'TASK'}
                        </span>
                        <span className="text-[14px] font-medium text-foreground">{item.title}</span>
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
                        >
                          {humanize(item.approvalStatus)}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Task: <span className="text-foreground">{task?.title}</span>
                        {task?.project ? ` · Project: ${task.project.name}` : ''}
                      </p>
                      {latestSub && (
                        <div className="space-y-1.5 rounded-lg border border-border-subtle bg-muted/40 p-2.5 text-xs">
                          <span className="block font-medium text-foreground tabular-nums">
                            Latest proof (v{latestSub.version}) by{' '}
                            {latestSub.submittedBy?.displayName || 'Member'}:
                          </span>
                          {latestSub.comment && (
                            <p className="text-muted-foreground">{latestSub.comment}</p>
                          )}
                          {latestSub.attachments?.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {latestSub.attachments.map((att: any, i: number) => (
                                <button
                                  key={att.attachmentId || i}
                                  type="button"
                                  onClick={() => void handleOpenOrDownloadProofAttachment(att, true)}
                                  className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-surface-hover"
                                >
                                  {att.attachmentId ? (
                                    <Download className="h-3 w-3 text-primary-ink" aria-hidden="true" />
                                  ) : (
                                    <Paperclip className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                                  )}
                                  <span>{att.fileName}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => router.push(`/tasks/${task?.id}`)}
                      >
                        Open task
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setReviewItem(item);
                          setDecisionNote('');
                          setReviewError(null);
                        }}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Review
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
            <DialogTitle className="font-medium">Review checklist item</DialogTitle>
          </DialogHeader>
          {reviewItem && (
            <div className="space-y-3 text-xs">
              <p className="text-sm font-medium text-foreground">{reviewItem.title}</p>
              {reviewItem.submissions?.[0]?.attachments?.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {reviewItem.submissions[0].attachments.map((att: any, idx: number) => (
                    <button
                      key={att.attachmentId || idx}
                      type="button"
                      onClick={() => void handleOpenOrDownloadProofAttachment(att, true)}
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-muted px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-surface-hover"
                    >
                      <Download className="h-3 w-3 text-primary-ink" aria-hidden="true" />
                      <span>Preview / download: {att.fileName}</span>
                    </button>
                  ))}
                </div>
              )}
              {previewUrl && (
                <div className="space-y-1.5 rounded-xl border border-border bg-muted/30 p-2.5">
                  <p className="truncate text-[11px] font-medium text-foreground">
                    {previewUrl.name}
                  </p>
                  {previewUrl.mime.startsWith('image/') ? (
                    <img
                      src={previewUrl.url}
                      alt={previewUrl.name}
                      className="max-h-44 rounded object-contain"
                    />
                  ) : previewUrl.mime.startsWith('video/') ? (
                    <video controls src={previewUrl.url} className="max-h-44 w-full rounded" />
                  ) : previewUrl.mime.startsWith('audio/') ? (
                    <audio controls src={previewUrl.url} className="h-8 w-full" />
                  ) : null}
                </div>
              )}
              {reviewError && (
                <div
                  role="alert"
                  className="rounded-lg border border-destructive/25 bg-destructive/10 p-2.5 text-destructive"
                >
                  {reviewError}
                </div>
              )}
              <div className="space-y-1.5">
                <label htmlFor="checklist-review-note" className="block text-xs font-medium text-foreground">
                  Review note / revision reason (required when requesting changes)
                </label>
                <textarea
                  id="checklist-review-note"
                  rows={3}
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  className="w-full rounded-lg border border-input-border bg-input p-2.5 text-[13px] text-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-primary"
                  placeholder="Enter approval note or specific changes needed..."
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={submittingDecision}
                  onClick={() => void handleReviewDecision('REQUEST_CHANGES')}
                >
                  Request changes
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={submittingDecision}
                  onClick={() => void handleReviewDecision('APPROVE')}
                >
                  Approve check
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
