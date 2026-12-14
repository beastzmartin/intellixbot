import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { v4 as uuid } from 'uuid';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { AcknowledgeWorkforcePolicyDto, UpsertWorkforcePolicyDto } from '../dto/hrms-workforce.dto';

/** Fingerprint of exactly what the employee was shown. Publishing again creates a new version, so it never changes for a version. */
export function policyContentHash(policy: { id: string; version: number; title: string; summary?: string | null; content: string; effectiveFrom: Date }) {
  return createHash('sha256')
    .update(JSON.stringify([policy.id, policy.version, policy.title, policy.summary || '', policy.content, policy.effectiveFrom.toISOString()]))
    .digest('hex');
}

type PolicyReader = { id: string; departmentId: string | null; branchId: string | null } | null;

@Injectable()
export class HrmsPoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    @Optional() private readonly notifications?: NotificationEngineService,
  ) {}

  private appliesTo(policy: { scopeType: string; scopeTargetId: string | null }, emp: PolicyReader): boolean {
    if (policy.scopeType === 'WORKSPACE') return true;
    if (!emp || !policy.scopeTargetId) return false;
    if (policy.scopeType === 'DEPARTMENT') return emp.departmentId === policy.scopeTargetId;
    if (policy.scopeType === 'BRANCH') return emp.branchId === policy.scopeTargetId;
    return policy.scopeType === 'EMPLOYEE' && emp.id === policy.scopeTargetId;
  }

  /** Drafts, old versions and policies for other groups are for the people who write policies. */
  private async readerContext(actorId: string, workspaceId: string) {
    const [manage, settings, employee] = await Promise.all([
      this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_POLICIES_MANAGE),
      this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_SETTINGS_MANAGE),
      this.prisma.employee.findFirst({
        where: { workspaceId, userId: actorId, deletedAt: null },
        select: { id: true, departmentId: true, branchId: true },
      }),
    ]);
    return { canManage: manage || settings, employee };
  }

  /** The complete text of one policy version, as the employee has to read it before acknowledging. */
  async getPolicy(actorId: string, workspaceId: string, policyId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_POLICIES_VIEW, PermissionKey.HRMS_VIEW],
      { feature: 'hrms_policies', allowSelfServiceWhenRestricted: true },
    );
    const { canManage, employee } = await this.readerContext(actorId, workspaceId);
    const policy = await this.prisma.hrmsWorkforcePolicy.findFirst({ where: { id: policyId, workspaceId } });
    const ack =
      policy && employee
        ? await this.prisma.hrmsPolicyAcknowledgment.findUnique({
            where: { policyId_employeeId: { policyId: policy.id, employeeId: employee.id } },
            select: { acknowledgedAt: true, policyVersion: true },
          })
        : null;
    const mayRead = policy && (canManage || (this.appliesTo(policy, employee) && (policy.status === 'ACTIVE' || Boolean(ack))));
    if (!policy || !mayRead) throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Policy not found.' });

    const hasContent = policy.content.trim().length > 0;
    return {
      ...policy,
      rules: canManage ? policy.rules : undefined,
      contentHash: policyContentHash(policy),
      hasContent,
      acknowledgedByMe: Boolean(ack),
      myAcknowledgedAt: ack?.acknowledgedAt ?? null,
      myAcknowledgedVersion: ack?.policyVersion ?? null,
      appliesToMe: Boolean(employee) && this.appliesTo(policy, employee),
      canAcknowledge:
        Boolean(employee) &&
        !ack &&
        hasContent &&
        policy.requiresAcknowledgment &&
        policy.status === 'ACTIVE' &&
        this.appliesTo(policy, employee),
    };
  }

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

    const { canManage, employee: myEmp } = await this.readerContext(actorId, workspaceId);

    const policies = await this.prisma.hrmsWorkforcePolicy.findMany({
      where: {
        workspaceId,
        ...(query?.category && query.category !== 'ALL' ? { category: query.category.toUpperCase() } : {}),
        ...(query?.scopeType && query.scopeType !== 'ALL' ? { scopeType: query.scopeType.toUpperCase() } : {}),
        ...(!canManage
          ? {
              status: 'ACTIVE',
              OR: [
                { scopeType: 'WORKSPACE' },
                ...(myEmp?.departmentId ? [{ scopeType: 'DEPARTMENT', scopeTargetId: myEmp.departmentId }] : []),
                ...(myEmp?.branchId ? [{ scopeType: 'BRANCH', scopeTargetId: myEmp.branchId }] : []),
                ...(myEmp ? [{ scopeType: 'EMPLOYEE', scopeTargetId: myEmp.id }] : []),
              ],
            }
          : query?.includeSuperseded === 'true'
            ? {}
            : { status: { in: ['ACTIVE', 'DRAFT'] } }),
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
      rules: canManage ? p.rules : undefined,
      contentHash: policyContentHash(p),
      hasContent: p.content.trim().length > 0,
      acknowledgedByMe: Array.isArray(p.acknowledgments) && p.acknowledgments.length > 0,
      myAcknowledgedAt: Array.isArray(p.acknowledgments) && p.acknowledgments[0]?.acknowledgedAt ? p.acknowledgments[0].acknowledgedAt : null,
      appliesToMe: this.appliesTo(p, myEmp),
      // How far the workspace is with acknowledging is a report for policy managers
      _count: undefined,
      acknowledgmentCount: canManage ? p._count.acknowledgments : null,
      totalActiveEmployees: canManage ? totalActiveEmployees : null,
    }));
  }

  async getPolicyRevisions(actorId: string, workspaceId: string, policyGroupId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_POLICIES_VIEW, PermissionKey.HRMS_VIEW],
      { feature: 'hrms_policies', allowSelfServiceWhenRestricted: true },
    );
    const { canManage, employee } = await this.readerContext(actorId, workspaceId);
    const revisions = await this.prisma.hrmsWorkforcePolicy.findMany({
      where: { workspaceId, policyGroupId, ...(canManage ? {} : { status: { not: 'DRAFT' } }) },
      include: { _count: { select: { acknowledgments: true } } },
      orderBy: { version: 'desc' },
    });
    return canManage
      ? revisions
      : revisions.filter((r) => this.appliesTo(r, employee)).map(({ _count, rules: _rules, ...revision }) => revision);
  }

  /** Creates a brand-new policy or publishes a new immutable version in the policy group. */
  async upsertPolicy(actorId: string, workspaceId: string, dto: UpsertWorkforcePolicyDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_POLICIES_MANAGE, PermissionKey.HRMS_SETTINGS_MANAGE],
      { write: true, feature: 'hrms_policies' },
    );

    if (!dto.content?.trim()) {
      throw new BadRequestException({ code: 'POLICY_CONTENT_REQUIRED', message: 'Write the policy text. An empty policy cannot be published.' });
    }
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
    if (!policy) throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Policy not found.' });
    if (!emp) throw new BadRequestException({ code: 'EMPLOYEE_PROFILE_REQUIRED', message: 'An employee profile is required to acknowledge policies.' });
    if (!this.appliesTo(policy, emp)) {
      throw new ForbiddenException({ code: 'POLICY_NOT_APPLICABLE', message: 'This policy does not apply to you.' });
    }
    if (!policy.content.trim()) {
      throw new ConflictException({ code: 'POLICY_CONTENT_EMPTY', message: 'This policy has no text yet, so it cannot be acknowledged.' });
    }

    const contentHash = policyContentHash(policy);
    const existing = await this.prisma.hrmsPolicyAcknowledgment.findUnique({
      where: { policyId_employeeId: { policyId: policy.id, employeeId: emp.id } },
    });
    // The first acknowledgment is the record: repeating it keeps the original time and version
    if (existing) return existing;

    if (policy.status !== 'ACTIVE') {
      throw new ConflictException({ code: 'POLICY_VERSION_SUPERSEDED', message: 'A newer version of this policy exists. Open and read it first.' });
    }
    if (dto.policyVersion !== policy.version || dto.contentHash !== contentHash) {
      throw new ConflictException({
        code: 'POLICY_READ_REQUIRED',
        message: 'Open the complete policy text before acknowledging it.',
        currentVersion: policy.version,
      });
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
      update: {},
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
      metadata: { policyVersion: policy.version, contentHash, effectiveFrom: policy.effectiveFrom.toISOString() },
    });

    return ack;
  }
}
