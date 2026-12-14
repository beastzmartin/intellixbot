import { apiClient, getAccessToken } from './client';
import { API_CONFIG } from './config';
import type { MyWorkplaceFeatureKey, MyWorkplaceWorkspaceConfig } from '../workspace/my-workplace-access';

export interface MyWorkplaceOverviewResponse {
  workspaceId: string;
  workplaceAvailable: boolean;
  employeeLinked: boolean;
  employee: {
    id: string;
    employeeCode: string;
    fullName: string;
    designation?: string | null;
    workEmail?: string | null;
    workMode?: string | null;
    workLocation?: string | null;
    joiningDate?: string | null;
    employmentType?: string | null;
    status?: string;
    avatarUrl?: string | null;
    department?: { id: string; name: string } | null;
    branch?: { id: string; name: string; city?: string | null } | null;
    designationRef?: { id: string; name: string } | null;
    primaryManagerEmployee?: { id: string; employeeCode: string; fullName: string; designation?: string | null } | null;
  } | null;
  features: Record<MyWorkplaceFeatureKey, boolean>;
  enabledFeatures: MyWorkplaceFeatureKey[];
  config: MyWorkplaceWorkspaceConfig;
  permissions: {
    canEditOwnProfile: boolean;
    canApplyLeave: boolean;
    canSubmitCorrection: boolean;
    canSubmitWorkforceRequest: boolean;
    canSubmitExpense: boolean;
    canSubmitHelpdesk: boolean;
    canSubmitGrievance: boolean;
  };
  summaries: Record<string, any>;
}

export interface MyWorkplaceConfigResponse {
  workspaceId: string;
  config: MyWorkplaceWorkspaceConfig;
  featureDefinitions: Array<{
    key: MyWorkplaceFeatureKey;
    label: string;
    description: string;
    requiredAnyPermissions: string[];
    modulePaths: string[];
  }>;
}

async function downloadBinary(path: string, fallbackFilename: string): Promise<void> {
  const token = getAccessToken();
  const baseUrl = API_CONFIG.baseUrl;
  const res = await fetch(`${baseUrl}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    credentials: 'include',
  });
  if (!res.ok) {
    throw new Error(`Unable to download file (${res.status}).`);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const fileName = match?.[1] ? decodeURIComponent(match[1]) : fallbackFilename;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const myWorkplaceApi = {
  getOverview: (workspaceId: string): Promise<MyWorkplaceOverviewResponse> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/overview`),

  getConfig: (workspaceId: string): Promise<MyWorkplaceConfigResponse> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/config`),

  updateConfig: (
    workspaceId: string,
    payload: {
      enabled?: boolean;
      features?: Partial<Record<MyWorkplaceFeatureKey, boolean>>;
      allowProfileSelfEdit?: boolean;
      requireApprovalForProfileCorrection?: boolean;
    },
  ): Promise<{ workspaceId: string; config: MyWorkplaceWorkspaceConfig }> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/config`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getProfile: (workspaceId: string): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/profile`),

  updateProfile: (workspaceId: string, payload: Record<string, unknown>): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/profile`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  submitProfileCorrection: (
    workspaceId: string,
    payload: { section: 'EMPLOYMENT' | 'PERSONAL' | 'BANK' | 'TAX'; requestedChanges: Record<string, unknown>; reason: string },
  ): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/profile/correction-requests`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAttendance: (workspaceId: string): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/attendance`),

  submitAttendanceCorrection: (
    workspaceId: string,
    payload: { targetDate: string; requestedCheckInAt?: string; requestedCheckOutAt?: string; correctionCategory?: string; reason: string },
  ): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/attendance/corrections`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getShifts: (workspaceId: string): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/shifts`),

  getHolidays: (workspaceId: string): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/holidays`),

  getLeave: (workspaceId: string): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/leave`),

  applyLeave: (
    workspaceId: string,
    payload: {
      leaveTypeId?: string;
      leaveType?: string;
      startDate: string;
      endDate: string;
      durationMode?: 'FULL_DAY' | 'HALF_DAY' | 'HOURLY';
      isHalfDay?: boolean;
      halfDaySlot?: 'FIRST_HALF' | 'SECOND_HALF';
      reason?: string;
    },
  ): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/leave`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  cancelLeave: (workspaceId: string, leaveId: string, note?: string): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/leave/${leaveId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),

  listPayslips: (workspaceId: string): Promise<{ items: any[] }> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/payslips`),

  getPayslipDetail: (workspaceId: string, payslipId: string): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/payslips/${payslipId}`),

  downloadPayslipPdf: (workspaceId: string, payslipId: string, payslipNumber?: string): Promise<void> =>
    downloadBinary(
      `/workspaces/${workspaceId}/my-workplace/payslips/${payslipId}/pdf`,
      `${payslipNumber || 'payslip'}.pdf`,
    ),

  listTaxDeclarations: (workspaceId: string): Promise<any[]> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/tax-declarations`),

  upsertTaxDeclaration: (
    workspaceId: string,
    payload: { fiscalYear: string; taxRegime: 'NEW_REGIME' | 'OLD_REGIME'; declarations: Record<string, unknown>; totalDeclaredAmount?: number },
  ): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/tax-declarations`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listExpenses: (workspaceId: string): Promise<{ categories: any[]; claims: any[]; benefits: any[]; loans: any[] }> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/expenses`),

  createExpense: (
    workspaceId: string,
    payload: { categoryId: string; title: string; amount: number; expenseDate: string; merchant?: string; description?: string },
  ): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/expenses`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listAssets: (workspaceId: string): Promise<{ items: any[] }> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/assets`),

  acknowledgeAsset: (workspaceId: string, assignmentId: string, note?: string): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/assets/${assignmentId}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),

  listDocuments: (workspaceId: string): Promise<{ items: any[] }> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/documents`),

  downloadDocument: (workspaceId: string, documentId: string, fileName?: string): Promise<void> =>
    downloadBinary(
      `/workspaces/${workspaceId}/my-workplace/documents/${documentId}/download`,
      fileName || 'document.pdf',
    ),

  acknowledgeDocument: (workspaceId: string, documentId: string, note?: string): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/documents/${documentId}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),

  listPolicies: (workspaceId: string): Promise<{ items: any[] }> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/policies`),

  acknowledgePolicy: (workspaceId: string, policyId: string, note?: string): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/policies/${policyId}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),

  listHelpdesk: (workspaceId: string): Promise<{ items: any[] }> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/helpdesk`),

  createHelpdesk: (
    workspaceId: string,
    payload: { category: string; subject: string; description: string; priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT' },
  ): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/helpdesk`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  replyHelpdesk: (workspaceId: string, ticketId: string, message: string): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/helpdesk/${ticketId}/reply`, {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),

  listGrievances: (workspaceId: string): Promise<{ items: any[] }> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/grievances`),

  createGrievance: (
    workspaceId: string,
    payload: { category: string; severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'; description: string; isAnonymous?: boolean },
  ): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/grievances`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listOnboarding: (workspaceId: string): Promise<{ items: any[] }> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/onboarding`),

  completeOnboardingTask: (
    workspaceId: string,
    taskId: string,
    payload: { status?: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED'; notes?: string },
  ): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/onboarding/tasks/${taskId}/complete`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listTraining: (workspaceId: string): Promise<{ enrollments: any[]; skills: any[]; skillCatalog: any[]; certifications: any[] }> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/training`),

  updateTrainingProgress: (
    workspaceId: string,
    enrollmentId: string,
    payload: { status: 'ENROLLED' | 'IN_PROGRESS' | 'COMPLETED'; progressPercent?: number },
  ): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/training/enrollments/${enrollmentId}/progress`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  upsertSkill: (
    workspaceId: string,
    payload: { skillId?: string; skillName?: string; proficiencyLevel: number },
  ): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/training/skills`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getRequests: (workspaceId: string, query?: { source?: string; status?: string }): Promise<any> => {
    const qs = new URLSearchParams();
    if (query?.source && query.source !== 'ALL') qs.set('source', query.source);
    if (query?.status && query.status !== 'ALL') qs.set('status', query.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiClient(`/workspaces/${workspaceId}/my-workplace/requests${suffix}`);
  },

  submitWorkforceRequest: (
    workspaceId: string,
    payload: {
      requestType: 'WORK_FROM_HOME' | 'ON_DUTY' | 'OVERTIME' | 'SHIFT_CHANGE' | 'OPEN_SHIFT_CLAIM' | 'ATTENDANCE_REGULARIZATION';
      title?: string;
      targetDate?: string;
      endDate?: string;
      shiftId?: string;
      openShiftId?: string;
      workMode?: string;
      requestedMinutes?: number;
      reason?: string;
    },
  ): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/requests/workforce`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  withdrawWorkforceRequest: (workspaceId: string, requestId: string, note?: string): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/requests/workforce/${requestId}/withdraw`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),

  getPersonalReports: (workspaceId: string): Promise<any> =>
    apiClient(`/workspaces/${workspaceId}/my-workplace/reports`),
};
