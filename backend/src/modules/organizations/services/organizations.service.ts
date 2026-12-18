import {
  Inject,
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { resolveWorkspaceSeatLimit, seatIsFree } from '../../workspaces/services/seat-capacity.helper';
import { CreateOrganizationDto } from '../dto/create-organization.dto';
import { UpdateOrganizationDto } from '../dto/update-organization.dto';
import { CreateWorkspaceDto } from '../../workspaces/dto/create-workspace.dto';
import { PermissionKey, SystemRoleKey } from '../../rbac/constants/permissions.constant';
import {
  cleanupWorkspaceOperationalStateTx,
  finalizeLifecyclePostCommit,
  findPendingApprovalSeatIds,
} from '../../workspaces/services/membership-lifecycle.helper';

@Injectable()
export class OrganizationsService {
  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional() private readonly approvalEngine?: ApprovalEngineService,
  ) {}

  /**
   * Creates a new organization, registers caller as OWNER, and provisions default organization workspace.
   */
  async createOrganization(userId: string, dto: CreateOrganizationDto) {
    await this.authz.assertWorkspaceSystem?.(userId);
    const slug =
      dto.slug ||
      `${dto.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${Math.random().toString(36).substring(2, 6)}`;

    // Ensure slug uniqueness
    const existing = await this.prisma.organization.findUnique({ where: { slug } });
    if (existing) {
      throw new BadRequestException({
        code: 'SLUG_ALREADY_EXISTS',
        message: 'Organization with this slug already exists. Please choose a different slug.',
      });
    }

    const orgOwnerRoleId = await this.authz.getSystemRoleId(SystemRoleKey.OWNER, 'ORGANIZATION');
    const wsOwnerRoleId = await this.authz.getSystemRoleId(SystemRoleKey.OWNER, 'WORKSPACE');

    const result = await this.prisma.$transaction(async (tx) => {
      // 1. Create Organization
      const org = await tx.organization.create({
        data: {
          name: dto.name,
          slug,
          description: dto.description,
          logoUrl: dto.logoUrl,
          ownerId: userId,
          timezone: dto.timezone || 'UTC',
          locale: dto.locale || 'en',
          createdBy: userId,
        },
      });

      // 2. Add Owner membership
      await tx.organizationMembership.create({
        data: {
          organizationId: org.id,
          userId,
          roleId: orgOwnerRoleId,
          status: 'ACTIVE',
        },
      });

      // 3. Create default organization workspace
      const defaultWorkspace = await tx.workspace.create({
        data: {
          organizationId: org.id,
          ownerId: userId,
          name: 'General Workspace',
          slug: `${slug}-general`,
          description: 'Default shared organization workspace',
          type: 'ORGANIZATION',
          visibility: 'ORGANIZATION',
          icon: '🏢',
          color: '#4f46e5',
          createdBy: userId,
        },
      });

      await tx.workspaceMembership.create({
        data: {
          workspaceId: defaultWorkspace.id,
          userId,
          roleId: wsOwnerRoleId,
          status: 'ACTIVE',
        },
      });

      return { organization: org, defaultWorkspace };
    });

    await this.audit.logEvent({
      userId,
      organizationId: result.organization.id,
      action: 'organization.created',
      resourceType: 'organization',
      resourceId: result.organization.id,
      metadata: { name: result.organization.name, slug: result.organization.slug },
    });

    return result.organization;
  }

  /**
   * Lists all organizations where the user is an owner or active member.
   */
  async listUserOrganizations(userId: string) {
    return this.prisma.organization.findMany({
      where: {
        OR: [{ ownerId: userId }, { members: { some: { userId, status: 'ACTIVE' } } }],
        status: { in: ['ACTIVE', 'ARCHIVED'] },
      },
      include: {
        members: {
          where: { userId },
          include: { role: true },
        },
        _count: {
          select: { members: true, workspaces: true, teams: true },
        },
      },
      orderBy: [{ updatedAt: 'desc' }],
    });
  }

  /**
   * Retrieves organization details.
   */
  async getOrganization(userId: string, organizationId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_READ, { organizationId });

    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      include: {
        // No phone number here: every organization member can read this profile (organization.read).
        owner: { select: { id: true, displayName: true, avatarUrl: true } },
        _count: { select: { members: true, workspaces: true, teams: true } },
      },
    });

    if (!org) {
      throw new NotFoundException({
        code: 'ORGANIZATION_NOT_FOUND',
        message: 'Organization not found.',
      });
    }

    return org;
  }

  /**
   * Updates organization settings.
   */
  async updateOrganization(userId: string, organizationId: string, dto: UpdateOrganizationDto) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_UPDATE, {
      organizationId,
    });

    const updated = await this.prisma.organization.update({
      where: { id: organizationId },
      data: {
        name: dto.name,
        description: dto.description,
        logoUrl: dto.logoUrl,
        timezone: dto.timezone,
        locale: dto.locale,
        settings: dto.settings,
      },
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'organization.updated',
      resourceType: 'organization',
      resourceId: organizationId,
      metadata: { name: updated.name },
    });

    return updated;
  }

  /**
   * Archives an organization.
   */
  async archiveOrganization(userId: string, organizationId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_ARCHIVE, {
      organizationId,
    });

    const archived = await this.prisma.organization.update({
      where: { id: organizationId },
      data: {
        status: 'ARCHIVED',
        archivedAt: new Date(),
      },
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'organization.archived',
      resourceType: 'organization',
      resourceId: organizationId,
    });
    await this.authz.invalidateOrganizationCache?.(organizationId, undefined, userId, 'ORG_STATUS_CHANGED');

    return archived;
  }

  /**
   * Restores an organization.
   */
  async restoreOrganization(userId: string, organizationId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_RESTORE, {
      organizationId,
    });

    const restored = await this.prisma.organization.update({
      where: { id: organizationId },
      data: {
        status: 'ACTIVE',
        archivedAt: null,
      },
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'organization.restored',
      resourceType: 'organization',
      resourceId: organizationId,
    });
    await this.authz.invalidateOrganizationCache?.(organizationId, undefined, userId, 'ORG_STATUS_CHANGED');

    return restored;
  }

  /**
   * Transfers organization ownership to an eligible active member.
   */
  async transferOwnership(userId: string, organizationId: string, newOwnerId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
    });

    if (!org) {
      throw new NotFoundException({
        code: 'ORGANIZATION_NOT_FOUND',
        message: 'Organization not found.',
      });
    }

    if (org.ownerId !== userId) {
      throw new ForbiddenException({
        code: 'OWNERSHIP_TRANSFER_DENIED',
        message: 'Only the current supreme owner can initiate organization ownership transfer.',
      });
    }

    if (userId === newOwnerId) {
      throw new BadRequestException('You are already the owner of this organization.');
    }

    const recipientMembership = await this.prisma.organizationMembership.findUnique({
      where: {
        organizationId_userId: { organizationId, userId: newOwnerId },
      },
    });

    if (!recipientMembership || recipientMembership.status !== 'ACTIVE') {
      throw new BadRequestException({
        code: 'RECIPIENT_NOT_ACTIVE_MEMBER',
        message: 'Ownership can only be transferred to an active member of this organization.',
      });
    }

    const ownerRoleId = await this.authz.getSystemRoleId(SystemRoleKey.OWNER, 'ORGANIZATION');
    const adminRoleId = await this.authz.getSystemRoleId(SystemRoleKey.ADMIN, 'ORGANIZATION');

    await this.prisma.$transaction(async (tx) => {
      // 1. Update organization ownerId
      await tx.organization.update({
        where: { id: organizationId },
        data: { ownerId: newOwnerId },
      });

      // 2. Promote recipient to OWNER
      await tx.organizationMembership.update({
        where: { id: recipientMembership.id },
        data: { roleId: ownerRoleId },
      });

      // 3. Reconcile previous owner to ADMIN
      const oldOwnerMembership = await tx.organizationMembership.findUnique({
        where: { organizationId_userId: { organizationId, userId } },
      });

      if (oldOwnerMembership) {
        await tx.organizationMembership.update({
          where: { id: oldOwnerMembership.id },
          data: { roleId: adminRoleId },
        });
      }
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'organization.ownership.transferred',
      resourceType: 'organization',
      resourceId: organizationId,
      metadata: { previousOwnerId: userId, newOwnerId },
    });
    await this.authz.invalidateOrganizationCache?.(organizationId, undefined, userId, 'PERMISSIONS_UPDATED');

    return { message: 'Organization ownership successfully transferred.' };
  }

  /**
   * Member leaves organization voluntarily. Prevents departure if sole owner or workspace owner inside org.
   */
  async leaveOrganization(userId: string, organizationId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
    });

    if (!org) {
      throw new NotFoundException({
        code: 'ORGANIZATION_NOT_FOUND',
        message: 'Organization not found.',
      });
    }

    if (org.ownerId === userId) {
      throw new BadRequestException({
        code: 'OWNER_TRANSFER_REQUIRED',
        message: 'You cannot leave an organization you own. You must transfer ownership first.',
      });
    }

    const membership = await this.prisma.organizationMembership.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
    });

    if (!membership) {
      throw new NotFoundException('You are not a member of this organization.');
    }

    const ownedOrgWorkspaces =
      (await (this.prisma.workspace as any)
        ?.findMany?.({
          where: { organizationId, ownerId: userId, deletedAt: null, status: { not: 'DELETED' } },
          select: { id: true, name: true },
        })
        ?.catch?.(() => [])) || [];
    if (ownedOrgWorkspaces.length > 0) {
      throw new BadRequestException({
        code: 'WORKSPACE_OWNERSHIP_TRANSFER_REQUIRED',
        message: 'Transfer ownership of workspaces you own inside this organization before leaving.',
      });
    }

    const cleanupMeta = await this.collectAndRemoveOrgMemberTx(
      organizationId,
      userId,
      userId,
      membership.id,
      'ORG_MEMBER_LEFT',
    );

    await finalizeLifecyclePostCommit({
      prisma: this.prisma,
      authz: this.authz,
      approvalEngine: this.approvalEngine,
      actorId: userId,
      targetUserId: userId,
      workspaceIds: cleanupMeta.affectedWorkspaceIds,
      subordinateUserIds: cleanupMeta.subordinateUserIds,
      pendingSeatIds: cleanupMeta.pendingSeatIds,
      reason: 'MEMBERSHIP_REVOKED',
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'membership.removed',
      resourceType: 'organization_membership',
      resourceId: membership.id,
      metadata: { reason: 'MEMBER_LEFT', affectedWorkspaceIds: cleanupMeta.affectedWorkspaceIds },
    });

    return { message: 'Successfully left the organization.' };
  }

  // --- Organization Members ---

  async getOrganizationMembers(userId: string, organizationId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_MEMBERS_READ, {
      organizationId,
    });

    return this.prisma.organizationMembership.findMany({
      where: { organizationId },
      include: {
        user: {
          select: {
            id: true,
            displayName: true,
            phoneNumber: true,
            avatarUrl: true,
            status: true,
          },
        },
        role: {
          select: { id: true, name: true, key: true, isSystemRole: true },
        },
      },
      orderBy: [{ joinedAt: 'asc' }],
    });
  }

  async updateMemberRole(
    userId: string,
    organizationId: string,
    memberId: string,
    newRoleId: string,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_MEMBERS_MANAGE_ROLES, {
      organizationId,
    });

    // Enforce delegation ceiling
    await this.authz.validateDelegationCeiling(userId, newRoleId, { organizationId });

    const membership = await this.prisma.organizationMembership.findUnique({
      where: { id: memberId },
      include: { organization: true },
    });

    if (!membership || membership.organizationId !== organizationId) {
      throw new NotFoundException('Organization member not found.');
    }

    if (membership.organization.ownerId === membership.userId) {
      throw new ForbiddenException({
        code: 'OWNER_ROLE_PROTECTED',
        message: 'Cannot reassign the role of the supreme organization owner.',
      });
    }

    const updated = await this.prisma.organizationMembership.update({
      where: { id: memberId },
      data: { roleId: newRoleId },
      include: { role: true },
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'membership.role.changed',
      resourceType: 'organization_membership',
      resourceId: memberId,
      metadata: { targetUserId: membership.userId, newRoleId },
    });
    await this.authz.invalidateOrganizationCache?.(organizationId, membership.userId, userId, 'PERMISSIONS_UPDATED');

    return updated;
  }

  private async collectAndRemoveOrgMemberTx(
    organizationId: string,
    targetUserId: string,
    actorId: string,
    memberId: string,
    reason: string,
  ): Promise<{
    affectedWorkspaceIds: string[];
    subordinateUserIds: string[];
    pendingSeatIds: string[];
  }> {
    const affectedWorkspaceIds = new Set<string>();
    const subordinateUserIds = new Set<string>();
    const pendingSeatIds = new Set<string>();

    await this.prisma.$transaction(async (tx) => {
      const p = tx as any;
      await p.teamMember?.deleteMany?.({
        where: {
          userId: targetUserId,
          team: { organizationId },
        },
      });

      const orgWorkspaces: Array<{ id: string; ownerId: string }> =
        (await p.workspace
          ?.findMany?.({
            where: { organizationId, deletedAt: null },
            select: { id: true, ownerId: true },
          })
          ?.catch?.(() => [])) || [];

      for (const ws of orgWorkspaces) {
        if (ws.ownerId === targetUserId) continue;
        affectedWorkspaceIds.add(ws.id);
        const res = await cleanupWorkspaceOperationalStateTx(tx, {
          workspaceId: ws.id,
          targetUserId,
          actorId,
          reason,
          outbox: this.outboxService,
        });
        res.subordinateUserIds.forEach((id) => subordinateUserIds.add(id));
        res.pendingSeatIds.forEach((id) => pendingSeatIds.add(id));
      }

      await tx.organizationMembership.delete({
        where: { id: memberId },
      });
    });

    return {
      affectedWorkspaceIds: Array.from(affectedWorkspaceIds),
      subordinateUserIds: Array.from(subordinateUserIds),
      pendingSeatIds: Array.from(pendingSeatIds),
    };
  }

  async suspendMember(userId: string, organizationId: string, memberId: string, reason?: string) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_MEMBERS_SUSPEND, {
      organizationId,
    });

    const membership = await this.prisma.organizationMembership.findUnique({
      where: { id: memberId },
      include: { organization: true },
    });

    if (!membership || membership.organizationId !== organizationId) {
      throw new NotFoundException('Organization member not found.');
    }

    if (membership.organization.ownerId === membership.userId) {
      throw new ForbiddenException({
        code: 'CANNOT_SUSPEND_OWNER',
        message: 'The supreme organization owner cannot be suspended.',
      });
    }

    const now = new Date();
    const effectiveReason = reason?.trim() || 'ORG_SUSPENDED';
    const affectedWorkspaceIds: string[] = [];
    const orgWorkspaceIds: string[] = [];
    const pendingSeatIds: string[] = [];

    const suspended = await this.prisma.$transaction(async (tx) => {
      const p = tx as any;
      const updatedOrgMem = await tx.organizationMembership.update({
        where: { id: memberId },
        data: {
          status: 'SUSPENDED',
          suspendedAt: (membership as any).suspendedAt || now,
          suspensionReason: (membership as any).suspensionReason || effectiveReason,
        } as any,
      });

      const workspaces: Array<{ id: string; ownerId: string }> =
        (await p.workspace
          ?.findMany?.({
            where: { organizationId, deletedAt: null },
            select: { id: true, ownerId: true },
          })
          ?.catch?.(() => [])) || [];

      for (const ws of workspaces) {
        orgWorkspaceIds.push(ws.id);
        if (ws.ownerId === membership.userId) continue;

        const wsMem = await p.workspaceMembership
          ?.findUnique?.({
            where: { workspaceId_userId: { workspaceId: ws.id, userId: membership.userId } },
          })
          ?.catch?.(() => null);

        if (wsMem && wsMem.status === 'ACTIVE') {
          await p.workspaceMembership.update({
            where: { id: wsMem.id },
            data: {
              status: 'SUSPENDED',
              suspendedAt: now,
              suspensionReason: 'ORG_SUSPENDED',
              permissionRevision: { increment: 1 },
            },
          });
          await p.employee
            ?.updateMany?.({
              where: { workspaceId: ws.id, userId: membership.userId, status: 'ACTIVE' },
              data: { status: 'SUSPENDED' },
            })
            ?.catch?.(() => null);
          affectedWorkspaceIds.push(ws.id);
        }

        const seats = await findPendingApprovalSeatIds(tx, ws.id, membership.userId);
        pendingSeatIds.push(...seats);

        if (this.outboxService && typeof p.outboxEvent?.create === 'function') {
          await this.outboxService.recordEvent(
            {
              eventType: 'permissions.changed',
              workspaceId: ws.id,
              actorId: userId,
              resourceType: 'permissions',
              resourceId: membership.userId,
              resourceVersion: (wsMem?.permissionRevision || 1) + 1,
              data: {
                workspaceId: ws.id,
                recipientUserId: membership.userId,
                affectedUserId: membership.userId,
                reason: 'MEMBERSHIP_SUSPENDED',
                lifecycleReason: effectiveReason,
              },
            },
            tx,
          );
        }
      }

      return updatedOrgMem;
    });

    await finalizeLifecyclePostCommit({
      prisma: this.prisma,
      authz: this.authz,
      approvalEngine: this.approvalEngine,
      actorId: userId,
      targetUserId: membership.userId,
      workspaceIds: orgWorkspaceIds,
      pendingSeatIds,
      reason: 'MEMBERSHIP_SUSPENDED',
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'membership.suspended',
      resourceType: 'organization_membership',
      resourceId: memberId,
      metadata: {
        targetUserId: membership.userId,
        reason: effectiveReason,
        affectedWorkspaceIds,
      },
    });

    return { ...suspended, affectedWorkspaceIds };
  }

  async reactivateMember(userId: string, organizationId: string, memberId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_MEMBERS_SUSPEND, {
      organizationId,
    });

    const membership = await this.prisma.organizationMembership.findUnique({
      where: { id: memberId },
    });

    if (!membership || membership.organizationId !== organizationId) {
      throw new NotFoundException('Organization member not found.');
    }

    const now = new Date();
    const restoredWorkspaceIds: string[] = [];
    /** Still suspended because the workspace has no free seat. A workspace administrator can reactivate them later. */
    const seatBlockedWorkspaceIds: string[] = [];
    const orgWorkspaceIds: string[] = [];
    // Seat limits are read before the transaction and enforced inside it (PHX-015)
    const seatLimits = new Map<string, number | null>();
    const suspendedIn = await this.prisma.workspaceMembership.findMany({
      where: {
        userId: membership.userId,
        status: 'SUSPENDED',
        suspensionReason: 'ORG_SUSPENDED',
        workspace: { organizationId, deletedAt: null },
      },
      select: { workspaceId: true },
    });
    for (const { workspaceId } of suspendedIn) {
      seatLimits.set(
        workspaceId,
        await resolveWorkspaceSeatLimit(
          { entitlements: this.entitlements, prisma: this.prisma },
          workspaceId,
        ),
      );
    }

    const reactivated = await this.prisma.$transaction(async (tx) => {
      const p = tx as any;
      const updatedOrgMem = await tx.organizationMembership.update({
        where: { id: memberId },
        data: { status: 'ACTIVE', suspendedAt: null, suspensionReason: null } as any,
      });

      const workspaces: Array<{ id: string }> =
        (await p.workspace
          ?.findMany?.({
            where: { organizationId, deletedAt: null },
            select: { id: true },
            // One lock order for everybody, so two reactivations cannot block each other
            orderBy: { id: 'asc' },
          })
          ?.catch?.(() => [])) || [];

      for (const ws of workspaces) {
        orgWorkspaceIds.push(ws.id);
        const wsMem = await p.workspaceMembership
          ?.findUnique?.({
            where: { workspaceId_userId: { workspaceId: ws.id, userId: membership.userId } },
          })
          ?.catch?.(() => null);

        // Preserve separately revoked/suspended/expired workspace memberships; ONLY restore ORG_SUSPENDED
        const isNotExpired = !wsMem?.expiresAt || new Date(wsMem.expiresAt) > now;
        if (
          wsMem &&
          wsMem.status === 'SUSPENDED' &&
          wsMem.suspensionReason === 'ORG_SUSPENDED' &&
          isNotExpired
        ) {
          if (await seatIsFree(tx, ws.id, seatLimits.get(ws.id) ?? null)) {
            await p.workspaceMembership.update({
              where: { id: wsMem.id },
              data: {
                status: 'ACTIVE',
                suspendedAt: null,
                suspensionReason: null,
                permissionRevision: { increment: 1 },
              },
            });
            await p.employee
              ?.updateMany?.({
                where: { workspaceId: ws.id, userId: membership.userId, status: 'SUSPENDED' },
                data: { status: 'ACTIVE' },
              })
              ?.catch?.(() => null);
            restoredWorkspaceIds.push(ws.id);
          } else {
            seatBlockedWorkspaceIds.push(ws.id);
          }
        }

        if (this.outboxService && typeof p.outboxEvent?.create === 'function') {
          await this.outboxService.recordEvent(
            {
              eventType: 'permissions.changed',
              workspaceId: ws.id,
              actorId: userId,
              resourceType: 'permissions',
              resourceId: membership.userId,
              resourceVersion: (wsMem?.permissionRevision || 1) + 1,
              data: {
                workspaceId: ws.id,
                recipientUserId: membership.userId,
                affectedUserId: membership.userId,
                reason: 'PERMISSIONS_UPDATED',
              },
            },
            tx,
          );
        }
      }

      return updatedOrgMem;
    });

    for (const wsId of orgWorkspaceIds) {
      await this.authz.invalidateAndNotify?.(wsId, membership.userId, userId, 'PERMISSIONS_UPDATED', true);
    }

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'membership.reactivated',
      resourceType: 'organization_membership',
      resourceId: memberId,
      metadata: {
        targetUserId: membership.userId,
        restoredWorkspaceIds,
        seatBlockedWorkspaceIds,
      },
    });

    return { ...reactivated, restoredWorkspaceIds, seatBlockedWorkspaceIds };
  }

  async removeMember(userId: string, organizationId: string, memberId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_MEMBERS_REMOVE, {
      organizationId,
    });

    const membership = await this.prisma.organizationMembership.findUnique({
      where: { id: memberId },
      include: { organization: true },
    });

    if (!membership || membership.organizationId !== organizationId) {
      throw new NotFoundException('Organization member not found.');
    }

    if (membership.organization.ownerId === membership.userId) {
      throw new ForbiddenException({
        code: 'LAST_OWNER_REMOVAL_DENIED',
        message: 'The supreme organization owner cannot be removed.',
      });
    }

    const ownedOrgWorkspaces =
      (await (this.prisma.workspace as any)
        ?.findMany?.({
          where: {
            organizationId,
            ownerId: membership.userId,
            deletedAt: null,
            status: { not: 'DELETED' },
          },
          select: { id: true, name: true },
        })
        ?.catch?.(() => [])) || [];

    if (ownedOrgWorkspaces.length > 0) {
      throw new BadRequestException({
        code: 'WORKSPACE_OWNERSHIP_TRANSFER_REQUIRED',
        message:
          'Transfer ownership of workspaces owned by this member inside the organization before removing them.',
      });
    }

    const cleanupMeta = await this.collectAndRemoveOrgMemberTx(
      organizationId,
      membership.userId,
      userId,
      memberId,
      'ORG_REMOVED',
    );

    await finalizeLifecyclePostCommit({
      prisma: this.prisma,
      authz: this.authz,
      approvalEngine: this.approvalEngine,
      actorId: userId,
      targetUserId: membership.userId,
      workspaceIds: cleanupMeta.affectedWorkspaceIds,
      subordinateUserIds: cleanupMeta.subordinateUserIds,
      pendingSeatIds: cleanupMeta.pendingSeatIds,
      reason: 'MEMBERSHIP_REVOKED',
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'membership.removed',
      resourceType: 'organization_membership',
      resourceId: memberId,
      metadata: {
        targetUserId: membership.userId,
        affectedWorkspaceIds: cleanupMeta.affectedWorkspaceIds,
      },
    });

    return {
      message: 'Member successfully removed from organization.',
      affectedWorkspaceIds: cleanupMeta.affectedWorkspaceIds,
    };
  }

  /**
   * Read-only preview of inactive-org / active-workspace inconsistencies, orphaned pending approval seats,
   * and legacy workspaces inside `organizationId` whose `ownerId !== org.ownerId`.
   */
  async previewMembershipReconciliation(userId: string, organizationId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_MEMBERS_SUSPEND, {
      organizationId,
    });

    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, ownerId: true, status: true, deletedAt: true },
    });
    if (!org || org.deletedAt) {
      throw new NotFoundException({ code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' });
    }

    const [workspaces, orgMembers] = await Promise.all([
      this.prisma.workspace.findMany({
        where: { organizationId, deletedAt: null, status: { not: 'DELETED' } },
        select: { id: true, name: true, ownerId: true, createdBy: true, status: true, visibility: true },
      }),
      this.prisma.organizationMembership.findMany({
        where: { organizationId },
        select: { id: true, userId: true, status: true, suspensionReason: true },
      }),
    ]);

    const wsIds = workspaces.map((w) => w.id);
    const activeWsMemberships = wsIds.length
      ? await this.prisma.workspaceMembership.findMany({
          where: { workspaceId: { in: wsIds }, status: 'ACTIVE' },
          select: { id: true, workspaceId: true, userId: true },
        })
      : [];

    const orgMemByUser = new Map(orgMembers.map((m) => [m.userId, m]));
    const wsById = new Map(workspaces.map((w) => [w.id, w]));

    const staleWorkspaceAccess: Array<{
      membershipId: string;
      workspaceId: string;
      userId: string;
      issue: 'ORG_NOT_ACTIVE' | 'ORG_MEMBER_SUSPENDED' | 'ORG_MEMBER_REMOVED';
    }> = [];
    const ownerConflicts: Array<{ workspaceId: string; userId: string; orgMemberStatus: string }> = [];

    for (const wm of activeWsMemberships) {
      const ws = wsById.get(wm.workspaceId);
      if (!ws) continue;
      const om = orgMemByUser.get(wm.userId);
      const isOrgInactive = ['SUSPENDED', 'DELETED'].includes(org.status);
      if (isOrgInactive && wm.userId !== ws.ownerId) {
        staleWorkspaceAccess.push({
          membershipId: wm.id,
          workspaceId: wm.workspaceId,
          userId: wm.userId,
          issue: 'ORG_NOT_ACTIVE',
        });
        continue;
      }
      if (om && om.status !== 'ACTIVE' && wm.userId !== org.ownerId) {
        if (wm.userId === ws.ownerId) {
          ownerConflicts.push({ workspaceId: ws.id, userId: wm.userId, orgMemberStatus: om.status });
        } else {
          staleWorkspaceAccess.push({
            membershipId: wm.id,
            workspaceId: wm.workspaceId,
            userId: wm.userId,
            issue: om.status === 'REMOVED' ? 'ORG_MEMBER_REMOVED' : 'ORG_MEMBER_SUSPENDED',
          });
        }
      }
    }

    const orphanedApprovalSeats = wsIds.length
      ? await this.prisma.approvalStageApprover
          .findMany({
            where: {
              workspaceId: { in: wsIds },
              status: 'PENDING',
              stage: { status: 'ACTIVE', request: { status: { in: ['PENDING', 'IN_REVIEW'] } } },
              user: {
                workspaceMemberships: {
                  none: { workspaceId: { in: wsIds }, status: 'ACTIVE' },
                },
              },
            },
            select: { id: true, workspaceId: true, userId: true },
          })
          .catch(() => [])
      : [];

    const adminOwnedWorkspaces = workspaces
      .filter((w) => w.ownerId !== org.ownerId)
      .map((w) => ({
        workspaceId: w.id,
        name: w.name,
        ownerId: w.ownerId,
        createdBy: w.createdBy,
        visibility: w.visibility,
      }));

    return {
      organizationId,
      organizationStatus: org.status,
      staleWorkspaceAccess,
      ownerConflicts,
      orphanedApprovalSeats,
      adminOwnedWorkspaces,
      summary: {
        staleCount: staleWorkspaceAccess.length,
        ownerConflictCount: ownerConflicts.length,
        orphanedSeatCount: orphanedApprovalSeats.length,
        adminOwnedWorkspaceCount: adminOwnedWorkspaces.length,
      },
    };
  }

  /**
   * Explicitly applies membership lifecycle reconciliation for inactive-org / suspended-org-member
   * drift identified by `previewMembershipReconciliation`, preserving workspace ownership invariants.
   */
  async applyMembershipReconciliation(userId: string, organizationId: string) {
    const preview = await this.previewMembershipReconciliation(userId, organizationId);
    const affectedWorkspaceIds = new Set<string>();
    const affectedUserIds = new Set<string>();
    const subordinateUserIds = new Set<string>();
    const pendingSeatIds = new Set<string>(preview.orphanedApprovalSeats.map((s) => s.id));

    await this.prisma.$transaction(async (tx) => {
      const p = tx as any;
      const now = new Date();
      for (const item of preview.staleWorkspaceAccess) {
        affectedWorkspaceIds.add(item.workspaceId);
        affectedUserIds.add(item.userId);
        if (item.issue === 'ORG_MEMBER_REMOVED') {
          const res = await cleanupWorkspaceOperationalStateTx(tx, {
            workspaceId: item.workspaceId,
            targetUserId: item.userId,
            actorId: userId,
            membershipId: item.membershipId,
            reason: 'ORG_RECONCILE_REMOVED',
            outbox: this.outboxService,
          });
          res.subordinateUserIds.forEach((id) => subordinateUserIds.add(id));
          res.pendingSeatIds.forEach((id) => pendingSeatIds.add(id));
        } else {
          await p.workspaceMembership.update({
            where: { id: item.membershipId },
            data: {
              status: 'SUSPENDED',
              suspendedAt: now,
              suspensionReason: 'ORG_SUSPENDED',
              permissionRevision: { increment: 1 },
            },
          });
          await p.employee
            ?.updateMany?.({
              where: { workspaceId: item.workspaceId, userId: item.userId, status: 'ACTIVE' },
              data: { status: 'SUSPENDED' },
            })
            ?.catch?.(() => null);
          const seats = await findPendingApprovalSeatIds(tx, item.workspaceId, item.userId);
          seats.forEach((id) => pendingSeatIds.add(id));
        }
      }
    });

    for (const targetUid of affectedUserIds) {
      await finalizeLifecyclePostCommit({
        prisma: this.prisma,
        authz: this.authz,
        approvalEngine: this.approvalEngine,
        actorId: userId,
        targetUserId: targetUid,
        workspaceIds: Array.from(affectedWorkspaceIds),
        subordinateUserIds: Array.from(subordinateUserIds),
        pendingSeatIds: Array.from(pendingSeatIds),
        reason: 'MEMBERSHIP_SUSPENDED',
      });
    }
    if (affectedUserIds.size === 0 && pendingSeatIds.size > 0) {
      for (const seatId of pendingSeatIds) {
        await this.approvalEngine?.repairSeat?.(seatId).catch(() => null);
      }
    }

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'organization.lifecycle.reconciled',
      resourceType: 'organization',
      resourceId: organizationId,
      metadata: {
        reconciledCount: preview.staleWorkspaceAccess.length,
        repairedSeatCount: pendingSeatIds.size,
      },
    });

    return {
      reconciledCount: preview.staleWorkspaceAccess.length,
      repairedSeatCount: pendingSeatIds.size,
      ownerConflicts: preview.ownerConflicts,
      adminOwnedWorkspaces: preview.adminOwnedWorkspaces,
    };
  }

  async getOrganizationWorkspaces(userId: string, organizationId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_READ, { organizationId });
    const now = new Date();

    return this.prisma.workspace.findMany({
      where: {
        organizationId,
        deletedAt: null,
        type: { not: 'PERSONAL' },
        status: { in: ['ACTIVE', 'ARCHIVED'] },
        OR: [
          { visibility: { not: 'PRIVATE' } },
          { ownerId: userId },
          {
            members: {
              some: {
                userId,
                status: 'ACTIVE',
                OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
              },
            },
          },
        ],
      },
      include: {
        _count: { select: { members: { where: { status: 'ACTIVE' } } } },
      },
      orderBy: [{ createdAt: 'asc' }],
    });
  }

  async createOrganizationWorkspace(
    userId: string,
    organizationId: string,
    dto: CreateWorkspaceDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_CREATE, { organizationId });

    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, ownerId: true, status: true, deletedAt: true },
    });
    if (!org || org.deletedAt || org.status !== 'ACTIVE') {
      throw new ForbiddenException({
        code: 'ORGANIZATION_NOT_ACTIVE',
        message: 'Workspaces can only be created inside an active organization.',
      });
    }

    let targetOwnerId = org.ownerId;
    if (dto.ownerId) {
      if (dto.ownerId !== org.ownerId && userId !== org.ownerId) {
        throw new ForbiddenException({
          code: 'OWNER_ASSIGNMENT_DENIED',
          message: 'Only the organization owner may designate a non-owner workspace owner.',
        });
      }
      if (dto.ownerId !== org.ownerId) {
        const activeOrgMem = await this.prisma.organizationMembership.findUnique({
          where: { organizationId_userId: { organizationId, userId: dto.ownerId } },
          select: { status: true },
        });
        if (!activeOrgMem || activeOrgMem.status !== 'ACTIVE') {
          throw new BadRequestException({
            code: 'INVALID_WORKSPACE_OWNER',
            message: 'Designated workspace owner must be an active member of this organization.',
          });
        }
      }
      targetOwnerId = dto.ownerId;
    }

    const slug =
      dto.slug ||
      `${dto.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${Math.random().toString(36).substring(2, 6)}`;

    const ownerRoleId = await this.authz.getSystemRoleId(SystemRoleKey.OWNER, 'WORKSPACE');
    const adminRoleId =
      userId !== targetOwnerId
        ? await this.authz.getSystemRoleId(SystemRoleKey.ADMIN, 'WORKSPACE')
        : null;

    const workspace = await this.prisma.$transaction(async (tx) => {
      const created = await tx.workspace.create({
        data: {
          organizationId,
          ownerId: targetOwnerId,
          name: dto.name,
          slug,
          description: dto.description,
          type: 'ORGANIZATION',
          visibility: dto.visibility || 'ORGANIZATION',
          icon: dto.icon || '📁',
          color: dto.color || '#4f46e5',
          timezone: dto.timezone || 'UTC',
          createdBy: userId,
        },
      });

      await tx.workspaceMembership.create({
        data: {
          workspaceId: created.id,
          userId: targetOwnerId,
          roleId: ownerRoleId,
          memberType: 'OWNER',
          status: 'ACTIVE',
        },
      });

      if (adminRoleId && userId !== targetOwnerId) {
        await tx.workspaceMembership.create({
          data: {
            workspaceId: created.id,
            userId,
            roleId: adminRoleId,
            memberType: 'ADMIN',
            status: 'ACTIVE',
            invitedBy: targetOwnerId,
          },
        });
      }

      return created;
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      workspaceId: workspace.id,
      action: 'workspace.created',
      resourceType: 'workspace',
      resourceId: workspace.id,
      metadata: {
        name: workspace.name,
        type: 'ORGANIZATION',
        ownerId: targetOwnerId,
        createdBy: userId,
      },
    });

    return workspace;
  }
}
