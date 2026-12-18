import { EntitlementsService } from '../../saas/core/entitlements.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional, forwardRef } from '@nestjs/common';
import * as crypto from 'crypto';
import { HierarchyService } from '../../approvals/hierarchy/hierarchy.service';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { CreateEmployeeDto, UpdateEmployeeDto } from '../dto/hr.dto';
import {
  acquireHierarchyLock,
  assertValidReportingMutations,
  resolveAncestorChainUserIds,
} from '../hierarchy-graph.helper';
import {
  assertUserInVisibleScope,
  resolveVisibleEmployeeIds,
  resolveVisibleEmployeeUserIds,
} from './employee-scope.helper';

@Injectable()
export class EmployeesService {
  @Optional() @Inject(forwardRef(() => HierarchyService)) private readonly hierarchy?: HierarchyService;

  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;
  @Optional() @Inject(PlatformStorageService) private readonly platformStorage?: PlatformStorageService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly outboxService?: OutboxService,
  ) {}

  async resolveEmployeeForActor(workspaceId: string, userId: string) {
    if (!userId || !this.prisma?.employee?.findFirst) return null;
    return this.prisma.employee.findFirst({
      where: { workspaceId, userId, deletedAt: null, archivedAt: null },
      select: {
        id: true,
        workspaceId: true,
        userId: true,
        employeeCode: true,
        fullName: true,
        firstName: true,
        lastName: true,
        departmentId: true,
        branchId: true,
        teamId: true,
        designationId: true,
        designation: true,
        categoryId: true,
        employmentType: true,
        workMode: true,
        workLocation: true,
        reportingManagerId: true,
        status: true,
      },
    });
  }

  async generateUniqueEmployeeCode(workspaceId: string): Promise<string> {
    const count = await this.prisma.employee.count({ where: { workspaceId } });
    let seq = count + 1;
    while (seq < count + 1000) {
      const code = `EMP-${String(seq).padStart(4, '0')}`;
      const existing = await this.prisma.employee.findUnique({
        where: { workspaceId_employeeCode: { workspaceId, employeeCode: code } },
      });
      if (!existing) return code;
      seq++;
    }
    return `EMP-${Date.now().toString(36).toUpperCase()}`;
  }

  /**
   * Resolves which user IDs the actor is allowed to view/manage in HR modules based on scope.
   */
  async getVisibleUserIdsForScope(
    actorId: string,
    workspaceId: string,
    scope: PermissionScope,
  ): Promise<string[] | null> {
    const employeeScope = scope === PermissionScope.SELECTED_PROJECTS ? PermissionScope.OWN : scope;
    return resolveVisibleEmployeeUserIds(this.prisma, actorId, workspaceId, employeeScope, this.devStore);
  }

  async getVisibleEmployeeIdsForScope(
    actorId: string,
    workspaceId: string,
    scope: PermissionScope,
  ): Promise<string[] | null> {
    return resolveVisibleEmployeeIds(this.prisma, actorId, workspaceId, scope, this.devStore);
  }

  async listEmployees(
    actorId: string,
    workspaceId: string,
    query?: { status?: string; departmentId?: string; search?: string },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.EMPLOYEES_VIEW, { workspaceId });
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.EMPLOYEES_VIEW, {
      workspaceId,
    });
    try {
      const visibleEmpIds = await this.getVisibleEmployeeIdsForScope(actorId, workspaceId, scope);
      if (visibleEmpIds && visibleEmpIds.length === 0) {
        return [];
      }

      const where: any = {
        workspaceId,
        deletedAt: null,
        ...(visibleEmpIds ? { id: { in: visibleEmpIds } } : {}),
      };
      if (query?.status && query.status !== 'ALL') {
        where.status = query.status;
      }
      if (query?.departmentId) {
        where.departmentId = query.departmentId;
      }

      const employees = await this.prisma.employee.findMany({
        where,
        include: {
          user: { select: { id: true, displayName: true, avatarUrl: true, phoneNumber: true, email: true } },
          department: { select: { id: true, name: true, code: true, color: true } },
          membership: { include: { role: { select: { id: true, name: true, key: true } } } },
          attendanceCredentials: {
            where: { status: 'ACTIVE' },
            select: { id: true, credentialType: true, externalBadgeId: true },
          },
          shiftAssignments: {
            where: { isActive: true },
            orderBy: { effectiveFrom: 'desc' },
            take: 1,
            include: { shift: { select: { id: true, name: true, startTime: true, endTime: true, isOvernight: true } } },
          },
        },
        orderBy: [{ employeeCode: 'asc' }],
      });

      if (query?.search?.trim()) {
        const q = query.search.trim().toLowerCase();
        return employees.filter(
          (e) =>
            e.fullName.toLowerCase().includes(q) ||
            e.employeeCode.toLowerCase().includes(q) ||
            e.email?.toLowerCase().includes(q) ||
            e.designation?.toLowerCase().includes(q),
        );
      }

      return employees;
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.warnFallback('listEmployees');
        let list = Array.from(this.devStore.employees.values()).filter(
          (e) => e.workspaceId === workspaceId && !e.deletedAt,
        );
        if (scope === PermissionScope.NO_ACCESS) return [];
        const visibleInDev = await this.getVisibleEmployeeIdsForScope(actorId, workspaceId, scope);
        if (visibleInDev !== null) {
          const allowedSet = new Set(visibleInDev);
          list = list.filter((e) => allowedSet.has(e.id));
        }
        if (query?.status && query.status !== 'ALL') {
          list = list.filter((e) => e.status === query.status);
        }
        if (query?.departmentId) {
          list = list.filter((e) => e.departmentId === query.departmentId);
        }
        if (query?.search?.trim()) {
          const q = query.search.trim().toLowerCase();
          list = list.filter(
            (e) =>
              e.fullName?.toLowerCase().includes(q) ||
              e.employeeCode?.toLowerCase().includes(q) ||
              e.designation?.toLowerCase().includes(q),
          );
        }
        return list;
      }
      throw err;
    }
  }

  async createOrLinkEmployee(actorId: string, workspaceId: string, dto: CreateEmployeeDto) {
    await this.authz.assertPermission(actorId, PermissionKey.EMPLOYEES_CREATE, { workspaceId });

    const membership = await this.prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: dto.userId } },
    });

    if (!membership || membership.status !== 'ACTIVE') {
      throw new BadRequestException('Employee must be an active member of this workspace.');
    }

    const existing = await this.prisma.employee.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: dto.userId } },
    });
    if (existing) {
      throw new BadRequestException('An employee profile already exists for this member.');
    }

    await this.entitlements?.assertCapacity?.(workspaceId, 'hrms_employees_max', 1);

    const employeeCode = dto.employeeCode || (await this.generateUniqueEmployeeCode(workspaceId));

    const employee = await this.prisma.$transaction(async (tx) => {
      await acquireHierarchyLock(tx, workspaceId);
      if (dto.departmentId) {
        const dept = await tx.department.findFirst({
          where: { id: dto.departmentId, workspaceId, deletedAt: null, status: 'ACTIVE' },
          select: { id: true },
        });
        if (!dept) {
          throw new BadRequestException('Selected department is invalid or inactive in this workspace.');
        }
      }
      if (dto.reportingManagerId) {
        await assertValidReportingMutations(tx, workspaceId, [
          { userId: dto.userId, reportingManagerId: dto.reportingManagerId },
        ]);
      }

      let primaryMgrEmpId: string | null = null;
      if (dto.reportingManagerId) {
        const mgrEmp = await tx.employee.findFirst({
          where: { workspaceId, userId: dto.reportingManagerId, deletedAt: null },
          select: { id: true },
        });
        primaryMgrEmpId = mgrEmp?.id || null;
      }

      const created = await tx.employee.create({
        data: {
          workspaceId,
          userId: dto.userId,
          membershipId: membership.id,
          employeeCode,
          fullName: dto.fullName.trim(),
          email: dto.email,
          phoneNumber: dto.phoneNumber,
          departmentId: dto.departmentId,
          designation: dto.designation,
          reportingManagerId: dto.reportingManagerId,
          primaryManagerEmployeeId: primaryMgrEmpId,
          employmentType: dto.employmentType || 'FULL_TIME',
          joiningDate: dto.joiningDate ? new Date(dto.joiningDate) : new Date(),
          status: 'ACTIVE',
          settings: dto.settings ? JSON.stringify(dto.settings) : null,
        },
        include: {
          department: { select: { id: true, name: true, code: true } },
        },
      });

      await tx.workspaceMembership.update({
        where: { id: membership.id },
        data: {
          employeeCode,
          departmentId: dto.departmentId,
          designation: dto.designation,
          reportingManagerId: dto.reportingManagerId,
          employmentType: dto.employmentType || 'FULL_TIME',
        },
      });

      if (dto.departmentId) {
        await tx.departmentMember?.upsert?.({
          where: { departmentId_userId: { departmentId: dto.departmentId, userId: dto.userId } },
          create: { departmentId: dto.departmentId, userId: dto.userId, addedBy: actorId },
          update: {},
        });
      }

      return created;
    });

    if (dto.reportingManagerId || dto.departmentId) {
      const affected = await resolveAncestorChainUserIds(this.prisma, workspaceId, [
        dto.userId,
        dto.reportingManagerId || '',
      ].filter(Boolean));
      for (const uid of affected) {
        await this.authz.invalidateAndNotify?.(workspaceId, uid, actorId, 'HIERARCHY_UPDATED', true);
      }
    }

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'employee.created',
      resourceType: 'employee',
      resourceId: employee.id,
      newValues: { employeeCode, userId: dto.userId, departmentId: dto.departmentId },
    });

    return employee;
  }

  async updateEmployee(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    dto: UpdateEmployeeDto,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.EMPLOYEES_EDIT, { workspaceId });
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.EMPLOYEES_EDIT, {
      workspaceId,
    });
    const visibleEmpIds = await this.getVisibleEmployeeIdsForScope(actorId, workspaceId, scope);

    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
    });

    if (!employee) {
      throw new NotFoundException('Employee profile not found in this workspace.');
    }

    if (visibleEmpIds !== null && !visibleEmpIds.includes(employee.id)) {
      throw new ForbiddenException('You do not have scope authority to edit this employee.');
    }
    let preAncestors: string[] = [];
    const updated = await this.prisma.$transaction(async (tx) => {
      await acquireHierarchyLock(tx, workspaceId);
      if (dto.departmentId) {
        const dept = await tx.department.findFirst({
          where: { id: dto.departmentId, workspaceId, deletedAt: null, status: 'ACTIVE' },
          select: { id: true },
        });
        if (!dept) {
          throw new BadRequestException('Selected department is invalid or inactive in this workspace.');
        }
      }
      if (employee.userId) {
        preAncestors = await resolveAncestorChainUserIds(tx, workspaceId, [
          employee.userId,
          employee.reportingManagerId || '',
        ].filter(Boolean));
        if (dto.reportingManagerId !== undefined) {
          await assertValidReportingMutations(tx, workspaceId, [
            { userId: employee.userId, reportingManagerId: dto.reportingManagerId },
          ]);
        }
      }

      let primaryMgrEmpId: string | null | undefined = undefined;
      if (dto.reportingManagerId !== undefined) {
        if (!dto.reportingManagerId) {
          primaryMgrEmpId = null;
        } else {
          const mgrEmp = await tx.employee.findFirst({
            where: { workspaceId, userId: dto.reportingManagerId, deletedAt: null },
            select: { id: true },
          });
          primaryMgrEmpId = mgrEmp?.id ?? null;
        }
      }

      const nextEmp = await tx.employee.update({
        where: { id: employeeId },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
          ...(dto.email !== undefined ? { email: dto.email } : {}),
          ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
          ...(dto.designation !== undefined ? { designation: dto.designation } : {}),
          ...(dto.reportingManagerId !== undefined
            ? { reportingManagerId: dto.reportingManagerId, primaryManagerEmployeeId: primaryMgrEmpId }
            : {}),
          ...(dto.employmentType !== undefined ? { employmentType: dto.employmentType } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.joiningDate !== undefined ? { joiningDate: new Date(dto.joiningDate) } : {}),
          ...(dto.settings !== undefined ? { settings: JSON.stringify(dto.settings) } : {}),
        },
        include: {
          department: { select: { id: true, name: true, code: true } },
        },
      });

      if (employee.membershipId) {
        await tx.workspaceMembership.update({
          where: { id: employee.membershipId },
          data: {
            ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
            ...(dto.designation !== undefined ? { designation: dto.designation } : {}),
            ...(dto.reportingManagerId !== undefined
              ? { reportingManagerId: dto.reportingManagerId }
              : {}),
            ...(dto.employmentType !== undefined ? { employmentType: dto.employmentType } : {}),
          },
        });
      }

      if (dto.departmentId && employee.userId) {
        await tx.departmentMember?.upsert?.({
          where: { departmentId_userId: { departmentId: dto.departmentId, userId: employee.userId } },
          create: { departmentId: dto.departmentId, userId: employee.userId, addedBy: actorId },
          update: {},
        });
      }

      return nextEmp;
    });

    if (employee.userId && (dto.reportingManagerId !== undefined || dto.departmentId !== undefined)) {
      const postAncestors = await resolveAncestorChainUserIds(this.prisma, workspaceId, [
        employee.userId,
        dto.reportingManagerId || '',
      ].filter(Boolean));
      for (const uid of new Set([...preAncestors, ...postAncestors])) {
        await this.authz.invalidateAndNotify?.(workspaceId, uid, actorId, 'HIERARCHY_UPDATED', true);
      }
    }

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'employee.updated',
      resourceType: 'employee',
      resourceId: employeeId,
      newValues: { ...dto },
    });

    if (dto.departmentId !== undefined && dto.departmentId !== employee.departmentId && employee.userId) {
      await this.outboxService
        ?.recordEvent({
          eventType: 'employee.department.changed',
          workspaceId,
          actorId,
          resourceType: 'department',
          resourceId: dto.departmentId || employee.departmentId || workspaceId,
          resourceVersion: 1,
          data: {
            targetUserId: employee.userId,
            userId: employee.userId,
            departmentId: dto.departmentId || null,
            departmentName: updated.department?.name || '',
            previousDepartmentId: employee.departmentId || null,
          },
        })
        ?.catch?.(() => null);
    }

    return updated;
  }

  private async resolveEmployeeForDocuments(workspaceId: string, employeeId: string) {
    if (this.devStore?.isDevModeActive()) {
      const devEmp = this.devStore.employees.get(employeeId);
      if (devEmp && devEmp.workspaceId === workspaceId && !devEmp.deletedAt) return devEmp;
    }
    const emp =
      typeof (this.prisma.employee as any)?.findFirst === 'function'
        ? await this.prisma.employee
            .findFirst({ where: { id: employeeId, workspaceId, deletedAt: null } })
            .catch(() => null)
        : await this.prisma.employee.findUnique({ where: { id: employeeId } }).catch(() => null);
    if (!emp || emp.workspaceId !== workspaceId || emp.deletedAt) {
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found in this workspace.' });
    }
    return emp;
  }

  private async assertCanReadEmployeeDocuments(actorId: string, workspaceId: string, emp: any) {
    if (emp.userId === actorId) {
      await this.authz.assertPermission(actorId, PermissionKey.WORKSPACE_READ, { workspaceId });
      return;
    }
    await this.authz.assertPermission(actorId, PermissionKey.EMPLOYEES_VIEW, { workspaceId });
    const scope =
      typeof (this.authz as any).getEffectiveScope === 'function'
        ? await this.authz.getEffectiveScope(actorId, PermissionKey.EMPLOYEES_VIEW, { workspaceId })
        : PermissionScope.NO_ACCESS;
    const visibleEmpIds = await this.getVisibleEmployeeIdsForScope(actorId, workspaceId, scope);
    if (visibleEmpIds !== null && !visibleEmpIds.includes(emp.id)) {
      throw new ForbiddenException({
        code: 'EMPLOYEE_SCOPE_FORBIDDEN',
        message: 'You cannot view employee documents outside your authorized reporting or department scope.',
      });
    }
  }

  async listEmployeeDocuments(actorId: string, workspaceId: string, employeeId: string) {
    const emp = await this.resolveEmployeeForDocuments(workspaceId, employeeId);
    await this.assertCanReadEmployeeDocuments(actorId, workspaceId, emp);
    if (this.devStore?.isDevModeActive()) {
      const devDocs = Array.from(this.devStore.storedFileAssets.values()).filter(
        (a) => !a.deletedAt && a.workspaceId === workspaceId && a.entityType === 'EMPLOYEE_DOCUMENT' && a.entityId === employeeId,
      );
      return devDocs.map((d) => ({
        ...d,
        downloadUrl: `/api/v1/workspaces/${workspaceId}/employees/${employeeId}/documents/${d.id}/download`,
      }));
    }
    const rows = await this.prisma.storedFileAsset.findMany({
      where: {
        workspaceId,
        entityType: 'EMPLOYEE_DOCUMENT',
        entityId: employeeId,
        deletedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((d) => ({
      ...d,
      downloadUrl: `/api/v1/workspaces/${workspaceId}/employees/${employeeId}/documents/${d.id}/download`,
    }));
  }

  /**
   * PHX-005: document writes must reach the employee with the manage scope and with the visibility scope that
   * reads use. Runs before any storage or metadata mutation. The
   * employee's own record (self-service) is governed by the permission alone.
   */
  private async assertEmployeeInManageScope(actorId: string, workspaceId: string, emp: { id: string; userId?: string | null }) {
    if (emp.userId === actorId) return;
    // Both scopes must reach the employee: seeing everybody does not make everybody's file theirs to change
    for (const permission of [PermissionKey.EMPLOYEES_MANAGE, PermissionKey.EMPLOYEES_VIEW]) {
      const scope =
        typeof (this.authz as any).getEffectiveScope === 'function'
          ? await this.authz.getEffectiveScope(actorId, permission, { workspaceId })
          : PermissionScope.NO_ACCESS;
      const visibleEmpIds = await this.getVisibleEmployeeIdsForScope(actorId, workspaceId, scope);
      if (visibleEmpIds !== null && !visibleEmpIds.includes(emp.id)) {
        throw new ForbiddenException({
          code: 'EMPLOYEE_SCOPE_FORBIDDEN',
          message: 'You cannot manage employee documents outside your authorized reporting or department scope.',
        });
      }
    }
  }

  async uploadEmployeeDocument(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
    options?: { idempotencyKey?: string },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.EMPLOYEES_MANAGE, { workspaceId });
    const emp = await this.resolveEmployeeForDocuments(workspaceId, employeeId);
    await this.assertEmployeeInManageScope(actorId, workspaceId, emp);
    if (!this.platformStorage) {
      throw new BadRequestException({ code: 'STORAGE_UNAVAILABLE', message: 'Storage service unavailable.' });
    }
    if (!file || !file.buffer || file.buffer.byteLength === 0) {
      throw new BadRequestException({ code: 'EMPTY_UPLOAD_FILE', message: 'Uploaded file is empty.' });
    }

    const idemKey = options?.idempotencyKey?.trim() || null;
    const checksumSha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');

    const runUploadOnce = async () => {
      // Idempotency recovery for retries sharing an explicit operation key (never key by filename alone)
      if (idemKey && typeof this.prisma?.auditLog?.findMany === 'function') {
        const recentAudits = await this.prisma.auditLog.findMany({
          where: {
            workspaceId,
            action: 'employee.document.uploaded',
            resourceType: 'employee',
            resourceId: employeeId,
          },
          orderBy: { createdAt: 'desc' },
          take: 25,
        });
        for (const a of recentAudits) {
          let parsed: Record<string, any> = {};
          try {
            parsed = typeof a.newValues === 'string' ? JSON.parse(a.newValues) : ((a.newValues as any) || {});
          } catch {
            parsed = {};
          }
          if (parsed.idempotencyKey === idemKey && parsed.assetId) {
            const existingAsset = await this.platformStorage!.getAssetById(parsed.assetId).catch(() => null);
            if (existingAsset && existingAsset.workspaceId === workspaceId && existingAsset.entityId === employeeId && !existingAsset.deletedAt) {
              if (existingAsset.checksum && existingAsset.checksum !== checksumSha256) {
                throw new ConflictException({
                  code: 'IDEMPOTENCY_KEY_CONFLICT',
                  message: 'Upload idempotencyKey was already used for a different file payload.',
                });
              }
              return {
                assetId: existingAsset.id,
                id: existingAsset.id,
                providerKey: existingAsset.providerKey,
                bucketName: existingAsset.bucketName,
                storageKey: existingAsset.storageKey,
                originalFileName: existingAsset.originalFileName,
                mimeType: existingAsset.mimeType,
                sizeBytes: existingAsset.sizeBytes,
                checksumSha256: existingAsset.checksum || checksumSha256,
                expiresAt: existingAsset.expiresAt ? new Date(existingAsset.expiresAt).toISOString() : null,
                downloadUrl: `/api/v1/workspaces/${workspaceId}/employees/${employeeId}/documents/${existingAsset.id}/download`,
              };
            }
          }
        }
      }

      // The storage adapter binds the object to this workspace and employee and removes it again if the
      // metadata row cannot be written, so a failed upload leaves neither a file nor an accessible asset.
      const uploaded = await this.platformStorage!.uploadFile({
        workspaceId,
        ownerUserId: actorId,
        entityType: 'EMPLOYEE_DOCUMENT',
        entityId: employeeId,
        originalFileName: file.originalname || 'document.pdf',
        mimeType: file.mimetype || 'application/octet-stream',
        buffer: file.buffer,
        isPrivate: true,
      });
      try {
        // Audit only after the asset is stored. Identifiers only: no file name or content.
        await this.audit.logEvent({
          userId: actorId,
          workspaceId,
          action: 'employee.document.uploaded',
          resourceType: 'employee',
          resourceId: employeeId,
          newValues: {
            assetId: uploaded.assetId,
            mimeType: uploaded.mimeType,
            sizeBytes: uploaded.sizeBytes,
            ...(idemKey ? { idempotencyKey: idemKey, checksumSha256 } : {}),
          },
        });
      } catch (err) {
        await this.platformStorage!.deleteObject({
          providerKey: uploaded.providerKey,
          storageKey: uploaded.storageKey,
          bucketName: uploaded.bucketName,
          assetId: uploaded.assetId,
        }).catch(() => undefined);
        throw err;
      }
      return {
        ...uploaded,
        id: uploaded.assetId,
        downloadUrl: `/api/v1/workspaces/${workspaceId}/employees/${employeeId}/documents/${uploaded.assetId}/download`,
      };
    };

    if (idemKey && typeof this.prisma?.$transaction === 'function') {
      return this.prisma.$transaction(async (tx) => {
        if (typeof tx.$executeRaw === 'function') {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hr_emp_doc:${workspaceId}`}), hashtext(${`${employeeId}:${idemKey}`}))`;
        }
        return runUploadOnce();
      });
    }

    return runUploadOnce();
  }

  async downloadEmployeeDocument(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    documentId: string,
  ) {
    const emp = await this.resolveEmployeeForDocuments(workspaceId, employeeId);
    await this.assertCanReadEmployeeDocuments(actorId, workspaceId, emp);
    if (!this.platformStorage) {
      throw new BadRequestException({ code: 'STORAGE_UNAVAILABLE', message: 'Storage service unavailable.' });
    }
    const asset = await this.platformStorage.getAssetById(documentId);
    this.platformStorage.assertWorkspaceIsolation(asset.workspaceId, workspaceId);
    if (asset.entityType !== 'EMPLOYEE_DOCUMENT' || asset.entityId !== employeeId) {
      throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Employee document not found.' });
    }
    const buffer = await this.platformStorage.downloadObject({
      providerKey: asset.providerKey,
      storageKey: asset.storageKey,
      bucketName: asset.bucketName,
    });
    return { asset, buffer };
  }

  async deleteEmployeeDocument(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    documentId: string,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.EMPLOYEES_MANAGE, { workspaceId });
    const emp = await this.resolveEmployeeForDocuments(workspaceId, employeeId);
    await this.assertEmployeeInManageScope(actorId, workspaceId, emp);
    if (!this.platformStorage) {
      throw new BadRequestException({ code: 'STORAGE_UNAVAILABLE', message: 'Storage service unavailable.' });
    }
    const asset = await this.platformStorage.getAssetById(documentId);
    this.platformStorage.assertWorkspaceIsolation(asset.workspaceId, workspaceId);
    // A document already removed by an earlier request is reported as not found; the repeat changes nothing.
    if (asset.entityType !== 'EMPLOYEE_DOCUMENT' || asset.entityId !== employeeId || asset.deletedAt) {
      throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Employee document not found.' });
    }

    const executeDelete = async () => {
      await this.platformStorage!.deleteObject({
        providerKey: asset.providerKey,
        storageKey: asset.storageKey,
        bucketName: asset.bucketName,
        assetId: asset.id,
      });
      await this.audit.logEvent({
        userId: actorId,
        workspaceId,
        action: 'employee.document.deleted',
        resourceType: 'employee',
        resourceId: employeeId,
        newValues: { assetId: asset.id },
      });
      return { success: true };
    };

    if (
      typeof this.prisma?.$transaction === 'function' &&
      typeof (this.prisma as any)?.storedFileAsset?.findFirst === 'function'
    ) {
      return this.prisma.$transaction(async (tx) => {
        if (typeof tx.$executeRaw === 'function') {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hr_emp_doc_del:${workspaceId}`}), hashtext(${asset.id}))`;
        }
        const fresh = await tx.storedFileAsset.findFirst({
          where: { id: asset.id, workspaceId, entityType: 'EMPLOYEE_DOCUMENT', entityId: employeeId, deletedAt: null },
          select: { id: true },
        });
        if (!fresh) {
          throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Employee document not found.' });
        }
        return executeDelete();
      });
    }

    return executeDelete();
  }
}
