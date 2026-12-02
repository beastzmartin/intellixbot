import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import {
  DateBasis,
  NumberRange,
  ReportBrandingSnapshot,
  ReportConfig,
  safeReportFileName,
} from './report-config';
import { OVERDUE_BUCKET_LABELS } from './report-metrics';
import { PERIOD_LABELS } from './report-period';
import { ReportActor } from './report-scope.service';
import { reportMode, reportType } from './report-types.registry';

export interface SummaryLine {
  label: string;
  value: string;
}

export const BASIS_LABELS: Record<DateBasis, string> = {
  CREATED: 'Task creation date',
  ASSIGNED: 'Assignment date',
  START: 'Task start date',
  DUE: 'Due date',
  COMPLETED: 'Completion date',
  UPDATED: 'Last updated date',
  APPROVAL_SUBMITTED: 'Approval submission date',
  APPROVAL_DECIDED: 'Approval decision date',
  SESSION: 'Work session date',
  OCCURRENCE: 'Recurring occurrence date',
  ARCHIVED: 'Archived date',
};
export const RELATION_LABELS: Record<string, string> = {
  ASSIGNED_TO: 'Assigned To',
  ASSIGNED_BY: 'Assigned By',
  EITHER: 'Assigned To or Assigned By',
  CREATED_BY: 'Created By',
  REVIEWED_BY: 'Reviewed By',
  COLLABORATED_ON: 'Collaborated On',
  MANAGED_BY: 'Managed By',
  ANY: 'Any Involvement',
};
const VISIBILITY_LABELS: Record<string, string> = {
  PRIVATE: 'Private, only you',
  RESTRICTED: 'Restricted to selected people and roles',
  WORKSPACE: 'Workspace members who can see all of this data',
  DEPARTMENT: 'Members of the selected departments who can see all of this data',
  PROJECT: 'Members of the selected projects who can see all of this data',
};
const words = (s: string): string =>
  s
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
const some = (names: string[], total: number): string =>
  names.length <= 5 && total <= 5
    ? names.join(', ')
    : `${names.slice(0, 3).join(', ')} and ${total - 3} more`;

/** Turns a configuration into words, for the review step, the files, and the report details. */
@Injectable()
export class ReportSummaryService {
  constructor(
    private readonly db: PrismaService,
    @Optional() private readonly platformSettings?: PlatformSettingsService,
  ) {}

  async siteBranding(workspaceName: string): Promise<ReportBrandingSnapshot> {
    try {
      const s = await this.platformSettings?.all();
      const siteName =
        typeof s?.['branding.appName'] === 'string' && s['branding.appName'].trim()
          ? s['branding.appName'].trim()
          : 'IntellixBot';
      const siteLogoUrl =
        typeof s?.['branding.logoUrl'] === 'string' && s['branding.logoUrl'].trim()
          ? s['branding.logoUrl'].trim()
          : null;
      const siteTagline =
        typeof s?.['branding.tagline'] === 'string' && s['branding.tagline'].trim()
          ? s['branding.tagline'].trim()
          : null;
      return { siteName, siteLogoUrl, siteTagline, workspaceName };
    } catch {
      return { siteName: 'IntellixBot', siteLogoUrl: null, siteTagline: null, workspaceName };
    }
  }

  async personName(userId: string): Promise<string> {
    const u = await this.db.user.findUnique({
      where: { id: userId },
      select: { displayName: true },
    });
    return u?.displayName || 'Member';
  }

  visibilityLabel(v: string): string {
    return VISIBILITY_LABELS[v] ?? v;
  }

  /** Workspace settings with their defaults. One place, so worker and pages agree. */
  async settings(workspaceId: string) {
    const s = await this.db.reportCenterSettings.findUnique({ where: { workspaceId } });
    return {
      retentionDays: s?.retentionDays ?? 30,
      expiryNoticeDays: s?.expiryNoticeDays ?? 3,
      weekStartsOn: s?.weekStartsOn ?? 1,
      defaultFormat: s?.defaultFormat ?? 'XLSX',
      defaultType: s?.defaultType ?? 'TASK',
      defaultPeriod: s?.defaultPeriod ?? 'ALL_TIME',
      defaultBasis: s?.defaultBasis ?? 'CREATED',
      defaultVisibility: s?.defaultVisibility ?? 'PRIVATE',
      defaultColumns: s?.defaultColumns ?? [],
      allowedFormats: s?.allowedFormats ?? ['CSV', 'XLSX', 'PDF'],
      includeArchived: s?.includeArchived ?? false,
      includeCancelled: s?.includeCancelled ?? true,
      pdfBranding: s?.pdfBranding ?? true,
    };
  }

  basisLabel(config: ReportConfig): string {
    return config.period.preset === 'ALL_TIME' ? 'All dates' : BASIS_LABELS[config.period.basis];
  }

  private async names(config: ReportConfig, a: ReportActor) {
    const { scope: s, filters: f, sharing: h } = config;
    const w = { workspaceId: a.workspaceId };
    const pick = async (
      ids: string[],
      load: () => Promise<Array<string | null>>,
    ): Promise<string[]> => (ids.length ? (await load()).map((n) => n || 'Member') : []);
    const [
      projects,
      departments,
      teams,
      members,
      statuses,
      labels,
      milestones,
      groups,
      clients,
      fields,
      users,
      roles,
    ] = await Promise.all([
      pick(s.projectIds, async () =>
        (
          await this.db.project.findMany({
            where: { ...w, id: { in: s.projectIds } },
            select: { name: true },
          })
        ).map((x) => x.name),
      ),
      pick(s.departmentIds, async () =>
        (
          await this.db.department.findMany({
            where: { ...w, id: { in: s.departmentIds } },
            select: { name: true },
          })
        ).map((x) => x.name),
      ),
      pick(s.teamIds, async () =>
        (
          await this.db.team.findMany({
            where: {
              id: { in: s.teamIds },
              organization: { workspaces: { some: { id: a.workspaceId } } },
            },
            select: { name: true },
          })
        ).map((x) => x.name),
      ),
      pick(s.memberIds, async () =>
        (
          await this.db.workspaceMembership.findMany({
            where: { ...w, userId: { in: s.memberIds } },
            select: { user: { select: { displayName: true } } },
          })
        ).map((x) => x.user.displayName),
      ),
      pick(f.statusIds, async () =>
        (
          await this.db.taskStatus.findMany({
            where: { ...w, id: { in: f.statusIds } },
            select: { name: true },
          })
        ).map((x) => x.name),
      ),
      pick(f.labelIds, async () =>
        (
          await this.db.label.findMany({
            where: { ...w, id: { in: f.labelIds } },
            select: { name: true },
          })
        ).map((x) => x.name),
      ),
      pick(f.milestoneIds, async () =>
        (
          await this.db.milestone.findMany({
            where: { ...w, id: { in: f.milestoneIds } },
            select: { title: true },
          })
        ).map((x) => x.title),
      ),
      pick(f.taskGroupIds, async () =>
        (
          await this.db.projectTaskGroup.findMany({
            where: { id: { in: f.taskGroupIds }, project: w },
            select: { name: true },
          })
        ).map((x) => x.name),
      ),
      pick(f.clientIds, async () =>
        (
          await this.db.client.findMany({
            where: { ...w, id: { in: f.clientIds } },
            select: { name: true },
          })
        ).map((x) => x.name),
      ),
      pick(
        f.customFields.map((c) => c.fieldId),
        async () =>
          (
            await this.db.customField.findMany({
              where: { ...w, id: { in: f.customFields.map((c) => c.fieldId) } },
              select: { name: true },
            })
          ).map((x) => x.name),
      ),
      pick(h.userIds, async () =>
        (
          await this.db.workspaceMembership.findMany({
            where: { ...w, userId: { in: h.userIds } },
            select: { user: { select: { displayName: true } } },
          })
        ).map((x) => x.user.displayName),
      ),
      pick(h.roleIds, async () =>
        (
          await this.db.role.findMany({
            where: { id: { in: h.roleIds }, OR: [w, { workspaceId: null }] },
            select: { name: true },
          })
        ).map((x) => x.name),
      ),
    ]);
    return {
      projects,
      departments,
      teams,
      members,
      statuses,
      labels,
      milestones,
      groups,
      clients,
      fields,
      users,
      roles,
    };
  }

  async describe(a: ReportActor, config: ReportConfig): Promise<SummaryLine[]> {
    const { scope: s, filters: f } = config;
    const n = await this.names(config, a);
    const type = reportType(config.reportType);
    const out: SummaryLine[] = [];
    const add = (label: string, value: string): void => void out.push({ label, value });
    const mode = reportMode(config.reportType, config.mode);

    add(
      'Report type',
      type.modes.length > 1 && mode ? `${type.label} (${mode.label.toLowerCase()})` : type.label,
    );
    add('Workspace', a.workspaceName);
    add(
      'Projects',
      s.projectIds.length
        ? `${some(n.projects, s.projectIds.length)}${s.withoutProject ? ' and tasks without a project' : ''}`
        : s.withoutProject
          ? 'Only tasks without a project'
          : `All projects you can access${s.includeArchivedProjects ? ', including archived' : ''}`,
    );
    if (a.audience === 'INTERNAL') {
      add(
        'Departments',
        s.departmentIds.length
          ? `${some(n.departments, s.departmentIds.length)}${s.includeChildDepartments ? ', with sub-departments' : ''}`
          : 'All you can access',
      );
      if (s.teamIds.length) add('Teams', some(n.teams, s.teamIds.length));
      add(
        'Members',
        type.personal
          ? 'You'
          : [
              s.memberIds.length ? some(n.members, s.memberIds.length) : '',
              s.unassigned ? 'Unassigned' : '',
            ]
              .filter(Boolean)
              .join(', ') || 'All you can access',
      );
      if (type.personal || s.memberIds.length)
        add('Assignment relationship', RELATION_LABELS[s.relation]);
      add(
        'Private tasks',
        s.includePrivateTasks
          ? 'Your own private self-assigned tasks are included'
          : 'Not included',
      );
    }
    const status = [...f.statusKeys.map(words), ...n.statuses];
    add('Status', status.length ? status.join(', ') : 'All statuses');
    add('Priority', f.priorities.length ? f.priorities.map(words).join(', ') : 'Any priority');
    if (f.kinds.length) add('Task type', f.kinds.map(words).join(', '));
    if (f.labelIds.length) add('Tags', some(n.labels, f.labelIds.length));
    if (f.milestoneIds.length) add('Milestones', some(n.milestones, f.milestoneIds.length));
    if (f.taskGroupIds.length) add('Task groups', some(n.groups, f.taskGroupIds.length));
    if (f.clientIds.length) add('Clients', some(n.clients, f.clientIds.length));
    if (f.approvalStatuses.length) add('Approval status', f.approvalStatuses.map(words).join(', '));
    if (f.recurrenceTypes.length) add('Recurrence', f.recurrenceTypes.map(words).join(', '));
    if (f.creationSources.length) add('Created from', f.creationSources.map(words).join(', '));
    if (f.titleSearch) add('Title contains', f.titleSearch);
    if (f.taskKey) add('Task ID contains', f.taskKey);
    const range = (label: string, r: NumberRange, unit: string): void => {
      if (r.min === null && r.max === null) return;
      add(
        label,
        r.min === null
          ? `At most ${r.max}${unit}`
          : r.max === null
            ? `At least ${r.min}${unit}`
            : `${r.min} to ${r.max}${unit}`,
      );
    };
    range('Completion', f.completion, '%');
    range('Checklist completion', f.checklist, '%');
    range('Overdue by', f.overdueDays, ' days');
    range('Estimated time', f.estimatedMinutes, ' minutes');
    range('Actual time', f.actualMinutes, ' minutes');
    for (const [label, v] of [
      ['Has attachments', f.hasAttachment],
      ['Has completion proof', f.hasProof],
      ['Has due date', f.hasDueDate],
      ['Billable', f.billable],
    ] as const) {
      if (v !== 'ANY') add(label, words(v));
    }
    if (f.overdueBuckets.length)
      add('Overdue by', f.overdueBuckets.map((b) => OVERDUE_BUCKET_LABELS[b]).join(', '));
    const person = async (ids: string[]): Promise<string> => {
      const rows = await this.db.user.findMany({
        where: { id: { in: ids } },
        select: { displayName: true },
      });
      return some(
        rows.map((r) => r.displayName || 'Member'),
        ids.length,
      );
    };
    if (f.assignedByIds.length) add('Assigned by', await person(f.assignedByIds));
    if (f.createdByIds.length) add('Created by', await person(f.createdByIds));
    if (f.cancelled === 'EXCLUDE') add('Cancelled tasks', 'Left out');
    if (config.output.groupBy !== 'NONE') add('Subtotals by', words(config.output.groupBy));
    if (f.archived !== 'EXCLUDE')
      add('Archived tasks', f.archived === 'ONLY' ? 'Only archived' : 'Included');
    if (f.customFields.length) add('Custom fields', n.fields.join(', '));
    return out;
  }

  async sharingLine(a: ReportActor, config: ReportConfig): Promise<SummaryLine[]> {
    const n = await this.names(config, a);
    const out = [{ label: 'Visibility', value: VISIBILITY_LABELS[config.sharing.visibility] }];
    if (config.sharing.visibility === 'RESTRICTED') {
      out.push({
        label: 'Recipients',
        value: [...n.users, ...n.roles.map((r) => `${r} (role)`)].join(', ') || 'None',
      });
    }
    return out;
  }

  /** For example "ACME DIGITAL - Support - Task Report - Last 30 Days". */
  async reportNames(
    a: ReportActor,
    config: ReportConfig,
  ): Promise<{ name: string; fileName: string }> {
    let name = config.output.name;
    if (name) name = safeReportFileName(name, config.output.format).replace(/\.[^.]+$/, '');
    else {
      const n = await this.names(config, a);
      const focus = [n.departments, n.projects, n.members].find((x) => x.length === 1)?.[0];
      const period =
        config.period.preset === 'CUSTOM'
          ? `${config.period.startDate} to ${config.period.endDate}`
          : PERIOD_LABELS[config.period.preset];
      name = [a.workspaceLabel, focus, reportType(config.reportType).label, period]
        .filter(Boolean)
        .join(' - ');
      name = safeReportFileName(name, config.output.format).replace(/\.[^.]+$/, '');
    }
    return { name, fileName: safeReportFileName(name, config.output.format) };
  }
}
