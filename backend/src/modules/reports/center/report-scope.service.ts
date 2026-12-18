import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { ClientPermissionsMap } from '../../clients/dto/client.dto';
import { ProjectClientsService } from '../../clients/services/project-clients.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import {
  PermissionKey,
  PermissionScope,
  PERMISSION_SCOPE_RANK,
} from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { resolveInheritedHiddenTaskIds } from '../../tasks/services/task-read-policy.helper';
import {
  resolveLedWorkspaceTeamMemberIds,
  resolvePrimaryReportSubtreeUserIds,
} from '../../hr/hierarchy-graph.helper';

/** Everything that decides what one person may report on, resolved from the server's own records. */
export interface ReportActor {
  userId: string;
  workspaceId: string;
  workspaceName: string;
  workspaceLabel: string;
  timezone: string;
  isPersonalWorkspace: boolean;
  audience: 'INTERNAL' | 'CLIENT';
  /** Data scope for opening reports shared with this person */
  viewScope: PermissionScope;
  /** Data scope for generating reports. Without reports.create it is personal only. */
  createScope: PermissionScope;
  taskScope: PermissionScope;
  timeScope: PermissionScope;
  roleId: string | null;
  roleKey: string | null;
  permissions: Set<string>;
  /** Departments the person belongs to or manages, with their child departments */
  departmentIds: string[];
  managedUserIds: string[];
  /** Projects the person may open, archived ones included. Private projects need explicit membership. */
  projectIds: string[];
  /** Tasks outside every closed project by their own columns, but below a task of one (subtasks inherit privacy) */
  inheritedHiddenTaskIds: string[];
  activeProjectIds: string[];
  memberProjectIds: string[];
  clientAccess: Array<{ projectId: string; clientId: string }>;
}

export interface PredicateOptions {
  scope: PermissionScope;
  includePrivate: boolean;
  /** Historical reports keep rows whose task was later deleted or archived */
  historical?: boolean;
}

const sql = Prisma.sql;
const NONE = sql`FALSE`;
const ALL = sql`TRUE`;

export const textArray = (values: string[]): Prisma.Sql => sql`${values}::text[]`;
export const and = (parts: Prisma.Sql[]): Prisma.Sql =>
  parts.length ? sql`(${Prisma.join(parts, ' AND ')})` : ALL;
export const or = (parts: Prisma.Sql[]): Prisma.Sql =>
  parts.length ? sql`(${Prisma.join(parts, ' OR ')})` : NONE;
/** Columns are timestamps without time zone holding UTC. */
export const utc = (d: Date): Prisma.Sql =>
  sql`(${d.toISOString()}::text::timestamptz AT TIME ZONE 'UTC')`;
export const like = (s: string): string => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * A private self-assigned task: in no project, department or client request, and involving nobody except the
 * person who created it. The alias is always `t`.
 */
export const PRIVATE_TASK = sql`(
  t.project_id IS NULL AND t.department_id IS NULL AND NOT t.is_client_request
  AND t.owner_id = t.created_by
  AND (t.primary_assignee_id IS NULL OR t.primary_assignee_id = t.created_by)
  AND (t.assigned_by_id IS NULL OR t.assigned_by_id = t.created_by)
  AND NOT EXISTS (SELECT 1 FROM task_assignments pa WHERE pa.task_id = t.id AND pa.user_id <> t.created_by)
  AND NOT EXISTS (SELECT 1 FROM task_departments pd WHERE pd.task_id = t.id)
  AND NOT EXISTS (SELECT 1 FROM task_watchers pw WHERE pw.task_id = t.id AND pw.user_id <> t.created_by)
)`;

function involves(userIds: string[]): Prisma.Sql {
  const ids = textArray(userIds);
  return sql`(t.created_by = ANY(${ids}) OR t.owner_id = ANY(${ids}) OR t.primary_assignee_id = ANY(${ids})
    OR t.assigned_by_id = ANY(${ids})
    OR EXISTS (SELECT 1 FROM task_assignments ta WHERE ta.task_id = t.id AND (ta.user_id = ANY(${ids}) OR ta.assigned_by = ANY(${ids}))))`;
}

@Injectable()
export class ReportScopeService {
  constructor(
    private readonly db: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly projectAccess: ProjectAccessService,
    private readonly projectClients: ProjectClientsService,
    @Optional() private readonly entitlements?: EntitlementsService,
  ) { }

  /** Throws when the person has no reporting access at all. Nothing here comes from the request body. */
  async actor(workspaceId: string, userId: string): Promise<ReportActor> {
    const denied = (): ForbiddenException =>
      new ForbiddenException({
        code: 'REPORT_ACCESS_DENIED',
        message: 'You do not have access to reports in this workspace.',
      });
    const [ws, user] = await Promise.all([
      this.db.workspace.findUnique({
        where: { id: workspaceId },
        select: {
          id: true,
          name: true,
          brandName: true,
          timezone: true,
          type: true,
          ownerId: true,
          status: true,
        },
      }),
      this.db.user.findUnique({
        where: { id: userId },
        select: { accountType: true, status: true },
      }),
    ]);
    if (!ws || !user || user.status !== 'ACTIVE' || ws.status === 'DELETED') throw denied();

    const base = {
      userId,
      workspaceId,
      workspaceName: ws.name,
      workspaceLabel: ws.brandName || ws.name,
      timezone: ws.timezone || 'UTC',
      isPersonalWorkspace: ws.type === 'PERSONAL',
    };
    const member =
      ws.ownerId === userId
        ? true
        : await this.db.workspaceMembership.findFirst({
          where: {
            workspaceId,
            userId,
            status: 'ACTIVE',
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          },
          select: { id: true },
        });
    if (!member) {
      const client = await this.clientActor(base);
      if (client) return client;
      throw denied();
    }

    // `can` is never cached, so a revoked permission or membership counts immediately
    const [view, read, own, create] = await Promise.all(
      [
        PermissionKey.REPORTS_VIEW,
        PermissionKey.REPORT_READ,
        PermissionKey.REPORTS_VIEW_OWN,
        PermissionKey.REPORTS_CREATE,
      ].map((p) => this.authz.can(userId, p, { workspaceId })),
    );
    if (!view && !read && !own) {
      await this.entitlements?.explain(workspaceId, PermissionKey.REPORTS_VIEW);
      throw denied();
    }
    const matrix = await this.authz.resolveEffectivePermissionMatrix(userId, workspaceId);
    const permissions = new Set(
      Object.entries(matrix.permissions)
        .filter(([, e]) => e.granted)
        .map(([k]) => k),
    );
    const scopeOf = (key: PermissionKey): PermissionScope => {
      const e = matrix.permissions[key];
      return e?.granted ? e.scope : PermissionScope.NO_ACCESS;
    };
    const isOwner = ws.ownerId === userId;
    const viewScope = isOwner
      ? PermissionScope.ALL
      : view
        ? scopeOf(PermissionKey.REPORTS_VIEW)
        : read
          ? scopeOf(PermissionKey.REPORT_READ)
          : PermissionScope.OWN;
    const effectiveView = viewScope === PermissionScope.NO_ACCESS ? PermissionScope.OWN : viewScope;

    const [structure, projects] = await Promise.all([this.structure(base), this.projects(base)]);
    const role = await this.db.workspaceMembership.findFirst({
      where: { workspaceId, userId, status: 'ACTIVE' },
      select: { roleId: true, role: { select: { key: true } } },
    });
    return {
      ...base,
      audience: 'INTERNAL',
      viewScope: effectiveView,
      createScope: create || isOwner ? effectiveView : PermissionScope.OWN,
      taskScope: scopeOf(PermissionKey.TASK_READ),
      timeScope: scopeOf(PermissionKey.TIME_TRACKING_READ),
      roleId: role?.roleId ?? null,
      roleKey: role?.role.key ?? matrix.role?.key ?? null,
      permissions,
      ...structure,
      ...projects,
      clientAccess: [],
    };
  }

  private async structure(base: { userId: string; workspaceId: string }) {
    const { userId, workspaceId } = base;
    const [departments, reportSubtree, ledTeam] = await Promise.all([
      // Recursive, because managing a department covers the departments under it
      this.db.$queryRaw<Array<{ id: string }>>`
        WITH RECURSIVE mine AS (
          SELECT d.id FROM departments d
          WHERE d.workspace_id = ${workspaceId} AND d.deleted_at IS NULL
            AND (d.manager_id = ${userId}
              OR EXISTS (SELECT 1 FROM department_members m WHERE m.department_id = d.id AND m.user_id = ${userId}
                AND m.department_role IN ('HEAD','MANAGER','LEAD')))
          UNION
          SELECT c.id FROM departments c JOIN mine ON c.parent_department_id = mine.id
          WHERE c.workspace_id = ${workspaceId} AND c.deleted_at IS NULL
        )
        SELECT id FROM mine
        UNION
        SELECT d.id FROM department_members m JOIN departments d ON d.id = m.department_id
        WHERE m.user_id = ${userId} AND d.workspace_id = ${workspaceId} AND d.deleted_at IS NULL`,
      resolvePrimaryReportSubtreeUserIds(this.db, workspaceId, userId),
      resolveLedWorkspaceTeamMemberIds(this.db, workspaceId, userId),
    ]);
    return {
      departmentIds: departments.map((d) => d.id),
      managedUserIds: Array.from(new Set([...reportSubtree.allSubtreeUserIds, ...ledTeam.memberUserIds])),
    };
  }

  private async projects(base: { userId: string; workspaceId: string }) {
    const { userId, workspaceId } = base;
    const [all, rows, memberships] = await Promise.all([
      this.projectAccess.getAccessibleProjectIds(userId, workspaceId, { includeArchived: true }),
      this.db.project.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          OR: [{ visibility: 'PRIVATE' }, { status: 'ARCHIVED' }],
        },
        select: {
          id: true,
          visibility: true,
          status: true,
          ownerId: true,
          createdBy: true,
          members: { where: { userId }, select: { id: true } },
        },
      }),
      this.db.projectMember.findMany({
        where: { workspaceId, userId },
        select: { projectId: true },
      }),
    ]);
    // Being the workspace owner is not explicit access to somebody's private project
    const closed = new Set(
      rows
        .filter(
          (p) =>
            p.visibility === 'PRIVATE' &&
            p.ownerId !== userId &&
            p.createdBy !== userId &&
            !p.members.length,
        )
        .map((p) => p.id),
    );
    const archived = new Set(rows.filter((p) => p.status === 'ARCHIVED').map((p) => p.id));
    const projectIds = all.filter((id) => !closed.has(id));
    const allowed = new Set(projectIds);
    const owned = await this.db.project.findMany({
      where: { workspaceId, deletedAt: null, ownerId: userId },
      select: { id: true },
    });
    return {
      projectIds,
      inheritedHiddenTaskIds: await resolveInheritedHiddenTaskIds({ prisma: this.db }, workspaceId, projectIds),
      activeProjectIds: projectIds.filter((id) => !archived.has(id)),
      memberProjectIds: Array.from(
        new Set([...memberships.map((m) => m.projectId), ...owned.map((o) => o.id)]),
      ).filter((id) => allowed.has(id)),
    };
  }

  /** External clients report on the shared tasks of their own projects, and on nothing else. */
  private async clientActor(
    base: Pick<
      ReportActor,
      | 'userId'
      | 'workspaceId'
      | 'workspaceName'
      | 'workspaceLabel'
      | 'timezone'
      | 'isPersonalWorkspace'
    >,
  ): Promise<ReportActor | null> {
    const links = await this.db.projectClient.findMany({
      where: {
        workspaceId: base.workspaceId,
        userId: base.userId,
        status: 'ACTIVE',
        client: { status: 'ACTIVE', deletedAt: null },
        project: { deletedAt: null, clientPortalEnabled: true, status: { not: 'ARCHIVED' } },
      },
      select: { projectId: true, clientId: true, projectRole: true, permissionsJson: true },
    });
    const allowed = links.filter((l) => {
      try {
        const p: ClientPermissionsMap = this.projectClients.mergeClientPermissions(
          l.permissionsJson,
          l.projectRole,
        );
        return p.viewSharedTasks === true;
      } catch {
        return false; // Unreadable permissions grant nothing
      }
    });
    if (!allowed.length) return null;
    const e = await this.entitlements?.forWorkspace(base.workspaceId);
    if (e && !this.entitlements!.allowsPermission(e, PermissionKey.REPORTS_VIEW_OWN)) return null;
    const projectIds = Array.from(new Set(allowed.map((l) => l.projectId)));
    return {
      ...base,
      audience: 'CLIENT',
      viewScope: PermissionScope.SELECTED_PROJECTS,
      createScope: PermissionScope.SELECTED_PROJECTS,
      taskScope: PermissionScope.SELECTED_PROJECTS,
      timeScope: PermissionScope.NO_ACCESS,
      roleId: null,
      roleKey: null,
      permissions: new Set<string>([
        PermissionKey.REPORTS_VIEW_OWN,
        PermissionKey.REPORTS_EXPORT_CSV,
        PermissionKey.REPORTS_EXPORT_XLSX,
        PermissionKey.REPORTS_EXPORT_PDF,
        PermissionKey.REPORTS_RENAME,
        PermissionKey.REPORTS_REGENERATE,
        PermissionKey.REPORTS_CANCEL,
        PermissionKey.REPORTS_RETRY,
        PermissionKey.REPORTS_ARCHIVE,
        PermissionKey.REPORTS_DELETE,
      ]),
      departmentIds: [],
      managedUserIds: [],
      projectIds,
      inheritedHiddenTaskIds: [],
      activeProjectIds: projectIds,
      memberProjectIds: projectIds,
      clientAccess: allowed.map((l) => ({ projectId: l.projectId, clientId: l.clientId })),
    };
  }

  private scopeCondition(a: ReportActor, scope: PermissionScope): Prisma.Sql {
    switch (scope) {
      case PermissionScope.ALL:
        return ALL;
      case PermissionScope.NO_ACCESS:
        return NONE;
      case PermissionScope.SELECTED_PROJECTS:
        return or([
          sql`t.project_id = ANY(${textArray(a.memberProjectIds)})`,
          involves([a.userId]),
        ]);
      case PermissionScope.DEPARTMENT:
      case PermissionScope.TEAM:
        return or([
          involves([a.userId, ...a.managedUserIds]),
          sql`t.department_id = ANY(${textArray(a.departmentIds)})`,
          sql`EXISTS (SELECT 1 FROM task_departments td WHERE td.task_id = t.id AND td.department_id = ANY(${textArray(a.departmentIds)}))`,
          sql`EXISTS (SELECT 1 FROM projects mp WHERE mp.id = t.project_id AND mp.owner_id = ${a.userId})`,
          sql`EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = t.project_id AND pm.user_id = ${a.userId} AND pm.role IN ('OWNER','MANAGER'))`,
        ]);
      case PermissionScope.ASSIGNED:
        return or([
          involves([a.userId]),
          sql`EXISTS (SELECT 1 FROM task_watchers w WHERE w.task_id = t.id AND w.user_id = ${a.userId})`,
        ]);
      default:
        return involves([a.userId]);
    }
  }

  /**
   * The single answer to "may this person see this task in a report". Preview, generation, sharing, opening and
   * downloading all use it.
   */
  taskPredicate(a: ReportActor, o: PredicateOptions): Prisma.Sql {
    const parts: Prisma.Sql[] = [sql`t.workspace_id = ${a.workspaceId}`];
    if (!o.historical) parts.push(sql`t.deleted_at IS NULL`);
    if (a.audience === 'CLIENT') {
      parts.push(
        or(
          a.clientAccess.map(
            (c) => sql`(t.project_id = ${c.projectId} AND (t.visibility = 'CLIENT_VISIBLE'
              OR (t.visibility = 'SELECTED_CLIENTS' AND position(${`"${c.clientId}"`} in COALESCE(t.visible_client_ids, '')) > 0)))`,
          ),
        ),
      );
      return and(parts);
    }
    parts.push(sql`(t.project_id IS NULL OR t.project_id = ANY(${textArray(a.projectIds)}))`);
    if (a.inheritedHiddenTaskIds.length) {
      parts.push(sql`NOT (t.id = ANY(${textArray(a.inheritedHiddenTaskIds)}))`);
    }
    parts.push(this.scopeCondition(a, a.taskScope));
    if (o.scope !== a.taskScope) {
      parts.push(this.scopeCondition(a, o.scope));
    }
    parts.push(
      o.includePrivate || a.isPersonalWorkspace
        ? sql`(t.created_by = ${a.userId} OR NOT ${PRIVATE_TASK})`
        : sql`NOT ${PRIVATE_TASK}`,
    );
    return and(parts);
  }

  /** For the live analytics: projects within reach, and other people's private tasks, which must never be read. */
  async boundary(
    workspaceId: string,
    userId: string,
  ): Promise<{ projectIds: Set<string>; hiddenTaskIds: Set<string> }> {
    const [p, hidden] = await Promise.all([
      this.projects({ workspaceId, userId }),
      this.db.$queryRaw<Array<{ id: string }>>`
        SELECT t.id FROM tasks t WHERE t.workspace_id = ${workspaceId} AND t.created_by <> ${userId} AND ${PRIVATE_TASK}`,
    ]);
    return {
      projectIds: new Set(p.projectIds),
      hiddenTaskIds: new Set([...hidden.map((h) => h.id), ...p.inheritedHiddenTaskIds]),
    };
  }

  ownTimeOnly(a: ReportActor): boolean {
    return (
      a.timeScope === PermissionScope.OWN ||
      a.timeScope === PermissionScope.ASSIGNED ||
      a.timeScope === PermissionScope.NO_ACCESS
    );
  }

  /** TRUE for snapshot row `r` when the person may see what it is about. */
  rowPredicate(a: ReportActor): Prisma.Sql {
    const task = this.taskPredicate(a, {
      scope: a.viewScope,
      includePrivate: true,
      historical: true,
    });
    const subject =
      a.audience === 'CLIENT' || this.ownTimeOnly(a)
        ? sql`(r.subject_user_id IS NULL OR r.subject_user_id = ${a.userId})`
        : ALL;
    const taskless =
      a.audience === 'INTERNAL' && a.viewScope === PermissionScope.ALL
        ? sql`(r.project_id IS NULL OR r.project_id = ANY(${textArray(a.projectIds)}))`
        : sql`r.subject_user_id = ${a.userId}`;
    return sql`(CASE WHEN r.task_id IS NULL THEN ${taskless}
      ELSE (${subject} AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = r.task_id AND ${task})) END)`;
  }

  /** A creator keeps a report only while their access is at least as wide as when it was generated. */
  scopeAtLeast(current: PermissionScope, required: string): boolean {
    return (
      (PERMISSION_SCOPE_RANK[current] ?? 0) >=
      (PERMISSION_SCOPE_RANK[required as PermissionScope] ?? 99)
    );
  }

  /** People this person may pick in the member filter. */
  async selectableMembers(a: ReportActor, includeFormer: boolean) {
    if (a.audience === 'CLIENT') return [];
    const wide = a.createScope === PermissionScope.ALL;
    const narrow =
      a.createScope === PermissionScope.OWN || a.createScope === PermissionScope.ASSIGNED;
    const canPick = a.permissions.has(PermissionKey.REPORTS_VIEW_EMPLOYEE) && !narrow;
    const limit = canPick
      ? wide
        ? ALL
        : or([
          sql`m.user_id = ${a.userId}`,
          sql`m.user_id = ANY(${textArray(a.managedUserIds)})`,
          sql`EXISTS (SELECT 1 FROM department_members dm WHERE dm.user_id = m.user_id AND dm.department_id = ANY(${textArray(a.departmentIds)}))`,
          sql`EXISTS (SELECT 1 FROM project_members pm WHERE pm.user_id = m.user_id AND pm.project_id = ANY(${textArray(
            a.createScope === PermissionScope.SELECTED_PROJECTS ? a.memberProjectIds : [],
          )}))`,
        ])
      : sql`m.user_id = ${a.userId}`;
    const former = includeFormer && a.permissions.has(PermissionKey.EMPLOYEES_VIEW) && canPick;
    return this.db.$queryRaw<
      Array<{
        id: string;
        name: string | null;
        avatarUrl: string | null;
        employeeCode: string | null;
        role: string;
        department: string | null;
        status: string;
      }>
    >`SELECT m.user_id AS id, u.display_name AS name, u.avatar_url AS "avatarUrl",
        ${a.permissions.has(PermissionKey.EMPLOYEES_VIEW) ? sql`COALESCE(e.employee_code, m.employee_code)` : sql`NULL::text`} AS "employeeCode",
        ro.name AS role, d.name AS department, m.status
      FROM workspace_memberships m
      JOIN users u ON u.id = m.user_id
      JOIN roles ro ON ro.id = m.role_id
      LEFT JOIN employees e ON e.workspace_id = m.workspace_id AND e.user_id = m.user_id AND e.deleted_at IS NULL
      LEFT JOIN departments d ON d.id = COALESCE(e.department_id, m.department_id) AND d.workspace_id = m.workspace_id
      WHERE m.workspace_id = ${a.workspaceId} AND u.account_type <> 'EXTERNAL_CLIENT'
        AND ${former ? sql`m.status IN ('ACTIVE','SUSPENDED','DEACTIVATED','REMOVED','EXPIRED')` : sql`m.status = 'ACTIVE'`}
        AND ${limit}
      ORDER BY (m.status = 'ACTIVE') DESC, u.display_name NULLS LAST LIMIT 1000`;
  }
}
