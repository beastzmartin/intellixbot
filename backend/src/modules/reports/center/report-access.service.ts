import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { GeneratedReport, GeneratedReportFile, Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { and, or, ReportActor, ReportScopeService, textArray } from './report-scope.service';

const sql = Prisma.sql;

export type ReportAction =
  | 'open'
  | 'download'
  | 'rename'
  | 'duplicate'
  | 'regenerate'
  | 'template'
  | 'cancel'
  | 'retry'
  | 'share'
  | 'archive'
  | 'restore'
  | 'delete'
  | 'favourite';

export type ReportWithFile = GeneratedReport & { file: GeneratedReportFile | null };

/** Who may see a report exists, open it, and act on it. The alias of generated_reports is always `g`. */
@Injectable()
export class ReportAccessService {
  constructor(
    private readonly db: PrismaService,
    private readonly scope: ReportScopeService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Reports a person may know about. Own reports always; other people's only when finished, never private, addressed
   * to this person, and made entirely of rows and columns the person may see today.
   */
  visible(a: ReportActor): Prisma.Sql {
    const own = sql`g.created_by_id = ${a.userId}`;
    const base = [sql`g.workspace_id = ${a.workspaceId}`, sql`g.deleted_at IS NULL`];
    if (a.audience === 'CLIENT') return and([...base, own, sql`g.audience = 'CLIENT'`]);
    const addressed = or([
      sql`g.visibility = 'WORKSPACE'`,
      sql`(g.visibility = 'DEPARTMENT' AND g.audience_department_ids && ${textArray(a.departmentIds)})`,
      sql`(g.visibility = 'PROJECT' AND g.audience_project_ids && ${textArray(a.memberProjectIds)})`,
      sql`(g.visibility = 'RESTRICTED' AND EXISTS (SELECT 1 FROM report_access_grants rg WHERE rg.report_id = g.id AND rg.revoked_at IS NULL
        AND (rg.user_id = ${a.userId}${a.roleId ? sql` OR rg.role_id = ${a.roleId}` : Prisma.empty})))`,
    ]);
    const shared = and([
      sql`NOT g.includes_private`,
      sql`g.audience = 'INTERNAL'`,
      sql`g.status = 'COMPLETED'`,
      addressed,
      sql`g.required_permissions <@ ${textArray(Array.from(a.permissions))}`,
      this.coverage(a),
      sql`NOT EXISTS (SELECT 1 FROM generated_report_rows r WHERE NOT g.is_summary AND r.report_id = g.id AND NOT ${this.scope.rowPredicate(a)})`,
    ]);
    return and([...base, or([own, shared])]);
  }

  /**
   * What single rows cannot show. Time figures hold everybody's sessions. Totals have no single records, so they open
   * only for people who see all tasks and every project the figures come from. Statistics need the same projects.
   */
  private coverage(a: ReportActor): Prisma.Sql {
    const all = a.viewScope === PermissionScope.ALL && a.taskScope === PermissionScope.ALL;
    return and([
      this.scope.ownTimeOnly(a)
        ? sql`NOT (${PermissionKey.TIME_TRACKING_READ}::text = ANY(g.required_permissions) AND g.report_type <> 'TIME_LOG')`
        : sql`TRUE`,
      all ? sql`TRUE` : sql`NOT g.is_summary`,
      sql`g.scope_project_ids <@ ${textArray(a.projectIds)}`,
    ]);
  }

  /** 404 for anything the person may not know about, so ids reveal nothing. */
  async load(a: ReportActor, reportId: string, action = 'REPORT_VIEW'): Promise<ReportWithFile> {
    const hit = await this.db.$queryRaw<Array<{ id: string }>>`
      SELECT g.id FROM generated_reports g WHERE g.id = ${reportId} AND ${this.visible(a)}`;
    const report = hit.length
      ? await this.db.generatedReport.findUnique({
          where: { id: reportId },
          include: { file: true },
        })
      : null;
    if (!report) {
      const exists = await this.db.generatedReport.count({ where: { id: reportId } });
      if (exists) {
        await this.audit.logEvent({
          userId: a.userId,
          workspaceId: a.workspaceId,
          action: 'REPORT_ACCESS_DENIED',
          resourceType: 'GENERATED_REPORT',
          resourceId: reportId,
          result: 'FAILURE',
          metadata: { attempted: action },
        });
      }
      throw new NotFoundException({
        code: 'REPORT_NOT_FOUND',
        message: 'This report does not exist or is not available to you.',
      });
    }
    return report;
  }

  /** Rechecked on every open and download: access may have narrowed since the report was generated. */
  async assertContents(a: ReportActor, report: GeneratedReport): Promise<void> {
    if (report.status !== 'COMPLETED') {
      throw new NotFoundException({
        code: 'REPORT_NOT_READY',
        message: 'This report has no results to open.',
      });
    }
    if (report.createdById !== a.userId) return; // load() already checked every row and column
    const lost = report.requiredPermissions.some((p) => !a.permissions.has(p));
    const narrowed =
      report.audience !== a.audience ||
      !this.scope.scopeAtLeast(this.creatorScope(a, report), report.scopeLevel);
    const closed =
      lost || narrowed
        ? []
        : await this.db.$queryRaw<Array<{ one: number }>>`
            SELECT 1 AS one FROM (
              SELECT DISTINCT r.project_id FROM generated_report_rows r
              WHERE r.report_id = ${report.id} AND r.project_id IS NOT NULL
            ) sub
            WHERE NOT (sub.project_id = ANY(${textArray(a.projectIds)}))
              AND EXISTS (SELECT 1 FROM projects p WHERE p.id = sub.project_id AND p.deleted_at IS NULL)
            UNION ALL
            SELECT 1 FROM projects p WHERE p.id = ANY(${textArray(report.scopeProjectIds)}) AND p.deleted_at IS NULL
              AND NOT (p.id = ANY(${textArray(a.projectIds)})) LIMIT 1`;
    if (lost || narrowed || closed.length) {
      await this.audit.logEvent({
        userId: a.userId,
        workspaceId: a.workspaceId,
        action: 'REPORT_ACCESS_DENIED',
        resourceType: 'GENERATED_REPORT',
        resourceId: report.id,
        result: 'FAILURE',
        metadata: { reason: 'ACCESS_NARROWED' },
      });
      throw new ForbiddenException({
        code: 'REPORT_ACCESS_CHANGED',
        message:
          'Your access has changed since this report was generated. Generate it again to see what you can access now.',
      });
    }
  }

  private creatorScope(a: ReportActor, report: GeneratedReport): PermissionScope {
    // A report made with reports.create must not outlive that permission
    return report.scopeLevel === PermissionScope.OWN ? a.viewScope : a.createScope;
  }

  /** Whether every row and column of a report is within this person's access. */
  async coversAll(a: ReportActor, report: GeneratedReport): Promise<boolean> {
    if (a.audience !== 'INTERNAL') return false;
    if (report.requiredPermissions.some((p) => !a.permissions.has(p))) return false;
    const covered = await this.db.$queryRaw<Array<{ id: string }>>`
      SELECT g.id FROM generated_reports g WHERE g.id = ${report.id} AND ${this.coverage(a)}`;
    if (!covered.length) return false;
    if (report.isSummary) return true;
    const bad = await this.db.$queryRaw<Array<{ one: number }>>`
      SELECT 1 AS one FROM generated_report_rows r WHERE r.report_id = ${report.id} AND NOT ${this.scope.rowPredicate(a)} LIMIT 1`;
    return !bad.length;
  }

  canExport(a: ReportActor, format: string): boolean {
    if (a.permissions.has(PermissionKey.REPORTS_EXPORT)) return true;
    if (format === 'CSV') return a.permissions.has(PermissionKey.REPORTS_EXPORT_CSV);
    if (format === 'XLSX') return a.permissions.has(PermissionKey.REPORTS_EXPORT_XLSX);
    if (format === 'PDF') return a.permissions.has(PermissionKey.REPORTS_EXPORT_PDF);
    return false;
  }

  /** The same answer for the buttons and for the endpoints behind them. */
  actions(a: ReportActor, r: GeneratedReport): ReportAction[] {
    const own = r.createdById === a.userId;
    const manages =
      own ||
      (!r.includesPrivate &&
        r.visibility !== 'PRIVATE' &&
        a.permissions.has(PermissionKey.REPORT_MANAGE));
    const has = (p: PermissionKey): boolean => a.permissions.has(p);
    const active = r.status === 'QUEUED' || r.status === 'PROCESSING';
    const done = r.status === 'COMPLETED';
    const out: ReportAction[] = ['favourite', 'duplicate', 'template'];
    if (done) out.push('open');
    if (done && this.canExport(a, r.format)) out.push('download');
    if (manages && has(PermissionKey.REPORTS_RENAME)) out.push('rename');
    if (own && !active && has(PermissionKey.REPORTS_REGENERATE)) out.push('regenerate');
    if (own && active && has(PermissionKey.REPORTS_CANCEL)) out.push('cancel');
    if (own && r.status === 'FAILED' && has(PermissionKey.REPORTS_RETRY)) out.push('retry');
    if (
      own &&
      done &&
      !r.includesPrivate &&
      a.audience === 'INTERNAL' &&
      has(PermissionKey.REPORTS_SHARE)
    )
      out.push('share');
    if (manages && !active && has(PermissionKey.REPORTS_ARCHIVE))
      out.push(r.archivedAt ? 'restore' : 'archive');
    if (manages && !active && has(PermissionKey.REPORTS_DELETE)) out.push('delete');
    return out;
  }

  assertAction(a: ReportActor, r: GeneratedReport, action: ReportAction): void {
    if (this.actions(a, r).includes(action)) return;
    if (action === 'share' && r.includesPrivate) {
      throw new ForbiddenException({
        code: 'PRIVATE_REPORT_CANNOT_BE_SHARED',
        message: 'A report that includes private tasks stays private and cannot be shared.',
      });
    }
    throw new ForbiddenException({
      code: 'REPORT_ACTION_DENIED',
      message: 'You cannot do this with the report in its current state.',
    });
  }
}
