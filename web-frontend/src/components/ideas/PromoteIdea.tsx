'use client';

/** Promote to Task: confirms sharing for private ideas, then opens the standard task form pre-filled. */
import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { IdeaPrefill, ideasApi } from '@/lib/api/ideas.api';
import { errorText } from './IdeaShared';
import dynamic from 'next/dynamic';

// The task form is large; it loads the first time it is opened, not with this page
const AdvancedAddTaskModal = dynamic(() => import('@/components/tasks/AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });

interface Props {
  workspaceId: string;
  ideaId: string | null;
  onClose: () => void;
  onConverted: (notice: string) => void;
}

export function PromoteIdea({ workspaceId, ideaId, onClose, onConverted }: Props) {
  const [prefill, setPrefill] = useState<IdeaPrefill | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setPrefill(null);
    setConfirmed(false);
    setError('');
    if (!ideaId) return;
    let live = true;
    ideasApi
      .prefill(workspaceId, ideaId)
      .then((p) => {
        if (!live) return;
        if (!p.approvalSatisfied) setError('This idea needs a reviewer approval before it can become a task.');
        else setPrefill(p);
      })
      .catch((err) => live && setError(errorText(err)));
    return () => { live = false; };
  }, [workspaceId, ideaId]);

  if (!ideaId) return null;
  if (error || (prefill?.requiresShareConfirmation && !confirmed)) {
    return (
      <Dialog isOpen onClose={onClose} title={error ? 'Cannot promote yet' : 'Share this private idea?'}>
        <div className="space-y-4 p-6">
          <p className="text-sm text-muted-foreground">
            {error || 'The task will contain the title, description, tags and files you confirm on the next step. People who can open the task will see them. The idea itself stays private.'}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>{error ? 'Close' : 'Cancel'}</Button>
            {!error && <Button onClick={() => setConfirmed(true)}>Continue</Button>}
          </div>
        </div>
      </Dialog>
    );
  }
  if (!prefill) return null;
  const task = prefill.task as Record<string, any>;
  const files = prefill.attachments.length;

  return (
    <AdvancedAddTaskModal
      key={ideaId}
      isOpen
      onClose={onClose}
      workspaceId={workspaceId}
      sourceModule="IDEAS"
      sourceRecordId={ideaId}
      ideaDraft={{
        id: ideaId,
        title: task.title,
        description: task.description,
        tags: (task.inlineTags || []).map((t: { name: string }) => t.name),
        suggestedProjectId: task.projectId,
        suggestedAssigneeIds: task.assigneeIds,
        priority: task.priority,
        departmentId: task.departmentId,
        assignToDepartmentMembers: task.assignToDepartmentMembers,
      }}
      headerNote={`Creating a task from this idea. The idea, its votes and its discussion are kept.${files ? ` ${files} attached file${files === 1 ? '' : 's'} will be copied to the task.` : ''}`}
      submitLabel="Create Task from Idea"
      submitOverride={async (payload) => {
        const result = await ideasApi.convert(workspaceId, ideaId, { ...payload, draftId: undefined }, confirmed);
        onConverted(
          result.skippedAttachments.length
            ? `Task created, but these files could not be copied: ${result.skippedAttachments.join(', ')}`
            : 'Task created from the idea.',
        );
        return { primaryTask: { id: result.taskId } as any };
      }}
    />
  );
}
