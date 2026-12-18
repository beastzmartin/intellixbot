/**
 * Approval reports (Mobile Part 11, A14) over GET workspaces/{id}/approval-reports/{key}. The server checks
 * approval_report.view and limits rows to approvals the viewer can see; figures are computed there.
 */

import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import {scopedRead} from '../../api/scoped';
import type {ConfirmedScope} from '../workspaces/types';

export const APPROVAL_REPORTS = [
  {key: 'summary', label: 'Summary'},
  {key: 'overdue', label: 'Overdue'},
  {key: 'pending', label: 'Pending'},
  {key: 'approvers', label: 'Approvers'},
  {key: 'turnaround', label: 'Turnaround'},
  {key: 'departments', label: 'Departments'},
  {key: 'rework', label: 'Rework'},
  {key: 'escalations', label: 'Escalations'},
] as const;
export type ApprovalReportKey = (typeof APPROVAL_REPORTS)[number]['key'];

const num = z.number().nullable().optional();
export const ApprovalReportSchema = z
  .object({
    key: z.string(),
    truncated: z.boolean().catch(false),
    summary: z
      .object({
        total: num,
        pending: num,
        approved: num,
        rejected: num,
        changesRequested: num,
        overdue: num,
        escalated: num,
        averageHours: num,
        medianHours: num,
        slaCompliance: num,
      })
      .passthrough(),
    columns: z.record(z.string()).optional(),
    rows: z.array(z.record(z.unknown())).catch([]),
  })
  .passthrough();
export type ApprovalReport = z.infer<typeof ApprovalReportSchema>;

export type ReportPeriod = '30d' | '90d' | 'all';

export function periodFrom(period: ReportPeriod, now: Date = new Date()): string | undefined {
  if (period === 'all') {
    return undefined;
  }
  const d = new Date(now);
  d.setDate(d.getDate() - (period === '30d' ? 30 : 90));
  return d.toISOString();
}

export function fetchApprovalReport(scope: ConfirmedScope, key: ApprovalReportKey, period: ReportPeriod, signal: AbortSignal): Promise<ApiResult<ApprovalReport> | null> {
  const from = periodFrom(period);
  return scopedRead(scope, `/workspaces/${encodeURIComponent(scope.workspaceId)}/approval-reports/${key}`, ApprovalReportSchema, {
    signal,
    query: from != null ? {from} : {},
  });
}

/** "—" for a value the server could not compute (null), never 0. */
export function metricText(v: number | null | undefined, unit: '' | 'h' | '%' = ''): string {
  if (v == null || !Number.isFinite(v)) {
    return '—';
  }
  const n = unit === '' ? String(Math.round(v)) : (Math.round(v * 10) / 10).toString();
  return unit === '' ? n : `${n} ${unit}`.replace(' %', '%');
}

/** One report row as card text: the first column is the title, the next few become "Label: value" lines. */
export function rowCard(row: Record<string, unknown>, columns: Record<string, string> | undefined, maxLines = 5): {title: string; lines: string[]} {
  const keys = Object.keys(columns ?? {}).filter(k => k !== 'id');
  const fmt = (v: unknown): string => {
    if (v == null || v === '') {
      return '—';
    }
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) {
      return new Date(v).toLocaleDateString();
    }
    return String(v);
  };
  const [first, ...rest] = keys;
  return {
    title: first != null ? fmt(row[first]) : fmt(row.name ?? row.id),
    lines: rest.slice(0, maxLines).map(k => `${columns?.[k] ?? k}: ${fmt(row[k])}`),
  };
}
