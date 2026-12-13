import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import {
  CreateCertificationDto,
  EnrollTrainingDto,
  UpdateEnrollmentProgressDto,
  UpsertEmployeeSkillDto,
  UpsertRoleCompetencyDto,
  UpsertSkillDto,
  UpsertSuccessionPlanDto,
  UpsertTrainingProgramDto,
} from '../dto/hrms-lifecycle.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';

@Injectable()
export class HrmsLearningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() private readonly tenantSecurity?: TenantSecurityService,
  ) {}

  // ---- Skills & Competency Matrix ----

  async listSkillsAndMatrix(actorId: string, workspaceId: string) {
    const { scope } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_VIEW, {
      feature: 'hrms_learning',
      allowSelfServiceWhenRestricted: true,
    });
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);

    const [skills, competencies, employeeSkills] = await Promise.all([
      this.prisma.hrmsSkill.findMany({ where: { workspaceId }, orderBy: [{ category: 'asc' }, { name: 'asc' }] }),
      this.prisma.hrmsRoleCompetency.findMany({
        where: { workspaceId },
        include: { skill: { select: { id: true, code: true, name: true, category: true, maxLevel: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      visibleIds !== null && visibleIds.length === 0
        ? Promise.resolve([])
        : this.prisma.hrmsEmployeeSkill.findMany({
            where: { workspaceId, ...(visibleIds !== null ? { employeeId: { in: visibleIds } } : {}) },
            include: {
              skill: { select: { id: true, code: true, name: true, category: true, maxLevel: true } },
              employee: { select: { id: true, employeeCode: true, fullName: true, departmentId: true, designationId: true } },
            },
            orderBy: { updatedAt: 'desc' },
          }),
    ]);

    return { skills, competencies, employeeSkills };
  }

  async upsertSkill(actorId: string, workspaceId: string, dto: UpsertSkillDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_MANAGE, {
      write: true,
      feature: 'hrms_learning',
    });
    const code = dto.code.trim().toUpperCase();
    const data = {
      name: dto.name.trim(),
      category: (dto.category || 'TECHNICAL').toUpperCase(),
      description: dto.description?.trim() || null,
      maxLevel: dto.maxLevel ?? 5,
    };
    if (dto.id) {
      if (this.tenantSecurity) {
        return this.tenantSecurity.atomicUpdateInWorkspace<any>('hrmsSkill', dto.id, workspaceId, data, {
          resourceLabel: 'Skill',
          code: 'SKILL_NOT_FOUND',
        });
      }
      const existingSkill = await this.prisma.hrmsSkill.findFirst({ where: { id: dto.id, workspaceId } });
      if (!existingSkill) throw new NotFoundException({ code: 'SKILL_NOT_FOUND', message: 'Skill not found in this workspace.' });
      return this.prisma.hrmsSkill.update({ where: { id: existingSkill.id }, data });
    }
    return this.prisma.hrmsSkill.upsert({
      where: { workspaceId_code: { workspaceId, code } },
      create: { workspaceId, code, ...data },
      update: data,
    });
  }

  async upsertRoleCompetency(actorId: string, workspaceId: string, dto: UpsertRoleCompetencyDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_MANAGE, {
      write: true,
      feature: 'hrms_learning',
    });
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'hrmsSkill', ids: [dto.skillId], field: 'skillId' },
        { model: 'department', ids: [dto.departmentId], field: 'departmentId' },
        { model: 'hrmsDesignation', ids: [dto.designationId], field: 'designationId' },
      ]);
    } else {
      const skill = await this.prisma.hrmsSkill.findFirst({ where: { id: dto.skillId, workspaceId }, select: { id: true } });
      if (!skill) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid skillId for this workspace.' });
      if (dto.departmentId) {
        const dept = await this.prisma.department.findFirst({ where: { id: dto.departmentId, workspaceId }, select: { id: true } });
        if (!dept) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid departmentId for this workspace.' });
      }
      if (dto.designationId) {
        const desig = await this.prisma.hrmsDesignation.findFirst({ where: { id: dto.designationId, workspaceId }, select: { id: true } });
        if (!desig) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid designationId for this workspace.' });
      }
    }
    const existing = await this.prisma.hrmsRoleCompetency.findFirst({
      where: {
        workspaceId,
        skillId: dto.skillId,
        departmentId: dto.departmentId || null,
        designationId: dto.designationId || null,
      },
    });
    if (existing) {
      if (this.tenantSecurity) {
        return this.tenantSecurity.atomicUpdateInWorkspace<any>(
          'hrmsRoleCompetency',
          existing.id,
          workspaceId,
          { requiredLevel: dto.requiredLevel, isMandatory: dto.isMandatory ?? true },
          { resourceLabel: 'Role competency', code: 'ROLE_COMPETENCY_NOT_FOUND' },
        );
      }
      await this.prisma.hrmsRoleCompetency.updateMany({
        where: { id: existing.id, workspaceId },
        data: { requiredLevel: dto.requiredLevel, isMandatory: dto.isMandatory ?? true },
      });
      return this.prisma.hrmsRoleCompetency.findFirstOrThrow({ where: { id: existing.id, workspaceId } });
    }
    return this.prisma.hrmsRoleCompetency.create({
      data: {
        workspaceId,
        skillId: dto.skillId,
        departmentId: dto.departmentId || null,
        designationId: dto.designationId || null,
        requiredLevel: dto.requiredLevel,
        isMandatory: dto.isMandatory ?? true,
      },
    });
  }

  async upsertEmployeeSkill(actorId: string, workspaceId: string, dto: UpsertEmployeeSkillDto) {
    const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_VIEW, {
      write: true,
      feature: 'hrms_learning',
      allowSelfServiceWhenRestricted: true,
    });
    const canManage = auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_LEARNING_MANAGE));
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const employeeId = dto.employeeId || actorEmp?.id;
    if (!employeeId) throw new BadRequestException({ code: 'EMPLOYEE_REQUIRED', message: 'employeeId is required.' });
    if (!canManage && employeeId !== actorEmp?.id) {
      throw new ForbiddenException({
        code: 'SKILL_ACCESS_DENIED',
        message: 'You cannot modify another employee’s skill profile.',
      });
    }
    if (!canManage && dto.assessedLevel !== undefined) {
      throw new ForbiddenException({
        code: 'SKILL_ASSESSMENT_FORBIDDEN',
        message: 'Only learning managers can submit official skill assessments.',
      });
    }
    if (canManage && employeeId !== actorEmp?.id && !auth.isOwner && auth.scope !== PermissionScope.ALL) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null && !visible.includes(employeeId)) {
        throw new ForbiddenException({
          code: 'SKILL_SCOPE_DENIED',
          message: 'You cannot modify skill profiles outside your authorized scope.',
        });
      }
    }
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: [employeeId], field: 'employeeId', requireNotDeleted: true },
        { model: 'hrmsSkill', ids: [dto.skillId], field: 'skillId' },
      ]);
    } else {
      const [emp, skill] = await Promise.all([
        this.prisma.employee.findFirst({ where: { id: employeeId, workspaceId, deletedAt: null }, select: { id: true } }),
        this.prisma.hrmsSkill.findFirst({ where: { id: dto.skillId, workspaceId }, select: { id: true } }),
      ]);
      if (!emp || !skill) {
        throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid employeeId or skillId for this workspace.' });
      }
    }

    return this.prisma.hrmsEmployeeSkill.upsert({
      where: { employeeId_skillId: { employeeId, skillId: dto.skillId } },
      create: {
        workspaceId,
        employeeId,
        skillId: dto.skillId,
        selfLevel: dto.selfLevel ?? 1,
        assessedLevel: dto.assessedLevel ?? null,
        targetLevel: dto.targetLevel ?? null,
        assessedByEmployeeId: dto.assessedLevel !== undefined ? actorEmp?.id || null : null,
        notes: dto.notes?.trim() || null,
      },
      update: {
        ...(dto.selfLevel !== undefined ? { selfLevel: dto.selfLevel } : {}),
        ...(dto.assessedLevel !== undefined ? { assessedLevel: dto.assessedLevel, assessedByEmployeeId: actorEmp?.id || null } : {}),
        ...(dto.targetLevel !== undefined ? { targetLevel: dto.targetLevel } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
      },
    });
  }

  /**
   * Computes department-level skill gap analysis by comparing HrmsRoleCompetency
   * requirements against actual/self employee skill levels, plus matching training recommendations.
   */
  async getDepartmentSkillGapAnalysis(actorId: string, workspaceId: string, departmentId?: string) {
    const { scope } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_VIEW, {
      feature: 'hrms_learning',
      allowSelfServiceWhenRestricted: true,
    });
    if (this.tenantSecurity && departmentId) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'department', ids: [departmentId], field: 'departmentId' },
      ]);
    }
    const visibleIds =
      typeof this.access.resolveVisibleEmployeeIds === 'function'
        ? await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope)
        : !scope || scope === 'ALL'
          ? null
          : [];
    if (visibleIds !== null && visibleIds.length === 0) {
      return { items: [] };
    }
    const [competencies, employees, empSkills, programs, departments] = await Promise.all([
      this.prisma.hrmsRoleCompetency.findMany({
        where: { workspaceId, ...(departmentId ? { departmentId } : {}) },
        include: { skill: true },
      }),
      this.prisma.employee.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          archivedAt: null,
          status: { in: ['ACTIVE', 'PROBATION', 'CONTRACTUAL', 'INTERNSHIP'] },
          ...(departmentId ? { departmentId } : {}),
          ...(visibleIds !== null ? { id: { in: visibleIds } } : {}),
        },
        select: { id: true, fullName: true, employeeCode: true, departmentId: true, designationId: true },
      }),
      this.prisma.hrmsEmployeeSkill.findMany({
        where: { workspaceId, ...(visibleIds !== null ? { employeeId: { in: visibleIds } } : {}) },
      }),
      this.prisma.hrmsTrainingProgram.findMany({ where: { workspaceId, status: 'ACTIVE' } }),
      this.prisma.department.findMany({ where: { workspaceId }, select: { id: true, name: true } }),
    ]);

    const deptName = new Map(departments.map((d) => [d.id, d.name]));
    const skillLevelMap = new Map<string, number>();
    for (const es of empSkills) {
      skillLevelMap.set(`${es.employeeId}:${es.skillId}`, es.assessedLevel ?? es.selfLevel);
    }

    const gaps = competencies.map((comp) => {
      const targetEmps = employees.filter((e) => {
        if (comp.departmentId && e.departmentId !== comp.departmentId) return false;
        if (comp.designationId && e.designationId !== comp.designationId) return false;
        return true;
      });
      let sumLevel = 0;
      let belowCount = 0;
      for (const e of targetEmps) {
        const lvl = skillLevelMap.get(`${e.id}:${comp.skillId}`) ?? 0;
        sumLevel += lvl;
        if (lvl < comp.requiredLevel) belowCount++;
      }
      const avgLevel = targetEmps.length > 0 ? Number((sumLevel / targetEmps.length).toFixed(2)) : 0;
      const deficit = Math.max(0, Number((comp.requiredLevel - avgLevel).toFixed(2)));
      const recommendedPrograms = programs
        .filter((p) => Array.isArray(p.linkedSkillIds) && (p.linkedSkillIds as string[]).includes(comp.skillId))
        .map((p) => ({ id: p.id, code: p.code, title: p.title }));

      return {
        competencyId: comp.id,
        departmentId: comp.departmentId,
        departmentName: comp.departmentId ? deptName.get(comp.departmentId) || 'Department' : 'All Departments',
        designationId: comp.designationId,
        skillId: comp.skillId,
        skillCode: comp.skill.code,
        skillName: comp.skill.name,
        requiredLevel: comp.requiredLevel,
        isMandatory: comp.isMandatory,
        employeesEvaluated: targetEmps.length,
        employeesBelowTarget: belowCount,
        averageLevel: avgLevel,
        gapScore: deficit,
        recommendedPrograms,
      };
    });

    gaps.sort((a, b) => b.gapScore - a.gapScore);
    return { items: gaps };
  }

  // ---- Training Programs & Enrollments ----

  async listProgramsAndEnrollments(actorId: string, workspaceId: string) {
    const { scope } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_VIEW, {
      feature: 'hrms_learning',
      allowSelfServiceWhenRestricted: true,
    });
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    const [programs, enrollments] = await Promise.all([
      this.prisma.hrmsTrainingProgram.findMany({
        where: { workspaceId },
        include: { _count: { select: { enrollments: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      visibleIds !== null && visibleIds.length === 0
        ? Promise.resolve([])
        : this.prisma.hrmsTrainingEnrollment.findMany({
            where: { workspaceId, ...(visibleIds !== null ? { employeeId: { in: visibleIds } } : {}) },
            include: {
              program: { select: { id: true, code: true, title: true, category: true, deliveryMode: true, durationHours: true, isMandatory: true } },
              employee: { select: { id: true, employeeCode: true, fullName: true, designation: true } },
            },
            orderBy: [{ status: 'asc' }, { dueDate: 'asc' }],
          }),
    ]);
    return { programs, enrollments };
  }

  async upsertTrainingProgram(actorId: string, workspaceId: string, dto: UpsertTrainingProgramDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_MANAGE, {
      write: true,
      feature: 'hrms_learning',
    });
    const linkedSkillIds = Array.from(new Set((dto.linkedSkillIds || []).filter(Boolean)));
    if (linkedSkillIds.length > 0) {
      if (this.tenantSecurity) {
        await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
          { model: 'hrmsSkill', ids: linkedSkillIds, field: 'linkedSkillIds' },
        ]);
      } else {
        const count = await this.prisma.hrmsSkill.count({ where: { workspaceId, id: { in: linkedSkillIds } } });
        if (count !== linkedSkillIds.length) {
          throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'One or more linkedSkillIds do not belong to this workspace.' });
        }
      }
    }
    const code = dto.code.trim().toUpperCase();
    const data = {
      title: dto.title.trim(),
      description: dto.description?.trim() || null,
      category: (dto.category || 'TECHNICAL').toUpperCase(),
      deliveryMode: (dto.deliveryMode || 'SELF_PACED').toUpperCase(),
      provider: dto.provider?.trim() || null,
      durationHours: new Prisma.Decimal(dto.durationHours ?? 1),
      isMandatory: dto.isMandatory ?? false,
      recurrenceMonths: dto.recurrenceMonths ?? null,
      linkedSkillIds: linkedSkillIds as Prisma.InputJsonValue,
      status: (dto.status || 'ACTIVE').toUpperCase(),
    };
    const row = dto.id
      ? this.tenantSecurity
        ? await this.tenantSecurity.atomicUpdateInWorkspace<any>('hrmsTrainingProgram', dto.id, workspaceId, data, {
            resourceLabel: 'Training program',
            code: 'PROGRAM_NOT_FOUND',
          })
        : await (async () => {
            const updated = await this.prisma.hrmsTrainingProgram.updateMany({ where: { id: dto.id, workspaceId }, data });
            if (updated.count === 0) throw new NotFoundException({ code: 'PROGRAM_NOT_FOUND', message: 'Training program not found.' });
            return this.prisma.hrmsTrainingProgram.findFirstOrThrow({ where: { id: dto.id, workspaceId } });
          })()
      : await this.prisma.hrmsTrainingProgram.upsert({
          where: { workspaceId_code: { workspaceId, code } },
          create: { workspaceId, code, ...data },
          update: data,
        });
    await this.audit.log({
      workspaceId,
      actorId,
      category: 'LEARNING',
      action: 'TRAINING_PROGRAM_SAVED',
      resourceType: 'HrmsTrainingProgram',
      resourceId: row.id,
      summary: `Saved training program ${row.code} (${row.title})`,
    });
    return row;
  }

  async enrollEmployees(actorId: string, workspaceId: string, dto: EnrollTrainingDto) {
    const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_MANAGE, {
      write: true,
      feature: 'hrms_learning',
    });
    const program = await this.prisma.hrmsTrainingProgram.findFirst({ where: { id: dto.programId, workspaceId } });
    if (!program) throw new NotFoundException({ code: 'PROGRAM_NOT_FOUND', message: 'Training program not found.' });

    const uniqueEmpIds = Array.from(new Set(dto.employeeIds || []));
    const employees = await this.prisma.employee.findMany({
      where: { workspaceId, id: { in: uniqueEmpIds }, deletedAt: null },
      select: { id: true, fullName: true, userId: true },
    });
    if (uniqueEmpIds.length > 0 && employees.length !== uniqueEmpIds.length) {
      throw new BadRequestException({
        code: 'INVALID_WORKSPACE_REFERENCE',
        message: 'One or more employeeIds do not belong to this workspace.',
      });
    }
    if (!auth.isOwner && auth.scope !== PermissionScope.ALL && uniqueEmpIds.length > 0) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null && uniqueEmpIds.some((id) => !visible.includes(id))) {
        throw new ForbiddenException({
          code: 'LEARNING_SCOPE_DENIED',
          message: 'You cannot enroll employees outside your authorized scope.',
        });
      }
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const items: any[] = [];
      for (const emp of employees) {
        const enrollment = await tx.hrmsTrainingEnrollment.upsert({
          where: { programId_employeeId: { programId: program.id, employeeId: emp.id } },
          create: {
            workspaceId,
            programId: program.id,
            employeeId: emp.id,
            assignedById: actorId,
            isMandatory: dto.isMandatory ?? program.isMandatory,
            dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
            status: 'ASSIGNED',
            progressPct: 0,
          },
          update: {
            isMandatory: dto.isMandatory ?? program.isMandatory,
            ...(dto.dueDate ? { dueDate: new Date(dto.dueDate) } : {}),
          },
        });
        items.push({ enrollment, emp });
      }
      return items;
    });

    for (const { enrollment, emp } of created) {
      if (this.notifications && emp.userId) {
        await this.notifications
          .dispatch({
            eventKey: 'hrms.learning.training_assigned',
            workspaceId,
            actorId,
            resourceType: 'HrmsTrainingEnrollment',
            resourceId: enrollment.id,
            targetUserId: emp.userId,
            variables: {
              employee_name: emp.fullName,
              program_title: program.title,
              due_date: dto.dueDate || 'Flexible',
            },
          })
          .catch(() => null);
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'LEARNING',
      action: 'TRAINING_ASSIGNED',
      resourceType: 'HrmsTrainingProgram',
      resourceId: program.id,
      summary: `Assigned "${program.title}" to ${created.length} employee(s)`,
    });
    return { enrolledCount: created.length, items: created.map((c) => c.enrollment) };
  }

  async updateEnrollmentProgress(actorId: string, workspaceId: string, enrollmentId: string, dto: UpdateEnrollmentProgressDto) {
    const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_VIEW, {
      write: true,
      feature: 'hrms_learning',
      allowSelfServiceWhenRestricted: true,
    });
    const canManage = auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_LEARNING_MANAGE));
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const row = await this.prisma.hrmsTrainingEnrollment.findFirst({ where: { id: enrollmentId, workspaceId } });
    if (!row) throw new NotFoundException({ code: 'ENROLLMENT_NOT_FOUND', message: 'Training enrollment not found.' });
    if (!canManage && row.employeeId !== actorEmp?.id) {
      throw new ForbiddenException({
        code: 'ENROLLMENT_ACCESS_DENIED',
        message: 'You cannot update another employee’s training progress.',
      });
    }
    const completed = dto.status === 'COMPLETED';
    const patch = {
      status: dto.status,
      progressPct: completed ? 100 : dto.progressPct ?? row.progressPct,
      score: dto.score !== undefined ? new Prisma.Decimal(dto.score) : row.score,
      completedAt: completed ? new Date() : null,
    };
    return this.tenantSecurity
      ? this.tenantSecurity.atomicUpdateInWorkspace('hrmsTrainingEnrollment', row.id, workspaceId, patch, {
          resourceLabel: 'Training enrollment',
          code: 'ENROLLMENT_NOT_FOUND',
        })
      : this.prisma.hrmsTrainingEnrollment.update({
          where: { id: row.id },
          data: patch,
        });
  }

  // ---- Certifications & Succession Plans ----

  async listCertifications(actorId: string, workspaceId: string) {
    const { scope } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_VIEW, {
      feature: 'hrms_learning',
      allowSelfServiceWhenRestricted: true,
    });
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleIds !== null && visibleIds.length === 0) return [];

    const rows = await this.prisma.hrmsEmployeeCertification.findMany({
      where: { workspaceId, ...(visibleIds !== null ? { employeeId: { in: visibleIds } } : {}) },
      include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
      orderBy: [{ expiryDate: 'asc' }, { issueDate: 'desc' }],
    });
    const now = Date.now();
    return rows.map((c) => {
      let computedStatus = c.status;
      let daysUntilExpiry: number | null = null;
      if (c.expiryDate) {
        daysUntilExpiry = Math.ceil((c.expiryDate.getTime() - now) / 86_400_000);
        if (daysUntilExpiry < 0) computedStatus = 'EXPIRED';
        else if (daysUntilExpiry <= c.renewalReminderDays) computedStatus = 'EXPIRING_SOON';
        else computedStatus = 'ACTIVE';
      }
      return { ...c, computedStatus, daysUntilExpiry };
    });
  }

  async createCertification(actorId: string, workspaceId: string, dto: CreateCertificationDto) {
    const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_VIEW, {
      write: true,
      feature: 'hrms_learning',
      allowSelfServiceWhenRestricted: true,
    });
    const canManage = auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_LEARNING_MANAGE));
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    if (!canManage && dto.employeeId && dto.employeeId !== actorEmp?.id) {
      throw new ForbiddenException({
        code: 'CERTIFICATION_ACCESS_DENIED',
        message: 'You cannot record certifications for another employee.',
      });
    }
    const employeeId = canManage ? (dto.employeeId || actorEmp?.id) : actorEmp?.id;
    if (!employeeId) throw new BadRequestException({ code: 'EMPLOYEE_REQUIRED', message: 'employeeId is required.' });
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: [employeeId], field: 'employeeId', requireNotDeleted: true },
        { model: 'hrmsEmployeeDocument', ids: [dto.documentId], field: 'documentId' },
      ]);
    } else {
      const emp = await this.prisma.employee.findFirst({ where: { id: employeeId, workspaceId, deletedAt: null }, select: { id: true } });
      if (!emp) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid employeeId for this workspace.' });
      if (dto.documentId) {
        const doc = await this.prisma.hrmsEmployeeDocument.findFirst({ where: { id: dto.documentId, workspaceId }, select: { id: true } });
        if (!doc) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid documentId for this workspace.' });
      }
    }

    return this.prisma.hrmsEmployeeCertification.create({
      data: {
        workspaceId,
        employeeId,
        name: dto.name.trim(),
        issuingAuthority: dto.issuingAuthority.trim(),
        credentialId: dto.credentialId?.trim() || null,
        issueDate: new Date(dto.issueDate),
        expiryDate: dto.expiryDate ? new Date(dto.expiryDate) : null,
        renewalReminderDays: dto.renewalReminderDays ?? 30,
        documentId: dto.documentId || null,
        status: 'ACTIVE',
      },
    });
  }

  async listSuccessionPlans(actorId: string, workspaceId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_MANAGE, {
      feature: 'hrms_learning',
    });
    return this.prisma.hrmsSuccessionPlan.findMany({
      where: { workspaceId },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async upsertSuccessionPlan(actorId: string, workspaceId: string, dto: UpsertSuccessionPlanDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_MANAGE, {
      write: true,
      feature: 'hrms_learning',
    });
    const data = {
      criticalRoleTitle: dto.criticalRoleTitle.trim(),
      designationId: dto.designationId || null,
      departmentId: dto.departmentId || null,
      incumbentEmployeeId: dto.incumbentEmployeeId || null,
      riskOfLoss: (dto.riskOfLoss || 'MEDIUM').toUpperCase(),
      impactOfLoss: (dto.impactOfLoss || 'HIGH').toUpperCase(),
      candidatesJson: dto.candidatesJson as Prisma.InputJsonValue,
      notes: dto.notes?.trim() || null,
    };
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'hrmsDesignation', ids: [dto.designationId], field: 'designationId' },
        { model: 'department', ids: [dto.departmentId], field: 'departmentId' },
        { model: 'employee', ids: [dto.incumbentEmployeeId], field: 'incumbentEmployeeId', requireNotDeleted: true },
      ]);
    } else {
      if (dto.designationId) {
        const desig = await this.prisma.hrmsDesignation.findFirst({ where: { id: dto.designationId, workspaceId }, select: { id: true } });
        if (!desig) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid designationId for this workspace.' });
      }
      if (dto.departmentId) {
        const dept = await this.prisma.department.findFirst({ where: { id: dto.departmentId, workspaceId }, select: { id: true } });
        if (!dept) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid departmentId for this workspace.' });
      }
      if (dto.incumbentEmployeeId) {
        const emp = await this.prisma.employee.findFirst({ where: { id: dto.incumbentEmployeeId, workspaceId, deletedAt: null }, select: { id: true } });
        if (!emp) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid incumbentEmployeeId for this workspace.' });
      }
    }
    const row = dto.id
      ? this.tenantSecurity
        ? await this.tenantSecurity.atomicUpdateInWorkspace<any>('hrmsSuccessionPlan', dto.id, workspaceId, data, {
            resourceLabel: 'Succession plan',
            code: 'SUCCESSION_PLAN_NOT_FOUND',
          })
        : await (async () => {
            const existingPlan = await this.prisma.hrmsSuccessionPlan.findFirst({ where: { id: dto.id, workspaceId } });
            if (!existingPlan) throw new NotFoundException({ code: 'SUCCESSION_PLAN_NOT_FOUND', message: 'Succession plan not found.' });
            return this.prisma.hrmsSuccessionPlan.update({ where: { id: existingPlan.id }, data });
          })()
      : await this.prisma.hrmsSuccessionPlan.create({ data: { workspaceId, ...data } });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'LEARNING',
      action: 'SUCCESSION_PLAN_SAVED',
      resourceType: 'HrmsSuccessionPlan',
      resourceId: row.id,
      summary: `Saved succession plan for "${row.criticalRoleTitle}"`,
    });
    return row;
  }
}
