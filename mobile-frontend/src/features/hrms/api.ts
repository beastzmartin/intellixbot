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
  totalDays: z.number(),
  sandwichDaysCount: z.number().default(0),
  reason: nstr,
  status: z.string(),
  employee: z.object({id: z.string(), fullName: z.string(), employeeCode: z.string()}).nullable().optional(),
  leaveTypeConfig: z.object({id: z.string(), code: z.string(), name: z.string()}).nullable().optional(),
}).passthrough();
export type HrmsLeaveRequestItem = z.infer<typeof HrmsLeaveRequestSchema>;

export const HrmsRosterSchema = z.object({
  from: z.string(),
  to: z.string(),
  dateKeys: z.array(z.string()),
  shifts: z.array(z.any()),
  rows: z.array(z.any()),
});
export type HrmsRoster = z.infer<typeof HrmsRosterSchema>;

export const HrmsWorkforceRequestSchema = z.object({
  id: z.string(),
  employeeId: z.string(),
  requestType: z.string(),
  title: z.string(),
  targetDate: nstr,
  status: z.string(),
  reason: nstr,
  employee: z.object({id: z.string(), fullName: z.string(), employeeCode: z.string()}).nullable().optional(),
}).passthrough();
export type HrmsWorkforceRequest = z.infer<typeof HrmsWorkforceRequestSchema>;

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

export function fetchHrmsRoster(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsRoster> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsRoster(scope.workspaceId), HrmsRosterSchema, {signal});
}

export function fetchHrmsWorkforceRequests(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsWorkforceRequest[]> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsWorkforceRequests(scope.workspaceId), z.array(HrmsWorkforceRequestSchema), {signal});
}

export function submitHrmsWorkforceRequest(
  scope: ConfirmedScope,
  body: {requestType: string; targetDate: string; reason?: string; grantCompOff?: boolean; requestedMinutes?: number},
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

export function fetchHrmsPolicies(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<HrmsPolicy[]> | null> {
  return scopedRead(scope, apiPaths.workspaceHrmsPolicies(scope.workspaceId), z.array(HrmsPolicySchema), {signal});
}

export function acknowledgeHrmsPolicy(scope: ConfirmedScope, policyId: string): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsPolicyAcknowledge(scope.workspaceId, policyId), z.any(), {method: 'POST', body: {}});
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
  })
  .passthrough();
export type HrmsExpenseCategory = z.infer<typeof HrmsExpenseCategorySchema>;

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
    employee: z.object({id: z.string(), fullName: z.string(), employeeCode: z.string()}).nullable().optional(),
  })
  .passthrough();
export type HrmsLoanItem = z.infer<typeof HrmsLoanItemSchema>;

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
): Promise<ScopedWriteResult<HrmsExpenseClaim>> {
  return scopedWrite(scope, apiPaths.workspaceHrmsExpenses(scope.workspaceId), HrmsExpenseClaimSchema, {
    method: 'POST',
    body,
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
