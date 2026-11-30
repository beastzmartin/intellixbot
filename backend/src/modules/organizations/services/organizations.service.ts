import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { CreateOrganizationDto } from '../dto/create-organization.dto';
import { UpdateOrganizationDto } from '../dto/update-organization.dto';
import { CreateWorkspaceDto } from '../../workspaces/dto/create-workspace.dto';
import { PermissionKey, SystemRoleKey } from '../../rbac/constants/permissions.constant';

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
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
        owner: { select: { id: true, displayName: true, phoneNumber: true, avatarUrl: true } },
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

    return { message: 'Organization ownership successfully transferred.' };
  }

  /**
   * Member leaves organization voluntarily. Prevents departure if sole owner.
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

    await this.prisma.organizationMembership.delete({
      where: { id: membership.id },
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'membership.removed',
      resourceType: 'organization_membership',
      resourceId: membership.id,
      metadata: { reason: 'MEMBER_LEFT' },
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

    return updated;
  }

  async suspendMember(userId: string, organizationId: string, memberId: string) {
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

    const suspended = await this.prisma.organizationMembership.update({
      where: { id: memberId },
      data: { status: 'SUSPENDED', suspendedAt: new Date() },
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'membership.suspended',
      resourceType: 'organization_membership',
      resourceId: memberId,
      metadata: { targetUserId: membership.userId },
    });

    return suspended;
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

    const reactivated = await this.prisma.organizationMembership.update({
      where: { id: memberId },
      data: { status: 'ACTIVE', suspendedAt: null },
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'membership.reactivated',
      resourceType: 'organization_membership',
      resourceId: memberId,
      metadata: { targetUserId: membership.userId },
    });

    return reactivated;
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

    // In transaction, remove organization membership and clean up team memberships in that org
    await this.prisma.$transaction(async (tx) => {
      await tx.teamMember.deleteMany({
        where: {
          userId: membership.userId,
          team: { organizationId },
        },
      });

      await tx.organizationMembership.delete({
        where: { id: memberId },
      });
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      action: 'membership.removed',
      resourceType: 'organization_membership',
      resourceId: memberId,
      metadata: { targetUserId: membership.userId },
    });

    return { message: 'Member successfully removed from organization.' };
  }

  async getOrganizationWorkspaces(userId: string, organizationId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ORGANIZATION_READ, { organizationId });

    return this.prisma.workspace.findMany({
      where: { organizationId, status: { in: ['ACTIVE', 'ARCHIVED'] } },
      include: {
        _count: { select: { members: true } },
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

    const slug =
      dto.slug ||
      `${dto.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${Math.random().toString(36).substring(2, 6)}`;

    const ownerRoleId = await this.authz.getSystemRoleId(SystemRoleKey.OWNER, 'WORKSPACE');

    const workspace = await this.prisma.$transaction(async (tx) => {
      const created = await tx.workspace.create({
        data: {
          organizationId,
          ownerId: userId,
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
          userId,
          roleId: ownerRoleId,
          status: 'ACTIVE',
        },
      });

      return created;
    });

    await this.audit.logEvent({
      userId,
      organizationId,
      workspaceId: workspace.id,
      action: 'workspace.created',
      resourceType: 'workspace',
      resourceId: workspace.id,
      metadata: { name: workspace.name, type: 'ORGANIZATION' },
    });

    return workspace;
  }
}
