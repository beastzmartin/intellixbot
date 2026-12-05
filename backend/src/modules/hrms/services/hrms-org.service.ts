import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  UpsertBranchDto,
  UpsertDesignationDto,
  UpsertEmployeeCategoryDto,
  UpsertHrmsCustomFieldDto,
  UpsertHrmsTeamDto,
  UpsertJobGradeDto,
  UpsertLegalEntityDto,
} from '../dto/hrms.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';

@Injectable()
export class HrmsOrgService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
  ) {}

  /** Returns the complete organizational structure catalog for dropdowns and org administration. */
  async getStructureOverview(actorId: string, workspaceId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ORG_VIEW, {
      feature: 'hrms_org_structure',
      allowSelfServiceWhenRestricted: true,
    });

    const [departments, legalEntities, branches, designations, jobGrades, teams, categories, customFields] =
      await Promise.all([
        this.prisma.department.findMany({
          where: { workspaceId, deletedAt: null },
          include: {
            parentDepartment: { select: { id: true, name: true } },
            manager: { select: { id: true, displayName: true, avatarUrl: true } },
            _count: { select: { employees: { where: { deletedAt: null, archivedAt: null } }, members: true } },
          },
          orderBy: { name: 'asc' },
        }),
        this.prisma.hrmsLegalEntity.findMany({
          where: { workspaceId, deletedAt: null },
          include: { _count: { select: { branches: true, employees: { where: { deletedAt: null, archivedAt: null } } } } },
          orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
        }),
        this.prisma.hrmsBranch.findMany({
          where: { workspaceId, deletedAt: null },
          include: {
            legalEntity: { select: { id: true, name: true, code: true } },
            headEmployee: { select: { id: true, employeeCode: true, fullName: true } },
            _count: { select: { employees: { where: { deletedAt: null, archivedAt: null } }, teams: true } },
          },
          orderBy: [{ isHeadquarters: 'desc' }, { name: 'asc' }],
        }),
        this.prisma.hrmsDesignation.findMany({
          where: { workspaceId, deletedAt: null },
          include: {
            department: { select: { id: true, name: true } },
            jobGrade: { select: { id: true, name: true, code: true } },
            _count: { select: { employees: { where: { deletedAt: null, archivedAt: null } } } },
          },
          orderBy: [{ level: 'asc' }, { name: 'asc' }],
        }),
        this.prisma.hrmsJobGrade.findMany({
          where: { workspaceId, deletedAt: null },
          include: { _count: { select: { designations: true, employees: { where: { deletedAt: null, archivedAt: null } } } } },
          orderBy: [{ rankOrder: 'asc' }, { code: 'asc' }],
        }),
        this.prisma.hrmsTeam.findMany({
          where: { workspaceId, deletedAt: null },
          include: {
            department: { select: { id: true, name: true } },
            branch: { select: { id: true, name: true } },
            leadEmployee: { select: { id: true, employeeCode: true, fullName: true } },
            _count: { select: { employees: { where: { deletedAt: null, archivedAt: null } } } },
          },
          orderBy: { name: 'asc' },
        }),
        this.prisma.hrmsEmployeeCategory.findMany({
          where: { workspaceId, deletedAt: null },
          include: { _count: { select: { employees: { where: { deletedAt: null, archivedAt: null } } } } },
          orderBy: { name: 'asc' },
        }),
        this.prisma.hrmsCustomFieldDefinition.findMany({
          where: { workspaceId },
          orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }],
        }),
      ]);

    return {
      departments,
      legalEntities,
      branches,
      designations,
      jobGrades,
      teams,
      categories,
      customFields,
    };
  }

  /**
   * Builds the interactive Organization Chart (both Employee Reporting Tree with primary + secondary managers
   * AND Department -> Sub-department hierarchy tree), supporting employees with or without login accounts.
   */
  async getOrgChart(actorId: string, workspaceId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ORG_VIEW, {
      feature: 'hrms_org_structure',
      allowSelfServiceWhenRestricted: true,
    });

    const [employees, departments, branches] = await Promise.all([
      this.prisma.employee.findMany({
        where: { workspaceId, deletedAt: null, archivedAt: null },
        select: {
          id: true,
          employeeCode: true,
          fullName: true,
          avatarUrl: true,
          designation: true,
          status: true,
          employmentType: true,
          userId: true,
          departmentId: true,
          branchId: true,
          teamId: true,
          reportingManagerId: true,
          primaryManagerEmployeeId: true,
          secondaryManagerEmployeeId: true,
          department: { select: { id: true, name: true, color: true } },
          branch: { select: { id: true, name: true } },
          team: { select: { id: true, name: true } },
          jobGrade: { select: { id: true, code: true, name: true } },
        },
        orderBy: { fullName: 'asc' },
      }),
      this.prisma.department.findMany({
        where: { workspaceId, deletedAt: null },
        select: {
          id: true,
          name: true,
          code: true,
          color: true,
          parentDepartmentId: true,
          managerId: true,
          status: true,
          manager: { select: { id: true, displayName: true, avatarUrl: true } },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.hrmsBranch.findMany({
        where: { workspaceId, deletedAt: null, status: 'ACTIVE' },
        select: { id: true, name: true, code: true, city: true, isHeadquarters: true },
        orderBy: [{ isHeadquarters: 'desc' }, { name: 'asc' }],
      }),
    ]);

    // Resolve manager pointer: prefer primaryManagerEmployeeId, fallback to matching reportingManagerId -> employee.userId
    const empById = new Map(employees.map((e) => [e.id, e]));
    const empByUserId = new Map(employees.filter((e) => e.userId).map((e) => [e.userId!, e]));

    const resolvedNodes = employees.map((e) => {
      let primaryManagerId = e.primaryManagerEmployeeId;
      if (!primaryManagerId && e.reportingManagerId) {
        primaryManagerId = empByUserId.get(e.reportingManagerId)?.id || null;
      }
      if (primaryManagerId === e.id || (primaryManagerId && !empById.has(primaryManagerId))) {
        primaryManagerId = null;
      }
      const secondaryManager =
        e.secondaryManagerEmployeeId && empById.has(e.secondaryManagerEmployeeId)
          ? {
              id: empById.get(e.secondaryManagerEmployeeId)!.id,
              employeeCode: empById.get(e.secondaryManagerEmployeeId)!.employeeCode,
              fullName: empById.get(e.secondaryManagerEmployeeId)!.fullName,
              designation: empById.get(e.secondaryManagerEmployeeId)!.designation,
            }
          : null;

      return {
        id: e.id,
        employeeCode: e.employeeCode,
        fullName: e.fullName,
        avatarUrl: e.avatarUrl,
        designation: e.designation,
        status: e.status,
        employmentType: e.employmentType,
        hasLoginAccount: Boolean(e.userId),
        department: e.department,
        branch: e.branch,
        team: e.team,
        jobGrade: e.jobGrade,
        primaryManagerId,
        secondaryManager,
      };
    });

    // Build cycle-safe reporting tree
    const childrenMap = new Map<string, typeof resolvedNodes>();
    const roots: typeof resolvedNodes = [];
    for (const node of resolvedNodes) {
      if (!node.primaryManagerId) {
        roots.push(node);
      } else {
        const list = childrenMap.get(node.primaryManagerId) || [];
        list.push(node);
        childrenMap.set(node.primaryManagerId, list);
      }
    }

    const visited = new Set<string>();
    const buildTree = (node: (typeof resolvedNodes)[number]): any => {
      visited.add(node.id);
      const kids = (childrenMap.get(node.id) || []).filter((c) => !visited.has(c.id)).map(buildTree);
      return {
        ...node,
        directReportCount: kids.length,
        children: kids,
      };
    };

    const reportingTree = roots.map(buildTree);
    // Attach any remaining disconnected cycle nodes safely as roots so nobody disappears
    for (const node of resolvedNodes) {
      if (!visited.has(node.id)) {
        reportingTree.push(buildTree(node));
      }
    }

    // Build Department hierarchy tree
    const empCountByDept = new Map<string, number>();
    for (const e of employees) {
      if (e.departmentId) empCountByDept.set(e.departmentId, (empCountByDept.get(e.departmentId) || 0) + 1);
    }
    const deptChildren = new Map<string, typeof departments>();
    const deptRoots: typeof departments = [];
    const deptIds = new Set(departments.map((d) => d.id));
    for (const d of departments) {
      if (!d.parentDepartmentId || !deptIds.has(d.parentDepartmentId)) {
        deptRoots.push(d);
      } else {
        const list = deptChildren.get(d.parentDepartmentId) || [];
        list.push(d);
        deptChildren.set(d.parentDepartmentId, list);
      }
    }
    const seenDepts = new Set<string>();
    const buildDeptTree = (d: (typeof departments)[number]): any => {
      seenDepts.add(d.id);
      return {
        ...d,
        employeeCount: empCountByDept.get(d.id) || 0,
        children: (deptChildren.get(d.id) || []).filter((c) => !seenDepts.has(c.id)).map(buildDeptTree),
      };
    };
    const departmentTree = deptRoots.map(buildDeptTree);

    return {
      totalEmployees: employees.length,
      totalDepartments: departments.length,
      totalBranches: branches.length,
      reportingTree,
      departmentTree,
      branches,
    };
  }

  // --- Legal Entities ---

  async saveLegalEntity(actorId: string, workspaceId: string, dto: UpsertLegalEntityDto, id?: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ORG_MANAGE, {
      write: true,
      feature: 'hrms_org_structure',
    });

    const row = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.hrmsLegalEntity.updateMany({ where: { workspaceId }, data: { isDefault: false } });
      }
      if (id) {
        const existing = await tx.hrmsLegalEntity.findFirst({ where: { id, workspaceId, deletedAt: null } });
        if (!existing) throw new NotFoundException({ code: 'LEGAL_ENTITY_NOT_FOUND', message: 'Legal entity not found.' });
        return tx.hrmsLegalEntity.update({ where: { id }, data: { ...dto, name: dto.name.trim() } });
      }
      return tx.hrmsLegalEntity.create({ data: { workspaceId, ...dto, name: dto.name.trim() } });
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ORG',
      action: 'ORG_STRUCTURE_UPDATED',
      resourceType: 'hrms_legal_entity',
      resourceId: row.id,
      summary: `${id ? 'Updated' : 'Created'} legal entity ${row.name}`,
    });
    return row;
  }

  async deleteLegalEntity(actorId: string, workspaceId: string, id: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ORG_MANAGE, {
      write: true,
      feature: 'hrms_org_structure',
    });
    const row = await this.prisma.hrmsLegalEntity.findFirst({ where: { id, workspaceId, deletedAt: null } });
    if (!row) throw new NotFoundException({ code: 'LEGAL_ENTITY_NOT_FOUND', message: 'Legal entity not found.' });
    await this.prisma.hrmsLegalEntity.update({ where: { id }, data: { deletedAt: new Date(), status: 'ARCHIVED' } });
    return { success: true };
  }

  // --- Branches ---

  async saveBranch(actorId: string, workspaceId: string, dto: UpsertBranchDto, id?: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ORG_MANAGE, {
      write: true,
      feature: 'hrms_org_structure',
    });

    const row = await this.prisma.$transaction(async (tx) => {
      if (dto.isHeadquarters) {
        await tx.hrmsBranch.updateMany({ where: { workspaceId }, data: { isHeadquarters: false } });
      }
      if (id) {
        const existing = await tx.hrmsBranch.findFirst({ where: { id, workspaceId, deletedAt: null } });
        if (!existing) throw new NotFoundException({ code: 'BRANCH_NOT_FOUND', message: 'Branch not found.' });
        return tx.hrmsBranch.update({ where: { id }, data: { ...dto, name: dto.name.trim() } });
      }
      return tx.hrmsBranch.create({ data: { workspaceId, ...dto, name: dto.name.trim() } });
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ORG',
      action: 'ORG_STRUCTURE_UPDATED',
      resourceType: 'hrms_branch',
      resourceId: row.id,
      summary: `${id ? 'Updated' : 'Created'} branch ${row.name}`,
    });
    return row;
  }

  async deleteBranch(actorId: string, workspaceId: string, id: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ORG_MANAGE, {
      write: true,
      feature: 'hrms_org_structure',
    });
    const row = await this.prisma.hrmsBranch.findFirst({ where: { id, workspaceId, deletedAt: null } });
    if (!row) throw new NotFoundException({ code: 'BRANCH_NOT_FOUND', message: 'Branch not found.' });
    await this.prisma.hrmsBranch.update({ where: { id }, data: { deletedAt: new Date(), status: 'ARCHIVED' } });
    return { success: true };
  }

  // --- Job Grades ---

  async saveJobGrade(actorId: string, workspaceId: string, dto: UpsertJobGradeDto, id?: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ORG_MANAGE, {
      write: true,
      feature: 'hrms_org_structure',
    });
    if (dto.minSalary !== undefined && dto.minSalary !== null && dto.maxSalary !== undefined && dto.maxSalary !== null && dto.maxSalary < dto.minSalary) {
      throw new BadRequestException({ code: 'INVALID_SALARY_BAND', message: 'Maximum salary must be >= minimum salary.' });
    }
    const code = dto.code.trim().toUpperCase();
    if (id) {
      const existing = await this.prisma.hrmsJobGrade.findFirst({ where: { id, workspaceId, deletedAt: null } });
      if (!existing) throw new NotFoundException({ code: 'JOB_GRADE_NOT_FOUND', message: 'Job grade not found.' });
      return this.prisma.hrmsJobGrade.update({ where: { id }, data: { ...dto, code, name: dto.name.trim() } });
    }
    return this.prisma.hrmsJobGrade.create({ data: { workspaceId, ...dto, code, name: dto.name.trim() } });
  }

  async deleteJobGrade(actorId: string, workspaceId: string, id: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ORG_MANAGE, {
      write: true,
      feature: 'hrms_org_structure',
    });
    const row = await this.prisma.hrmsJobGrade.findFirst({ where: { id, workspaceId, deletedAt: null } });
    if (!row) throw new NotFoundException({ code: 'JOB_GRADE_NOT_FOUND', message: 'Job grade not found.' });
    await this.prisma.hrmsJobGrade.update({ where: { id }, data: { deletedAt: new Date(), status: 'ARCHIVED' } });
    return { success: true };
  }

  // --- Designations ---

  async saveDesignation(actorId: string, workspaceId: string, dto: UpsertDesignationDto, id?: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ORG_MANAGE, {
      write: true,
      feature: 'hrms_org_structure',
    });
    if (id) {
      const existing = await this.prisma.hrmsDesignation.findFirst({ where: { id, workspaceId, deletedAt: null } });
      if (!existing) throw new NotFoundException({ code: 'DESIGNATION_NOT_FOUND', message: 'Designation not found.' });
      return this.prisma.hrmsDesignation.update({ where: { id }, data: { ...dto, name: dto.name.trim() } });
    }
    return this.prisma.hrmsDesignation.create({ data: { workspaceId, ...dto, name: dto.name.trim() } });
  }

  async deleteDesignation(actorId: string, workspaceId: string, id: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ORG_MANAGE, {
      write: true,
      feature: 'hrms_org_structure',
    });
    const row = await this.prisma.hrmsDesignation.findFirst({ where: { id, workspaceId, deletedAt: null } });
    if (!row) throw new NotFoundException({ code: 'DESIGNATION_NOT_FOUND', message: 'Designation not found.' });
    await this.prisma.hrmsDesignation.update({ where: { id }, data: { deletedAt: new Date(), status: 'ARCHIVED' } });
    return { success: true };
  }

  // --- HR Teams ---

  async saveTeam(actorId: string, workspaceId: string, dto: UpsertHrmsTeamDto, id?: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ORG_MANAGE, {
      write: true,
      feature: 'hrms_org_structure',
    });
    if (id) {
      const existing = await this.prisma.hrmsTeam.findFirst({ where: { id, workspaceId, deletedAt: null } });
      if (!existing) throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: 'HR team not found.' });
      return this.prisma.hrmsTeam.update({ where: { id }, data: { ...dto, name: dto.name.trim() } });
    }
    return this.prisma.hrmsTeam.create({ data: { workspaceId, ...dto, name: dto.name.trim() } });
  }

  async deleteTeam(actorId: string, workspaceId: string, id: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ORG_MANAGE, {
      write: true,
      feature: 'hrms_org_structure',
    });
    const row = await this.prisma.hrmsTeam.findFirst({ where: { id, workspaceId, deletedAt: null } });
    if (!row) throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: 'HR team not found.' });
    await this.prisma.hrmsTeam.update({ where: { id }, data: { deletedAt: new Date(), status: 'ARCHIVED' } });
    return { success: true };
  }

  // --- Employee Categories ---

  async saveCategory(actorId: string, workspaceId: string, dto: UpsertEmployeeCategoryDto, id?: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_SETTINGS_MANAGE, {
      write: true,
      feature: 'hrms_custom_fields',
    });
    if (id) {
      const existing = await this.prisma.hrmsEmployeeCategory.findFirst({ where: { id, workspaceId, deletedAt: null } });
      if (!existing) throw new NotFoundException({ code: 'CATEGORY_NOT_FOUND', message: 'Category not found.' });
      return this.prisma.hrmsEmployeeCategory.update({ where: { id }, data: { ...dto, name: dto.name.trim() } });
    }
    return this.prisma.hrmsEmployeeCategory.create({ data: { workspaceId, ...dto, name: dto.name.trim() } });
  }

  async deleteCategory(actorId: string, workspaceId: string, id: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_SETTINGS_MANAGE, {
      write: true,
      feature: 'hrms_custom_fields',
    });
    const row = await this.prisma.hrmsEmployeeCategory.findFirst({ where: { id, workspaceId, deletedAt: null } });
    if (!row) throw new NotFoundException({ code: 'CATEGORY_NOT_FOUND', message: 'Category not found.' });
    await this.prisma.hrmsEmployeeCategory.update({ where: { id }, data: { deletedAt: new Date(), status: 'ARCHIVED' } });
    return { success: true };
  }

  // --- Custom Employee Fields ---

  async saveCustomField(actorId: string, workspaceId: string, dto: UpsertHrmsCustomFieldDto, id?: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_SETTINGS_MANAGE, {
      write: true,
      feature: 'hrms_custom_fields',
    });
    const key = dto.key.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!key) throw new BadRequestException({ code: 'INVALID_FIELD_KEY', message: 'Custom field key is invalid.' });
    const data = {
      key,
      label: dto.label.trim(),
      fieldType: dto.fieldType,
      section: dto.section || 'EMPLOYMENT',
      options: (dto.options ?? undefined) as Prisma.InputJsonValue | undefined,
      isRequired: Boolean(dto.isRequired),
      isConfidential: Boolean(dto.isConfidential),
      isFilterable: Boolean(dto.isFilterable),
      sortOrder: dto.sortOrder ?? 0,
      isActive: dto.isActive ?? true,
    };
    if (id) {
      const existing = await this.prisma.hrmsCustomFieldDefinition.findFirst({ where: { id, workspaceId } });
      if (!existing) throw new NotFoundException({ code: 'CUSTOM_FIELD_NOT_FOUND', message: 'Custom field not found.' });
      return this.prisma.hrmsCustomFieldDefinition.update({ where: { id }, data });
    }
    const dup = await this.prisma.hrmsCustomFieldDefinition.findUnique({ where: { workspaceId_key: { workspaceId, key } } });
    if (dup) throw new ConflictException({ code: 'CUSTOM_FIELD_KEY_TAKEN', message: `Custom field key "${key}" already exists.` });
    return this.prisma.hrmsCustomFieldDefinition.create({ data: { workspaceId, ...data } });
  }

  async deleteCustomField(actorId: string, workspaceId: string, id: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_SETTINGS_MANAGE, {
      write: true,
      feature: 'hrms_custom_fields',
    });
    const existing = await this.prisma.hrmsCustomFieldDefinition.findFirst({ where: { id, workspaceId } });
    if (!existing) throw new NotFoundException({ code: 'CUSTOM_FIELD_NOT_FOUND', message: 'Custom field not found.' });
    await this.prisma.hrmsCustomFieldDefinition.delete({ where: { id } });
    return { success: true };
  }
}
