import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { dec, roundDec } from '../../../common/utils/decimal.util';
import { PrismaService } from '../../../core/database/prisma.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { OutboxService } from '../../events/services/outbox.service';
import { HierarchyService } from '../../approvals/hierarchy/hierarchy.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  acquireHierarchyLock,
  assertValidReportingMutations,
  resolveAncestorChainUserIds,
} from '../../hr/hierarchy-graph.helper';
import {
  HRMS_SEAT_COUNTED_STATUSES,
  maskSensitiveValue,
  sanitizeCsvCell,
} from '../constants/hrms.constants';
import {
  ArchiveEmployeeDto,
  BulkEmployeeActionDto,
  BulkImportEmployeesDto,
  CreateHrmsEmployeeDto,
  TransferOrPromoteEmployeeDto,
  UpdateHrmsEmployeeDto,
} from '../dto/hrms.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { releaseEmployeeExitLeavesInTx } from './hrms-leave-lifecycle.helper';
import { AttendanceReconciliationService } from '../../hr/services/attendance-reconciliation.service';
import { resolveAttendancePolicy } from '../../hr/domain/attendance-calculator';
import {
  categorizeOvertimeMinutes,
  computeLateDeductionDays,
  computeShiftAndWorkAllowances,
  computeUnifiedPayableAndLop,
  evaluateCompOffLotsFifo,
  resolveLeaveDurationUnits,
} from '../domain/hrms-attendance-integration.domain';
import { eachDateKey, formatDateKeyInTz, resolveTimeZone } from '../domain/workforce-calculator';

const EMPLOYEE_LIST_INCLUDE = {
  user: { select: { id: true, displayName: true, avatarUrl: true, phoneNumber: true, email: true } },
  membership: {
    select: {
      id: true,
      status: true,
      memberType: true,
      role: { select: { id: true, name: true, key: true } },
    },
  },
  department: { select: { id: true, name: true, code: true, color: true } },
  team: { select: { id: true, name: true, code: true } },
  branch: { select: { id: true, name: true, code: true, city: true, country: true } },
  legalEntity: { select: { id: true, name: true, code: true } },
  designationRef: { select: { id: true, name: true, code: true, level: true } },
  jobGrade: { select: { id: true, name: true, code: true, rankOrder: true } },
  category: { select: { id: true, name: true, code: true, color: true } },
  primaryManagerEmployee: {
    select: { id: true, employeeCode: true, fullName: true, designation: true, avatarUrl: true, userId: true },
  },
  secondaryManagerEmployee: {
    select: { id: true, employeeCode: true, fullName: true, designation: true, avatarUrl: true, userId: true },
  },
  _count: {
    select: {
      directReportEmployees: true,
      documents: true,
    },
  },
} as const;

export interface EmployeeListFilters {
  search?: string;
  status?: string;
  employmentType?: string;
  departmentId?: string;
  branchId?: string;
  legalEntityId?: string;
  teamId?: string;
  categoryId?: string;
  hasLoginAccount?: string; // 'true' | 'false'
  tag?: string;
  includeArchived?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

@Injectable()
export class HrmsEmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    private readonly secretBox: SecretBoxService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() @Inject(forwardRef(() => HierarchyService)) private readonly hierarchy?: HierarchyService,
    @Optional() private readonly attendanceReconciliation?: AttendanceReconciliationService,
  ) {}

  private sealJson(workspaceId: string, employeeId: string, kind: 'bank' | 'conf', value: unknown): string {
    return this.secretBox.seal(JSON.stringify(value), `hrms:${workspaceId}:${employeeId}:${kind}`);
  }

  private openJson<T>(workspaceId: string, employeeId: string, kind: 'bank' | 'conf', sealed?: string | null): T | null {
    if (!sealed) return null;
    try {
      return JSON.parse(this.secretBox.open(sealed, `hrms:${workspaceId}:${employeeId}:${kind}`)) as T;
    } catch {
      return null;
    }
  }

  private async generateEmployeeCode(workspaceId: string, tx: Prisma.TransactionClient | PrismaService = this.prisma): Promise<string> {
    const settings = await tx.hrmsWorkspaceSettings.findUnique({ where: { workspaceId } });
    const prefix = settings?.employeeCodePrefix || 'EMP-';
    const padding = settings?.employeeCodePadding || 4;
    const count = await tx.employee.count({ where: { workspaceId } });
    let seq = count + 1;
    while (seq < count + 5000) {
      const code = `${prefix}${String(seq).padStart(padding, '0')}`;
      const existing = await tx.employee.findUnique({
        where: { workspaceId_employeeCode: { workspaceId, employeeCode: code } },
        select: { id: true },
      });
      if (!existing) return code;
      seq++;
    }
    return `${prefix}${Date.now().toString(36).toUpperCase()}`;
  }

  /** Prevents circular primary reporting chains across employee records (even without login accounts). */
  async assertNoEmployeeManagerCycle(
    workspaceId: string,
    employeeId: string,
    primaryManagerEmployeeId: string | null | undefined,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
    extra?: { secondaryManagerEmployeeId?: string | null; reportingManagerId?: string | null },
  ): Promise<void> {
    if (
      primaryManagerEmployeeId === undefined &&
      extra?.secondaryManagerEmployeeId === undefined &&
      extra?.reportingManagerId === undefined
    ) {
      return;
    }
    await assertValidReportingMutations(
      db,
      workspaceId,
      [
        {
          employeeId,
          primaryManagerEmployeeId,
          ...(extra || {}),
        },
      ],
      { allowUnlinkedEmployeeManager: true },
    );
  }

  private stripConfidentialFromSummary(emp: any) {
    const { bankDetailsEncrypted, confidentialInfoEncrypted, ...rest } = emp;
    return {
      ...rest,
      hasLoginAccount: Boolean(emp.userId),
      hasBankDetails: Boolean(bankDetailsEncrypted),
      hasConfidentialInfo: Boolean(confidentialInfoEncrypted),
    };
  }

  /**
   * Lists workspace employees with rich filtering, search, sorting and pagination.
   */
  async listDirectory(actorId: string, workspaceId: string, filters: EmployeeListFilters = {}) {
    const { scope } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_DIRECTORY_VIEW, {
      feature: 'hrms_directory',
      allowSelfServiceWhenRestricted: true,
    });
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleIds !== null && visibleIds.length === 0) {
      return { items: [], total: 0, page: 1, pageSize: 25, totalPages: 1 };
    }

    const where: Prisma.EmployeeWhereInput = {
      workspaceId,
      deletedAt: null,
      ...(visibleIds !== null ? { id: { in: visibleIds } } : {}),
      ...(filters.includeArchived === 'true' ? {} : { archivedAt: null }),
    };

    if (filters.status && filters.status !== 'ALL') {
      where.status = filters.status;
    }
    if (filters.employmentType && filters.employmentType !== 'ALL') {
      where.employmentType = filters.employmentType;
    }
    if (filters.departmentId && filters.departmentId !== 'ALL') {
      where.departmentId = filters.departmentId;
    }
    if (filters.branchId && filters.branchId !== 'ALL') {
      where.branchId = filters.branchId;
    }
    if (filters.legalEntityId && filters.legalEntityId !== 'ALL') {
      where.legalEntityId = filters.legalEntityId;
    }
    if (filters.teamId && filters.teamId !== 'ALL') {
      where.teamId = filters.teamId;
    }
    if (filters.categoryId && filters.categoryId !== 'ALL') {
      where.categoryId = filters.categoryId;
    }
    if (filters.hasLoginAccount === 'true') {
      where.userId = { not: null };
    } else if (filters.hasLoginAccount === 'false') {
      where.userId = null;
    }
    if (filters.tag?.trim()) {
      where.tags = { has: filters.tag.trim() };
    }
    if (filters.search?.trim()) {
      const q = filters.search.trim();
      where.OR = [
        { fullName: { contains: q, mode: 'insensitive' } },
        { employeeCode: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { workEmail: { contains: q, mode: 'insensitive' } },
        { phoneNumber: { contains: q, mode: 'insensitive' } },
        { designation: { contains: q, mode: 'insensitive' } },
      ];
    }

    const page = Math.max(1, Number(filters.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(filters.pageSize) || 25));
    const sortDir: 'asc' | 'desc' = filters.sortDir === 'desc' ? 'desc' : 'asc';
    const orderByMap: Record<string, Prisma.EmployeeOrderByWithRelationInput> = {
      employeeCode: { employeeCode: sortDir },
      fullName: { fullName: sortDir },
      joiningDate: { joiningDate: sortDir },
      status: { status: sortDir },
      createdAt: { createdAt: sortDir },
    };
    const orderBy = orderByMap[filters.sortBy || 'employeeCode'] || { employeeCode: 'asc' };

    const [rows, total] = await Promise.all([
      this.prisma.employee.findMany({
        where,
        include: EMPLOYEE_LIST_INCLUDE,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.employee.count({ where }),
    ]);

    return {
      items: rows.map((r) => this.stripConfidentialFromSummary(r)),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  /**
   * Lists active workspace members who are NOT yet linked to an employee record,
   * enabling safe 1-click linking without duplication.
   */
  async listUnlinkedMembers(actorId: string, workspaceId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_EMPLOYEES_CREATE, {
      feature: 'hrms_directory',
    });
    const [members, linked] = await Promise.all([
      this.prisma.workspaceMembership.findMany({
        where: {
          workspaceId,
          status: 'ACTIVE',
          memberType: { notIn: ['GUEST', 'EXTERNAL_CLIENT'] },
        },
        include: {
          user: { select: { id: true, displayName: true, email: true, phoneNumber: true, avatarUrl: true } },
          role: { select: { id: true, name: true, key: true } },
        },
        orderBy: { joinedAt: 'asc' },
      }),
      this.prisma.employee.findMany({
        where: { workspaceId, deletedAt: null, userId: { not: null } },
        select: { userId: true },
      }),
    ]);
    const linkedSet = new Set(linked.map((e) => e.userId));
    return members
      .filter((m) => !linkedSet.has(m.userId))
      .map((m) => ({
        membershipId: m.id,
        userId: m.userId,
        displayName: m.user.displayName || m.user.email || m.user.phoneNumber || 'Member',
        email: m.user.email,
        phoneNumber: m.user.phoneNumber,
        avatarUrl: m.user.avatarUrl,
        role: m.role,
        departmentId: m.departmentId,
        designation: m.designation,
      }));
  }

  /**
   * Fetches a single employee profile applying strict field-level visibility & masking.
   * Passing revealConfidential=true decrypts bank/confidential fields (if permitted) and records an immutable audit event.
   */
  async getProfile(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    options?: { revealConfidential?: boolean; ipAddress?: string; userAgent?: string },
  ) {
    const { scope, roleKey, isOwner } = await this.access.assertAccess(
      actorId,
      workspaceId,
      PermissionKey.HRMS_DIRECTORY_VIEW,
      { feature: 'hrms_directory', allowSelfServiceWhenRestricted: true },
    );

    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
      include: {
        ...EMPLOYEE_LIST_INCLUDE,
        directReportEmployees: {
          where: { deletedAt: null, archivedAt: null },
          select: { id: true, employeeCode: true, fullName: true, designation: true, avatarUrl: true, status: true },
          orderBy: { fullName: 'asc' },
        },
        employmentHistory: {
          orderBy: { effectiveDate: 'desc' },
          take: 50,
        },
      },
    });
    if (!emp) {
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee record not found in this workspace.' });
    }

    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleIds !== null && !visibleIds.includes(emp.id)) {
      throw new ForbiddenException({
        code: 'EMPLOYEE_SCOPE_FORBIDDEN',
        message: 'You cannot view an employee profile outside your authorized HR scope.',
      });
    }

    const isSelf = Boolean(emp.userId && emp.userId === actorId);
    const fieldAccess = await this.access.getFieldAccess(actorId, workspaceId, roleKey, isOwner, isSelf);

    const customFields = await this.prisma.hrmsCustomFieldDefinition.findMany({
      where: { workspaceId, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }],
    });
    const rawCustomValues = (emp.customFieldValues as Record<string, unknown> | null) || {};
    const filteredCustomValues: Record<string, unknown> = {};
    for (const def of customFields) {
      if (def.isConfidential && !fieldAccess.confidential.view) continue;
      if (def.key in rawCustomValues) {
        filteredCustomValues[def.key] = rawCustomValues[def.key];
      }
    }

    let bankDetails: Record<string, unknown> | null = null;
    let confidentialInfo: Record<string, unknown> | null = null;

    if (fieldAccess.bank.view && emp.bankDetailsEncrypted) {
      const opened = this.openJson<Record<string, any>>(workspaceId, emp.id, 'bank', emp.bankDetailsEncrypted);
      if (opened) {
        if (options?.revealConfidential) {
          bankDetails = opened;
          await this.audit.log({
            workspaceId,
            actorId,
            employeeId: emp.id,
            category: 'BANK',
            action: 'BANK_DETAILS_VIEWED',
            resourceType: 'employee',
            resourceId: emp.id,
            summary: `Viewed unmasked bank details for ${emp.fullName} (${emp.employeeCode})`,
            ipAddress: options.ipAddress,
            userAgent: options.userAgent,
          });
        } else {
          bankDetails = {
            ...opened,
            accountNumber: maskSensitiveValue(opened.accountNumber),
            routingOrIfsc: maskSensitiveValue(opened.routingOrIfsc),
            taxId: maskSensitiveValue(opened.taxId),
            masked: true,
          };
        }
      }
    }

    if (fieldAccess.confidential.view && emp.confidentialInfoEncrypted) {
      const opened = this.openJson<Record<string, any>>(workspaceId, emp.id, 'conf', emp.confidentialInfoEncrypted);
      if (opened) {
        if (options?.revealConfidential) {
          confidentialInfo = opened;
          await this.audit.log({
            workspaceId,
            actorId,
            employeeId: emp.id,
            category: 'CONFIDENTIAL',
            action: 'CONFIDENTIAL_VIEWED',
            resourceType: 'employee',
            resourceId: emp.id,
            summary: `Viewed unmasked confidential HR information for ${emp.fullName} (${emp.employeeCode})`,
            ipAddress: options.ipAddress,
            userAgent: options.userAgent,
          });
        } else {
          confidentialInfo = {
            ...opened,
            nationalId: maskSensitiveValue(opened.nationalId),
            passportNumber: maskSensitiveValue(opened.passportNumber),
            socialSecurityNumber: maskSensitiveValue(opened.socialSecurityNumber),
            ctcAmount: opened.ctcAmount ? '••••••' : null,
            hrNotes: opened.hrNotes ? 'Restricted (click Reveal to view)' : null,
            masked: true,
          };
        }
      }
    }

    const base = this.stripConfidentialFromSummary(emp);
    return {
      ...base,
      personalInfo: fieldAccess.personal.view ? emp.personalInfo : null,
      emergencyContacts: fieldAccess.emergency.view ? emp.emergencyContacts : null,
      qualifications: fieldAccess.qualifications.view ? emp.qualifications : null,
      previousEmployment: fieldAccess.qualifications.view ? emp.previousEmployment : null,
      bankDetails,
      confidentialInfo,
      customFieldValues: filteredCustomValues,
      fieldAccess,
    };
  }

  /**
   * Creates an employee record (with or without a workspace login account), enforces seat capacity,
   * links membership without duplication, syncs hierarchy, and writes initial employment history + audit trail.
   */
  private async logAuditInTx(tx: Prisma.TransactionClient, input: any): Promise<void> {
    if (typeof (this.audit as any)?.logInTx === 'function') {
      await (this.audit as any).logInTx(tx, input);
    } else if (typeof (this.audit as any)?.log === 'function') {
      await (this.audit as any).log(input);
    }
  }

  async createEmployee(
    actorId: string,
    workspaceId: string,
    dto: CreateHrmsEmployeeDto,
    ctx?: { ipAddress?: string; userAgent?: string; skipAccessCheck?: boolean },
  ) {
    return this.prisma.$transaction(async (tx) =>
      this.createEmployeeInTx(tx, actorId, workspaceId, dto, ctx),
    );
  }

  /**
   * Transaction-bound employee creation helper reused by standalone directory creation and
   * candidate onboarding conversion so seat-limit checks, duplicate checks, employee insertion,
   * and audit logging commit atomically inside the caller's transaction.
   */
  async createEmployeeInTx(
    tx: Prisma.TransactionClient,
    actorId: string,
    workspaceId: string,
    dto: CreateHrmsEmployeeDto,
    ctx?: { ipAddress?: string; userAgent?: string; skipAccessCheck?: boolean },
  ) {
    let roleKey: string | null = null;
    let isOwner = false;
    if (!ctx?.skipAccessCheck) {
      const res = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_EMPLOYEES_CREATE, {
        write: true,
        feature: 'hrms_directory',
      });
      roleKey = res.roleKey;
      isOwner = res.isOwner;
    }

    const targetStatus = dto.status || 'ACTIVE';

    // Validate optional confidential edit rights if confidential/bank payloads are supplied
    if ((dto.bankDetails || dto.confidentialInfo) && !ctx?.skipAccessCheck) {
      const fa = await this.access.getFieldAccess(actorId, workspaceId, roleKey, isOwner, false);
      if (dto.bankDetails && !fa.bank.edit) {
        throw new ForbiddenException({ code: 'BANK_EDIT_FORBIDDEN', message: 'You lack permission to set bank details.' });
      }
      if (dto.confidentialInfo && !fa.confidential.edit) {
        throw new ForbiddenException({ code: 'CONFIDENTIAL_EDIT_FORBIDDEN', message: 'You lack permission to set confidential HR information.' });
      }
    }

    await acquireHierarchyLock(tx, workspaceId);

    if (HRMS_SEAT_COUNTED_STATUSES.has(targetStatus)) {
      await this.access.assertEmployeeSeatCapacity(workspaceId, 1, tx);
    }

    // Resolve optional workspace membership link without duplication (locked inside TX)
    let membershipId: string | null = null;
    const linkedUserId: string | null = dto.userId || null;
    if (linkedUserId) {
      const membership = await tx.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: linkedUserId } },
      });
      if (!membership || membership.status !== 'ACTIVE') {
        throw new BadRequestException({
          code: 'INVALID_MEMBER_LINK',
          message: 'Can only link an active member of this workspace.',
        });
      }
      const existingByUser = await tx.employee.findFirst({
        where: { workspaceId, userId: linkedUserId, deletedAt: null },
      });
      if (existingByUser) {
        throw new ConflictException({
          code: 'EMPLOYEE_ALREADY_LINKED',
          message: `This workspace member is already linked to employee ${existingByUser.employeeCode}.`,
        });
      }
      membershipId = membership.id;
    }

    // Resolve designation string if designationId given
    let designationName = dto.designation ?? null;
    if (dto.designationId) {
      const desig = await tx.hrmsDesignation.findFirst({
        where: { id: dto.designationId, workspaceId, deletedAt: null },
      });
      if (!desig) throw new BadRequestException({ code: 'DESIGNATION_NOT_FOUND', message: 'Designation not found.' });
      designationName = designationName || desig.name;
    }

    // Resolve primary/secondary managers
    let reportingManagerUserId: string | null = dto.reportingManagerId || null;
    if (dto.primaryManagerEmployeeId) {
      const mgr = await tx.employee.findFirst({
        where: { id: dto.primaryManagerEmployeeId, workspaceId, deletedAt: null },
        select: { id: true, userId: true },
      });
      if (!mgr) throw new BadRequestException({ code: 'MANAGER_NOT_FOUND', message: 'Primary reporting manager not found.' });
      reportingManagerUserId = mgr.userId || reportingManagerUserId;
    }
    if (dto.secondaryManagerEmployeeId) {
      if (dto.secondaryManagerEmployeeId === dto.primaryManagerEmployeeId) {
        throw new BadRequestException({ code: 'SAME_MANAGER', message: 'Secondary manager must be different from primary manager.' });
      }
      const sec = await tx.employee.findFirst({
        where: { id: dto.secondaryManagerEmployeeId, workspaceId, deletedAt: null },
        select: { id: true },
      });
      if (!sec) throw new BadRequestException({ code: 'SECONDARY_MANAGER_NOT_FOUND', message: 'Secondary manager not found.' });
    }

    // Default probation end date if status === PROBATION
    const joiningDate = dto.joiningDate ? new Date(dto.joiningDate) : new Date();
    let probationEndDate = dto.probationEndDate ? new Date(dto.probationEndDate) : null;
    if (!probationEndDate && targetStatus === 'PROBATION') {
      const settings = await tx.hrmsWorkspaceSettings.findUnique({ where: { workspaceId } });
      const days = settings?.defaultProbationDays ?? 90;
      probationEndDate = new Date(joiningDate.getTime() + days * 86_400_000);
    }

    if (dto.primaryManagerEmployeeId || dto.secondaryManagerEmployeeId || reportingManagerUserId) {
      await assertValidReportingMutations(
        tx,
        workspaceId,
        [
          {
            userId: linkedUserId,
            primaryManagerEmployeeId: dto.primaryManagerEmployeeId,
            secondaryManagerEmployeeId: dto.secondaryManagerEmployeeId,
            reportingManagerId: reportingManagerUserId,
          },
        ],
        { allowUnlinkedEmployeeManager: true },
      );
    }
    const employeeCode = dto.employeeCode?.trim() || (await this.generateEmployeeCode(workspaceId, tx));
    const dupCode = await tx.employee.findUnique({
      where: { workspaceId_employeeCode: { workspaceId, employeeCode } },
      select: { id: true },
    });
    if (dupCode) {
      throw new ConflictException({ code: 'EMPLOYEE_CODE_TAKEN', message: `Employee ID ${employeeCode} is already in use.` });
    }

    const emp = await tx.employee.create({
      data: {
        workspaceId,
        userId: linkedUserId,
        membershipId,
        employeeCode,
        fullName: dto.fullName.trim(),
        firstName: dto.firstName?.trim() || null,
        lastName: dto.lastName?.trim() || null,
        email: dto.email || dto.workEmail || null,
        workEmail: dto.workEmail || dto.email || null,
        personalEmail: dto.personalEmail || null,
        phoneNumber: dto.phoneNumber || null,
        alternatePhone: dto.alternatePhone || null,
        departmentId: dto.departmentId || null,
        teamId: dto.teamId || null,
        branchId: dto.branchId || null,
        legalEntityId: dto.legalEntityId || null,
        designationId: dto.designationId || null,
        designation: designationName,
        jobGradeId: dto.jobGradeId || null,
        categoryId: dto.categoryId || null,
        reportingManagerId: reportingManagerUserId,
        primaryManagerEmployeeId: dto.primaryManagerEmployeeId || null,
        secondaryManagerEmployeeId: dto.secondaryManagerEmployeeId || null,
        employmentType: dto.employmentType || 'FULL_TIME',
        workMode: dto.workMode || null,
        workLocation: dto.workLocation || null,
        joiningDate,
        probationEndDate,
        confirmationDate: dto.confirmationDate ? new Date(dto.confirmationDate) : null,
        status: targetStatus,
        tags: dto.tags ? [...new Set(dto.tags.map((t) => t.trim()).filter(Boolean))] : [],
        personalInfo: (dto.personalInfo ?? undefined) as Prisma.InputJsonValue | undefined,
        emergencyContacts: (dto.emergencyContacts ?? undefined) as Prisma.InputJsonValue | undefined,
        qualifications: (dto.qualifications ?? undefined) as Prisma.InputJsonValue | undefined,
        previousEmployment: (dto.previousEmployment ?? undefined) as Prisma.InputJsonValue | undefined,
        customFieldValues: (dto.customFieldValues ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });

    // Seal bank & confidential payloads bound to the newly created employee.id
    if (dto.bankDetails || dto.confidentialInfo) {
      await tx.employee.update({
        where: { id: emp.id },
        data: {
          ...(dto.bankDetails ? { bankDetailsEncrypted: this.sealJson(workspaceId, emp.id, 'bank', dto.bankDetails) } : {}),
          ...(dto.confidentialInfo
            ? { confidentialInfoEncrypted: this.sealJson(workspaceId, emp.id, 'conf', dto.confidentialInfo) }
            : {}),
        },
      });
    }

    // Sync linked WorkspaceMembership metadata
    if (membershipId) {
      await tx.workspaceMembership.update({
        where: { id: membershipId },
        data: {
          employeeCode,
          departmentId: dto.departmentId ?? undefined,
          designation: designationName ?? undefined,
          reportingManagerId: reportingManagerUserId ?? undefined,
          employmentType: dto.employmentType || 'FULL_TIME',
        },
      });
      if (dto.departmentId && linkedUserId) {
        await tx.departmentMember.upsert({
          where: { departmentId_userId: { departmentId: dto.departmentId, userId: linkedUserId } },
          create: { departmentId: dto.departmentId, userId: linkedUserId, addedBy: actorId },
          update: {},
        });
      }
    }

    await tx.hrmsEmploymentHistory.create({
      data: {
        workspaceId,
        employeeId: emp.id,
        changeType: 'JOINED',
        effectiveDate: joiningDate,
        newValues: {
          employeeCode,
          status: targetStatus,
          employmentType: emp.employmentType,
          departmentId: emp.departmentId,
          branchId: emp.branchId,
          designation: emp.designation,
        } as Prisma.InputJsonValue,
        reason: 'Employee record created',
        actorId,
      },
    });

    const created = await tx.employee.findUniqueOrThrow({ where: { id: emp.id }, include: EMPLOYEE_LIST_INCLUDE });

    await this.logAuditInTx(tx, {
      workspaceId,
      actorId,
      employeeId: created.id,
      category: 'PROFILE',
      action: 'EMPLOYEE_CREATED',
      resourceType: 'employee',
      resourceId: created.id,
      summary: `Created employee ${created.fullName} (${created.employeeCode})${linkedUserId ? ' linked to workspace account' : ' without login account'}`,
      metadata: { employeeCode: created.employeeCode, hasLoginAccount: Boolean(linkedUserId), status: created.status },
      ipAddress: ctx?.ipAddress,
      userAgent: ctx?.userAgent,
    });

    return this.stripConfidentialFromSummary(created);
  }

  /**
   * Updates an employee profile enforcing field-level permissions and recording employment history & audits.
   */
  async updateEmployee(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    dto: UpdateHrmsEmployeeDto,
    ctx?: { ipAddress?: string; userAgent?: string },
  ) {
    const { scope, roleKey, isOwner } = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_EMPLOYEES_EDIT, PermissionKey.HRMS_VIEW],
      { write: true, feature: 'hrms_directory' },
    );

    const existing = await this.prisma.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found in this workspace.' });
    }

    const isSelf = Boolean(existing.userId && existing.userId === actorId);
    const canHrEdit =
      isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_EMPLOYEES_EDIT));
    if (!canHrEdit && !isSelf) {
      throw new ForbiddenException({
        code: 'EMPLOYEE_EDIT_FORBIDDEN',
        message: 'You lack permission to update another employee profile.',
      });
    }

    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleIds !== null && !visibleIds.includes(existing.id) && !isSelf) {
      throw new ForbiddenException({ code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: 'Outside your HR scope.' });
    }

    const fa = await this.access.getFieldAccess(actorId, workspaceId, roleKey, isOwner, isSelf);

    const restrictedEmploymentRequested = [
      dto.fullName,
      dto.firstName,
      dto.lastName,
      dto.employeeCode,
      dto.email,
      dto.workEmail,
      dto.departmentId,
      dto.teamId,
      dto.branchId,
      dto.legalEntityId,
      dto.designationId,
      dto.designation,
      dto.jobGradeId,
      dto.categoryId,
      dto.primaryManagerEmployeeId,
      dto.secondaryManagerEmployeeId,
      dto.reportingManagerId,
      dto.employmentType,
      dto.status,
      dto.workMode,
      dto.workLocation,
      dto.joiningDate,
      dto.probationEndDate,
      dto.confirmationDate,
      dto.exitDate,
      dto.exitReason,
      dto.tags,
      dto.customFieldValues,
    ].some((value) => value !== undefined);

    if (restrictedEmploymentRequested && !canHrEdit) {
      throw new ForbiddenException({
        code: 'RESTRICTED_FIELD_CORRECTION_REQUIRED',
        message: 'Restricted employment and organizational fields require HR approval via a Profile Correction Request.',
      });
    }
    if (
      (dto.personalEmail !== undefined ||
        dto.phoneNumber !== undefined ||
        dto.alternatePhone !== undefined ||
        dto.personalInfo !== undefined) &&
      !canHrEdit &&
      !fa.personal.edit
    ) {
      throw new ForbiddenException({ code: 'PERSONAL_EDIT_FORBIDDEN', message: 'You lack permission to update personal information.' });
    }
    if (dto.emergencyContacts !== undefined && !canHrEdit && !fa.emergency.edit) {
      throw new ForbiddenException({ code: 'EMERGENCY_EDIT_FORBIDDEN', message: 'You lack permission to update emergency contacts.' });
    }
    if (
      (dto.qualifications !== undefined || dto.previousEmployment !== undefined) &&
      !canHrEdit &&
      !fa.qualifications.edit
    ) {
      throw new ForbiddenException({ code: 'QUALIFICATIONS_EDIT_FORBIDDEN', message: 'You lack permission to update qualifications.' });
    }

    if (dto.bankDetails !== undefined && !fa.bank.edit) {
      throw new ForbiddenException({ code: 'BANK_EDIT_FORBIDDEN', message: 'You lack permission to update bank details.' });
    }
    if (dto.confidentialInfo !== undefined && !fa.confidential.edit) {
      throw new ForbiddenException({ code: 'CONFIDENTIAL_EDIT_FORBIDDEN', message: 'You lack permission to update confidential HR data.' });
    }

    // Seat enforcement if reactivating from a non-counted status to a counted status
    if (
      dto.status &&
      !HRMS_SEAT_COUNTED_STATUSES.has(existing.status) &&
      HRMS_SEAT_COUNTED_STATUSES.has(dto.status)
    ) {
      await this.access.assertEmployeeSeatCapacity(workspaceId, 1);
    }

    // Reporting cycle, self-link, active member & mixed-edge checks run inside the locked transaction
    let reportingManagerUserId = dto.reportingManagerId;
    if (dto.primaryManagerEmployeeId !== undefined) {
      if (dto.primaryManagerEmployeeId) {
        const mgr = await this.prisma.employee.findFirst({
          where: { id: dto.primaryManagerEmployeeId, workspaceId, deletedAt: null },
          select: { userId: true },
        });
        if (!mgr) throw new BadRequestException({ code: 'MANAGER_NOT_FOUND', message: 'Primary manager not found.' });
        reportingManagerUserId = mgr.userId;
      } else {
        reportingManagerUserId = null;
      }
    } else if (dto.reportingManagerId !== undefined && dto.reportingManagerId) {
      const mgr = await this.prisma.employee.findFirst({
        where: { workspaceId, userId: dto.reportingManagerId, deletedAt: null },
        select: { id: true },
      });
      if (mgr && dto.primaryManagerEmployeeId === undefined) {
        (dto as any).primaryManagerEmployeeId = mgr.id;
      }
    }

    let designationName = dto.designation;
    if (dto.designationId !== undefined) {
      if (dto.designationId) {
        const desig = await this.prisma.hrmsDesignation.findFirst({
          where: { id: dto.designationId, workspaceId, deletedAt: null },
        });
        if (!desig) throw new BadRequestException({ code: 'DESIGNATION_NOT_FOUND', message: 'Designation not found.' });
        if (designationName === undefined) designationName = desig.name;
      }
    }

    let preSeeds: string[] = existing.userId ? [existing.userId] : [];
    const updated = await this.prisma.$transaction(async (tx) => {
      await acquireHierarchyLock(tx, workspaceId);
      if (existing.userId) {
        preSeeds = await resolveAncestorChainUserIds(tx, workspaceId, [
          existing.userId,
          existing.reportingManagerId || '',
        ].filter(Boolean));
      }
      if (
        dto.primaryManagerEmployeeId !== undefined ||
        dto.secondaryManagerEmployeeId !== undefined ||
        reportingManagerUserId !== undefined
      ) {
        await assertValidReportingMutations(
          tx,
          workspaceId,
          [
            {
              employeeId: existing.id,
              userId: existing.userId,
              primaryManagerEmployeeId: dto.primaryManagerEmployeeId,
              secondaryManagerEmployeeId: dto.secondaryManagerEmployeeId,
              reportingManagerId: reportingManagerUserId,
            },
          ],
          { allowUnlinkedEmployeeManager: true },
        );
      }

      if (dto.employeeCode && dto.employeeCode.trim() !== existing.employeeCode) {
        const dup = await tx.employee.findUnique({
          where: { workspaceId_employeeCode: { workspaceId, employeeCode: dto.employeeCode.trim() } },
          select: { id: true },
        });
        if (dup) throw new ConflictException({ code: 'EMPLOYEE_CODE_TAKEN', message: `Employee ID ${dto.employeeCode} is already taken.` });
      }

      const data: Prisma.EmployeeUncheckedUpdateInput = {
        ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
        ...(dto.firstName !== undefined ? { firstName: dto.firstName?.trim() || null } : {}),
        ...(dto.lastName !== undefined ? { lastName: dto.lastName?.trim() || null } : {}),
        ...(dto.employeeCode !== undefined ? { employeeCode: dto.employeeCode.trim() } : {}),
        ...(dto.email !== undefined ? { email: dto.email } : {}),
        ...(dto.workEmail !== undefined ? { workEmail: dto.workEmail } : {}),
        ...(dto.personalEmail !== undefined ? { personalEmail: dto.personalEmail } : {}),
        ...(dto.phoneNumber !== undefined ? { phoneNumber: dto.phoneNumber } : {}),
        ...(dto.alternatePhone !== undefined ? { alternatePhone: dto.alternatePhone } : {}),
        ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
        ...(dto.teamId !== undefined ? { teamId: dto.teamId } : {}),
        ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
        ...(dto.legalEntityId !== undefined ? { legalEntityId: dto.legalEntityId } : {}),
        ...(dto.designationId !== undefined ? { designationId: dto.designationId } : {}),
        ...(designationName !== undefined ? { designation: designationName } : {}),
        ...(dto.jobGradeId !== undefined ? { jobGradeId: dto.jobGradeId } : {}),
        ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
        ...(dto.primaryManagerEmployeeId !== undefined ? { primaryManagerEmployeeId: dto.primaryManagerEmployeeId } : {}),
        ...(dto.secondaryManagerEmployeeId !== undefined ? { secondaryManagerEmployeeId: dto.secondaryManagerEmployeeId } : {}),
        ...(reportingManagerUserId !== undefined ? { reportingManagerId: reportingManagerUserId } : {}),
        ...(dto.employmentType !== undefined ? { employmentType: dto.employmentType } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.workMode !== undefined ? { workMode: dto.workMode } : {}),
        ...(dto.workLocation !== undefined ? { workLocation: dto.workLocation } : {}),
        ...(dto.joiningDate !== undefined ? { joiningDate: dto.joiningDate ? new Date(dto.joiningDate) : null } : {}),
        ...(dto.probationEndDate !== undefined ? { probationEndDate: dto.probationEndDate ? new Date(dto.probationEndDate) : null } : {}),
        ...(dto.confirmationDate !== undefined ? { confirmationDate: dto.confirmationDate ? new Date(dto.confirmationDate) : null } : {}),
        ...(dto.exitDate !== undefined ? { exitDate: dto.exitDate ? new Date(dto.exitDate) : null } : {}),
        ...(dto.exitReason !== undefined ? { exitReason: dto.exitReason } : {}),
        ...(dto.tags !== undefined ? { tags: [...new Set(dto.tags.map((t) => t.trim()).filter(Boolean))] } : {}),
        ...(dto.personalInfo !== undefined ? { personalInfo: dto.personalInfo as Prisma.InputJsonValue } : {}),
        ...(dto.emergencyContacts !== undefined ? { emergencyContacts: dto.emergencyContacts as unknown as Prisma.InputJsonValue } : {}),
        ...(dto.qualifications !== undefined ? { qualifications: dto.qualifications as unknown as Prisma.InputJsonValue } : {}),
        ...(dto.previousEmployment !== undefined ? { previousEmployment: dto.previousEmployment as unknown as Prisma.InputJsonValue } : {}),
        ...(dto.customFieldValues !== undefined ? { customFieldValues: dto.customFieldValues as Prisma.InputJsonValue } : {}),
        ...(dto.bankDetails !== undefined
          ? { bankDetailsEncrypted: this.sealJson(workspaceId, existing.id, 'bank', dto.bankDetails) }
          : {}),
        ...(dto.confidentialInfo !== undefined
          ? { confidentialInfoEncrypted: this.sealJson(workspaceId, existing.id, 'conf', dto.confidentialInfo) }
          : {}),
      };

      const emp = await tx.employee.update({
        where: { id: existing.id },
        data,
        include: EMPLOYEE_LIST_INCLUDE,
      });

      if (existing.membershipId) {
        await tx.workspaceMembership.update({
          where: { id: existing.membershipId },
          data: {
            ...(dto.employeeCode !== undefined ? { employeeCode: dto.employeeCode.trim() } : {}),
            ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
            ...(designationName !== undefined ? { designation: designationName } : {}),
            ...(reportingManagerUserId !== undefined ? { reportingManagerId: reportingManagerUserId } : {}),
            ...(dto.employmentType !== undefined ? { employmentType: dto.employmentType } : {}),
          },
        });
      }

      // Sync secondary manager relationship if both have user accounts
      if (dto.secondaryManagerEmployeeId !== undefined && existing.userId) {
        if (!dto.secondaryManagerEmployeeId) {
          await tx.employeeReportingRelationship.deleteMany({
            where: { workspaceId, userId: existing.userId, type: 'SECONDARY_MANAGER' },
          });
        } else {
          const sec = await tx.employee.findFirst({
            where: { id: dto.secondaryManagerEmployeeId, workspaceId, deletedAt: null },
            select: { userId: true },
          });
          if (sec?.userId) {
            await tx.employeeReportingRelationship.upsert({
              where: { workspaceId_userId_type: { workspaceId, userId: existing.userId, type: 'SECONDARY_MANAGER' } },
              create: { workspaceId, userId: existing.userId, managerUserId: sec.userId, type: 'SECONDARY_MANAGER', createdById: actorId },
              update: { managerUserId: sec.userId },
            });
          }
        }
      }

      // Record employment history when structural or status fields change
      const trackedFields = ['status', 'departmentId', 'branchId', 'legalEntityId', 'designation', 'jobGradeId', 'employmentType', 'primaryManagerEmployeeId'] as const;
      const prev: Record<string, unknown> = {};
      const next: Record<string, unknown> = {};
      for (const f of trackedFields) {
        if ((emp as any)[f] !== (existing as any)[f]) {
          prev[f] = (existing as any)[f];
          next[f] = (emp as any)[f];
        }
      }
      if (Object.keys(next).length > 0) {
        const changeType =
          'status' in next
            ? 'STATUS_CHANGE'
            : 'designation' in next || 'jobGradeId' in next
              ? 'DESIGNATION_CHANGE'
              : 'departmentId' in next || 'branchId' in next || 'legalEntityId' in next
                ? 'TRANSFER'
                : 'primaryManagerEmployeeId' in next
                  ? 'MANAGER_CHANGE'
                  : 'EMPLOYMENT_TYPE_CHANGE';
        await tx.hrmsEmploymentHistory.create({
          data: {
            workspaceId,
            employeeId: existing.id,
            changeType,
            effectiveDate: new Date(),
            previousValues: prev as Prisma.InputJsonValue,
            newValues: next as Prisma.InputJsonValue,
            reason: dto.changeReason || 'Profile updated',
            actorId,
          },
        });
      }

      return emp;
    });

    if (
      existing.userId &&
      (dto.primaryManagerEmployeeId !== undefined ||
        dto.secondaryManagerEmployeeId !== undefined ||
        dto.reportingManagerId !== undefined ||
        dto.departmentId !== undefined)
    ) {
      await this.hierarchy?.invalidateHierarchyCaches(
        workspaceId,
        [...preSeeds, existing.userId, updated.reportingManagerId || ''].filter(Boolean),
        actorId,
      );
    }

    if (dto.bankDetails !== undefined) {
      await this.audit.log({
        workspaceId,
        actorId,
        employeeId: updated.id,
        category: 'BANK',
        action: 'BANK_DETAILS_UPDATED',
        resourceType: 'employee',
        resourceId: updated.id,
        summary: `Updated bank details for ${updated.fullName} (${updated.employeeCode})`,
        ipAddress: ctx?.ipAddress,
        userAgent: ctx?.userAgent,
      });
    }
    if (dto.confidentialInfo !== undefined) {
      await this.audit.log({
        workspaceId,
        actorId,
        employeeId: updated.id,
        category: 'CONFIDENTIAL',
        action: 'CONFIDENTIAL_UPDATED',
        resourceType: 'employee',
        resourceId: updated.id,
        summary: `Updated confidential HR info for ${updated.fullName} (${updated.employeeCode})`,
        ipAddress: ctx?.ipAddress,
        userAgent: ctx?.userAgent,
      });
    }
    if (dto.bankDetails === undefined && dto.confidentialInfo === undefined) {
      await this.audit.log({
        workspaceId,
        actorId,
        employeeId: updated.id,
        category: 'PROFILE',
        action: 'EMPLOYEE_UPDATED',
        resourceType: 'employee',
        resourceId: updated.id,
        summary: `Updated profile for ${updated.fullName} (${updated.employeeCode})`,
        metadata: { changedKeys: Object.keys(dto) },
        ipAddress: ctx?.ipAddress,
        userAgent: ctx?.userAgent,
      });
    }

    return this.stripConfidentialFromSummary(updated);
  }

  /**
   * Safely links an existing workspace member to an unlinked employee record without duplication.
   */
  async linkWorkspaceMember(actorId: string, workspaceId: string, employeeId: string, targetUserId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_EMPLOYEES_EDIT, {
      write: true,
      feature: 'hrms_directory',
    });

    const result = await this.prisma.$transaction(async (tx) => {
      const emp = await tx.employee.findFirst({ where: { id: employeeId, workspaceId, deletedAt: null } });
      if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });
      if (emp.userId) {
        throw new ConflictException({
          code: 'EMPLOYEE_ALREADY_HAS_ACCOUNT',
          message: 'This employee record is already linked to a workspace member.',
        });
      }

      const membership = await tx.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
      });
      if (!membership || membership.status !== 'ACTIVE') {
        throw new BadRequestException({ code: 'MEMBER_NOT_ACTIVE', message: 'Selected user is not an active workspace member.' });
      }

      const conflict = await tx.employee.findFirst({
        where: { workspaceId, userId: targetUserId, deletedAt: null },
        select: { id: true, employeeCode: true },
      });
      if (conflict) {
        throw new ConflictException({
          code: 'MEMBER_ALREADY_LINKED',
          message: `This workspace member is already linked to employee ${conflict.employeeCode}.`,
        });
      }

      const updated = await tx.employee.update({
        where: { id: emp.id },
        data: { userId: targetUserId, membershipId: membership.id },
        include: EMPLOYEE_LIST_INCLUDE,
      });

      await tx.workspaceMembership.update({
        where: { id: membership.id },
        data: {
          employeeCode: emp.employeeCode,
          departmentId: emp.departmentId ?? membership.departmentId,
          designation: emp.designation ?? membership.designation,
          reportingManagerId: emp.reportingManagerId ?? membership.reportingManagerId,
          employmentType: emp.employmentType,
        },
      });

      return updated;
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: result.id,
      category: 'PROFILE',
      action: 'EMPLOYEE_LINKED',
      resourceType: 'employee',
      resourceId: result.id,
      summary: `Linked employee ${result.fullName} (${result.employeeCode}) to workspace user ${targetUserId}`,
      metadata: { targetUserId },
    });

    return this.stripConfidentialFromSummary(result);
  }

  /** Unlinks a login account from an employee record while preserving the employee record and all HR history/documents. */
  async unlinkWorkspaceMember(actorId: string, workspaceId: string, employeeId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_EMPLOYEES_EDIT, {
      write: true,
      feature: 'hrms_directory',
    });

    const emp = await this.prisma.employee.findFirst({ where: { id: employeeId, workspaceId, deletedAt: null } });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });
    if (!emp.userId) return this.stripConfidentialFromSummary(emp);

    const prevUserId = emp.userId;
    const updated = await this.prisma.employee.update({
      where: { id: emp.id },
      data: { userId: null, membershipId: null },
      include: EMPLOYEE_LIST_INCLUDE,
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'PROFILE',
      action: 'EMPLOYEE_UNLINKED',
      resourceType: 'employee',
      resourceId: emp.id,
      summary: `Unlinked login account from ${emp.fullName} (${emp.employeeCode}); HR record preserved`,
      metadata: { previousUserId: prevUserId },
    });

    return this.stripConfidentialFromSummary(updated);
  }

  /** Records a formal employee transfer, promotion, probation confirmation, or status lifecycle transition. */
  async transferOrPromote(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    dto: TransferOrPromoteEmployeeDto,
  ) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ORG_MANAGE, {
      write: true,
      feature: 'hrms_org_structure',
    });

    const emp = await this.prisma.employee.findFirst({ where: { id: employeeId, workspaceId, deletedAt: null } });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    if (dto.primaryManagerEmployeeId !== undefined) {
      await this.assertNoEmployeeManagerCycle(workspaceId, emp.id, dto.primaryManagerEmployeeId);
    }

    let designationName = dto.designation;
    if (dto.designationId) {
      const d = await this.prisma.hrmsDesignation.findFirst({ where: { id: dto.designationId, workspaceId, deletedAt: null } });
      if (!d) throw new BadRequestException({ code: 'DESIGNATION_NOT_FOUND', message: 'Designation not found.' });
      designationName = designationName || d.name;
    }

    let reportingManagerUserId: string | null | undefined = undefined;
    if (dto.primaryManagerEmployeeId !== undefined) {
      if (dto.primaryManagerEmployeeId) {
        const mgr = await this.prisma.employee.findFirst({
          where: { id: dto.primaryManagerEmployeeId, workspaceId, deletedAt: null },
          select: { userId: true },
        });
        if (!mgr) throw new BadRequestException({ code: 'MANAGER_NOT_FOUND', message: 'Primary manager not found.' });
        reportingManagerUserId = mgr.userId;
      } else {
        reportingManagerUserId = null;
      }
    }

    const effectiveDate = dto.effectiveDate ? new Date(dto.effectiveDate) : new Date();
    const nextStatus =
      dto.changeType === 'PROBATION_CONFIRMED' ? 'ACTIVE' : dto.status ?? emp.status;

    let preJobSeeds: string[] = emp.userId ? [emp.userId] : [];
    const updated = await this.prisma.$transaction(async (tx) => {
      await acquireHierarchyLock(tx, workspaceId);
      if (emp.userId) {
        preJobSeeds = await resolveAncestorChainUserIds(tx, workspaceId, [
          emp.userId,
          emp.reportingManagerId || '',
        ].filter(Boolean));
      }
      if (
        dto.primaryManagerEmployeeId !== undefined ||
        dto.secondaryManagerEmployeeId !== undefined ||
        reportingManagerUserId !== undefined
      ) {
        await assertValidReportingMutations(
          tx,
          workspaceId,
          [
            {
              employeeId: emp.id,
              userId: emp.userId,
              primaryManagerEmployeeId: dto.primaryManagerEmployeeId,
              secondaryManagerEmployeeId: dto.secondaryManagerEmployeeId,
              reportingManagerId: reportingManagerUserId,
            },
          ],
          { allowUnlinkedEmployeeManager: true },
        );
      }

      const nextEmp = await tx.employee.update({
        where: { id: emp.id },
        data: {
          ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
          ...(dto.teamId !== undefined ? { teamId: dto.teamId } : {}),
          ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
          ...(dto.legalEntityId !== undefined ? { legalEntityId: dto.legalEntityId } : {}),
          ...(dto.designationId !== undefined ? { designationId: dto.designationId } : {}),
          ...(designationName !== undefined ? { designation: designationName } : {}),
          ...(dto.jobGradeId !== undefined ? { jobGradeId: dto.jobGradeId } : {}),
          ...(dto.primaryManagerEmployeeId !== undefined ? { primaryManagerEmployeeId: dto.primaryManagerEmployeeId } : {}),
          ...(dto.secondaryManagerEmployeeId !== undefined ? { secondaryManagerEmployeeId: dto.secondaryManagerEmployeeId } : {}),
          ...(reportingManagerUserId !== undefined ? { reportingManagerId: reportingManagerUserId } : {}),
          status: nextStatus,
          ...(dto.changeType === 'PROBATION_CONFIRMED' ? { confirmationDate: effectiveDate } : {}),
        },
        include: EMPLOYEE_LIST_INCLUDE,
      });

      if (emp.membershipId) {
        await tx.workspaceMembership.update({
          where: { id: emp.membershipId },
          data: {
            ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
            ...(designationName !== undefined ? { designation: designationName } : {}),
            ...(reportingManagerUserId !== undefined ? { reportingManagerId: reportingManagerUserId } : {}),
          },
        });
      }

      await tx.hrmsEmploymentHistory.create({
        data: {
          workspaceId,
          employeeId: emp.id,
          changeType: dto.changeType,
          effectiveDate,
          previousValues: {
            departmentId: emp.departmentId,
            branchId: emp.branchId,
            legalEntityId: emp.legalEntityId,
            teamId: emp.teamId,
            designation: emp.designation,
            jobGradeId: emp.jobGradeId,
            primaryManagerEmployeeId: emp.primaryManagerEmployeeId,
            status: emp.status,
          } as Prisma.InputJsonValue,
          newValues: {
            departmentId: nextEmp.departmentId,
            branchId: nextEmp.branchId,
            legalEntityId: nextEmp.legalEntityId,
            teamId: nextEmp.teamId,
            designation: nextEmp.designation,
            jobGradeId: nextEmp.jobGradeId,
            primaryManagerEmployeeId: nextEmp.primaryManagerEmployeeId,
            status: nextEmp.status,
          } as Prisma.InputJsonValue,
          reason: dto.reason || null,
          notes: dto.notes || null,
          actorId,
        },
      });

      return nextEmp;
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: updated.id,
      category: 'ORG',
      action: dto.changeType === 'PROMOTION' ? 'EMPLOYEE_PROMOTED' : 'EMPLOYEE_TRANSFERRED',
      resourceType: 'employee',
      resourceId: updated.id,
      summary: `${dto.changeType.replace('_', ' ')} recorded for ${updated.fullName} (${updated.employeeCode})`,
      metadata: { changeType: dto.changeType, reason: dto.reason },
    });

    if (emp.userId) {
      await this.hierarchy?.invalidateHierarchyCaches(
        workspaceId,
        [...preJobSeeds, emp.userId, updated.reportingManagerId || ''].filter(Boolean),
        actorId,
      );
    }

    if (this.attendanceReconciliation) {
      const fromKey = effectiveDate.toISOString().slice(0, 10);
      const todayKey = new Date().toISOString().slice(0, 10);
      const boundFrom = fromKey < todayKey ? fromKey : todayKey;
      await this.attendanceReconciliation
        .reconcileWorkspaceRange(workspaceId, boundFrom, todayKey, {
          actorId,
          employeeIds: [updated.id],
          createHolidayAndLeaveRows: false,
        })
        .catch(() => null);
    }

    await this.outbox
      ?.recordEvent({
        eventType: 'hrms.employee.transferred',
        workspaceId,
        actorId,
        resourceType: 'employee',
        resourceId: updated.id,
        data: {
          employeeId: updated.id,
          changeType: dto.changeType,
          departmentId: updated.departmentId,
          branchId: updated.branchId,
          teamId: updated.teamId,
          effectiveDate: effectiveDate.toISOString(),
        },
      })
      ?.catch(() => null);

    return this.stripConfidentialFromSummary(updated);
  }

  /** Gets deep-integrated attendance, shift, and leave summary for an HRMS employee profile. */
  async getEmployeeAttendanceSummary(actorId: string, workspaceId: string, employeeId: string, days = 30) {
    const { scope, state } = await this.access.assertAccess(
      actorId,
      workspaceId,
      PermissionKey.HRMS_DIRECTORY_VIEW,
      { feature: 'hrms_directory', allowSelfServiceWhenRestricted: true },
    );
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleIds !== null && !visibleIds.includes(employeeId)) {
      throw new ForbiddenException({
        code: 'EMPLOYEE_SCOPE_FORBIDDEN',
        message: 'You cannot view attendance outside your authorized HR scope.',
      });
    }

    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
      select: {
        id: true,
        userId: true,
        fullName: true,
        employeeCode: true,
        departmentId: true,
        branchId: true,
        teamId: true,
        designationId: true,
        employmentType: true,
        workLocation: true,
        joiningDate: true,
        exitDate: true,
      },
    });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });
    if (emp.userId !== actorId) {
      // A directory entry is not an attendance record: reading somebody's punches needs attendance access to that person
      const granted = await this.access.findScopeCovering(
        actorId,
        workspaceId,
        [PermissionKey.ATTENDANCE_VIEW, PermissionKey.HRMS_ATTENDANCE_SYNC, PermissionKey.HRMS_SHIFTS_MANAGE],
        emp.id,
      );
      if (!granted) {
        throw new ForbiddenException({
          code: 'ATTENDANCE_SCOPE_FORBIDDEN',
          message: 'You do not have access to this employee’s attendance.',
        });
      }
    }

    const lookback = Math.min(365, Math.max(7, Number(days) || 30));
    const since = new Date(Date.now() - lookback * 86_400_000);
    const todayKey = new Date().toISOString().slice(0, 10);
    const currentPeriodKey = todayKey.slice(0, 7);
    const [pYear, pMonth] = currentPeriodKey.split('-').map(Number);
    const periodStart = new Date(Date.UTC(pYear, pMonth - 1, 1));
    const periodEnd = new Date(Date.UTC(pYear, pMonth, 0, 23, 59, 59, 999));
    const startDayMs = Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth(), periodStart.getUTCDate());
    const endDayMs = Date.UTC(periodEnd.getUTCFullYear(), periodEnd.getUTCMonth(), periodEnd.getUTCDate());
    const calendarDaysInPeriod = Math.max(1, Math.floor((endDayMs - startDayMs) / 86_400_000) + 1);

    const [
      records,
      activeShiftRes,
      leaveBalances,
      pendingCorrections,
      punchEvents,
      currentPeriod,
      payrollSettings,
      periodRecords,
      workforcePolicies,
      wsSettingsRow,
      workspaceMeta,
      shiftsList,
      compOffLedgerRows,
      retroAdjustments,
      periodApprovedLeaves,
      timeEntriesForPeriod,
    ] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: { workspaceId, employeeId: emp.id, date: { gte: since } },
        include: { shift: { select: { id: true, code: true, name: true, shiftType: true, startTime: true, endTime: true } } },
        orderBy: { date: 'desc' },
        take: Math.min(lookback, 365),
      }),
      this.attendanceReconciliation
        ? this.attendanceReconciliation.resolveEffectiveShift(workspaceId, emp, todayKey).catch(() => null)
        : Promise.resolve(null),
      this.prisma.hrmsLeaveBalance.findMany({
        where: { workspaceId, employeeId: emp.id, year: new Date().getUTCFullYear() },
        include: { leaveType: { select: { id: true, code: true, name: true, isPaid: true } } },
      }),
      this.prisma.hrmsWorkforceRequest.count({
        where: { workspaceId, employeeId: emp.id, requestType: 'ATTENDANCE_REGULARIZATION', status: 'PENDING' },
      }),
      (this.prisma as any).attendancePunchEvent.findMany({
        where: { workspaceId, employeeId: emp.id, occurredAt: { gte: since } },
        orderBy: { occurredAt: 'desc' },
        take: 30,
      }),
      (this.prisma as any).hrmsAttendancePeriod.findUnique({
        where: { workspaceId_periodKey: { workspaceId, periodKey: currentPeriodKey } },
        select: { id: true, periodKey: true, status: true, version: true, lockedAt: true },
      }),
      typeof (this.prisma as any).hrmsPayrollSettings?.findUnique === 'function'
        ? (this.prisma as any).hrmsPayrollSettings.findUnique({ where: { workspaceId } }).catch(() => null)
        : Promise.resolve(null),
      this.prisma.attendanceRecord.findMany({
        where: { workspaceId, employeeId: emp.id, date: { gte: periodStart, lte: periodEnd } },
        include: {
          shift: {
            select: {
              id: true,
              code: true,
              name: true,
              isOvernight: true,
              shiftAllowanceAmount: true,
              shiftAllowanceMode: true,
              nightAllowanceAmount: true,
              weekendAllowanceAmount: true,
              holidayAllowanceAmount: true,
              fieldAllowanceAmount: true,
              minWorkMinutes: true,
            },
          },
        },
        orderBy: { date: 'asc' },
      }),
      typeof (this.prisma as any).hrmsWorkforcePolicy?.findMany === 'function'
        ? (this.prisma as any).hrmsWorkforcePolicy
            .findMany({ where: { workspaceId, status: 'ACTIVE', category: { in: ['ATTENDANCE', 'OVERTIME'] } } })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.prisma as any).workspaceSettings?.findUnique === 'function'
        ? (this.prisma as any).workspaceSettings.findUnique({ where: { workspaceId } }).catch(() => null)
        : Promise.resolve(null),
      typeof (this.prisma as any).workspace?.findUnique === 'function'
        ? (this.prisma as any).workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } }).catch(() => null)
        : Promise.resolve(null),
      typeof (this.prisma as any).hrmsShiftDefinition?.findMany === 'function'
        ? (this.prisma as any).hrmsShiftDefinition.findMany({ where: { workspaceId, deletedAt: null } }).catch(() => [])
        : Promise.resolve([]),
      typeof (this.prisma as any).hrmsLeaveLedger?.findMany === 'function'
        ? (this.prisma as any).hrmsLeaveLedger
            .findMany({
              where: {
                workspaceId,
                employeeId: emp.id,
                OR: [{ leaveType: { code: 'COMPENSATORY' } }, { entryType: { startsWith: 'COMP_OFF' } }],
              },
              orderBy: { effectiveDate: 'asc' },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.prisma as any).hrmsPayrollRetroAdjustment?.findMany === 'function'
        ? (this.prisma as any).hrmsPayrollRetroAdjustment
            .findMany({
              where: { workspaceId, employeeId: emp.id },
              orderBy: { createdAt: 'desc' },
              take: 10,
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.prisma as any).leaveRequest?.findMany === 'function'
        ? (this.prisma as any).leaveRequest
            .findMany({
              where: { workspaceId, employeeId: emp.id, status: 'APPROVED', startDate: { lte: periodEnd }, endDate: { gte: periodStart } },
              include: { leaveTypeConfig: { select: { isPaid: true } } },
            })
            .catch(() => [])
        : Promise.resolve([]),
      emp.userId && typeof (this.prisma as any).timeEntry?.findMany === 'function'
        ? (this.prisma as any).timeEntry
            .findMany({
              where: { workspaceId, userId: emp.userId, startedAt: { gte: periodStart, lte: periodEnd } },
              select: { durationSeconds: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const lockedSnapshot =
      currentPeriod?.status === 'LOCKED' && typeof (this.prisma as any).hrmsAttendancePeriodSnapshot?.findFirst === 'function'
        ? await (this.prisma as any).hrmsAttendancePeriodSnapshot
            .findFirst({ where: { periodId: currentPeriod.id, version: currentPeriod.version, employeeId: emp.id } })
            .catch(() => null)
        : null;

    const wsTz = resolveTimeZone(workspaceMeta?.timezone);
    const stdDailyHours = Number(payrollSettings?.standardDailyHours || 8);
    const stdWorkingDays = Number(payrollSettings?.standardWorkingDays || 26);
    const lopDayBasis = String(payrollSettings?.lopDayBasis || 'CALENDAR_DAYS');
    const effPolicy = resolveAttendancePolicy({
      employee: emp,
      policies: workforcePolicies as any[],
      workspaceSettings: wsSettingsRow,
      referenceDate: periodEnd,
    });

    const shiftsMap = new Map<string, any>(
      (shiftsList as any[]).map((sh) => [
        sh.id,
        {
          ...sh,
          shiftAllowanceAmount: Number(sh.shiftAllowanceAmount || 0),
          nightAllowanceAmount: Number(sh.nightAllowanceAmount || 0),
          weekendAllowanceAmount: Number(sh.weekendAllowanceAmount || 0),
          holidayAllowanceAmount: Number(sh.holidayAllowanceAmount || 0),
          fieldAllowanceAmount: Number(sh.fieldAllowanceAmount || 0),
        },
      ]),
    );

    let projPaidLeave = dec(0);
    let projUnpaidLeave = dec(0);
    let projWorkedScheduled = dec(0);
    let projPaidOffsAndHolidays = 0;
    let projScheduledDays = 0;
    let projWeekdayOt = 0;
    let projWeekendOt = 0;
    let projHolidayOt = 0;
    let projNightOt = 0;
    let projApprovedOt = 0;
    let projRawLop = dec(0);
    const seenRecDates = new Set<string>();

    for (const r of periodRecords as any[]) {
      const dk = new Date(r.date).toISOString().slice(0, 10);
      seenRecDates.add(dk);
      const isOff = Boolean(r.isHoliday || r.isWeeklyOff || r.status === 'HOLIDAY' || r.status === 'WEEKLY_OFF');
      const baseMins = r.shift?.minWorkMinutes || stdDailyHours * 60 || 480;
      const pLeave = r.paidLeaveMinutes
        ? Prisma.Decimal.min(dec(1), dec(r.paidLeaveMinutes).dividedBy(baseMins))
        : dec(0);
      const uLeave = r.unpaidLeaveMinutes
        ? Prisma.Decimal.min(dec(1), dec(r.unpaidLeaveMinutes).dividedBy(baseMins))
        : dec(0);
      const units = dec(r.payableUnits ?? (r.status === 'ABSENT' ? 0 : r.status === 'HALF_DAY' ? '0.5' : 1));
      if (isOff) {
        projPaidOffsAndHolidays += 1;
      } else {
        projScheduledDays += 1;
        projPaidLeave = projPaidLeave.plus(pLeave);
        projUnpaidLeave = projUnpaidLeave.plus(uLeave);
        projWorkedScheduled = projWorkedScheduled.plus(Prisma.Decimal.max(dec(0), units.minus(pLeave)));
        if (units.lessThan(1)) projRawLop = projRawLop.plus(dec(1).minus(units));
      }
      const ot = effPolicy.overtimeRequiresApproval
        ? Number(r.approvedOvertimeMinutes || 0)
        : Number(r.approvedOvertimeMinutes || r.rawOvertimeMinutes || r.overtimeMinutes || 0);
      if (ot > 0) {
        projApprovedOt += ot;
        const catSum =
          Number(r.weekdayOvertimeMinutes || 0) +
          Number(r.weekendOvertimeMinutes || 0) +
          Number(r.holidayOvertimeMinutes || 0) +
          Number(r.nightOvertimeMinutes || 0);
        if (catSum > 0) {
          projWeekdayOt += Number(r.weekdayOvertimeMinutes || 0);
          projWeekendOt += Number(r.weekendOvertimeMinutes || 0);
          projHolidayOt += Number(r.holidayOvertimeMinutes || 0);
          projNightOt += Number(r.nightOvertimeMinutes || 0);
        } else {
          const cat = categorizeOvertimeMinutes({
            overtimeMinutes: ot,
            workStart: r.checkInAt,
            workEnd: r.checkOutAt,
            isHoliday: Boolean(r.isHoliday),
            isWeeklyOff: Boolean(r.isWeeklyOff),
            nightWindowStart: effPolicy.nightWindowStart,
            nightWindowEnd: effPolicy.nightWindowEnd,
            timeZone: wsTz,
            multipliers: {
              weekday: 1.5,
              weekend: Number(payrollSettings?.weekendOvertimeMultiplier || 2.0),
              holiday: Number(payrollSettings?.holidayOvertimeMultiplier || 2.5),
              night: Number(payrollSettings?.nightOvertimeMultiplier || 1.75),
            },
          });
          projWeekdayOt += cat.weekdayMinutes;
          projWeekendOt += cat.weekendMinutes;
          projHolidayOt += cat.holidayMinutes;
          projNightOt += cat.nightMinutes;
        }
      }
    }

    const pStartKey = periodStart.toISOString().slice(0, 10);
    const pEndKey = periodEnd.toISOString().slice(0, 10);
    for (const lr of periodApprovedLeaves as any[]) {
      const lStart = new Date(lr.startDate).toISOString().slice(0, 10);
      const lEnd = new Date(lr.endDate).toISOString().slice(0, 10);
      const isPaid = lr.leaveTypeConfig ? lr.leaveTypeConfig.isPaid : lr.leaveType !== 'UNPAID';
      const units = resolveLeaveDurationUnits({
        durationMode: lr.durationMode || 'FULL_DAY',
        totalHours: lr.totalHours,
        startTime: lr.startTime,
        endTime: lr.endTime,
        standardDailyHours: stdDailyHours,
      });
      for (const dk of eachDateKey(lStart < pStartKey ? pStartKey : lStart, lEnd > pEndKey ? pEndKey : lEnd, 45)) {
        if (!seenRecDates.has(dk)) {
          if (isPaid) projPaidLeave = projPaidLeave.plus(dec(units));
          else {
            projUnpaidLeave = projUnpaidLeave.plus(dec(units));
            projRawLop = projRawLop.plus(dec(units));
          }
        }
      }
    }

    const lateRes = computeLateDeductionDays({ records: periodRecords as any[], lateDeduction: effPolicy.lateDeduction });
    const allowRes = computeShiftAndWorkAllowances({
      records: periodRecords as any[],
      shiftsById: shiftsMap,
      activeDaysInPeriod: calendarDaysInPeriod,
      totalCalendarDaysInPeriod: calendarDaysInPeriod,
    });
    const unified = computeUnifiedPayableAndLop({
      lopDayBasis,
      calendarDaysInPeriod,
      activeDaysInPeriod: calendarDaysInPeriod,
      scheduledWorkingDays: projScheduledDays || stdWorkingDays,
      standardWorkingDays: stdWorkingDays,
      rawCalendarPayableDays: Prisma.Decimal.max(dec(0), dec(calendarDaysInPeriod).minus(projRawLop)).toNumber(),
      rawLopDays: projRawLop.toNumber(),
      lateDeductionDays: lateRes.lateDeductionDays,
      workedOnScheduledDays: projWorkedScheduled.toNumber(),
      paidLeaveDays: projPaidLeave.toNumber(),
      paidOffsAndHolidays: projPaidOffsAndHolidays,
    });

    const currentPeriodProjection = lockedSnapshot
      ? {
          periodKey: currentPeriodKey,
          lopDayBasis: String(lockedSnapshot.lopDayBasisApplied || lopDayBasis),
          payableDays: Number(lockedSnapshot.payableDays || 0),
          lopDays: Number(lockedSnapshot.lopDays || 0),
          lateDeductionDays: Number(lockedSnapshot.lateDeductionDays || 0),
          paidLeaveDays: Number(lockedSnapshot.paidLeaveDays || 0),
          unpaidLeaveDays: Number(lockedSnapshot.unpaidLeaveDays || 0),
          overtimeBreakdown: {
            approvedTotalMinutes: Number(lockedSnapshot.approvedOvertimeMinutes || 0),
            weekdayMinutes: Number(lockedSnapshot.weekdayOvertimeMinutes || 0),
            weekendMinutes: Number(lockedSnapshot.weekendOvertimeMinutes || 0),
            holidayMinutes: Number(lockedSnapshot.holidayOvertimeMinutes || 0),
            nightMinutes: Number(lockedSnapshot.nightOvertimeMinutes || 0),
          },
          allowances: {
            totalAmount: roundDec(
              dec(lockedSnapshot.shiftAllowanceAmount || 0)
                .plus(dec(lockedSnapshot.nightAllowanceAmount || 0))
                .plus(dec(lockedSnapshot.weekendAllowanceAmount || 0))
                .plus(dec(lockedSnapshot.holidayAllowanceAmount || 0))
                .plus(dec(lockedSnapshot.fieldAllowanceAmount || 0)),
              2,
            ).toNumber(),
            shiftAllowanceAmount: Number(lockedSnapshot.shiftAllowanceAmount || 0),
            nightAllowanceAmount: Number(lockedSnapshot.nightAllowanceAmount || 0),
            weekendAllowanceAmount: Number(lockedSnapshot.weekendAllowanceAmount || 0),
            holidayAllowanceAmount: Number(lockedSnapshot.holidayAllowanceAmount || 0),
            fieldAllowanceAmount: Number(lockedSnapshot.fieldAllowanceAmount || 0),
            breakdown: Array.isArray(lockedSnapshot.allowanceBreakdownJson) ? lockedSnapshot.allowanceBreakdownJson : [],
          },
          closingStatus: currentPeriod?.status || 'LOCKED',
          snapshotLocked: true,
        }
      : {
          periodKey: currentPeriodKey,
          lopDayBasis,
          payableDays: unified.payableDays,
          lopDays: unified.lopDays,
          lateDeductionDays: lateRes.lateDeductionDays,
          paidLeaveDays: roundDec(projPaidLeave, 2).toNumber(),
          unpaidLeaveDays: roundDec(projUnpaidLeave, 2).toNumber(),
          overtimeBreakdown: {
            approvedTotalMinutes: projApprovedOt,
            weekdayMinutes: projWeekdayOt,
            weekendMinutes: projWeekendOt,
            holidayMinutes: projHolidayOt,
            nightMinutes: projNightOt,
          },
          allowances: allowRes,
          closingStatus: currentPeriod?.status || 'OPEN',
          snapshotLocked: false,
        };

    const compOffSummary = evaluateCompOffLotsFifo({ entries: compOffLedgerRows as any[], asOfDate: new Date() });
    const loggedTaskMinutes = Math.round(
      ((timeEntriesForPeriod as Array<{ durationSeconds: number }>) || []).reduce(
        (s, t) => s + Number(t.durationSeconds || 0),
        0,
      ) / 60,
    );
    const periodAttendanceWorkMinutes = (periodRecords as any[]).reduce((s, r) => s + Number(r.workMinutes || 0), 0);
    const taskTimeEnabled = Boolean(state.features.tasksModuleSubscribed);
    const taskUtilizationSummary = {
      periodKey: currentPeriodKey,
      taskTimeEnabled,
      loggedTaskMinutes,
      attendanceWorkMinutes: periodAttendanceWorkMinutes,
      varianceMinutes: loggedTaskMinutes - periodAttendanceWorkMinutes,
      utilizationPct:
        periodAttendanceWorkMinutes > 0
          ? Math.round((loggedTaskMinutes / periodAttendanceWorkMinutes) * 1000) / 10
          : 0,
      payrollImpact: 'NONE' as const,
    };

    const summary = {
      present: records.filter((r) => ['PRESENT', 'LATE', 'REMOTE'].includes(r.status)).length,
      late: records.filter((r) => r.status === 'LATE' || r.lateMinutes > 0).length,
      halfDay: records.filter((r) => r.status === 'HALF_DAY').length,
      absent: records.filter((r) => r.status === 'ABSENT').length,
      onLeave: records.filter((r) => r.status === 'ON_LEAVE').length,
      remote: records.filter((r) => r.status === 'REMOTE' || r.isWfh).length,
      onDuty: records.filter((r: any) => Boolean(r.isOnDuty)).length,
      totalWorkMinutes: records.reduce((s, r) => s + (r.workMinutes || 0), 0),
      totalExpectedMinutes: records.reduce((s, r) => s + (r.expectedMinutes || 0), 0),
      totalPaidBreakMinutes: records.reduce((s, r) => s + (r.paidBreakMinutes || 0), 0),
      totalUnpaidBreakMinutes: records.reduce((s, r) => s + (r.unpaidBreakMinutes || 0), 0),
      totalUndertimeMinutes: records.reduce((s, r) => s + (r.undertimeMinutes || 0), 0),
      totalOvertimeMinutes: records.reduce((s, r) => s + (r.overtimeMinutes || 0), 0),
      approvedOvertimeMinutes: records.reduce((s, r: any) => s + (r.approvedOvertimeMinutes || 0), 0),
      qrVerifiedCount: records.filter((r) => r.qrVerified).length,
      offlineSyncedCount: records.filter((r) => r.offlineSynced).length,
      openDiscrepancies: records.filter((r) => r.discrepancyStatus === 'OPEN').length,
      pendingCorrections,
    };

    return {
      employee: emp,
      attendanceModuleSubscribed: state.features.attendanceModuleSubscribed,
      lookbackDays: lookback,
      activeShift: activeShiftRes?.shift || null,
      currentPeriod: currentPeriod || null,
      currentPeriodProjection,
      compOffSummary,
      retroAdjustments,
      taskUtilizationSummary,
      summary,
      leaveBalances,
      recentRecords: records.slice(0, 20),
      recentPunchEvents: punchEvents,
    };
  }

  /** Archives / separates an employee (resigned, terminated, suspended, deactivated) while preserving all records. */
  async archiveEmployee(actorId: string, workspaceId: string, employeeId: string, dto: ArchiveEmployeeDto = {}) {
    const { scope } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_EMPLOYEES_ARCHIVE, {
      write: true,
      feature: 'hrms_directory',
    });

    if (scope !== PermissionScope.ALL) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
      if (visible && !visible.includes(employeeId)) {
        throw new ForbiddenException({
          code: 'EMPLOYEE_SCOPE_FORBIDDEN',
          message: 'This employee is outside your authorized scope.',
        });
      }
    }

    const nextStatus = dto.status || 'RESIGNED';
    const exitDate = dto.exitDate ? new Date(dto.exitDate) : new Date();

    const { updated, empId } = await this.prisma.$transaction(async (tx) => {
      await acquireHierarchyLock(tx, workspaceId);
      const emp = await tx.employee.findFirst({ where: { id: employeeId, workspaceId, deletedAt: null } });
      if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

      const nextEmp = await tx.employee.update({
        where: { id: emp.id },
        data: {
          status: nextStatus,
          exitDate,
          exitReason: dto.exitReason || emp.exitReason,
          archivedAt: new Date(),
          archivedById: actorId,
        },
        include: EMPLOYEE_LIST_INCLUDE,
      });

      await tx.hrmsEmploymentHistory.create({
        data: {
          workspaceId,
          employeeId: emp.id,
          changeType: 'ARCHIVED',
          effectiveDate: exitDate,
          previousValues: { status: emp.status } as Prisma.InputJsonValue,
          newValues: { status: nextStatus, archivedAt: nextEmp.archivedAt } as Prisma.InputJsonValue,
          reason: dto.exitReason || `Archived (${nextStatus})`,
          actorId,
        },
      });

      if (emp.membershipId && ['RESIGNED', 'TERMINATED', 'DEACTIVATED'].includes(nextStatus)) {
        await tx.workspaceMembership.updateMany({
          where: { id: emp.membershipId, workspaceId, status: { not: 'DEACTIVATED' }, role: { isNot: { key: 'OWNER' } } },
          data: { status: 'DEACTIVATED', deactivatedAt: new Date(), taskAssignmentEligible: false },
        });
      }

      await tx.hrmsShiftRosterEntry.updateMany({
        where: { workspaceId, employeeId: emp.id, date: { gt: exitDate }, status: { in: ['SCHEDULED', 'REMOTE'] } },
        data: { status: 'OFF', notes: `Archived (${nextStatus})`, updatedById: actorId },
      });
      await tx.hrmsShiftAssignment.updateMany({
        where: { workspaceId, employeeId: emp.id, isActive: true, OR: [{ effectiveTo: null }, { effectiveTo: { gt: exitDate } }] },
        data: { effectiveTo: exitDate, isActive: false },
      });
      await releaseEmployeeExitLeavesInTx(tx, {
        workspaceId,
        employeeId: emp.id,
        exitDate,
        actorId,
        reason: `Employee archived (${nextStatus})`,
      });

      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: nextEmp.id,
        category: 'PROFILE',
        action: 'EMPLOYEE_ARCHIVED',
        resourceType: 'employee',
        resourceId: nextEmp.id,
        summary: `Archived employee ${nextEmp.fullName} (${nextEmp.employeeCode}) as ${nextStatus}`,
        metadata: { status: nextStatus, exitReason: dto.exitReason },
      });

      return { updated: nextEmp, empId: emp.id };
    });

    if (this.attendanceReconciliation) {
      const todayKey = new Date().toISOString().slice(0, 10);
      const exitKey = exitDate.toISOString().slice(0, 10);
      if (exitKey <= todayKey) {
        await this.attendanceReconciliation
          .reconcileWorkspaceRange(workspaceId, exitKey, todayKey, {
            actorId,
            employeeIds: [empId],
            createHolidayAndLeaveRows: false,
          })
          .catch(() => null);
      }
    }

    await this.outbox
      ?.recordEvent({
        eventType: 'hrms.employee.offboarded',
        workspaceId,
        actorId,
        resourceType: 'employee',
        resourceId: updated.id,
        data: { employeeId: updated.id, status: nextStatus, exitDate: exitDate.toISOString() },
      })
      ?.catch(() => null);

    return this.stripConfidentialFromSummary(updated);
  }

  /** Restores an archived employee back to ACTIVE (enforcing seat capacity). */
  async restoreEmployee(actorId: string, workspaceId: string, employeeId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_EMPLOYEES_ARCHIVE, {
      write: true,
      feature: 'hrms_directory',
    });

    const emp = await this.prisma.employee.findFirst({ where: { id: employeeId, workspaceId, deletedAt: null } });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    await this.access.assertEmployeeSeatCapacity(workspaceId, 1);

    const updated = await this.prisma.$transaction(async (tx) => {
      const nextEmp = await tx.employee.update({
        where: { id: emp.id },
        data: { status: 'ACTIVE', archivedAt: null, archivedById: null, exitDate: null, exitReason: null },
        include: EMPLOYEE_LIST_INCLUDE,
      });
      await tx.hrmsEmploymentHistory.create({
        data: {
          workspaceId,
          employeeId: emp.id,
          changeType: emp.exitDate ? 'REJOINED' : 'RESTORED',
          effectiveDate: new Date(),
          previousValues: {
            status: emp.status,
            archivedAt: emp.archivedAt,
            previousExitDate: emp.exitDate,
            previousExitReason: emp.exitReason,
          } as Prisma.InputJsonValue,
          newValues: { status: 'ACTIVE', archivedAt: null, rejoinedAt: new Date().toISOString() } as Prisma.InputJsonValue,
          reason: emp.exitDate
            ? `Employee rejoined/reactivated (prior separation ${emp.exitDate.toISOString().slice(0, 10)} preserved in history)`
            : 'Employee record restored',
          actorId,
        },
      });
      return nextEmp;
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: updated.id,
      category: 'PROFILE',
      action: 'EMPLOYEE_RESTORED',
      resourceType: 'employee',
      resourceId: updated.id,
      summary: `Restored employee ${updated.fullName} (${updated.employeeCode})`,
    });

    return this.stripConfidentialFromSummary(updated);
  }

  /** Bulk update, transfer, archive, or restore employees with per-item outcome reporting. */
  async bulkAction(actorId: string, workspaceId: string, dto: BulkEmployeeActionDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_EMPLOYEES_BULK, {
      write: true,
      feature: 'hrms_bulk_ops',
    });

    const ids = [...new Set(dto.employeeIds || [])];
    if (!ids.length) {
      throw new BadRequestException({ code: 'NO_EMPLOYEES_SELECTED', message: 'Select at least one employee.' });
    }
    if (ids.length > 500) {
      throw new BadRequestException({ code: 'BULK_LIMIT_EXCEEDED', message: 'Bulk action supports up to 500 employees at a time.' });
    }

    const targets = await this.prisma.employee.findMany({
      where: { workspaceId, id: { in: ids }, deletedAt: null },
    });

    if (dto.action === 'RESTORE') {
      const toRestore = targets.filter((e) => e.archivedAt !== null || !HRMS_SEAT_COUNTED_STATUSES.has(e.status));
      await this.access.assertEmployeeSeatCapacity(workspaceId, toRestore.length);
    }

    let updatedCount = 0;
    const errors: Array<{ employeeId: string; message: string }> = [];

    for (const emp of targets) {
      try {
        if (dto.action === 'ARCHIVE') {
          await this.prisma.$transaction(async (tx) => {
            await tx.employee.update({
              where: { id: emp.id },
              data: {
                status: dto.status || 'RESIGNED',
                archivedAt: new Date(),
                archivedById: actorId,
                exitDate: new Date(),
                exitReason: dto.reason || 'Bulk archived',
              },
            });
            await tx.hrmsEmploymentHistory.create({
              data: {
                workspaceId,
                employeeId: emp.id,
                changeType: 'ARCHIVED',
                effectiveDate: new Date(),
                previousValues: { status: emp.status } as Prisma.InputJsonValue,
                newValues: { status: dto.status || 'RESIGNED' } as Prisma.InputJsonValue,
                reason: dto.reason || 'Bulk archived',
                actorId,
              },
            });
          });
        } else if (dto.action === 'RESTORE') {
          await this.prisma.employee.update({
            where: { id: emp.id },
            data: { status: 'ACTIVE', archivedAt: null, archivedById: null },
          });
        } else {
          const mergedTags = dto.addTags?.length
            ? [...new Set([...(emp.tags || []), ...dto.addTags.map((t) => t.trim()).filter(Boolean)])]
            : undefined;
          let bulkMgrUserId: string | null | undefined = undefined;
          const bulkPreSeeds = emp.userId
            ? await resolveAncestorChainUserIds(this.prisma, workspaceId, [
                emp.userId,
                emp.reportingManagerId || '',
              ].filter(Boolean))
            : [];
          await this.prisma.$transaction(async (tx) => {
            await acquireHierarchyLock(tx, workspaceId);
            if (dto.primaryManagerEmployeeId !== undefined) {
              await assertValidReportingMutations(
                tx,
                workspaceId,
                [
                  {
                    employeeId: emp.id,
                    userId: emp.userId,
                    primaryManagerEmployeeId: dto.primaryManagerEmployeeId,
                  },
                ],
                { allowUnlinkedEmployeeManager: true },
              );
              if (dto.primaryManagerEmployeeId) {
                const mgr = await tx.employee.findUnique({
                  where: { id: dto.primaryManagerEmployeeId },
                  select: { userId: true },
                });
                bulkMgrUserId = mgr?.userId ?? null;
              } else {
                bulkMgrUserId = null;
              }
            }
            await tx.employee.update({
              where: { id: emp.id },
              data: {
                ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
                ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
                ...(dto.legalEntityId !== undefined ? { legalEntityId: dto.legalEntityId } : {}),
                ...(dto.teamId !== undefined ? { teamId: dto.teamId } : {}),
                ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
                ...(dto.primaryManagerEmployeeId !== undefined ? { primaryManagerEmployeeId: dto.primaryManagerEmployeeId } : {}),
                ...(bulkMgrUserId !== undefined ? { reportingManagerId: bulkMgrUserId } : {}),
                ...(dto.status !== undefined ? { status: dto.status } : {}),
                ...(dto.employmentType !== undefined ? { employmentType: dto.employmentType } : {}),
                ...(mergedTags ? { tags: mergedTags } : {}),
              },
            });
            if (emp.membershipId && (dto.departmentId !== undefined || bulkMgrUserId !== undefined)) {
              await tx.workspaceMembership.update({
                where: { id: emp.membershipId },
                data: {
                  ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
                  ...(bulkMgrUserId !== undefined ? { reportingManagerId: bulkMgrUserId } : {}),
                },
              });
            }
            await tx.hrmsEmploymentHistory.create({
              data: {
                workspaceId,
                employeeId: emp.id,
                changeType: dto.action === 'TRANSFER' ? 'TRANSFER' : 'STATUS_CHANGE',
                effectiveDate: new Date(),
                previousValues: {
                  departmentId: emp.departmentId,
                  branchId: emp.branchId,
                  status: emp.status,
                } as Prisma.InputJsonValue,
                newValues: {
                  departmentId: dto.departmentId ?? emp.departmentId,
                  branchId: dto.branchId ?? emp.branchId,
                  status: dto.status ?? emp.status,
                } as Prisma.InputJsonValue,
                reason: dto.reason || `Bulk ${dto.action.toLowerCase()}`,
                actorId,
              },
            });
          });
          if (emp.userId && (dto.primaryManagerEmployeeId !== undefined || dto.departmentId !== undefined)) {
            await this.hierarchy?.invalidateHierarchyCaches(
              workspaceId,
              [...bulkPreSeeds, emp.userId, bulkMgrUserId || ''].filter(Boolean),
              actorId,
            );
          }
        }
        updatedCount++;
      } catch (err) {
        errors.push({ employeeId: emp.id, message: (err as Error).message });
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'BULK',
      action: 'BULK_UPDATE',
      resourceType: 'employee',
      summary: `Bulk ${dto.action.toLowerCase()} applied to ${updatedCount}/${ids.length} employees`,
      metadata: { action: dto.action, requested: ids.length, updatedCount, errorCount: errors.length },
    });

    return { action: dto.action, requested: ids.length, updatedCount, errors };
  }

  /** Bulk imports employees with optional dry-run validation and seat capacity check. */
  async bulkImport(actorId: string, workspaceId: string, dto: BulkImportEmployeesDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_EMPLOYEES_BULK, {
      write: !dto.dryRun,
      feature: 'hrms_bulk_ops',
    });

    if (!dto.rows?.length) {
      throw new BadRequestException({ code: 'EMPTY_IMPORT', message: 'Provide at least one employee row to import.' });
    }
    if (dto.rows.length > 500) {
      throw new BadRequestException({ code: 'IMPORT_LIMIT_EXCEEDED', message: 'Import supports up to 500 rows per batch.' });
    }

    const countedRows = dto.rows.filter((r) => HRMS_SEAT_COUNTED_STATUSES.has(r.status || 'ACTIVE')).length;
    const state = await this.access.getSubscriptionState(workspaceId);
    const exceedsSeats = state.seatLimit !== null && state.seatsUsed + countedRows > state.seatLimit;

    const existingCodes = new Set(
      (await this.prisma.employee.findMany({ where: { workspaceId }, select: { employeeCode: true } })).map(
        (e) => e.employeeCode.toUpperCase(),
      ),
    );

    const seenInBatch = new Set<string>();
    const results: Array<{ rowIndex: number; fullName: string; employeeCode?: string; valid: boolean; error?: string; createdId?: string }> = [];

    for (const [idx, row] of dto.rows.entries()) {
      const code = row.employeeCode?.trim().toUpperCase();
      if (!row.fullName?.trim()) {
        results.push({ rowIndex: idx, fullName: '', valid: false, error: 'Full name is required.' });
        continue;
      }
      if (code && (existingCodes.has(code) || seenInBatch.has(code))) {
        results.push({ rowIndex: idx, fullName: row.fullName, employeeCode: code, valid: false, error: `Duplicate employee ID ${code}.` });
        continue;
      }
      if (code) seenInBatch.add(code);
      results.push({ rowIndex: idx, fullName: row.fullName.trim(), employeeCode: code, valid: true });
    }

    if (dto.dryRun) {
      return {
        dryRun: true,
        totalRows: dto.rows.length,
        validCount: results.filter((r) => r.valid).length,
        invalidCount: results.filter((r) => !r.valid).length,
        seatLimit: state.seatLimit,
        seatsUsed: state.seatsUsed,
        exceedsSeats,
        results,
      };
    }

    if (exceedsSeats) {
      await this.access.assertEmployeeSeatCapacity(workspaceId, countedRows);
    }

    let createdCount = 0;
    for (const r of results) {
      if (!r.valid) continue;
      try {
        const created = await this.createEmployee(actorId, workspaceId, dto.rows[r.rowIndex], { skipAccessCheck: true });
        r.createdId = created.id;
        r.employeeCode = created.employeeCode;
        createdCount++;
      } catch (err) {
        r.valid = false;
        r.error = (err as Error).message;
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'BULK',
      action: 'BULK_IMPORT',
      resourceType: 'employee',
      summary: `Bulk imported ${createdCount} of ${dto.rows.length} employee rows`,
      metadata: { totalRows: dto.rows.length, createdCount },
    });

    return {
      dryRun: false,
      totalRows: dto.rows.length,
      createdCount,
      failedCount: dto.rows.length - createdCount,
      results,
    };
  }

  /** Exports scoped employee directory as formula-safe CSV and records an audit trail entry. */
  async exportCsv(actorId: string, workspaceId: string, filters: EmployeeListFilters = {}): Promise<{ fileName: string; csv: string }> {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_EMPLOYEES_BULK, {
      feature: 'hrms_bulk_ops',
    });

    const data = await this.listDirectory(actorId, workspaceId, { ...filters, page: 1, pageSize: 5000 });
    const headers = [
      'Employee ID',
      'Full Name',
      'Work Email',
      'Phone',
      'Status',
      'Employment Type',
      'Department',
      'Team',
      'Branch',
      'Legal Entity',
      'Designation',
      'Job Grade',
      'Category',
      'Primary Manager',
      'Joining Date',
      'Probation End',
      'Login Account Linked',
      'Tags',
    ];

    const lines = [
      headers.map(sanitizeCsvCell).join(','),
      ...data.items.map((e: any) =>
        [
          e.employeeCode,
          e.fullName,
          e.workEmail || e.email || '',
          e.phoneNumber || '',
          e.status,
          e.employmentType,
          e.department?.name || '',
          e.team?.name || '',
          e.branch?.name || '',
          e.legalEntity?.name || '',
          e.designation || e.designationRef?.name || '',
          e.jobGrade?.name || '',
          e.category?.name || '',
          e.primaryManagerEmployee?.fullName || '',
          e.joiningDate ? new Date(e.joiningDate).toISOString().slice(0, 10) : '',
          e.probationEndDate ? new Date(e.probationEndDate).toISOString().slice(0, 10) : '',
          e.hasLoginAccount ? 'Yes' : 'No',
          (e.tags || []).join('; '),
        ]
          .map(sanitizeCsvCell)
          .join(','),
      ),
    ];

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'BULK',
      action: 'BULK_EXPORT',
      resourceType: 'employee',
      summary: `Exported ${data.items.length} employee records to CSV`,
      metadata: { count: data.items.length, filters },
    });

    const stamp = new Date().toISOString().slice(0, 10);
    return { fileName: `hrms-employees-${stamp}.csv`, csv: lines.join('\r\n') };
  }

  /**
   * Idempotently links active workspace members to HRMS Employee profiles and backfills
   * historical attendance metadata safely (e.g. when activating HRMS on an existing Attendance workspace).
   */
  async syncWorkspaceMembershipsAndAttendance(actorId: string, workspaceId: string, lookbackDays = 30) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_EMPLOYEES_CREATE, PermissionKey.HRMS_ATTENDANCE_SYNC, PermissionKey.HRMS_SETTINGS_MANAGE],
      { write: true },
    );

    const [members, existingEmployees] = await Promise.all([
      this.prisma.workspaceMembership.findMany({
        where: {
          workspaceId,
          status: 'ACTIVE',
          memberType: { notIn: ['GUEST', 'EXTERNAL_CLIENT'] },
        },
        include: {
          user: { select: { id: true, displayName: true, email: true, phoneNumber: true, avatarUrl: true } },
        },
        orderBy: { joinedAt: 'asc' },
      }),
      this.prisma.employee.findMany({
        where: { workspaceId, deletedAt: null },
        select: {
          id: true,
          userId: true,
          membershipId: true,
          employeeCode: true,
          workEmail: true,
          email: true,
          departmentId: true,
          designation: true,
        },
      }),
    ]);

    const byUserId = new Map(existingEmployees.filter((e) => e.userId).map((e) => [e.userId!, e]));
    const byMembershipId = new Map(existingEmployees.filter((e) => e.membershipId).map((e) => [e.membershipId!, e]));
    const byEmail = new Map(
      existingEmployees
        .filter((e) => e.workEmail || e.email)
        .map((e) => [(e.workEmail || e.email)!.toLowerCase(), e]),
    );
    const usedCodes = new Set(existingEmployees.map((e) => e.employeeCode));
    let nextSeq = existingEmployees.length + 1;
    const allocCode = () => {
      while (usedCodes.has(`EMP-${String(nextSeq).padStart(4, '0')}`)) nextSeq += 1;
      const c = `EMP-${String(nextSeq).padStart(4, '0')}`;
      usedCodes.add(c);
      nextSeq += 1;
      return c;
    };

    let createdCount = 0;
    let linkedCount = 0;
    let skippedCount = 0;

    for (const m of members) {
      const existingByUser = byUserId.get(m.userId) || byMembershipId.get(m.id);
      if (existingByUser) {
        if (!existingByUser.membershipId || m.employeeCode !== existingByUser.employeeCode) {
          await this.prisma.employee.update({
            where: { id: existingByUser.id },
            data: { membershipId: m.id, userId: m.userId },
          });
          await this.prisma.workspaceMembership.update({
            where: { id: m.id },
            data: { employeeCode: existingByUser.employeeCode },
          });
        }
        skippedCount += 1;
        continue;
      }

      const emailMatch = m.user.email ? byEmail.get(m.user.email.toLowerCase()) : undefined;
      if (emailMatch && !emailMatch.userId) {
        await this.prisma.employee.update({
          where: { id: emailMatch.id },
          data: {
            userId: m.userId,
            membershipId: m.id,
            departmentId: emailMatch.departmentId ?? m.departmentId ?? null,
            designation: emailMatch.designation ?? m.designation ?? null,
          },
        });
        await this.prisma.workspaceMembership.update({
          where: { id: m.id },
          data: { employeeCode: emailMatch.employeeCode },
        });
        byUserId.set(m.userId, emailMatch);
        linkedCount += 1;
        continue;
      }

      // Enforce seat cap before creating brand new Employee record
      await this.access.assertEmployeeSeatCapacity(workspaceId, 1);
      const code = m.employeeCode && !usedCodes.has(m.employeeCode) ? m.employeeCode : allocCode();
      usedCodes.add(code);

      const created = await this.prisma.employee.create({
        data: {
          workspaceId,
          userId: m.userId,
          membershipId: m.id,
          employeeCode: code,
          fullName: m.user.displayName || m.user.email || m.user.phoneNumber || 'Workspace Member',
          workEmail: m.user.email || null,
          email: m.user.email || null,
          phoneNumber: m.user.phoneNumber || null,
          avatarUrl: m.user.avatarUrl || null,
          departmentId: m.departmentId || null,
          designation: m.designation || null,
          reportingManagerId: m.reportingManagerId || null,
          employmentType: m.employmentType || 'FULL_TIME',
          joiningDate: m.joinedAt,
          status: 'ACTIVE',
        },
      });
      await this.prisma.workspaceMembership.update({
        where: { id: m.id },
        data: { employeeCode: created.employeeCode },
      });
      byUserId.set(m.userId, created);
      createdCount += 1;
    }

    // Reconcile historical Attendance 2.0 fields across active period window
    let reconciledAttendanceCount = 0;
    const state = await this.access.getSubscriptionState(workspaceId);
    if (this.attendanceReconciliation && state.features.attendanceModuleSubscribed) {
      const todayKey = new Date().toISOString().slice(0, 10);
      const fromKey = new Date(Date.now() - Math.min(90, Math.max(7, lookbackDays)) * 86_400_000).toISOString().slice(0, 10);
      const res = await this.attendanceReconciliation
        .reconcileWorkspaceRange(workspaceId, fromKey, todayKey, { actorId, createHolidayAndLeaveRows: false })
        .catch(() => ({ processed: 0 }));
      reconciledAttendanceCount = res.processed;
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'BULK',
      action: 'WORKSPACE_WORKFORCE_SYNCED',
      resourceType: 'workspace',
      resourceId: workspaceId,
      summary: `Synced workspace members to HRMS (${createdCount} created, ${linkedCount} linked, ${reconciledAttendanceCount} attendance days reconciled)`,
      metadata: { createdCount, linkedCount, skippedCount, reconciledAttendanceCount },
    });

    await this.outbox
      ?.recordEvent({
        eventType: 'hrms.workforce.synced',
        workspaceId,
        actorId,
        resourceType: 'workspace',
        resourceId: workspaceId,
        data: { createdCount, linkedCount, skippedCount, reconciledAttendanceCount },
      })
      ?.catch(() => null);

    return {
      totalActiveMembers: members.length,
      createdCount,
      linkedCount,
      alreadySyncedCount: skippedCount,
      reconciledAttendanceCount,
    };
  }
}
