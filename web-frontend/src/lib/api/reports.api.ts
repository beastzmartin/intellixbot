import { apiClient, API_CONFIG, getAccessToken } from './client';

export type ReportDatePreset =
  | 'TODAY'
  | 'YESTERDAY'
  | 'LAST_7_DAYS'
  | 'LAST_14_DAYS'
  | 'LAST_30_DAYS'
  | 'THIS_WEEK'
  | 'LAST_WEEK'
  | 'THIS_MONTH'
  | 'LAST_MONTH'
  | 'THIS_QUARTER'
  | 'LAST_QUARTER'
  | 'THIS_YEAR'
  | 'LAST_YEAR'
  | 'CUSTOM'
  | 'ALL_TIME'
  | 'ALL';

export type ReportType =
  | 'OVERVIEW'
  | 'TASK'
  | 'EMPLOYEE'
  | 'DEPARTMENT'
  | 'PROJECT'
  | 'TIME_LOG'
  | 'APPROVAL'
  | 'CUSTOM';

export type ReportGroupBy =
  | 'none'
  | 'employee'
  | 'department'
  | 'project'
  | 'status'
  | 'priority';

export interface ReportFilterParams {
  reportType?: string;
  datePreset?: ReportDatePreset;
  startDate?: string;
  endDate?: string;
  employeeIds?: string[];
  departmentIds?: string[];
  projectIds?: string[];
  statusIds?: string[];
  statusCategories?: string[];
  priorities?: string[];
  tagIds?: string[];
  approvalStatuses?: string[];
  customFieldFilters?: Array<{
    fieldId: string;
    operator: 'EQUALS' | 'CONTAINS' | 'NOT_EMPTY' | 'GT' | 'LT';
    value?: string;
  }>;
  groupBy?: ReportGroupBy;
  metricFilter?: string;
  billableOnly?: boolean;
  exceedsEstimateOnly?: boolean;
  entryType?: string;
  module?: string;
  search?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface ReportDefinition {
  id: string;
  workspaceId: string;
  ownerId?: string;
  name: string;
  description?: string | null;
  category: string;
  reportType?: string;
  queryConfig: Record<string, any>;
  columnsConfig?: string[] | null;
  visibility: 'PRIVATE' | 'WORKSPACE' | 'SHARED';
  sharedWithUserIds?: string[];
  shareToken?: string | null;
  shareUrl?: string | null;
  isFavorite: boolean;
  isDefault?: boolean;
  isBuiltin?: boolean;
  lastRunAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  owner?: {
    id: string;
    displayName: string;
    email?: string | null;
  };
  schedules?: ReportSchedule[];
  _count?: {
    runs: number;
    exports: number;
    schedules?: number;
  };
}

export interface ReportSchedule {
  id: string;
  reportId: string;
  workspaceId: string;
  name: string;
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'CUSTOM_CRON';
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
  hour: number;
  minute: number;
  timezone: string;
  cronExpression: string;
  recipients: string[];
  channels: string[];
  format: 'CSV' | 'XLSX' | 'PDF';
  filterConfig?: Record<string, any> | null;
  isActive: boolean;
  lastRunAt?: string | null;
  nextRunAt?: string | null;
  lastStatus?: string | null;
  lastError?: string | null;
  report?: {
    id: string;
    name: string;
    category: string;
    reportType?: string;
  };
  deliveries?: any[];
}

export interface ReportResult {
  headers: Array<{ key: string; label: string; type?: string }>;
  rows: Record<string, any>[];
  totalCount: number;
  generatedAt: string;
  summary?: Record<string, any>;
  groups?: Array<{
    key: string;
    label: string;
    totalTasks: number;
    completedTasks: number;
    overdueTasks: number;
    loggedMinutes: number;
    completionPct: number;
  }>;
  pagination?: {
    page: number;
    pageSize: number;
    totalCount: number;
    totalPages: number;
  };
  metadata?: {
    reportName: string;
    reportType: string;
    workspaceName: string;
    dateRangeLabel: string;
    appliedFiltersSummary: string;
    generatedAt: string;
    generatedBy: string;
    totalRows: number;
  };
}

export interface RunReportResponse {
  runId: string | null;
  reportName: string;
  category: string;
  reportType?: string;
  durationMs: number;
  result: ReportResult;
}

export interface ExportReportResponse {
  exportId: string | null;
  fileName: string;
  format: 'CSV' | 'XLSX' | 'PDF';
  fileSizeBytes: number;
  metadata?: any;
  downloadToken: string;
  downloadUrl: string;
  expiresAt: string;
}

export interface CreateReportDto {
  name: string;
  description?: string;
  category: string;
  reportType?: string;
  queryConfig: Record<string, any>;
  columnsConfig?: string[];
  visibility?: 'PRIVATE' | 'WORKSPACE' | 'SHARED';
  sharedWithUserIds?: string[];
  isFavorite?: boolean;
  isDefault?: boolean;
}

function toQueryString(filters: ReportFilterParams = {}): string {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v === undefined || v === null || v === '') return;
    if (Array.isArray(v)) {
      if (v.length === 0) return;
      if (k === 'customFieldFilters') {
        params.set(k, JSON.stringify(v));
      } else {
        params.set(k, v.join(','));
      }
    } else {
      params.set(k, String(v));
    }
  });
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export const reportsApi = {
  async getMetadata(workspaceId: string, signal?: AbortSignal): Promise<{
    employees: Array<{ id: string; displayName: string; email?: string | null; roleKey: string }>;
    departments: Array<{ id: string; name: string; code?: string | null; color?: string }>;
    projects: Array<{ id: string; name: string; identifierPrefix: string; status: string }>;
    statuses: Array<{ id: string; name: string; category: string; color: string }>;
    tags: Array<{ id: string; name: string; color: string }>;
    customFields: Array<{ id: string; name: string; fieldType: string; visibility: string }>;
  }> {
    return apiClient(`/workspaces/${workspaceId}/reports/metadata`, { signal });
  },

  async getOverview(workspaceId: string, filters: ReportFilterParams = {}, signal?: AbortSignal): Promise<any> {
    return apiClient(`/workspaces/${workspaceId}/reports/overview${toQueryString(filters)}`, { signal });
  },

  async getTaskReports(workspaceId: string, filters: ReportFilterParams = {}, signal?: AbortSignal): Promise<any> {
    return apiClient(`/workspaces/${workspaceId}/reports/tasks${toQueryString(filters)}`, { signal });
  },

  async getEmployeeReports(workspaceId: string, filters: ReportFilterParams = {}, signal?: AbortSignal): Promise<any> {
    return apiClient(`/workspaces/${workspaceId}/reports/employees${toQueryString(filters)}`, { signal });
  },

  async getDepartmentReports(workspaceId: string, filters: ReportFilterParams = {}, signal?: AbortSignal): Promise<any> {
    return apiClient(`/workspaces/${workspaceId}/reports/departments${toQueryString(filters)}`, { signal });
  },

  async getProjectReports(workspaceId: string, filters: ReportFilterParams = {}, signal?: AbortSignal): Promise<any> {
    return apiClient(`/workspaces/${workspaceId}/reports/projects${toQueryString(filters)}`, { signal });
  },

  async getTimeLogReports(workspaceId: string, filters: ReportFilterParams = {}, signal?: AbortSignal): Promise<any> {
    return apiClient(`/workspaces/${workspaceId}/reports/time-logs${toQueryString(filters)}`, { signal });
  },

  async getApprovalReports(workspaceId: string, filters: ReportFilterParams = {}, signal?: AbortSignal): Promise<any> {
    return apiClient(`/workspaces/${workspaceId}/reports/approvals${toQueryString(filters)}`, { signal });
  },

  async listReports(workspaceId: string, category?: string, signal?: AbortSignal): Promise<ReportDefinition[]> {
    const url = `/workspaces/${workspaceId}/reports${category ? `?category=${category}` : ''}`;
    return apiClient(url, { signal });
  },

  async getStandardReports(workspaceId: string, signal?: AbortSignal): Promise<ReportDefinition[]> {
    return apiClient(`/workspaces/${workspaceId}/reports/standard`, { signal });
  },

  async getReport(workspaceId: string, reportId: string): Promise<ReportDefinition> {
    return apiClient(`/workspaces/${workspaceId}/reports/${reportId}`);
  },

  async createReport(workspaceId: string, data: CreateReportDto): Promise<ReportDefinition> {
    return apiClient(`/workspaces/${workspaceId}/reports`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async updateReport(
    workspaceId: string,
    reportId: string,
    data: Partial<CreateReportDto>,
  ): Promise<ReportDefinition> {
    return apiClient(`/workspaces/${workspaceId}/reports/${reportId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  async duplicateReport(
    workspaceId: string,
    reportId: string,
    name?: string,
  ): Promise<ReportDefinition> {
    return apiClient(`/workspaces/${workspaceId}/reports/${reportId}/duplicate`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
  },

  async shareReport(
    workspaceId: string,
    reportId: string,
    payload: {
      visibility?: 'PRIVATE' | 'WORKSPACE' | 'SHARED';
      sharedWithUserIds?: string[];
      generateShareLink?: boolean;
    },
  ): Promise<ReportDefinition> {
    return apiClient(`/workspaces/${workspaceId}/reports/${reportId}/share`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getSharedReport(workspaceId: string, shareToken: string): Promise<any> {
    return apiClient(`/workspaces/${workspaceId}/reports/shared/${shareToken}`);
  },

  async deleteReport(workspaceId: string, reportId: string): Promise<void> {
    await apiClient(`/workspaces/${workspaceId}/reports/${reportId}`, { method: 'DELETE' });
  },

  async runReport(
    workspaceId: string,
    reportId: string,
    filterOverrides?: Record<string, any>,
    options?: { page?: number; pageSize?: number; sortBy?: string; sortOrder?: 'asc' | 'desc' },
  ): Promise<RunReportResponse> {
    return apiClient(`/workspaces/${workspaceId}/reports/${reportId}/run`, {
      method: 'POST',
      body: JSON.stringify({ filterOverrides, ...(options || {}) }),
    });
  },

  async runAdhocReport(
    workspaceId: string,
    payload: ReportFilterParams & { title?: string; columnsConfig?: string[] },
  ): Promise<RunReportResponse> {
    return apiClient(`/workspaces/${workspaceId}/reports/run-adhoc`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async exportReport(
    workspaceId: string,
    reportId: string,
    format: 'CSV' | 'XLSX' | 'PDF',
    filterOverrides?: Record<string, any>,
    reportMeta?: { reportName?: string; reportType?: string },
  ): Promise<ExportReportResponse> {
    return apiClient(`/workspaces/${workspaceId}/reports/${reportId}/export`, {
      method: 'POST',
      body: JSON.stringify({
        format,
        filterOverrides,
        ...(reportMeta || {}),
      }),
    });
  },

  async downloadExportFile(downloadUrl: string, fileName: string): Promise<void> {
    const cleanUrl = downloadUrl.startsWith('http')
      ? downloadUrl
      : `${API_CONFIG.baseUrl.replace(/\/api\/v1$/, '')}${downloadUrl.startsWith('/') ? downloadUrl : `/${downloadUrl}`}`;
    const token = getAccessToken();
    const res = await fetch(cleanUrl, {
      method: 'GET',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new Error(`Export download failed (${res.status})`);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  },

  // Schedules
  async listSchedules(workspaceId: string, reportId?: string): Promise<ReportSchedule[]> {
    return apiClient(
      `/workspaces/${workspaceId}/reports/schedules${reportId ? `?reportId=${reportId}` : ''}`,
    );
  },

  async createSchedule(
    workspaceId: string,
    reportId: string,
    payload: Partial<ReportSchedule> & { name: string },
  ): Promise<ReportSchedule> {
    return apiClient(`/workspaces/${workspaceId}/reports/${reportId}/schedules`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateSchedule(
    workspaceId: string,
    scheduleId: string,
    payload: Partial<ReportSchedule>,
  ): Promise<ReportSchedule> {
    return apiClient(`/workspaces/${workspaceId}/reports/schedules/${scheduleId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async deleteSchedule(workspaceId: string, scheduleId: string): Promise<void> {
    await apiClient(`/workspaces/${workspaceId}/reports/schedules/${scheduleId}`, {
      method: 'DELETE',
    });
  },

  async runScheduleNow(workspaceId: string, scheduleId: string): Promise<any> {
    return apiClient(`/workspaces/${workspaceId}/reports/schedules/${scheduleId}/run`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async listScheduleDeliveries(workspaceId: string, scheduleId: string): Promise<any[]> {
    return apiClient(`/workspaces/${workspaceId}/reports/schedules/${scheduleId}/deliveries`);
  },
};
