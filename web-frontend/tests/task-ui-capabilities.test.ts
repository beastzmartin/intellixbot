import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('TaskDetailDrawer opens real TaskProofModal on Submit Proof instead of governance notice stub', () => {
  const drawer = fs.readFileSync(path.join(WEB_ROOT, 'src/components/tasks/TaskDetailDrawer.tsx'), 'utf8');
  assert.ok(
    drawer.includes('onOpenProofModal={() => completionGate.openProofModal(task)}'),
    'Expected TaskDetailDrawer to pass completionGate.openProofModal(task) to TaskMoreActionsMenu',
  );
  assert.ok(
    !drawer.includes("Use the Completion Proof card in the sidebar to upload task proof."),
    'Expected broken Submit Proof stub message to be removed',
  );
});

test('TaskDetailDrawer gates edit, delete, checklist, comment, attachment, and governance controls by actionCapabilities', () => {
  const drawer = fs.readFileSync(path.join(WEB_ROOT, 'src/components/tasks/TaskDetailDrawer.tsx'), 'utf8');
  for (const symbol of [
    'const actionCaps = task?.actionCapabilities;',
    'canUpdateTask',
    'canCompleteTask',
    'canReopenTask',
    'canModerateCommentsTask',
    'canDeleteOwnCommentTask',
    'canModerateAttachmentsTask',
    'canDeleteOwnAttachmentTask',
    'canManageChecklistsTask',
    'canSubmitChecklistProofTask',
    'canReviewChecklistTask',
    'canSubmitProofTask',
    'canApproveGovernance',
  ]) {
    assert.ok(drawer.includes(symbol), `Missing capability binding "${symbol}" in TaskDetailDrawer`);
  }
});

test('TaskMoreActionsMenu hides unauthorized controls using actionCapabilities', () => {
  const menu = fs.readFileSync(path.join(WEB_ROOT, 'src/components/tasks/TaskMoreActionsMenu.tsx'), 'utf8');
  for (const symbol of [
    'const caps = actionCapabilities ?? task.actionCapabilities ?? null;',
    '{onOpenEditModal && canUpdate && (',
    '{canUpdate && (',
    '{onOpenAssignees && canAssign && (',
    '{(isDone ? canReopen : canComplete) && (',
    '{onOpenApproval && canAccessApproval && (',
    '{onOpenProofModal && canSubmitProof && (',
    '{(isArchived ? canRestore : canArchive) && (',
    '{canDelete && (',
  ]) {
    assert.ok(menu.includes(symbol), `Missing menu capability check "${symbol}" in TaskMoreActionsMenu`);
  }
});

test('useTaskCompletionAction treats APPROVAL_SUBMITTED and APPROVAL_PENDING as workflow states', () => {
  const hook = fs.readFileSync(path.join(WEB_ROOT, 'src/hooks/useTaskCompletionAction.tsx'), 'utf8');
  assert.ok(hook.includes("code === 'APPROVAL_SUBMITTED'"));
  assert.ok(hook.includes("code === 'APPROVAL_PENDING'"));
});
