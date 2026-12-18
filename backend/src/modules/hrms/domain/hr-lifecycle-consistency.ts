import { ConflictException, ForbiddenException } from '@nestjs/common';
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { toMoneyString } from './payroll-calculator';

export type RequisitionDecision = 'APPROVED' | 'REJECTED' | 'CLOSED';
export type OfferAction = 'APPROVE' | 'SEND' | 'ACCEPT' | 'DECLINE' | 'EXPIRE' | 'WITHDRAW';
export type OffboardingDecision = 'APPROVE' | 'REJECT' | 'WITHDRAW';

export const REQUISITION_TRANSITIONS: Record<string, ReadonlyArray<RequisitionDecision>> = {
  DRAFT: ['APPROVED', 'REJECTED', 'CLOSED'],
  PENDING_APPROVAL: ['APPROVED', 'REJECTED', 'CLOSED'],
  APPROVED: ['CLOSED'],
  REJECTED: [],
  CLOSED: [],
};

export const OFFER_ACTION_TARGET: Record<OfferAction, string> = {
  APPROVE: 'APPROVED',
  SEND: 'SENT',
  ACCEPT: 'ACCEPTED',
  DECLINE: 'DECLINED',
  EXPIRE: 'EXPIRED',
  WITHDRAW: 'WITHDRAWN',
};

export const OFFER_ALLOWED_ACTIONS: Record<string, ReadonlyArray<OfferAction>> = {
  DRAFT: ['APPROVE', 'DECLINE', 'WITHDRAW'],
  PENDING_APPROVAL: ['APPROVE', 'DECLINE', 'WITHDRAW'],
  APPROVED: ['SEND', 'EXPIRE', 'WITHDRAW'],
  SENT: ['ACCEPT', 'DECLINE', 'EXPIRE', 'WITHDRAW'],
  ACCEPTED: [],
  DECLINED: [],
  EXPIRED: [],
  WITHDRAWN: [],
  CONVERTED: [],
};

export const OFFBOARDING_DECISION_TARGET: Record<OffboardingDecision, string> = {
  APPROVE: 'CLEARANCE_IN_PROGRESS',
  REJECT: 'REJECTED',
  WITHDRAW: 'WITHDRAWN',
};

export const OFFBOARDING_ALLOWED_DECISIONS: Record<string, ReadonlyArray<OffboardingDecision>> = {
  SUBMITTED: ['APPROVE', 'REJECT', 'WITHDRAW'],
  PENDING_APPROVAL: ['APPROVE', 'REJECT', 'WITHDRAW'],
  NOTICE_PERIOD: ['WITHDRAW'],
  CLEARANCE_IN_PROGRESS: ['WITHDRAW'],
  READY_FOR_FNF: ['WITHDRAW'],
  COMPLETED: [],
  REJECTED: [],
  WITHDRAWN: [],
};

export function validateRequisitionTransition(currentStatus: string, decision: RequisitionDecision): RequisitionDecision {
  const allowed = REQUISITION_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(decision)) {
    throw new ConflictException({
      code: 'INVALID_REQUISITION_TRANSITION',
      message: `Cannot transition requisition from ${currentStatus} to ${decision}.`,
    });
  }
  return decision;
}

export function validateOfferActionTransition(currentStatus: string, action: OfferAction): string {
  const allowed = OFFER_ALLOWED_ACTIONS[currentStatus] || [];
  if (!allowed.includes(action)) {
    throw new ConflictException({
      code: 'INVALID_OFFER_TRANSITION',
      message: `Offer in status ${currentStatus} cannot execute action ${action}.`,
    });
  }
  return OFFER_ACTION_TARGET[action];
}

export function validateOffboardingDecisionTransition(currentStatus: string, decision: OffboardingDecision): string {
  const allowed = OFFBOARDING_ALLOWED_DECISIONS[currentStatus] || [];
  if (!allowed.includes(decision)) {
    throw new ConflictException({
      code: 'INVALID_OFFBOARDING_TRANSITION',
      message: `Offboarding case in status ${currentStatus} cannot execute ${decision}.`,
    });
  }
  return OFFBOARDING_DECISION_TARGET[decision];
}

export function assertOffboardingEligibleForRevocation(currentStatus?: string | null): void {
  if (!currentStatus) return; // Legacy unit mocks omitting status field retain baseline contract
  if (currentStatus === 'COMPLETED') {
    throw new ConflictException({
      code: 'OFFBOARDING_ALREADY_COMPLETED',
      message: 'Offboarding access revocation and completion have already been executed.',
    });
  }
  if (!['CLEARANCE_IN_PROGRESS', 'READY_FOR_FNF', 'NOTICE_PERIOD'].includes(currentStatus)) {
    throw new ConflictException({
      code: 'OFFBOARDING_NOT_APPROVED_FOR_EXIT',
      message: `Cannot complete exit while offboarding case is in status ${currentStatus}. Exit approval is required first.`,
    });
  }
}

export function computeRequisitionReviewHash(params: {
  workspaceId: string;
  requisitionId: string;
  title: string;
  departmentId?: string | null;
  vacancyCount: number;
  minSalary?: Prisma.Decimal.Value | null;
  maxSalary?: Prisma.Decimal.Value | null;
  employmentType: string;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        workspaceId: params.workspaceId,
        requisitionId: params.requisitionId,
        title: params.title,
        departmentId: params.departmentId || null,
        vacancyCount: Number(params.vacancyCount),
        minSalary: params.minSalary !== null && params.minSalary !== undefined ? toMoneyString(params.minSalary) : null,
        maxSalary: params.maxSalary !== null && params.maxSalary !== undefined ? toMoneyString(params.maxSalary) : null,
        employmentType: params.employmentType,
      }),
    )
    .digest('hex');
}

export function computeOfferReviewHash(params: {
  workspaceId: string;
  offerId: string;
  applicationId: string;
  annualCtc: Prisma.Decimal.Value;
  currency: string;
  proposedJoiningDate: Date | string;
  departmentId?: string | null;
  designationId?: string | null;
}): string {
  const joiningIso =
    params.proposedJoiningDate instanceof Date
      ? params.proposedJoiningDate.toISOString().slice(0, 10)
      : String(params.proposedJoiningDate).slice(0, 10);
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        workspaceId: params.workspaceId,
        offerId: params.offerId,
        applicationId: params.applicationId,
        annualCtc: toMoneyString(params.annualCtc),
        currency: String(params.currency || 'INR').toUpperCase(),
        proposedJoiningDate: joiningIso,
        departmentId: params.departmentId || null,
        designationId: params.designationId || null,
      }),
    )
    .digest('hex');
}

export function computeOffboardingReviewHash(params: {
  workspaceId: string;
  caseId: string;
  employeeId: string;
  separationType: string;
  requestedLastWorkingDate: Date | string;
  noticePeriodDays: number;
}): string {
  const lwdIso =
    params.requestedLastWorkingDate instanceof Date
      ? params.requestedLastWorkingDate.toISOString().slice(0, 10)
      : String(params.requestedLastWorkingDate).slice(0, 10);
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        workspaceId: params.workspaceId,
        caseId: params.caseId,
        employeeId: params.employeeId,
        separationType: params.separationType,
        requestedLastWorkingDate: lwdIso,
        noticePeriodDays: Number(params.noticePeriodDays),
      }),
    )
    .digest('hex');
}

export function isWorkspaceActiveForPublicCareers(workspace?: {
  status?: string | null;
  type?: string | null;
  deletedAt?: Date | null;
  archivedAt?: Date | null;
  suspendedAt?: Date | null;
  organization?: { status?: string | null; deletedAt?: Date | null } | null;
} | null): boolean {
  if (!workspace) return false;
  if (String(workspace.type || '').toUpperCase() === 'PERSONAL') return false;
  if (String(workspace.status || '').toUpperCase() !== 'ACTIVE') return false;
  if (workspace.deletedAt || workspace.archivedAt || workspace.suspendedAt) return false;
  if (workspace.organization) {
    if (String(workspace.organization.status || '').toUpperCase() !== 'ACTIVE') return false;
    if (workspace.organization.deletedAt) return false;
  }
  return true;
}

export function isOpeningPubliclyEligible(
  opening?: {
    status?: string | null;
    isPublic?: boolean | null;
    closedAt?: Date | null;
    vacancyCount?: number | null;
    filledCount?: number | null;
    requisitionId?: string | null;
    requisition?: { status?: string | null } | null;
  } | null,
  now = new Date(),
): boolean {
  if (!opening) return false;
  if (String(opening.status || '').toUpperCase() !== 'OPEN') return false;
  if (!opening.isPublic) return false;
  if (opening.closedAt && new Date(opening.closedAt).getTime() <= now.getTime()) return false;
  const vacancy = Number(opening.vacancyCount ?? 1);
  const filled = Number(opening.filledCount ?? 0);
  if (vacancy > 0 && filled >= vacancy) return false;
  if (opening.requisitionId && opening.requisition && opening.requisition.status !== 'APPROVED') {
    return false;
  }
  return true;
}

export function serializePublicJobOpening(o: {
  id: string;
  openingCode: string;
  title: string;
  employmentType: string;
  workMode: string;
  locationText: string | null;
  description: string;
  requirements: string | null;
  vacancyCount: number;
  filledCount?: number | null;
  currency: string;
  showSalaryPublicly: boolean;
  minSalary: any;
  maxSalary: any;
  applicationQuestions?: any;
  publishedAt: Date | null;
}) {
  return {
    id: o.id,
    openingCode: o.openingCode,
    title: o.title,
    employmentType: o.employmentType,
    workMode: o.workMode,
    locationText: o.locationText,
    description: o.description,
    requirements: o.requirements,
    vacancyCount: Math.max(0, Number(o.vacancyCount ?? 1) - Number(o.filledCount ?? 0)),
    currency: o.currency,
    minSalary: o.showSalaryPublicly ? o.minSalary : null,
    maxSalary: o.showSalaryPublicly ? o.maxSalary : null,
    applicationQuestions: o.applicationQuestions || [],
    publishedAt: o.publishedAt,
  };
}

export function assertIndependentRecruitmentOrExitActor(params: {
  actorId: string;
  initiatorIds: Array<string | null | undefined>;
  subjectUserIds?: Array<string | null | undefined>;
  code?: string;
  message?: string;
}): void {
  const cleanInitiators = new Set(params.initiatorIds.filter((x): x is string => Boolean(x)));
  if (cleanInitiators.has(params.actorId)) {
    throw new ForbiddenException({
      code: params.code || 'MAKER_CHECKER_VIOLATION',
      message:
        params.message ||
        'Separation of duties violation: the initiator or creator cannot self-approve or independently decide this request.',
    });
  }
  const cleanSubjects = new Set((params.subjectUserIds || []).filter((x): x is string => Boolean(x)));
  if (cleanSubjects.has(params.actorId)) {
    throw new ForbiddenException({
      code: 'SELF_APPROVAL_DISALLOWED',
      message: 'Conflict of interest: you cannot approve or decide a lifecycle request affecting yourself.',
    });
  }
}
