import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

const nstr = z.string().nullable().optional();

export const HrmsSubscriptionStateSchema = z.object({
  available: z.boolean(),
  isPersonal: z.boolean(),
  status: z.string(),
  access: z.string(),
  seatLimit: z.number().nullable().optional(),
  seatsUsed: z.number().default(0),
  trialDaysLeft: z.number().nullable().optional(),
  reason: nstr,
});
export type HrmsSubscriptionState = z.infer<typeof HrmsSubscriptionStateSchema>;

export const HrmsDashboardSchema = z.object({
  subscription: HrmsSubscriptionStateSchema,
  summary: z.object({
    totalHeadcount: z.number(),
    activeCount: z.number(),
    probationCount: z.number(),
    internshipCount: z.number(),
    contractualCount: z.number(),
    withLoginAccount: z.number(),
    withoutLoginAccount: z.number(),
    departmentsCount: z.number(),
    branchesCount: z.number(),
    expiringDocumentsCount: z.number(),
    pendingAcknowledgmentsCount: z.number(),
  }),
  departmentBreakdown: z
    .array(z.object({id: z.string(), name: z.string(), count: z.number()}))
    .default([]),
  expiringDocuments: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        category: z.string(),
        daysUntilExpiry: z.number().nullable().optional(),
        computedStatus: nstr,
        employee: z.object({id: z.string(), employeeCode: z.string(), fullName: z.string()}).nullable().optional(),
      }),
    )
    .default([]),
});
export type HrmsDashboard = z.infer<typeof HrmsDashboardSchema>;

export const HrmsEmployeeItemSchema = z.object({
  id: z.string(),
  employeeCode: z.string(),
  fullName: z.string(),
  email: nstr,
  workEmail: nstr,
  phoneNumber: nstr,
  designation: nstr,
  employmentType: z.string(),
  status: z.string(),
  joiningDate: nstr,
  probationEndDate: nstr,
  hasLoginAccount: z.boolean().optional(),
  department: z.object({id: z.string(), name: z.string()}).nullable().optional(),
  branch: z.object({id: z.string(), name: z.string()}).nullable().optional(),
  legalEntity: z.object({id: z.string(), name: z.string()}).nullable().optional(),
  jobGrade: z.object({id: z.string(), code: z.string(), name: z.string()}).nullable().optional(),
  primaryManagerEmployee: z
    .object({id: z.string(), employeeCode: z.string(), fullName: z.string(), designation: nstr})
    .nullable()
    .optional(),
  secondaryManagerEmployee: z
    .object({id: z.string(), employeeCode: z.string(), fullName: z.string(), designation: nstr})
    .nullable()
    .optional(),
  bankDetails: z.record(z.string(), z.unknown()).nullable().optional(),
  confidentialInfo: z.record(z.string(), z.unknown()).nullable().optional(),
  employmentHistory: z
    .array(
      z.object({
        id: z.string(),
        changeType: z.string(),
        effectiveDate: z.string(),
        reason: nstr,
      }),
    )
    .optional(),
});
export type HrmsEmployeeItem = z.infer<typeof HrmsEmployeeItemSchema>;

export const HrmsDirectorySchema = z.object({
  items: z.array(HrmsEmployeeItemSchema),
  total: z.number(),
  page: z.number(),
  pageSize: z.number(),
  totalPages: z.number(),
});
export type HrmsDirectory = z.infer<typeof HrmsDirectorySchema>;

export const HrmsDocumentSchema = z.object({
  id: z.string(),
  employeeId: z.string(),
  title: z.string(),
  category: z.string(),
  expiryDate: nstr,
  currentVersion: z.number().default(1),
  isConfidential: z.boolean().default(false),
  requiresAcknowledgment: z.boolean().default(false),
  acknowledgedAt: nstr,
  computedStatus: nstr,
  daysUntilExpiry: z.number().nullable().optional(),
  employee: z.object({id: z.string(), employeeCode: z.string(), fullName: z.string()}).nullable().optional(),
});
export type HrmsDocument = z.infer<typeof HrmsDocumentSchema>;
export const HrmsDocumentListSchema = z.array(HrmsDocumentSchema);

export const HrmsOrgChartSchema = z.object({
  totalEmployees: z.number(),
  totalDepartments: z.number(),
  totalBranches: z.number(),
  reportingTree: z.array(z.any()),
});
export type HrmsOrgChart = z.infer<typeof HrmsOrgChartSchema>;

export function fetchHrmsStatus(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsSubscriptionState> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsStatus(scope.workspaceId), HrmsSubscriptionStateSchema, {signal});
}

export function fetchHrmsDashboard(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsDashboard> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsDashboard(scope.workspaceId), HrmsDashboardSchema, {signal});
}

export function fetchHrmsDirectory(
  scope: ConfirmedScope,
  query?: {search?: string | undefined; status?: string | undefined; pageSize?: number | undefined},
  signal?: AbortSignal,
): Promise<ApiResult<HrmsDirectory> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsEmployees(scope.workspaceId), HrmsDirectorySchema, {
    signal,
    query: {search: query?.search, status: query?.status, pageSize: query?.pageSize ?? 50},
  });
}

export function fetchHrmsEmployee(
  scope: ConfirmedScope,
  employeeId: string,
  revealConfidential = false,
  signal?: AbortSignal,
): Promise<ApiResult<HrmsEmployeeItem> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceHrmsEmployee(scope.workspaceId, employeeId),
    HrmsEmployeeItemSchema,
    revealConfidential ? {signal, query: {revealConfidential: 'true'}} : {signal},
  );
}

export function fetchHrmsOrgChart(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsOrgChart> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsOrgChart(scope.workspaceId), HrmsOrgChartSchema, {signal});
}

export function fetchHrmsDocuments(
  scope: ConfirmedScope,
  query?: {employeeId?: string | undefined; status?: string | undefined},
  signal?: AbortSignal,
): Promise<ApiResult<HrmsDocument[]> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceHrmsDocuments(scope.workspaceId),
    HrmsDocumentListSchema,
    query ? {signal, query} : {signal},
  );
}

export function acknowledgeHrmsDocument(
  scope: ConfirmedScope,
  documentId: string,
): Promise<ScopedWriteResult<HrmsDocument>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsDocumentAcknowledge(scope.workspaceId, documentId), HrmsDocumentSchema, {
    method: 'POST',
    body: {},
  });
}

// ---- Workforce Management (Leave, Shifts, Roster, Requests, Policies) ----

export const HrmsLeaveDashboardSchema = z.object({
  year: z.number(),
  myEmployeeId: nstr,
  leaveTypes: z.array(z.object({id: z.string(), code: z.string(), name: z.string(), allowHalfDay: z.boolean().default(true), allowHourly: z.boolean().default(false)}).passthrough()).default([]),
  myBalances: z.array(z.object({id: z.string(), used: z.number(), pending: z.number(), available: z.number(), leaveType: z.object({id: z.string(), code: z.string(), name: z.string()}).optional()}).passthrough()).default([]),
  summary: z.object({
    pendingCount: z.number(),
    onLeaveTodayCount: z.number(),
    upcomingCount: z.number(),
    totalAvailableDays: z.number(),
  }),
  pendingRequests: z.array(z.any()).default([]),
  upcomingHolidays: z.array(z.any()).default([]),
});
export type HrmsLeaveDashboard = z.infer<typeof HrmsLeaveDashboardSchema>;

export const HrmsLeaveRequestSchema = z.object({
  id: z.string(),
  employeeId: z.string(),
  leaveType: z.string(),
  durationMode: z.string().default('FULL_DAY'),
  startDate: z.string(),
  endDate: z.string(),
  startTime: nstr,
  endTime: nstr,
  totalDays: z.number(),
  sandwichDaysCount: z.number().default(0),
  reason: nstr,
  status: z.string(),
  employee: z.object({id: z.string(), fullName: z.string(), employeeCode: z.string()}).nullable().optional(),
  leaveTypeConfig: z.object({id: z.string(), code: z.string(), name: z.string()}).nullable().optional(),
}).passthrough();
export type HrmsLeaveRequestItem = z.infer<typeof HrmsLeaveRequestSchema>;

export const HrmsHolidayItemSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    date: z.string(),
    isOptional: z.boolean().default(false),
    isHalfDay: z.boolean().optional(),
    description: nstr,
  })
  .passthrough();
export type HrmsHolidayItem = z.infer<typeof HrmsHolidayItemSchema>;

export const HrmsHolidayCalendarSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    year: z.number(),
    scopeType: z.string().optional(),
    isDefault: z.boolean().optional(),
    branch: z.object({id: z.string(), name: z.string()}).nullable().optional(),
    department: z.object({id: z.string(), name: z.string()}).nullable().optional(),
    holidays: z.array(HrmsHolidayItemSchema).default([]),
  })
  .passthrough();
export type HrmsHolidayCalendar = z.infer<typeof HrmsHolidayCalendarSchema>;

export const HrmsRosterSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    view: z.string().optional(),
    dateKeys: z.array(z.string()),
    shifts: z.array(z.any()),
    rows: z.array(z.any()),
    draftCount: z.number().optional(),
  })
  .passthrough();
export type HrmsRoster = z.infer<typeof HrmsRosterSchema>;

export const HrmsWorkforceRequestSchema = z
  .object({
    id: z.string(),
    employeeId: z.string(),
    requestType: z.string(),
    title: z.string(),
    targetDate: nstr,
    targetEmployeeId: nstr,
    peerStatus: nstr,
    status: z.string(),
    reason: nstr,
    employee: z.object({id: z.string(), fullName: z.string(), employeeCode: z.string()}).nullable().optional(),
    targetEmployee: z.object({id: z.string(), fullName: z.string(), employeeCode: z.string()}).nullable().optional(),
  })
  .passthrough();
export type HrmsWorkforceRequest = z.infer<typeof HrmsWorkforceRequestSchema>;

export const HrmsOpenShiftSchema = z
  .object({
    id: z.string(),
    shiftId: z.string(),
    date: z.string(),
    workMode: z.string().default('ON_SITE'),
    slotsRequired: z.number().default(1),
    slotsFilled: z.number().default(0),
    status: z.string(),
    isEmergency: z.boolean().default(false),
    claimMode: z.string().default('APPROVAL_REQUIRED'),
    notes: nstr,
    shift: z
      .object({
        id: z.string(),
        code: z.string(),
        name: z.string(),
        startTime: z.string(),
        endTime: z.string(),
        isOvernight: z.boolean().optional(),
      })
      .nullable()
      .optional(),
  })
  .passthrough();
export type HrmsOpenShift = z.infer<typeof HrmsOpenShiftSchema>;

export const HrmsAvailabilitySchema = z
  .object({
    employeeId: z.string(),
    preferredShiftIds: z.array(z.string()).default([]),
    availableDays: z.array(z.number()).default([1, 2, 3, 4, 5]),
    unavailableDays: z.array(z.number()).default([]),
    preferredOffDays: z.array(z.number()).default([6, 7]),
    overtimeOptIn: z.boolean().default(false),
    notes: nstr,
  })
  .passthrough();
export type HrmsAvailability = z.infer<typeof HrmsAvailabilitySchema>;

export const HrmsSchedulingCoverageSchema = z
  .object({
    avgCoveragePercent: z.number().default(100),
    understaffedCount: z.number().default(0),
    unassignedEmployeesCount: z.number().default(0),
    cells: z.array(z.any()).default([]),
  })
  .passthrough();
export type HrmsSchedulingCoverage = z.infer<typeof HrmsSchedulingCoverageSchema>;

export const HrmsSchedulingConflictsSchema = z
  .object({
    counts: z
      .object({
        total: z.number().default(0),
        blocking: z.number().default(0),
        warnings: z.number().default(0),
      })
      .optional(),
    blocking: z.array(z.any()).default([]),
    warnings: z.array(z.any()).default([]),
  })
  .passthrough();
export type HrmsSchedulingConflicts = z.infer<typeof HrmsSchedulingConflictsSchema>;

export const HrmsPolicySchema = z.object({
  id: z.string(),
  code: z.string(),
  title: z.string(),
  category: z.string(),
  version: z.number(),
  scopeType: z.string(),
  summary: nstr,
  content: z.string(),
  requiresAcknowledgment: z.boolean(),
  acknowledgedByMe: z.boolean().optional(),
  appliesToMe: z.boolean().optional(),
  effectiveFrom: z.string(),
  contentHash: z.string().optional(),
  hasContent: z.boolean().optional(),
  canAcknowledge: z.boolean().optional(),
  myAcknowledgedAt: nstr,
}).passthrough();
export type HrmsPolicy = z.infer<typeof HrmsPolicySchema>;

export function fetchHrmsLeaveDashboard(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsLeaveDashboard> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsLeaveDashboard(scope.workspaceId), HrmsLeaveDashboardSchema, {signal});
}

export function fetchHrmsLeaveRequests(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsLeaveRequestItem[]> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsLeaveRequests(scope.workspaceId), z.array(HrmsLeaveRequestSchema), {signal});
}

export function applyHrmsLeave(
  scope: ConfirmedScope,
  body: {leaveTypeId: string; startDate: string; endDate: string; durationMode?: string; halfDaySlot?: string; startTime?: string; endTime?: string; reason?: string},
): Promise<ScopedWriteResult<HrmsLeaveRequestItem>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsLeaveRequests(scope.workspaceId), HrmsLeaveRequestSchema, {method: 'POST', body});
}

export function decideHrmsLeave(
  scope: ConfirmedScope,
  leaveId: string,
  action: 'approve' | 'reject' | 'cancel',
  comment?: string,
): Promise<ScopedWriteResult<HrmsLeaveRequestItem>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsLeaveDecision(scope.workspaceId, leaveId, action), HrmsLeaveRequestSchema, {
    method: 'POST',
    body: comment ? {comment} : {},
  });
}

export function fetchHrmsRoster(
  scope: ConfirmedScope,
  query?: {view?: string; from?: string; to?: string; includeDrafts?: string},
  signal?: AbortSignal,
): Promise<ApiResult<HrmsRoster> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsRoster(scope.workspaceId), HrmsRosterSchema, query ? {signal, query} : {signal});
}

export function acknowledgeHrmsRoster(
  scope: ConfirmedScope,
  body: {from?: string; to?: string; publicationId?: string},
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsRosterAcknowledge(scope.workspaceId), z.any(), {
    method: 'POST',
    body,
  });
}

export function fetchHrmsWorkforceRequests(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsWorkforceRequest[]> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsWorkforceRequests(scope.workspaceId), z.array(HrmsWorkforceRequestSchema), {signal});
}

export function submitHrmsWorkforceRequest(
  scope: ConfirmedScope,
  body: {
    requestType: string;
    targetDate: string;
    targetEmployeeId?: string;
    shiftId?: string;
    openShiftId?: string;
    reason?: string;
    grantCompOff?: boolean;
    requestedMinutes?: number;
    workMode?: string;
  },
): Promise<ScopedWriteResult<HrmsWorkforceRequest>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsWorkforceRequests(scope.workspaceId), HrmsWorkforceRequestSchema, {method: 'POST', body});
}

export function decideHrmsWorkforceRequest(
  scope: ConfirmedScope,
  id: string,
  action: 'approve' | 'reject',
): Promise<ScopedWriteResult<HrmsWorkforceRequest>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsWorkforceDecision(scope.workspaceId, id, action), HrmsWorkforceRequestSchema, {
    method: 'POST',
    body: {},
  });
}

export function peerRespondHrmsWorkforceRequest(
  scope: ConfirmedScope,
  id: string,
  decision: 'ACCEPT' | 'DECLINE',
  comment?: string,
): Promise<ScopedWriteResult<HrmsWorkforceRequest>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsWorkforcePeerRespond(scope.workspaceId, id), HrmsWorkforceRequestSchema, {
    method: 'POST',
    body: comment ? {decision, comment} : {decision},
  });
}

export function withdrawHrmsWorkforceRequest(
  scope: ConfirmedScope,
  id: string,
  comment?: string,
): Promise<ScopedWriteResult<HrmsWorkforceRequest>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsWorkforceWithdraw(scope.workspaceId, id), HrmsWorkforceRequestSchema, {
    method: 'POST',
    body: comment ? {comment} : {},
  });
}

export function fetchHrmsOpenShifts(
  scope: ConfirmedScope,
  query?: {from?: string; to?: string; status?: string},
  signal?: AbortSignal,
): Promise<ApiResult<HrmsOpenShift[]> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsOpenShifts(scope.workspaceId), z.array(HrmsOpenShiftSchema), query ? {signal, query} : {signal});
}

export function claimHrmsOpenShift(
  scope: ConfirmedScope,
  openShiftId: string,
  reason?: string,
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsOpenShiftClaim(scope.workspaceId, openShiftId), z.any(), {
    method: 'POST',
    body: reason ? {reason} : {},
  });
}

export function fetchHrmsMyAvailability(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsAvailability> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsAvailabilityMe(scope.workspaceId), HrmsAvailabilitySchema, {signal});
}

export function saveHrmsMyAvailability(
  scope: ConfirmedScope,
  body: {preferredShiftIds?: string[]; availableDays?: number[]; unavailableDays?: number[]; preferredOffDays?: number[]; overtimeOptIn?: boolean; notes?: string},
): Promise<ScopedWriteResult<HrmsAvailability>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsAvailabilityMe(scope.workspaceId), HrmsAvailabilitySchema, {
    method: 'PUT',
    body,
  });
}

export function fetchHrmsSchedulingCoverage(
  scope: ConfirmedScope,
  query?: {from?: string; to?: string},
  signal?: AbortSignal,
): Promise<ApiResult<HrmsSchedulingCoverage> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsSchedulingCoverage(scope.workspaceId), HrmsSchedulingCoverageSchema, query ? {signal, query} : {signal});
}

export function fetchHrmsSchedulingConflicts(
  scope: ConfirmedScope,
  query?: {from?: string; to?: string},
  signal?: AbortSignal,
): Promise<ApiResult<HrmsSchedulingConflicts> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsSchedulingConflicts(scope.workspaceId), HrmsSchedulingConflictsSchema, query ? {signal, query} : {signal});
}

export function fetchHrmsPolicies(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsPolicy[]> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsPolicies(scope.workspaceId), z.array(HrmsPolicySchema), {signal});
}

export function fetchHrmsHolidayCalendars(
  scope: ConfirmedScope,
  year?: number,
  signal?: AbortSignal,
): Promise<ApiResult<HrmsHolidayCalendar[]> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceHrmsHolidays(scope.workspaceId),
    z.array(HrmsHolidayCalendarSchema),
    year !== undefined ? {signal, query: {year: String(year)}} : {signal},
  );
}

/** The complete text of one policy version. It has to be loaded before the policy can be acknowledged. */
export function fetchHrmsPolicy(scope: ConfirmedScope, policyId: string, signal?: AbortSignal): Promise<ApiResult<HrmsPolicy> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsPolicy(scope.workspaceId, policyId), HrmsPolicySchema, {signal});
}

/** `version` and `contentHash` come from the text that was on screen; the server refuses any other version. */
export function acknowledgeHrmsPolicy(
  scope: ConfirmedScope,
  policyId: string,
  read: {version: number; contentHash: string},
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsPolicyAcknowledge(scope.workspaceId, policyId), z.any(), {
    method: 'POST',
    body: {policyVersion: read.version, contentHash: read.contentHash},
  });
}

// ---- Payroll, Payslips, Expenses & Loans ----

export const HrmsPayslipItemSchema = z
  .object({
    id: z.string(),
    payslipNumber: z.string(),
    periodKey: z.string(),
    status: z.string(),
    currency: z.string().default('INR'),
    publishedAt: nstr,
    downloadCount: z.number().default(0),
    employee: z.object({id: z.string(), fullName: z.string(), employeeCode: z.string()}).nullable().optional(),
    runItem: z
      .object({
        grossPay: z.union([z.string(), z.number()]).optional(),
        totalDeductions: z.union([z.string(), z.number()]).optional(),
        netPay: z.union([z.string(), z.number()]).optional(),
        payableDays: z.union([z.string(), z.number()]).optional(),
        lopDays: z.union([z.string(), z.number()]).optional(),
        paymentStatus: nstr,
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();
export type HrmsPayslipItem = z.infer<typeof HrmsPayslipItemSchema>;

export const HrmsPayslipListSchema = z.object({
  selfOnly: z.boolean().default(true),
  items: z.array(HrmsPayslipItemSchema).default([]),
});
export type HrmsPayslipList = z.infer<typeof HrmsPayslipListSchema>;

export const HrmsPayslipDetailSchema = z
  .object({
    id: z.string(),
    payslipNumber: z.string(),
    periodKey: z.string(),
    status: z.string(),
    currency: z.string().default('INR'),
    snapshotJson: z.record(z.string(), z.unknown()).nullable().optional(),
    accessLogs: z
      .array(
        z
          .object({
            id: z.string(),
            action: z.string(),
            createdAt: z.string(),
          })
          .passthrough(),
      )
      .default([]),
  })
  .passthrough();
export type HrmsPayslipDetail = z.infer<typeof HrmsPayslipDetailSchema>;

export const HrmsExpenseCategorySchema = z
  .object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    maxPerClaim: z.union([z.string(), z.number()]).nullable().optional(),
    maxPerMonth: z.union([z.string(), z.number()]).nullable().optional(),
    requiresReceipt: z.boolean().default(true),
    /** Money string; a receipt is required when the claim amount is above it (server rule). */
    receiptRequiredAbove: z.union([z.string(), z.number()]).nullable().optional(),
  })
  .passthrough();
export type HrmsExpenseCategory = z.infer<typeof HrmsExpenseCategorySchema>;

/**
 * Mirrors the server rule (hrms-expenses-benefits.service.ts: requiresReceipt && amount > receiptRequiredAbove)
 * so the form can ask for the receipt before submitting. The server still decides.
 */
export function receiptRequiredFor(category: HrmsExpenseCategory | null | undefined, amount: number): boolean {
  if (category == null || category.requiresReceipt === false || !Number.isFinite(amount)) {
    return false;
  }
  const threshold = Number(category.receiptRequiredAbove ?? 0);
  return amount > (Number.isFinite(threshold) ? threshold : 0);
}

export interface ReceiptFile {
  uri: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

/** Receipt upload limit of POST hrms/payroll/expenses (FileInterceptor 10 MB). */
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;

function receiptPart(file: ReceiptFile): Blob {
  // React Native's FormData streams {uri, name, type} from disk; bytes never enter JS.
  return {uri: file.uri, name: file.name, type: file.mimeType} as unknown as Blob;
}

export const ExpenseReceiptExtractionSchema = z
  .object({
    advisory: z.literal(true),
    humanReviewRequired: z.literal(true),
    notice: z.string(),
    checks: z.object({consistent: z.boolean().nullable(), issues: z.array(z.string()).catch([])}).passthrough(),
    draft: z.object({
      title: z.string().nullable(),
      expenseDate: z.string().nullable(),
      amount: z.string().nullable(),
      currency: z.string().nullable(),
      categoryId: z.string().nullable(),
      needsAttention: z.boolean(),
    }),
  })
  .passthrough();
export type ExpenseReceiptExtraction = z.infer<typeof ExpenseReceiptExtractionSchema>;

/**
 * POST hrms/payroll/expenses/ai-extract (multipart "receipt", JPEG/PNG/WebP photo). Advisory draft only:
 * nothing is created; the person checks every value. Charged through the central AI engine and wallet.
 */
export function extractExpenseReceipt(scope: ConfirmedScope, receipt: ReceiptFile): Promise<ScopedWriteResult<ExpenseReceiptExtraction>> {
  const form = new FormData();
  form.append('receipt', receiptPart(receipt));
  return scopedWrite(scope, `${apiPaths.workspaceHrmsExpenses(scope.workspaceId)}/ai-extract`, ExpenseReceiptExtractionSchema, {
    method: 'POST',
    body: form,
    timeout: 120_000,
  });
}

export const HrmsExpenseClaimSchema = z
  .object({
    id: z.string(),
    claimNumber: z.string(),
    title: z.string(),
    expenseDate: z.string(),
    currency: z.string().default('INR'),
    amount: z.union([z.string(), z.number()]),
    approvedAmount: z.union([z.string(), z.number()]).nullable().optional(),
    status: z.string(),
    description: nstr,
    employee: z.object({id: z.string(), fullName: z.string(), employeeCode: z.string()}).nullable().optional(),
    category: z.object({id: z.string(), name: z.string(), code: z.string()}).nullable().optional(),
  })
  .passthrough();
export type HrmsExpenseClaim = z.infer<typeof HrmsExpenseClaimSchema>;

export const HrmsLoanItemSchema = z
  .object({
    id: z.string(),
    loanNumber: z.string(),
    loanType: z.string(),
    principalAmount: z.union([z.string(), z.number()]),
    outstandingBalance: z.union([z.string(), z.number()]),
    installmentAmount: z.union([z.string(), z.number()]),
    installmentsCount: z.number(),
    status: z.string(),
    employee: z.object({id: z.string(), userId: z.string().nullable().optional(), fullName: z.string(), employeeCode: z.string()}).nullable().optional(),
  })
  .passthrough();
export type HrmsLoanItem = z.infer<typeof HrmsLoanItemSchema>;

export interface LoanRequestInput {
  loanType: 'SALARY_ADVANCE' | 'EMPLOYEE_LOAN';
  title: string;
  principalAmount: number;
  installmentCount: number;
  /** YYYY-MM payroll period of the first deduction. */
  repaymentStartPeriod: string;
  reason?: string;
}

/**
 * POST hrms/payroll/loans — the person's own salary advance or loan request (the server refuses other
 * employees with LOAN_SELF_ONLY unless the caller manages loans). Interest terms are left to the server
 * and HR. The idempotency key makes a retried tap one request.
 */
export function requestHrmsLoan(scope: ConfirmedScope, input: LoanRequestInput, idempotencyKey: string): Promise<ScopedWriteResult<HrmsLoanItem>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsLoans(scope.workspaceId), HrmsLoanItemSchema, {
    method: 'POST',
    body: {...input, idempotencyKey},
    idempotencyKey,
  });
}

/** POST hrms/payroll/loans/{id}/withdraw — only while PENDING_APPROVAL (server-checked). */
export function withdrawHrmsLoan(scope: ConfirmedScope, loanId: string, reason?: string): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, `${apiPaths.workspaceHrmsLoans(scope.workspaceId)}/${encodeURIComponent(loanId)}/withdraw`, z.unknown(), {
    method: 'POST',
    body: reason != null && reason.trim() !== '' ? {reason: reason.trim()} : {},
  });
}

/** Next calendar month as YYYY-MM (default first deduction period; the person can change it). */
export function nextPayrollPeriod(now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function validateLoanRequest(input: {title: string; amount: string; installments: string; period: string}): string | null {
  const amount = Number(input.amount);
  const n = Number(input.installments);
  if (input.title.trim().length < 2) {
    return 'Give the request a short title.';
  }
  if (!Number.isFinite(amount) || amount < 1) {
    return 'Enter an amount of at least 1.';
  }
  if (!Number.isInteger(n) || n < 1 || n > 120) {
    return 'Installments must be a whole number from 1 to 120.';
  }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.period.trim())) {
    return 'Enter the first deduction month as YYYY-MM.';
  }
  return null;
}

export function fetchHrmsPayslips(
  scope: ConfirmedScope,
  query?: {periodKey?: string | undefined; mineOnly?: string | undefined},
  signal?: AbortSignal,
): Promise<ApiResult<HrmsPayslipList> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceHrmsPayslips(scope.workspaceId),
    HrmsPayslipListSchema,
    query ? {signal, query} : {signal},
  );
}

export function fetchHrmsPayslipDetail(
  scope: ConfirmedScope,
  payslipId: string,
  signal?: AbortSignal,
): Promise<ApiResult<HrmsPayslipDetail> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsPayslip(scope.workspaceId, payslipId), HrmsPayslipDetailSchema, {signal});
}

export function fetchHrmsExpenseCategories(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<HrmsExpenseCategory[]> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsExpenseCategories(scope.workspaceId), z.array(HrmsExpenseCategorySchema), {signal});
}

export function fetchHrmsExpenses(
  scope: ConfirmedScope,
  query?: {status?: string | undefined; mineOnly?: string | undefined},
  signal?: AbortSignal,
): Promise<ApiResult<HrmsExpenseClaim[]> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceHrmsExpenses(scope.workspaceId),
    z.array(HrmsExpenseClaimSchema),
    query ? {signal, query} : {signal},
  );
}

export function createHrmsExpenseClaim(
  scope: ConfirmedScope,
  body: {categoryId: string; title: string; expenseDate: string; amount: number; description?: string},
  receipt?: ReceiptFile | null,
): Promise<ScopedWriteResult<HrmsExpenseClaim>> {
  if (receipt == null) {
    return scopedWrite(scope, apiPaths.workspaceHrmsExpenses(scope.workspaceId), HrmsExpenseClaimSchema, {
      method: 'POST',
      body,
    });
  }
  // With a receipt the claim goes as multipart (field "receipt"); the server converts the text fields.
  const form = new FormData();
  form.append('categoryId', body.categoryId);
  form.append('title', body.title);
  form.append('expenseDate', body.expenseDate);
  form.append('amount', String(body.amount));
  if (body.description != null) {
    form.append('description', body.description);
  }
  form.append('receipt', receiptPart(receipt));
  return scopedWrite(scope, apiPaths.workspaceHrmsExpenses(scope.workspaceId), HrmsExpenseClaimSchema, {
    method: 'POST',
    body: form,
    timeout: 120_000,
  });
}

export function decideHrmsExpenseClaim(
  scope: ConfirmedScope,
  claimId: string,
  body: {decision: 'APPROVED' | 'REJECTED'; comment?: string},
): Promise<ScopedWriteResult<HrmsExpenseClaim>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsExpenseDecide(scope.workspaceId, claimId), HrmsExpenseClaimSchema, {
    method: 'POST',
    body,
  });
}

export function fetchHrmsLoans(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<HrmsLoanItem[]> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsLoans(scope.workspaceId), z.array(HrmsLoanItemSchema), {signal});
}

// ---- Lifecycle & Talent Management (Onboarding, Performance, Learning, Assets, Helpdesk, Offboarding) ----

export const HrmsOnboardingTaskSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    phase: z.string(),
    assigneeRole: z.string(),
    status: z.string(),
    linkedTaskId: nstr,
  })
  .passthrough();
export type HrmsOnboardingTask = z.infer<typeof HrmsOnboardingTaskSchema>;

export const HrmsOnboardingPlanSchema = z
  .object({
    id: z.string(),
    status: z.string(),
    progressPct: z.number().default(0),
    probationStatus: z.string().default('IN_PROBATION'),
    probationEndDate: nstr,
    employee: z.object({id: z.string(), employeeCode: z.string(), fullName: z.string()}).nullable().optional(),
    tasks: z.array(HrmsOnboardingTaskSchema).default([]),
  })
  .passthrough();
export type HrmsOnboardingPlan = z.infer<typeof HrmsOnboardingPlanSchema>;

export const HrmsOnboardingListSchema = z.object({
  tasksModuleSubscribed: z.boolean().default(false),
  items: z.array(HrmsOnboardingPlanSchema).default([]),
});
export type HrmsOnboardingList = z.infer<typeof HrmsOnboardingListSchema>;

export const HrmsGoalSchema = z
  .object({
    id: z.string(),
    goalType: z.string(),
    title: z.string(),
    progressPct: z.union([z.string(), z.number()]).default(0),
    status: z.string(),
    employee: z.object({id: z.string(), fullName: z.string()}).nullable().optional(),
  })
  .passthrough();
export type HrmsGoal = z.infer<typeof HrmsGoalSchema>;

export const HrmsReviewSchema = z
  .object({
    id: z.string(),
    status: z.string(),
    finalRating: z.union([z.string(), z.number()]).nullable().optional(),
    recommendationType: z.string().default('NONE'),
    cycle: z.object({id: z.string(), name: z.string()}).nullable().optional(),
    employee: z.object({id: z.string(), fullName: z.string()}).nullable().optional(),
  })
  .passthrough();
export type HrmsReview = z.infer<typeof HrmsReviewSchema>;

export const HrmsTrainingEnrollmentSchema = z
  .object({
    id: z.string(),
    status: z.string(),
    progressPct: z.number().default(0),
    dueDate: nstr,
    program: z.object({id: z.string(), title: z.string(), category: z.string()}).nullable().optional(),
  })
  .passthrough();
export type HrmsTrainingEnrollment = z.infer<typeof HrmsTrainingEnrollmentSchema>;

export const HrmsAssetItemSchema = z
  .object({
    id: z.string(),
    assetTag: z.string(),
    name: z.string(),
    category: z.string(),
    condition: z.string(),
    status: z.string(),
    assignments: z
      .array(z.object({id: z.string(), acknowledgedAt: nstr}).passthrough())
      .default([]),
  })
  .passthrough();
export type HrmsAssetItem = z.infer<typeof HrmsAssetItemSchema>;

export const HrmsHelpdeskTicketSchema = z
  .object({
    id: z.string(),
    ticketNumber: z.string(),
    category: z.string(),
    subject: z.string(),
    priority: z.string(),
    status: z.string(),
    isConfidential: z.boolean().default(false),
  })
  .passthrough();
export type HrmsHelpdeskTicket = z.infer<typeof HrmsHelpdeskTicketSchema>;

export const HrmsOffboardingCaseSchema = z
  .object({
    id: z.string(),
    caseNumber: z.string(),
    separationType: z.string(),
    status: z.string(),
    requestedLastWorkingDate: z.string(),
    employee: z.object({id: z.string(), fullName: z.string()}).nullable().optional(),
  })
  .passthrough();
export type HrmsOffboardingCase = z.infer<typeof HrmsOffboardingCaseSchema>;

export function fetchHrmsOnboardingPlans(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsOnboardingList> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsOnboardingPlans(scope.workspaceId), HrmsOnboardingListSchema, {signal});
}

export function updateHrmsOnboardingTask(
  scope: ConfirmedScope,
  taskId: string,
  status: 'PENDING' | 'COMPLETED',
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsOnboardingTask(scope.workspaceId, taskId), z.any(), {
    method: 'PATCH',
    body: {status},
  });
}

export function fetchHrmsGoals(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsGoal[]> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsGoals(scope.workspaceId), z.array(HrmsGoalSchema), {signal});
}

export function fetchHrmsReviews(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsReview[]> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsReviews(scope.workspaceId), z.array(HrmsReviewSchema), {signal});
}

export function acknowledgeHrmsReview(scope: ConfirmedScope, reviewId: string): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsReviewAck(scope.workspaceId, reviewId), z.any(), {method: 'POST', body: {}});
}

export function fetchHrmsTrainingPrograms(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<{programs: unknown[]; enrollments: HrmsTrainingEnrollment[]}> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceHrmsLearningPrograms(scope.workspaceId),
    z.object({programs: z.array(z.any()).default([]), enrollments: z.array(HrmsTrainingEnrollmentSchema).default([])}),
    {signal},
  );
}

export function completeHrmsTrainingEnrollment(scope: ConfirmedScope, enrollmentId: string): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsLearningEnrollment(scope.workspaceId, enrollmentId), z.any(), {
    method: 'PATCH',
    body: {status: 'COMPLETED', progressPct: 100},
  });
}

export function fetchHrmsAssets(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsAssetItem[]> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsAssets(scope.workspaceId), z.array(HrmsAssetItemSchema), {signal});
}

export function acknowledgeHrmsAsset(scope: ConfirmedScope, assignmentId: string): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsAssetAck(scope.workspaceId, assignmentId), z.any(), {method: 'POST', body: {}});
}

export function fetchHrmsTickets(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsHelpdeskTicket[]> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsHelpdeskTickets(scope.workspaceId), z.array(HrmsHelpdeskTicketSchema), {signal});
}

export function createHrmsTicket(
  scope: ConfirmedScope,
  body: {category: string; subject: string; description: string; isConfidential?: boolean},
): Promise<ScopedWriteResult<HrmsHelpdeskTicket>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsHelpdeskTickets(scope.workspaceId), HrmsHelpdeskTicketSchema, {
    method: 'POST',
    body,
  });
}

export function submitHrmsGrievance(
  scope: ConfirmedScope,
  body: {category: string; severity: string; description: string; isAnonymous?: boolean},
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsGrievances(scope.workspaceId), z.any(), {method: 'POST', body});
}

export function fetchHrmsOffboarding(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<{items: HrmsOffboardingCase[]}> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceHrmsOffboarding(scope.workspaceId),
    z.object({items: z.array(HrmsOffboardingCaseSchema).default([])}).passthrough(),
    {signal},
  );
}

// ============================================================================
// Part 05 — Self-Service Portal, Manager Hub & HR Analytics
// ============================================================================

export const HrmsEmployeePortalSchema = z
  .object({
    fiscalYear: nstr,
    message: nstr,
    linkedEmployee: z
      .object({
        id: z.string(),
        employeeCode: z.string(),
        fullName: z.string(),
        designation: nstr,
        status: z.string(),
        workEmail: nstr,
        personalEmail: nstr,
        phoneNumber: nstr,
        department: z.object({id: z.string(), name: z.string()}).nullable().optional(),
        branch: z.object({id: z.string(), name: z.string()}).nullable().optional(),
        primaryManager: z
          .object({id: z.string(), employeeCode: z.string(), fullName: z.string(), designation: nstr})
          .nullable()
          .optional(),
      })
      .nullable()
      .optional(),
    actionCounts: z
      .object({
        pendingDocuments: z.number().default(0),
        pendingPolicies: z.number().default(0),
        unacknowledgedAssets: z.number().default(0),
        openOnboardingTasks: z.number().default(0),
        pendingSelfReviews: z.number().default(0),
        pendingTrainings: z.number().default(0),
        openCorrectionRequests: z.number().default(0),
      })
      .optional(),
    compensationSummary: z
      .object({
        id: z.string(),
        currency: z.string().default('INR'),
        masked: z.boolean().default(true),
        annualCtc: z.string(),
        monthlyGross: z.string(),
        monthlyNetEstimate: z.string(),
      })
      .nullable()
      .optional(),
    payslips: z
      .array(
        z
          .object({
            id: z.string(),
            payslipNumber: z.string(),
            periodKey: z.string(),
            currency: z.string().default('INR'),
            netPay: z.union([z.number(), z.string()]),
          })
          .passthrough(),
      )
      .default([]),
    taxDeclarations: z
      .array(
        z
          .object({
            id: z.string(),
            fiscalYear: z.string(),
            taxRegime: z.string(),
            totalDeclaredAmount: z.union([z.number(), z.string()]),
            status: z.string(),
          })
          .passthrough(),
      )
      .default([]),
    correctionRequests: z
      .array(
        z
          .object({
            id: z.string(),
            requestNumber: z.string(),
            section: z.string(),
            reason: z.string(),
            status: z.string(),
          })
          .passthrough(),
      )
      .default([]),
  })
  .passthrough();
export type HrmsEmployeePortal = z.infer<typeof HrmsEmployeePortalSchema>;

export const HrmsManagerHubSchema = z
  .object({
    summary: z
      .object({
        teamSize: z.number().default(0),
        directReportsCount: z.number().default(0),
        presentToday: z.number().default(0),
        onLeaveToday: z.number().default(0),
        wfhToday: z.number().default(0),
        pendingApprovalsCount: z.number().default(0),
        probationDueCount: z.number().default(0),
      })
      .optional(),
    availability: z
      .array(
        z
          .object({
            id: z.string(),
            employeeCode: z.string(),
            fullName: z.string(),
            designation: nstr,
            department: z.object({id: z.string(), name: z.string()}).nullable().optional(),
            todayStatus: z.string(),
            status: z.string(),
          })
          .passthrough(),
      )
      .default([]),
    probationPlans: z
      .array(
        z
          .object({
            id: z.string(),
            probationStatus: z.string(),
            probationEndDate: nstr,
            employee: z.object({id: z.string(), fullName: z.string(), employeeCode: z.string()}).optional(),
          })
          .passthrough(),
      )
      .default([]),
    transferRequests: z
      .array(
        z
          .object({
            id: z.string(),
            requestNumber: z.string(),
            effectiveDate: z.string(),
            reason: z.string(),
            status: z.string(),
            employee: z.object({id: z.string(), fullName: z.string(), employeeCode: z.string()}).optional(),
          })
          .passthrough(),
      )
      .default([]),
  })
  .passthrough();
export type HrmsManagerHub = z.infer<typeof HrmsManagerHubSchema>;

export const HrmsAnalyticsDashboardSchema = z
  .object({
    scope: nstr,
    workforce: z
      .object({
        activeHeadcount: z.number().default(0),
        periodHires: z.number().default(0),
        periodExits: z.number().default(0),
        netGrowth: z.number().default(0),
        turnoverRatePct: z.number().default(0),
        retentionRatePct: z.number().default(100),
        avgTenureMonths: z.number().default(0),
        departmentDistribution: z.array(z.object({name: z.string(), count: z.number()})).default([]),
      })
      .optional(),
    leaveAndAttendance: z
      .object({
        attendanceRecordsCount: z.number().default(0),
        absenteeismRatePct: z.number().default(0),
        lateArrivalsCount: z.number().default(0),
        totalOvertimeHours: z.number().default(0),
        approvedLeaveDays: z.number().default(0),
      })
      .optional(),
    payroll: z
      .object({
        restricted: z.boolean().default(true),
        reason: nstr,
        totalCtcCost: z.number().nullable().optional(),
        totalNetPay: z.number().nullable().optional(),
      })
      .optional(),
    performanceAndLearning: z
      .object({
        trainingCompletionPct: z.number().default(100),
      })
      .optional(),
  })
  .passthrough();
export type HrmsAnalyticsDashboard = z.infer<typeof HrmsAnalyticsDashboardSchema>;

export function fetchHrmsEmployeePortal(
  scope: ConfirmedScope,
  revealSalary = false,
  signal?: AbortSignal,
): Promise<ApiResult<HrmsEmployeePortal> | null> {
  const path = `${apiPaths.workspaceHrmsMePortal(scope.workspaceId)}${revealSalary ? '?revealSalary=true' : ''}`;
  return scopedRead(scope, path, HrmsEmployeePortalSchema, {signal});
}

export function submitHrmsProfileCorrection(
  scope: ConfirmedScope,
  body: {
    section: 'EMPLOYMENT' | 'PERSONAL' | 'BANK' | 'CONFIDENTIAL' | 'TAX';
    requestedChanges: Record<string, string>;
    reason: string;
  },
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsMeCorrections(scope.workspaceId), z.any(), {
    method: 'POST',
    body,
  });
}

export function upsertHrmsTaxDeclaration(
  scope: ConfirmedScope,
  body: {
    fiscalYear: string;
    taxRegime: 'NEW_REGIME' | 'OLD_REGIME';
    declarationsJson: Record<string, number>;
    submitNow?: boolean;
  },
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsTaxDeclarations(scope.workspaceId), z.any(), {
    method: 'POST',
    body,
  });
}

export function fetchHrmsManagerHub(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<HrmsManagerHub> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsManagerHub(scope.workspaceId), HrmsManagerHubSchema, {signal});
}

export function submitHrmsTeamTransfer(
  scope: ConfirmedScope,
  body: {employeeId: string; effectiveDate: string; reason: string},
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsManagerTransfers(scope.workspaceId), z.any(), {
    method: 'POST',
    body,
  });
}

export function fetchHrmsAnalyticsDashboard(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<HrmsAnalyticsDashboard> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceHrmsAnalyticsDashboard(scope.workspaceId),
    HrmsAnalyticsDashboardSchema,
    {signal},
  );
}

export const HrmsEmployeeAttendanceSummarySchema = z
  .object({
    attendanceModuleSubscribed: z.boolean().optional(),
    activeShift: z
      .object({
        name: z.string(),
        startTime: z.string(),
        endTime: z.string(),
      })
      .nullable()
      .optional(),
    summary: z
      .object({
        present: z.number(),
        late: z.number(),
        halfDay: z.number(),
        absent: z.number(),
        onLeave: z.number(),
        onDuty: z.number().optional(),
        totalWorkMinutes: z.number().optional(),
        totalExpectedMinutes: z.number().optional(),
        totalPaidBreakMinutes: z.number().optional(),
        totalUnpaidBreakMinutes: z.number().optional(),
        totalUndertimeMinutes: z.number().optional(),
        approvedOvertimeMinutes: z.number().optional(),
        qrVerifiedCount: z.number().optional(),
        offlineSyncedCount: z.number().optional(),
        openDiscrepancies: z.number().optional(),
      })
      .optional(),
    currentPeriod: z
      .object({
        id: z.string(),
        periodKey: z.string(),
        status: z.string(),
        version: z.number(),
      })
      .nullable()
      .optional(),
    currentPeriodProjection: z
      .object({
        periodKey: z.string(),
        lopDayBasis: z.string(),
        payableDays: z.number(),
        lopDays: z.number(),
        lateDeductionDays: z.number().optional(),
        closingStatus: z.string().optional(),
        snapshotLocked: z.boolean().optional(),
        overtimeBreakdown: z
          .object({
            approvedTotalMinutes: z.number().optional(),
            weekdayMinutes: z.number().optional(),
            weekendMinutes: z.number().optional(),
            holidayMinutes: z.number().optional(),
            nightMinutes: z.number().optional(),
          })
          .optional(),
        allowances: z
          .object({
            totalAmount: z.number().optional(),
          })
          .passthrough()
          .optional(),
      })
      .nullable()
      .optional(),
    compOffSummary: z
      .object({
        activeDays: z.number().default(0),
        expiredUnprocessedDays: z.number().default(0),
        nextExpiryDate: nstr,
        nextExpiringDays: z.number().default(0),
      })
      .nullable()
      .optional(),
    taskUtilizationSummary: z
      .object({
        periodKey: z.string(),
        taskTimeEnabled: z.boolean().default(false),
        loggedTaskMinutes: z.number().default(0),
        attendanceWorkMinutes: z.number().default(0),
        utilizationPct: z.number().default(0),
        payrollImpact: z.string().default('NONE'),
      })
      .nullable()
      .optional(),
  })
  .passthrough();

export type HrmsEmployeeAttendanceSummary = z.infer<typeof HrmsEmployeeAttendanceSummarySchema>;

export function fetchHrmsEmployeeAttendanceSummary(
  scope: ConfirmedScope,
  employeeId: string,
  signal?: AbortSignal,
): Promise<ApiResult<HrmsEmployeeAttendanceSummary> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceHrmsEmployeeAttendanceSummary(scope.workspaceId, employeeId),
    HrmsEmployeeAttendanceSummarySchema,
    {signal},
  );
}

// ============================================================================
// Part 10 — Leave Conflicts, Comp-Off FIFO Ledger & Advisory Task Utilization
// ============================================================================

export const HrmsLeaveConflictsResponseSchema = z
  .object({
    summary: z
      .object({
        total: z.number().default(0),
        blockingCount: z.number().default(0),
        warningCount: z.number().default(0),
        openCount: z.number().default(0),
        resolvedCount: z.number().default(0),
      })
      .optional(),
    items: z.array(z.any()).default([]),
  })
  .passthrough();
export type HrmsLeaveConflictsResponse = z.infer<typeof HrmsLeaveConflictsResponseSchema>;

export const HrmsCompOffLedgerResponseSchema = z
  .object({
    summary: z
      .object({
        employeeCount: z.number().default(0),
        totalActiveDays: z.number().default(0),
        totalExpiringSoonDays: z.number().default(0),
        totalExpiredUnprocessedDays: z.number().default(0),
      })
      .optional(),
    employees: z.array(z.any()).default([]),
  })
  .passthrough();
export type HrmsCompOffLedgerResponse = z.infer<typeof HrmsCompOffLedgerResponseSchema>;

export const HrmsAttendanceTaskUtilizationSchema = z
  .object({
    tasksModuleSubscribed: z.boolean().default(false),
    payrollImpact: z.string().default('NONE'),
    advisoryNotice: nstr,
    message: nstr,
    summary: z
      .object({
        employeeCount: z.number().default(0),
        attendedHours: z.number().default(0),
        loggedTaskHours: z.number().default(0),
        billableHours: z.number().default(0),
        overallUtilizationPct: z.number().default(0),
      })
      .optional(),
  })
  .passthrough();
export type HrmsAttendanceTaskUtilization = z.infer<typeof HrmsAttendanceTaskUtilizationSchema>;

export function fetchHrmsLeaveConflicts(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<HrmsLeaveConflictsResponse> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsLeaveConflicts(scope.workspaceId), HrmsLeaveConflictsResponseSchema, {
    signal,
  });
}

export function resolveHrmsLeaveConflict(
  scope: ConfirmedScope,
  body: {
    employeeId: string;
    dateKey: string;
    conflictType: string;
    leaveRequestId?: string;
    attendanceRecordId?: string;
    action: 'WAIVE_CONFLICT' | 'MARK_RESOLVED' | 'RECONCILE_RECORD';
    note?: string;
  },
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsLeaveConflictResolve(scope.workspaceId), z.any(), {
    method: 'POST',
    body,
  });
}

export function fetchHrmsCompOffLedger(
  scope: ConfirmedScope,
  params?: {employeeId?: string; mineOnly?: boolean},
  signal?: AbortSignal,
): Promise<ApiResult<HrmsCompOffLedgerResponse> | null> {
  const q = new URLSearchParams();
  if (params?.employeeId) {
    q.set('employeeId', params.employeeId);
  }
  if (params?.mineOnly) {
    q.set('mineOnly', 'true');
  }
  const qs = q.toString();
  return scopedRead(
    scope,
    `${apiPaths.workspaceHrmsCompOffLedger(scope.workspaceId)}${qs ? `?${qs}` : ''}`,
    HrmsCompOffLedgerResponseSchema,
    {signal},
  );
}

export function fetchHrmsAttendanceUtilization(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<HrmsAttendanceTaskUtilization> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceHrmsAnalyticsUtilization(scope.workspaceId),
    HrmsAttendanceTaskUtilizationSchema,
    {signal},
  );
}
