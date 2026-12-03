/**
 * Report Center bindings (generated-reports.controller.ts, report-ai.controller.ts).
 *
 * Lifecycle (server): POST /generated-reports queues a report and answers at
 * once (status QUEUED); a background worker moves it to PROCESSING, then
 * COMPLETED or FAILED. The client polls GET …/status. `progress` is the
 * server's own figure; the app shows it only when the server sends a number.
 *
 * Report types come from GET /report-builder/types, already filtered by the
 * server to what this person may run. The backend has no attendance, leave or
 * workload report type, so the app does not offer one (KNOWN_ISSUES MOB9-001).
 */

import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

const nstr = z.string().nullable().optional();
const nnum = z.number().nullable().optional();

export const REPORT_FORMATS = ['PDF', 'CSV', 'XLSX'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

/** Period presets the mobile app offers (subset of report-config.ts PERIOD_PRESETS). */
export const REPORT_PERIODS = ['TODAY', 'THIS_WEEK', 'THIS_MONTH', 'LAST_MONTH', 'ALL_TIME', 'CUSTOM'] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export const REPORT_PERIOD_LABELS: Record<ReportPeriod, string> = {
  TODAY: 'Today',
  THIS_WEEK: 'This week',
  THIS_MONTH: 'This month',
  LAST_MONTH: 'Last month',
  ALL_TIME: 'All time',
  CUSTOM: 'Custom',
};

export const ReportTypeSchema = z.object({
  key: z.string(),
  label: z.string(),
  description: nstr,
  modes: z.array(z.object({key: z.string(), label: z.string()})),
  personal: z.boolean().optional(),
});
export type ReportType = z.infer<typeof ReportTypeSchema>;

export const ReportColumnsSchema = z.object({
  recommended: z.array(z.string()),
  columns: z.array(z.object({key: z.string(), label: z.string(), defaultOn: z.boolean().optional()})),
});
export type ReportColumns = z.infer<typeof ReportColumnsSchema>;

export const ReportSettingsSchema = z
  .object({
    allowedFormats: z.array(z.string()),
    defaultFormat: z.string(),
  })
  .passthrough();
export type ReportSettings = z.infer<typeof ReportSettingsSchema>;

export const REPORT_ACTIONS = ['open', 'download', 'retry', 'cancel', 'regenerate'] as const;

export const ReportCardSchema = z.object({
  id: z.string(),
  name: z.string(),
  fileName: z.string(),
  reportType: z.string(),
  reportTypeLabel: z.string(),
  format: z.string(),
  status: z.string(),
  stage: nstr,
  progress: nnum,
  isMine: z.boolean(),
  periodLabel: nstr,
  timezone: nstr,
  recordCount: nnum,
  fileSizeBytes: nnum,
  failureMessage: nstr,
  createdAt: z.string(),
  completedAt: nstr,
  expiresAt: nstr,
  actions: z.array(z.string()),
});
export type ReportCard = z.infer<typeof ReportCardSchema>;

export const ReportListSchema = z.object({
  items: z.array(ReportCardSchema),
  meta: z.object({total: z.number(), page: z.number(), pageSize: z.number(), totalPages: z.number()}),
});

export const ReportStatusSchema = z.object({
  id: z.string(),
  status: z.string(),
  stage: nstr,
  progress: nnum,
  recordCount: nnum,
  failureMessage: nstr,
});
export type ReportStatus = z.infer<typeof ReportStatusSchema>;

export const ReportDetailSchema = ReportCardSchema.extend({
  summary: z.array(z.object({label: z.string(), value: z.string()})).optional().default([]),
});
export type ReportDetail = z.infer<typeof ReportDetailSchema>;

export const ReportDataSchema = z.object({
  columns: z.array(z.object({key: z.string(), label: z.string(), type: z.string().optional()})),
  rows: z.array(
    z.object({
      n: z.number(),
      taskId: nstr,
      cells: z.array(z.unknown()),
    }),
  ),
  meta: z.object({total: z.number(), page: z.number(), pageSize: z.number(), totalPages: z.number()}),
});
export type ReportData = z.infer<typeof ReportDataSchema>;

export const DownloadLinkSchema = z.object({url: z.string(), fileName: z.string(), expiresAt: z.string()});

// --- AI (report-ai.controller.ts) --------------------------------------------

const AiFeatureSchema = z.object({available: z.boolean(), reason: nstr}).passthrough();
export const ReportAiContextSchema = z.object({
  available: z.boolean(),
  features: z.object({summary: AiFeatureSchema.optional(), analysis: AiFeatureSchema.optional()}).passthrough(),
});
export type ReportAiContext = z.infer<typeof ReportAiContextSchema>;

export const ReportInsightsSchema = z.object({
  insights: z
    .object({
      status: z.string(),
      message: nstr,
      limitedData: z.boolean().optional(),
      generatedAt: nstr,
      analysis: z
        .object({
          headline: z.string(),
          executiveSummary: z.string(),
          sections: z.array(z.object({title: z.string(), summary: z.string()})).optional().default([]),
          recommendations: z.array(z.object({title: z.string(), detail: z.string()})).optional().default([]),
          dataGaps: z.array(z.string()).optional().default([]),
        })
        .nullable(),
    })
    .nullable(),
});
export type ReportInsights = z.infer<typeof ReportInsightsSchema>;

// --- Calls --------------------------------------------------------------------

export function fetchReportTypes(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<ReportType[]> | null> {
  return scopedRead(scope, apiPaths.reportBuilderTypes(scope.workspaceId), z.array(ReportTypeSchema), {signal});
}

export function fetchReportColumns(
  scope: ConfirmedScope,
  type: string,
  mode: string,
  signal?: AbortSignal,
): Promise<ApiResult<ReportColumns> | null> {
  return scopedRead(scope, apiPaths.reportBuilderColumns(scope.workspaceId), ReportColumnsSchema, {
    signal,
    query: {type, mode},
  });
}

export function fetchReportSettings(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<ReportSettings> | null> {
  return scopedRead(scope, apiPaths.reportBuilderSettings(scope.workspaceId), ReportSettingsSchema, {signal});
}

export function fetchRecentReports(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<z.infer<typeof ReportListSchema>> | null> {
  return scopedRead(scope, apiPaths.generatedReports(scope.workspaceId), ReportListSchema, {
    signal,
    query: {view: 'all', sort: 'newest', page: 1, pageSize: 20},
  });
}

export function fetchReport(scope: ConfirmedScope, reportId: string, signal?: AbortSignal): Promise<ApiResult<ReportDetail> | null> {
  return scopedRead(scope, apiPaths.generatedReport(scope.workspaceId, reportId), ReportDetailSchema, {signal});
}

export function fetchReportStatus(scope: ConfirmedScope, reportId: string, signal?: AbortSignal): Promise<ApiResult<ReportStatus> | null> {
  return scopedRead(scope, apiPaths.generatedReportStatus(scope.workspaceId, reportId), ReportStatusSchema, {signal});
}

export function fetchReportData(
  scope: ConfirmedScope,
  reportId: string,
  page: number,
  signal?: AbortSignal,
): Promise<ApiResult<ReportData> | null> {
  return scopedRead(scope, apiPaths.generatedReportData(scope.workspaceId, reportId), ReportDataSchema, {
    signal,
    query: {page, pageSize: 25},
  });
}

export interface GenerateReportInput {
  readonly reportType: string;
  readonly mode: string;
  readonly period: ReportPeriod;
  readonly startDate?: string | undefined;
  readonly endDate?: string | undefined;
  readonly format: ReportFormat;
  readonly columns: ReadonlyArray<string>;
}

/** The Report Builder configuration (report-config.ts parseReportConfig) for a simple mobile request. */
export function buildReportConfig(input: GenerateReportInput): Record<string, unknown> {
  return {
    reportType: input.reportType,
    mode: input.mode,
    period:
      input.period === 'CUSTOM'
        ? {preset: 'CUSTOM', startDate: input.startDate, endDate: input.endDate}
        : {preset: input.period},
    columns: input.columns.map(key => ({key})),
    output: {format: input.format},
  };
}

/** Columns for a mobile request: the server's recommended set, else every column it marks default-on. */
export function chooseColumns(cols: ReportColumns): string[] {
  const available = new Set(cols.columns.map(c => c.key));
  const recommended = cols.recommended.filter(k => available.has(k));
  if (recommended.length > 0) {
    return recommended;
  }
  return cols.columns.filter(c => c.defaultOn !== false).map(c => c.key);
}

export function generateReport(
  scope: ConfirmedScope,
  input: GenerateReportInput,
  idempotencyKey: string,
): Promise<ScopedWriteResult<ReportDetail>> {
  return scopedWrite(scope, apiPaths.generatedReports(scope.workspaceId), ReportDetailSchema, {
    method: 'POST',
    body: {config: buildReportConfig(input), idempotencyKey},
  });
}

export function retryReport(scope: ConfirmedScope, reportId: string): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.generatedReportRetry(scope.workspaceId, reportId), z.unknown(), {
    method: 'POST',
    body: {},
  });
}

export function requestDownloadLink(
  scope: ConfirmedScope,
  reportId: string,
): Promise<ScopedWriteResult<z.infer<typeof DownloadLinkSchema>>> {
  return scopedWrite(scope, apiPaths.generatedReportDownloadLink(scope.workspaceId, reportId), DownloadLinkSchema, {
    method: 'POST',
    body: {},
  });
}

export function fetchReportAiContext(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<ReportAiContext> | null> {
  return scopedRead(scope, apiPaths.reportAiContext(scope.workspaceId), ReportAiContextSchema, {signal});
}

export function fetchSavedInsights(scope: ConfirmedScope, reportId: string, signal?: AbortSignal): Promise<ApiResult<ReportInsights> | null> {
  return scopedRead(scope, apiPaths.reportAiInsights(scope.workspaceId, reportId), ReportInsightsSchema, {signal});
}

/** "Summarize with AI" = the server's quick depth on the report's stored statistics. */
export function summarizeReport(scope: ConfirmedScope, reportId: string, regenerate: boolean): Promise<ScopedWriteResult<ReportInsights>> {
  return scopedWrite(scope, apiPaths.reportAiInsights(scope.workspaceId, reportId), ReportInsightsSchema, {
    method: 'POST',
    body: {depth: 'quick', ...(regenerate ? {regenerate: true} : {})},
    timeout: 90_000,
  });
}

// --- Pure helpers ----------------------------------------------------------------

export function isActiveStatus(status: string): boolean {
  return status === 'QUEUED' || status === 'PROCESSING';
}

/** Poll delay: 2 s, growing to at most 15 s, so a long job does not hammer the API. */
export function nextPollDelay(attempt: number): number {
  return Math.min(15_000, 2_000 * Math.pow(1.5, Math.max(0, attempt)));
}

const STATUS_LABELS: Record<string, string> = {
  QUEUED: 'Queued',
  PROCESSING: 'Processing',
  COMPLETED: 'Completed',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
};

export function reportStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

export function reportStatusSemantic(status: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  switch (status) {
    case 'COMPLETED':
      return 'success';
    case 'QUEUED':
    case 'PROCESSING':
      return 'info';
    case 'FAILED':
      return 'danger';
    case 'EXPIRED':
      return 'warning';
    default:
      return 'neutral';
  }
}

/** Formats the person may request: workspace-allowed AND permitted (reports.export or the per-format key). */
export function exportableFormats(allowed: ReadonlyArray<string>, grants: ReadonlySet<string>): ReportFormat[] {
  return REPORT_FORMATS.filter(
    f => allowed.includes(f) && (grants.has('reports.export') || grants.has(`reports.export_${f.toLowerCase()}`)),
  );
}

/** A table cell from the stored snapshot, as display text. */
export function cellText(v: unknown): string {
  if (v == null) {
    return '—';
  }
  if (typeof v === 'string') {
    return v === '' ? '—' : v;
  }
  if (typeof v === 'number' || typeof v === 'boolean') {
    return String(v);
  }
  if (Array.isArray(v)) {
    return v.map(cellText).join(', ');
  }
  return JSON.stringify(v);
}
