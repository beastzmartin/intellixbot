import { apiClient, getAccessToken } from './client';
import { API_CONFIG } from './config';

const API_BASE_URL = API_CONFIG.baseUrl;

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
  const token = getAccessToken();
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    credentials: 'include',
  });
  if (!res.ok) {
    let msg = `Download failed (${res.status})`;
    try {
      const err = await res.json();
      msg = err?.message || err?.detail || msg;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') || '';
  const m = /filename="?([^"]+)"?/i.exec(cd);
  const filename = m?.[1] || fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return filename;
}

const base = (wsId: string) => `/workspaces/${wsId}/hrms/payroll`;

export const hrmsPayrollApi = {
  // Dashboard & Settings
  getDashboard: (wsId: string, reveal = false) =>
    apiClient.get<PayrollDashboardResponse>(`${base(wsId)}/dashboard${reveal ? '?reveal=true' : ''}`),
  getSettings: (wsId: string) =>
    apiClient.get<{ settings: PayrollSettings; statutoryReadiness: StatutoryReadiness }>(`${base(wsId)}/settings`),
  updateSettings: (wsId: string, body: Partial<PayrollSettings>) =>
    apiClient.put<PayrollSettings>(`${base(wsId)}/settings`, body),

  // Statutory Rules
  listStatutoryRules: (wsId: string, params?: { jurisdiction?: string; includeSuperseded?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.jurisdiction) q.set('jurisdiction', params.jurisdiction);
    if (params?.includeSuperseded) q.set('includeSuperseded', 'true');
    const qs = q.toString();
    return apiClient.get<{ items: StatutoryRuleSet[]; readiness: StatutoryReadiness }>(`${base(wsId)}/statutory-rules${qs ? `?${qs}` : ''}`);
  },
  seedIndianStatutoryRules: (wsId: string) =>
    apiClient.post<{ createdCount: number; notice: string }>(`${base(wsId)}/statutory-rules/seed-india`, {}),
  upsertStatutoryRule: (wsId: string, body: any) =>
    apiClient.post<StatutoryRuleSet>(`${base(wsId)}/statutory-rules`, body),
  verifyStatutoryRule: (wsId: string, ruleId: string, verificationNotes: string) =>
    apiClient.post<StatutoryRuleSet>(`${base(wsId)}/statutory-rules/${ruleId}/verify`, { verificationNotes }),

  // Components, Formula Validator & Templates
  listComponents: (wsId: string) => apiClient.get<SalaryComponent[]>(`${base(wsId)}/components`),
  upsertComponent: (wsId: string, body: any) => apiClient.post<SalaryComponent>(`${base(wsId)}/components`, body),
  previewFormula: (wsId: string, formulaExpression: string, sampleVariables?: Record<string, number>) =>
    apiClient.post<{ valid: boolean; referencedVariables: string[]; evaluatedResult: string }>(
      `${base(wsId)}/formulas/preview`,
      { formulaExpression, sampleVariables },
    ),
  listTemplates: (wsId: string) => apiClient.get<SalaryTemplate[]>(`${base(wsId)}/templates`),
  upsertTemplate: (wsId: string, body: any) => apiClient.post<SalaryTemplate>(`${base(wsId)}/templates`, body),

  // Employee Compensations & Revisions
  listCompensations: (wsId: string, params?: { search?: string; departmentId?: string; wageType?: string; reveal?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.search) q.set('search', params.search);
    if (params?.departmentId && params.departmentId !== 'ALL') q.set('departmentId', params.departmentId);
    if (params?.wageType && params.wageType !== 'ALL') q.set('wageType', params.wageType);
    if (params?.reveal) q.set('reveal', 'true');
    const qs = q.toString();
    return apiClient.get<{ masked: boolean; items: any[] }>(`${base(wsId)}/compensations${qs ? `?${qs}` : ''}`);
  },
  getEmployeeCompensation: (wsId: string, employeeId: string) =>
    apiClient.get<any>(`${base(wsId)}/employees/${employeeId}/compensation`),
  assignOrReviseCompensation: (wsId: string, body: any) =>
    apiClient.post<any>(`${base(wsId)}/compensations`, body),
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
    apiClient.get<{ periodKey: string; attendanceModuleSubscribed: boolean; items: any[] }>(
      `${base(wsId)}/inputs?periodKey=${encodeURIComponent(periodKey)}`,
    ),
  upsertInputs: (wsId: string, body: { periodKey: string; source?: string; items: any[] }) =>
    apiClient.post<{ savedCount: number }>(`${base(wsId)}/inputs`, body),
  listRuns: (wsId: string, params?: { periodKey?: string; status?: string; runType?: string }) => {
    const q = new URLSearchParams();
    if (params?.periodKey) q.set('periodKey', params.periodKey);
    if (params?.status && params.status !== 'ALL') q.set('status', params.status);
    if (params?.runType && params.runType !== 'ALL') q.set('runType', params.runType);
    const qs = q.toString();
    return apiClient.get<PayrollRunSummary[]>(`${base(wsId)}/runs${qs ? `?${qs}` : ''}`);
  },
  createRun: (wsId: string, body: any) => apiClient.post<any>(`${base(wsId)}/runs`, body),
  getRunDetail: (wsId: string, runId: string, reveal = true) =>
    apiClient.get<any>(`${base(wsId)}/runs/${runId}${reveal ? '?reveal=true' : ''}`),
  calculateRun: (wsId: string, runId: string) => apiClient.post<any>(`${base(wsId)}/runs/${runId}/calculate`, {}),
  addAdjustment: (wsId: string, runId: string, body: any) =>
    apiClient.post<any>(`${base(wsId)}/runs/${runId}/adjustments`, body),
  resolveException: (wsId: string, runId: string, runItemId: string, note: string) =>
    apiClient.post<any>(`${base(wsId)}/runs/${runId}/items/${runItemId}/resolve-exception`, { note }),
  submitRun: (wsId: string, runId: string, comment?: string) =>
    apiClient.post<PayrollRunSummary>(`${base(wsId)}/runs/${runId}/submit`, { comment }),
  approveRun: (wsId: string, runId: string, comment?: string) =>
    apiClient.post<PayrollRunSummary>(`${base(wsId)}/runs/${runId}/approve`, { comment }),
  lockRun: (wsId: string, runId: string) => apiClient.post<PayrollRunSummary>(`${base(wsId)}/runs/${runId}/lock`, {}),
  finalizeRun: (wsId: string, runId: string) => apiClient.post<PayrollRunSummary>(`${base(wsId)}/runs/${runId}/finalize`, {}),
  reverseRun: (wsId: string, runId: string, reason: string) =>
    apiClient.post<PayrollRunSummary>(`${base(wsId)}/runs/${runId}/reverse`, { reason }),
  publishPayslips: (wsId: string, runId: string) =>
    apiClient.post<{ publishedCount: number }>(`${base(wsId)}/runs/${runId}/publish-payslips`, {}),
  getRunReport: (wsId: string, runId: string, reportType: 'register' | 'department-costs' | 'deductions' | 'reimbursements' | 'variance') =>
    apiClient.get<any>(`${base(wsId)}/runs/${runId}/reports/${reportType}`),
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
    apiClient.post<{ updatedCount: number }>(`${base(wsId)}/runs/${runId}/reconcile-payments`, { items }),

  // Payslips
  listPayslips: (wsId: string, params?: { employeeId?: string; periodKey?: string; mineOnly?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.employeeId) q.set('employeeId', params.employeeId);
    if (params?.periodKey) q.set('periodKey', params.periodKey);
    if (params?.mineOnly) q.set('mineOnly', 'true');
    const qs = q.toString();
    return apiClient.get<{ selfOnly: boolean; items: any[] }>(`${base(wsId)}/payslips${qs ? `?${qs}` : ''}`);
  },
  getPayslipDetail: (wsId: string, payslipId: string) => apiClient.get<any>(`${base(wsId)}/payslips/${payslipId}`),
  downloadPayslipPdf: (wsId: string, payslipId: string, payslipNumber?: string) =>
    downloadAuthFile(`${base(wsId)}/payslips/${payslipId}/pdf`, `${payslipNumber || payslipId}.pdf`),

  // Expenses, Loans & Benefits
  listExpenseCategories: (wsId: string) => apiClient.get<any[]>(`${base(wsId)}/expense-categories`),
  upsertExpenseCategory: (wsId: string, body: any) => apiClient.post<any>(`${base(wsId)}/expense-categories`, body),
  listExpenses: (wsId: string, params?: { status?: string; mineOnly?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.status && params.status !== 'ALL') q.set('status', params.status);
    if (params?.mineOnly) q.set('mineOnly', 'true');
    const qs = q.toString();
    return apiClient.get<any[]>(`${base(wsId)}/expenses${qs ? `?${qs}` : ''}`);
  },
  createExpenseClaim: async (wsId: string, data: Record<string, any>, receiptFile?: File | null) => {
    if (!receiptFile) return apiClient.post<any>(`${base(wsId)}/expenses`, data);
    const form = new FormData();
    Object.entries(data).forEach(([k, v]) => {
      if (v !== undefined && v !== null) form.append(k, String(v));
    });
    form.append('receipt', receiptFile);
    const token = getAccessToken();
    const res = await fetch(`${API_BASE_URL}${base(wsId)}/expenses`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: form,
      credentials: 'include',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.message || 'Failed to submit expense claim');
    }
    return res.json();
  },
  decideExpense: (wsId: string, claimId: string, body: { decision: 'APPROVED' | 'REJECTED'; approvedAmount?: number; comment?: string }) =>
    apiClient.post<any>(`${base(wsId)}/expenses/${claimId}/decide`, body),
  listLoans: (wsId: string, status?: string) =>
    apiClient.get<any[]>(`${base(wsId)}/loans${status && status !== 'ALL' ? `?status=${status}` : ''}`),
  createLoan: (wsId: string, body: any) => apiClient.post<any>(`${base(wsId)}/loans`, body),
  decideLoan: (wsId: string, loanId: string, body: { decision: 'APPROVED' | 'REJECTED'; comment?: string }) =>
    apiClient.post<any>(`${base(wsId)}/loans/${loanId}/decide`, body),
  listBenefits: (wsId: string) => apiClient.get<{ plans: any[]; enrollments: any[] }>(`${base(wsId)}/benefits`),
  upsertBenefitPlan: (wsId: string, body: any) => apiClient.post<any>(`${base(wsId)}/benefits/plans`, body),
  enrollBenefit: (wsId: string, body: any) => apiClient.post<any>(`${base(wsId)}/benefits/enrollments`, body),
};
