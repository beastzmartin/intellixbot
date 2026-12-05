import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { v4 as uuid } from 'uuid';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { AcknowledgeWorkforcePolicyDto, UpsertWorkforcePolicyDto } from '../dto/hrms-workforce.dto';

@Injectable()
export class HrmsPoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    @Optional() private readonly notifications?: NotificationEngineService,
  ) {}

  async listPolicies(
    actorId: string,
    workspaceId: string,
    query?: { category?: string; scopeType?: string; includeSuperseded?: string },
  ) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_POLICIES_VIEW, PermissionKey.HRMS_VIEW],
      { feature: 'hrms_policies', allowSelfServiceWhenRestricted: true },
    );

    const myEmp = await this.prisma.employee.findFirst({
      where: { workspaceId, userId: actorId, deletedAt: null },
      select: { id: true, departmentId: true, branchId: true },
    });

    const policies = await this.prisma.hrmsWorkforcePolicy.findMany({
      where: {
        workspaceId,
        ...(query?.category && query.category !== 'ALL' ? { category: query.category.toUpperCase() } : {}),
        ...(query?.scopeType && query.scopeType !== 'ALL' ? { scopeType: query.scopeType.toUpperCase() } : {}),
        ...(query?.includeSuperseded === 'true' ? {} : { status: { in: ['ACTIVE', 'DRAFT'] } }),
      },
      include: {
        _count: { select: { acknowledgments: true } },
        acknowledgments: myEmp
          ? { where: { employeeId: myEmp.id }, select: { acknowledgedAt: true, policyVersion: true } }
          : false,
      },
      orderBy: [{ category: 'asc' }, { code: 'asc' }, { version: 'desc' }],
    });

    const totalActiveEmployees = await this.prisma.employee.count({
      where: { workspaceId, deletedAt: null, archivedAt: null },
    });

    return policies.map((p) => ({
      ...p,
      acknowledgedByMe: Array.isArray(p.acknowledgments) && p.acknowledgments.length > 0,
      myAcknowledgedAt: Array.isArray(p.acknowledgments) && p.acknowledgments[0]?.acknowledgedAt ? p.acknowledgments[0].acknowledgedAt : null,
      appliesToMe:
        p.scopeType === 'WORKSPACE' ||
        (p.scopeType === 'DEPARTMENT' && myEmp?.departmentId === p.scopeTargetId) ||
        (p.scopeType === 'BRANCH' && myEmp?.branchId === p.scopeTargetId) ||
        (p.scopeType === 'EMPLOYEE' && myEmp?.id === p.scopeTargetId),
      acknowledgmentCount: p._count.acknowledgments,
      totalActiveEmployees,
    }));
  }

  async getPolicyRevisions(actorId: string, workspaceId: string, policyGroupId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_POLICIES_VIEW, PermissionKey.HRMS_VIEW],
      { feature: 'hrms_policies', allowSelfServiceWhenRestricted: true },
    );
    return this.prisma.hrmsWorkforcePolicy.findMany({
      where: { workspaceId, policyGroupId },
      include: { _count: { select: { acknowledgments: true } } },
      orderBy: { version: 'desc' },
    });
  }

  /** Creates a brand-new policy or publishes a new immutable version in the policy group. */
  async upsertPolicy(actorId: string, workspaceId: string, dto: UpsertWorkforcePolicyDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_POLICIES_MANAGE, PermissionKey.HRMS_SETTINGS_MANAGE],
      { write: true, feature: 'hrms_policies' },
    );

    const groupId = dto.policyGroupId?.trim() || uuid();
    const status = (dto.status || 'ACTIVE').toUpperCase();

    const created = await this.prisma.$transaction(async (tx) => {
      const latest = await tx.hrmsWorkforcePolicy.findFirst({
        where: { workspaceId, policyGroupId: groupId },
        orderBy: { version: 'desc' },
      });
      const nextVersion = (latest?.version || 0) + 1;

      if (status === 'ACTIVE' && latest) {
        await tx.hrmsWorkforcePolicy.updateMany({
          where: { workspaceId, policyGroupId: groupId, status: 'ACTIVE' },
          data: { status: 'SUPERSEDED', effectiveTo: new Date(dto.effectiveFrom) },
        });
      }

      return tx.hrmsWorkforcePolicy.create({
        data: {
          workspaceId,
          policyGroupId: groupId,
          code: dto.code.trim().toUpperCase(),
          title: dto.title.trim(),
          category: dto.category.toUpperCase(),
          version: nextVersion,
          scopeType: (dto.scopeType || 'WORKSPACE').toUpperCase(),
          scopeTargetId: dto.scopeTargetId || null,
          summary: dto.summary?.trim() || null,
          content: dto.content,
          rules: dto.rules ? (dto.rules as Prisma.InputJsonValue) : Prisma.DbNull,
          requiresAcknowledgment: dto.requiresAcknowledgment ?? true,
          allowExceptions: dto.allowExceptions ?? true,
          effectiveFrom: new Date(dto.effectiveFrom),
          effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
          status,
          publishedById: status === 'ACTIVE' ? actorId : null,
          publishedAt: status === 'ACTIVE' ? new Date() : null,
        },
      });
    });

    if (created.status === 'ACTIVE' && created.requiresAcknowledgment) {
      const employees = await this.prisma.employee.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          archivedAt: null,
          userId: { not: null },
          ...(created.scopeType === 'DEPARTMENT' && created.scopeTargetId ? { departmentId: created.scopeTargetId } : {}),
          ...(created.scopeType === 'BRANCH' && created.scopeTargetId ? { branchId: created.scopeTargetId } : {}),
          ...(created.scopeType === 'EMPLOYEE' && created.scopeTargetId ? { id: created.scopeTargetId } : {}),
        },
        select: { userId: true },
      });
      const userIds = employees.map((e) => e.userId!).filter(Boolean);
      if (userIds.length > 0) {
        await this.notifications
          ?.dispatch({
            eventKey: 'hrms.policy.published',
            workspaceId,
            actorId,
            recipientUserIds: userIds,
            resourceType: 'HRMS_POLICY',
            resourceId: created.id,
            variables: {
              policy_title: created.title,
              policy_version: created.version,
            },
          })
          .catch(() => null);
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'SETTINGS',
      action: created.version > 1 ? 'WORKFORCE_POLICY_VERSION_PUBLISHED' : 'WORKFORCE_POLICY_CREATED',
      resourceType: 'hrms_workforce_policy',
      resourceId: created.id,
      summary: `Published policy ${created.title} v${created.version} (${created.category})`,
    });

    return created;
  }

  async acknowledgePolicy(actorId: string, workspaceId: string, policyId: string, dto: AcknowledgeWorkforcePolicyDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_POLICIES_VIEW, PermissionKey.HRMS_VIEW],
      { write: false, feature: 'hrms_policies', allowSelfServiceWhenRestricted: true },
    );

    const [policy, emp] = await Promise.all([
      this.prisma.hrmsWorkforcePolicy.findFirst({ where: { id: policyId, workspaceId } }),
      this.prisma.employee.findFirst({ where: { workspaceId, userId: actorId, deletedAt: null } }),
    ]);
    if (!policy) throw new NotFoundException('Workforce policy not found.');
    if (!emp) throw new BadRequestException('An employee profile is required to acknowledge workforce policies.');

    if (
      (policy.scopeType === 'DEPARTMENT' && emp.departmentId !== policy.scopeTargetId) ||
      (policy.scopeType === 'BRANCH' && emp.branchId !== policy.scopeTargetId) ||
      (policy.scopeType === 'EMPLOYEE' && emp.id !== policy.scopeTargetId)
    ) {
      throw new ForbiddenException('This policy does not apply to your employee scope.');
    }

    const ack = await this.prisma.hrmsPolicyAcknowledgment.upsert({
      where: { policyId_employeeId: { policyId: policy.id, employeeId: emp.id } },
      create: {
        workspaceId,
        policyId: policy.id,
        policyVersion: policy.version,
        employeeId: emp.id,
        userId: actorId,
        note: dto.note?.trim() || null,
      },
      update: {
        policyVersion: policy.version,
        acknowledgedAt: new Date(),
        note: dto.note?.trim() || null,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'SETTINGS',
      action: 'WORKFORCE_POLICY_ACKNOWLEDGED',
      resourceType: 'hrms_workforce_policy',
      resourceId: policy.id,
      summary: `${emp.fullName} acknowledged ${policy.title} v${policy.version}`,
    });

    return ack;
  }
}
