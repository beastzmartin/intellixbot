'use client';

import React, { useId, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  FileCheck2,
  GitBranch,
  Loader2,
  MapPin,
  Send,
  SlidersHorizontal,
} from 'lucide-react';
import { NativeModalDialog } from './NativeModalDialog';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { TaskItem } from '@/lib/api/tasks.api';

export interface CompletionGateBlocker {
  code: string;
  category: string;
  title: string;
  message: string;
  nextAction: string;
  metadata?: Record<string, any>;
}

export interface CompletionGateState {
  task: TaskItem;
  actionRequired?: 'COMPLETE' | 'SUBMIT_FOR_APPROVAL' | 'BLOCKED' | 'ALREADY_DONE';
  canComplete?: boolean;
  canSubmitForApproval?: boolean;
  requiresApprovalFlow?: boolean;
  blockers: CompletionGateBlocker[];
  message?: string;
}

interface TaskCompletionGateModalProps {
  open: boolean;
  onClose: () => void;
  state: CompletionGateState | null;
  busy?: boolean;
  onRetryComplete: (task: TaskItem) => Promise<void>;
  onSubmitForApproval: (task: TaskItem, notes?: string) => Promise<void>;
  onOpenProofModal: (task: TaskItem) => void;
  onOpenLocationModal: (task: TaskItem) => void;
  onOpenTaskDetail?: (task: TaskItem, focusTab?: string) => void;
  onOpenEditTask?: (task: TaskItem) => void;
}

function getCategoryIcon(category: string) {
  switch (category) {
    case 'LOCATION':
      return <MapPin className="h-4 w-4 text-warning shrink-0" aria-hidden="true" />;
    case 'COMPLETION_PROOF':
    case 'CHECKLIST_PROOF':
      return <FileCheck2 className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />;
    case 'CHECKLISTS':
    case 'CHECKLIST_APPROVALS':
      return <CheckSquare className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />;
    case 'DEPENDENCIES':
      return <GitBranch className="h-4 w-4 text-destructive shrink-0" aria-hidden="true" />;
    case 'CUSTOM_FIELDS':
      return <SlidersHorizontal className="h-4 w-4 text-info shrink-0" aria-hidden="true" />;
    default:
      return <AlertTriangle className="h-4 w-4 text-warning shrink-0" aria-hidden="true" />;
  }
}

/**
 * Guided pre-completion blocker & approval transition dialog.
 * Surfaces all backend completion blockers with 1-click remediation actions.
 */
export function TaskCompletionGateModal({
  open,
  onClose,
  state,
  busy = false,
  onRetryComplete,
  onSubmitForApproval,
  onOpenProofModal,
  onOpenLocationModal,
  onOpenTaskDetail,
  onOpenEditTask,
}: TaskCompletionGateModalProps) {
  const baseId = useId();
  const [approvalNotes, setApprovalNotes] = useState('');
  const [submittingApproval, setSubmittingApproval] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  if (!state) return null;

  const { task, blockers = [], actionRequired, canSubmitForApproval } = state;
  const readyForApproval = actionRequired === 'SUBMIT_FOR_APPROVAL' || (canSubmitForApproval && blockers.length <= 1);
  const readyToComplete = blockers.length === 0 && actionRequired === 'COMPLETE';

  const handleApprovalSubmit = async () => {
    setSubmittingApproval(true);
    setLocalError(null);
    try {
      await onSubmitForApproval(task, approvalNotes.trim() || undefined);
      setApprovalNotes('');
      onClose();
    } catch (err: any) {
      setLocalError(err?.message || 'Unable to submit task for approval.');
    } finally {
      setSubmittingApproval(false);
    }
  };

  return (
    <NativeModalDialog
      open={open}
      onClose={onClose}
      maxWidthClass="max-w-lg"
      title={
        <span className="inline-flex items-center gap-2">
          {readyToComplete ? (
            <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-warning" aria-hidden="true" />
          )}
          {readyToComplete
            ? 'Ready to Complete Task'
            : readyForApproval
              ? 'Approval Required Before Completion'
              : 'Requirements Needed Before Completion'}
        </span>
      }
      description={`Task: "${task.title}"`}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
          </Button>
          {readyToComplete ? (
            <Button
              type="button"
              disabled={busy}
              onClick={() => void onRetryComplete(task)}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Complete Task Now
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void onRetryComplete(task)}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Re-check &amp; Complete
            </Button>
          )}
        </>
      }
    >
      {state.message && blockers.length === 0 ? (
        <p className="rounded-xl border border-border bg-muted/20 p-3 text-xs text-foreground">
          {state.message}
        </p>
      ) : null}

      {localError ? (
        <div
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
        >
          {localError}
        </div>
      ) : null}

      {blockers.length > 0 ? (
        <div className="space-y-2.5">
          {blockers.map((blocker, idx) => {
            const cat = blocker.category;
            return (
              <div
                key={`${blocker.code}-${idx}`}
                className="rounded-xl border border-border bg-surface/70 p-3 text-xs space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    {getCategoryIcon(cat)}
                    <div>
                      <p className="font-semibold text-foreground">{blocker.title}</p>
                      <p className="mt-0.5 text-muted-foreground">{blocker.message}</p>
                    </div>
                  </div>
                  <Badge variant="outline" className="shrink-0">
                    {cat.replace(/_/g, ' ')}
                  </Badge>
                </div>

                {/* Guided Remediation Controls */}
                <div className="flex flex-wrap items-center gap-2 pl-6">
                  {cat === 'LOCATION' ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      onClick={() => onOpenLocationModal(task)}
                    >
                      <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                      Verify Location
                    </Button>
                  ) : null}

                  {cat === 'COMPLETION_PROOF' ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      onClick={() => onOpenProofModal(task)}
                    >
                      <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Submit / Update Proof
                    </Button>
                  ) : null}

                  {(cat === 'CHECKLISTS' ||
                    cat === 'CHECKLIST_PROOF' ||
                    cat === 'CHECKLIST_APPROVALS') &&
                  onOpenTaskDetail ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        onClose();
                        onOpenTaskDetail(task, 'checklists');
                      }}
                    >
                      <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                      Open Checklists
                    </Button>
                  ) : null}

                  {cat === 'DEPENDENCIES' && onOpenTaskDetail ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        onClose();
                        onOpenTaskDetail(task, 'dependencies');
                      }}
                    >
                      <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                      View Blocking Tasks
                    </Button>
                  ) : null}

                  {cat === 'CUSTOM_FIELDS' && (onOpenEditTask || onOpenTaskDetail) ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        onClose();
                        if (onOpenEditTask) {
                          onOpenEditTask(task);
                        } else if (onOpenTaskDetail) {
                          onOpenTaskDetail(task, 'details');
                        }
                      }}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                      Fill Required Fields
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-success/30 bg-success/10 p-3 text-xs text-foreground">
          All prerequisites are now satisfied! Click &ldquo;Complete Task Now&rdquo; to finish.
        </div>
      )}

      {/* Guided Approval Submission Card when task requires supervisor/client approval */}
      {canSubmitForApproval ? (
        <div className="rounded-xl border border-primary/30 bg-primary/5 p-3.5 space-y-2.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <Send className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Ready to Submit for Approval
          </div>
          <p className="text-muted-foreground">
            Other completion checks passed. Submit this task to the approval workflow so reviewers can approve completion.
          </p>
          <div>
            <label htmlFor={`${baseId}-approval-note`} className="mb-1 block text-xs font-medium">
              Note for Approvers (optional)
            </label>
            <input
              id={`${baseId}-approval-note`}
              type="text"
              value={approvalNotes}
              onChange={(e) => setApprovalNotes(e.target.value)}
              placeholder="Summarize completed deliverables..."
              className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs"
            />
          </div>
          <Button
            type="button"
            size="sm"
            disabled={submittingApproval}
            onClick={() => void handleApprovalSubmit()}
          >
            {submittingApproval ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Submit for Approval
          </Button>
        </div>
      ) : null}
    </NativeModalDialog>
  );
}
