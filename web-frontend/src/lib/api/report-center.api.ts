import { API_CONFIG, apiClient, getAccessToken, refreshAccessToken } from './client';
import { ApiError } from './errors';

export type ReportFormat = 'CSV' | 'XLSX' | 'PDF';
export type ReportVisibility = 'PRIVATE' | 'RESTRICTED' | 'WORKSPACE' | 'DEPARTMENT' | 'PROJECT';
export type ReportStatus = 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'EXPIRED';
export type ReportAction =
  | 'open' | 'download' | 'rename' | 'duplicate' | 'regenerate' | 'template' | 'cancel' | 'retry' | 'share' | 'archive' | 'restore'
  | 'delete' | 'favourite';
export type ColumnType = 'text' | 'number' | 'percent' | 'date' | 'datetime' | 'duration' | 'boolean' | 'url';
export type Tri = 'ANY' | 'YES' | 'NO';
export interface Range { min: number | null; max: number | null }
export interface SummaryLine { label: string; value: string }
export interface Option { id: string; name: string }

export type Grouping = 'NONE' | 'EMPLOYEE' | 'DEPARTMENT' | 'PROJECT' | 'TASK' | 'DAY' | 'WEEK' | 'MONTH';
export interface PdfOptions { orientation: 'PORTRAIT' | 'LANDSCAPE'; detail: 'SUMMARY' | 'DETAILED'; charts: boolean; statistics: boolean; branding: boolean }

export type InsightView =
  | 'overview' | 'workload' | 'mine' | 'employees' | 'departments' | 'projects' | 'time' | 'approvals' | 'recurring' | 'deadlines';
export interface Drill {
  metric?: string; employeeId?: string; departmentId?: string; projectId?: string; milestoneId?: string; statusId?: string; priority?: string;
  bucket?: string; approvalStatus?: string; relation?: 'ASSIGNED_TO' | 'ASSIGNED_BY' | 'CREATED_BY'; from?: string; to?: string; dateOf?: 'created' | 'completed';
}
export interface Metric { key: string; label: string; value: number | null; type: 'number' | 'percent' | 'duration'; help?: string; drill?: Drill }
export interface ChartPoint { key: string; label: string; value: number; value2?: number; drill?: Drill }
export interface ReportChart { key: string; title: string; kind: 'bar' | 'donut' | 'line'; format: 'number' | 'duration' | 'percent'; series: string[]; points: ChartPoint[]; help?: string }
export interface InsightTable {
  title: string; labelHeading: string; columns: Array<{ key: string; label: string; type: ColumnType; help?: string }>;
  rows: Array<{
    id: string; label: string; avatarUrl?: string | null; note?: string | null; cells: Cell[]; drills: Array<Drill | null>;
    link?: { view: InsightView; employeeId?: string; departmentId?: string; projectId?: string };
  }>;
  meta: PageMeta;
}
export interface DetailTable { columns: PlannedColumn[]; rows: Array<{ taskId: string | null; cells: Cell[] }>; meta: PageMeta }
export interface Insight {
  view: InsightView; period: { label: string; timezone: string }; asOf: string; metrics: Metric[]; charts: ReportChart[]; table?: InsightTable;
  detail?: DetailTable; notes: string[];
}
export interface InsightOptions {
  page?: number; pageSize?: number; sort?: string; direction?: 'asc' | 'desc'; search?: string; groupBy?: Grouping; trend?: 'day' | 'week' | 'month';
  section?: 'occurrences' | 'templates' | 'until_done';
}
export interface SummaryData { metrics: Metric[]; charts: ReportChart[]; groups: InsightTable | null }
export interface ReportPreferences { period?: string; format?: ReportFormat; columns?: string[]; reportView?: 'summary' | 'detailed'; filters?: ReportConfig['filters'] }

export interface ReportConfig {
  reportType: string;
  mode: string;
  scope: {
    projectIds: string[]; withoutProject: boolean; includeArchivedProjects: boolean;
    departmentIds: string[]; includeChildDepartments: boolean; teamIds: string[]; memberIds: string[];
    unassigned: boolean; relation: string; includePrivateTasks: boolean;
  };
  filters: {
    statusKeys: string[]; statusIds: string[]; priorities: string[]; kinds: string[]; labelIds: string[]; milestoneIds: string[];
    taskGroupIds: string[]; clientIds: string[]; approvalStatuses: string[]; recurrenceTypes: string[]; creationSources: string[];
    titleSearch: string; taskKey: string; completion: Range; checklist: Range; overdueDays: Range; estimatedMinutes: Range;
    actualMinutes: Range; hasAttachment: Tri; hasProof: Tri; hasDueDate: Tri; billable: Tri;
    archived: 'EXCLUDE' | 'INCLUDE' | 'ONLY'; cancelled: 'INCLUDE' | 'EXCLUDE'; assignedByIds: string[]; createdByIds: string[];
    overdueBuckets: string[]; customFields: Array<{ fieldId: string; operator: string; value: string }>;
  };
  period: { preset: string; basis: string; startDate: string | null; endDate: string | null; startTime: string | null; endTime: string | null };
  columns: Array<{ key: string; label: string | null }>;
  output: {
    name: string; format: ReportFormat; bom: boolean; groupBy: Grouping; pdf: PdfOptions;
    /** Add AI insights, written from the report's own statistics, to PDF and Excel files */
    aiInsights?: boolean;
  };
  sharing: { visibility: ReportVisibility; userIds: string[]; roleIds: string[] };
}

export interface ReportTypeInfo {
  key: string; label: string; description: string; icon: string; personal: boolean; requires: string | null;
  modes: Array<{ key: string; label: string; rowMeaning: string }>;
  defaultBasis: string; bases: Array<{ key: string; label: string }>; recommended: string[];
}

export interface ColumnInfo {
  key: string; label: string; group: string; type: ColumnType; description: string; sensitive: boolean; defaultOn: boolean;
}
export interface ColumnCatalog { groups: string[]; recommended: string[]; columns: ColumnInfo[] }

export interface ReportSettings {
  retentionDays: number; expiryNoticeDays: number; weekStartsOn: number; defaultFormat: ReportFormat; canManage: boolean;
  defaultType: string; defaultPeriod: string; defaultBasis: string; defaultVisibility: ReportVisibility; defaultColumns: string[];
  allowedFormats: ReportFormat[]; includeArchived: boolean; includeCancelled: boolean; pdfBranding: boolean;
}

export interface MemberOption {
  id: string; name: string | null; avatarUrl: string | null; employeeCode: string | null; role: string; department: string | null; status: string;
}

export interface FilterOptions {
  workspace: { id: string; name: string; timezone: string; personal: boolean };
  audience: 'INTERNAL' | 'CLIENT';
  personalOnly: boolean;
  currentUserId: string;
  projects: Array<Option & { status: string; visibility: string }>;
  departments: Array<Option & { parentDepartmentId: string | null }>;
  teams: Option[];
  members: MemberOption[];
  statuses: Array<Option & { category: string; projectId: string | null }>;
  labels: Option[]; milestones: Option[]; taskGroups: Option[]; clients: Option[];
  customFields: Array<Option & { type: string }>;
  creationSources: string[];
  statusKeys: string[];
  relations: Array<{ key: string; label: string }>;
  periods: Array<{ key: string; label: string }>;
  formats: ReportFormat[];
  visibilities: ReportVisibility[];
  views: InsightView[];
  preferences: ReportPreferences;
  recipients: { members: Array<Option & { role: string }>; roles: Option[] };
  settings: ReportSettings;
}

export interface ReportBrandingSnapshot {
  siteName: string;
  siteLogoUrl: string | null;
  siteTagline: string | null;
  workspaceName: string;
}

export interface ReportCard {
  id: string; name: string; fileName: string; reportType: string; reportTypeLabel: string; format: ReportFormat; status: ReportStatus;
  stage: string | null; progress: number; visibility: ReportVisibility; includesPrivate: boolean; isMine: boolean;
  createdBy: { id: string; name: string; avatarUrl: string | null }; versionNumber: number; periodLabel: string; timezone: string;
  recordCount: number | null; columnCount: number; fileSizeBytes: number | null; failureMessage: string | null; notice: string | null;
  isFavourite: boolean; lastOpenedAt: string | null; createdAt: string; completedAt: string | null; expiresAt: string | null;
  archivedAt: string | null; branding?: ReportBrandingSnapshot; actions: ReportAction[];
}

export interface PlannedColumn { key: string; label: string; type: ColumnType; group: string }
export interface ReportDetail extends ReportCard {
  columns: PlannedColumn[];
  isSummary: boolean;
  summaryData: SummaryData | null;
  summary: SummaryLine[];
  grants: Array<{ id: string; kind: 'USER' | 'ROLE'; name: string }>;
  versions: Array<{ id: string; versionNumber: number; createdAt: string; status: ReportStatus }>;
}

export interface ReportPreview {
  config: ReportConfig; summary: SummaryLine[]; name: string; fileName: string; columns: PlannedColumn[]; rows: Cell[][];
  estimatedCount: number; estimateCapped: boolean; maxRows: number; period: { label: string; timezone: string };
}
export type Cell = string | number | boolean | null;

export interface PageMeta { total: number; page: number; pageSize: number; totalPages: number }
export interface ReportData {
  columns: PlannedColumn[]; timezone: string;
  rows: Array<{ n: number; taskId: string | null; projectId: string | null; subjectUserId: string | null; cells: Cell[] }>;
  meta: PageMeta & { recordCount: number };
}

export interface ReportTemplate {
  id: string; kind: string; name: string; description: string | null; reportType: string; reportTypeLabel: string;
  scope: 'PERSONAL' | 'WORKSPACE'; isMine: boolean; isFavourite: boolean; periodLabel: string; columnCount: number;
  format: ReportFormat; config: ReportConfig; canEdit: boolean; ownerName?: string; createdAt: string; updatedAt: string;
  lastUsedAt: string | null; issue?: string | null;
}

export interface AuditEntry {
  id: string; action: string; resourceType: string; resourceId: string; result: string; createdAt: string; actorName: string | null; reportName: string | null;
}

export type ListQuery = Record<string, string | number | undefined>;
export type ReportSummaryCounts = Record<'all' | 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled' | 'private' | 'expired' | 'archived', number>;

const qs = (q: ListQuery): string => {
  const p = new URLSearchParams();
  Object.entries(q).forEach(([k, v]) => v !== undefined && v !== '' && p.set(k, String(v)));
  const s = p.toString();
  return s ? `?${s}` : '';
};
const send = <T>(path: string, method: string, body?: unknown, signal?: AbortSignal) =>
  apiClient<T>(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(signal ? { signal } : {}),
  });

/** A key per click: retries and double clicks of the same request create one report. */
export const newRequestKey = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

export function reportCenterApi(workspaceId: string) {
  const w = `/workspaces/${workspaceId}`;
  const r = (id: string, s = '') => `${w}/generated-reports/${id}${s}`;
  const t = (id: string, s = '') => `${w}/report-templates/${id}${s}`;
  return {
    types: (signal?: AbortSignal) => apiClient<ReportTypeInfo[]>(`${w}/report-builder/types`, { signal }),
    columns: (type: string, mode: string, signal?: AbortSignal) =>
      apiClient<ColumnCatalog>(`${w}/report-builder/columns${qs({ type, mode })}`, { signal }),
    options: (signal?: AbortSignal) => apiClient<FilterOptions>(`${w}/report-builder/filter-options`, { signal }),
    preview: (config: unknown, signal?: AbortSignal) =>
      send<ReportPreview>(`${w}/report-builder/preview`, 'POST', { config }, signal),
    settings: (signal?: AbortSignal) => apiClient<ReportSettings>(`${w}/report-builder/settings`, { signal }),
    saveSettings: (s: Partial<ReportSettings>) => send<ReportSettings>(`${w}/report-builder/settings`, 'PUT', s),
    preferences: (signal?: AbortSignal) => apiClient<ReportPreferences>(`${w}/report-builder/preferences`, { signal }),
    savePreferences: (p: ReportPreferences) => send<ReportPreferences>(`${w}/report-builder/preferences`, 'PUT', p),
    insight: (view: InsightView, config: unknown, o: InsightOptions = {}, signal?: AbortSignal) =>
      send<Insight>(`${w}/report-insights/query/${view}`, 'POST', { config, ...o }, signal),
    drill: (view: InsightView, config: unknown, drill: Drill, o: InsightOptions = {}, signal?: AbortSignal) =>
      send<DetailTable>(`${w}/report-insights/query/drill`, 'POST', { view, config, drill, ...o }, signal),
    audit: (page: number, signal?: AbortSignal) =>
      apiClient<{ items: AuditEntry[]; meta: PageMeta }>(`${w}/report-builder/audit${qs({ page })}`, { signal }),

    list: (q: ListQuery, signal?: AbortSignal) =>
      apiClient<{ items: ReportCard[]; meta: PageMeta }>(`${w}/generated-reports${qs(q)}`, { signal }),
    summary: (q: ListQuery, signal?: AbortSignal) =>
      apiClient<ReportSummaryCounts>(`${w}/generated-reports/summary${qs(q)}`, { signal }),
    create: (config: unknown, idempotencyKey: string) => send<ReportDetail>(`${w}/generated-reports`, 'POST', { config, idempotencyKey }),
    get: (id: string, signal?: AbortSignal) => apiClient<ReportDetail>(r(id), { signal }),
    data: (id: string, q: ListQuery, signal?: AbortSignal) =>
      apiClient<ReportData>(r(id, `/data${qs(q)}`), { signal }),
    rename: (id: string, name: string) => send<ReportDetail>(r(id), 'PATCH', { name }),
    duplicate: (id: string) => send<{ config: ReportConfig }>(r(id, '/duplicate'), 'POST'),
    regenerate: (id: string, idempotencyKey: string, config?: unknown) =>
      send<ReportDetail>(r(id, '/regenerate'), 'POST', { idempotencyKey, ...(config ? { config } : {}) }),
    act: (id: string, action: 'cancel' | 'retry' | 'archive' | 'restore') => send<ReportDetail>(r(id, `/${action}`), 'POST'),
    remove: (id: string) => send<unknown>(r(id), 'DELETE'),
    share: (id: string, body: { visibility: ReportVisibility; userIds?: string[]; roleIds?: string[] }) =>
      send<ReportDetail>(r(id, '/share'), 'POST', body),
    revoke: (id: string, grantId: string) => send<ReportDetail>(r(id, `/share/${grantId}`), 'DELETE'),
    favourite: (id: string, on: boolean) => send<unknown>(r(id, '/favourite'), on ? 'POST' : 'DELETE'),

    templates: (q: ListQuery = {}, signal?: AbortSignal) =>
      apiClient<ReportTemplate[]>(`${w}/report-templates${qs(q)}`, { signal }),
    template: (id: string) => apiClient<ReportTemplate>(t(id)),
    saveTemplate: (b: { name: string; description?: string; scope?: string; kind?: string; config: unknown }) =>
      send<ReportTemplate>(`${w}/report-templates`, 'POST', b),
    updateTemplate: (id: string, b: { name?: string; description?: string; scope?: string; config?: unknown }) =>
      send<ReportTemplate>(t(id), 'PATCH', b),
    removeTemplate: (id: string) => send<unknown>(t(id), 'DELETE'),
    duplicateTemplate: (id: string) => send<ReportTemplate>(t(id, '/duplicate'), 'POST'),
    favouriteTemplate: (id: string, on: boolean) => send<unknown>(t(id, '/favourite'), on ? 'POST' : 'DELETE'),
    generateTemplate: (id: string, idempotencyKey: string) => send<ReportDetail>(t(id, '/generate'), 'POST', { idempotencyKey }),

    /** Asks for a short-lived link, then fetches it with the session. No time limit: files can be large. */
    download: async (id: string) => {
      const link = await send<{ url: string; fileName: string }>(r(id, '/download-link'), 'POST');
      const go = () =>
        fetch(`${API_CONFIG.baseUrl}${link.url}`, {
          credentials: 'include',
          headers: { Authorization: `Bearer ${getAccessToken() || ''}` },
        });
      let res = await go();
      if (res.status === 401 && (await refreshAccessToken())) res = await go();
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new ApiError({
          status: res.status,
          code: body?.error?.code || 'DOWNLOAD_FAILED',
          title: body?.error?.message || 'The report could not be downloaded.',
        });
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = link.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  };
}
export type ReportCenterApi = ReturnType<typeof reportCenterApi>;
