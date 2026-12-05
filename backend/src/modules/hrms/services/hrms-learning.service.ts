import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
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
    return dto.id
      ? this.prisma.hrmsSkill.update({ where: { id: dto.id }, data })
      : this.prisma.hrmsSkill.upsert({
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
    const existing = await this.prisma.hrmsRoleCompetency.findFirst({
      where: {
        workspaceId,
        skillId: dto.skillId,
        departmentId: dto.departmentId || null,
        designationId: dto.designationId || null,
      },
    });
    if (existing) {
      return this.prisma.hrmsRoleCompetency.update({
        where: { id: existing.id },
        data: { requiredLevel: dto.requiredLevel, isMandatory: dto.isMandatory ?? true },
      });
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
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_VIEW, {
      write: true,
      feature: 'hrms_learning',
      allowSelfServiceWhenRestricted: true,
    });
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const employeeId = dto.employeeId || actorEmp?.id;
    if (!employeeId) throw new BadRequestException({ code: 'EMPLOYEE_REQUIRED', message: 'employeeId is required.' });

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
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_VIEW, {
      feature: 'hrms_learning',
    });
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
        },
        select: { id: true, fullName: true, employeeCode: true, departmentId: true, designationId: true },
      }),
      this.prisma.hrmsEmployeeSkill.findMany({ where: { workspaceId } }),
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
      linkedSkillIds: (dto.linkedSkillIds || []) as Prisma.InputJsonValue,
      status: (dto.status || 'ACTIVE').toUpperCase(),
    };
    const row = dto.id
      ? await this.prisma.hrmsTrainingProgram.update({ where: { id: dto.id }, data })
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
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_MANAGE, {
      write: true,
      feature: 'hrms_learning',
    });
    const program = await this.prisma.hrmsTrainingProgram.findFirst({ where: { id: dto.programId, workspaceId } });
    if (!program) throw new NotFoundException({ code: 'PROGRAM_NOT_FOUND', message: 'Training program not found.' });

    const employees = await this.prisma.employee.findMany({
      where: { workspaceId, id: { in: dto.employeeIds }, deletedAt: null },
      select: { id: true, fullName: true, userId: true },
    });

    const created: any[] = [];
    for (const emp of employees) {
      const enrollment = await this.prisma.hrmsTrainingEnrollment.upsert({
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
      created.push(enrollment);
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
    return { enrolledCount: created.length, items: created };
  }

  async updateEnrollmentProgress(actorId: string, workspaceId: string, enrollmentId: string, dto: UpdateEnrollmentProgressDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_VIEW, {
      write: true,
      feature: 'hrms_learning',
      allowSelfServiceWhenRestricted: true,
    });
    const row = await this.prisma.hrmsTrainingEnrollment.findFirst({ where: { id: enrollmentId, workspaceId } });
    if (!row) throw new NotFoundException({ code: 'ENROLLMENT_NOT_FOUND', message: 'Training enrollment not found.' });
    const completed = dto.status === 'COMPLETED';
    return this.prisma.hrmsTrainingEnrollment.update({
      where: { id: row.id },
      data: {
        status: dto.status,
        progressPct: completed ? 100 : dto.progressPct ?? row.progressPct,
        score: dto.score !== undefined ? new Prisma.Decimal(dto.score) : row.score,
        completedAt: completed ? new Date() : null,
      },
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
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_LEARNING_VIEW, {
      write: true,
      feature: 'hrms_learning',
      allowSelfServiceWhenRestricted: true,
    });
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const employeeId = dto.employeeId || actorEmp?.id;
    if (!employeeId) throw new BadRequestException({ code: 'EMPLOYEE_REQUIRED', message: 'employeeId is required.' });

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
    const row = dto.id
      ? await this.prisma.hrmsSuccessionPlan.update({ where: { id: dto.id }, data })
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
