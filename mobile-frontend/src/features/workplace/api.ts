import {z} from 'zod';

import {evaluateCapability, type CapabilityId, type OrganizationAnswers} from '../../access/capabilities';
import type {ApiResult} from '../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import type {IconName} from '../../design/components/Icon';
import type {ConfirmedScope} from '../workspaces/types';

export type MyWorkplaceFeatureKey =
  | 'profile'
  | 'attendance'
  | 'shifts'
  | 'leave'
  | 'holidays'
  | 'payslips'
  | 'expenses'
  | 'assets'
  | 'documents'
  | 'policies'
  | 'helpdesk'
  | 'grievances'
  | 'onboarding'
  | 'training'
  | 'requests'
  | 'reports';

export type WorkplaceSectionKey = 'overview' | MyWorkplaceFeatureKey;

export interface WorkplaceSectionMeta {
  readonly key: MyWorkplaceFeatureKey;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly icon: IconName;
  readonly capability: CapabilityId;
}

export const WORKPLACE_SECTIONS: ReadonlyArray<WorkplaceSectionMeta> = [
  {
    key: 'requests',
    label: 'My Requests & Approvals',
    shortLabel: 'Requests',
    subtitle: 'Unified leave, WFH, regularization, expense & ticket progress',
    icon: 'list-checks',
    capability: 'workplace.requests',
  },
  {
    key: 'profile',
    label: 'My Profile',
    shortLabel: 'Profile',
    subtitle: 'Employment details, emergency contact & correction requests',
    icon: 'user',
    capability: 'workplace.profile',
  },
  {
    key: 'attendance',
    label: 'My Attendance',
    shortLabel: 'Attendance',
    subtitle: 'Daily punches, work mode & regularization',
    icon: 'clock',
    capability: 'workplace.attendance',
  },
  {
    key: 'shifts',
    label: 'My Shifts & Schedule',
    shortLabel: 'Shifts',
    subtitle: 'Weekly schedule & claimable open shifts',
    icon: 'calendar',
    capability: 'workplace.shifts',
  },
  {
    key: 'leave',
    label: 'My Leave',
    shortLabel: 'Leave',
    subtitle: 'Balances, applications & cancellations',
    icon: 'calendar',
    capability: 'workplace.leave',
  },
  {
    key: 'holidays',
    label: 'My Holidays',
    shortLabel: 'Holidays',
    subtitle: 'Applicable company & regional holiday calendars',
    icon: 'sparkles',
    capability: 'workplace.holidays',
  },
  {
    key: 'payslips',
    label: 'My Payslips & Tax',
    shortLabel: 'Payslips',
    subtitle: 'Published monthly pay statements & tax declarations',
    icon: 'file-text',
    capability: 'workplace.payslips',
  },
  {
    key: 'expenses',
    label: 'My Expenses & Benefits',
    shortLabel: 'Expenses',
    subtitle: 'Reimbursement claims, benefits & approved loans',
    icon: 'copy',
    capability: 'workplace.expenses',
  },
  {
    key: 'assets',
    label: 'My Assigned Assets',
    shortLabel: 'Assets',
    subtitle: 'Issued hardware & receipt acknowledgments',
    icon: 'monitor',
    capability: 'workplace.assets',
  },
  {
    key: 'documents',
    label: 'My Documents',
    shortLabel: 'Documents',
    subtitle: 'Non-confidential shared records & acknowledgments',
    icon: 'folder',
    capability: 'workplace.documents',
  },
  {
    key: 'policies',
    label: 'Company Policies',
    shortLabel: 'Policies',
    subtitle: 'Handbooks & workforce policy acknowledgments',
    icon: 'shield',
    capability: 'workplace.policies',
  },
  {
    key: 'helpdesk',
    label: 'HR Helpdesk',
    shortLabel: 'Helpdesk',
    subtitle: 'Support, letter & payroll requests',
    icon: 'info',
    capability: 'workplace.helpdesk',
  },
  {
    key: 'grievances',
    label: 'Confidential Grievances',
    shortLabel: 'Grievances',
    subtitle: 'Encrypted confidential or anonymous workplace reports',
    icon: 'lock',
    capability: 'workplace.grievances',
  },
  {
    key: 'onboarding',
    label: 'My Onboarding',
    shortLabel: 'Onboarding',
    subtitle: 'Personal joining plan & assigned tasks',
    icon: 'check-circle',
    capability: 'workplace.onboarding',
  },
  {
    key: 'training',
    label: 'My Training & Skills',
    shortLabel: 'Training',
    subtitle: 'Enrolled programs, certifications & skills',
    icon: 'star',
    capability: 'workplace.training',
  },
  {
    key: 'reports',
    label: 'My Personal Reports',
    shortLabel: 'Reports',
    subtitle: 'Personal task activity & saved report metrics',
    icon: 'chart',
    capability: 'workplace.reports',
  },
];

export function accessibleWorkplaceSections(
  scope: ConfirmedScope | null,
  orgAnswers: OrganizationAnswers,
  serverFeatures?: Readonly<Record<string, boolean>> | null,
): WorkplaceSectionMeta[] {
  return WORKPLACE_SECTIONS.filter(meta => {
    if (evaluateCapability(meta.capability, scope, orgAnswers) !== 'allowed') {
      return false;
    }
    if (serverFeatures != null && serverFeatures[meta.key] === false) {
      return false;
    }
    return true;
  });
}

const AnyRecordSchema = z.record(z.string(), z.any());

export const MyWorkplaceOverviewSchema = z
  .object({
    workspaceId: z.string(),
    workplaceAvailable: z.boolean().default(true),
    employeeLinked: z.boolean().default(false),
    employee: z
      .object({
        id: z.string(),
        employeeCode: z.string(),
        fullName: z.string(),
        designation: z.string().nullable().optional(),
        workEmail: z.string().nullable().optional(),
        workMode: z.string().nullable().optional(),
        workLocation: z.string().nullable().optional(),
        joiningDate: z.string().nullable().optional(),
        employmentType: z.string().nullable().optional(),
        status: z.string().nullable().optional(),
        department: z.object({id: z.string(), name: z.string()}).nullable().optional(),
        branch: z.object({id: z.string(), name: z.string(), city: z.string().nullable().optional()}).nullable().optional(),
        primaryManagerEmployee: z
          .object({id: z.string(), employeeCode: z.string(), fullName: z.string(), designation: z.string().nullable().optional()})
          .nullable()
          .optional(),
      })
      .nullable()
      .optional(),
    features: z.record(z.string(), z.boolean()).default({}),
    enabledFeatures: z.array(z.string()).default([]),
    config: z
      .object({
        enabled: z.boolean().optional(),
        allowProfileSelfEdit: z.boolean().optional(),
        requireApprovalForProfileCorrection: z.boolean().optional(),
        features: z.record(z.string(), z.boolean()).optional(),
      })
      .passthrough()
      .optional(),
    permissions: z
      .object({
        canEditOwnProfile: z.boolean().optional(),
        canApplyLeave: z.boolean().optional(),
        canSubmitCorrection: z.boolean().optional(),
        canSubmitWorkforceRequest: z.boolean().optional(),
        canSubmitExpense: z.boolean().optional(),
        canSubmitHelpdesk: z.boolean().optional(),
        canSubmitGrievance: z.boolean().optional(),
      })
      .passthrough()
      .optional(),
    summaries: z.record(z.string(), z.any()).optional(),
  })
  .passthrough();

export type MyWorkplaceOverview = z.infer<typeof MyWorkplaceOverviewSchema>;

const FlexItemsSchema = z
  .object({
    items: z.array(AnyRecordSchema).default([]),
  })
  .passthrough();

const FlexArrayOrItemsSchema = z.union([z.array(AnyRecordSchema), AnyRecordSchema]);

export async function fetchMyWorkplaceOverview(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<MyWorkplaceOverview> | null> {
  return scopedRead(scope, apiPaths.workspaceMyWorkplaceOverview(scope.workspaceId), MyWorkplaceOverviewSchema, {signal});
}

export async function fetchMyWorkplaceSectionData(
  scope: ConfirmedScope,
  section: MyWorkplaceFeatureKey,
  query?: Record<string, string | number | undefined>,
  signal?: AbortSignal,
): Promise<ApiResult<Record<string, unknown> | Array<Record<string, unknown>>> | null> {
  const pathBySection: Record<MyWorkplaceFeatureKey, string> = {
    profile: apiPaths.workspaceMyWorkplaceProfile(scope.workspaceId),
    attendance: apiPaths.workspaceMyWorkplaceAttendance(scope.workspaceId),
    shifts: apiPaths.workspaceMyWorkplaceShifts(scope.workspaceId),
    leave: apiPaths.workspaceMyWorkplaceLeave(scope.workspaceId),
    holidays: apiPaths.workspaceMyWorkplaceHolidays(scope.workspaceId),
    payslips: apiPaths.workspaceMyWorkplacePayslips(scope.workspaceId),
    expenses: apiPaths.workspaceMyWorkplaceExpenses(scope.workspaceId),
    assets: apiPaths.workspaceMyWorkplaceAssets(scope.workspaceId),
    documents: apiPaths.workspaceMyWorkplaceDocuments(scope.workspaceId),
    policies: apiPaths.workspaceMyWorkplacePolicies(scope.workspaceId),
    helpdesk: apiPaths.workspaceMyWorkplaceHelpdesk(scope.workspaceId),
    grievances: apiPaths.workspaceMyWorkplaceGrievances(scope.workspaceId),
    onboarding: apiPaths.workspaceMyWorkplaceOnboarding(scope.workspaceId),
    training: apiPaths.workspaceMyWorkplaceTraining(scope.workspaceId),
    requests: apiPaths.workspaceMyWorkplaceRequests(scope.workspaceId),
    reports: apiPaths.workspaceMyWorkplaceReports(scope.workspaceId),
  };
  return scopedRead(scope, pathBySection[section], FlexArrayOrItemsSchema, {
    ...(query !== undefined ? {query} : {}),
    ...(signal !== undefined ? {signal} : {}),
  });
}

export async function fetchMyTaxDeclarations(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<Record<string, unknown> | Array<Record<string, unknown>>> | null> {
  return scopedRead(scope, apiPaths.workspaceMyWorkplaceTaxDeclarations(scope.workspaceId), FlexArrayOrItemsSchema, {signal});
}

export async function patchMyWorkplaceProfile(
  scope: ConfirmedScope,
  body: Record<string, unknown>,
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceMyWorkplaceProfile(scope.workspaceId), AnyRecordSchema, {method: 'PATCH', body});
}

export async function postMyWorkplaceProfileCorrection(
  scope: ConfirmedScope,
  body: {section: 'EMPLOYMENT' | 'PERSONAL' | 'BANK' | 'TAX'; requestedChanges: Record<string, unknown>; reason: string},
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceMyWorkplaceProfileCorrections(scope.workspaceId), AnyRecordSchema, {
    method: 'POST',
    body,
  });
}

export async function postMyWorkplaceAttendanceCorrection(
  scope: ConfirmedScope,
  body: {targetDate: string; requestedCheckInAt?: string; requestedCheckOutAt?: string; correctionCategory?: string; reason: string},
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceMyWorkplaceAttendanceCorrections(scope.workspaceId), AnyRecordSchema, {
    method: 'POST',
    body,
  });
}

export async function postMyWorkplaceLeaveApply(
  scope: ConfirmedScope,
  body: {leaveTypeId?: string; leaveType?: string; startDate: string; endDate: string; durationMode?: 'FULL_DAY' | 'HALF_DAY' | 'HOURLY'; reason?: string},
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceMyWorkplaceLeave(scope.workspaceId), AnyRecordSchema, {method: 'POST', body});
}

export async function postMyWorkplaceLeaveCancel(
  scope: ConfirmedScope,
  leaveId: string,
  note?: string,
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceMyWorkplaceLeaveCancel(scope.workspaceId, leaveId), AnyRecordSchema, {
    method: 'POST',
    body: note ? {note} : {},
  });
}

export async function postMyWorkplaceTaxDeclaration(
  scope: ConfirmedScope,
  body: {fiscalYear: string; taxRegime: 'NEW_REGIME' | 'OLD_REGIME'; declarations: Record<string, unknown>; totalDeclaredAmount?: number},
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceMyWorkplaceTaxDeclarations(scope.workspaceId), AnyRecordSchema, {
    method: 'POST',
    body,
  });
}

export async function postMyWorkplaceExpenseClaim(
  scope: ConfirmedScope,
  body: {categoryId: string; title: string; amount: number; expenseDate: string; merchant?: string; description?: string},
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceMyWorkplaceExpenses(scope.workspaceId), AnyRecordSchema, {method: 'POST', body});
}

export async function postMyWorkplaceAcknowledge(
  scope: ConfirmedScope,
  kind: 'asset' | 'document' | 'policy',
  itemId: string,
  note?: string,
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  const path =
    kind === 'asset'
      ? apiPaths.workspaceMyWorkplaceAssetAck(scope.workspaceId, itemId)
      : kind === 'document'
        ? apiPaths.workspaceMyWorkplaceDocumentAck(scope.workspaceId, itemId)
        : apiPaths.workspaceMyWorkplacePolicyAck(scope.workspaceId, itemId);
  return scopedWrite(scope, path, AnyRecordSchema, {method: 'POST', body: note ? {note} : {}});
}

export async function postMyWorkplaceHelpdeskTicket(
  scope: ConfirmedScope,
  body: {category: string; subject: string; description: string; priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'},
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceMyWorkplaceHelpdesk(scope.workspaceId), AnyRecordSchema, {method: 'POST', body});
}

export async function postMyWorkplaceHelpdeskReply(
  scope: ConfirmedScope,
  ticketId: string,
  message: string,
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceMyWorkplaceHelpdeskReply(scope.workspaceId, ticketId), AnyRecordSchema, {
    method: 'POST',
    body: {message},
  });
}

export async function postMyWorkplaceGrievance(
  scope: ConfirmedScope,
  body: {category: string; severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'; description: string; isAnonymous?: boolean},
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceMyWorkplaceGrievances(scope.workspaceId), AnyRecordSchema, {method: 'POST', body});
}

export async function postMyWorkplaceOnboardingTaskComplete(
  scope: ConfirmedScope,
  taskId: string,
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED',
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(
    scope,
    apiPaths.workspaceMyWorkplaceOnboardingTaskComplete(scope.workspaceId, taskId),
    AnyRecordSchema,
    {method: 'POST', body: {status}},
  );
}

export async function postMyWorkplaceTrainingProgress(
  scope: ConfirmedScope,
  enrollmentId: string,
  body: {status: 'ENROLLED' | 'IN_PROGRESS' | 'COMPLETED'; progressPercent?: number},
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(
    scope,
    apiPaths.workspaceMyWorkplaceTrainingProgress(scope.workspaceId, enrollmentId),
    AnyRecordSchema,
    {method: 'POST', body},
  );
}

export async function postMyWorkplaceWorkforceRequest(
  scope: ConfirmedScope,
  body: {
    requestType: 'WORK_FROM_HOME' | 'ON_DUTY' | 'OVERTIME' | 'SHIFT_CHANGE' | 'OPEN_SHIFT_CLAIM' | 'ATTENDANCE_REGULARIZATION';
    title?: string;
    targetDate?: string;
    openShiftId?: string;
    reason?: string;
  },
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceMyWorkplaceWorkforceRequest(scope.workspaceId), AnyRecordSchema, {
    method: 'POST',
    body,
  });
}

export async function postMyWorkplaceWorkforceWithdraw(
  scope: ConfirmedScope,
  requestId: string,
  note?: string,
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(
    scope,
    apiPaths.workspaceMyWorkplaceWorkforceWithdraw(scope.workspaceId, requestId),
    AnyRecordSchema,
    {method: 'POST', body: note ? {note} : {}},
  );
}

export {FlexItemsSchema};
