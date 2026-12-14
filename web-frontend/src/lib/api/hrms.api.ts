import { apiClient, getAccessToken } from './client';
import { API_CONFIG } from './config';

const API_BASE_URL = API_CONFIG.baseUrl;

export interface HrmsSubscriptionState {
  available: boolean;
  isPersonal: boolean;
  status: string;
  access: 'FULL' | 'READ_ONLY' | 'RESTRICTED_SELF_SERVICE' | 'BLOCKED';
  expiredPolicy: string;
  billingMode: string;
  seatLimit: number | null;
  seatsUsed: number;
  memberSeatsAssigned: number;
  trialDaysLeft: number | null;
  features: {
    directory: boolean;
    orgStructure: boolean;
    documents: boolean;
    customFields: boolean;
    bulkOps: boolean;
    confidential: boolean;
    audit: boolean;
    leave?: boolean;
    shifts?: boolean;
    policies?: boolean;
    attendanceSync?: boolean;
    attendanceModuleSubscribed?: boolean;
    payroll?: boolean;
    expenses?: boolean;
    payslips?: boolean;
    recruitment?: boolean;
    onboarding?: boolean;
    performance?: boolean;
    learning?: boolean;
    assets?: boolean;
    helpdesk?: boolean;
    offboarding?: boolean;
    tasksModuleSubscribed?: boolean;
  };
  reason: string | null;
}

export interface HrmsEmployee {
  id: string;
  workspaceId: string;
  userId?: string | null;
  membershipId?: string | null;
  employeeCode: string;
  fullName: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  workEmail?: string | null;
  personalEmail?: string | null;
  phoneNumber?: string | null;
  alternatePhone?: string | null;
  avatarUrl?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  branchId?: string | null;
  legalEntityId?: string | null;
  designationId?: string | null;
  designation?: string | null;
  jobGradeId?: string | null;
  categoryId?: string | null;
  primaryManagerEmployeeId?: string | null;
  secondaryManagerEmployeeId?: string | null;
  employmentType: string;
  workMode?: string | null;
  workLocation?: string | null;
  joiningDate?: string | null;
  probationEndDate?: string | null;
  confirmationDate?: string | null;
  exitDate?: string | null;
  exitReason?: string | null;
  status: string;
  tags: string[];
  hasLoginAccount: boolean;
  hasBankDetails?: boolean;
  hasConfidentialInfo?: boolean;
  archivedAt?: string | null;
  personalInfo?: Record<string, any> | null;
  emergencyContacts?: Array<Record<string, any>> | null;
  qualifications?: Array<Record<string, any>> | null;
  previousEmployment?: Array<Record<string, any>> | null;
  bankDetails?: Record<string, any> | null;
  confidentialInfo?: Record<string, any> | null;
  customFieldValues?: Record<string, any> | null;
  fieldAccess?: Record<string, { view: boolean; edit: boolean }>;
  department?: { id: string; name: string; code?: string | null; color?: string | null } | null;
  team?: { id: string; name: string; code?: string | null } | null;
  branch?: { id: string; name: string; code?: string | null; city?: string | null; country?: string | null } | null;
  legalEntity?: { id: string; name: string; code?: string | null } | null;
  designationRef?: { id: string; name: string; code?: string | null; level?: number } | null;
  jobGrade?: { id: string; name: string; code: string; rankOrder?: number } | null;
  category?: { id: string; name: string; code?: string | null; color?: string | null } | null;
  primaryManagerEmployee?: { id: string; employeeCode: string; fullName: string; designation?: string | null; avatarUrl?: string | null } | null;
  secondaryManagerEmployee?: { id: string; employeeCode: string; fullName: string; designation?: string | null; avatarUrl?: string | null } | null;
  directReportEmployees?: Array<{ id: string; employeeCode: string; fullName: string; designation?: string | null; status: string }>;
  employmentHistory?: Array<{
    id: string;
    changeType: string;
    effectiveDate: string;
    previousValues?: Record<string, any> | null;
    newValues?: Record<string, any> | null;
    reason?: string | null;
    notes?: string | null;
    createdAt: string;
  }>;
  _count?: { directReportEmployees: number; documents: number };
}

export interface HrmsDirectoryResponse {
  items: HrmsEmployee[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface HrmsDashboardResponse {
  subscription: HrmsSubscriptionState;
  summary: {
    totalHeadcount: number;
    activeCount: number;
    probationCount: number;
    internshipCount: number;
    contractualCount: number;
    archivedCount: number;
    withLoginAccount: number;
    withoutLoginAccount: number;
    unlinkedWorkspaceMembers: number;
    departmentsCount: number;
    branchesCount: number;
    expiringDocumentsCount: number;
    pendingAcknowledgmentsCount: number;
    onLeaveTodayCount?: number;
    pendingLeaveRequestsCount?: number;
    pendingWorkforceRequestsCount?: number;
    activePoliciesCount?: number;
  };
  statusBreakdown: Array<{ status: string; count: number }>;
  employmentTypeBreakdown: Array<{ type: string; count: number }>;
  departmentBreakdown: Array<{ id: string; name: string; color: string | null; count: number }>;
  recentJoiners: any[];
  probationEndingSoon: any[];
  expiringDocuments: any[];
  recentAudit: any[];
}

export interface HrmsOrgStructure {
  departments: any[];
  legalEntities: any[];
  branches: any[];
  designations: any[];
  jobGrades: any[];
  teams: any[];
  categories: any[];
  customFields: any[];
}

export interface HrmsDocumentItem {
  id: string;
  workspaceId: string;
  employeeId: string;
  templateId?: string | null;
  title: string;
  category: string;
  description?: string | null;
  documentNumber?: string | null;
  issueDate?: string | null;
  expiryDate?: string | null;
  reminderDaysBefore: number;
  currentVersion: number;
  visibility: string;
  isConfidential: boolean;
  requiresAcknowledgment: boolean;
  acknowledgedAt?: string | null;
  acknowledgmentNote?: string | null;
  status: string;
  computedStatus?: string;
  daysUntilExpiry?: number | null;
  tags: string[];
  downloadUrl?: string | null;
  employee?: { id: string; employeeCode: string; fullName: string; designation?: string | null; department?: { id: string; name: string } | null };
  versions?: Array<{ id: string; versionNumber: number; fileName: string; mimeType: string; sizeBytes: number; changeNote?: string | null; createdAt: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface HrmsPolicyDetail {
  id: string;
  code: string;
  title: string;
  category: string;
  version: number;
  scopeType: string;
  summary: string | null;
  content: string;
  contentHash: string;
  hasContent: boolean;
  effectiveFrom: string;
  status: string;
  requiresAcknowledgment: boolean;
  acknowledgedByMe: boolean;
  myAcknowledgedAt: string | null;
  canAcknowledge: boolean;
}

export const hrmsApi = {
  getStatus: (workspaceId: string) =>
    apiClient<HrmsSubscriptionState>(`/workspaces/${workspaceId}/hrms/status`),

  getDashboard: (workspaceId: string) =>
    apiClient<HrmsDashboardResponse>(`/workspaces/${workspaceId}/hrms/dashboard`),

  listEmployees: (workspaceId: string, params?: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== '' && v !== 'ALL') qs.set(k, String(v));
    }
    const q = qs.toString();
    return apiClient<HrmsDirectoryResponse>(`/workspaces/${workspaceId}/hrms/employees${q ? `?${q}` : ''}`);
  },

  listUnlinkedMembers: (workspaceId: string) =>
    apiClient<Array<{ membershipId: string; userId: string; displayName: string; email?: string | null; phoneNumber?: string | null; role: { id: string; name: string; key?: string | null } }>>(
      `/workspaces/${workspaceId}/hrms/employees/unlinked-members`,
    ),

  getEmployee: (workspaceId: string, employeeId: string, revealConfidential = false) =>
    apiClient<HrmsEmployee>(
      `/workspaces/${workspaceId}/hrms/employees/${employeeId}${revealConfidential ? '?revealConfidential=true' : ''}`,
    ),

  createEmployee: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<HrmsEmployee>(`/workspaces/${workspaceId}/hrms/employees`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateEmployee: (workspaceId: string, employeeId: string, payload: Record<string, unknown>) =>
    apiClient<HrmsEmployee>(`/workspaces/${workspaceId}/hrms/employees/${employeeId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  linkMember: (workspaceId: string, employeeId: string, userId: string) =>
    apiClient<HrmsEmployee>(`/workspaces/${workspaceId}/hrms/employees/${employeeId}/link-member`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }),

  unlinkMember: (workspaceId: string, employeeId: string) =>
    apiClient<HrmsEmployee>(`/workspaces/${workspaceId}/hrms/employees/${employeeId}/unlink-member`, {
      method: 'POST',
    }),

  transferOrPromote: (workspaceId: string, employeeId: string, payload: Record<string, unknown>) =>
    apiClient<HrmsEmployee>(`/workspaces/${workspaceId}/hrms/employees/${employeeId}/transfer-promote`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  archiveEmployee: (workspaceId: string, employeeId: string, payload: Record<string, unknown>) =>
    apiClient<HrmsEmployee>(`/workspaces/${workspaceId}/hrms/employees/${employeeId}/archive`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  restoreEmployee: (workspaceId: string, employeeId: string) =>
    apiClient<HrmsEmployee>(`/workspaces/${workspaceId}/hrms/employees/${employeeId}/restore`, {
      method: 'POST',
    }),

  bulkAction: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<{ action: string; requested: number; updatedCount: number; errors: Array<{ employeeId: string; message: string }> }>(
      `/workspaces/${workspaceId}/hrms/employees/bulk-action`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  bulkImport: (workspaceId: string, payload: { dryRun?: boolean; rows: Array<Record<string, unknown>> }) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/employees/bulk-import`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  exportCsv: async (workspaceId: string, params?: Record<string, string | undefined>): Promise<void> => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v && v !== 'ALL') qs.set(k, v);
    }
    const token = getAccessToken();
    const res = await fetch(
      `${API_BASE_URL}/workspaces/${workspaceId}/hrms/employees/export${qs.toString() ? `?${qs.toString()}` : ''}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include',
      },
    );
    if (!res.ok) throw new Error('Unable to export CSV');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hrms-employees-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  },

  // --- Org Structure & Chart ---

  getStructure: (workspaceId: string) =>
    apiClient<HrmsOrgStructure>(`/workspaces/${workspaceId}/hrms/org/structure`),

  getOrgChart: (workspaceId: string) =>
    apiClient<{
      totalEmployees: number;
      totalDepartments: number;
      totalBranches: number;
      reportingTree: any[];
      departmentTree: any[];
      branches: any[];
    }>(`/workspaces/${workspaceId}/hrms/org/chart`),

  saveOrgUnit: (
    workspaceId: string,
    kind: 'legal-entities' | 'branches' | 'job-grades' | 'designations' | 'teams' | 'categories',
    payload: Record<string, unknown>,
    id?: string,
  ) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/org/${kind}${id ? `/${id}` : ''}`, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }),

  deleteOrgUnit: (
    workspaceId: string,
    kind: 'legal-entities' | 'branches' | 'job-grades' | 'designations' | 'teams' | 'categories',
    id: string,
  ) =>
    apiClient<{ success: boolean }>(`/workspaces/${workspaceId}/hrms/org/${kind}/${id}`, {
      method: 'DELETE',
    }),

  saveCustomField: (workspaceId: string, payload: Record<string, unknown>, id?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/custom-fields${id ? `/${id}` : ''}`, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }),

  deleteCustomField: (workspaceId: string, id: string) =>
    apiClient<{ success: boolean }>(`/workspaces/${workspaceId}/hrms/custom-fields/${id}`, {
      method: 'DELETE',
    }),

  // --- Documents & Templates ---

  listDocuments: (workspaceId: string, params?: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== '' && v !== 'ALL') qs.set(k, String(v));
    }
    const q = qs.toString();
    return apiClient<HrmsDocumentItem[]>(`/workspaces/${workspaceId}/hrms/documents${q ? `?${q}` : ''}`);
  },

  uploadDocument: async (workspaceId: string, employeeId: string, formData: FormData): Promise<HrmsDocumentItem> => {
    const token = getAccessToken();
    const res = await fetch(`${API_BASE_URL}/workspaces/${workspaceId}/hrms/employees/${employeeId}/documents`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || err.detail || 'Document upload failed');
    }
    return res.json();
  },

  uploadDocumentVersion: async (workspaceId: string, documentId: string, formData: FormData): Promise<HrmsDocumentItem> => {
    const token = getAccessToken();
    const res = await fetch(`${API_BASE_URL}/workspaces/${workspaceId}/hrms/documents/${documentId}/versions`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || err.detail || 'Version upload failed');
    }
    return res.json();
  },

  downloadDocument: async (workspaceId: string, documentId: string, fileName?: string, version?: number): Promise<void> => {
    const token = getAccessToken();
    const qs = version ? `?version=${version}` : '';
    const res = await fetch(`${API_BASE_URL}/workspaces/${workspaceId}/hrms/documents/${documentId}/download${qs}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'Unable to download document');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'document';
    a.click();
    URL.revokeObjectURL(url);
  },

  acknowledgeDocument: (workspaceId: string, documentId: string, note?: string) =>
    apiClient<HrmsDocumentItem>(`/workspaces/${workspaceId}/hrms/documents/${documentId}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),

  deleteDocument: (workspaceId: string, documentId: string) =>
    apiClient<{ success: boolean }>(`/workspaces/${workspaceId}/hrms/documents/${documentId}`, {
      method: 'DELETE',
    }),

  sendExpiryReminders: (workspaceId: string) =>
    apiClient<{ remindersProcessed: number; documentIds: string[] }>(
      `/workspaces/${workspaceId}/hrms/documents/send-expiry-reminders`,
      { method: 'POST' },
    ),

  listTemplates: (workspaceId: string) =>
    apiClient<any[]>(`/workspaces/${workspaceId}/hrms/document-templates`),

  saveTemplate: (workspaceId: string, payload: Record<string, unknown>, id?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/document-templates${id ? `/${id}` : ''}`, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }),

  deleteTemplate: (workspaceId: string, id: string) =>
    apiClient<{ success: boolean }>(`/workspaces/${workspaceId}/hrms/document-templates/${id}`, {
      method: 'DELETE',
    }),

  generateDocumentFromTemplate: (workspaceId: string, employeeId: string, payload: Record<string, unknown>) =>
    apiClient<HrmsDocumentItem>(`/workspaces/${workspaceId}/hrms/employees/${employeeId}/documents/generate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // --- Settings & Audit ---

  getSettings: (workspaceId: string) =>
    apiClient<{
      subscription: HrmsSubscriptionState;
      settings: Record<string, any>;
      rolePresets: Array<{ key: string; label: string; description: string; scope: string }>;
      workspaceRoles: Array<{ id: string; key: string | null; name: string; description?: string | null; isSystemRole: boolean }>;
    }>(`/workspaces/${workspaceId}/hrms/settings`),

  updateSettings: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/settings`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getAuditLogs: (workspaceId: string, params?: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== '' && v !== 'ALL') qs.set(k, String(v));
    }
    const q = qs.toString();
    return apiClient<{ items: any[]; total: number; limit: number; offset: number }>(
      `/workspaces/${workspaceId}/hrms/audit-logs${q ? `?${q}` : ''}`,
    );
  },

  // --- Advanced Leave Management ---

  getLeaveDashboard: (workspaceId: string) =>
    apiClient<{
      year: number;
      myEmployeeId: string | null;
      leaveTypes: any[];
      myBalances: any[];
      summary: { pendingCount: number; onLeaveTodayCount: number; upcomingCount: number; totalAvailableDays: number };
      pendingRequests: any[];
      onLeaveToday: any[];
      upcomingTeamLeaves: any[];
      recentHistory: any[];
      upcomingHolidays: any[];
      upcomingBlackouts: any[];
    }>(`/workspaces/${workspaceId}/hrms/leave/dashboard`),

  listLeaveTypes: (workspaceId: string) =>
    apiClient<any[]>(`/workspaces/${workspaceId}/hrms/leave/types`),

  saveLeaveType: (workspaceId: string, payload: Record<string, unknown>, id?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/types${id ? `/${id}` : ''}`, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }),

  listLeavePolicies: (workspaceId: string) =>
    apiClient<any[]>(`/workspaces/${workspaceId}/hrms/leave/policies`),

  saveLeavePolicy: (workspaceId: string, payload: Record<string, unknown>, id?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/policies${id ? `/${id}` : ''}`, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }),

  listBlackouts: (workspaceId: string) =>
    apiClient<any[]>(`/workspaces/${workspaceId}/hrms/leave/blackouts`),

  createBlackout: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/blackouts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteBlackout: (workspaceId: string, id: string) =>
    apiClient<{ deleted: boolean }>(`/workspaces/${workspaceId}/hrms/leave/blackouts/${id}`, { method: 'DELETE' }),

  listLeaveBalances: (workspaceId: string, params?: { employeeId?: string; year?: number }) => {
    const qs = new URLSearchParams();
    if (params?.employeeId) qs.set('employeeId', params.employeeId);
    if (params?.year) qs.set('year', String(params.year));
    const q = qs.toString();
    return apiClient<any[]>(`/workspaces/${workspaceId}/hrms/leave/balances${q ? `?${q}` : ''}`);
  },

  listLeaveLedger: (workspaceId: string, params?: { employeeId?: string; leaveTypeId?: string; year?: number }) => {
    const qs = new URLSearchParams();
    if (params?.employeeId) qs.set('employeeId', params.employeeId);
    if (params?.leaveTypeId) qs.set('leaveTypeId', params.leaveTypeId);
    if (params?.year) qs.set('year', String(params.year));
    const q = qs.toString();
    return apiClient<any[]>(`/workspaces/${workspaceId}/hrms/leave/ledger${q ? `?${q}` : ''}`);
  },

  adjustLeaveBalance: (workspaceId: string, payload: { employeeId: string; leaveTypeId: string; deltaDays: number; note: string; year?: number; entryType?: string }) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/balances/adjust`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  runLeaveAccruals: (workspaceId: string, payload: { year?: number; month?: number; employeeId?: string }) =>
    apiClient<{ year: number; month: number; creditedCount: number; totalDaysCredited: number }>(
      `/workspaces/${workspaceId}/hrms/leave/accruals/run`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  runCarryForward: (workspaceId: string, payload: { fromYear?: number; toYear?: number; employeeId?: string }) =>
    apiClient<{ fromYear: number; toYear: number; processed: number; totalCarried: number; totalExpired: number }>(
      `/workspaces/${workspaceId}/hrms/leave/carry-forward/run`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  encashLeave: (workspaceId: string, payload: { employeeId: string; leaveTypeId: string; days: number; year?: number; note?: string }) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/encash`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listLeaveRequests: (workspaceId: string, params?: Record<string, string | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v && v !== 'ALL') qs.set(k, v);
    }
    const q = qs.toString();
    return apiClient<any[]>(`/workspaces/${workspaceId}/hrms/leave/requests${q ? `?${q}` : ''}`);
  },

  applyLeave: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/requests`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  approveLeave: (workspaceId: string, id: string, comment?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/requests/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ comment }),
    }),

  rejectLeave: (workspaceId: string, id: string, comment?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/requests/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ comment }),
    }),

  cancelLeave: (workspaceId: string, id: string, comment?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/requests/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ comment }),
    }),

  extendLeave: (workspaceId: string, id: string, newEndDate: string, reason?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/requests/${id}/extend`, {
      method: 'POST',
      body: JSON.stringify({ newEndDate, reason }),
    }),

  getLeaveCalendar: (workspaceId: string, params?: { from?: string; to?: string; departmentId?: string; branchId?: string }) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v) qs.set(k, v);
    }
    const q = qs.toString();
    return apiClient<{ from: string; to: string; leaves: any[]; holidays: any[]; blackouts: any[] }>(
      `/workspaces/${workspaceId}/hrms/leave/calendar${q ? `?${q}` : ''}`,
    );
  },

  downloadLeaveIcs: async (workspaceId: string) => {
    const token = getAccessToken();
    const res = await fetch(`${API_BASE_URL}/workspaces/${workspaceId}/hrms/leave/calendar.ics`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
    });
    if (!res.ok) throw new Error('Calendar feed export failed');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'hrms-leave-calendar.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // --- Holiday Calendars, Shifts, Roster, Workforce Requests & Attendance Sync ---

  listHolidayCalendars: (workspaceId: string, year?: number) =>
    apiClient<any[]>(`/workspaces/${workspaceId}/hrms/holiday-calendars${year ? `?year=${year}` : ''}`),

  saveHolidayCalendar: (workspaceId: string, payload: Record<string, unknown>, id?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/holiday-calendars${id ? `/${id}` : ''}`, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }),

  addHoliday: (workspaceId: string, calendarId: string, payload: Record<string, unknown>) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/holiday-calendars/${calendarId}/holidays`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteHoliday: (workspaceId: string, holidayId: string) =>
    apiClient<{ deleted: boolean }>(`/workspaces/${workspaceId}/hrms/holidays/${holidayId}`, { method: 'DELETE' }),

  listShifts: (
    workspaceId: string,
    params?: { status?: string; search?: string; shiftType?: string; branchId?: string; departmentId?: string },
  ) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v && v !== 'ALL') qs.set(k, v);
    }
    const q = qs.toString();
    return apiClient<any[]>(`/workspaces/${workspaceId}/hrms/shifts${q ? `?${q}` : ''}`);
  },

  saveShift: (workspaceId: string, payload: Record<string, unknown>, id?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/shifts${id ? `/${id}` : ''}`, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }),

  duplicateShift: (workspaceId: string, id: string, payload?: { code?: string; name?: string; saveAsDraft?: boolean }) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/shifts/${id}/duplicate`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  updateShiftStatus: (workspaceId: string, id: string, status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED', changeReason?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/shifts/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, changeReason }),
    }),

  listShiftVersions: (workspaceId: string, id: string) =>
    apiClient<{ shift: any; versions: any[]; diff?: any }>(`/workspaces/${workspaceId}/hrms/shifts/${id}/versions`),

  listShiftAssignments: (workspaceId: string) =>
    apiClient<any[]>(`/workspaces/${workspaceId}/hrms/shifts/assignments`),

  assignShift: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/shifts/assignments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getWeeklyRoster: (
    workspaceId: string,
    params?: {
      from?: string;
      to?: string;
      view?: 'daily' | 'weekly' | 'monthly';
      groupBy?: 'employee' | 'team' | 'department' | 'branch' | 'shift';
      departmentId?: string;
      branchId?: string;
      teamId?: string;
      shiftId?: string;
      search?: string;
      includeDrafts?: boolean;
      page?: number;
      limit?: number;
    },
  ) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    const q = qs.toString();
    return apiClient<{
      from: string;
      to: string;
      view?: string;
      groupBy?: string;
      dateKeys: string[];
      shifts: any[];
      rows: any[];
      groups?: Array<{ key: string; label: string; count: number; rows: any[] }>;
      pagination?: { page: number; limit: number; total: number; totalPages: number };
      draftCount?: number;
      summary?: {
        totalEmployees: number;
        scheduledCells: number;
        offCells: number;
        leaveCells: number;
        holidayCells: number;
        unassignedCells: number;
      };
    }>(`/workspaces/${workspaceId}/hrms/roster${q ? `?${q}` : ''}`);
  },

  upsertRosterEntry: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/roster`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  bulkAssignRoster: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<{ updatedCount: number; skippedLockedOverrideCount: number; warnings?: any[] }>(
      `/workspaces/${workspaceId}/hrms/roster/bulk-assign`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  copyRosterPeriod: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<{ copiedCount: number; skippedLockedOverrideCount: number; targetFrom: string; targetTo: string; warnings?: any[] }>(
      `/workspaces/${workspaceId}/hrms/roster/copy`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  saveDraftBatch: (workspaceId: string, payload: { entries: Array<Record<string, unknown>>; overrideConflictReason?: string }) =>
    apiClient<{ savedCount: number; entries: any[]; warnings?: any[] }>(
      `/workspaces/${workspaceId}/hrms/roster/draft-batch`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  getPublicationDiff: (workspaceId: string, params: { from: string; to: string; departmentId?: string; branchId?: string }) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v) qs.set(k, v);
    }
    return apiClient<{
      from: string;
      to: string;
      changeCount: number;
      affectedEmployees: any[];
      changes: any[];
      blockingConflicts: any[];
      warningConflicts: any[];
    }>(`/workspaces/${workspaceId}/hrms/roster/publish-diff?${qs.toString()}`);
  },

  publishRoster: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/roster/publish`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listPublications: (workspaceId: string) =>
    apiClient<any[]>(`/workspaces/${workspaceId}/hrms/roster/publications`),

  acknowledgeRoster: (workspaceId: string, payload: { publicationId?: string; from?: string; to?: string }) =>
    apiClient<{ acknowledgedCount: number; acknowledgedAt: string }>(
      `/workspaces/${workspaceId}/hrms/roster/acknowledge`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  getSchedulingConfig: (workspaceId: string) =>
    apiClient<{ workspaceId: string; timezone: string; config: Record<string, any> }>(
      `/workspaces/${workspaceId}/hrms/scheduling/config`,
    ),

  updateSchedulingConfig: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<{ workspaceId: string; config: Record<string, any> }>(
      `/workspaces/${workspaceId}/hrms/scheduling/config`,
      { method: 'PUT', body: JSON.stringify(payload) },
    ),

  listRotationPatterns: (workspaceId: string) =>
    apiClient<any[]>(`/workspaces/${workspaceId}/hrms/scheduling/rotations`),

  saveRotationPattern: (workspaceId: string, payload: Record<string, unknown>, id?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/scheduling/rotations${id ? `/${id}` : ''}`, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }),

  previewRotationSchedule: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/scheduling/rotations/preview`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  applyRotationSchedule: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/scheduling/rotations/apply`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listStaffingRequirements: (workspaceId: string) =>
    apiClient<any[]>(`/workspaces/${workspaceId}/hrms/scheduling/staffing-requirements`),

  saveStaffingRequirement: (workspaceId: string, payload: Record<string, unknown>, id?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/scheduling/staffing-requirements${id ? `/${id}` : ''}`, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }),

  deleteStaffingRequirement: (workspaceId: string, id: string) =>
    apiClient<{ deleted: boolean }>(`/workspaces/${workspaceId}/hrms/scheduling/staffing-requirements/${id}`, {
      method: 'DELETE',
    }),

  getStaffingCoverage: (
    workspaceId: string,
    params?: { from?: string; to?: string; branchId?: string; departmentId?: string; teamId?: string; shiftId?: string },
  ) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v && v !== 'ALL') qs.set(k, v);
    }
    const q = qs.toString();
    return apiClient<any>(`/workspaces/${workspaceId}/hrms/scheduling/coverage${q ? `?${q}` : ''}`);
  },

  suggestCandidates: (
    workspaceId: string,
    params: { date: string; shiftId: string; branchId?: string; departmentId?: string; teamId?: string; limit?: number },
  ) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    return apiClient<{ date: string; shiftId: string; shiftName: string; deterministicEngine: boolean; candidates: any[] }>(
      `/workspaces/${workspaceId}/hrms/scheduling/suggest-candidates?${qs.toString()}`,
    );
  },

  listOpenShifts: (
    workspaceId: string,
    params?: { from?: string; to?: string; status?: string; departmentId?: string; branchId?: string },
  ) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v && v !== 'ALL') qs.set(k, v);
    }
    const q = qs.toString();
    return apiClient<any[]>(`/workspaces/${workspaceId}/hrms/scheduling/open-shifts${q ? `?${q}` : ''}`);
  },

  createOpenShift: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/scheduling/open-shifts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  claimOpenShift: (workspaceId: string, openShiftId: string, payload?: { employeeId?: string; reason?: string }) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/scheduling/open-shifts/${openShiftId}/claim`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  assignOpenShift: (workspaceId: string, openShiftId: string, payload: { employeeId: string; notes?: string; overrideConflictReason?: string }) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/scheduling/open-shifts/${openShiftId}/assign`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  cancelOpenShift: (workspaceId: string, openShiftId: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/scheduling/open-shifts/${openShiftId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  getMyAvailability: (workspaceId: string, employeeId?: string) =>
    apiClient<any>(
      `/workspaces/${workspaceId}/hrms/scheduling/availability/me${employeeId ? `?employeeId=${encodeURIComponent(employeeId)}` : ''}`,
    ),

  saveMyAvailability: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/scheduling/availability/me`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  listTeamAvailability: (workspaceId: string, params?: { departmentId?: string; branchId?: string }) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v && v !== 'ALL') qs.set(k, v);
    }
    const q = qs.toString();
    return apiClient<any[]>(`/workspaces/${workspaceId}/hrms/scheduling/availability/team${q ? `?${q}` : ''}`);
  },

  getSchedulingConflicts: (workspaceId: string, params?: { from?: string; to?: string; departmentId?: string; branchId?: string }) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v && v !== 'ALL') qs.set(k, v);
    }
    const q = qs.toString();
    return apiClient<{ from: string; to: string; counts: { total: number; blocking: number; warnings: number; hints: number }; blocking: any[]; warnings: any[]; hints: any[] }>(
      `/workspaces/${workspaceId}/hrms/scheduling/conflicts${q ? `?${q}` : ''}`,
    );
  },

  getSchedulingAnalytics: (workspaceId: string, params?: { from?: string; to?: string; departmentId?: string; branchId?: string }) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v && v !== 'ALL') qs.set(k, v);
    }
    const q = qs.toString();
    return apiClient<any>(`/workspaces/${workspaceId}/hrms/scheduling/analytics${q ? `?${q}` : ''}`);
  },

  listWorkforceRequests: (workspaceId: string, params?: { requestType?: string; status?: string; employeeId?: string }) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v && v !== 'ALL') qs.set(k, v);
    }
    const q = qs.toString();
    return apiClient<any[]>(`/workspaces/${workspaceId}/hrms/workforce-requests${q ? `?${q}` : ''}`);
  },

  createWorkforceRequest: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/workforce-requests`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  approveWorkforceRequest: (workspaceId: string, id: string, comment?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/workforce-requests/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ comment }),
    }),

  rejectWorkforceRequest: (workspaceId: string, id: string, comment?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/workforce-requests/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ comment }),
    }),

  peerRespondWorkforceRequest: (workspaceId: string, id: string, decision: 'ACCEPT' | 'DECLINE', comment?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/workforce-requests/${id}/peer-respond`, {
      method: 'POST',
      body: JSON.stringify({ decision, comment }),
    }),

  withdrawWorkforceRequest: (workspaceId: string, id: string, comment?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/workforce-requests/${id}/withdraw`, {
      method: 'POST',
      body: JSON.stringify({ comment }),
    }),

  getAttendanceOverview: (workspaceId: string, params?: { from?: string; to?: string; employeeId?: string }) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v) qs.set(k, v);
    }
    const q = qs.toString();
    return apiClient<{
      attendanceModuleSubscribed: boolean;
      manualEntryAllowed: boolean;
      from: string;
      to: string;
      records: any[];
    }>(`/workspaces/${workspaceId}/hrms/attendance/overview${q ? `?${q}` : ''}`);
  },

  reconcileAttendance: (workspaceId: string, params?: { from?: string; to?: string }) => {
    const qs = new URLSearchParams();
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    const q = qs.toString();
    return apiClient<{ from: string; to: string; syncedCount: number }>(
      `/workspaces/${workspaceId}/hrms/attendance/reconcile${q ? `?${q}` : ''}`,
      { method: 'POST' },
    );
  },

  importManualAttendance: (workspaceId: string, rows: Array<Record<string, unknown>>) =>
    apiClient<{ imported: number }>(`/workspaces/${workspaceId}/hrms/attendance/import`, {
      method: 'POST',
      body: JSON.stringify({ rows }),
    }),

  // --- Workforce Policy Engine ---

  listWorkforcePolicies: (workspaceId: string, params?: { category?: string; scopeType?: string; includeSuperseded?: string }) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v && v !== 'ALL') qs.set(k, v);
    }
    const q = qs.toString();
    return apiClient<any[]>(`/workspaces/${workspaceId}/hrms/policies${q ? `?${q}` : ''}`);
  },

  getPolicyRevisions: (workspaceId: string, groupId: string) =>
    apiClient<any[]>(`/workspaces/${workspaceId}/hrms/policies/${groupId}/revisions`),

  saveWorkforcePolicy: (workspaceId: string, payload: Record<string, unknown>) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/policies`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getWorkforcePolicy: (workspaceId: string, policyId: string) =>
    apiClient<HrmsPolicyDetail>(`/workspaces/${workspaceId}/hrms/policies/${policyId}`),

  /** `policyVersion` and `contentHash` come from the text that was on screen; the server refuses any other version. */
  acknowledgeWorkforcePolicy: (
    workspaceId: string,
    policyId: string,
    read: { policyVersion: number; contentHash: string; note?: string },
  ) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/policies/${policyId}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify(read),
    }),

  // --- Deep Attendance & Payroll Cut-off Reconciliation ---

  getEmployeeAttendanceSummary: (workspaceId: string, employeeId: string, days = 30) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/employees/${employeeId}/attendance-summary?days=${days}`),

  getPayrollAttendanceReconciliation: (workspaceId: string, runId: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/payroll/runs/${runId}/attendance-reconciliation`),

  reconcilePayrollAttendance: (
    workspaceId: string,
    runId: string,
    body?: { waiveOpenDiscrepancies?: boolean; note?: string },
  ) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/payroll/runs/${runId}/reconcile-attendance`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),

  listPayrollRetroAdjustments: (workspaceId: string, status?: string) =>
    apiClient<any[]>(
      `/workspaces/${workspaceId}/hrms/payroll/retro-adjustments${status ? `?status=${encodeURIComponent(status)}` : ''}`,
    ),

  decidePayrollRetroAdjustment: (
    workspaceId: string,
    adjustmentId: string,
    decision: 'APPROVE' | 'REJECT',
    note?: string,
  ) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/payroll/retro-adjustments/${adjustmentId}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision, note }),
    }),

  syncWorkspaceEmployees: (workspaceId: string, lookbackDays = 30) =>
    apiClient<{
      totalActiveMembers: number;
      createdCount: number;
      linkedCount: number;
      alreadySyncedCount: number;
      reconciledAttendanceCount: number;
    }>(`/workspaces/${workspaceId}/hrms/employees/sync-workspace?lookbackDays=${lookbackDays}`, {
      method: 'POST',
    }),

  grantHolidayCompOff: (workspaceId: string, attendanceRecordId: string, days?: number) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/attendance/${attendanceRecordId}/comp-off`, {
      method: 'POST',
      body: JSON.stringify(days !== undefined ? { days } : {}),
    }),

  // --- Monthly Attendance Closing & Snapshots ---

  listAttendancePeriods: (workspaceId: string) =>
    apiClient<any[]>(`/workspaces/${workspaceId}/hrms/attendance-periods`),

  getAttendancePeriodDetail: (workspaceId: string, periodKey: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/attendance-periods/${encodeURIComponent(periodKey)}`),

  prepareAttendancePeriod: (
    workspaceId: string,
    periodKey: string,
    notes?: string,
    filters?: { employeeIds?: string[]; departmentId?: string; branchId?: string; teamId?: string },
  ) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/attendance-periods/prepare`, {
      method: 'POST',
      body: JSON.stringify({ periodKey, notes, ...filters }),
    }),

  verifyAttendancePeriodSnapshots: (workspaceId: string, periodKey: string, version?: number) =>
    apiClient<any>(
      `/workspaces/${workspaceId}/hrms/attendance-periods/${encodeURIComponent(periodKey)}/verify-snapshots${version !== undefined ? `?version=${version}` : ''}`,
    ),

  submitAttendancePeriod: (workspaceId: string, periodKey: string, comment?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/attendance-periods/${encodeURIComponent(periodKey)}/submit`, {
      method: 'POST',
      body: JSON.stringify({ comment }),
    }),

  decideAttendancePeriod: (workspaceId: string, periodKey: string, decision: 'APPROVE' | 'REJECT', comment?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/attendance-periods/${encodeURIComponent(periodKey)}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision, comment }),
    }),

  lockAttendancePeriod: (workspaceId: string, periodKey: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/attendance-periods/${encodeURIComponent(periodKey)}/lock`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  reopenAttendancePeriod: (workspaceId: string, periodKey: string, reason: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/attendance-periods/${encodeURIComponent(periodKey)}/reopen`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  // --- Part 10: Leave Conflicts, Comp-Off FIFO Ledger, Consistency & Task Utilization ---

  listLeaveConflicts: (
    workspaceId: string,
    params?: {
      from?: string;
      to?: string;
      severity?: string;
      conflictType?: string;
      status?: string;
      employeeId?: string;
      departmentId?: string;
    },
  ) => {
    const q = new URLSearchParams();
    if (params?.from) q.set('from', params.from);
    if (params?.to) q.set('to', params.to);
    if (params?.severity) q.set('severity', params.severity);
    if (params?.conflictType) q.set('conflictType', params.conflictType);
    if (params?.status) q.set('status', params.status);
    if (params?.employeeId) q.set('employeeId', params.employeeId);
    if (params?.departmentId) q.set('departmentId', params.departmentId);
    const qs = q.toString();
    return apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/conflicts${qs ? `?${qs}` : ''}`);
  },

  resolveLeaveConflict: (
    workspaceId: string,
    body: {
      conflictId?: string;
      employeeId: string;
      dateKey: string;
      conflictType: string;
      leaveRequestId?: string;
      attendanceRecordId?: string;
      action: 'WAIVE_CONFLICT' | 'MARK_RESOLVED' | 'RECONCILE_RECORD';
      note?: string;
    },
  ) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/conflicts/resolve`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getCompOffLedger: (workspaceId: string, params?: { employeeId?: string; mineOnly?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.employeeId) q.set('employeeId', params.employeeId);
    if (params?.mineOnly) q.set('mineOnly', 'true');
    const qs = q.toString();
    return apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/comp-off/ledger${qs ? `?${qs}` : ''}`);
  },

  sweepCompOffExpiry: (
    workspaceId: string,
    body?: { dryRun?: boolean; asOfDate?: string; employeeId?: string },
  ) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/comp-off/sweep-expiry`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),

  adjustCompOffLedger: (
    workspaceId: string,
    body: {
      employeeId: string;
      action: 'CREDIT' | 'REVOKE' | 'EXPIRE';
      days: number;
      effectiveDate?: string;
      expiresAt?: string;
      reason: string;
    },
  ) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/leave/comp-off/adjust`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getConsistencyDiagnostics: (workspaceId: string, params?: { from?: string; to?: string }) => {
    const q = new URLSearchParams();
    if (params?.from) q.set('from', params.from);
    if (params?.to) q.set('to', params.to);
    const qs = q.toString();
    return apiClient<any>(`/workspaces/${workspaceId}/hrms/integration/consistency${qs ? `?${qs}` : ''}`);
  },

  repairConsistency: (
    workspaceId: string,
    body: { dryRun?: boolean; from?: string; to?: string; categories?: string[] },
  ) =>
    apiClient<any>(`/workspaces/${workspaceId}/hrms/integration/consistency/repair`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getAttendanceTaskUtilization: (
    workspaceId: string,
    params?: { from?: string; to?: string; departmentId?: string; branchId?: string },
  ) => {
    const q = new URLSearchParams();
    if (params?.from) q.set('from', params.from);
    if (params?.to) q.set('to', params.to);
    if (params?.departmentId) q.set('departmentId', params.departmentId);
    if (params?.branchId) q.set('branchId', params.branchId);
    const qs = q.toString();
    return apiClient<any>(`/workspaces/${workspaceId}/hrms/analytics/attendance-utilization${qs ? `?${qs}` : ''}`);
  },

  getTaskAvailability: (
    workspaceId: string,
    params?: { from?: string; to?: string; userIds?: string; employeeIds?: string },
  ) => {
    const q = new URLSearchParams();
    if (params?.from) q.set('from', params.from);
    if (params?.to) q.set('to', params.to);
    if (params?.userIds) q.set('userIds', params.userIds);
    if (params?.employeeIds) q.set('employeeIds', params.employeeIds);
    const qs = q.toString();
    return apiClient<any>(`/workspaces/${workspaceId}/hrms/tasks/availability${qs ? `?${qs}` : ''}`);
  },
};
