import {
  apiClient,
  apiFetch,
  parseContentDispositionFilename,
  triggerBrowserBlobDownload,
} from './client';

export const RECEIPT_AI_ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const RECEIPT_AI_MAX_BYTES = 20 * 1024 * 1024;

export interface ExpenseAiExtractResult {
  advisory: boolean;
  humanReviewRequired: boolean;
  notice: string;
  extracted: {
    merchant: string | null;
    transactionDate: string | null;
    currency: string | null;
    lineItems: Array<{ description: string; amount: string | null }>;
    subtotal: string | null;
    tax: string | null;
    discount: string | null;
    total: string | null;
    unreadableFields: string[];
    suggestedCategory?: string | null;
  };
  checks: {
    consistent: boolean | null;
    issues: string[];
    invalidAmounts: string[];
    lineItemsSum: string | null;
  };
  draft: {
    title: string | null;
    expenseDate: string | null;
    amount: string | null;
    currency: string | null;
    categoryId: string | null;
    needsAttention: boolean;
  };
  meta: {
    requestId: string;
    model: string;
    cached: boolean;
    latencyMs: number;
  };
}

export function validateReceiptImageForAi(file: File): string | null {
  const mime = (file.type || '').toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (mime === 'application/pdf' || ext === 'pdf') {
    return 'AI extraction supports receipt images only (JPEG, PNG, WebP). You can still attach this PDF or enter claim details manually.';
  }
  const imageOk = RECEIPT_AI_ALLOWED_TYPES.has(mime) || ['jpg', 'jpeg', 'png', 'webp'].includes(ext);
  if (!imageOk) {
    return 'Unsupported file format for AI extraction. Upload a JPEG, PNG, or WebP receipt photo.';
  }
  if (file.size > RECEIPT_AI_MAX_BYTES) {
    return 'Receipt image exceeds the 20 MB limit.';
  }
  return null;
}

export interface StatutoryReadiness {
  ready: boolean;
  unverifiedRules: Array<{ id: string; code: string; ruleType: string; version: number }>;
  verifiedRuleTypes: string[];
  message: string;
}

export interface PayrollSettings {
  id: string;
  workspaceId: string;
  currency: string;
  cycleFrequency: string;
  payPeriodStartDay: number;
  attendanceCutoffDay: number;
  payDayOfMonth: number;
  lopDayBasis: string;
  standardWorkingDays: string | number;
  standardDailyHours: string | number;
  roundingMode: string;
  fiscalYearStartMonth: number;
  jurisdiction: string;
  statutoryEnabled: boolean;
  requireStatutoryVerification: boolean;
  requireSeparateApprover: boolean;
  varianceAlertThresholdPct: string | number;
  weekendOvertimeMultiplier?: string | number;
  holidayOvertimeMultiplier?: string | number;
  nightOvertimeMultiplier?: string | number;
  overtimePayWithCompOffAllowed?: boolean;
  autoPublishPayslipsOnFinalize: boolean;
  bankExportFormat: string;
}

export interface SalaryComponent {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  componentType: 'EARNING' | 'DEDUCTION' | 'EMPLOYER_CONTRIBUTION' | 'REIMBURSEMENT' | 'BENEFIT';
  subCategory: string;
  payNature: 'FIXED' | 'VARIABLE';
  calcMethod: string;
  defaultValue: string | number;
  formulaExpression?: string | null;
  isTaxable: boolean;
  isPfWageEligible: boolean;
  isEsiWageEligible: boolean;
  isPtWageEligible: boolean;
  isProratedOnLop: boolean;
  includeInCtc: boolean;
  includeInGross: boolean;
  includeInNet: boolean;
  showOnPayslip: boolean;
  payslipOrder: number;
  isSystem: boolean;
  isActive: boolean;
}

export interface SalaryTemplate {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  wageType: 'MONTHLY' | 'HOURLY' | 'DAILY';
  currency: string;
  scopeType: string;
  designationId?: string | null;
  jobGradeId?: string | null;
  departmentId?: string | null;
  employmentType?: string | null;
  employeeId?: string | null;
  priority: number;
  defaultAnnualCtc?: string | number | null;
  components: Array<{
    code: string;
    name?: string;
    calcMethod: string;
    value: number;
    formulaExpression?: string | null;
    isMandatory?: boolean;
  }>;
  isActive: boolean;
}

export interface StatutoryRuleSet {
  id: string;
  jurisdiction: string;
  ruleType: string;
  code: string;
  name: string;
  version: number;
  effectiveFrom: string;
  effectiveTo?: string | null;
  config: Record<string, any>;
  status: 'DRAFT' | 'VERIFIED' | 'SUPERSEDED' | 'ARCHIVED';
  verifiedById?: string | null;
  verifiedAt?: string | null;
  verificationNotes?: string | null;
}

export interface PayrollRunSummary {
  id: string;
  runNumber: string;
  runType: string;
  periodKey: string;
  periodStart: string;
  periodEnd: string;
  payDate?: string | null;
  currency: string;
  status: string;
  employeeCount: number;
  exceptionCount: number;
  totalGross: string;
  totalEarnings: string;
  totalDeductions: string;
  totalStatutoryEmployee: string;
  totalStatutoryEmployer: string;
  totalReimbursements: string;
  totalLoanRecovery: string;
  totalArrears: string;
  totalNetPay: string;
  totalCtcCost: string;
  snapshotHash?: string | null;
  preparedById: string;
  approvedById?: string | null;
  finalizedAt?: string | null;
  reversedByRunId?: string | null;
  reversesRunId?: string | null;
  varianceSummary?: any;
  exceptionsSummary?: any[];
}

export interface PayrollDashboardResponse {
  masked: boolean;
  currency: string;
  attendanceModuleSubscribed: boolean;
  statutoryReadiness: StatutoryReadiness;
  settings: {
    cycleFrequency: string;
    attendanceCutoffDay: number;
    payDayOfMonth: number;
    jurisdiction: string;
    requireSeparateApprover: boolean;
    requireStatutoryVerification: boolean;
  };
  kpis: {
    activeEmployees: number;
    configuredCompensations: number;
    missingCompensationCount: number;
    pendingExpenseClaims: number;
    activeLoansCount: number;
    totalLoanOutstanding: string;
    pendingArrearsCount: number;
    pendingArrearsTotal: string;
  };
  latestRun: PayrollRunSummary | null;
  departmentBreakdown: Array<{
    departmentId: string | null;
    departmentName: string;
    employeeCount: number;
    totalGross: string;
    totalNet: string;
    totalCtc: string;
  }>;
  recentRuns: PayrollRunSummary[];
}

async function downloadAuthFile(path: string, fallbackName: string, method: 'GET' | 'POST' = 'GET') {
  const res = await apiFetch(path, { method, timeoutMs: 60_000 });
  const blob = await res.blob();
  const parsedName = parseContentDispositionFilename(res.headers.get('content-disposition'));
  const rawFilename = (parsedName || fallbackName)
    .replace(/[\\/]+/g, '_')
    .replace(/[^A-Za-z0-9._-]/g, '_');
  const filename = rawFilename.length > 0 ? rawFilename : 'download';
  triggerBrowserBlobDownload(blob, filename);
  return filename;
}

const http = {
  get: <T>(url: string) => apiClient.get<T>(url).then((r) => r.data),
  post: <T>(url: string, body?: unknown) => apiClient.post<T>(url, body).then((r) => r.data),
  put: <T>(url: string, body?: unknown) => apiClient.put<T>(url, body).then((r) => r.data),
  patch: <T>(url: string, body?: unknown) => apiClient.patch<T>(url, body).then((r) => r.data),
  delete: <T>(url: string) => apiClient.delete<T>(url).then((r) => r.data),
};

const base = (wsId: string) => `/workspaces/${wsId}/hrms/payroll`;

export const hrmsPayrollApi = {
  // Dashboard & Settings
  getDashboard: (wsId: string, reveal = false) =>
    http.get<PayrollDashboardResponse>(`${base(wsId)}/dashboard${reveal ? '?reveal=true' : ''}`),
  getSettings: (wsId: string) =>
    http.get<{ settings: PayrollSettings; statutoryReadiness: StatutoryReadiness }>(`${base(wsId)}/settings`),
  updateSettings: (wsId: string, body: Partial<PayrollSettings>) =>
    http.put<PayrollSettings>(`${base(wsId)}/settings`, body),

  // Statutory Rules
  listStatutoryRules: (wsId: string, params?: { jurisdiction?: string; includeSuperseded?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.jurisdiction) q.set('jurisdiction', params.jurisdiction);
    if (params?.includeSuperseded) q.set('includeSuperseded', 'true');
    const qs = q.toString();
    return http.get<{ items: StatutoryRuleSet[]; readiness: StatutoryReadiness }>(`${base(wsId)}/statutory-rules${qs ? `?${qs}` : ''}`);
  },
  seedIndianStatutoryRules: (wsId: string) =>
    http.post<{ createdCount: number; notice: string }>(`${base(wsId)}/statutory-rules/seed-india`, {}),
  upsertStatutoryRule: (wsId: string, body: any) =>
    http.post<StatutoryRuleSet>(`${base(wsId)}/statutory-rules`, body),
  verifyStatutoryRule: (wsId: string, ruleId: string, verificationNotes: string) =>
    http.post<StatutoryRuleSet>(`${base(wsId)}/statutory-rules/${ruleId}/verify`, { verificationNotes }),

  // Components, Formula Validator & Templates
  listComponents: (wsId: string) => http.get<SalaryComponent[]>(`${base(wsId)}/components`),
  upsertComponent: (wsId: string, body: any) => http.post<SalaryComponent>(`${base(wsId)}/components`, body),
  previewFormula: (wsId: string, formulaExpression: string, sampleVariables?: Record<string, number>) =>
    http.post<{ valid: boolean; referencedVariables: string[]; evaluatedResult: string }>(
      `${base(wsId)}/formulas/preview`,
      { formulaExpression, sampleVariables },
    ),
  listTemplates: (wsId: string) => http.get<SalaryTemplate[]>(`${base(wsId)}/templates`),
  upsertTemplate: (wsId: string, body: any) => http.post<SalaryTemplate>(`${base(wsId)}/templates`, body),

  // Employee Compensations & Revisions
  listCompensations: (wsId: string, params?: { search?: string; departmentId?: string; wageType?: string; reveal?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.search) q.set('search', params.search);
    if (params?.departmentId && params.departmentId !== 'ALL') q.set('departmentId', params.departmentId);
    if (params?.wageType && params.wageType !== 'ALL') q.set('wageType', params.wageType);
    if (params?.reveal) q.set('reveal', 'true');
    const qs = q.toString();
    return http.get<{ masked: boolean; items: any[] }>(`${base(wsId)}/compensations${qs ? `?${qs}` : ''}`);
  },
  getEmployeeCompensation: (wsId: string, employeeId: string) =>
    http.get<any>(`${base(wsId)}/employees/${employeeId}/compensation`),
  assignOrReviseCompensation: (wsId: string, body: any) =>
    http.post<any>(`${base(wsId)}/compensations`, body),
  downloadCompensationLetterPdf: (wsId: string, employeeId: string, compensationId?: string) =>
    downloadAuthFile(
      `${base(wsId)}/employees/${employeeId}/compensation-letter/pdf${compensationId ? `?compensationId=${compensationId}` : ''}`,
      `Compensation-Letter-${employeeId}.pdf`,
    ),
  downloadSalaryStatementPdf: (wsId: string, employeeId: string, from?: string, to?: string) => {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    const qs = q.toString();
    return downloadAuthFile(
      `${base(wsId)}/employees/${employeeId}/salary-statement/pdf${qs ? `?${qs}` : ''}`,
      `Salary-Statement-${employeeId}.pdf`,
    );
  },

  // Payroll Inputs & Runs
  listInputs: (wsId: string, periodKey: string) =>
    http.get<{ periodKey: string; attendanceModuleSubscribed: boolean; items: any[] }>(
      `${base(wsId)}/inputs?periodKey=${encodeURIComponent(periodKey)}`,
    ),
  upsertInputs: (wsId: string, body: { periodKey: string; source?: string; items: any[] }) =>
    http.post<{ savedCount: number }>(`${base(wsId)}/inputs`, body),
  listRuns: (wsId: string, params?: { periodKey?: string; status?: string; runType?: string }) => {
    const q = new URLSearchParams();
    if (params?.periodKey) q.set('periodKey', params.periodKey);
    if (params?.status && params.status !== 'ALL') q.set('status', params.status);
    if (params?.runType && params.runType !== 'ALL') q.set('runType', params.runType);
    const qs = q.toString();
    return http.get<PayrollRunSummary[]>(`${base(wsId)}/runs${qs ? `?${qs}` : ''}`);
  },
  createRun: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/runs`, body),
  getRunDetail: (wsId: string, runId: string, reveal = true) =>
    http.get<any>(`${base(wsId)}/runs/${runId}${reveal ? '?reveal=true' : ''}`),
  calculateRun: (wsId: string, runId: string) => http.post<any>(`${base(wsId)}/runs/${runId}/calculate`, {}),
  addAdjustment: (wsId: string, runId: string, body: any) =>
    http.post<any>(`${base(wsId)}/runs/${runId}/adjustments`, body),
  resolveException: (wsId: string, runId: string, runItemId: string, note: string) =>
    http.post<any>(`${base(wsId)}/runs/${runId}/items/${runItemId}/resolve-exception`, { note }),
  submitRun: (wsId: string, runId: string, comment?: string) =>
    http.post<PayrollRunSummary>(`${base(wsId)}/runs/${runId}/submit`, { comment }),
  approveRun: (wsId: string, runId: string, comment?: string) =>
    http.post<PayrollRunSummary>(`${base(wsId)}/runs/${runId}/approve`, { comment }),
  lockRun: (wsId: string, runId: string) => http.post<PayrollRunSummary>(`${base(wsId)}/runs/${runId}/lock`, {}),
  finalizeRun: (wsId: string, runId: string) => http.post<PayrollRunSummary>(`${base(wsId)}/runs/${runId}/finalize`, {}),
  reverseRun: (wsId: string, runId: string, reason: string, idempotencyKey?: string) =>
    http.post<PayrollRunSummary>(`${base(wsId)}/runs/${runId}/reverse`, { reason, idempotencyKey }),
  decideRunReversal: (
    wsId: string,
    reversalRunId: string,
    body: { decision: 'APPROVE' | 'REJECT'; note?: string; expectedSnapshotHash?: string; idempotencyKey?: string },
  ) => http.post<PayrollRunSummary>(`${base(wsId)}/runs/${reversalRunId}/reversal/decide`, body),
  cancelRunReversal: (wsId: string, reversalRunId: string, comment?: string) =>
    http.post<PayrollRunSummary>(`${base(wsId)}/runs/${reversalRunId}/reversal/cancel`, { comment }),
  publishPayslips: (wsId: string, runId: string) =>
    http.post<{ publishedCount: number }>(`${base(wsId)}/runs/${runId}/publish-payslips`, {}),
  getRunReport: (wsId: string, runId: string, reportType: 'register' | 'department-costs' | 'deductions' | 'reimbursements' | 'variance') =>
    http.get<any>(`${base(wsId)}/runs/${runId}/reports/${reportType}`),
  downloadRunReport: (
    wsId: string,
    runId: string,
    reportType: 'register' | 'department-costs' | 'deductions' | 'reimbursements',
    format: 'csv' | 'xlsx',
  ) =>
    downloadAuthFile(
      `${base(wsId)}/runs/${runId}/reports/${reportType}?format=${format}`,
      `payroll-${reportType}.${format}`,
    ),
  exportBankTransferAdvice: (wsId: string, runId: string) =>
    downloadAuthFile(`${base(wsId)}/runs/${runId}/bank-export`, `bank-advice-${runId}.csv`, 'POST'),
  reconcilePayments: (wsId: string, runId: string, items: any[]) =>
    http.post<{ updatedCount: number }>(`${base(wsId)}/runs/${runId}/reconcile-payments`, { items }),

  // Part 10 Readiness, Salary Impact Simulator & Retro Valuation
  getReadiness: (wsId: string, params?: { periodKey?: string; departmentId?: string; branchId?: string }) => {
    const q = new URLSearchParams();
    if (params?.periodKey) q.set('periodKey', params.periodKey);
    if (params?.departmentId) q.set('departmentId', params.departmentId);
    if (params?.branchId) q.set('branchId', params.branchId);
    const qs = q.toString();
    return http.get<any>(`${base(wsId)}/readiness${qs ? `?${qs}` : ''}`);
  },
  previewSalaryImpact: (
    wsId: string,
    body: {
      employeeId: string;
      periodKey?: string;
      payableDaysOverride?: number;
      lopDaysOverride?: number;
      approvedOvertimeHoursOverride?: number;
      weekdayOvertimeHours?: number;
      weekendOvertimeHours?: number;
      holidayOvertimeHours?: number;
      nightOvertimeHours?: number;
      shiftAllowanceOverride?: number;
      bonusAmount?: number;
      incentiveAmount?: number;
      adhocEarnings?: number;
      adhocDeductions?: number;
    },
  ) => http.post<any>(`${base(wsId)}/salary-impact-preview`, body),
  createRetroAdjustment: (
    wsId: string,
    body: {
      employeeId: string;
      sourceRunId?: string;
      sourcePeriodKey: string;
      targetPeriodKey: string;
      deltaCategory?: string;
      deltaPayableDays?: number;
      deltaLopDays?: number;
      deltaOvertimeHours?: number;
      deltaAmount?: number;
      reason: string;
      idempotencyKey?: string;
    },
  ) => http.post<any>(`${base(wsId)}/retro-adjustments`, body),
  previewRetroAdjustment: (wsId: string, adjustmentId: string) =>
    http.get<any>(`${base(wsId)}/retro-adjustments/${adjustmentId}/preview`),
  reverseRetroAdjustment: (wsId: string, adjustmentId: string, reason: string, idempotencyKey?: string) =>
    http.post<any>(`${base(wsId)}/retro-adjustments/${adjustmentId}/reverse`, { reason, idempotencyKey }),

  // Payslips
  listPayslips: (wsId: string, params?: { employeeId?: string; periodKey?: string; payrollRunId?: string; mineOnly?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.employeeId) q.set('employeeId', params.employeeId);
    if (params?.periodKey) q.set('periodKey', params.periodKey);
    if (params?.payrollRunId) q.set('payrollRunId', params.payrollRunId);
    if (params?.mineOnly) q.set('mineOnly', 'true');
    const qs = q.toString();
    return http.get<{ selfOnly: boolean; items: any[] }>(`${base(wsId)}/payslips${qs ? `?${qs}` : ''}`);
  },
  getPayslipDetail: (wsId: string, payslipId: string) => http.get<any>(`${base(wsId)}/payslips/${payslipId}`),
  downloadPayslipPdf: (wsId: string, payslipId: string, payslipNumber?: string) =>
    downloadAuthFile(`${base(wsId)}/payslips/${payslipId}/pdf`, `${payslipNumber || payslipId}.pdf`),

  // Expenses, Loans & Benefits
  listExpenseCategories: (wsId: string) => http.get<any[]>(`${base(wsId)}/expense-categories`),
  upsertExpenseCategory: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/expense-categories`, body),
  listExpenses: (wsId: string, params?: { status?: string; mineOnly?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.status && params.status !== 'ALL') q.set('status', params.status);
    if (params?.mineOnly) q.set('mineOnly', 'true');
    const qs = q.toString();
    return http.get<any[]>(`${base(wsId)}/expenses${qs ? `?${qs}` : ''}`);
  },
  createExpenseClaim: async (wsId: string, data: Record<string, any>, receiptFile?: File | null) => {
    if (!receiptFile) return http.post<any>(`${base(wsId)}/expenses`, data);
    const form = new FormData();
    Object.entries(data).forEach(([k, v]) => {
      if (v !== undefined && v !== null) form.append(k, String(v));
    });
    form.append('receipt', receiptFile);
    return apiClient<any>(`${base(wsId)}/expenses`, {
      method: 'POST',
      body: form,
      timeoutMs: 60_000,
    });
  },
  extractExpenseReceipt: async (wsId: string, receiptFile: File): Promise<ExpenseAiExtractResult> => {
    const form = new FormData();
    form.append('receipt', receiptFile);
    return apiClient<ExpenseAiExtractResult>(`${base(wsId)}/expenses/ai-extract`, {
      method: 'POST',
      body: form,
      timeoutMs: 120_000,
    });
  },
  decideExpense: (
    wsId: string,
    claimId: string,
    body: {
      decision: 'APPROVED' | 'REJECTED';
      approvedAmount?: number;
      expectedAmount?: number;
      expectedReviewHash?: string;
      idempotencyKey?: string;
      comment?: string;
    },
  ) => http.post<any>(`${base(wsId)}/expenses/${claimId}/decide`, body),
  withdrawExpense: (wsId: string, claimId: string, reason?: string) =>
    http.post<any>(`${base(wsId)}/expenses/${claimId}/withdraw`, { reason }),
  resubmitExpense: (wsId: string, claimId: string, body: { title?: string; description?: string; amount?: number; idempotencyKey?: string }) =>
    http.post<any>(`${base(wsId)}/expenses/${claimId}/resubmit`, body),
  listLoans: (wsId: string, status?: string) =>
    http.get<any[]>(`${base(wsId)}/loans${status && status !== 'ALL' ? `?status=${status}` : ''}`),
  createLoan: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/loans`, body),
  withdrawLoan: (wsId: string, loanId: string, reason?: string) =>
    http.post<any>(`${base(wsId)}/loans/${loanId}/withdraw`, { reason }),
  decideLoan: (
    wsId: string,
    loanId: string,
    body: { decision: 'APPROVED' | 'REJECTED'; expectedReviewHash?: string; idempotencyKey?: string; comment?: string },
  ) => http.post<any>(`${base(wsId)}/loans/${loanId}/decide`, body),
  listBenefits: (wsId: string) => http.get<{ plans: any[]; enrollments: any[] }>(`${base(wsId)}/benefits`),
  upsertBenefitPlan: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/benefits/plans`, body),
  enrollBenefit: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/benefits/enrollments`, body),
  decideBenefitEnrollment: (
    wsId: string,
    enrollmentId: string,
    body: { decision: 'APPROVED' | 'REJECTED'; idempotencyKey?: string; comment?: string },
  ) => http.post<any>(`${base(wsId)}/benefits/enrollments/${enrollmentId}/decide`, body),
};
