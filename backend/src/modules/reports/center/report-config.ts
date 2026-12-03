import { BadRequestException } from '@nestjs/common';
import { OVERDUE_BUCKETS } from './report-metrics';

/** Increase when the stored configuration changes shape; `parseReportConfig` must keep reading old versions. */
export const REPORT_CONFIG_VERSION = 1;

export const REPORT_TYPE_KEYS = [
  'TASK',
  'TIME_LOG',
  'APPROVAL',
  'RECURRING',
  'OVERDUE',
  'PROJECT_TASK',
  'DEPARTMENT_TASK',
  'MY_TASKS',
  'UNTIL_DONE',
  'EMPLOYEE_SUMMARY',
  'DEPARTMENT_SUMMARY',
  'PROJECT_SUMMARY',
] as const;
export type ReportTypeKey = (typeof REPORT_TYPE_KEYS)[number];

export const PERIOD_PRESETS = [
  'ALL_TIME',
  'TODAY',
  'YESTERDAY',
  'LAST_7_DAYS',
  'LAST_14_DAYS',
  'LAST_30_DAYS',
  'THIS_WEEK',
  'LAST_WEEK',
  'THIS_MONTH',
  'LAST_MONTH',
  'THIS_QUARTER',
  'LAST_QUARTER',
  'THIS_YEAR',
  'LAST_YEAR',
  'CUSTOM',
] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

export const DATE_BASES = [
  'CREATED',
  'ASSIGNED',
  'START',
  'DUE',
  'COMPLETED',
  'UPDATED',
  'APPROVAL_SUBMITTED',
  'APPROVAL_DECIDED',
  'SESSION',
  'OCCURRENCE',
  'ARCHIVED',
] as const;
export type DateBasis = (typeof DATE_BASES)[number];

export const RELATIONS = [
  'ASSIGNED_TO',
  'ASSIGNED_BY',
  'EITHER',
  'CREATED_BY',
  'REVIEWED_BY',
  'COLLABORATED_ON',
  'MANAGED_BY',
  'ANY',
] as const;
export type Relation = (typeof RELATIONS)[number];

export const STATUS_KEYS = [
  'PENDING',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'OVERDUE',
  'DELAYED',
  'AWAITING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'CHANGES_REQUESTED',
  'ON_HOLD',
  'REOPENED',
  'ARCHIVED',
  'OPEN',
  'ON_TIME',
  'DUE_TODAY',
  'DUE_THIS_WEEK',
  'DUE_NEXT_7_DAYS',
] as const;
export const PRIORITIES = ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'] as const;
export const TASK_KINDS = [
  'REGULAR',
  'RECURRING',
  'UNTIL_DONE',
  'APPROVAL_REQUIRED',
  'SELF_ASSIGNED',
  'PROJECT',
  'DEPARTMENT',
  'PARENT',
  'SUBTASK',
  'UNASSIGNED',
] as const;
export const APPROVAL_STATUSES = [
  'PENDING',
  'IN_REVIEW',
  'APPROVED',
  'REJECTED',
  'CHANGES_REQUESTED',
  'CANCELLED',
  'EXPIRED',
  'WITHDRAWN',
] as const;
export const RECURRENCE_TYPES = [
  'DAILY',
  'WEEKDAYS',
  'WEEKLY',
  'MONTHLY',
  'YEARLY',
  'CUSTOM',
] as const;
export const TRI = ['ANY', 'YES', 'NO'] as const;
export type Tri = (typeof TRI)[number];
export const ARCHIVED_MODES = ['EXCLUDE', 'INCLUDE', 'ONLY'] as const;
export const FORMATS = ['CSV', 'XLSX', 'PDF'] as const;
export const GROUPINGS = [
  'NONE',
  'EMPLOYEE',
  'DEPARTMENT',
  'PROJECT',
  'TASK',
  'DAY',
  'WEEK',
  'MONTH',
] as const;
export type Grouping = (typeof GROUPINGS)[number];
export interface PdfOptions {
  orientation: 'PORTRAIT' | 'LANDSCAPE';
  detail: 'SUMMARY' | 'DETAILED';
  charts: boolean;
  statistics: boolean;
  branding: boolean;
}
export type ReportFormat = (typeof FORMATS)[number];
export const VISIBILITIES = [
  'PRIVATE',
  'RESTRICTED',
  'WORKSPACE',
  'DEPARTMENT',
  'PROJECT',
] as const;
export type ReportVisibility = (typeof VISIBILITIES)[number];
export const MODES = ['DEFAULT', 'CONFIGURATION', 'OCCURRENCES', 'REQUESTS', 'ATTEMPTS'] as const;
export type ReportMode = (typeof MODES)[number];

export interface NumberRange {
  min: number | null;
  max: number | null;
}

export interface ReportConfig {
  reportType: ReportTypeKey;
  mode: ReportMode;
  scope: {
    projectIds: string[];
    /** With projectIds: also tasks without a project. Alone: only tasks without a project. */
    withoutProject: boolean;
    includeArchivedProjects: boolean;
    departmentIds: string[];
    includeChildDepartments: boolean;
    teamIds: string[];
    memberIds: string[];
    unassigned: boolean;
    relation: Relation;
    includePrivateTasks: boolean;
  };
  filters: {
    statusKeys: string[];
    statusIds: string[];
    priorities: string[];
    kinds: string[];
    labelIds: string[];
    milestoneIds: string[];
    taskGroupIds: string[];
    clientIds: string[];
    approvalStatuses: string[];
    recurrenceTypes: string[];
    creationSources: string[];
    titleSearch: string;
    taskKey: string;
    completion: NumberRange;
    checklist: NumberRange;
    overdueDays: NumberRange;
    estimatedMinutes: NumberRange;
    actualMinutes: NumberRange;
    hasAttachment: Tri;
    hasProof: Tri;
    hasDueDate: Tri;
    billable: Tri;
    archived: (typeof ARCHIVED_MODES)[number];
    cancelled: 'INCLUDE' | 'EXCLUDE';
    assignedByIds: string[];
    createdByIds: string[];
    overdueBuckets: string[];
    customFields: Array<{ fieldId: string; operator: string; value: string }>;
  };
  period: {
    preset: PeriodPreset;
    basis: DateBasis;
    startDate: string | null;
    endDate: string | null;
    startTime: string | null;
    endTime: string | null;
  };
  columns: Array<{ key: string; label: string | null }>;
  output: {
    name: string;
    format: ReportFormat;
    bom: boolean;
    groupBy: Grouping;
    pdf: PdfOptions;
    /** Add AI insights, written from the report's own statistics, to the PDF and Excel file. */
    aiInsights: boolean;
  };
  sharing: { visibility: ReportVisibility; userIds: string[]; roleIds: string[] };
}

const CUSTOM_OPERATORS = ['EQUALS', 'CONTAINS', 'NOT_EMPTY', 'GT', 'LT'];
const MAX_IDS = 500;

export class ReportConfigError extends BadRequestException {
  constructor(message: string, field?: string) {
    super({ code: 'REPORT_CONFIG_INVALID', message, field });
  }
}

type Raw = Record<string, unknown>;

/** Reads an untrusted object field by field. Unknown keys are refused, never ignored. */
class Reader {
  private readonly seen = new Set<string>();
  readonly raw: Raw;

  constructor(
    value: unknown,
    private readonly path: string,
  ) {
    if (
      value !== undefined &&
      (value === null || typeof value !== 'object' || Array.isArray(value))
    ) {
      throw new ReportConfigError(`${path || 'configuration'} must be an object.`, path);
    }
    this.raw = (value as Raw) ?? {};
  }

  private field(key: string): unknown {
    this.seen.add(key);
    return Object.prototype.hasOwnProperty.call(this.raw, key) ? this.raw[key] : undefined;
  }

  private at(key: string): string {
    return this.path ? `${this.path}.${key}` : key;
  }

  sub(key: string): Reader {
    return new Reader(this.field(key) ?? undefined, this.at(key));
  }

  bool(key: string, fallback = false): boolean {
    const v = this.field(key);
    if (v === undefined || v === null) return fallback;
    if (typeof v !== 'boolean')
      throw new ReportConfigError(`${this.at(key)} must be true or false.`, this.at(key));
    return v;
  }

  text(key: string, max: number): string {
    const v = this.field(key);
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string')
      throw new ReportConfigError(`${this.at(key)} must be text.`, this.at(key));
    if (v.length > max) {
      throw new ReportConfigError(
        `${this.at(key)} must be at most ${max} characters.`,
        this.at(key),
      );
    }
    // Control characters never belong in a name or a search
    // eslint-disable-next-line no-control-regex
    return v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  }

  one<T extends string>(key: string, allowed: readonly T[], fallback?: T): T {
    const v = this.field(key);
    if ((v === undefined || v === null) && fallback !== undefined) return fallback;
    if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
      throw new ReportConfigError(
        `${this.at(key)} must be one of: ${allowed.join(', ')}.`,
        this.at(key),
      );
    }
    return v as T;
  }

  many(key: string, allowed: readonly string[]): string[] {
    return this.strings(key, 60).map((v) => {
      if (!allowed.includes(v)) {
        throw new ReportConfigError(`${this.at(key)} contains an unsupported value.`, this.at(key));
      }
      return v;
    });
  }

  ids(key: string): string[] {
    return this.strings(key, 64).map((v) => {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(v)) {
        throw new ReportConfigError(`${this.at(key)} contains an invalid id.`, this.at(key));
      }
      return v;
    });
  }

  id(key: string): string {
    const v = this.field(key);
    if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v)) {
      throw new ReportConfigError(`${this.at(key)} must be an id.`, this.at(key));
    }
    return v;
  }

  strings(key: string, max: number): string[] {
    const v = this.field(key);
    if (v === undefined || v === null) return [];
    if (
      !Array.isArray(v) ||
      v.length > MAX_IDS ||
      v.some((x) => typeof x !== 'string' || x.length > max)
    ) {
      throw new ReportConfigError(
        `${this.at(key)} must be a list of at most ${MAX_IDS} values.`,
        this.at(key),
      );
    }
    return Array.from(new Set(v as string[]));
  }

  list(key: string, max: number): unknown[] {
    const v = this.field(key);
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || v.length > max) {
      throw new ReportConfigError(
        `${this.at(key)} must be a list of at most ${max} entries.`,
        this.at(key),
      );
    }
    return v;
  }

  range(key: string, lowest: number, highest: number): NumberRange {
    const r = this.sub(key);
    const read = (k: string): number | null => {
      const v = r.field(k);
      if (v === undefined || v === null || v === '') return null;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < lowest || v > highest) {
        throw new ReportConfigError(
          `${r.at(k)} must be between ${lowest} and ${highest}.`,
          r.at(k),
        );
      }
      return v;
    };
    const out = { min: read('min'), max: read('max') };
    r.done();
    if (out.min !== null && out.max !== null && out.min > out.max) {
      throw new ReportConfigError(
        `${this.at(key)}: the minimum is above the maximum.`,
        this.at(key),
      );
    }
    return out;
  }

  match(key: string, pattern: RegExp, hint: string): string | null {
    const v = this.field(key);
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string' || !pattern.test(v)) {
      throw new ReportConfigError(`${this.at(key)} must be ${hint}.`, this.at(key));
    }
    return v;
  }

  done(): void {
    const extra = Object.keys(this.raw).filter((k) => !this.seen.has(k));
    if (extra.length) {
      throw new ReportConfigError(
        `Unknown setting "${this.at(extra[0].slice(0, 60))}".`,
        this.at(extra[0].slice(0, 60)),
      );
    }
  }
}

function realDate(value: string | null, field: string): void {
  if (!value) return;
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
    throw new ReportConfigError(`${field} is not a real date.`, field);
  }
}

/** The only way a configuration enters the engine, whether from a request, a template, or a stored report. */
export function parseReportConfig(input: unknown): ReportConfig {
  const r = new Reader(input, '');
  const reportType = r.one('reportType', REPORT_TYPE_KEYS);
  const mode = r.one('mode', MODES, 'DEFAULT');

  const sc = r.sub('scope');
  const scope = {
    projectIds: sc.ids('projectIds'),
    withoutProject: sc.bool('withoutProject'),
    includeArchivedProjects: sc.bool('includeArchivedProjects'),
    departmentIds: sc.ids('departmentIds'),
    includeChildDepartments: sc.bool('includeChildDepartments', true),
    teamIds: sc.ids('teamIds'),
    memberIds: sc.ids('memberIds'),
    unassigned: sc.bool('unassigned'),
    relation: sc.one('relation', RELATIONS, 'ASSIGNED_TO'),
    includePrivateTasks: sc.bool('includePrivateTasks'),
  };
  sc.done();

  const f = r.sub('filters');
  const filters = {
    statusKeys: f.many('statusKeys', STATUS_KEYS),
    statusIds: f.ids('statusIds'),
    priorities: f.many('priorities', PRIORITIES),
    kinds: f.many('kinds', TASK_KINDS),
    labelIds: f.ids('labelIds'),
    milestoneIds: f.ids('milestoneIds'),
    taskGroupIds: f.ids('taskGroupIds'),
    clientIds: f.ids('clientIds'),
    approvalStatuses: f.many('approvalStatuses', APPROVAL_STATUSES),
    recurrenceTypes: f.many('recurrenceTypes', RECURRENCE_TYPES),
    creationSources: f.strings('creationSources', 60),
    titleSearch: f.text('titleSearch', 200),
    taskKey: f.text('taskKey', 60),
    completion: f.range('completion', 0, 100),
    checklist: f.range('checklist', 0, 100),
    overdueDays: f.range('overdueDays', 0, 36500),
    estimatedMinutes: f.range('estimatedMinutes', 0, 10_000_000),
    actualMinutes: f.range('actualMinutes', 0, 10_000_000),
    hasAttachment: f.one('hasAttachment', TRI, 'ANY'),
    hasProof: f.one('hasProof', TRI, 'ANY'),
    hasDueDate: f.one('hasDueDate', TRI, 'ANY'),
    billable: f.one('billable', TRI, 'ANY'),
    archived: f.one('archived', ARCHIVED_MODES, 'EXCLUDE'),
    cancelled: f.one('cancelled', ['INCLUDE', 'EXCLUDE'] as const, 'INCLUDE'),
    assignedByIds: f.ids('assignedByIds'),
    createdByIds: f.ids('createdByIds'),
    overdueBuckets: f.many('overdueBuckets', OVERDUE_BUCKETS),
    customFields: f.list('customFields', 20).map((item, i) => {
      const c = new Reader(item, `filters.customFields[${i}]`);
      const out = {
        fieldId: c.id('fieldId'),
        operator: c.one('operator', CUSTOM_OPERATORS),
        value: c.text('value', 200),
      };
      c.done();
      return out;
    }),
  };
  f.done();

  const p = r.sub('period');
  const date = /^\d{4}-\d{2}-\d{2}$/;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  const period = {
    preset: p.one('preset', PERIOD_PRESETS, 'ALL_TIME'),
    basis: p.one('basis', DATE_BASES, 'CREATED'),
    startDate: p.match('startDate', date, 'a date like 2026-01-31'),
    endDate: p.match('endDate', date, 'a date like 2026-01-31'),
    startTime: p.match('startTime', time, 'a time like 09:30'),
    endTime: p.match('endTime', time, 'a time like 18:00'),
  };
  p.done();
  if (period.preset === 'CUSTOM') {
    if (!period.startDate || !period.endDate) {
      throw new ReportConfigError('Choose a start date and an end date.', 'period');
    }
    realDate(period.startDate, 'period.startDate');
    realDate(period.endDate, 'period.endDate');
    const from = `${period.startDate}T${period.startTime || '00:00'}`;
    const to = `${period.endDate}T${period.endTime || '23:59'}`;
    if (from > to)
      throw new ReportConfigError('The start of the period is after its end.', 'period');
  } else {
    Object.assign(period, { startDate: null, endDate: null, startTime: null, endTime: null });
  }

  const columns = r.list('columns', 300).map((item, i) => {
    const c = new Reader(item, `columns[${i}]`);
    const out = { key: c.text('key', 80), label: c.text('label', 80) || null };
    c.done();
    if (!out.key) throw new ReportConfigError('Every column needs a key.', `columns[${i}].key`);
    return out;
  });
  if (new Set(columns.map((c) => c.key)).size !== columns.length) {
    throw new ReportConfigError('A column is selected twice.', 'columns');
  }

  const o = r.sub('output');
  const d = o.sub('pdf');
  const output = {
    name: o.text('name', 160),
    format: o.one('format', FORMATS, 'XLSX'),
    bom: o.bool('bom', true),
    groupBy: o.one('groupBy', GROUPINGS, 'NONE'),
    aiInsights: o.bool('aiInsights', false),
    pdf: {
      orientation: d.one('orientation', ['PORTRAIT', 'LANDSCAPE'] as const, 'LANDSCAPE'),
      detail: d.one('detail', ['SUMMARY', 'DETAILED'] as const, 'DETAILED'),
      charts: d.bool('charts', true),
      statistics: d.bool('statistics', true),
      branding: d.bool('branding', true),
    },
  };
  d.done();
  o.done();

  const s = r.sub('sharing');
  const sharing = {
    visibility: s.one('visibility', VISIBILITIES, 'PRIVATE'),
    userIds: s.ids('userIds'),
    roleIds: s.ids('roleIds'),
  };
  s.done();
  r.done();

  if (scope.includePrivateTasks) {
    if (sharing.visibility !== 'PRIVATE' || sharing.userIds.length || sharing.roleIds.length) {
      throw new BadRequestException({
        code: 'PRIVATE_REPORT_CANNOT_BE_SHARED',
        message: 'A report that includes private tasks stays private and cannot be shared.',
      });
    }
  }
  if (sharing.visibility !== 'RESTRICTED' && (sharing.userIds.length || sharing.roleIds.length)) {
    throw new ReportConfigError(
      'Choose Restricted visibility to share with selected people or roles.',
      'sharing',
    );
  }
  return { reportType, mode, scope, filters, period, columns, output, sharing };
}

/** A safe display name: no paths, no control or reserved characters, no repeated extension. */
export function safeReportFileName(input: string, format: ReportFormat): string {
  const ext = format.toLowerCase();
  let base = input
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
  while (/\.(csv|xlsx|xls|pdf|exe|bat|cmd|js|html?)$/i.test(base))
    base = base.replace(/\.[^.]+$/, '');
  base = base.replace(/^[.\s-]+|[.\s]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base)) base = `Report ${base}`;
  base = Array.from(base).slice(0, 120).join('').trim() || 'Report';
  return `${base}.${ext}`;
}

export interface ReportBrandingSnapshot {
  siteName: string;
  siteLogoUrl: string | null;
  siteTagline: string | null;
  workspaceName: string;
}

export function parseBrandingSnapshot(
  raw: unknown,
  fallbackWorkspaceName: string,
  fallbackSiteName = 'IntellixBot',
): ReportBrandingSnapshot {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>;
    const siteName = typeof o.siteName === 'string' && o.siteName.trim() ? o.siteName.trim() : fallbackSiteName;
    const siteLogoUrl = typeof o.siteLogoUrl === 'string' && o.siteLogoUrl.trim() ? o.siteLogoUrl.trim() : null;
    const siteTagline = typeof o.siteTagline === 'string' && o.siteTagline.trim() ? o.siteTagline.trim() : null;
    const workspaceName =
      typeof o.workspaceName === 'string' && o.workspaceName.trim()
        ? o.workspaceName.trim()
        : fallbackWorkspaceName;
    return { siteName, siteLogoUrl, siteTagline, workspaceName };
  }
  return {
    siteName: fallbackSiteName,
    siteLogoUrl: null,
    siteTagline: null,
    workspaceName: fallbackWorkspaceName,
  };
}
