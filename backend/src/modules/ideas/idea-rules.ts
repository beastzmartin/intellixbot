/** Pure business rules: what a person may do with an idea, and which board moves are allowed. */
import { IdeaViewer } from './idea-visibility';

export interface IdeaPermissions {
  create: boolean;
  manage: boolean;
  share: boolean;
  collaborate: boolean;
  suggest: boolean;
  review: boolean;
  promote: boolean;
  schedule: boolean;
  manageStages: boolean;
  createTask: boolean;
}

export interface IdeaActor extends IdeaViewer {
  permissions: IdeaPermissions;
}

export interface RuleSubject {
  authorId: string;
  assigneeId?: string | null;
  reviewerId?: string | null;
  visibility: string;
  departmentId?: string | null;
  sharedDepartments?: Array<{ departmentId: string }>;
  requiresApproval: boolean;
  reviewStatus: string;
  linkedTaskId?: string | null;
  archivedAt?: Date | null;
}

export function canReviewIdea(actor: IdeaActor, idea: RuleSubject): boolean {
  if (!actor.permissions.review || idea.visibility === 'PRIVATE') return false;
  if (idea.authorId === actor.userId) return actor.isOwner;
  if (actor.isAdmin || idea.reviewerId === actor.userId) return true;
  if (idea.reviewerId) return false;
  const departments = [
    idea.departmentId,
    ...(idea.sharedDepartments || []).map((d) => d.departmentId),
  ].filter(Boolean);
  // A department idea goes to that department's managers; one without a department to any reviewer
  return departments.length
    ? departments.some((d) => actor.managedDepartmentIds.includes(d as string))
    : true;
}

/** Callers must have already established that the actor can see the idea. */
export function ideaCapabilities(actor: IdeaActor, idea: RuleSubject) {
  const p = actor.permissions;
  const isAuthor = idea.authorId === actor.userId;
  const isAssignee = idea.assigneeId === actor.userId;
  const live = !idea.archivedAt;
  const converted = Boolean(idea.linkedTaskId);
  const ownsOrManages = (isAuthor && p.create) || p.manage;
  const reviewer = canReviewIdea(actor, idea);
  const drives = isAuthor || isAssignee || p.manage || reviewer;
  return {
    edit: live && ownsOrManages,
    share: live && ownsOrManages && p.share,
    move: live && !converted && drives && (p.create || p.collaborate || p.manage),
    archive: ownsOrManages,
    // Converted ideas are history for a task; they can be archived but never deleted
    delete: ownsOrManages && !converted,
    vote: live && p.collaborate,
    comment: live && p.collaborate,
    suggest: live && p.suggest,
    submitReview:
      live &&
      !converted &&
      ownsOrManages &&
      idea.visibility !== 'PRIVATE' &&
      ['NONE', 'CHANGES_REQUESTED', 'REJECTED'].includes(idea.reviewStatus),
    review: live && !converted && reviewer && idea.reviewStatus === 'PENDING',
    assignReviewer:
      live && !converted && idea.reviewStatus !== 'APPROVED' && (reviewer || ownsOrManages),
    promote: live && !converted && drives && p.promote && p.createTask,
    schedule: live && !converted && drives && p.schedule && p.promote && p.createTask,
  };
}

export type IdeaCapabilities = ReturnType<typeof ideaCapabilities>;

export function approvalSatisfied(
  idea: Pick<RuleSubject, 'requiresApproval' | 'reviewStatus'>,
): boolean {
  if (idea.reviewStatus === 'APPROVED') return true;
  return !idea.requiresApproval && idea.reviewStatus === 'NONE';
}

export interface StageLike {
  id: string;
  kind: string;
  position: number;
}

/**
 * Why a card may not be dropped on a stage, or null when the move is allowed.
 * Everything from the Approved column onwards counts as "past approval".
 */
export function stageMoveBlocker(
  idea: Pick<RuleSubject, 'requiresApproval' | 'reviewStatus' | 'linkedTaskId'> & {
    stageId?: string | null;
  },
  target: StageLike,
  stages: StageLike[],
): { code: string; message: string } | null {
  if (idea.stageId === target.id) return null;
  if (idea.linkedTaskId) {
    return {
      code: 'IDEA_ALREADY_CONVERTED',
      message: 'This idea is already a task and stays in the converted column.',
    };
  }
  if (target.kind === 'CONVERTED') {
    return {
      code: 'CONVERSION_REQUIRED',
      message: 'Use Promote to Task to move an idea into this column.',
    };
  }
  const approved = stages.find((s) => s.kind === 'APPROVED');
  const pastApproval = approved && target.position >= approved.position;
  if (pastApproval && !approvalSatisfied(idea)) {
    return {
      code: 'APPROVAL_REQUIRED',
      message: 'This idea needs a reviewer approval before it can move here.',
    };
  }
  return null;
}

/** Midpoint ordering. Returns null when the gap is exhausted and the column needs renumbering. */
export function positionBetween(above?: number | null, below?: number | null): number | null {
  if (above == null && below == null) return 1024;
  if (above == null) return (below as number) - 1024;
  if (below == null) return above + 1024;
  return below - above < 1e-6 ? null : (above + below) / 2;
}
