import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  CompensationComponentSpec,
  D,
  EmployeeStatutoryConfig,
  calculatePayrollItem,
  calculateRetroactiveArrears,
  evaluatePayrollFormula,
  maskCurrency,
  matchSalaryTemplate,
  roundMoney,
  sortComponentsByFormulaDependencies,
  toMoneyNumber,
  toMoneyString,
  validatePayrollFormula,
} from '../domain/payroll-calculator';
import {
  AssignEmployeeCompensationDto,
  PreviewPayrollFormulaDto,
  UpsertSalaryComponentDto,
  UpsertSalaryTemplateDto,
} from '../dto/hrms-payroll.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { HrmsStatutoryService } from './hrms-statutory.service';

const DEFAULT_SALARY_COMPONENTS = [
  {
    code: 'BASIC',
    name: 'Basic Salary',
    componentType: 'EARNING',
    subCategory: 'BASIC',
    payNature: 'FIXED',
    calcMethod: 'PERCENT_OF_CTC',
    defaultValue: 40,
    isTaxable: true,
    isPfWageEligible: true,
    isEsiWageEligible: true,
    isPtWageEligible: true,
    isProratedOnLop: true,
    includeInCtc: true,
    includeInGross: true,
    includeInNet: true,
    payslipOrder: 10,
    isSystem: true,
  },
  {
    code: 'HRA',
    name: 'House Rent Allowance (HRA)',
    componentType: 'EARNING',
    subCategory: 'HRA',
    payNature: 'FIXED',
    calcMethod: 'PERCENT_OF_BASIC',
    defaultValue: 50,
    isTaxable: true,
    isPfWageEligible: false,
    isEsiWageEligible: true,
    isPtWageEligible: true,
    isProratedOnLop: true,
    includeInCtc: true,
    includeInGross: true,
    includeInNet: true,
    payslipOrder: 20,
    isSystem: true,
  },
  {
    code: 'SPECIAL_ALLOWANCE',
    name: 'Special Allowance',
    componentType: 'EARNING',
    subCategory: 'ALLOWANCE',
    payNature: 'FIXED',
    calcMethod: 'FORMULA',
    defaultValue: 0,
    formulaExpression: 'MAX(0, GROSS - BASIC - HRA)',
    isTaxable: true,
    isPfWageEligible: false,
    isEsiWageEligible: true,
    isPtWageEligible: true,
    isProratedOnLop: true,
    includeInCtc: true,
    includeInGross: true,
    includeInNet: true,
    payslipOrder: 30,
    isSystem: true,
  },
  {
    code: 'PERFORMANCE_BONUS',
    name: 'Performance Bonus',
    componentType: 'EARNING',
    subCategory: 'BONUS',
    payNature: 'VARIABLE',
    calcMethod: 'FLAT_AMOUNT',
    defaultValue: 0,
    isTaxable: true,
    isPfWageEligible: false,
    isEsiWageEligible: false,
    isPtWageEligible: true,
    isProratedOnLop: false,
    includeInCtc: true,
    includeInGross: true,
    includeInNet: true,
    payslipOrder: 40,
    isSystem: true,
  },
  {
    code: 'OVERTIME_PAY',
    name: 'Overtime Allowance',
    componentType: 'EARNING',
    subCategory: 'OVERTIME',
    payNature: 'VARIABLE',
    calcMethod: 'HOURLY_RATE',
    defaultValue: 0,
    isTaxable: true,
    isPfWageEligible: false,
    isEsiWageEligible: true,
    isPtWageEligible: true,
    isProratedOnLop: false,
    includeInCtc: false,
    includeInGross: true,
    includeInNet: true,
    payslipOrder: 50,
    isSystem: true,
  },
  {
    code: 'PF_EMPLOYEE',
    name: 'Provident Fund (Employee)',
    componentType: 'DEDUCTION',
    subCategory: 'STATUTORY_PF',
    payNature: 'FIXED',
    calcMethod: 'STATUTORY_RULE',
    defaultValue: 12,
    isTaxable: false,
    isPfWageEligible: false,
    isEsiWageEligible: false,
    isPtWageEligible: false,
    isProratedOnLop: false,
    includeInCtc: false,
    includeInGross: false,
    includeInNet: true,
    payslipOrder: 210,
    isSystem: true,
  },
  {
    code: 'PF_EMPLOYER',
    name: 'Provident Fund (Employer)',
    componentType: 'EMPLOYER_CONTRIBUTION',
    subCategory: 'STATUTORY_PF',
    payNature: 'FIXED',
    calcMethod: 'STATUTORY_RULE',
    defaultValue: 12,
    isTaxable: false,
    isPfWageEligible: false,
    isEsiWageEligible: false,
    isPtWageEligible: false,
    isProratedOnLop: false,
    includeInCtc: true,
    includeInGross: false,
    includeInNet: false,
    payslipOrder: 310,
    isSystem: true,
  },
] as const;

@Injectable()
export class HrmsCompensationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    private readonly secretBox: SecretBoxService,
    private readonly statutory: HrmsStatutoryService,
    @Optional()
    @Inject(forwardRef(() => ApprovalEngineService))
    private readonly approvalEngine?: ApprovalEngineService,
  ) {}

  private sealComp(workspaceId: string, employeeId: string, kind: 'comp' | 'notes', value: unknown): string {
    return this.secretBox.seal(JSON.stringify(value), `hrms:${workspaceId}:${employeeId}:${kind}`);
  }

  private openComp<T>(workspaceId: string, employeeId: string, kind: 'comp' | 'notes', sealed?: string | null): T | null {
    if (!sealed) return null;
    try {
      return JSON.parse(this.secretBox.open(sealed, `hrms:${workspaceId}:${employeeId}:${kind}`)) as T;
    } catch {
      return null;
    }
  }

  async ensureDefaultComponents(workspaceId: string) {
    const count = await this.prisma.hrmsSalaryComponent.count({ where: { workspaceId, deletedAt: null } });
    if (count > 0) return;

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hrms_sal_comp_seed:${workspaceId}`}))`;
      const existing = await tx.hrmsSalaryComponent.count({ where: { workspaceId, deletedAt: null } });
      if (existing > 0) return;
      for (const comp of DEFAULT_SALARY_COMPONENTS) {
        await tx.hrmsSalaryComponent.create({
          data: {
            workspaceId,
            code: comp.code,
            name: comp.name,
            componentType: comp.componentType,
            subCategory: comp.subCategory,
            payNature: comp.payNature,
            calcMethod: comp.calcMethod,
            defaultValue: D(comp.defaultValue),
            formulaExpression: 'formulaExpression' in comp ? comp.formulaExpression : null,
            isTaxable: comp.isTaxable,
            isPfWageEligible: comp.isPfWageEligible,
            isEsiWageEligible: comp.isEsiWageEligible,
            isPtWageEligible: comp.isPtWageEligible,
            isProratedOnLop: comp.isProratedOnLop,
            includeInCtc: comp.includeInCtc,
            includeInGross: comp.includeInGross,
            includeInNet: comp.includeInNet,
            payslipOrder: comp.payslipOrder,
            isSystem: comp.isSystem,
          },
        });
      }
    });
  }

  // ============================================================================
  // Salary Components & Restricted Formula Validation
  // ============================================================================

  async listComponents(actorId: string, workspaceId: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_COMPENSATION_VIEW,
        PermissionKey.HRMS_COMPENSATION_MANAGE,
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_PAYROLL_SETTINGS_MANAGE,
      ],
      { feature: 'hrms_payroll' },
    );
    await this.ensureDefaultComponents(workspaceId);
    return this.prisma.hrmsSalaryComponent.findMany({
      where: { workspaceId, deletedAt: null },
      orderBy: [{ payslipOrder: 'asc' }, { code: 'asc' }],
    });
  }

  async upsertComponent(actorId: string, workspaceId: string, dto: UpsertSalaryComponentDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_COMPENSATION_MANAGE, PermissionKey.HRMS_PAYROLL_SETTINGS_MANAGE],
      { write: true, feature: 'hrms_payroll' },
    );
    await this.ensureDefaultComponents(workspaceId);

    const code = dto.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const existingAll = await this.prisma.hrmsSalaryComponent.findMany({
      where: { workspaceId, deletedAt: null },
      select: { id: true, code: true, formulaExpression: true },
    });
    const allCodes = Array.from(new Set([...existingAll.map((c) => c.code), code]));

    if (dto.calcMethod === 'FORMULA' || dto.formulaExpression?.trim()) {
      if (!dto.formulaExpression?.trim()) {
        throw new BadRequestException({ code: 'FORMULA_REQUIRED', message: 'Formula expression is required for FORMULA components.' });
      }
      validatePayrollFormula(dto.formulaExpression, allCodes);
      // Verify no dependency cycles across all workspace components
      const simulated = existingAll
        .filter((c) => c.id !== dto.id && c.code !== code)
        .map((c) => ({ code: c.code, formulaExpression: c.formulaExpression }));
      simulated.push({ code, formulaExpression: dto.formulaExpression });
      sortComponentsByFormulaDependencies(simulated);
    }

    const payload = {
      code,
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      componentType: dto.componentType,
      subCategory: dto.subCategory || 'ALLOWANCE',
      payNature: dto.payNature || 'FIXED',
      calcMethod: dto.calcMethod,
      defaultValue: D(dto.defaultValue ?? 0),
      formulaExpression: dto.formulaExpression?.trim() || null,
      isTaxable: dto.isTaxable ?? true,
      isPfWageEligible: dto.isPfWageEligible ?? false,
      isEsiWageEligible: dto.isEsiWageEligible ?? true,
      isPtWageEligible: dto.isPtWageEligible ?? true,
      isProratedOnLop: dto.isProratedOnLop ?? true,
      includeInCtc: dto.includeInCtc ?? true,
      includeInGross: dto.includeInGross ?? true,
      includeInNet: dto.includeInNet ?? true,
      showOnPayslip: dto.showOnPayslip ?? true,
      payslipOrder: dto.payslipOrder ?? 100,
      isActive: dto.isActive ?? true,
    };

    if (dto.id) {
      const existing = await this.prisma.hrmsSalaryComponent.findFirst({ where: { id: dto.id, workspaceId, deletedAt: null } });
      if (!existing) throw new NotFoundException({ code: 'COMPONENT_NOT_FOUND', message: 'Salary component not found in this workspace.' });
    }

    const row = dto.id
      ? await this.prisma.hrmsSalaryComponent.update({ where: { id: dto.id }, data: payload })
      : await this.prisma.hrmsSalaryComponent.upsert({
          where: { workspaceId_code: { workspaceId, code } },
          create: { workspaceId, ...payload },
          update: payload,
        });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'COMPENSATION',
      action: 'SALARY_COMPONENT_SAVED',
      resourceType: 'HrmsSalaryComponent',
      resourceId: row.id,
      summary: `Saved salary component ${row.code} (${row.componentType}, ${row.calcMethod})`,
    });

    return row;
  }

  async previewFormula(actorId: string, workspaceId: string, dto: PreviewPayrollFormulaDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_COMPENSATION_VIEW, PermissionKey.HRMS_COMPENSATION_MANAGE, PermissionKey.HRMS_PAYROLL_PREPARE],
      { feature: 'hrms_payroll' },
    );
    const existing = await this.prisma.hrmsSalaryComponent.findMany({
      where: { workspaceId, deletedAt: null },
      select: { code: true },
    });
    const extraCodes = existing.map((c) => c.code);
    const validation = validatePayrollFormula(dto.formulaExpression, extraCodes);
    const sample = {
      ANNUAL_CTC: 1200000,
      MONTHLY_CTC: 100000,
      CTC: 100000,
      GROSS: 95000,
      BASIC: 40000,
      HRA: 20000,
      PAYABLE_DAYS: 30,
      CALENDAR_DAYS: 30,
      WORKING_DAYS: 26,
      LOP_DAYS: 0,
      PAID_HOURS: 176,
      OVERTIME_HOURS: 0,
      HOURLY_RATE: 500,
      DAILY_RATE: 3200,
      TENURE_MONTHS: 18,
      ...(dto.sampleVariables || {}),
    };
    const result = evaluatePayrollFormula(dto.formulaExpression, sample, extraCodes);
    return {
      valid: true,
      referencedVariables: validation.variables,
      sampleInputs: sample,
      evaluatedResult: toMoneyString(result),
    };
  }

  // ============================================================================
  // Scoped Salary Templates
  // ============================================================================

  async listTemplates(actorId: string, workspaceId: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_COMPENSATION_VIEW,
        PermissionKey.HRMS_COMPENSATION_MANAGE,
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_PAYROLL_PREPARE,
      ],
      { feature: 'hrms_payroll' },
    );
    return this.prisma.hrmsSalaryTemplate.findMany({
      where: { workspaceId, deletedAt: null },
      orderBy: [{ priority: 'asc' }, { name: 'asc' }],
    });
  }

  async upsertTemplate(actorId: string, workspaceId: string, dto: UpsertSalaryTemplateDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_COMPENSATION_MANAGE],
      { write: true, feature: 'hrms_payroll' },
    );
    await this.ensureDefaultComponents(workspaceId);

    const code = dto.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    // Validate any inline formula expressions & dependency order
    const nodes = dto.components.map((c) => ({
      code: c.code.toUpperCase(),
      formulaExpression: c.formulaExpression || null,
    }));
    sortComponentsByFormulaDependencies(nodes);

    const data = {
      code,
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      wageType: dto.wageType || 'MONTHLY',
      currency: (dto.currency || 'INR').toUpperCase(),
      scopeType: dto.scopeType,
      designationId: dto.designationId || null,
      jobGradeId: dto.jobGradeId || null,
      departmentId: dto.departmentId || null,
      employmentType: dto.employmentType || null,
      employeeId: dto.employeeId || null,
      priority: dto.priority ?? 100,
      defaultAnnualCtc: dto.defaultAnnualCtc !== null && dto.defaultAnnualCtc !== undefined ? D(dto.defaultAnnualCtc) : null,
      components: dto.components as unknown as Prisma.InputJsonValue,
      isActive: dto.isActive ?? true,
    };

    if (dto.id) {
      const existing = await this.prisma.hrmsSalaryTemplate.findFirst({ where: { id: dto.id, workspaceId, deletedAt: null } });
      if (!existing) throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Salary template not found in this workspace.' });
    }

    const row = dto.id
      ? await this.prisma.hrmsSalaryTemplate.update({ where: { id: dto.id }, data })
      : await this.prisma.hrmsSalaryTemplate.upsert({
          where: { workspaceId_code: { workspaceId, code } },
          create: { workspaceId, ...data },
          update: data,
        });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'COMPENSATION',
      action: 'SALARY_TEMPLATE_SAVED',
      resourceType: 'HrmsSalaryTemplate',
      resourceId: row.id,
      summary: `Saved salary template ${row.code} (${row.scopeType}, ${row.wageType})`,
    });

    return row;
  }

  // ============================================================================
  // Employee Compensation, Masking/Audited Reveal & Retroactive Revisions
  // ============================================================================

  async listEmployeeCompensations(
    actorId: string,
    workspaceId: string,
    filters?: { search?: string; departmentId?: string; wageType?: string; reveal?: string },
    reqMeta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_COMPENSATION_VIEW, PermissionKey.HRMS_COMPENSATION_MANAGE],
      { feature: 'hrms_payroll' },
    );

    const reveal = filters?.reveal === 'true';
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);

    const employees = await this.prisma.employee.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        archivedAt: null,
        ...(visibleIds !== null ? { id: { in: visibleIds } } : {}),
        ...(filters?.departmentId && filters.departmentId !== 'ALL' ? { departmentId: filters.departmentId } : {}),
        ...(filters?.search?.trim()
          ? {
              OR: [
                { fullName: { contains: filters.search.trim(), mode: 'insensitive' } },
                { employeeCode: { contains: filters.search.trim(), mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        department: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true, state: true } },
        designationRef: { select: { id: true, name: true } },
        jobGrade: { select: { id: true, name: true, code: true } },
        compensations: {
          where: { status: { in: ['ACTIVE', 'SCHEDULED'] } },
          orderBy: [{ status: 'asc' }, { version: 'desc' }],
          take: 2,
          include: { template: { select: { id: true, code: true, name: true } } },
        },
        payrollArrears: {
          where: { status: 'PENDING_PAYOUT' },
          select: { id: true, periodKey: true, netArrearAmount: true },
        },
      },
      orderBy: { fullName: 'asc' },
    });

    const templates = await this.prisma.hrmsSalaryTemplate.findMany({
      where: { workspaceId, isActive: true, deletedAt: null },
    });

    if (reveal) {
      await this.audit.log({
        workspaceId,
        actorId,
        category: 'COMPENSATION',
        action: 'COMPENSATION_DIRECTORY_REVEALED',
        resourceType: 'HrmsEmployeeCompensation',
        summary: `Revealed salary figures for ${employees.length} employee records in compensation directory`,
        ipAddress: reqMeta?.ipAddress || null,
        userAgent: reqMeta?.userAgent || null,
      });
    }

    const filtered = employees.filter((e) => {
      const activeComp = e.compensations.find((c) => c.status === 'ACTIVE') || e.compensations[0];
      if (filters?.wageType && filters.wageType !== 'ALL') {
        return activeComp?.wageType === filters.wageType;
      }
      return true;
    });

    return {
      masked: !reveal,
      items: filtered.map((emp) => {
        const activeComp = emp.compensations.find((c) => c.status === 'ACTIVE') || emp.compensations[0] || null;
        const suggestedTpl = !activeComp
          ? matchSalaryTemplate(templates, {
              id: emp.id,
              designationId: emp.designationId,
              jobGradeId: emp.jobGradeId,
              departmentId: emp.departmentId,
              employmentType: emp.employmentType,
            })
          : null;
        const pendingArrearsTotal = emp.payrollArrears.reduce((acc, a) => acc.plus(D(a.netArrearAmount)), D(0));
        const curr = activeComp?.currency || 'INR';

        return {
          employee: {
            id: emp.id,
            employeeCode: emp.employeeCode,
            fullName: emp.fullName,
            status: emp.status,
            employmentType: emp.employmentType,
            designation: emp.designationRef?.name || emp.designation,
            department: emp.department,
            branch: emp.branch,
            jobGrade: emp.jobGrade,
            hasBankDetails: Boolean(emp.bankDetailsEncrypted),
          },
          suggestedTemplate: suggestedTpl ? { id: suggestedTpl.id, code: suggestedTpl.code, name: suggestedTpl.name } : null,
          pendingArrearsCount: emp.payrollArrears.length,
          pendingArrearsTotal: reveal ? toMoneyString(pendingArrearsTotal) : maskCurrency(curr),
          compensation: activeComp
            ? {
                id: activeComp.id,
                version: activeComp.version,
                status: activeComp.status,
                wageType: activeComp.wageType,
                currency: curr,
                taxRegime: activeComp.taxRegime,
                effectiveFrom: activeComp.effectiveFrom,
                template: activeComp.template,
                annualCtc: reveal ? toMoneyString(activeComp.annualCtc) : maskCurrency(curr),
                monthlyCtc: reveal ? toMoneyString(activeComp.monthlyCtc) : maskCurrency(curr),
                monthlyGross: reveal ? toMoneyString(activeComp.monthlyGross) : maskCurrency(curr),
                monthlyNetEstimate: reveal ? toMoneyString(activeComp.monthlyNetEstimate) : maskCurrency(curr),
                fixedAnnualAmount: reveal ? toMoneyString(activeComp.fixedAnnualAmount) : maskCurrency(curr),
                variableAnnualTarget: reveal ? toMoneyString(activeComp.variableAnnualTarget) : maskCurrency(curr),
                hourlyRate: activeComp.hourlyRate ? (reveal ? activeComp.hourlyRate.toString() : maskCurrency(curr)) : null,
                dailyRate: activeComp.dailyRate ? (reveal ? activeComp.dailyRate.toString() : maskCurrency(curr)) : null,
                statutoryConfig: activeComp.statutoryConfig,
              }
            : null,
        };
      }),
    };
  }

  async getEmployeeCompensationDetail(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    reqMeta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    // Allow either explicit HRMS_COMPENSATION_VIEW OR self-service HRMS_PAYSLIPS_SELF_VIEW strictly for own employee record
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_COMPENSATION_VIEW, PermissionKey.HRMS_COMPENSATION_MANAGE, PermissionKey.HRMS_PAYSLIPS_SELF_VIEW],
      { feature: 'hrms_payslips', allowSelfServiceWhenRestricted: true },
    );

    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
      include: {
        department: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true, state: true } },
        designationRef: { select: { id: true, name: true } },
        jobGrade: { select: { id: true, name: true } },
      },
    });
    if (!employee) {
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });
    }

    const isSelf = Boolean(employee.userId && employee.userId === actorId);
    const hasCompAdminPerm =
      auth.matchedPermission === PermissionKey.HRMS_COMPENSATION_VIEW ||
      auth.matchedPermission === PermissionKey.HRMS_COMPENSATION_MANAGE;

    if (!hasCompAdminPerm && !isSelf) {
      throw new ForbiddenException({
        code: 'COMPENSATION_ACCESS_DENIED',
        message: 'You are not authorized to view another employee’s salary structure.',
      });
    }
    await this.access.assertEmployeeInScope(actorId, workspaceId, auth.scope, employee, 'COMPENSATION_ACCESS_DENIED');

    const [history, revisions, arrears] = await Promise.all([
      this.prisma.hrmsEmployeeCompensation.findMany({
        where: { workspaceId, employeeId },
        orderBy: { version: 'desc' },
        include: { template: { select: { id: true, code: true, name: true } } },
      }),
      this.prisma.hrmsSalaryRevision.findMany({
        where: { workspaceId, employeeId },
        orderBy: { effectiveFrom: 'desc' },
      }),
      this.prisma.hrmsPayrollArrear.findMany({
        where: { workspaceId, employeeId },
        orderBy: { periodKey: 'desc' },
      }),
    ]);

    await Promise.all([
      this.prisma.hrmsPayslipAccessLog.create({
        data: {
          workspaceId,
          employeeId,
          actorId,
          action: 'REVEAL_COMPENSATION',
          ipAddress: reqMeta?.ipAddress || null,
          userAgent: reqMeta?.userAgent || null,
          metadata: { isSelf },
        },
      }),
      this.audit.log({
        workspaceId,
        actorId,
        employeeId,
        category: 'COMPENSATION',
        action: 'COMPENSATION_VIEWED',
        resourceType: 'HrmsEmployeeCompensation',
        resourceId: history[0]?.id || employeeId,
        summary: `Viewed compensation structure & history for ${employee.employeeCode} (${employee.fullName})`,
        ipAddress: reqMeta?.ipAddress || null,
        userAgent: reqMeta?.userAgent || null,
      }),
    ]);

    return {
      employee: {
        id: employee.id,
        employeeCode: employee.employeeCode,
        fullName: employee.fullName,
        designation: employee.designationRef?.name || employee.designation,
        department: employee.department,
        branch: employee.branch,
        jobGrade: employee.jobGrade,
        joiningDate: employee.joiningDate,
        employmentType: employee.employmentType,
      },
      history: history.map((c) => ({
        ...c,
        annualCtc: toMoneyString(c.annualCtc),
        monthlyCtc: toMoneyString(c.monthlyCtc),
        monthlyGross: toMoneyString(c.monthlyGross),
        monthlyNetEstimate: toMoneyString(c.monthlyNetEstimate),
        fixedAnnualAmount: toMoneyString(c.fixedAnnualAmount),
        variableAnnualTarget: toMoneyString(c.variableAnnualTarget),
        components: this.openComp<CompensationComponentSpec[]>(workspaceId, employeeId, 'comp', c.componentsEncrypted) || [],
        notes: isSelf ? null : this.openComp<string>(workspaceId, employeeId, 'notes', c.notesEncrypted),
        componentsEncrypted: undefined,
        notesEncrypted: undefined,
      })),
      revisions: revisions.map((r) => ({
        ...r,
        previousAnnualCtc: toMoneyString(r.previousAnnualCtc),
        newAnnualCtc: toMoneyString(r.newAnnualCtc),
        incrementAmount: toMoneyString(r.incrementAmount),
        incrementPct: r.incrementPct.toString(),
        totalArrearsAmount: toMoneyString(r.totalArrearsAmount),
      })),
      arrears: arrears.map((a) => ({
        ...a,
        deltaBasic: toMoneyString(a.deltaBasic),
        deltaGross: toMoneyString(a.deltaGross),
        netArrearAmount: toMoneyString(a.netArrearAmount),
      })),
    };
  }

  /**
   * Assigns an initial salary structure or records an effective-dated salary revision/increment.
   * Automatically computes retroactive arrears against finalized past payroll runs when effectiveFrom is in the past.
   */
  async assignOrReviseCompensation(actorId: string, workspaceId: string, dto: AssignEmployeeCompensationDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_COMPENSATION_MANAGE],
      { write: true, feature: 'hrms_payroll' },
    );
    await this.ensureDefaultComponents(workspaceId);

    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, workspaceId, deletedAt: null },
      include: { branch: { select: { state: true } } },
    });
    if (!employee) {
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });
    }

    const [allComponents, settings, template] = await Promise.all([
      this.prisma.hrmsSalaryComponent.findMany({ where: { workspaceId, deletedAt: null, isActive: true } }),
      this.statutory.ensureSettings(workspaceId),
      dto.templateId
        ? this.prisma.hrmsSalaryTemplate.findFirst({ where: { id: dto.templateId, workspaceId, deletedAt: null } })
        : Promise.resolve(null),
    ]);

    const compByCode = new Map(allComponents.map((c) => [c.code.toUpperCase(), c]));
    const sourceLines =
      dto.components && dto.components.length > 0
        ? dto.components
        : template
          ? ((template.components as unknown as Array<any>) || [])
          : allComponents
              .filter((c) => ['BASIC', 'HRA', 'SPECIAL_ALLOWANCE'].includes(c.code))
              .map((c) => ({
                code: c.code,
                calcMethod: c.calcMethod,
                value: Number(c.defaultValue),
                formulaExpression: c.formulaExpression,
              }));

    const resolvedSpecs: CompensationComponentSpec[] = sourceLines.map((line) => {
      const meta = compByCode.get(String(line.code).toUpperCase());
      return {
        code: String(line.code).toUpperCase(),
        name: line.name || meta?.name || String(line.code),
        componentType: (line.componentType || meta?.componentType || 'EARNING') as CompensationComponentSpec['componentType'],
        subCategory: line.subCategory || meta?.subCategory || 'ALLOWANCE',
        payNature: (meta?.payNature || 'FIXED') as 'FIXED' | 'VARIABLE',
        calcMethod: line.calcMethod || meta?.calcMethod || 'FLAT_AMOUNT',
        value: line.value ?? Number(meta?.defaultValue ?? 0),
        formulaExpression: line.formulaExpression ?? meta?.formulaExpression ?? null,
        isTaxable: meta?.isTaxable ?? true,
        isPfWageEligible: meta?.isPfWageEligible ?? (String(line.code).toUpperCase() === 'BASIC'),
        isEsiWageEligible: meta?.isEsiWageEligible ?? true,
        isPtWageEligible: meta?.isPtWageEligible ?? true,
        isProratedOnLop: meta?.isProratedOnLop ?? true,
        includeInCtc: meta?.includeInCtc ?? true,
        includeInGross: meta?.includeInGross ?? true,
        includeInNet: meta?.includeInNet ?? true,
        showOnPayslip: meta?.showOnPayslip ?? true,
      };
    });

    // Validate formulas and dependency order
    sortComponentsByFormulaDependencies(resolvedSpecs);

    const annualCtc = roundMoney(D(dto.annualCtc), 'TWO_DECIMALS');
    const monthlyCtc = roundMoney(annualCtc.dividedBy(12), 'TWO_DECIMALS');
    const variableAnnual = roundMoney(D(dto.variableAnnualTarget || 0), 'TWO_DECIMALS');
    const fixedAnnual = roundMoney(annualCtc.minus(variableAnnual), 'TWO_DECIMALS');
    const monthlyGrossTarget = dto.monthlyGross
      ? roundMoney(D(dto.monthlyGross), 'TWO_DECIMALS')
      : roundMoney(fixedAnnual.dividedBy(12), 'TWO_DECIMALS');

    const statConfig: EmployeeStatutoryConfig = {
      pfApplicable: true,
      pfRestrictToCeiling: true,
      esiApplicable: true,
      ptApplicable: true,
      tdsApplicable: true,
      taxRegime: (dto.taxRegime || 'NEW') as 'NEW' | 'OLD' | 'CUSTOM',
      ...(dto.statutoryConfig || {}),
    };

    const effectiveFrom = new Date(dto.effectiveFrom);
    const statResolved = await this.statutory.resolveEffectiveStatutoryRules(workspaceId, effectiveFrom, false);

    // Preview one full month to compute accurate monthlyGross & monthlyNetEstimate
    const preview = calculatePayrollItem({
      wageType: dto.wageType as 'MONTHLY' | 'HOURLY' | 'DAILY',
      annualCtc,
      monthlyGrossTarget,
      hourlyRate: dto.hourlyRate ?? null,
      dailyRate: dto.dailyRate ?? null,
      overtimeHourlyMultiplier: dto.overtimeHourlyMultiplier ?? 1.5,
      lopDayBasis: (settings.lopDayBasis as any) || 'CALENDAR_DAYS',
      roundingMode: (settings.roundingMode as any) || 'NEAREST_UNIT',
      calendarDays: 30,
      workingDays: settings.standardWorkingDays,
      payableDays: 30,
      lopDays: 0,
      paidHours: D(settings.standardWorkingDays).times(D(settings.standardDailyHours)),
      standardDailyHours: settings.standardDailyHours,
      components: resolvedSpecs,
      statutoryEnabled: settings.statutoryEnabled,
      calendarMonth: effectiveFrom.getUTCMonth() + 1,
      branchState: employee.branch?.state || null,
      empStatutory: statConfig,
      pfRule: (statResolved.rules.pf?.config as any) || null,
      esiRule: (statResolved.rules.esi?.config as any) || null,
      ptRule: (statResolved.rules.pt?.config as any) || null,
      tdsRule: (statResolved.rules.tds?.config as any) || null,
    });

    const result = await this.prisma.$transaction(async (tx) => {
      const prior = await tx.hrmsEmployeeCompensation.findFirst({
        where: { workspaceId, employeeId: employee.id, status: 'ACTIVE' },
        orderBy: { version: 'desc' },
      });
      const latestVersionRow = await tx.hrmsEmployeeCompensation.findFirst({
        where: { workspaceId, employeeId: employee.id },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const nextVersion = (latestVersionRow?.version || 0) + 1;

      const needsApproval = Boolean(dto.submitForApproval && prior);
      const compStatus = needsApproval ? 'SCHEDULED' : 'ACTIVE';

      if (!needsApproval && prior) {
        await tx.hrmsEmployeeCompensation.update({
          where: { id: prior.id },
          data: {
            status: 'SUPERSEDED',
            effectiveTo: new Date(effectiveFrom.getTime() - 86_400_000),
          },
        });
      }

      const comp = await tx.hrmsEmployeeCompensation.create({
        data: {
          workspaceId,
          employeeId: employee.id,
          templateId: dto.templateId || null,
          version: nextVersion,
          wageType: dto.wageType,
          currency: (dto.currency || settings.currency || 'INR').toUpperCase(),
          annualCtc,
          monthlyCtc,
          monthlyGross: preview.grossPay.greaterThan(0) ? preview.grossPay : monthlyGrossTarget,
          monthlyNetEstimate: preview.netPay,
          fixedAnnualAmount: fixedAnnual,
          variableAnnualTarget: variableAnnual,
          hourlyRate: dto.hourlyRate !== null && dto.hourlyRate !== undefined ? D(dto.hourlyRate) : null,
          dailyRate: dto.dailyRate !== null && dto.dailyRate !== undefined ? D(dto.dailyRate) : null,
          overtimeHourlyMultiplier: D(dto.overtimeHourlyMultiplier ?? 1.5),
          taxRegime: statConfig.taxRegime || 'NEW',
          statutoryConfig: statConfig as unknown as Prisma.InputJsonValue,
          componentsEncrypted: this.sealComp(workspaceId, employee.id, 'comp', resolvedSpecs),
          notesEncrypted: dto.notes ? this.sealComp(workspaceId, employee.id, 'notes', dto.notes) : null,
          effectiveFrom,
          status: compStatus,
          revisionReason: dto.revisionReason.trim(),
          createdById: actorId,
          approvedById: needsApproval ? null : actorId,
        },
      });

      const prevCtc = prior ? D(prior.annualCtc) : D(0);
      const incAmt = annualCtc.minus(prevCtc).toDecimalPlaces(2);
      const incPct = prevCtc.greaterThan(0)
        ? incAmt.dividedBy(prevCtc).times(100).toDecimalPlaces(4)
        : D(0);

      // Compute retroactive arrears if effectiveFrom is prior to already-finalized payroll runs
      let arrearRows: ReturnType<typeof calculateRetroactiveArrears> = [];
      if (dto.computeArrears !== false && prior) {
        const finalizedItems = await tx.hrmsPayrollRunItem.findMany({
          where: {
            workspaceId,
            employeeId: employee.id,
            payrollRun: {
              status: 'FINALIZED',
              runType: 'REGULAR',
              reversedByRunId: null,
              periodEnd: { gte: effectiveFrom },
            },
          },
          include: {
            payrollRun: { select: { periodKey: true } },
          },
          orderBy: { payrollRun: { periodStart: 'asc' } },
        });

        if (finalizedItems.length > 0) {
          arrearRows = calculateRetroactiveArrears({
            newMonthlyBasic: preview.basicPay,
            newMonthlyGross: preview.grossPay,
            newMonthlyEmployerContribution: preview.employerContributions,
            historicalFinalizedItems: finalizedItems.map((fi) => ({
              periodKey: fi.payrollRun.periodKey,
              payableDays: fi.payableDays,
              calendarDays: fi.calendarDays,
              basicPay: fi.basicPay,
              grossPay: fi.grossPay,
              employerContributions: fi.employerContributions,
            })),
          });
        }
      }

      const totalArrears = arrearRows.reduce((acc, a) => acc.plus(a.netArrearAmount), D(0)).toDecimalPlaces(2);

      const revision = await tx.hrmsSalaryRevision.create({
        data: {
          workspaceId,
          employeeId: employee.id,
          previousCompensationId: prior?.id || null,
          newCompensationId: comp.id,
          revisionType: dto.revisionType || (prior ? 'INCREMENT' : 'INITIAL'),
          effectiveFrom,
          previousAnnualCtc: prevCtc,
          newAnnualCtc: annualCtc,
          incrementAmount: incAmt,
          incrementPct: incPct,
          arrearsApplicable: arrearRows.length > 0,
          arrearsFromDate: arrearRows.length > 0 ? effectiveFrom : null,
          totalArrearsAmount: totalArrears,
          reason: dto.revisionReason.trim(),
          status: needsApproval ? 'PENDING_APPROVAL' : 'APPROVED',
          createdById: actorId,
          approvedById: needsApproval ? null : actorId,
          approvedAt: needsApproval ? null : new Date(),
        },
      });

      for (const ar of arrearRows) {
        await tx.hrmsPayrollArrear.create({
          data: {
            workspaceId,
            employeeId: employee.id,
            revisionId: revision.id,
            periodKey: ar.periodKey,
            deltaBasic: ar.deltaBasic,
            deltaGross: ar.deltaGross,
            deltaEmployerContribution: ar.deltaEmployerContribution,
            netArrearAmount: ar.netArrearAmount,
            breakdown: ar.breakdown as Prisma.InputJsonValue,
            status: 'PENDING_PAYOUT',
          },
        });
      }

      return { comp, revision, arrearsCount: arrearRows.length, totalArrears };
    });

    if (dto.submitForApproval && result.revision.status === 'PENDING_APPROVAL' && this.approvalEngine) {
      try {
        const req = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `salary_revision:${result.revision.id}`,
          module: 'HRMS',
          entityType: 'HRMS_SALARY_REVISION',
          entityId: result.revision.id,
          departmentId: employee.departmentId || null,
          title: `Salary Revision: ${employee.fullName} (${result.revision.revisionType})`,
          remarks: dto.revisionReason.trim(),
          idempotencyKey: `hrms_salary_rev:${result.revision.id}`,
          pendingChange: {
            type: 'HRMS_WORKFORCE',
            entityType: 'HRMS_SALARY_REVISION',
            entityId: result.revision.id,
          },
          skipReadiness: true,
        });
        if (req?.id) {
          await this.prisma.hrmsSalaryRevision.update({
            where: { id: result.revision.id },
            data: { approvalRequestId: req.id },
          });
        }
      } catch {
        // Direct approval remains available
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: employee.id,
      category: 'COMPENSATION',
      action: 'COMPENSATION_ASSIGNED',
      resourceType: 'HrmsEmployeeCompensation',
      resourceId: result.comp.id,
      summary: `Assigned compensation v${result.comp.version} (${result.revision.revisionType}) for ${employee.employeeCode}; arrears=${toMoneyString(result.totalArrears)}`,
    });

    return {
      compensation: {
        ...result.comp,
        annualCtc: toMoneyString(result.comp.annualCtc),
        monthlyGross: toMoneyString(result.comp.monthlyGross),
        monthlyNetEstimate: toMoneyString(result.comp.monthlyNetEstimate),
        componentsEncrypted: undefined,
        notesEncrypted: undefined,
      },
      revision: {
        ...result.revision,
        previousAnnualCtc: toMoneyString(result.revision.previousAnnualCtc),
        newAnnualCtc: toMoneyString(result.revision.newAnnualCtc),
        incrementAmount: toMoneyString(result.revision.incrementAmount),
        totalArrearsAmount: toMoneyString(result.revision.totalArrearsAmount),
      },
      arrearsGeneratedCount: result.arrearsCount,
      preview: {
        monthlyBasic: toMoneyString(preview.basicPay),
        monthlyGross: toMoneyString(preview.grossPay),
        monthlyDeductions: toMoneyString(preview.totalDeductions),
        monthlyNetEstimate: toMoneyString(preview.netPay),
        monthlyEmployerContributions: toMoneyString(preview.employerContributions),
        monthlyCtcCost: toMoneyString(preview.ctcForPeriod),
      },
    };
  }

  /** Idempotent Approval Engine callback for pending salary revisions. */
  async reconcileRevisionApproval(
    revisionId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    _comment?: string | null,
  ) {
    const rev = await this.prisma.hrmsSalaryRevision.findUnique({ where: { id: revisionId } });
    if (!rev || rev.status !== 'PENDING_APPROVAL') return rev;

    await this.prisma.$transaction(async (tx) => {
      if (outcome === 'APPROVED') {
        if (rev.previousCompensationId) {
          await tx.hrmsEmployeeCompensation.update({
            where: { id: rev.previousCompensationId },
            data: { status: 'SUPERSEDED', effectiveTo: new Date(rev.effectiveFrom.getTime() - 86_400_000) },
          });
        }
        await tx.hrmsEmployeeCompensation.update({
          where: { id: rev.newCompensationId },
          data: { status: 'ACTIVE', approvedById: actorId },
        });
        await tx.hrmsSalaryRevision.update({
          where: { id: rev.id },
          data: { status: 'APPROVED', approvedById: actorId, approvedAt: new Date() },
        });
      } else {
        await tx.hrmsEmployeeCompensation.update({
          where: { id: rev.newCompensationId },
          data: { status: 'ARCHIVED' },
        });
        await tx.hrmsPayrollArrear.updateMany({
          where: { revisionId: rev.id, status: 'PENDING_PAYOUT' },
          data: { status: 'CANCELLED' },
        });
        await tx.hrmsSalaryRevision.update({
          where: { id: rev.id },
          data: { status: 'REJECTED' },
        });
      }
    });

    return rev;
  }

  /** Internal helper for Payroll Runs & PDF services to open encrypted component lines. */
  openCompensationComponents(workspaceId: string, employeeId: string, componentsEncrypted: string): CompensationComponentSpec[] {
    return this.openComp<CompensationComponentSpec[]>(workspaceId, employeeId, 'comp', componentsEncrypted) || [];
  }

  /** Quick preview helper for tests or UI */
  computeCompensationSummaryNumbers(comp: { annualCtc: Prisma.Decimal.Value; monthlyGross: Prisma.Decimal.Value }) {
    return {
      annualCtc: toMoneyNumber(comp.annualCtc),
      monthlyGross: toMoneyNumber(comp.monthlyGross),
    };
  }
}
