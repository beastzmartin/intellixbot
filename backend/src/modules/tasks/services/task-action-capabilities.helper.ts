import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  resolveLedWorkspaceTeamMemberIds,
  resolvePrimaryReportSubtreeUserIds,
} from '../../hr/hierarchy-graph.helper';
import { mayChangeCompletionRules } from './task-completion-rules-policy.helper';
import {
  TaskReadPolicyDeps,
  isTaskEligibleForReadScope,
  resolveActorDepartmentIds,
  resolveEffectivePermissionScope,
} from './task-read-policy.helper';

export interface TaskActionCapabilities {
  canView: boolean;
  canUpdate: boolean;
  canAssign: boolean;
  canComplete: boolean;
  canReopen: boolean;
  canArchive: boolean;
  canRestore: boolean;
  canDelete: boolean;
  canDuplicate: boolean;
  canComment: boolean;
  canDeleteOwnComment: boolean;
  canModerateComments: boolean;
  canUploadAttachment: boolean;
  canDeleteOwnAttachment: boolean;
  canModerateAttachments: boolean;
  canManageChecklists: boolean;
  canConfigureChecklists: boolean;
  canCompleteChecklist: boolean;
  canSubmitChecklistProof: boolean;
  canReviewChecklist: boolean;
  canApproveChecklist: boolean;
  canTrackTime: boolean;
  canManageTimeEntries: boolean;
  canApproveTimeEntries: boolean;
  canSubmitApproval: boolean;
  canApproveTask: boolean;
  canSubmitProof: boolean;
  canReviewProof: boolean;
  /** Proof, location and client sign-off rules; everything else falls under canUpdate */
  canChangeCompletionRules: boolean;
}

export function emptyTaskActionCapabilities(): TaskActionCapabilities {
  return {
    canView: false,
    canUpdate: false,
    canAssign: false,
    canComplete: false,
    canReopen: false,
    canArchive: false,
    canRestore: false,
    canDelete: false,
    canDuplicate: false,
    canComment: false,
    canDeleteOwnComment: false,
    canModerateComments: false,
    canUploadAttachment: false,
    canDeleteOwnAttachment: false,
    canModerateAttachments: false,
    canManageChecklists: false,
    canConfigureChecklists: false,
    canCompleteChecklist: false,
    canSubmitChecklistProof: false,
    canReviewChecklist: false,
    canApproveChecklist: false,
    canTrackTime: false,
    canManageTimeEntries: false,
    canApproveTimeEntries: false,
    canSubmitApproval: false,
    canApproveTask: false,
    canSubmitProof: false,
    canReviewProof: false,
    canChangeCompletionRules: false,
  };
}

/**
 * Resolves authoritative per-task action capabilities combining workspace IAM
 * (permissions + scopes), project privacy & role matrix, and task state.
 */
export async function resolveTaskActionCapabilities(
  deps: TaskReadPolicyDeps,
  userId: string,
  task: any,
  options?: { allowDeleted?: boolean },
): Promise<TaskActionCapabilities> {
  if (!task || !userId || !task.workspaceId || !deps.authz) {
    return emptyTaskActionCapabilities();
  }

  const secCtx = await (deps.authz as any)
    .resolveUserSecurityContext?.(userId, task.workspaceId)
    ?.catch?.(() => null) ?? null;

  const isOwner = Boolean(secCtx?.isOwner);
  const permSet = new Set<string>(secCtx?.effectivePermissions || []);
  const hasPerm = async (key: PermissionKey | string): Promise<boolean> => {
    if (isOwner) return true;
    if (secCtx) return permSet.has(key);
    if (typeof deps.authz?.can === 'function') {
      return deps.authz.can(userId, key, { workspaceId: task.workspaceId }).catch(() => false);
    }
    return false;
  };

  let projectEval: any = null;
  const projectAccessAny = deps.projectAccess as any;
  if (task.projectId && typeof projectAccessAny?.evaluateProjectAccess === 'function') {
    projectEval = await projectAccessAny.evaluateProjectAccess(userId, task.projectId).catch(() => null);
    if (!projectEval || !projectEval.canView) {
      return emptyTaskActionCapabilities();
    }
  }
  const parentProjectId = task.parentTask?.projectId || null;
  if (parentProjectId && parentProjectId !== task.projectId && typeof projectAccessAny?.evaluateProjectAccess === 'function') {
    const parentEval = await projectAccessAny.evaluateProjectAccess(userId, parentProjectId).catch(() => null);
    if (!parentEval || !parentEval.canView) {
      return emptyTaskActionCapabilities();
    }
  }

  const projectCanView = projectEval ? Boolean(projectEval.canView) : true;
  const projectCanEdit = projectEval ? Boolean(projectEval.canView && projectEval.permissions?.create_edit_tasks) : true;
  const projectCanAssign = projectEval ? Boolean(projectEval.canView && projectEval.permissions?.assign_tasks) : true;
  const projectCanManageFiles = projectEval
    ? Boolean(projectEval.canView && (projectEval.permissions?.manage_files || projectEval.permissions?.create_edit_tasks))
    : true;

  const myDeptSet = new Set(await resolveActorDepartmentIds(deps, userId, task.workspaceId).catch(() => []));
  const [subtree, ledTeam] = await Promise.all([
    resolvePrimaryReportSubtreeUserIds(deps.prisma, task.workspaceId, userId, deps.devStore).catch(() => ({
      allSubtreeUserIds: [] as string[],
    })),
    resolveLedWorkspaceTeamMemberIds(deps.prisma, task.workspaceId, userId, deps.devStore).catch(() => ({
      memberUserIds: [] as string[],
    })),
  ]);
  const teamReportUserSet = new Set([...subtree.allSubtreeUserIds, ...ledTeam.memberUserIds]);

  const checkScoped = async (perm: PermissionKey): Promise<boolean> => {
    if (!(await hasPerm(perm))) return false;
    const scope = await resolveEffectivePermissionScope(deps.authz, userId, perm, task.workspaceId);
    if (scope === PermissionScope.NO_ACCESS) return false;
    return isTaskEligibleForReadScope({
      task,
      userId,
      readScope: scope,
      myDeptSet,
      teamReportUserSet,
      accessibleProjectSet: null,
      inheritedHiddenTaskSet: null,
      allowDeleted: options?.allowDeleted ?? false,
    });
  };

  const canView = projectCanView && (await checkScoped(PermissionKey.TASK_READ));
  if (!canView) {
    return emptyTaskActionCapabilities();
  }

  const isDeleted = Boolean(task.deletedAt);
  const isArchived = Boolean(task.isArchived);
  const isActive = !isDeleted && !isArchived;
  // Work inside a held task is held with it
  const heldOnCreation = task.approvalHold === 'CREATION' || task.parentTask?.approvalHold === 'CREATION';
  const statusCategory = task.status?.category;
  const isDone = statusCategory === 'DONE';

  const [
    canTaskUpdate,
    canTaskCreate,
    canTaskAssign,
    canTaskComplete,
    canTaskReopen,
    canTaskArchive,
    canTaskRestore,
    canTaskDelete,
    hasCommentCreate,
    hasCommentDelete,
    hasAttachmentCreate,
    hasAttachmentDelete,
    hasChecklistManage,
    hasChecklistConfigure,
    hasChecklistComplete,
    hasChecklistSubmitProof,
    hasChecklistReview,
    hasTaskApprove,
    hasApprovalSubmit,
    hasApprovalDecide,
    hasTimeCreate,
    hasTimeManage,
    hasTimeApprove,
    hasSettingsChecklistManage,
    hasApprovalManage,
  ] = await Promise.all([
    checkScoped(PermissionKey.TASK_UPDATE),
    hasPerm(PermissionKey.TASK_CREATE),
    checkScoped(PermissionKey.TASK_ASSIGN),
    checkScoped(PermissionKey.TASK_COMPLETE),
    checkScoped(PermissionKey.TASK_REOPEN),
    checkScoped(PermissionKey.TASK_ARCHIVE),
    isTaskEligibleForReadScopeForRestore(deps, userId, task, myDeptSet, teamReportUserSet, hasPerm),
    checkScoped(PermissionKey.TASK_DELETE),
    hasPerm(PermissionKey.COMMENT_CREATE),
    hasPerm(PermissionKey.COMMENT_DELETE),
    hasPerm(PermissionKey.ATTACHMENT_CREATE),
    hasPerm(PermissionKey.ATTACHMENT_DELETE),
    hasPerm(PermissionKey.CHECKLIST_MANAGE),
    hasPerm(PermissionKey.CHECKLIST_CONFIGURE),
    hasPerm(PermissionKey.CHECKLIST_COMPLETE),
    hasPerm(PermissionKey.CHECKLIST_SUBMIT_PROOF),
    hasPerm(PermissionKey.CHECKLIST_REVIEW),
    hasPerm(PermissionKey.TASK_APPROVE),
    hasPerm(PermissionKey.APPROVAL_SUBMIT),
    hasPerm(PermissionKey.APPROVAL_DECIDE),
    hasPerm(PermissionKey.TIME_TRACKING_CREATE),
    hasPerm(PermissionKey.TIME_TRACKING_MANAGE),
    hasPerm(PermissionKey.TIME_TRACKING_APPROVE),
    hasPerm(PermissionKey.TASK_SETTINGS_CHECKLISTS_MANAGE),
    hasPerm(PermissionKey.APPROVAL_MANAGE),
  ]);

  return {
    canView: true,
    canUpdate: isActive && projectCanEdit && canTaskUpdate,
    canAssign: isActive && projectCanEdit && projectCanAssign && canTaskAssign,
    canComplete: isActive && !isDone && !heldOnCreation && projectCanEdit && canTaskComplete,
    canReopen: isActive && isDone && !heldOnCreation && projectCanEdit && canTaskReopen,
    canArchive: !isDeleted && !isArchived && projectCanEdit && canTaskArchive,
    canRestore: (isArchived || isDeleted) && projectCanEdit && canTaskRestore,
    canDelete: !isDeleted && projectCanEdit && canTaskDelete,
    canDuplicate: !isDeleted && projectCanEdit && canTaskCreate,
    canComment: isActive && projectCanEdit && hasCommentCreate,
    canDeleteOwnComment: isActive && projectCanEdit && (hasCommentCreate || hasCommentDelete),
    canModerateComments: isActive && projectCanEdit && hasCommentDelete,
    canUploadAttachment: isActive && projectCanManageFiles && hasAttachmentCreate,
    canDeleteOwnAttachment: isActive && projectCanManageFiles && (hasAttachmentCreate || hasAttachmentDelete),
    canModerateAttachments: isActive && projectCanManageFiles && hasAttachmentDelete,
    canManageChecklists: isActive && projectCanEdit && (hasChecklistManage || hasChecklistConfigure),
    canConfigureChecklists: isActive && projectCanEdit && (hasChecklistConfigure || hasChecklistManage || hasSettingsChecklistManage || hasApprovalManage),
    canCompleteChecklist: isActive && projectCanEdit && (hasChecklistComplete || canTaskComplete || hasChecklistManage),
    canSubmitChecklistProof: isActive && projectCanEdit && (hasChecklistSubmitProof || hasChecklistComplete || canTaskComplete || hasChecklistManage),
    canReviewChecklist: isActive && (hasChecklistReview || hasChecklistManage || hasChecklistConfigure || hasTaskApprove),
    canApproveChecklist: isActive && (hasChecklistReview || hasTaskApprove || hasChecklistConfigure),
    canTrackTime: isActive && !heldOnCreation && hasTimeCreate,
    canManageTimeEntries: isActive && hasTimeManage,
    canApproveTimeEntries: isActive && (hasTimeApprove || hasTimeManage),
    canSubmitApproval: isActive && hasApprovalSubmit,
    canApproveTask: isActive && (hasApprovalDecide || hasTaskApprove),
    canSubmitProof: isActive && projectCanEdit && (hasChecklistSubmitProof || canTaskComplete || canTaskUpdate),
    canReviewProof: isActive && (hasChecklistReview || hasTaskApprove || hasApprovalDecide),
    canChangeCompletionRules: isActive && projectCanEdit && canTaskUpdate && (await mayChangeCompletionRules(hasPerm, userId, task)),
  };
}

async function isTaskEligibleForReadScopeForRestore(
  deps: TaskReadPolicyDeps,
  userId: string,
  task: any,
  myDeptSet: Set<string>,
  teamReportUserSet: Set<string>,
  hasPerm: (key: PermissionKey | string) => Promise<boolean>,
): Promise<boolean> {
  if (!(await hasPerm(PermissionKey.TASK_RESTORE))) return false;
  const scope = await resolveEffectivePermissionScope(deps.authz, userId, PermissionKey.TASK_RESTORE, task.workspaceId);
  if (scope === PermissionScope.NO_ACCESS) return false;
  return isTaskEligibleForReadScope({
    task,
    userId,
    readScope: scope,
    myDeptSet,
    teamReportUserSet,
    accessibleProjectSet: null,
    inheritedHiddenTaskSet: null,
    allowDeleted: true,
  });
}
