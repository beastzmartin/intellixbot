'use client';

import React, { useCallback, useRef, useState } from 'react';
import { TaskItem, tasksApi } from '@/lib/api/tasks.api';
import {
  CompletionGateState,
  TaskCompletionGateModal,
} from '@/components/tasks/TaskCompletionGateModal';
import { SubmitApprovalDialog } from '@/components/approvals/TaskApprovalSection';
import { TaskProofModal } from '@/components/tasks/TaskProofModal';
import { LocationVerificationModal } from '@/components/tasks/LocationVerificationModal';

export interface UseTaskCompletionActionOptions {
  canReviewProof?: boolean;
  canApproveLocationException?: boolean;
  onCompleted?: (updatedTask: TaskItem) => void;
  onTaskUpdated?: (taskId: string) => void;
  onOpenTaskDetail?: (task: TaskItem, focusTab?: string) => void;
  onOpenEditTask?: (task: TaskItem) => void;
  onError?: (message: string) => void;
}

/**
 * Shared completion workflow hook that intercepts backend 8-gate completion
 * blocker errors (`err.errors.blockers`) and opens guided Proof / Location /
 * Approval remediation modals rather than surfacing raw error alerts.
 */
export function useTaskCompletionAction(options: UseTaskCompletionActionOptions = {}) {
  const {
    canReviewProof = false,
    canApproveLocationException = false,
    onCompleted,
    onTaskUpdated,
    onOpenTaskDetail,
    onOpenEditTask,
    onError,
  } = options;

  const [gateState, setGateState] = useState<CompletionGateState | null>(null);
  const [busy, setBusy] = useState(false);
  // Guards against a double click before React re-renders the disabled button
  const inFlight = useRef(false);
  const [proofTask, setProofTask] = useState<TaskItem | null>(null);
  const [submitTask, setSubmitTask] = useState<TaskItem | null>(null);
  const [locationTask, setLocationTask] = useState<TaskItem | null>(null);

  const refreshGateReadiness = useCallback(async (task: TaskItem) => {
    try {
      const readiness = await tasksApi.getCompletionReadiness(task.id);
      setGateState({
        task,
        actionRequired: readiness.actionRequired,
        canComplete: readiness.canComplete,
        canSubmitForApproval: readiness.canSubmitForApproval,
        requiresApprovalFlow: readiness.requiresApprovalFlow,
        blockers: readiness.blockers || [],
      });
    } catch {
      // Keep existing state if readiness check cannot run
    }
  }, []);

  const handleStructuredBlockerError = useCallback(
    async (task: TaskItem, err: any): Promise<boolean> => {
      const rawPayload = err?.errors || err?.response || err;
      const payload =
        rawPayload?.error && typeof rawPayload.error === 'object' ? rawPayload.error : rawPayload;
      const blockers = payload?.blockers;
      // Only the approval is missing: open the submission right away
      if (payload?.actionRequired === 'SUBMIT_FOR_APPROVAL' && payload?.canSubmitForApproval) {
        setSubmitTask(task);
        return true;
      }
      const actionRequired = payload?.actionRequired;
      const code = payload?.code || err?.code;

      if (
        (Array.isArray(blockers) && blockers.length > 0) ||
        actionRequired === 'SUBMIT_FOR_APPROVAL' ||
        actionRequired === 'AWAIT_APPROVAL' ||
        code === 'TASK_COMPLETION_BLOCKED' ||
        code === 'APPROVAL_SUBMISSION_REQUIRED' ||
        code === 'APPROVAL_SUBMITTED' ||
        code === 'APPROVAL_PENDING' ||
        code === 'TASK_APPROVAL_PENDING' ||
        code === 'CHECKLIST_APPROVAL_PENDING'
      ) {
        setGateState({
          task,
          actionRequired: actionRequired || 'BLOCKED',
          canComplete: false,
          canSubmitForApproval: Boolean(payload?.canSubmitForApproval),
          requiresApprovalFlow: Boolean(payload?.requiresApprovalFlow),
          blockers: Array.isArray(blockers) ? blockers : [],
          message: err?.message || payload?.message,
        });
        void refreshGateReadiness(task);
        return true;
      }
      return false;
    },
    [refreshGateReadiness],
  );

  const attemptComplete = useCallback(
    async (task: TaskItem): Promise<TaskItem | null> => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setBusy(true);
      try {
        const updated = await tasksApi.completeTask(task.id);
        setGateState(null);
        onCompleted?.(updated);
        onTaskUpdated?.(task.id);
        return updated;
      } catch (err: any) {
        // The server's state moved (another completion is running, the task changed or was reopened): show it
        if (['COMPLETION_IN_PROGRESS', 'COMPLETION_CYCLE_CHANGED', 'TASK_VERSION_CONFLICT'].includes(err?.code)) {
          onTaskUpdated?.(task.id);
          onError?.(err?.message || 'This task changed. It has been refreshed.');
          return null;
        }
        const handled = await handleStructuredBlockerError(task, err);
        if (!handled) {
          onError?.(err?.message || 'Unable to complete task.');
        }
        return null;
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [handleStructuredBlockerError, onCompleted, onTaskUpdated, onError],
  );

  const attemptReopen = useCallback(
    async (task: TaskItem): Promise<TaskItem | null> => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setBusy(true);
      try {
        const updated = await tasksApi.reopenTask(task.id);
        onCompleted?.(updated);
        onTaskUpdated?.(task.id);
        return updated;
      } catch (err: any) {
        // Already open (someone reopened it first): refresh rather than leave a stale Done badge
        if (err?.code === 'TASK_NOT_COMPLETED') onTaskUpdated?.(task.id);
        onError?.(err?.message || 'Unable to reopen task.');
        return null;
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [onCompleted, onTaskUpdated, onError],
  );

  // The submission shows the rule, the requirements and who decides before anything is sent
  const handleSubmitForApproval = useCallback(async (task: TaskItem) => {
    setGateState(null);
    setSubmitTask(task);
  }, []);

  const renderGateModals = () => (
    <>
      {submitTask && (
        <SubmitApprovalDialog
          taskId={submitTask.id}
          open
          onClose={() => setSubmitTask(null)}
          onSubmitted={() => onTaskUpdated?.(submitTask.id)}
        />
      )}
      <TaskCompletionGateModal
        open={Boolean(gateState)}
        onClose={() => setGateState(null)}
        state={gateState}
        busy={busy}
        onRetryComplete={async (task) => {
          await attemptComplete(task);
        }}
        onSubmitForApproval={handleSubmitForApproval}
        onOpenProofModal={(task) => setProofTask(task)}
        onOpenLocationModal={(task) => setLocationTask(task)}
        onOpenTaskDetail={onOpenTaskDetail}
        onOpenEditTask={onOpenEditTask}
      />

      <TaskProofModal
        open={Boolean(proofTask)}
        onClose={() => setProofTask(null)}
        task={proofTask}
        canReviewProof={canReviewProof}
        onSubmittedOrReviewed={() => {
          const target = proofTask;
          if (target) {
            onTaskUpdated?.(target.id);
            if (gateState && gateState.task.id === target.id) {
              void refreshGateReadiness(target);
            }
          }
        }}
      />

      <LocationVerificationModal
        open={Boolean(locationTask)}
        onClose={() => setLocationTask(null)}
        task={locationTask}
        canApproveException={canApproveLocationException}
        onVerifiedOrUpdated={() => {
          const target = locationTask;
          if (target) {
            onTaskUpdated?.(target.id);
            if (gateState && gateState.task.id === target.id) {
              void refreshGateReadiness(target);
            }
          }
        }}
      />
    </>
  );

  return {
    busy,
    gateState,
    attemptComplete,
    attemptReopen,
    handleStructuredBlockerError,
    openProofModal: (task: TaskItem) => setProofTask(task),
    openLocationModal: (task: TaskItem) => setLocationTask(task),
    openCompletionGate: refreshGateReadiness,
    renderGateModals,
  };
}
