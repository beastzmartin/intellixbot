import { apiClient, getAccessToken } from './client';
import { API_CONFIG } from './config';

const API_BASE_URL = API_CONFIG.baseUrl;
const base = (wsId: string) => `/workspaces/${wsId}/hrms`;

const http = {
  get: <T>(url: string) => apiClient.get<T>(url).then((r) => r.data),
  post: <T>(url: string, body?: unknown) => apiClient.post<T>(url, body).then((r) => r.data),
  patch: <T>(url: string, body?: unknown) => apiClient.patch<T>(url, body).then((r) => r.data),
};

export type HrmsReportDataset =
  | 'WORKFORCE_ROSTER'
  | 'TURNOVER_RETENTION'
  | 'LEAVE_UTILIZATION'
  | 'ATTENDANCE_OVERTIME'
  | 'PAYROLL_COST_SUMMARY'
  | 'EXPENSE_ANALYSIS'
  | 'RECRUITMENT_FUNNEL'
  | 'ONBOARDING_PROBATION'
  | 'PERFORMANCE_LEARNING';

export interface RunHrmsCustomReportInput {
  dataset: HrmsReportDataset;
  from?: string;
  to?: string;
  departmentId?: string;
  branchId?: string;
  employmentType?: string;
  limit?: number;
}

export const hrmsPart05Api = {
  // Employee Self-Service
  getEmployeePortal: (wsId: string, revealSalary = false) =>
    http.get<any>(`${base(wsId)}/me/portal${revealSalary ? '?revealSalary=true' : ''}`),

  createCorrectionRequest: (
    wsId: string,
    body: {
      employeeId?: string;
      section: 'EMPLOYMENT' | 'PERSONAL' | 'BANK' | 'CONFIDENTIAL' | 'TAX';
      requestedChanges: Record<string, any>;
      reason: string;
      supportingAssetId?: string;
    },
  ) => http.post<any>(`${base(wsId)}/me/correction-requests`, body),

  listCorrectionRequests: (wsId: string, params?: { status?: string; mineOnly?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.status && params.status !== 'ALL') q.set('status', params.status);
    if (params?.mineOnly) q.set('mineOnly', 'true');
    const qs = q.toString();
    return http.get<any[]>(`${base(wsId)}/correction-requests${qs ? `?${qs}` : ''}`);
  },

  decideCorrectionRequest: (
    wsId: string,
    id: string,
    body: { decision: 'APPROVED' | 'REJECTED'; reviewNotes?: string },
  ) => http.post<any>(`${base(wsId)}/correction-requests/${id}/decide`, body),

  // Tax Declarations
  listTaxDeclarations: (wsId: string, params?: { fiscalYear?: string; mineOnly?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.fiscalYear) q.set('fiscalYear', params.fiscalYear);
    if (params?.mineOnly) q.set('mineOnly', 'true');
    const qs = q.toString();
    return http.get<any[]>(`${base(wsId)}/tax-declarations${qs ? `?${qs}` : ''}`);
  },

  upsertTaxDeclaration: (
    wsId: string,
    body: {
      employeeId?: string;
      fiscalYear: string;
      taxRegime: 'NEW_REGIME' | 'OLD_REGIME';
      declarationsJson: Record<string, number>;
      submitNow?: boolean;
    },
  ) => http.post<any>(`${base(wsId)}/tax-declarations`, body),

  verifyTaxDeclaration: (
    wsId: string,
    id: string,
    body: { status: 'VERIFIED' | 'REJECTED'; verifiedAmount?: number; reviewerNotes?: string },
  ) => http.post<any>(`${base(wsId)}/tax-declarations/${id}/verify`, body),

  // Manager Self-Service Hub & Team Transfers
  getManagerHub: (wsId: string) => http.get<any>(`${base(wsId)}/manager/hub`),

  listTeamTransfers: (wsId: string) => http.get<any[]>(`${base(wsId)}/manager/transfer-requests`),

  createTeamTransfer: (
    wsId: string,
    body: {
      employeeId: string;
      targetDepartmentId?: string;
      targetBranchId?: string;
      targetTeamId?: string;
      targetDesignationId?: string;
      targetManagerEmployeeId?: string;
      effectiveDate: string;
      reason: string;
    },
  ) => http.post<any>(`${base(wsId)}/manager/transfer-requests`, body),

  decideTeamTransfer: (
    wsId: string,
    id: string,
    body: { decision: 'APPROVED' | 'REJECTED'; decisionNotes?: string },
  ) => http.post<any>(`${base(wsId)}/manager/transfer-requests/${id}/decide`, body),

  // HR Administration: Custom Forms & Policy Exceptions
  listCustomForms: (wsId: string) => http.get<any[]>(`${base(wsId)}/custom-forms`),

  upsertCustomForm: (
    wsId: string,
    body: {
      id?: string;
      code: string;
      title: string;
      description?: string;
      formType?: 'ONBOARDING' | 'EXIT' | 'SURVEY' | 'DECLARATION' | 'GENERAL';
      fieldsJson: Array<{ key: string; label: string; type: string; required?: boolean; options?: string[] }>;
      targetDepartmentIds?: string[];
      isMandatory?: boolean;
      isActive?: boolean;
    },
  ) => http.post<any>(`${base(wsId)}/custom-forms`, body),

  submitCustomForm: (wsId: string, formId: string, responsesJson: Record<string, any>) =>
    http.post<any>(`${base(wsId)}/custom-forms/${formId}/submit`, { responsesJson }),

  listPolicyExceptions: (wsId: string) => http.get<any[]>(`${base(wsId)}/policy-exceptions`),

  upsertPolicyException: (
    wsId: string,
    body: {
      id?: string;
      code: string;
      title: string;
      policyArea: 'LEAVE' | 'ATTENDANCE' | 'SHIFT' | 'PROBATION' | 'EXPENSE' | 'NOTICE_PERIOD' | 'DOCUMENT' | 'CUSTOM';
      scopeType: 'DEPARTMENT' | 'EMPLOYEE';
      departmentId?: string;
      employeeId?: string;
      overrideRulesJson: Record<string, any>;
      reason: string;
      effectiveFrom: string;
      effectiveTo?: string;
      status?: 'ACTIVE' | 'EXPIRED' | 'REVOKED';
    },
  ) => http.post<any>(`${base(wsId)}/policy-exceptions`, body),

  // Analytics & Custom Report Builder
  getAnalyticsDashboard: (
    wsId: string,
    params?: { fromDate?: string; toDate?: string; departmentId?: string; branchId?: string; employmentType?: string },
  ) => {
    const q = new URLSearchParams();
    if (params?.fromDate) q.set('fromDate', params.fromDate);
    if (params?.toDate) q.set('toDate', params.toDate);
    if (params?.departmentId && params.departmentId !== 'ALL') q.set('departmentId', params.departmentId);
    if (params?.branchId && params.branchId !== 'ALL') q.set('branchId', params.branchId);
    if (params?.employmentType && params.employmentType !== 'ALL') q.set('employmentType', params.employmentType);
    const qs = q.toString();
    return http.get<any>(`${base(wsId)}/analytics/dashboard${qs ? `?${qs}` : ''}`);
  },

  runCustomReport: (wsId: string, body: RunHrmsCustomReportInput) =>
    http.post<any>(`${base(wsId)}/analytics/report`, body),

  exportCustomReport: async (wsId: string, body: RunHrmsCustomReportInput, format: 'csv' | 'xlsx' | 'pdf') => {
    const token = getAccessToken();
    const res = await fetch(`${API_BASE_URL}${base(wsId)}/analytics/export?format=${format}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      credentials: 'include',
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.message || 'Report export failed');
    }
    const blob = await res.blob();
    const cd = res.headers.get('content-disposition') || '';
    const match = /filename="?([^"]+)"?/i.exec(cd);
    const filename = match?.[1] || `hrms-${body.dataset.toLowerCase()}.${format}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return filename;
  },

  // Automation & Delivery Governance
  getAutomationOverview: (wsId: string) => http.get<any>(`${base(wsId)}/automation/overview`),

  runAutomationSweep: (wsId: string) => http.post<any>(`${base(wsId)}/automation/run-sweep`, {}),

  retryFailedDelivery: (wsId: string, deliveryId: string, reason?: string) =>
    http.post<any>(`${base(wsId)}/automation/deliveries/${deliveryId}/retry`, { reason }),
};
