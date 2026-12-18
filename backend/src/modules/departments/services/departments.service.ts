import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Optional,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { OutboxService } from '../../events/services/outbox.service';
import {
  CreateDepartmentDto,
  UpdateDepartmentDto,
  AddDepartmentMemberDto,
  UpdateDepartmentMemberRoleDto,
  AssignDepartmentManagerDto,
  DepartmentQueryDto,
} from '../dto/department.dto';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { Prisma } from '@prisma/client';
import {
  MAX_HIERARCHY_DEPTH,
  acquireHierarchyLock,
} from '../../hr/hierarchy-graph.helper';
import {
  TASK_READ_PARENT_SELECT,
  isTaskEligibleForReadScope,
  readableTaskWhere,
  resolveTaskReadContext,
} from '../../tasks/services/task-read-policy.helper';

/** Relations needed by the canonical task read predicate plus the department task surface fields. */
const DEPARTMENT_TASK_INCLUDE = {
  status: true,
  project: { select: { id: true, name: true, identifierPrefix: true } },
  taskList: { select: { id: true, name: true } },
  assignments: {
    include: { user: { select: { id: true, displayName: true, avatarUrl: true } } },
  },
  watchers: { select: { userId: true } },
  departments: { select: { departmentId: true } },
  parentTask: { select: TASK_READ_PARENT_SELECT },
} satisfies Prisma.TaskInclude;

@Injectable()
export class DepartmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional()
    @Inject(forwardRef(() => ProjectAccessService))
    private readonly projectAccess?: ProjectAccessService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly outboxService?: OutboxService,
  ) {}

  /**
   * Helper to verify cycle and calculate nesting depth for departments (cycle-safe, bounded by MAX_HIERARCHY_DEPTH).
   */
  private async calculateDepthAndVerifyNoCycle(
    departmentId: string | null,
    targetParentId: string | null,
    db: any = this.prisma,
  ): Promise<number> {
    if (!targetParentId) return 1;

    if (departmentId && departmentId === targetParentId) {
      throw new BadRequestException({
        code: 'DEPARTMENT_CYCLE_DETECTED',
        message: 'A department cannot be its own parent.',
      });
    }

    let depth = 1;
    let currId: string | null = targetParentId;
    const seen = new Set<string>(departmentId ? [departmentId] : []);

    while (currId) {
      depth++;
      if (seen.has(currId) || (departmentId && currId === departmentId)) {
        throw new BadRequestException({
          code: 'DEPARTMENT_CYCLE_DETECTED',
          message: 'Circular department hierarchy detected.',
        });
      }
      if (depth > MAX_HIERARCHY_DEPTH) {
        throw new BadRequestException({
          code: 'DEPARTMENT_MAX_DEPTH_EXCEEDED',
          message: `Department hierarchy nesting cannot exceed ${MAX_HIERARCHY_DEPTH} levels.`,
        });
      }
      seen.add(currId);

      const parent: { parentDepartmentId: string | null } | null =
        await db.department.findUnique({
          where: { id: currId },
          select: { parentDepartmentId: true },
        });

      currId = parent ? parent.parentDepartmentId : null;
    }

    return depth;
  }

  /**
   * Generates a unique department code if none is provided.
   */
  private generateDepartmentCode(name: string): string {
    const cleaned = name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    return cleaned.length >= 2 ? cleaned.substring(0, 4) : 'DEPT';
  }

  /**
   * Creates a new department.
   */
  /** The department's manager holds the head position; approvals resolve from there. */
  private async syncHead(tx: any, workspaceId: string, departmentId: string, previous: string | null | undefined, next: string | null, role = 'HEAD', actorId?: string) {
    if (!tx.departmentRoleAssignment) return;
    if (previous && previous !== next) {
      await tx.departmentRoleAssignment.deleteMany({ where: { departmentId, userId: previous, role: { in: ['HEAD', 'MANAGER'] } } });
      await tx.departmentMember.updateMany({ where: { departmentId, userId: previous }, data: { departmentRole: 'MEMBER' } });
    }
    if (next)
      await tx.departmentRoleAssignment.upsert({
        where: { departmentId_userId_role: { departmentId, userId: next, role } },
        create: { workspaceId, departmentId, userId: next, role, assignedById: actorId },
        update: {},
      });
  }

  async createDepartment(userId: string, workspaceId: string, dto: CreateDepartmentDto) {
    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_CREATE, {
      workspaceId,
    });

    try {
      const workspace = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { id: true, organizationId: true, deletedAt: true },
      });

      if (!workspace || workspace.deletedAt) {
        throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
      }

    // Prevent duplicate department name in same workspace
    const existing = await this.prisma.department.findFirst({
      where: {
        workspaceId,
        name: { equals: dto.name.trim(), mode: 'insensitive' },
        deletedAt: null,
      },
    });

    if (existing) {
      throw new BadRequestException({
        code: 'DEPARTMENT_NAME_EXISTS',
        message: `Department with name "${dto.name}" already exists in this workspace.`,
      });
    }

    if (dto.parentDepartmentId) {
      const parent = await this.prisma.department.findUnique({
        where: { id: dto.parentDepartmentId },
        select: { id: true, workspaceId: true, status: true, deletedAt: true },
      });

      if (!parent || parent.deletedAt || parent.workspaceId !== workspaceId) {
        throw new BadRequestException({
          code: 'INVALID_PARENT_DEPARTMENT',
          message: 'Parent department not found or belongs to another workspace.',
        });
      }
      if (parent.status && parent.status !== 'ACTIVE') {
        throw new BadRequestException({
          code: 'DEPARTMENT_NOT_ACTIVE',
          message: 'Archived or inactive departments cannot be used as a parent department.',
        });
      }

      await this.calculateDepthAndVerifyNoCycle(null, dto.parentDepartmentId);
    }

    if (dto.managerId) {
      const isMember = await this.prisma.workspaceMembership.count({
        where: { workspaceId, userId: dto.managerId, status: 'ACTIVE' },
      });
      if (!isMember) {
        throw new BadRequestException({
          code: 'INVALID_MANAGER',
          message: 'Designated manager is not an active member of this workspace.',
        });
      }
    }

    const code = dto.code ? dto.code.trim().toUpperCase() : this.generateDepartmentCode(dto.name);

    const department = await this.prisma.$transaction(async (tx) => {
      const created = await tx.department.create({
        data: {
          workspaceId,
          organizationId: workspace.organizationId,
          name: dto.name.trim(),
          code,
          description: dto.description,
          icon: dto.icon || 'Building2',
          color: dto.color || '#4f46e5',
          parentDepartmentId: dto.parentDepartmentId || null,
          managerId: dto.managerId || null,
          status: dto.status || 'ACTIVE',
          createdBy: userId,
        },
      });

      // If manager specified, add as department member with role HEAD
      await this.syncHead(tx, workspaceId, created.id, null, dto.managerId || null, 'HEAD', userId);
      if (dto.managerId) {
        await tx.departmentMember.create({
          data: {
            departmentId: created.id,
            userId: dto.managerId,
            departmentRole: 'HEAD',
            addedBy: userId,
          },
        });
      }

      // If additional members specified, add them
      if (dto.memberIds && dto.memberIds.length > 0) {
        const uniqueMemberIds = Array.from(new Set(dto.memberIds)).filter(
          (mId) => mId !== dto.managerId,
        );
        for (const memberId of uniqueMemberIds) {
          await tx.departmentMember.create({
            data: {
              departmentId: created.id,
              userId: memberId,
              departmentRole: 'MEMBER',
              addedBy: userId,
            },
          });
        }
      }

      await tx.departmentActivity.create({
        data: {
          workspaceId,
          departmentId: created.id,
          actorId: userId,
          activityType: 'department.created',
          metadata: JSON.stringify({ name: created.name, code: created.code }),
        },
      });

      return created;
    });

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'department.created',
      resourceType: 'department',
      resourceId: department.id,
      metadata: { name: department.name, code: department.code },
    });

    const createdAffected = Array.from(
      new Set([dto.managerId, ...(dto.memberIds || [])].filter(Boolean) as string[]),
    );
    for (const uid of createdAffected) {
      await this.authz.invalidateAndNotify?.(workspaceId, uid, userId, 'DEPARTMENT_UPDATED', true);
    }

    return department;
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.warnFallback('createDepartment');
        const code = dto.code ? dto.code.trim().toUpperCase() : this.generateDepartmentCode(dto.name);
        const now = new Date();
        const created = {
          id: this.devStore.nextId('dept'),
          workspaceId,
          name: dto.name.trim(),
          code,
          description: dto.description || null,
          icon: dto.icon || 'Building2',
          color: dto.color || '#4f46e5',
          parentDepartmentId: dto.parentDepartmentId || null,
          managerId: dto.managerId || null,
          status: dto.status || 'ACTIVE',
          createdBy: userId,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        this.devStore.departments.set(created.id, created);
        const memList: any[] = [];
        if (dto.managerId) {
          memList.push({
            id: this.devStore.nextId('dmem'),
            departmentId: created.id,
            userId: dto.managerId,
            departmentRole: 'HEAD',
            joinedAt: now,
          });
        }
        for (const mId of dto.memberIds || []) {
          if (mId !== dto.managerId) {
            memList.push({
              id: this.devStore.nextId('dmem'),
              departmentId: created.id,
              userId: mId,
              departmentRole: 'MEMBER',
              joinedAt: now,
            });
          }
        }
        this.devStore.departmentMembers.set(created.id, memList);
        return created;
      }
      throw err;
    }
  }

  /**
   * Summary statistics for the Departments page header.
   */
  async getSummaryStats(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_VIEW, { workspaceId });

    try {
      const [totalDepartments, activeDepartments, departmentMemberships, totalWorkspaceMembers] =
        await Promise.all([
          this.prisma.department.count({ where: { workspaceId, deletedAt: null } }),
          this.prisma.department.count({ where: { workspaceId, status: 'ACTIVE', deletedAt: null } }),
          this.prisma.departmentMember.findMany({
            where: { department: { workspaceId, deletedAt: null } },
            select: { userId: true },
          }),
          this.prisma.workspaceMembership.count({
            where: { workspaceId, status: 'ACTIVE' },
          }),
        ]);

      const uniqueDepartmentMemberIds = new Set(departmentMemberships.map((m) => m.userId));
      const totalMembers = uniqueDepartmentMemberIds.size;
      const unassignedEmployees = Math.max(0, totalWorkspaceMembers - totalMembers);

      return {
        totalDepartments,
        activeDepartments,
        totalMembers,
        unassignedEmployees,
      };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const depts = Array.from(this.devStore.departments.values()).filter(
          (d) => d.workspaceId === workspaceId && !d.deletedAt,
        );
        const uniqueUsers = new Set<string>();
        for (const d of depts) {
          for (const dm of this.devStore.departmentMembers.get(d.id) || []) {
            uniqueUsers.add(dm.userId);
          }
        }
        const totalWsMembers = this.devStore.getWorkspaceMembers(workspaceId).length;
        return {
          totalDepartments: depts.length,
          activeDepartments: depts.filter((d) => d.status === 'ACTIVE').length,
          totalMembers: uniqueUsers.size,
          unassignedEmployees: Math.max(0, totalWsMembers - uniqueUsers.size),
        };
      }
      throw err;
    }
  }

  /**
   * Lists departments in workspace with statistics, member avatars, and search filters.
   */
  async listDepartments(userId: string, workspaceId: string, dto: DepartmentQueryDto) {
    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_VIEW, { workspaceId });

    try {
      const where: Prisma.DepartmentWhereInput = {
        workspaceId,
        deletedAt: null,
      };

    if (dto.status) {
      where.status = dto.status;
    }

    if (dto.search && dto.search.trim().length > 0) {
      const q = dto.search.trim();
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { code: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [departments, total] = await Promise.all([
      this.prisma.department.findMany({
        where,
        include: {
          manager: {
            select: { id: true, displayName: true, email: true, phoneNumber: true, avatarUrl: true },
          },
          parentDepartment: { select: { id: true, name: true, code: true } },
          members: {
            take: 5,
            include: {
              user: { select: { id: true, displayName: true, avatarUrl: true } },
            },
          },
          _count: { select: { members: true } },
        },
        orderBy: [{ createdAt: 'asc' }],
        take: dto.limit || 50,
        skip: dto.offset || 0,
      }),
      this.prisma.department.count({ where }),
    ]);

    const stats = await this.readableTaskStats(userId, workspaceId, departments.map((d) => d.id));
    const departmentCards = departments.map((dept) => {
        return {
          id: dept.id,
          name: dept.name,
          code: dept.code,
          description: dept.description,
          icon: dept.icon,
          color: dept.color,
          status: dept.status,
          parentDepartment: dept.parentDepartment,
          manager: dept.manager,
          memberAvatars: dept.members.map((m) => m.user),
          totalMembers: dept._count.members,
          taskStats: stats(dept.id),
          createdAt: dept.createdAt,
          updatedAt: dept.updatedAt,
        };
      });

    return {
      data: departmentCards,
      meta: {
        total,
        limit: dto.limit || 50,
        offset: dto.offset || 0,
      },
    };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.warnFallback('listDepartments');
        const depts = Array.from(this.devStore.departments.values()).filter(
          (d) => d.workspaceId === workspaceId && !d.deletedAt && (!dto.status || d.status === dto.status),
        );
        const q = dto.search?.trim().toLowerCase();
        const filtered = q
          ? depts.filter((d) => d.name.toLowerCase().includes(q) || d.code?.toLowerCase().includes(q))
          : depts;
        const wsMembers = this.devStore.getWorkspaceMembers(workspaceId);
        const cards = filtered.map((d) => {
          const dm = this.devStore!.departmentMembers.get(d.id) || [];
          const mgr = wsMembers.find((m) => m.userId === d.managerId)?.user || null;
          return {
            ...d,
            manager: mgr,
            parentDepartment: null,
            memberAvatars: dm.map((x) => wsMembers.find((m) => m.userId === x.userId)?.user).filter(Boolean),
            totalMembers: dm.length,
            taskStats: { totalTasks: 0, pendingTasks: 0, completedTasks: 0, overdueTasks: 0, progressPercentage: 0 },
          };
        });
        return {
          data: cards,
          meta: { total: cards.length, limit: dto.limit || 50, offset: dto.offset || 0 },
        };
      }
      throw err;
    }
  }

  /**
   * Retrieves single department details with tabs data.
   */
  async getDepartment(userId: string, departmentId: string) {
    const devDept = this.devStore?.departments.get(departmentId);
    if (devDept && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_VIEW, {
        workspaceId: devDept.workspaceId,
      });
      const wsMembers = this.devStore.getWorkspaceMembers(devDept.workspaceId);
      const dm = this.devStore.departmentMembers.get(departmentId) || [];
      return {
        ...devDept,
        manager: wsMembers.find((m) => m.userId === devDept.managerId)?.user || null,
        parentDepartment: null,
        childDepartments: [],
        _count: { members: dm.length, tasks: 0 },
        taskStats: { totalTasks: 0, pendingTasks: 0, completedTasks: 0, overdueTasks: 0, progressPercentage: 0 },
      };
    }

    const department = await this.prisma.department.findUnique({
      where: { id: departmentId },
      include: {
        manager: {
          select: { id: true, displayName: true, email: true, phoneNumber: true, avatarUrl: true },
        },
        parentDepartment: { select: { id: true, name: true, code: true, icon: true, color: true } },
        childDepartments: {
          where: { deletedAt: null },
          select: { id: true, name: true, code: true, status: true, icon: true, color: true },
        },
        _count: { select: { members: true } },
      },
    });

    if (!department || department.deletedAt) {
      throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_VIEW, {
      workspaceId: department.workspaceId,
    });

    const taskStats = (await this.readableTaskStats(userId, department.workspaceId, [departmentId]))(departmentId);
    return {
      ...department,
      _count: { ...department._count, tasks: taskStats.totalTasks },
      taskStats,
    };
  }

  /**
   * PHX-003: the counters of department cards, over the tasks the reader may see. Three grouped counts cover any
   * number of departments. Without project access nothing can be judged visible, so everything is zero.
   */
  private async readableTaskStats(userId: string, workspaceId: string, departmentIds: string[]) {
    const byDepartment = async (where: Prisma.TaskWhereInput) => {
      const rows = await this.prisma.task.groupBy({
        by: ['departmentId'],
        where: { ...where, workspaceId, departmentId: { in: departmentIds }, deletedAt: null },
        _count: { _all: true },
      });
      return new Map(rows.map((r) => [r.departmentId, r._count._all]));
    };
    const readable = departmentIds.length ? await this.readableWhere(userId, workspaceId) : null;
    const [total, completed, overdue] = readable
      ? await Promise.all([
          byDepartment({ AND: [readable] }),
          byDepartment({ AND: [readable], status: { category: 'DONE' } }),
          byDepartment({
            AND: [readable],
            dueDate: { lt: new Date() },
            status: { category: { notIn: ['DONE', 'CANCELLED'] } },
          }),
        ])
      : [new Map(), new Map(), new Map()];
    return (departmentId: string) => {
      const totalTasks = total.get(departmentId) ?? 0;
      const completedTasks = completed.get(departmentId) ?? 0;
      return {
        totalTasks,
        pendingTasks: Math.max(0, totalTasks - completedTasks),
        completedTasks,
        overdueTasks: overdue.get(departmentId) ?? 0,
        progressPercentage: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
      };
    };
  }

  /** The reader's task filter for this workspace; null when nothing may be shown. */
  private async readableWhere(userId: string, workspaceId: string): Promise<Prisma.TaskWhereInput | null> {
    if (!this.projectAccess) return null;
    const ctx = await resolveTaskReadContext(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      workspaceId,
    );
    return ctx.readScope === PermissionScope.NO_ACCESS ? null : readableTaskWhere(ctx, userId);
  }

  /**
   * Updates department details, parent, icon, color, or manager.
   */
  async updateDepartment(userId: string, departmentId: string, dto: UpdateDepartmentDto) {
    const dept = await this.prisma.department.findUnique({
      where: { id: departmentId },
    });

    if (!dept || dept.deletedAt) {
      throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_UPDATE, {
      workspaceId: dept.workspaceId,
    });

    if (dto.name && dto.name.trim() !== dept.name) {
      const existing = await this.prisma.department.findFirst({
        where: {
          workspaceId: dept.workspaceId,
          name: { equals: dto.name.trim(), mode: 'insensitive' },
          deletedAt: null,
          id: { not: departmentId },
        },
      });
      if (existing) {
        throw new BadRequestException({
          code: 'DEPARTMENT_NAME_EXISTS',
          message: `Department with name "${dto.name}" already exists in this workspace.`,
        });
      }
    }

    if (dto.parentDepartmentId) {
      const parent = await this.prisma.department.findUnique({
        where: { id: dto.parentDepartmentId },
        select: { id: true, workspaceId: true, status: true, deletedAt: true },
      });
      if (!parent || parent.deletedAt || parent.workspaceId !== dept.workspaceId) {
        throw new BadRequestException({
          code: 'INVALID_PARENT_DEPARTMENT',
          message: 'Parent department not found or belongs to another workspace.',
        });
      }
      if (parent.status && parent.status !== 'ACTIVE') {
        throw new BadRequestException({
          code: 'DEPARTMENT_NOT_ACTIVE',
          message: 'Archived or inactive departments cannot be used as a parent department.',
        });
      }
      await this.calculateDepthAndVerifyNoCycle(departmentId, dto.parentDepartmentId);
    }

    if (dto.managerId) {
      const isMember = await this.prisma.workspaceMembership.count({
        where: { workspaceId: dept.workspaceId, userId: dto.managerId, status: 'ACTIVE' },
      });
      if (!isMember) {
        throw new BadRequestException({
          code: 'INVALID_MANAGER',
          message: 'Designated manager is not an active member of this workspace.',
        });
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await acquireHierarchyLock(tx, dept.workspaceId);
      if (dto.parentDepartmentId) {
        await this.calculateDepthAndVerifyNoCycle(departmentId, dto.parentDepartmentId, tx);
      }
      const res = await tx.department.update({
        where: { id: departmentId },
        data: {
          name: dto.name?.trim(),
          code: dto.code?.trim().toUpperCase(),
          description: dto.description,
          icon: dto.icon,
          color: dto.color,
          parentDepartmentId: dto.parentDepartmentId !== undefined ? dto.parentDepartmentId : undefined,
          managerId: dto.managerId !== undefined ? dto.managerId : undefined,
          status: dto.status,
          archivedAt: dto.status === 'ARCHIVED' ? new Date() : dto.status === 'ACTIVE' ? null : undefined,
        },
        include: {
          manager: { select: { id: true, displayName: true, avatarUrl: true } },
        },
      });

      if (dto.managerId !== undefined) await this.syncHead(tx, dept.workspaceId, departmentId, dept.managerId, dto.managerId || null, 'HEAD', userId);
      // If new manager assigned, ensure they are in department with role HEAD
      if (dto.managerId) {
        await tx.departmentMember.upsert({
          where: { departmentId_userId: { departmentId, userId: dto.managerId } },
          update: { departmentRole: 'HEAD' },
          create: {
            departmentId,
            userId: dto.managerId,
            departmentRole: 'HEAD',
            addedBy: userId,
          },
        });
      }

      await tx.departmentActivity.create({
        data: {
          workspaceId: dept.workspaceId,
          departmentId,
          actorId: userId,
          activityType: 'department.updated',
          metadata: JSON.stringify(dto),
        },
      });

      return res;
    });

    await this.audit.logEvent({
      userId,
      workspaceId: dept.workspaceId,
      action: 'department.updated',
      resourceType: 'department',
      resourceId: departmentId,
      metadata: { ...dto },
    });

    await this.authz.invalidateAndNotify?.(dept.workspaceId, undefined, userId, 'DEPARTMENT_UPDATED', true);

    if (dto.managerId !== undefined && dto.managerId !== dept.managerId && dto.managerId) {
      await this.outboxService
        ?.recordEvent({
          eventType: 'department.manager.changed',
          workspaceId: dept.workspaceId,
          actorId: userId,
          resourceType: 'department',
          resourceId: departmentId,
          resourceVersion: 1,
          data: {
            departmentId,
            departmentName: updated.name,
            managerId: dto.managerId,
            previousManagerId: dept.managerId || null,
            targetUserId: dto.managerId,
          },
        })
        ?.catch?.(() => null);
    }

    return updated;
  }

  /**
   * Archives a department.
   */
  async archiveDepartment(userId: string, departmentId: string) {
    const dept = await this.prisma.department.findUnique({
      where: { id: departmentId },
    });

    if (!dept || dept.deletedAt) {
      throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_ARCHIVE, {
      workspaceId: dept.workspaceId,
    });

    const updated = await this.prisma.department.update({
      where: { id: departmentId },
      data: { status: 'ARCHIVED', archivedAt: new Date() },
    });

    await this.prisma.departmentActivity.create({
      data: {
        workspaceId: dept.workspaceId,
        departmentId,
        actorId: userId,
        activityType: 'department.archived',
      },
    });

    await this.authz.invalidateAndNotify?.(dept.workspaceId, undefined, userId, 'DEPARTMENT_UPDATED', true);

    return updated;
  }

  /**
   * Restores an archived department.
   */
  async restoreDepartment(userId: string, departmentId: string) {
    const dept = await this.prisma.department.findUnique({
      where: { id: departmentId },
    });

    if (!dept || dept.deletedAt) {
      throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_ARCHIVE, {
      workspaceId: dept.workspaceId,
    });

    const updated = await this.prisma.department.update({
      where: { id: departmentId },
      data: { status: 'ACTIVE', archivedAt: null },
    });

    await this.prisma.departmentActivity.create({
      data: {
        workspaceId: dept.workspaceId,
        departmentId,
        actorId: userId,
        activityType: 'department.restored',
      },
    });

    await this.authz.invalidateAndNotify?.(dept.workspaceId, undefined, userId, 'DEPARTMENT_UPDATED', true);

    return updated;
  }

  /**
   * Deletes a department (soft deletion preserving tasks and employees).
   */
  async deleteDepartment(userId: string, departmentId: string) {
    const dept = await this.prisma.department.findUnique({
      where: { id: departmentId },
    });

    if (!dept || dept.deletedAt) {
      throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_DELETE, {
      workspaceId: dept.workspaceId,
    });

    // Disconnect child departments
    await this.prisma.department.updateMany({
      where: { parentDepartmentId: departmentId },
      data: { parentDepartmentId: null },
    });

    // Mark department deleted (tasks preserve departmentId or set null, employee accounts untouched)
    await this.prisma.department.update({
      where: { id: departmentId },
      data: { deletedAt: new Date(), status: 'INACTIVE' },
    });

    await this.audit.logEvent({
      userId,
      workspaceId: dept.workspaceId,
      action: 'department.deleted',
      resourceType: 'department',
      resourceId: departmentId,
    });

    await this.authz.invalidateAndNotify?.(dept.workspaceId, undefined, userId, 'DEPARTMENT_UPDATED', true);

    return { success: true, message: 'Department deleted successfully.' };
  }

  /**
   * Lists department members with roles and active workload.
   */
  async listMembers(userId: string, departmentId: string) {
    const devDept = this.devStore?.departments.get(departmentId);
    if (devDept && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_VIEW, {
        workspaceId: devDept.workspaceId,
      });
      const wsMembers = this.devStore.getWorkspaceMembers(devDept.workspaceId);
      const dm = this.devStore.departmentMembers.get(departmentId) || [];
      return dm
        .map((m) => {
          const wsM = wsMembers.find((w) => w.userId === m.userId);
          if (!wsM || wsM.status !== 'ACTIVE' || wsM.user?.accountType === 'CLIENT_EXTERNAL') return null;
          return { ...m, user: wsM.user, activeTasks: wsM.assignedTaskCount || 0 };
        })
        .filter(Boolean);
    }

    const dept = await this.prisma.department.findUnique({
      where: { id: departmentId },
    });

    if (!dept || dept.deletedAt) {
      throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_VIEW, {
      workspaceId: dept.workspaceId,
    });

    const members = await this.prisma.departmentMember.findMany({
      where: { departmentId },
      include: {
        user: {
          select: {
            id: true,
            displayName: true,
            email: true,
            phoneNumber: true,
            avatarUrl: true,
            status: true,
            deletedAt: true,
            accountType: true,
          },
        },
      },
      orderBy: [{ joinedAt: 'asc' }],
    });

    const activeWorkspaceMembers = await this.prisma.workspaceMembership.findMany({
      where: {
        workspaceId: dept.workspaceId,
        userId: { in: members.map((m) => m.userId) },
        status: 'ACTIVE',
      },
      select: { userId: true, designation: true, employeeCode: true },
    });
    const activeSet = new Map(activeWorkspaceMembers.map((m) => [m.userId, m]));

    // Exclude inactive/deleted/removed/external-client users
    const eligible = members.filter(
      (m: any) =>
        m.user &&
        !m.user.deletedAt &&
        (!m.user.status || m.user.status === 'ACTIVE') &&
        m.user.accountType !== 'CLIENT_EXTERNAL' &&
        (activeWorkspaceMembers.length === 0 ? true : activeSet.has(m.userId)),
    );

    // PHX-003: open work per person, over the tasks the reader may see
    const readable = eligible.length ? await this.readableWhere(userId, dept.workspaceId) : null;
    const open = readable
      ? await this.prisma.taskAssignment.groupBy({
          by: ['userId'],
          where: {
            userId: { in: eligible.map((m) => m.userId) },
            task: {
              workspaceId: dept.workspaceId,
              deletedAt: null,
              status: { category: { notIn: ['DONE', 'CANCELLED'] } },
              AND: [readable],
            },
          },
          _count: { _all: true },
        })
      : [];
    const openByUser = new Map(open.map((r) => [r.userId, r._count._all]));
    return eligible.map((m) => {
      const wsMeta = activeSet.get(m.userId);
      return {
        ...m,
        activeTasks: openByUser.get(m.userId) ?? 0,
        designation: wsMeta?.designation || null,
        employeeCode: wsMeta?.employeeCode || null,
      };
    });
  }

  /**
   * Adds an employee to a department.
   */
  async addMember(userId: string, departmentId: string, dto: AddDepartmentMemberDto) {
    const dept = await this.prisma.department.findUnique({
      where: { id: departmentId },
    });

    if (!dept || dept.deletedAt) {
      throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_MANAGE_MEMBERS, {
      workspaceId: dept.workspaceId,
    });

    const isWorkspaceMember = await this.prisma.workspaceMembership.count({
      where: { workspaceId: dept.workspaceId, userId: dto.userId, status: 'ACTIVE' },
    });

    if (!isWorkspaceMember) {
      throw new BadRequestException({
        code: 'USER_NOT_IN_WORKSPACE',
        message: 'User is not an active member of this workspace.',
      });
    }

    const existing = await this.prisma.departmentMember.findUnique({
      where: { departmentId_userId: { departmentId, userId: dto.userId } },
    });

    if (existing) {
      throw new BadRequestException({
        code: 'ALREADY_MEMBER',
        message: 'Employee is already a member of this department.',
      });
    }

    const member = await this.prisma.departmentMember.create({
      data: {
        departmentId,
        userId: dto.userId,
        departmentRole: dto.departmentRole || 'MEMBER',
        addedBy: userId,
      },
      include: {
        user: { select: { id: true, displayName: true, phoneNumber: true, avatarUrl: true } },
      },
    });

    await this.prisma.departmentActivity.create({
      data: {
        workspaceId: dept.workspaceId,
        departmentId,
        actorId: userId,
        activityType: 'member.added',
        metadata: JSON.stringify({ userId: dto.userId, role: member.departmentRole }),
      },
    });
    if (['HEAD', 'MANAGER'].includes(member.departmentRole)) await this.syncHead(this.prisma, dept.workspaceId, departmentId, null, dto.userId, member.departmentRole, userId);

    await this.audit.logEvent({
      userId,
      workspaceId: dept.workspaceId,
      action: 'department.member.added',
      resourceType: 'department',
      resourceId: departmentId,
      metadata: { targetUserId: dto.userId, role: member.departmentRole },
    });

    await this.projectAccess?.syncProjectsForDepartment(departmentId, userId);
    await this.authz.invalidateAndNotify?.(dept.workspaceId, undefined, userId, 'DEPARTMENT_UPDATED', true);

    await this.outboxService
      ?.recordEvent({
        eventType: 'department.member.added',
        workspaceId: dept.workspaceId,
        actorId: userId,
        resourceType: 'department',
        resourceId: departmentId,
        resourceVersion: 1,
        data: {
          departmentId,
          departmentName: dept.name,
          userId: dto.userId,
          targetUserId: dto.userId,
          role: member.departmentRole,
        },
      })
      ?.catch?.(() => null);

    return member;
  }

  /**
   * Removes an employee from a department.
   */
  async removeMember(userId: string, departmentId: string, targetUserId: string) {
    const dept = await this.prisma.department.findUnique({
      where: { id: departmentId },
    });

    if (!dept || dept.deletedAt) {
      throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_MANAGE_MEMBERS, {
      workspaceId: dept.workspaceId,
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.departmentMember.deleteMany({
        where: { departmentId, userId: targetUserId },
      });

      if (tx.departmentRoleAssignment) await tx.departmentRoleAssignment.deleteMany({ where: { departmentId, userId: targetUserId } });
      await (tx as any).workspaceMembership?.updateMany?.({
        where: { workspaceId: dept.workspaceId, userId: targetUserId, departmentId },
        data: { departmentId: null },
      });
      await (tx as any).employee?.updateMany?.({
        where: { workspaceId: dept.workspaceId, userId: targetUserId, departmentId },
        data: { departmentId: null },
      });
      // If removed member was manager, clear managerId
      if (dept.managerId === targetUserId) {
        await tx.department.update({
          where: { id: departmentId },
          data: { managerId: null },
        });
      }

      await tx.departmentActivity.create({
        data: {
          workspaceId: dept.workspaceId,
          departmentId,
          actorId: userId,
          activityType: 'member.removed',
          metadata: JSON.stringify({ userId: targetUserId }),
        },
      });
    });

    await this.projectAccess?.syncProjectsForDepartment(departmentId, userId);
    await this.authz.invalidateAndNotify?.(dept.workspaceId, undefined, userId, 'DEPARTMENT_UPDATED', true);

    return { success: true, message: 'Member removed from department.' };
  }

  /**
   * Updates department member role (Head, Manager, Member).
   */
  async updateMemberRole(
    userId: string,
    departmentId: string,
    targetUserId: string,
    dto: UpdateDepartmentMemberRoleDto,
  ) {
    const dept = await this.prisma.department.findUnique({
      where: { id: departmentId },
    });

    if (!dept || dept.deletedAt) {
      throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_MANAGE_MEMBERS, {
      workspaceId: dept.workspaceId,
    });

    const updated = await this.prisma.departmentMember.update({
      where: { departmentId_userId: { departmentId, userId: targetUserId } },
      data: { departmentRole: dto.departmentRole },
      include: {
        user: { select: { id: true, displayName: true, avatarUrl: true } },
      },
    });

    await this.prisma.departmentRoleAssignment?.deleteMany({ where: { departmentId, userId: targetUserId, role: { in: ['HEAD', 'MANAGER'] } } });
    if (['HEAD', 'MANAGER'].includes(dto.departmentRole)) await this.syncHead(this.prisma, dept.workspaceId, departmentId, null, targetUserId, dto.departmentRole, userId);

    await this.prisma.departmentActivity.create({
      data: {
        workspaceId: dept.workspaceId,
        departmentId,
        actorId: userId,
        activityType: 'member.role_updated',
        metadata: JSON.stringify({ userId: targetUserId, newRole: dto.departmentRole }),
      },
    });

    await this.authz.invalidateAndNotify?.(dept.workspaceId, undefined, userId, 'DEPARTMENT_UPDATED', true);

    return updated;
  }

  /**
   * Assigns department head / manager.
   */
  async assignManager(userId: string, departmentId: string, dto: AssignDepartmentManagerDto) {
    const dept = await this.prisma.department.findUnique({
      where: { id: departmentId },
    });

    if (!dept || dept.deletedAt) {
      throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_MANAGE_MANAGERS, {
      workspaceId: dept.workspaceId,
    });

    if (dto.managerId) {
      const isMember = await this.prisma.workspaceMembership.count({
        where: { workspaceId: dept.workspaceId, userId: dto.managerId, status: 'ACTIVE' },
      });
      if (!isMember) {
        throw new BadRequestException({
          code: 'INVALID_MANAGER',
          message: 'Target user is not an active member of this workspace.',
        });
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const res = await tx.department.update({
        where: { id: departmentId },
        data: { managerId: dto.managerId || null },
        include: {
          manager: { select: { id: true, displayName: true, avatarUrl: true } },
        },
      });

      await this.syncHead(tx, dept.workspaceId, departmentId, dept.managerId, dto.managerId || null, dto.departmentRole || 'HEAD', userId);
      if (dto.managerId) {
        await tx.departmentMember.upsert({
          where: { departmentId_userId: { departmentId, userId: dto.managerId } },
          update: { departmentRole: dto.departmentRole || 'HEAD' },
          create: {
            departmentId,
            userId: dto.managerId,
            departmentRole: dto.departmentRole || 'HEAD',
            addedBy: userId,
          },
        });
      }

      await tx.departmentActivity.create({
        data: {
          workspaceId: dept.workspaceId,
          departmentId,
          actorId: userId,
          activityType: 'manager.assigned',
          metadata: JSON.stringify({ managerId: dto.managerId }),
        },
      });

      return res;
    });

    await this.authz.invalidateAndNotify?.(dept.workspaceId, undefined, userId, 'DEPARTMENT_UPDATED', true);

    if (dto.managerId && dto.managerId !== dept.managerId) {
      await this.outboxService
        ?.recordEvent({
          eventType: 'department.manager.changed',
          workspaceId: dept.workspaceId,
          actorId: userId,
          resourceType: 'department',
          resourceId: departmentId,
          resourceVersion: 1,
          data: {
            departmentId,
            departmentName: dept.name,
            managerId: dto.managerId,
            previousManagerId: dept.managerId || null,
            targetUserId: dto.managerId,
          },
        })
        ?.catch?.(() => null);
    }

    return updated;
  }

  /**
   * Lists tasks assigned to this department.
   */
  async getDepartmentTasks(userId: string, departmentId: string) {
    const dept = await this.prisma.department.findUnique({
      where: { id: departmentId },
    });

    if (!dept || dept.deletedAt) {
      throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_VIEW, {
      workspaceId: dept.workspaceId,
    });

    const rows = await this.loadReadableDepartmentTasks(userId, dept);
    // Strip read-policy projections that are only used for the visibility decision.
    return rows.map(({ watchers: _w, departments: _d, parentTask: _p, ...visibleTask }) => visibleTask);
  }

  /**
   * PHX-003: one read predicate for every department task surface (list, counters, progress,
   * overdue stats and member totals). A row is returned only when it belongs to the active
   * workspace and department, and passes the actor's TASK_READ scope and project boundary
   * (`isTaskEligibleForReadScope`). Projectless tasks follow their own scope policy. Filtering
   * happens before any aggregation; DB ordering is preserved.
   */
  private async loadReadableDepartmentTasks(userId: string, dept: { id: string; workspaceId: string }) {
    // Fail closed: without project access the project boundary cannot be evaluated.
    if (!this.projectAccess) return [];

    const ctx = await resolveTaskReadContext(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      dept.workspaceId,
      { permission: PermissionKey.TASK_READ },
    );
    if (ctx.readScope === PermissionScope.NO_ACCESS) return [];

    const rows = await this.prisma.task.findMany({
      where: {
        workspaceId: dept.workspaceId,
        departmentId: dept.id,
        deletedAt: null,
        AND: [readableTaskWhere(ctx, userId)],
      },
      include: DEPARTMENT_TASK_INCLUDE,
      orderBy: [{ dueDate: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'desc' }],
    });

    return rows.filter((task) =>
      isTaskEligibleForReadScope({
        task,
        userId,
        readScope: ctx.readScope,
        myDeptSet: ctx.myDeptSet,
        teamReportUserSet: ctx.teamReportUserSet,
        accessibleProjectSet: ctx.accessibleProjectSet,
        inheritedHiddenTaskSet: ctx.inheritedHiddenTaskSet,
      }),
    );
  }

  /**
   * Comprehensive department performance and workload reports.
   */
  async getDepartmentReports(userId: string, departmentId: string) {
    const dept = await this.prisma.department.findUnique({
      where: { id: departmentId },
    });

    if (!dept || dept.deletedAt) {
      throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_VIEW_REPORTS, {
      workspaceId: dept.workspaceId,
    });

    const now = new Date();

    // PHX-003: every count below is computed from the same readable-row set as the task list.
    const visibleTasks = await this.loadReadableDepartmentTasks(userId, dept);
    const isDone = (task: { status?: { category?: string | null } | null }) =>
      task.status?.category === 'DONE';
    const isOverdue = (task: {
      dueDate?: Date | string | null;
      status?: { category?: string | null } | null;
    }) => {
      const category = task.status?.category;
      return (
        Boolean(task.dueDate) &&
        new Date(task.dueDate as Date | string) < now &&
        category != null &&
        category !== 'DONE' &&
        category !== 'CANCELLED'
      );
    };

    const members = await this.prisma.departmentMember.findMany({
      where: { departmentId },
      include: {
        user: { select: { id: true, displayName: true, avatarUrl: true } },
      },
    });

    const totalTasks = visibleTasks.length;
    const completedTasks = visibleTasks.filter(isDone).length;
    const overdueTasks = visibleTasks.filter(isOverdue).length;
    const urgentTasks = visibleTasks.filter((task) => task.priority === 'URGENT').length;
    const highTasks = visibleTasks.filter((task) => task.priority === 'HIGH').length;
    const mediumTasks = visibleTasks.filter((task) => task.priority === 'MEDIUM').length;
    const lowTasks = visibleTasks.filter((task) => task.priority === 'LOW').length;

    const pendingTasks = Math.max(0, totalTasks - completedTasks);
    const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    // Workload breakdown per member, over visible tasks only (zero when none are readable)
    const memberWorkload = members.map((m) => {
      const memberTasks = visibleTasks.filter((task) =>
        (task.assignments || []).some((assignment) => assignment.userId === m.userId),
      );
      const memberTotal = memberTasks.length;
      const memberCompleted = memberTasks.filter(isDone).length;
      const memberOverdue = memberTasks.filter(isOverdue).length;

      return {
        user: m.user,
        departmentRole: m.departmentRole,
        totalAssigned: memberTotal,
        active: Math.max(0, memberTotal - memberCompleted),
        completed: memberCompleted,
        overdue: memberOverdue,
      };
    });

    return {
      summary: {
        totalTasks,
        pendingTasks,
        completedTasks,
        overdueTasks,
        completionRate,
      },
      priorityBreakdown: {
        urgent: urgentTasks,
        high: highTasks,
        medium: mediumTasks,
        low: lowTasks,
      },
      memberWorkload,
    };
  }

  /**
   * Retrieves audit timeline of department mutations.
   */
  async getDepartmentActivity(userId: string, departmentId: string) {
    const dept = await this.prisma.department.findUnique({
      where: { id: departmentId },
    });

    if (!dept || dept.deletedAt) {
      throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_VIEW, {
      workspaceId: dept.workspaceId,
    });

    return this.prisma.departmentActivity.findMany({
      where: { departmentId },
      include: {
        actor: { select: { id: true, displayName: true, avatarUrl: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }
}
