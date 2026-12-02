import { EntitlementsService } from '../../saas/core/entitlements.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, Optional, forwardRef } from '@nestjs/common';
import { HierarchyService } from '../../approvals/hierarchy/hierarchy.service';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { CreateEmployeeDto, UpdateEmployeeDto } from '../dto/hr.dto';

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
  ) {}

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
    if (scope === PermissionScope.ALL || scope === PermissionScope.SELECTED_PROJECTS) {
      return null; // Unrestricted within workspace
    }
    if (scope === PermissionScope.NO_ACCESS) {
      return [];
    }
    if (scope === PermissionScope.OWN || scope === PermissionScope.ASSIGNED) {
      return [actorId];
    }

    // TEAM or DEPARTMENT scope: self + direct reports + members in departments actor manages
    const [directReports, managedDepts] = await Promise.all([
      this.prisma.employee.findMany({
        where: { workspaceId, reportingManagerId: actorId, deletedAt: null },
        select: { userId: true },
      }),
      this.prisma.department.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          OR: [
            { managerId: actorId },
            { members: { some: { userId: actorId, departmentRole: { in: ['HEAD', 'MANAGER'] } } } },
          ],
        },
        include: { members: { select: { userId: true } } },
      }),
    ]);

    const ids = new Set<string>([actorId]);
    directReports.forEach((r) => ids.add(r.userId));
    managedDepts.forEach((d) => d.members.forEach((m) => ids.add(m.userId)));

    return Array.from(ids);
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
    let visibleUserIds: string[] | null = null;
    try {
      visibleUserIds = await this.getVisibleUserIdsForScope(actorId, workspaceId, scope);
      if (visibleUserIds && visibleUserIds.length === 0) {
        return [];
      }

      const where: any = {
        workspaceId,
        deletedAt: null,
        ...(visibleUserIds ? { userId: { in: visibleUserIds } } : {}),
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
        if (scope === PermissionScope.OWN || scope === PermissionScope.ASSIGNED) {
          list = list.filter((e) => e.userId === actorId);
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

    const employeeCode = dto.employeeCode || (await this.generateUniqueEmployeeCode(workspaceId));

    const employee = await this.prisma.$transaction(async (tx) => {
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

      return created;
    });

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
    const visibleUserIds = await this.getVisibleUserIdsForScope(actorId, workspaceId, scope);

    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
    });

    if (!employee) {
      throw new NotFoundException('Employee profile not found in this workspace.');
    }

    if (visibleUserIds && !visibleUserIds.includes(employee.userId)) {
      throw new ForbiddenException('You do not have scope authority to edit this employee.');
    }
    await this.hierarchy?.assertNoReportingCycle(employee.workspaceId, employee.userId, dto.reportingManagerId);

    const updated = await this.prisma.employee.update({
      where: { id: employeeId },
      data: {
        ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
        ...(dto.email !== undefined ? { email: dto.email } : {}),
        ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
        ...(dto.designation !== undefined ? { designation: dto.designation } : {}),
        ...(dto.reportingManagerId !== undefined
          ? { reportingManagerId: dto.reportingManagerId }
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
      await this.prisma.workspaceMembership.update({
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

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'employee.updated',
      resourceType: 'employee',
      resourceId: employeeId,
      newValues: { ...dto },
    });

    return updated;
  }

  private async resolveEmployeeForDocuments(workspaceId: string, employeeId: string) {
    if (this.devStore?.isDevModeActive()) {
      const devEmp = this.devStore.employees.get(employeeId);
      if (devEmp && devEmp.workspaceId === workspaceId) return devEmp;
    }
    const emp = await this.prisma.employee
      .findUnique({ where: { id: employeeId } })
      .catch(() => null);
    if (!emp || emp.workspaceId !== workspaceId) {
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found in this workspace.' });
    }
    return emp;
  }

  async listEmployeeDocuments(actorId: string, workspaceId: string, employeeId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.EMPLOYEES_VIEW, { workspaceId });
    await this.resolveEmployeeForDocuments(workspaceId, employeeId);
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

  async uploadEmployeeDocument(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.EMPLOYEES_MANAGE, { workspaceId });
    await this.resolveEmployeeForDocuments(workspaceId, employeeId);
    if (!this.platformStorage) {
      throw new BadRequestException({ code: 'STORAGE_UNAVAILABLE', message: 'Storage service unavailable.' });
    }
    const uploaded = await this.platformStorage.uploadFile({
      workspaceId,
      ownerUserId: actorId,
      entityType: 'EMPLOYEE_DOCUMENT',
      entityId: employeeId,
      originalFileName: file.originalname || 'document.pdf',
      mimeType: file.mimetype || 'application/octet-stream',
      buffer: file.buffer,
      isPrivate: true,
    });
    return {
      ...uploaded,
      id: uploaded.assetId,
      downloadUrl: `/api/v1/workspaces/${workspaceId}/employees/${employeeId}/documents/${uploaded.assetId}/download`,
    };
  }

  async downloadEmployeeDocument(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    documentId: string,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.EMPLOYEES_VIEW, { workspaceId });
    await this.resolveEmployeeForDocuments(workspaceId, employeeId);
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
    await this.resolveEmployeeForDocuments(workspaceId, employeeId);
    if (!this.platformStorage) {
      throw new BadRequestException({ code: 'STORAGE_UNAVAILABLE', message: 'Storage service unavailable.' });
    }
    const asset = await this.platformStorage.getAssetById(documentId);
    this.platformStorage.assertWorkspaceIsolation(asset.workspaceId, workspaceId);
    if (asset.entityType !== 'EMPLOYEE_DOCUMENT' || asset.entityId !== employeeId) {
      throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Employee document not found.' });
    }
    await this.platformStorage.deleteObject({
      providerKey: asset.providerKey,
      storageKey: asset.storageKey,
      bucketName: asset.bucketName,
      assetId: asset.id,
    });
    return { success: true };
  }
}
