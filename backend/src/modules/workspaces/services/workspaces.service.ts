import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { SubscriptionsService } from '../../saas/core/subscriptions.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { AllowancesService } from '../../saas/core/allowances.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { OutboxService } from '../../events/services/outbox.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import {
  cleanupWorkspaceOperationalStateTx,
  finalizeLifecyclePostCommit,
  findPendingApprovalSeatIds,
} from './membership-lifecycle.helper';
import { HierarchyService } from '../../approvals/hierarchy/hierarchy.service';
import { PrismaService } from '../../../core/database/prisma.service';
import { inspectAndValidateUpload } from '../../integrations/file-security.util';
import { AccountNoticeService, NoticeKind } from '../../auth/services/account-notice.service';
import { memberTypeForRole } from '../../people/people.constants';
import { RESTRICTED_MEMBER_TYPES, SCOPED_MEMBER_TYPES, isClientMemberType, isRestrictedMemberType } from '../../people/member-types';
import { assertSeatAvailableTx, resolveWorkspaceSeatLimit } from './seat-capacity.helper';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { CreateWorkspaceDto } from '../dto/create-workspace.dto';
import { UpdateWorkspaceDto } from '../dto/update-workspace.dto';
import {
  PermanentDeleteWorkspaceDto,
  DuplicateWorkspaceDto,
  UpdateWorkspaceSettingsDto,
  UpdateMemberProfileDto,
  UpdateMemberModuleAccessDto,
  ConvertGuestMemberDto,
  RemoveOrDeactivateMemberDto,
  BulkMemberActionDto,
  UpdateSubscriptionDto,
} from '../dto/workspace-management.dto';
import {
  PermissionKey,
  SystemRoleKey,
  ALL_WORKSPACE_MODULES,
  MODULE_DEPENDENCY_WARNINGS,
  resolveDefaultWorkspaceModules,
} from '../../rbac/constants/permissions.constant';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { readableTaskWhere, resolveTaskReadContext } from '../../tasks/services/task-read-policy.helper';

@Injectable()
export class WorkspacesService {
  // Property injection: these services are also built by hand in many tests
  @Optional() @Inject(forwardRef(() => ProjectAccessService)) private readonly projectAccess?: ProjectAccessService;

  @Optional() @Inject(forwardRef(() => HierarchyService)) private readonly hierarchy?: HierarchyService;

  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;
  @Optional() @Inject(SubscriptionsService) private readonly subscriptions?: SubscriptionsService;
  @Optional() @Inject(PlatformSettingsService) private readonly platformSettings?: PlatformSettingsService;
  @Optional() @Inject(AllowancesService) private readonly allowances?: AllowancesService;
  @Optional() @Inject(PlatformStorageService) private readonly platformStorage?: PlatformStorageService;
  @Optional() @Inject(OutboxService) private readonly outboxService?: OutboxService;
  @Optional() @Inject(ApprovalEngineService) private readonly approvalEngine?: ApprovalEngineService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly notices?: AccountNoticeService,
  ) { }

  /**
   * Nobody manages themselves or the owner, and only the owner manages administrators, so an
   * administrator can neither remove a peer nor escalate through one.
   */
  async assertCanManageMember(
    actorId: string,
    workspaceId: string,
    membership: { userId: string; roleId: string; role?: { key: string } | null; workspace?: { ownerId: string } | null },
  ): Promise<void> {
    if (membership.userId === actorId) {
      throw new ForbiddenException({
        code: 'CANNOT_MANAGE_SELF',
        message: 'You cannot change your own access.',
      });
    }
    const ownerId =
      membership.workspace?.ownerId ||
      (await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } }))
        ?.ownerId;
    if (ownerId === actorId) return;
    if (ownerId === membership.userId) {
      throw new ForbiddenException({
        code: 'OWNER_PROTECTED',
        message: 'The workspace owner cannot be changed here.',
      });
    }
    const key =
      membership.role?.key ||
      (await (this.prisma as any).role
        ?.findUnique?.({ where: { id: membership.roleId }, select: { key: true } })
        ?.catch?.(() => null))?.key;
    if (['ADMIN', 'OWNER'].includes(key || '')) {
      throw new ForbiddenException({
        code: 'ADMIN_PROTECTED',
        message: 'Only the workspace owner can manage administrators.',
      });
    }
  }

  /** Member-facing notice through the notification engine (respects consent, quiet hours and RBAC). */
  private async announceMemberChange(
    eventType: 'workspace.membership.changed' | 'workspace.permission.changed' | 'employee.responsibilities.assigned',
    workspaceId: string,
    actorId: string,
    targetUserId: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    await this.outboxService
      ?.recordEvent({
        eventType,
        workspaceId,
        actorId,
        resourceType: 'workspace',
        resourceId: workspaceId,
        data: { targetUserId, ...data },
      })
      .catch(() => null);
  }

  private notify(kind: NoticeKind, userId: string, workspaceId: string, actorId: string, title: string, body: string) {
    void this.notices?.send({
      kind,
      userId,
      workspaceId,
      actorId,
      title,
      body,
      ...(kind === 'ACCESS_SUSPENDED' || kind === 'ACCESS_REMOVED'
        ? {}
        : { actionLabel: 'Open workspace', actionPath: '/dashboard' }),
    });
  }

  /**
   * Creates a new workspace and provisions owner membership, employee profile, settings, and baseline subscription.
   */
  async createWorkspace(
    userId: string,
    dto: CreateWorkspaceDto,
    byPlatform = false,
    /** Set by the server for one-time creation: the same key always yields the same workspace. */
    creationKey?: string,
  ) {
    if (creationKey) {
      const existing = await this.findByCreationKey(creationKey);
      if (existing) return existing;
    }
    if (!byPlatform) await this.authz.assertWorkspaceSystem?.(userId);
    if (dto.organizationId) {
      await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_CREATE, {
        organizationId: dto.organizationId,
      });
    }

    let resolvedOwnerId = userId;
    if (dto.organizationId && typeof (this.prisma as any).organization?.findUnique === 'function') {
      const org = await (this.prisma as any).organization
        .findUnique({
          where: { id: dto.organizationId },
          select: { id: true, ownerId: true, status: true, deletedAt: true },
        })
        .catch(() => null);
      if (org) {
        if (org.deletedAt || org.status !== 'ACTIVE') {
          throw new ForbiddenException({
            code: 'ORGANIZATION_NOT_ACTIVE',
            message: 'Workspaces can only be created inside an active organization.',
          });
        }
        resolvedOwnerId = org.ownerId;
        if (dto.ownerId) {
          if (dto.ownerId !== org.ownerId && userId !== org.ownerId) {
            throw new ForbiddenException({
              code: 'OWNER_ASSIGNMENT_DENIED',
              message: 'Only the organization owner may designate a non-owner workspace owner.',
            });
          }
          if (dto.ownerId !== org.ownerId) {
            const activeOrgMem = await (this.prisma as any).organizationMembership
              ?.findUnique?.({
                where: { organizationId_userId: { organizationId: dto.organizationId, userId: dto.ownerId } },
                select: { status: true },
              })
              ?.catch?.(() => null);
            if (!activeOrgMem || activeOrgMem.status !== 'ACTIVE') {
              throw new BadRequestException({
                code: 'INVALID_WORKSPACE_OWNER',
                message: 'Designated workspace owner must be an active member of this organization.',
              });
            }
          }
          resolvedOwnerId = dto.ownerId;
        }
      }
    }

    const platform = await this.platformSettings?.all().catch((err: unknown) => {
      if (this.devStore?.isDatabaseConnectionError(err)) return null;
      throw err;
    });
    if (platform && !platform['saas.workspaceCreationEnabled']) {
      throw new ForbiddenException({
        code: 'WORKSPACE_CREATION_DISABLED',
        message: 'Creating new workspaces is turned off right now. You can still join by invitation.',
      });
    }
    // Free workspace allowance: beyond it, each workspace needs a bought (or admin-granted) workspace slot
    if (platform && this.allowances) {
      const allowance = await this.allowances.workspaces(userId);
      if (allowance.limit !== null && allowance.owned >= allowance.limit) {
        throw new ForbiddenException({
          code: 'WORKSPACE_PAYMENT_REQUIRED',
          message:
            allowance.priceMinor > 0
              ? `You have used all ${allowance.limit} of your workspaces. Buy another workspace in Billing & Plan (${allowance.currency} ${(allowance.priceMinor / 100).toFixed(2)} each) and try again.`
              : `You have used all ${allowance.limit} of your workspaces. Contact the platform administrator for more.`,
          limit: allowance.limit,
          owned: allowance.owned,
          priceMinor: allowance.priceMinor,
          currency: allowance.currency,
        });
      }
    }
    const maxOwned = platform?.['saas.maxWorkspacesPerOwner'];
    if (maxOwned) {
      const owned = await this.prisma.workspace.count({
        where: { ownerId: userId, type: { not: 'PERSONAL' }, deletedAt: null, status: { not: 'DELETED' } },
      });
      if (owned >= maxOwned) {
        throw new ForbiddenException({
          code: 'WORKSPACE_LIMIT_REACHED',
          message: `You can own up to ${maxOwned} business workspaces.`,
        });
      }
    }

    const rawType = (dto.type || (dto.organizationId ? 'ORGANIZATION' : 'TEAM')).toUpperCase();
    const normalizedType = rawType === 'BUSINESS' ? 'ORGANIZATION' : rawType;

    if (normalizedType === 'PERSONAL') {
      const existingPersonal = await this.prisma.workspace
        ?.findFirst?.({
          where: { ownerId: userId, type: 'PERSONAL', status: { in: ['ACTIVE', 'ARCHIVED'] }, deletedAt: null },
        })
        ?.catch?.(() => null);
      if (existingPersonal) {
        throw new BadRequestException({
          code: 'PERSONAL_WORKSPACE_ALREADY_EXISTS',
          message: 'Each user can have one private Personal Workspace. Create a Team or Business workspace for collaboration.',
        });
      }
    }

    const slug =
      dto.slug ||
      `${dto.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${Math.random().toString(36).substring(2, 6)}`;

    const resolvedModules =
      dto.enabledModules && dto.enabledModules.length > 0
        ? dto.enabledModules
        : resolveDefaultWorkspaceModules(normalizedType);
    const enabledModulesJson = JSON.stringify(resolvedModules);

    const isDevOffline = () => Boolean(this.devStore?.isDevModeActive());

    let ownerRoleId = 'role_owner_dev';
    let adminRoleId: string | null = null;
    try {
      ownerRoleId = await this.authz.getSystemRoleId(SystemRoleKey.OWNER, 'WORKSPACE');
      if (resolvedOwnerId !== userId) {
        adminRoleId = await this.authz.getSystemRoleId(SystemRoleKey.ADMIN, 'WORKSPACE');
      }
    } catch (err) {
      if (!isDevOffline()) throw err;
    }

    let workspace: any;
    try {
      workspace = await this.prisma.$transaction(async (tx) => {
        const created = await tx.workspace.create({
          data: {
            organizationId: dto.organizationId,
            ownerId: resolvedOwnerId,
            ...(creationKey ? { creationKey } : {}),
            name: dto.name.trim(),
            slug,
            description: dto.description,
            logoUrl: dto.logoUrl,
            businessName: dto.businessName,
            industryType: dto.industryType,
            country: dto.country,
            workspaceSize: dto.workspaceSize,
            contactEmail: dto.contactEmail,
            contactPhone: dto.contactPhone,
            businessAddress: dto.businessAddress,
            enabledModules: enabledModulesJson,
            type: normalizedType,
            visibility: dto.visibility || 'PRIVATE',
            icon: dto.icon,
            color: dto.color || '#4f46e5',
            brandName: dto.brandName || dto.name.trim(),
            brandColor: dto.brandColor || dto.color || '#4f46e5',
            timezone: dto.timezone || 'UTC',
            language: dto.language || 'en',
            currency: dto.currency || 'USD',
            dateFormat: dto.dateFormat || 'YYYY-MM-DD',
            timeFormat: dto.timeFormat || '12H',
            createdBy: userId,
          } as any,
        });

        const membership = await tx.workspaceMembership.create({
          data: {
            workspaceId: created.id,
            userId: resolvedOwnerId,
            roleId: ownerRoleId,
            status: 'ACTIVE',
            memberType: 'OWNER',
            employeeCode: 'EMP-0001',
          } as any,
        });

        if (adminRoleId && userId !== resolvedOwnerId) {
          await tx.workspaceMembership.create({
            data: {
              workspaceId: created.id,
              userId,
              roleId: adminRoleId,
              status: 'ACTIVE',
              memberType: 'ADMIN',
              invitedBy: resolvedOwnerId,
            } as any,
          });
        }

        // Provision owner employee profile for Team/Business workspaces (not needed for strictly private Personal Workspaces)
        if (normalizedType !== 'PERSONAL' && (tx as any).employee?.create && (tx as any).user?.findUnique) {
          const ownerUser = await tx.user.findUnique({
            where: { id: resolvedOwnerId },
            select: { displayName: true, email: true, phoneNumber: true, avatarUrl: true },
          });
          await tx.employee.create({
            data: {
              workspaceId: created.id,
              userId: resolvedOwnerId,
              membershipId: membership?.id,
              employeeCode: 'EMP-0001',
              fullName: ownerUser?.displayName || 'Workspace Owner',
              email: ownerUser?.email || dto.contactEmail,
              phoneNumber: ownerUser?.phoneNumber,
              avatarUrl: ownerUser?.avatarUrl,
              designation: 'Workspace Owner',
              employmentType: 'FULL_TIME',
              joiningDate: new Date(),
              status: 'ACTIVE',
            },
          });
        }

        if ((tx as any).workspaceSettings?.create) {
          await tx.workspaceSettings.create({
            data: {
              workspaceId: created.id,
              enabledModules: enabledModulesJson,
            } as any,
          });
        }

        return created;
      });
    } catch (err: any) {
      if (creationKey && err?.code === 'P2002') {
        // A concurrent request with the same key created it first
        const existing = await this.findByCreationKey(creationKey);
        if (existing) return existing;
      }
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const wsId = this.devStore.nextId('ws');
        const created = {
          id: wsId,
          organizationId: dto.organizationId || null,
          ownerId: userId,
          name: dto.name.trim(),
          slug,
          description: dto.description || null,
          logoUrl: dto.logoUrl || null,
          businessName: dto.businessName || null,
          industryType: dto.industryType || null,
          country: dto.country || null,
          workspaceSize: dto.workspaceSize || null,
          enabledModules: enabledModulesJson,
          type: normalizedType,
          visibility: dto.visibility || 'PRIVATE',
          status: 'ACTIVE',
          icon: dto.icon || null,
          color: dto.color || '#4f46e5',
          brandName: dto.brandName || dto.name.trim(),
          brandColor: dto.brandColor || dto.color || '#4f46e5',
          timezone: dto.timezone || 'UTC',
          language: dto.language || 'en',
          currency: dto.currency || 'USD',
          dateFormat: dto.dateFormat || 'YYYY-MM-DD',
          timeFormat: dto.timeFormat || '12H',
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        this.devStore.workspaces.set(wsId, created);
        this.devStore.memberships.set(`mem_${wsId}_${userId}`, {
          id: `mem_${wsId}_${userId}`,
          workspaceId: wsId,
          userId,
          roleId: 'role_owner_dev',
          status: 'ACTIVE',
          memberType: 'OWNER',
          joinedAt: new Date(),
          role: { id: 'role_owner_dev', name: 'Workspace Owner', key: 'OWNER', isSystemRole: true },
        });
        this.devStore.ensureStatuses(wsId);
        this.devStore.ensureInbox(wsId, userId);
        this.devStore.ensurePolicy(wsId);
        workspace = created;
      } else {
        throw err;
      }
    }

    await this.audit
      .logEvent({
        userId,
        workspaceId: workspace.id,
        organizationId: workspace.organizationId || undefined,
        action: 'workspace.created',
        resourceType: 'workspace',
        resourceId: workspace.id,
        newValues: { name: workspace.name, type: workspace.type, slug: workspace.slug },
      })
      .catch(() => null);

    return {
      ...workspace,
      enabledModules: resolvedModules,
    };
  }

  private async findByCreationKey(creationKey: string) {
    const existing = await this.prisma.workspace.findUnique({ where: { creationKey } });
    if (!existing) return null;
    if (existing.deletedAt || existing.status === 'DELETED') {
      // A deleted workspace gives its key up, so the person can start again
      await this.prisma.workspace.update({ where: { id: existing.id }, data: { creationKey: null } });
      return null;
    }
    return { ...existing, enabledModules: JSON.parse(existing.enabledModules || '[]') as string[] };
  }

  /**
   * Lists all workspaces accessible to the user (owned or active member), enforcing private Personal isolation.
   */
  async listWorkspaces(userId: string) {
    const now = new Date();
    const full = (await this.authz.canUseWorkspaceSystem?.(userId)) ?? true;
    const rows = await this.prisma.workspace.findMany({
      where: {
        OR: [
          { ownerId: userId, ...(full ? {} : { type: { not: 'PERSONAL' } }) },
          {
            type: { not: 'PERSONAL' },
            members: {
              some: {
                userId,
                status: 'ACTIVE',
                OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
              },
            },
          },
        ],
        AND: [
          {
            OR: [
              { organizationId: null },
              { organization: { status: { in: ['ACTIVE', 'ARCHIVED'] }, deletedAt: null } },
            ],
          },
        ],
        status: { in: ['ACTIVE', 'ARCHIVED'] },
        deletedAt: null,
      },
      include: {
        organization: {
          select: { id: true, name: true, slug: true, ownerId: true, status: true },
        },
        owner: {
          select: { id: true, displayName: true, avatarUrl: true },
        },
        members: {
          where: { userId },
          include: { role: true },
        },
        _count: {
          select: { members: { where: { status: 'ACTIVE' } } },
        },
      },
      orderBy: [{ updatedAt: 'desc' }],
    });

    const orgIds = Array.from(
      new Set(rows.map((w: any) => w.organizationId).filter(Boolean) as string[]),
    );
    const inactiveOrgIds = new Set<string>();
    if (orgIds.length > 0 && typeof (this.prisma as any).organizationMembership?.findMany === 'function') {
      const orgMems: Array<{ organizationId: string; status: string }> = await (this.prisma as any).organizationMembership
        .findMany({
          where: { organizationId: { in: orgIds }, userId },
          select: { organizationId: true, status: true },
        })
        .catch(() => []);
      for (const om of orgMems || []) {
        if (om.status !== 'ACTIVE') inactiveOrgIds.add(om.organizationId);
      }
    }

    return rows.filter(
      (w: any) =>
        !w.organizationId ||
        w.ownerId === userId ||
        w.organization?.ownerId === userId ||
        !inactiveOrgIds.has(w.organizationId),
    );
  }

  /**
   * Retrieves single workspace details with tenant validation.
   */
  async getWorkspace(userId: string, workspaceId: string) {
    // Allow reading archived workspace for authorized members/owners so they can restore or inspect
    const wsMeta = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, status: true, ownerId: true },
    });

    if (!wsMeta || wsMeta.status === 'DELETED') {
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    }

    if (wsMeta.status === 'ARCHIVED') {
      const canRestore = await this.authz.can(userId, PermissionKey.WORKSPACE_RESTORE, {
        workspaceId,
      });
      if (!canRestore && wsMeta.ownerId !== userId) {
        throw new ForbiddenException({
          code: 'PERMISSION_DENIED',
          message: 'You do not have permission to view this archived workspace.',
        });
      }
    } else {
      await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });
    }

    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      include: {
        organization: { select: { id: true, name: true, slug: true } },
        owner: { select: { id: true, displayName: true, phoneNumber: true, email: true, avatarUrl: true } },
        _count: { select: { members: { where: { status: 'ACTIVE' } } } },
      },
    });

    if (!workspace) {
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    }

    if (workspace.owner && !(await this.authz.can(userId, PermissionKey.EMPLOYEES_VIEW, { workspaceId }))) {
      const { id, displayName, avatarUrl } = workspace.owner;
      return { ...workspace, owner: { id, displayName, avatarUrl } };
    }
    return workspace;
  }

  /**
   * Updates workspace settings and metadata.
   */
  async updateWorkspace(userId: string, workspaceId: string, dto: UpdateWorkspaceDto) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_UPDATE, { workspaceId });

    const enabledModulesJson =
      dto.enabledModules !== undefined ? JSON.stringify(dto.enabledModules) : undefined;

    try {
      const existing = await this.prisma.workspace.findUnique({ where: { id: workspaceId } });
      if (!existing) {
        throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
      }

      const updated = await this.prisma.workspace.update({
        where: { id: workspaceId },
        data: {
          name: dto.name,
          description: dto.description,
          logoUrl: dto.logoUrl,
          businessName: dto.businessName,
          industryType: dto.industryType,
          country: dto.country,
          workspaceSize: dto.workspaceSize,
          contactEmail: dto.contactEmail,
          contactPhone: dto.contactPhone,
          businessAddress: dto.businessAddress,
          visibility: dto.visibility,
          icon: dto.icon,
          color: dto.color,
          brandName: dto.brandName,
          brandColor: dto.brandColor,
          timezone: dto.timezone,
          language: dto.language,
          currency: dto.currency,
          dateFormat: dto.dateFormat,
          timeFormat: dto.timeFormat,
          ...(enabledModulesJson !== undefined ? { enabledModules: enabledModulesJson } : {}),
          settings: dto.settings,
        } as any,
      });

      if (enabledModulesJson !== undefined && (this.prisma as any).workspaceSettings?.upsert) {
        await (this.prisma as any).workspaceSettings
          .upsert({
            where: { workspaceId },
            create: { workspaceId, enabledModules: enabledModulesJson },
            update: { enabledModules: enabledModulesJson },
          })
          .catch(() => null);
      }

      if (this.authz.invalidateAndNotify) {
        await this.authz.invalidateAndNotify(workspaceId, undefined, userId, 'WORKSPACE_UPDATED', true);
      } else {
        this.authz.invalidatePermissionCache?.(workspaceId);
      }

      await this.audit.logEvent({
        userId,
        workspaceId,
        action: 'workspace.updated',
        resourceType: 'workspace',
        resourceId: workspaceId,
        previousValues: { name: existing.name, timezone: existing.timezone },
        newValues: { name: updated.name, timezone: updated.timezone },
      });

      return updated;
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const devWs = this.devStore.workspaces.get(workspaceId);
        if (!devWs) {
          throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
        }
        const cleanPatch = Object.fromEntries(
          Object.entries(dto).filter(([, val]) => val !== undefined),
        );
        const merged = {
          ...devWs,
          ...cleanPatch,
          ...(enabledModulesJson !== undefined ? { enabledModules: enabledModulesJson } : {}),
          updatedAt: new Date(),
        };
        this.devStore.workspaces.set(workspaceId, merged);
        this.authz.invalidatePermissionCache?.(workspaceId);
        return merged;
      }
      throw err;
    }
  }

  /**
   * Duplicates ONLY explicitly selected workspace settings, enabled modules, roles, and templates.
   * Strictly NEVER copies employees, clients, private tasks, billing records, credentials, or pending invitations.
   */
  async duplicateWorkspace(
    userId: string,
    sourceWorkspaceId: string,
    dto: DuplicateWorkspaceDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACES_VIEW, {
      workspaceId: sourceWorkspaceId,
    });

    let source: any = null;
    try {
      source = await this.prisma.workspace.findUnique({
        where: { id: sourceWorkspaceId },
        include: {
          workspaceSettings: true,
          roles: {
            where: { workspaceId: sourceWorkspaceId, isSystemRole: false },
            include: { permissions: true },
          },
          projectTemplates: true,
        },
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const devWs = this.devStore.workspaces.get(sourceWorkspaceId);
        if (devWs) {
          source = {
            ...devWs,
            type: devWs.type || devWs.workspaceType || 'ORGANIZATION',
            workspaceSettings: devWs.devSettings || null,
            roles: [],
            projectTemplates: [],
          };
        }
      } else {
        throw err;
      }
    }

    if (!source || source.status === 'DELETED') {
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Source workspace not found.' });
    }

    if (source.type === 'PERSONAL') {
      throw new BadRequestException({
        code: 'CANNOT_DUPLICATE_PERSONAL_WORKSPACE',
        message: 'Personal workspace data cannot be cloned. Create a fresh Team or Business workspace instead.',
      });
    }

    const rawType = (dto.type || source.type || 'TEAM').toUpperCase();
    const targetType = rawType === 'BUSINESS' ? 'ORGANIZATION' : rawType === 'PERSONAL' ? 'TEAM' : rawType;

    const copyEnabledModules = dto.copyEnabledModules ?? true;
    const sourceModules = this.authz.resolveWorkspaceEnabledModules(source);
    const created = await this.createWorkspace(userId, {
      name: dto.name.trim(),
      type: targetType,
      description: source.description || undefined,
      icon: source.icon || undefined,
      color: source.color || undefined,
      brandColor: source.brandColor || undefined,
      timezone: source.timezone,
      language: source.language,
      currency: source.currency,
      dateFormat: source.dateFormat,
      timeFormat: source.timeFormat,
      country: (source as any).country || undefined,
      workspaceSize: (source as any).workspaceSize || undefined,
      enabledModules: copyEnabledModules ? sourceModules : resolveDefaultWorkspaceModules(targetType),
    });

    // Copy selected configuration artifacts ONLY (no employees, clients, tasks, billing, or credentials)
    if (dto.copySettings !== false && source.workspaceSettings && (this.prisma as any).workspaceSettings?.update) {
      const src = source.workspaceSettings;
      await this.prisma.workspaceSettings
        .update({
          where: { workspaceId: created.id },
          data: {
            customBranding: src.customBranding,
            defaultTaskPriority: src.defaultTaskPriority,
            defaultTaskStatuses: src.defaultTaskStatuses,
            defaultDueDateOffsetDays: src.defaultDueDateOffsetDays,
            taskAssignmentRules: src.taskAssignmentRules,
            defaultReminderMinutes: src.defaultReminderMinutes,
            requireTaskApproval: src.requireTaskApproval,
            workingDays: src.workingDays,
            workStartTime: src.workStartTime,
            workEndTime: src.workEndTime,
            weeklyHolidays: src.weeklyHolidays,
            attendanceRules: src.attendanceRules,
            leavePolicies: src.leavePolicies,
            employeeOnboardingPrefs: src.employeeOnboardingPrefs,
            inAppNotifications: src.inAppNotifications,
            emailNotifications: src.emailNotifications,
            whatsappNotifications: src.whatsappNotifications,
            taskReminders: src.taskReminders,
            projectNotifications: src.projectNotifications,
            attendanceAlerts: src.attendanceAlerts,
            invitationNotifications: src.invitationNotifications,
            invitationPermissions: src.invitationPermissions,
            // Explicitly omit credentials / integrationConfigs secrets
          },
        })
        .catch(() => null);
    }

    if (dto.copyRoles && source.roles?.length && (this.prisma as any).role?.create) {
      for (const r of source.roles) {
        const clonedRole = await this.prisma.role
          .create({
            data: {
              workspaceId: created.id,
              name: r.name,
              key: `${r.key}_${Date.now().toString(36).slice(-3)}`.toUpperCase(),
              description: r.description,
              scope: 'WORKSPACE',
              isSystemRole: false,
              isProtected: false,
              createdBy: userId,
            },
          })
          .catch(() => null);
        if (clonedRole && r.permissions?.length) {
          for (const rp of r.permissions) {
            await this.prisma.rolePermission
              .create({
                data: {
                  roleId: clonedRole.id,
                  permissionId: rp.permissionId,
                  scope: rp.scope,
                  granted: rp.granted,
                },
              })
              .catch(() => null);
          }
        }
      }
    }

    if (dto.copyProjectTemplates && source.projectTemplates?.length && (this.prisma as any).projectTemplate?.create) {
      for (const pt of source.projectTemplates) {
        await (this.prisma as any).projectTemplate
          .create({
            data: {
              workspaceId: created.id,
              name: pt.name,
              description: pt.description,
              category: pt.category,
              icon: pt.icon,
              color: pt.color,
              templateData: pt.templateData,
              createdBy: userId,
            },
          })
          .catch(() => null);
      }
    }

    if (dto.copyTaskTemplates && (this.prisma as any).taskTemplate?.findMany) {
      const taskTemplates = await (this.prisma as any).taskTemplate.findMany({
        where: { workspaceId: sourceWorkspaceId },
      });
      for (const tt of taskTemplates) {
        await (this.prisma as any).taskTemplate
          .create({
            data: {
              workspaceId: created.id,
              name: tt.name,
              description: tt.description,
              scopeType: 'WORKSPACE',
              category: tt.category,
              icon: tt.icon,
              color: tt.color,
              templateData: tt.templateData,
              createdBy: userId,
            },
          })
          .catch(() => null);
      }
    }

    await this.audit
      .logEvent({
        userId,
        workspaceId: created.id,
        action: 'workspace.duplicated',
        resourceType: 'workspace',
        resourceId: created.id,
        metadata: {
          sourceWorkspaceId,
          copySettings: dto.copySettings ?? true,
          copyEnabledModules,
          copyRoles: Boolean(dto.copyRoles),
          copyTaskTemplates: Boolean(dto.copyTaskTemplates),
          copyProjectTemplates: Boolean(dto.copyProjectTemplates),
        },
      })
      .catch(() => null);

    return created;
  }

  /**
   * Archives a workspace (becomes read-only except for restoration/deletion).
   */
  async archiveWorkspace(userId: string, workspaceId: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
    });

    if (!workspace) {
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    }

    if (workspace.type === 'PERSONAL') {
      throw new BadRequestException({
        code: 'CANNOT_ARCHIVE_PERSONAL_WORKSPACE',
        message: 'A personal workspace cannot be archived.',
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_ARCHIVE, { workspaceId });

    const archived = await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        status: 'ARCHIVED',
        archivedAt: new Date(),
      },
    });

    if (this.authz.invalidateAndNotify) {
      await this.authz.invalidateAndNotify(workspaceId, undefined, userId, 'WORKSPACE_ARCHIVED', true);
    } else {
      this.authz.invalidatePermissionCache?.(workspaceId);
    }

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'workspace.archived',
      resourceType: 'workspace',
      resourceId: workspaceId,
      previousValues: { status: workspace.status },
      newValues: { status: 'ARCHIVED' },
    });

    return archived;
  }

  /**
   * Restores an archived workspace.
   */
  async restoreWorkspace(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_RESTORE, { workspaceId });

    const restored = await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        status: 'ACTIVE',
        archivedAt: null,
      },
    });

    if (this.authz.invalidateAndNotify) {
      await this.authz.invalidateAndNotify(workspaceId, undefined, userId, 'WORKSPACE_RESTORED', true);
    } else {
      this.authz.invalidatePermissionCache?.(workspaceId);
    }

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'workspace.restored',
      resourceType: 'workspace',
      resourceId: workspaceId,
      previousValues: { status: 'ARCHIVED' },
      newValues: { status: 'ACTIVE' },
    });

    return restored;
  }

  /**
   * Permanently deletes (soft-deletes with retention policy or purges) a workspace.
   * Only the supreme workspace owner may initiate permanent deletion with explicit confirmation.
   */
  async permanentDeleteWorkspace(
    userId: string,
    workspaceId: string,
    dto: PermanentDeleteWorkspaceDto,
  ) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
    });

    if (!workspace || workspace.status === 'DELETED') {
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    }

    if (workspace.type === 'PERSONAL') {
      throw new BadRequestException({
        code: 'CANNOT_DELETE_PERSONAL_WORKSPACE',
        message: 'Your primary personal workspace cannot be deleted.',
      });
    }

    if (workspace.ownerId !== userId) {
      throw new ForbiddenException({
        code: 'OWNER_ONLY_ACTION',
        message: 'Only the workspace owner can permanently delete this workspace.',
      });
    }

    const confirmation = dto.confirmationText?.trim();
    if (confirmation !== workspace.name && confirmation !== 'DELETE') {
      throw new BadRequestException({
        code: 'CONFIRMATION_MISMATCH',
        message: `Confirmation failed. Please type "${workspace.name}" or "DELETE" to confirm permanent deletion.`,
      });
    }

    await this.audit.logEvent({
      userId,
      workspaceId,
      organizationId: workspace.organizationId || undefined,
      action: 'workspace.deleted',
      resourceType: 'workspace',
      resourceId: workspaceId,
      previousValues: { name: workspace.name, status: workspace.status },
      newValues: { status: 'DELETED' },
    });

    await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        status: 'DELETED',
        deletedAt: new Date(),
      },
    });

    this.authz.invalidatePermissionCache?.(workspaceId);

    return { message: 'Workspace permanently deleted and scheduled for retention purge.' };
  }

  /**
   * Transfers supreme ownership of the workspace to an eligible active member.
   */
  async transferOwnership(userId: string, workspaceId: string, newOwnerId: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
    });

    if (!workspace || workspace.status === 'DELETED') {
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    }

    if (workspace.ownerId !== userId) {
      throw new ForbiddenException({
        code: 'OWNERSHIP_TRANSFER_DENIED',
        message: 'Only the current workspace owner may initiate an ownership transfer.',
      });
    }

    if (userId === newOwnerId) {
      throw new BadRequestException('You are already the owner of this workspace.');
    }

    const recipientMembership = await this.prisma.workspaceMembership.findUnique({
      where: {
        workspaceId_userId: { workspaceId, userId: newOwnerId },
      },
    });

    if (!recipientMembership || recipientMembership.status !== 'ACTIVE') {
      throw new BadRequestException({
        code: 'RECIPIENT_NOT_ACTIVE_MEMBER',
        message: 'Ownership can only be transferred to an active member of this workspace.',
      });
    }
    // Guests, project collaborators and client accounts are scoped outsiders, never owners
    const ineligibleOwnerTypes = [...RESTRICTED_MEMBER_TYPES];
    if (ineligibleOwnerTypes.includes(String(recipientMembership.memberType || ''))) {
      throw new BadRequestException({
        code: 'RECIPIENT_NOT_ELIGIBLE_OWNER',
        message: 'Ownership can only go to a full member of this workspace, not a guest or collaborator.',
      });
    }

    const ownerRoleId = await this.authz.getSystemRoleId(SystemRoleKey.OWNER, 'WORKSPACE');
    const adminRoleId = await this.authz.getSystemRoleId(SystemRoleKey.ADMIN, 'WORKSPACE');

    await this.prisma.$transaction(async (tx) => {
      // Conditional on the current owner and an active recipient, so two concurrent transfers
      // (or a recipient removed meanwhile) cannot both succeed or leave the workspace ownerless.
      const moved = await tx.workspace.updateMany({
        where: { id: workspaceId, ownerId: userId },
        data: { ownerId: newOwnerId },
      });
      const stillActive = await tx.workspaceMembership.count({
        where: { id: recipientMembership.id, status: 'ACTIVE' },
      });
      if (moved.count !== 1 || stillActive !== 1) {
        throw new ConflictException({
          code: 'OWNERSHIP_TRANSFER_CONFLICT',
          message: 'Workspace ownership or the recipient changed meanwhile. Refresh and try again.',
        });
      }

      await tx.workspaceMembership.update({
        where: { id: recipientMembership.id },
        data: { roleId: ownerRoleId },
      });

      const oldOwnerMembership = await tx.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
      });

      if (oldOwnerMembership) {
        await tx.workspaceMembership.update({
          where: { id: oldOwnerMembership.id },
          data: { roleId: adminRoleId },
        });
      }
    });

    if (this.authz.invalidateAndNotify) {
      await this.authz.invalidateAndNotify(workspaceId, undefined, userId, 'OWNERSHIP_TRANSFERRED', true);
    } else {
      this.authz.invalidatePermissionCache?.(workspaceId);
    }

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'workspace.ownership.transferred',
      resourceType: 'workspace',
      resourceId: workspaceId,
      previousValues: { ownerId: userId },
      newValues: { ownerId: newOwnerId },
    });

    await this.outboxService
      ?.recordEvent({
        eventType: 'workspace.ownership_transferred',
        workspaceId,
        actorId: userId,
        resourceType: 'workspace',
        resourceId: workspaceId,
        resourceVersion: 1,
        data: {
          eventKey: 'workspace.ownership_transferred',
          workspaceId,
          workspace_name: workspace.name,
          previousOwnerId: userId,
          targetUserId: newOwnerId,
          recipientUserIds: [newOwnerId, userId],
        },
      })
      .catch(() => null);

    return { message: 'Workspace ownership successfully transferred.' };
  }

  /**
   * Member voluntarily leaves a workspace. Prevents leaving if sole owner.
   */
  async leaveWorkspace(userId: string, workspaceId: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
    });

    if (!workspace) {
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    }

    if (workspace.ownerId === userId) {
      throw new BadRequestException({
        code: 'OWNER_TRANSFER_REQUIRED',
        message: 'You cannot leave a workspace you own. You must transfer ownership first.',
      });
    }

    const membership = await this.prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
    });

    if (!membership || ['REMOVED', 'DECLINED'].includes(membership.status)) {
      throw new NotFoundException({
        code: 'NOT_A_MEMBER',
        message: 'You are not a member of this workspace.',
      });
    }

    // The membership stays as a REMOVED anchor (same as an administrator removal) so history,
    // employee records and audit keep pointing at it; a later invitation reactivates it cleanly.
    // A member leaving never reassigns work: open tasks stay as history of a former member.
    const cleanupMeta = await this.prisma.$transaction(async (tx) =>
      cleanupWorkspaceOperationalStateTx(tx, {
        workspaceId,
        targetUserId: userId,
        actorId: userId,
        membershipId: membership.id,
        reason: 'MEMBER_LEFT',
        outbox: this.outboxService,
      }),
    );

    await finalizeLifecyclePostCommit({
      prisma: this.prisma,
      authz: this.authz,
      approvalEngine: this.approvalEngine,
      actorId: userId,
      targetUserId: userId,
      workspaceIds: [workspaceId],
      subordinateUserIds: cleanupMeta.subordinateUserIds,
      pendingSeatIds: cleanupMeta.pendingSeatIds,
      reason: 'MEMBERSHIP_REVOKED',
    });

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'membership.removed',
      resourceType: 'workspace_membership',
      resourceId: membership.id,
      metadata: {
        reason: 'MEMBER_LEFT',
        releasedModuleSeats: cleanupMeta.releasedModuleSeats,
      },
    });

    return {
      message: 'Successfully left the workspace.',
      // Where the client should go next: another active workspace, or none
      nextWorkspaceId: cleanupMeta.nextActiveWorkspaceId,
    };
  }

  // --- Workspace Overview & Dashboard Summary ---

  async getWorkspaceOverview(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACES_VIEW, { workspaceId });

    const getDevOverview = () => {
      const devTasks = this.devStore
        ? Array.from(this.devStore.tasks.values()).filter(
          (t) => t.workspaceId === workspaceId && !t.isArchived && !t.deletedAt,
        )
        : [];
      const completed = devTasks.filter((t) => t.status?.category === 'DONE').length;
      const total = devTasks.length;
      return {
        workspaceId,
        totalMembers: this.devStore?.memberships.size || 1,
        activeMembers: this.devStore?.memberships.size || 1,
        suspendedMembers: 0,
        activeEmployees: this.devStore?.memberships.size || 1,
        totalDepartments: this.devStore?.departments.size || 1,
        activeProjects: this.devStore?.projects.size || 1,
        totalProjects: this.devStore?.projects.size || 1,
        totalTasks: total,
        completedTasks: completed,
        pendingTasks: Math.max(0, total - completed),
        overdueTasks: 0,
        completionRate: total > 0 ? Math.round((completed / total) * 100) : 0,
        pendingInvitations: 0,
        storageUsageBytes: 1048576,
        storageUsageMb: 1,
        priorityBreakdown: { urgent: 0, high: 0, medium: total, low: 0 },
        recentActivity: [],
        subscription: {
          planCode: 'ENTERPRISE',
          planName: 'Enterprise Plan',
          status: 'ACTIVE',
          memberLimit: 1000,
          storageLimitMb: 512000,
          billingCycle: 'MONTHLY',
        },
      };
    };

    if (this.devStore?.isDevModeActive()) {
      return getDevOverview();
    }

    try {
      const now = new Date();
      // PHX-003: the totals of this page cover the projects and tasks the reader may open. Archived projects count.
      const ctx = await resolveTaskReadContext(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        workspaceId,
      );
      const openTasks = { AND: [readableTaskWhere(ctx, userId)] };
      const openProjects = ctx.accessibleProjectIds ? { id: { in: ctx.accessibleProjectIds } } : {};
      const canViewBilling = await this.authz.can(userId, PermissionKey.BILLING_VIEW, { workspaceId });
      const canViewAudit = await this.authz.can(userId, PermissionKey.AUDIT_READ, { workspaceId });
      const canViewInvitations = await this.authz.can(userId, PermissionKey.INVITATION_READ, {
        workspaceId,
      });

      const [
        totalMembers,
        activeMembers,
        suspendedMembers,
        activeEmployees,
        totalDepartments,
        activeProjects,
        totalProjects,
        totalTasks,
        completedTasks,
        overdueTasks,
        pendingInvitations,
        taskStorageAgg,
        projectStorageAgg,
        recentActivity,
        subscription,
        priorityGroups,
      ] = await Promise.all([
        this.prisma.workspaceMembership.count({
          where: { workspaceId, status: { not: 'REMOVED' } },
        }),
        this.prisma.workspaceMembership.count({
          where: { workspaceId, status: 'ACTIVE' },
        }),
        this.prisma.workspaceMembership.count({
          where: { workspaceId, status: 'SUSPENDED' },
        }),
        this.prisma.employee.count({
          where: { workspaceId, status: 'ACTIVE', deletedAt: null },
        }),
        this.prisma.department.count({
          where: { workspaceId, deletedAt: null },
        }),
        this.prisma.project.count({
          where: { workspaceId, status: { in: ['ACTIVE', 'IN_PROGRESS'] }, deletedAt: null, ...openProjects },
        }),
        this.prisma.project.count({
          where: { workspaceId, deletedAt: null, ...openProjects },
        }),
        this.prisma.task.count({
          where: { workspaceId, deletedAt: null, isArchived: false, ...openTasks },
        }),
        this.prisma.task.count({
          where: { workspaceId, deletedAt: null, status: { category: 'DONE' }, ...openTasks },
        }),
        this.prisma.task.count({
          where: {
            ...openTasks,
            workspaceId,
            deletedAt: null,
            isArchived: false,
            dueDate: { lt: now },
            status: { category: { notIn: ['DONE', 'CANCELLED'] } },
          },
        }),
        canViewInvitations
          ? this.prisma.invitation.count({
            where: { workspaceId, status: { in: ['PENDING', 'SENT', 'DELIVERED'] } },
          })
          : Promise.resolve(0),
        this.prisma.taskAttachment.aggregate({
          where: { workspaceId, deletedAt: null },
          _sum: { sizeBytes: true },
        }),
        this.prisma.projectAttachment.aggregate({
          where: { workspaceId, deletedAt: null },
          _sum: { sizeBytes: true },
        }),
        canViewAudit
          ? this.prisma.auditLog.findMany({
            where: { workspaceId },
            include: {
              user: { select: { id: true, displayName: true, avatarUrl: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 10,
          })
          : Promise.resolve([]),
        canViewBilling
          ? this.prisma.workspaceSubscription.findUnique({ where: { workspaceId } })
          : Promise.resolve(null),
        this.prisma.task.groupBy({
          by: ['priority'],
          where: { workspaceId, deletedAt: null, isArchived: false, ...openTasks },
          _count: { id: true },
        }),
      ]);

      const storageUsageBytes =
        (taskStorageAgg?._sum?.sizeBytes || 0) + (projectStorageAgg?._sum?.sizeBytes || 0);
      const pendingTasks = Math.max(0, totalTasks - completedTasks);
      const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

      const priorityMap: Record<string, number> = {};
      for (const g of priorityGroups) {
        priorityMap[g.priority] = g._count.id;
      }

      return {
        workspaceId,
        totalMembers,
        activeMembers,
        suspendedMembers,
        activeEmployees,
        totalDepartments,
        activeProjects,
        totalProjects,
        totalTasks,
        completedTasks,
        pendingTasks,
        overdueTasks,
        completionRate,
        pendingInvitations,
        storageUsageBytes,
        storageUsageMb: Math.round((storageUsageBytes / (1024 * 1024)) * 100) / 100,
        priorityBreakdown: {
          urgent: priorityMap.URGENT || 0,
          high: priorityMap.HIGH || 0,
          medium: priorityMap.MEDIUM || 0,
          low: priorityMap.LOW || 0,
        },
        recentActivity: recentActivity.map((a) => ({
          id: a.id,
          action: a.action,
          resourceType: a.resourceType,
          resourceId: a.resourceId,
          result: a.result,
          createdAt: a.createdAt,
          actor: a.user,
        })),
        subscription: subscription
          ? {
            planCode: subscription.planCode,
            planName: subscription.planName,
            status: subscription.status,
            memberLimit: subscription.memberLimit,
            storageLimitMb: subscription.storageLimitMb,
            billingCycle: subscription.billingCycle,
          }
          : null,
      };
    } catch {
      return getDevOverview();
    }
  }

  // --- Workspace Settings ---

  private maskIntegrationConfigs(raw: unknown): Record<string, any> {
    if (!raw || typeof raw !== 'object') return {};
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(raw as Record<string, any>)) {
      if (v && typeof v === 'object') {
        const entry: Record<string, any> = {};
        for (const [subK, subV] of Object.entries(v)) {
          if (typeof subV === 'string' && /secret|token|key|password/i.test(subK) && subV.length > 4) {
            entry[subK] = `••••${subV.slice(-4)}`;
          } else {
            entry[subK] = subV;
          }
        }
        out[k] = entry;
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  async getModuleDisableImpact(userId: string, workspaceId: string, nextEnabledModules: string[]) {
    await this.authz.assertPermission(userId, PermissionKey.SETTINGS_READ, { workspaceId });
    const workspace = await this.prisma.workspace
      ?.findUnique?.({
        where: { id: workspaceId },
        include: { workspaceSettings: { select: { enabledModules: true } } },
      })
      ?.catch?.(() => null);
    const devFallbackWs = !workspace ? this.devStore?.workspaces.get(workspaceId) : null;
    const current = this.authz.resolveWorkspaceEnabledModules(
      workspace || devFallbackWs || { type: 'ORGANIZATION' },
    );
    const nextSet = new Set(nextEnabledModules);
    const turningOff = current.filter((m) => !nextSet.has(m));
    const warnings: Array<{ moduleKey: string; message: string; impactedModules: string[] }> = [];

    for (const mod of turningOff) {
      const deps = (MODULE_DEPENDENCY_WARNINGS[mod] || []).filter((d) => nextSet.has(d));
      if (deps.length > 0) {
        warnings.push({
          moduleKey: mod,
          impactedModules: deps,
          message: `Disabling "${mod}" affects active dependent modules: ${deps.join(', ')}. Existing historical data will be preserved cleanly.`,
        });
      } else {
        warnings.push({
          moduleKey: mod,
          impactedModules: [],
          message: `Disabling "${mod}" hides navigation and API access immediately while preserving all historical database records.`,
        });
      }
    }

    return { turningOff, warnings, requiresConfirmation: warnings.some((w) => w.impactedModules.length > 0) };
  }

  async getWorkspaceSettings(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.SETTINGS_READ, { workspaceId });

    const safeParse = (val: string | null | undefined, fallback: unknown) => {
      if (!val) return fallback;
      try {
        return JSON.parse(val);
      } catch {
        return fallback;
      }
    };

    try {
      const workspace: any = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: {
          id: true,
          name: true,
          slug: true,
          type: true,
          description: true,
          logoUrl: true,
          businessName: true,
          industryType: true,
          country: true,
          workspaceSize: true,
          enabledModules: true,
          contactEmail: true,
          contactPhone: true,
          businessAddress: true,
          icon: true,
          color: true,
          brandName: true,
          brandColor: true,
          timezone: true,
          language: true,
          currency: true,
          dateFormat: true,
          timeFormat: true,
          status: true,
        } as any,
      });

      if (!workspace) {
        throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
      }

      let settings: any = await this.prisma.workspaceSettings.findUnique({
        where: { workspaceId },
      });

      if (!settings) {
        settings = await this.prisma.workspaceSettings.create({
          data: { workspaceId },
        });
      }

      const enabledModules = this.authz.resolveWorkspaceEnabledModules({
        ...workspace,
        workspaceSettings: settings,
      });

      return {
        workspace: {
          ...workspace,
          enabledModules,
        },
        settings: {
          ...settings,
          customBranding: safeParse(settings.customBranding, {}),
          defaultTaskStatuses: safeParse(settings.defaultTaskStatuses, []),
          taskAssignmentRules: safeParse(settings.taskAssignmentRules, {}),
          workingDays: safeParse(settings.workingDays, [1, 2, 3, 4, 5]),
          weeklyHolidays: safeParse(settings.weeklyHolidays, [6, 7]),
          attendanceRules: safeParse(settings.attendanceRules, {}),
          leavePolicies: safeParse(settings.leavePolicies, {}),
          employeeOnboardingPrefs: safeParse(settings.employeeOnboardingPrefs, {}),
          accessPolicy: safeParse(settings.accessPolicy, {}),
          authPreferences: safeParse(settings.authPreferences, {}),
          enabledModules,
          integrationConfigs: this.maskIntegrationConfigs(safeParse(settings.integrationConfigs, {})),
        },
      };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const devWs = this.devStore.workspaces.get(workspaceId);
        if (!devWs) {
          throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
        }
        const devSettings = devWs.devSettings || {};
        const enabledModules = this.authz.resolveWorkspaceEnabledModules({
          ...devWs,
          type: devWs.type || devWs.workspaceType || 'ORGANIZATION',
        });
        return {
          workspace: {
            ...devWs,
            type: devWs.type || devWs.workspaceType || 'ORGANIZATION',
            enabledModules,
          },
          settings: {
            workspaceId,
            workingDays: devSettings.workingDays || [1, 2, 3, 4, 5],
            workStartTime: devSettings.workStartTime || '09:00',
            workEndTime: devSettings.workEndTime || '18:00',
            enabledModules,
            integrationConfigs: this.maskIntegrationConfigs(devSettings.integrationConfigs || {}),
          },
        };
      }
      throw err;
    }
  }

  /** Team access and My Workplace config have their own endpoints, so a settings save never resets them unless explicitly passed. */
  private async mergeAccessPolicy(workspaceId: string, next: Record<string, unknown>): Promise<string> {
    const row = await this.prisma.workspaceSettings.findUnique({
      where: { workspaceId },
      select: { accessPolicy: true },
    });
    let existing: Record<string, unknown> = {};
    try {
      existing = (JSON.parse(row?.accessPolicy || '{}') || {}) as Record<string, unknown>;
    } catch {
      existing = {};
    }
    const { teamAccess: _ignored, ...rest } = next || {};
    const merged: Record<string, unknown> = {
      ...(existing.myWorkplace !== undefined ? { myWorkplace: existing.myWorkplace } : {}),
      ...rest,
      ...(existing.teamAccess !== undefined ? { teamAccess: existing.teamAccess } : {}),
    };
    return JSON.stringify(merged);
  }

  async updateWorkspaceSettings(
    userId: string,
    workspaceId: string,
    dto: UpdateWorkspaceSettingsDto,
  ) {
    if (dto.integrationConfigs !== undefined) {
      // WhatsApp (IntellixAPI), outbound email, Google Calendar and webhooks are set by the platform administrator.
      // A workspace connects its own WhatsApp API and SMTP in the Integrations hub instead.
      throw new ForbiddenException({
        code: 'PLATFORM_MANAGED_INTEGRATIONS',
        message: 'These integrations are managed by the platform administrator. Connect your own WhatsApp API or SMTP under Integrations.',
      });
    }
    const isSecurityUpdate =
      dto.invitationPermissions !== undefined ||
      dto.sessionTimeoutMinutes !== undefined ||
      dto.requireOtpForSensitiveAction !== undefined ||
      dto.accessPolicy !== undefined ||
      dto.authPreferences !== undefined ||
      dto.enabledModules !== undefined ||
      dto.integrationConfigs !== undefined;

    await this.authz.assertPermission(
      userId,
      isSecurityUpdate ? PermissionKey.SETTINGS_SECURITY : PermissionKey.SETTINGS_UPDATE,
      { workspaceId },
    );

    const warningsAccepted =
      Boolean(dto.acknowledgeDependencyWarnings) ||
      (Array.isArray(dto.moduleWarningsAck) && dto.moduleWarningsAck.length > 0);

    if (dto.enabledModules !== undefined) {
      const normalizedNext = new Set((dto.enabledModules || []).map((m) => String(m).toLowerCase()));
      if (normalizedNext.has('inventory') && !normalizedNext.has('records')) {
        throw new BadRequestException({
          code: 'MODULE_DEPENDENCY_REQUIRED',
          message: 'Inventory Master Data requires Universal Records Database ("records") to be enabled.',
        });
      }
      const impact = await this.getModuleDisableImpact(userId, workspaceId, dto.enabledModules);
      if (impact.requiresConfirmation && !warningsAccepted) {
        throw new BadRequestException({
          code: 'MODULE_DEPENDENCY_WARNING',
          message: impact.warnings[0]?.message || 'Disabling modules impacts dependent workflows.',
          warnings: impact.warnings,
        });
      }
    }

    try {
      const existing: any = await this.prisma.workspaceSettings.findUnique({
        where: { workspaceId },
      });

      let mergedIntegrations: string | undefined;
      if (dto.integrationConfigs !== undefined) {
        let existingInt: Record<string, any> = {};
        if (existing?.integrationConfigs) {
          try {
            existingInt = JSON.parse(existing.integrationConfigs);
          } catch { }
        }
        const nextInt: Record<string, any> = { ...existingInt };
        for (const [k, v] of Object.entries(dto.integrationConfigs)) {
          if (v && typeof v === 'object') {
            const prevSub = existingInt[k] && typeof existingInt[k] === 'object' ? existingInt[k] : {};
            const mergedSub: Record<string, any> = { ...prevSub };
            for (const [subK, subV] of Object.entries(v as Record<string, any>)) {
              if (typeof subV === 'string' && subV.startsWith('••••')) continue;
              mergedSub[subK] = subV;
            }
            nextInt[k] = mergedSub;
          } else {
            nextInt[k] = v;
          }
        }
        mergedIntegrations = JSON.stringify(nextInt);
      }

      const data: Record<string, unknown> = {
        ...(dto.customBranding !== undefined
          ? { customBranding: JSON.stringify(dto.customBranding) }
          : {}),
        ...(dto.defaultTaskPriority !== undefined
          ? { defaultTaskPriority: dto.defaultTaskPriority }
          : {}),
        ...(dto.defaultTaskStatuses !== undefined
          ? { defaultTaskStatuses: JSON.stringify(dto.defaultTaskStatuses) }
          : {}),
        ...(dto.defaultDueDateOffsetDays !== undefined
          ? { defaultDueDateOffsetDays: dto.defaultDueDateOffsetDays }
          : {}),
        ...(dto.taskAssignmentRules !== undefined
          ? { taskAssignmentRules: JSON.stringify(dto.taskAssignmentRules) }
          : {}),
        ...(dto.defaultReminderMinutes !== undefined
          ? { defaultReminderMinutes: dto.defaultReminderMinutes }
          : {}),
        ...(dto.requireTaskApproval !== undefined
          ? { requireTaskApproval: dto.requireTaskApproval }
          : {}),
        ...(dto.workingDays !== undefined ? { workingDays: JSON.stringify(dto.workingDays) } : {}),
        ...(dto.workStartTime !== undefined ? { workStartTime: dto.workStartTime } : {}),
        ...(dto.workEndTime !== undefined ? { workEndTime: dto.workEndTime } : {}),
        ...(dto.weeklyHolidays !== undefined
          ? { weeklyHolidays: JSON.stringify(dto.weeklyHolidays) }
          : {}),
        ...(dto.attendanceRules !== undefined
          ? { attendanceRules: JSON.stringify(dto.attendanceRules) }
          : {}),
        ...(dto.leavePolicies !== undefined
          ? { leavePolicies: JSON.stringify(dto.leavePolicies) }
          : {}),
        ...(dto.employeeOnboardingPrefs !== undefined
          ? { employeeOnboardingPrefs: JSON.stringify(dto.employeeOnboardingPrefs) }
          : {}),
        ...(dto.inAppNotifications !== undefined
          ? { inAppNotifications: dto.inAppNotifications }
          : {}),
        ...(dto.emailNotifications !== undefined
          ? { emailNotifications: dto.emailNotifications }
          : {}),
        ...(dto.whatsappNotifications !== undefined
          ? { whatsappNotifications: dto.whatsappNotifications }
          : {}),
        ...(dto.taskReminders !== undefined ? { taskReminders: dto.taskReminders } : {}),
        ...(dto.projectNotifications !== undefined
          ? { projectNotifications: dto.projectNotifications }
          : {}),
        ...(dto.attendanceAlerts !== undefined ? { attendanceAlerts: dto.attendanceAlerts } : {}),
        ...(dto.invitationNotifications !== undefined
          ? { invitationNotifications: dto.invitationNotifications }
          : {}),
        ...(dto.invitationPermissions !== undefined
          ? { invitationPermissions: dto.invitationPermissions }
          : {}),
        ...(dto.sessionTimeoutMinutes !== undefined
          ? { sessionTimeoutMinutes: dto.sessionTimeoutMinutes }
          : {}),
        ...(dto.requireOtpForSensitiveAction !== undefined
          ? { requireOtpForSensitiveAction: dto.requireOtpForSensitiveAction }
          : {}),
        ...(dto.accessPolicy !== undefined
          ? { accessPolicy: await this.mergeAccessPolicy(workspaceId, dto.accessPolicy) }
          : {}),
        ...(dto.authPreferences !== undefined
          ? { authPreferences: JSON.stringify(dto.authPreferences) }
          : {}),
        ...(dto.enabledModules !== undefined
          ? { enabledModules: JSON.stringify(dto.enabledModules) }
          : {}),
        ...(mergedIntegrations !== undefined ? { integrationConfigs: mergedIntegrations } : {}),
      };

      if (existing) {
        await this.prisma.workspaceSettings.update({
          where: { workspaceId },
          data,
        });
      } else {
        await this.prisma.workspaceSettings.create({
          data: { workspaceId, ...data },
        });
      }

      if (dto.enabledModules !== undefined) {
        await this.prisma.workspace
          .update({
            where: { id: workspaceId },
            data: { enabledModules: JSON.stringify(dto.enabledModules) } as any,
          })
          .catch(() => null);
        const modSet = new Set((dto.enabledModules || []).map((m) => String(m).toLowerCase()));
        for (const resKey of ['records', 'inventory'] as const) {
          const isOn = modSet.has(resKey);
          await (this.prisma as any).workspaceResourceModuleState
            ?.upsert?.({
              where: { workspaceId_moduleKey: { workspaceId, moduleKey: resKey } },
              create: {
                workspaceId,
                moduleKey: resKey,
                status: isOn ? 'ACTIVE' : 'DISABLED',
                presetKey: 'SIMPLE',
                enabledFeatures: JSON.stringify(
                  resKey === 'records'
                    ? ['records_types', 'records_custom_fields', 'records_relationships', 'resource_bulk_import', 'resource_bulk_export']
                    : ['inventory_catalog', 'inventory_categories', 'inventory_identifiers', 'inventory_variants', 'inventory_uoms', 'inventory_locations'],
                ),
                ...(isOn ? { activatedAt: new Date(), activatedBy: userId } : { disabledAt: new Date(), disabledBy: userId }),
              },
              update: {
                status: isOn ? 'ACTIVE' : 'DISABLED',
                ...(isOn ? { activatedAt: new Date(), activatedBy: userId, disabledAt: null, disabledBy: null } : { disabledAt: new Date(), disabledBy: userId }),
                version: { increment: 1 },
              },
            })
            ?.catch?.(() => null);
        }
      }

      if (this.authz.invalidateAndNotify) {
        await this.authz.invalidateAndNotify(workspaceId, undefined, userId, 'WORKSPACE_SETTINGS_UPDATED', true);
      } else {
        this.authz.invalidatePermissionCache?.(workspaceId);
      }

      await this.audit.logEvent({
        userId,
        workspaceId,
        action: isSecurityUpdate ? 'workspace.security_settings.updated' : 'workspace.settings.updated',
        resourceType: 'workspace_settings',
        resourceId: workspaceId,
        newValues: { updatedFields: Object.keys(dto) },
      });

      return this.getWorkspaceSettings(userId, workspaceId);
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const devWs = this.devStore.workspaces.get(workspaceId);
        if (!devWs) {
          throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
        }
        const prevSettings = devWs.devSettings || {};
        devWs.devSettings = {
          ...prevSettings,
          ...(dto.workingDays !== undefined ? { workingDays: dto.workingDays } : {}),
          ...(dto.workStartTime !== undefined ? { workStartTime: dto.workStartTime } : {}),
          ...(dto.workEndTime !== undefined ? { workEndTime: dto.workEndTime } : {}),
          ...(dto.integrationConfigs !== undefined ? { integrationConfigs: dto.integrationConfigs } : {}),
        };
        if (dto.enabledModules !== undefined) {
          devWs.enabledModules = JSON.stringify(dto.enabledModules);
        }
        this.devStore.workspaces.set(workspaceId, devWs);
        this.authz.invalidatePermissionCache?.(workspaceId);
        return this.getWorkspaceSettings(userId, workspaceId);
      }
      throw err;
    }
  }

  // --- Billing & Subscription (Extensible Architecture) ---

  private seatLimit(workspaceId: string): Promise<number | null> {
    return resolveWorkspaceSeatLimit(
      { entitlements: this.entitlements, prisma: this.prisma },
      workspaceId,
    );
  }

  private memberChanged(): ConflictException {
    return new ConflictException({
      code: 'MEMBER_CHANGED',
      message: 'This member changed while you were working. Refresh and try again.',
    });
  }

  /** For display and early refusals. The binding decision is `assertSeatAvailableTx`, inside the write. */
  async checkSubscriptionSeatAvailability(workspaceId: string): Promise<{
    allowed: boolean;
    activeMembers: number;
    memberLimit: number;
    availableSeats: number;
    planCode: string;
  }> {
    const e = await this.entitlements?.forWorkspace(workspaceId);
    const sub = e
      ? null
      : await this.prisma.workspaceSubscription?.findUnique?.({ where: { workspaceId } })?.catch?.(() => null);
    const limit = e ? (e.limits.seats ?? null) : (sub?.memberLimit ?? null);
    const activeMembers = await this.prisma.workspaceMembership.count({
      where: { workspaceId, status: { in: ['ACTIVE', 'INVITED'] } },
    });
    const memberLimit = limit ?? 1_000_000;
    const availableSeats = Math.max(0, memberLimit - activeMembers);
    return {
      allowed: limit === null || availableSeats > 0,
      activeMembers,
      memberLimit,
      availableSeats,
      planCode: e?.planCode || sub?.planCode || 'FREE',
    };
  }

  /** Kept for existing clients. Plan changes and full billing live in the billing portal. */
  async getWorkspaceSubscription(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.BILLING_VIEW, { workspaceId });
    try {
      await this.subscriptions?.ensure?.(workspaceId);
      const subscription = await this.prisma.workspaceSubscription.findUnique({
        where: { workspaceId },
        include: { invoices: { orderBy: { issuedAt: 'desc' }, take: 24 } },
      });
      const seat = await this.checkSubscriptionSeatAvailability(workspaceId);
      const bytes = (await this.entitlements?.storageBytes(workspaceId)) || 0;
      const plans =
        (await this.prisma.subscriptionPlan?.findMany?.({
          where: { status: 'PUBLISHED', visibility: 'PUBLIC' },
          orderBy: { sortOrder: 'asc' },
        })) || [];
      return {
        subscription: subscription && {
          id: subscription.id,
          workspaceId,
          planCode: subscription.planCode,
          planName: subscription.planName,
          status: this.subscriptions?.effectiveStatus?.(subscription) || subscription.status,
          memberLimit: seat.memberLimit,
          storageLimitMb: subscription.storageLimitMb,
          features: subscription.features ? JSON.parse(subscription.features) : [],
          billingCycle: subscription.billingCycle,
          billingEmail: subscription.billingEmail,
          walletBalanceCents: subscription.walletBalanceCents ?? 0,
          walletCurrency: subscription.walletCurrency || 'USD',
          currentPeriodStart: subscription.currentPeriodStart,
          currentPeriodEnd: subscription.currentPeriodEnd,
          invoices: subscription.invoices,
        },
        usage: {
          activeMembers: seat.activeMembers,
          memberLimit: seat.memberLimit,
          availableSeats: seat.availableSeats,
          storageUsedMb: Math.round((bytes / 1_048_576) * 100) / 100,
          storageLimitMb: subscription?.storageLimitMb ?? null,
        },
        wallet: {
          balanceCents: subscription?.walletBalanceCents ?? 0,
          currency: subscription?.walletCurrency || 'USD',
        },
        availablePlans: plans.map((p) => ({
          planCode: p.code,
          planName: p.name,
          memberLimit: p.includedSeats,
        })),
      };
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        throw new ServiceUnavailableException({
          code: 'DATABASE_UNAVAILABLE',
          message: 'Billing is not available while the database is offline.',
        });
      }
      throw err;
    }
  }

  /** Updates billing contact details only. A plan can never be changed here without a payment. */
  async updateWorkspaceSubscription(userId: string, workspaceId: string, dto: UpdateSubscriptionDto) {
    await this.authz.assertPermission(userId, PermissionKey.BILLING_MANAGE, { workspaceId });
    if (dto.planCode || dto.billingCycle) {
      throw new BadRequestException({
        code: 'USE_BILLING_PORTAL',
        message: 'Choose or change a plan from Billing & Subscription.',
      });
    }
    const current = await this.subscriptions?.ensure?.(workspaceId);
    if (!current) {
      throw new BadRequestException({
        code: 'NO_SUBSCRIPTION',
        message: 'This workspace does not use a subscription.',
      });
    }
    await this.prisma.workspaceSubscription.update({
      where: { workspaceId },
      data: { billingEmail: dto.billingEmail },
    });
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'workspace.subscription.updated',
      resourceType: 'workspace_subscription',
      resourceId: current.id,
      metadata: { fields: ['billingEmail'] },
    });
    return this.getWorkspaceSubscription(userId, workspaceId);
  }

  // --- Workspace Members Management ---

  async getMembers(
    userId: string,
    workspaceId: string,
    query?: {
      status?: string;
      search?: string;
      roleId?: string;
      departmentId?: string;
      excludeExternalClients?: boolean;
    },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_READ, {
      workspaceId,
    });

    const where: any = { workspaceId };
    if (query?.status && query.status !== 'ALL') {
      where.status = query.status;
    } else if (!query?.status) {
      where.status = { not: 'REMOVED' };
    }
    if (query?.roleId) {
      where.roleId = query.roleId;
    }
    if (query?.departmentId) {
      where.departmentId = query.departmentId;
    }

    let memberships: any[];
    try {
      memberships = await this.prisma.workspaceMembership.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              displayName: true,
              phoneNumber: true,
              email: true,
              avatarUrl: true,
              status: true,
              accountType: true,
              deletedAt: true,
              lastActiveAt: true,
              departmentMemberships: {
                select: {
                  departmentId: true,
                  departmentRole: true,
                  department: { select: { id: true, name: true, code: true, color: true } },
                },
              },
            },
          },
          role: {
            select: { id: true, name: true, key: true, isSystemRole: true },
          },
          employee: {
            include: {
              department: { select: { id: true, name: true, code: true, color: true } },
            },
          },
        },
        orderBy: [{ joinedAt: 'asc' }],
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.warnFallback('getMembers');
        memberships = this.devStore.getWorkspaceMembers(workspaceId);
      } else {
        throw err;
      }
    }

    // Filter out inactive/deleted User accounts and external clients when querying active/assignable members
    if (query?.status === 'ACTIVE' || query?.excludeExternalClients) {
      memberships = memberships.filter((m: any) => {
        const u = m.user;
        if (!u || u.deletedAt) return false;
        if (query?.status === 'ACTIVE' && u.status && u.status !== 'ACTIVE') return false;
        if (
          (query?.excludeExternalClients || query?.status === 'ACTIVE') &&
          (u.accountType === 'CLIENT_EXTERNAL' || u.accountType === 'EXTERNAL_CLIENT')
        ) {
          return false;
        }
        return true;
      });
    }

    // Attach assigned task counts in batch when taskAssignment.groupBy is available
    let taskCountMap = new Map<string, number>();
    if (typeof (this.prisma as any).taskAssignment?.groupBy === 'function' && memberships.length > 0) {
      try {
        const userIds = memberships.map((m) => m.userId);
        const counts = await this.prisma.taskAssignment.groupBy({
          by: ['userId'],
          where: {
            workspaceId,
            userId: { in: userIds },
            task: { deletedAt: null, isArchived: false },
          },
          _count: { id: true },
        });
        taskCountMap = new Map(counts.map((c) => [c.userId, c._count.id]));
      } catch {
        // Ignore if fallback store already populated assignedTaskCount
      }
    }

    let enriched = memberships.map((m: any) => ({
      ...m,
      assignedTaskCount: m.assignedTaskCount ?? (taskCountMap.get(m.userId) || 0),
      lastActiveAt: m.lastActiveAt || m.user?.lastActiveAt || m.joinedAt,
    }));

    // Without the people directory this list only feeds name pickers, so contact and HR details stay out
    if (!(await this.authz.can(userId, PermissionKey.EMPLOYEES_VIEW, { workspaceId }))) {
      enriched = enriched
        .filter((m: any) => m.status === 'ACTIVE')
        .map((m: any) => ({
          id: m.id,
          workspaceId: m.workspaceId,
          userId: m.userId,
          status: m.status,
          memberType: m.memberType,
          roleId: m.roleId,
          role: m.role,
          user: m.user && {
            id: m.user.id,
            displayName: m.user.displayName,
            avatarUrl: m.user.avatarUrl,
            status: m.user.status,
            accountType: m.user.accountType,
          },
        }));
    }

    if (query?.search?.trim()) {
      const q = query.search.trim().toLowerCase();
      enriched = enriched.filter(
        (m: any) =>
          m.user?.displayName?.toLowerCase().includes(q) ||
          m.user?.email?.toLowerCase().includes(q) ||
          m.user?.phoneNumber?.toLowerCase().includes(q) ||
          m.employee?.employeeCode?.toLowerCase().includes(q) ||
          m.employee?.designation?.toLowerCase().includes(q) ||
          m.designation?.toLowerCase().includes(q) ||
          m.employee?.department?.name?.toLowerCase().includes(q),
      );
    }

    return enriched;
  }

  async updateMemberProfile(
    userId: string,
    workspaceId: string,
    memberId: string,
    dto: UpdateMemberProfileDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_EDIT, {
      workspaceId,
    });

    const membership = await this.prisma.workspaceMembership.findUnique({
      where: { id: memberId },
      include: { employee: true, user: true },
    });

    if (!membership || membership.workspaceId !== workspaceId) {
      throw new NotFoundException('Workspace member not found.');
    }

    await this.assertCanManageMember(userId, workspaceId, membership as any);

    if (dto.employeeCode && dto.employeeCode !== membership.employee?.employeeCode) {
      const taken = await this.prisma.employee.findFirst({
        where: { workspaceId, employeeCode: dto.employeeCode, NOT: { userId: membership.userId } },
      });
      if (taken) {
        throw new BadRequestException({
          code: 'EMPLOYEE_ID_TAKEN',
          message: `Employee ID ${dto.employeeCode} is already in use.`,
        });
      }
    }

    if (dto.departmentId) {
      const dept = await this.prisma.department.findFirst({
        where: { id: dto.departmentId, workspaceId, deletedAt: null },
      });
      if (!dept) {
        throw new BadRequestException('Selected department does not belong to this workspace.');
      }
    }

    if (dto.reportingManagerId) {
      const mgr = await this.prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: dto.reportingManagerId } },
      });
      if (!mgr || mgr.status !== 'ACTIVE') {
        throw new BadRequestException('Reporting manager must be an active member of this workspace.');
      }
      if (dto.reportingManagerId === membership.userId) {
        throw new BadRequestException('A member cannot report to themselves.');
      }
      await this.hierarchy?.assertNoReportingCycle(workspaceId, membership.userId, dto.reportingManagerId);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.workspaceMembership.update({
        where: { id: memberId },
        data: {
          ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
          ...(dto.designation !== undefined ? { designation: dto.designation } : {}),
          ...(dto.reportingManagerId !== undefined
            ? { reportingManagerId: dto.reportingManagerId }
            : {}),
          ...(dto.employmentType !== undefined ? { employmentType: dto.employmentType } : {}),
          ...(dto.employeeCode !== undefined ? { employeeCode: dto.employeeCode } : {}),
          ...(dto.taskAssignmentEligible !== undefined
            ? { taskAssignmentEligible: dto.taskAssignmentEligible }
            : {}),
        },
      });

      // Moving to another primary department leaves the previous one (heads keep their department)
      if (
        dto.departmentId !== undefined &&
        membership.departmentId &&
        membership.departmentId !== dto.departmentId
      ) {
        await (tx as any).departmentMember?.deleteMany?.({
          where: {
            departmentId: membership.departmentId,
            userId: membership.userId,
            departmentRole: 'MEMBER',
          },
        });
      }

      if (membership.employee) {
        await tx.employee.update({
          where: { id: membership.employee.id },
          data: {
            ...(dto.fullName !== undefined ? { fullName: dto.fullName } : {}),
            ...(dto.email !== undefined ? { email: dto.email } : {}),
            ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
            ...(dto.designation !== undefined ? { designation: dto.designation } : {}),
            ...(dto.reportingManagerId !== undefined
              ? { reportingManagerId: dto.reportingManagerId }
              : {}),
            ...(dto.employmentType !== undefined ? { employmentType: dto.employmentType } : {}),
            ...(dto.employeeCode !== undefined ? { employeeCode: dto.employeeCode } : {}),
          },
        });
      }

      if (dto.departmentId && membership.status === 'ACTIVE') {
        await tx.departmentMember.upsert({
          where: {
            departmentId_userId: { departmentId: dto.departmentId, userId: membership.userId },
          },
          create: {
            departmentId: dto.departmentId,
            userId: membership.userId,
            departmentRole: 'MEMBER',
            addedBy: userId,
          },
          update: {},
        });
      }
    });

    await this.authz.invalidateAndNotify?.(workspaceId, membership.userId, userId, 'PERMISSIONS_UPDATED', true);

    // The new reporting manager gains a direct report.
    if (dto.reportingManagerId && dto.reportingManagerId !== (membership as any).reportingManagerId) {
      const reportName = membership.user?.displayName || membership.employee?.fullName || 'A team member';
      await this.announceMemberChange('employee.responsibilities.assigned', workspaceId, userId, dto.reportingManagerId, {
        responsibility_summary: `${reportName} now reports to you`,
      });
    }

    if (dto.departmentId !== undefined && dto.departmentId !== membership.departmentId) {
      await this.outboxService
        ?.recordEvent({
          eventType: 'employee.department.changed',
          workspaceId,
          actorId: userId,
          resourceType: 'department',
          resourceId: dto.departmentId || membership.departmentId || workspaceId,
          resourceVersion: 1,
          data: {
            targetUserId: membership.userId,
            userId: membership.userId,
            departmentId: dto.departmentId || null,
            previousDepartmentId: membership.departmentId || null,
          },
        })
        ?.catch?.(() => null);
    }

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'membership.profile.updated',
      resourceType: 'workspace_membership',
      resourceId: memberId,
      newValues: { ...dto },
    });

    return this.prisma.workspaceMembership.findUnique({
      where: { id: memberId },
      include: {
        user: { select: { id: true, displayName: true, phoneNumber: true, email: true, avatarUrl: true } },
        role: true,
        employee: { include: { department: true } },
      },
    });
  }

  async updateMemberRole(userId: string, workspaceId: string, memberId: string, newRoleId: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_MANAGE_ROLES, {
      workspaceId,
    });

    await this.authz.validateDelegationCeiling(userId, newRoleId, { workspaceId });

    const membership = await this.prisma.workspaceMembership.findUnique({
      where: { id: memberId },
      include: { workspace: true },
    });

    if (!membership || membership.workspaceId !== workspaceId) {
      throw new NotFoundException('Workspace member not found.');
    }

    if (membership.workspace.ownerId === membership.userId) {
      throw new ForbiddenException({
        code: 'OWNER_ROLE_PROTECTED',
        message: 'Cannot reassign the role of the supreme workspace owner.',
      });
    }
    await this.assertCanManageMember(userId, workspaceId, membership as any);

    const nextRole = await (this.prisma as any).role?.findUnique?.({ where: { id: newRoleId } });
    if (nextRole) {
      if (nextRole.workspaceId && nextRole.workspaceId !== workspaceId) {
        throw new BadRequestException({
          code: 'INVALID_WORKSPACE_REFERENCE',
          message: 'The selected role does not belong to this workspace.',
        });
      }
      if (nextRole.key === SystemRoleKey.OWNER) {
        throw new ForbiddenException({
          code: 'OWNER_ROLE_PROTECTED',
          message: 'Cannot assign the Workspace Owner role directly. Transfer ownership instead.',
        });
      }
    }
    const nextType = nextRole
      ? memberTypeForRole(nextRole.key, nextRole.isSystemRole)
      : null;
    const isRestricted = isRestrictedMemberType((membership as any).memberType);
    // Custom roles remain internal member roles; scoped and client roles keep separate conversion lifecycles.
    const nextIsScoped =
      SCOPED_MEMBER_TYPES.includes(nextType || '') || isClientMemberType(nextType);
    if (isRestricted !== nextIsScoped) {
      throw new BadRequestException({
        code: 'USE_CONVERSION',
        message: isRestricted
          ? 'Convert this guest to a member before giving them an internal role.'
          : 'Internal members cannot become guests. Remove them, then invite them as a guest.',
      });
    }

    const updated = await this.prisma.workspaceMembership.update({
      where: { id: memberId },
      // memberType drives dashboards and filters, so it must follow the role
      data: {
        roleId: newRoleId,
        permissionRevision: { increment: 1 },
        ...(nextType ? { memberType: nextType, accountType: null } : {}),
      } as any,
      include: { role: true },
    });
    if (this.outboxService) {
      await this.outboxService
        .recordEvent({
          eventType: 'employee.role.changed',
          workspaceId,
          actorId: userId,
          resourceType: 'workspace',
          resourceId: workspaceId,
          resourceVersion: 1,
          data: {
            targetUserId: membership.userId,
            userId: membership.userId,
            newRoleId,
            role_name: updated?.role?.name || 'Updated',
            previousRoleId: membership.roleId || null,
          },
        })
        .catch(() => null);
    } else {
      this.notify(
        'ROLE_CHANGED',
        membership.userId,
        workspaceId,
        userId,
        'Your role changed',
        `Your role is now ${updated?.role?.name || 'updated'}.`,
      );
    }

    await this.authz.invalidateAndNotify?.(workspaceId, membership.userId, userId, 'PERMISSIONS_UPDATED', true);

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'membership.role.changed',
      resourceType: 'workspace_membership',
      resourceId: memberId,
      previousValues: { roleId: membership.roleId },
      newValues: { targetUserId: membership.userId, newRoleId },
    });

    return updated;
  }

  async suspendMember(userId: string, workspaceId: string, memberId: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_SUSPEND, {
      workspaceId,
    });

    const membership = await this.prisma.workspaceMembership.findUnique({
      where: { id: memberId },
      include: { workspace: true },
    });

    if (!membership || membership.workspaceId !== workspaceId) {
      throw new NotFoundException('Workspace member not found.');
    }

    if (membership.workspace.ownerId === membership.userId) {
      throw new ForbiddenException({
        code: 'CANNOT_SUSPEND_OWNER',
        message: 'The workspace owner cannot be suspended.',
      });
    }
    await this.assertCanManageMember(userId, workspaceId, membership as any);
    if (['INVITED', 'DRAFT', 'REMOVED'].includes(membership.status)) {
      throw new BadRequestException({
        code: 'MEMBER_NOT_ACTIVE',
        message: 'Only an active member can be suspended. Cancel the pending account instead.',
      });
    }

    const now = new Date();
    let pendingSeatIds: string[] = [];
    const suspended = await this.prisma.$transaction(async (tx) => {
      const p = tx as any;
      // PHX-016 (C06): only the state that was checked is suspended. A removal or another change committed since
      // then is not overwritten, so a removed person can never come back as "suspended" and later be reactivated.
      const claimed = await tx.workspaceMembership.updateMany({
        where: { id: memberId, workspaceId, status: membership.status },
        data: {
          status: 'SUSPENDED',
          suspendedAt: (membership as any).suspendedAt || now,
          suspensionReason: (membership as any).suspensionReason || 'WORKSPACE_SUSPENDED',
          permissionRevision: { increment: 1 },
        } as any,
      });
      if (claimed.count !== 1) {
        throw new ConflictException({
          code: 'MEMBERSHIP_CHANGED',
          message: 'This membership changed while you were suspending it. Reload and try again.',
        });
      }
      const updated = await tx.workspaceMembership.findUniqueOrThrow({ where: { id: memberId } });

      await p.employee
        ?.updateMany?.({
          where: { workspaceId, userId: membership.userId, status: 'ACTIVE' },
          data: { status: 'SUSPENDED' },
        })
        ?.catch?.(() => null);

      pendingSeatIds = await findPendingApprovalSeatIds(tx, workspaceId, membership.userId);
      if (this.outboxService && typeof p.outboxEvent?.create === 'function') {
        await this.outboxService.recordEvent(
          {
            eventType: 'permissions.changed',
            workspaceId,
            actorId: userId,
            resourceType: 'permissions',
            resourceId: membership.userId,
            resourceVersion: (updated as any)?.permissionRevision || 1,
            data: {
              workspaceId,
              recipientUserId: membership.userId,
              affectedUserId: membership.userId,
              reason: 'MEMBERSHIP_SUSPENDED',
            },
          },
          tx,
        );
      }
      return updated;
    });

    await finalizeLifecyclePostCommit({
      prisma: this.prisma,
      authz: this.authz,
      approvalEngine: this.approvalEngine,
      actorId: userId,
      targetUserId: membership.userId,
      workspaceIds: [workspaceId],
      pendingSeatIds,
      reason: 'MEMBERSHIP_SUSPENDED',
    });

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'membership.suspended',
      resourceType: 'workspace_membership',
      resourceId: memberId,
      metadata: { targetUserId: membership.userId },
    });
    this.notify(
      'ACCESS_SUSPENDED',
      membership.userId,
      workspaceId,
      userId,
      'Workspace access suspended',
      'Your access to this workspace was suspended. Your other workspaces are not affected.',
    );

    return suspended;
  }

  async reactivateMember(userId: string, workspaceId: string, memberId: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_SUSPEND, {
      workspaceId,
    });

    const membership = await this.prisma.workspaceMembership.findUnique({
      where: { id: memberId },
      include: { workspace: { select: { organizationId: true, ownerId: true } } },
    });

    if (!membership || membership.workspaceId !== workspaceId) {
      throw new NotFoundException('Workspace member not found.');
    }

    await this.assertCanManageMember(userId, workspaceId, membership as any);

    // Reactivation restores access that was once verified; it must never stand in for activation
    if (membership.status && !['SUSPENDED', 'DEACTIVATED', 'EXPIRED'].includes(membership.status)) {
      throw new BadRequestException({
        code: 'CANNOT_REACTIVATE',
        message: ['INVITED', 'DRAFT'].includes(membership.status)
          ? 'This account has not been activated by its owner yet. Resend the activation instead.'
          : 'This person is not suspended. Invite them again if they were removed.',
      });
    }
    if (membership.expiresAt && membership.expiresAt <= new Date()) {
      throw new BadRequestException({
        code: 'ACCESS_EXPIRED',
        message: 'Set a new access end date first.',
      });
    }

    // Do not restore workspace access if the parent organization membership is suspended/removed
    if ((membership as any).workspace?.organizationId) {
      const orgId = (membership as any).workspace.organizationId as string;
      const org = await (this.prisma as any).organization
        ?.findUnique?.({
          where: { id: orgId },
          select: {
            ownerId: true,
            status: true,
            members: { where: { userId: membership.userId }, select: { status: true } },
          },
        })
        ?.catch?.(() => null);
      const orgMemStatus = org?.members?.[0]?.status;
      if (org && (['SUSPENDED', 'DELETED'].includes(org.status) || (org.ownerId !== membership.userId && orgMemStatus && orgMemStatus !== 'ACTIVE'))) {
        throw new ForbiddenException({
          code: 'ORG_MEMBERSHIP_SUSPENDED',
          message: 'Restore this user inside the organization before reactivating their workspace membership.',
        });
      }
      if ((membership as any).suspensionReason === 'ORG_SUSPENDED' && org && org.ownerId !== membership.userId && !orgMemStatus) {
        throw new ForbiddenException({
          code: 'ORG_MEMBERSHIP_REMOVED',
          message: 'Organization membership was removed. Re-invite inside the organization first.',
        });
      }
    }

    // A suspended, deactivated or expired person holds no seat, so coming back always competes for one (PHX-015)
    const limit = await this.seatLimit(workspaceId);
    const reactivated = await this.prisma.$transaction(async (tx) => {
      await assertSeatAvailableTx(tx, { workspaceId, limit });
      const claimed = await tx.workspaceMembership.updateMany({
        where: { id: memberId, workspaceId, status: membership.status },
        data: {
          status: 'ACTIVE',
          suspendedAt: null,
          suspensionReason: null,
          deactivatedAt: null,
          removedAt: null,
          permissionRevision: { increment: 1 },
        },
      });
      if (claimed.count === 0) throw this.memberChanged();
      return tx.workspaceMembership.findUniqueOrThrow({ where: { id: memberId } });
    });

    if ((this.prisma as any).employee?.updateMany) {
      await this.prisma.employee.updateMany({
        where: { workspaceId, userId: membership.userId },
        data: { status: 'ACTIVE' },
      });
    }

    await this.authz.invalidateAndNotify?.(workspaceId, membership.userId, userId, 'PERMISSIONS_UPDATED', true);

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'membership.reactivated',
      resourceType: 'workspace_membership',
      resourceId: memberId,
      metadata: { targetUserId: membership.userId },
    });
    this.notify(
      'ACCESS_RESTORED',
      membership.userId,
      workspaceId,
      userId,
      'Workspace access restored',
      'Your access to this workspace is active again.',
    );

    return reactivated;
  }

  async deactivateMember(
    userId: string,
    workspaceId: string,
    memberId: string,
    dto?: RemoveOrDeactivateMemberDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_DEACTIVATE, {
      workspaceId,
    });

    const membership = await this.prisma.workspaceMembership.findUnique({
      where: { id: memberId },
      include: { workspace: true },
    });

    if (!membership || membership.workspaceId !== workspaceId) {
      throw new NotFoundException('Workspace member not found.');
    }

    if (membership.workspace.ownerId === membership.userId) {
      throw new ForbiddenException({
        code: 'CANNOT_DEACTIVATE_OWNER',
        message: 'The workspace owner cannot be deactivated.',
      });
    }
    await this.assertCanManageMember(userId, workspaceId, membership as any);
    if (['INVITED', 'DRAFT'].includes(membership.status)) {
      throw new BadRequestException({
        code: 'MEMBER_NOT_ACTIVE',
        message: 'Cancel the pending account instead.',
      });
    }

    // Archiving keeps department and project links so the person can be restored intact
    await this.reassignMemberWorkIfRequested(workspaceId, membership.userId, dto, false);

    let pendingSeatIds: string[] = [];
    const deactivated = await this.prisma.$transaction(async (tx) => {
      const p = tx as any;
      const updated = await tx.workspaceMembership.update({
        where: { id: memberId },
        data: {
          status: 'DEACTIVATED',
          deactivatedAt: new Date(),
          suspensionReason: dto?.reason || 'WORKSPACE_DEACTIVATED',
          permissionRevision: { increment: 1 },
        } as any,
      });

      await p.employee
        ?.updateMany?.({
          where: { workspaceId, userId: membership.userId },
          data: { status: 'DEACTIVATED' },
        })
        ?.catch?.(() => null);

      pendingSeatIds = await findPendingApprovalSeatIds(tx, workspaceId, membership.userId);
      if (this.outboxService && typeof p.outboxEvent?.create === 'function') {
        await this.outboxService.recordEvent(
          {
            eventType: 'permissions.changed',
            workspaceId,
            actorId: userId,
            resourceType: 'permissions',
            resourceId: membership.userId,
            resourceVersion: (updated as any)?.permissionRevision || 1,
            data: {
              workspaceId,
              recipientUserId: membership.userId,
              affectedUserId: membership.userId,
              reason: 'MEMBERSHIP_REVOKED',
            },
          },
          tx,
        );
      }
      return updated;
    });

    await finalizeLifecyclePostCommit({
      prisma: this.prisma,
      authz: this.authz,
      approvalEngine: this.approvalEngine,
      actorId: userId,
      targetUserId: membership.userId,
      workspaceIds: [workspaceId],
      pendingSeatIds,
      reason: 'MEMBERSHIP_REVOKED',
    });

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'membership.deactivated',
      resourceType: 'workspace_membership',
      resourceId: memberId,
      metadata: { targetUserId: membership.userId, reason: dto?.reason },
    });
    // Personal notice: delivered even though access is gone, never readable in the workspace inbox.
    await this.announceMemberChange('workspace.membership.changed', workspaceId, userId, membership.userId, {
      membership_status: 'archived',
    });

    return deactivated;
  }

  async removeMember(
    userId: string,
    workspaceId: string,
    memberId: string,
    dto?: RemoveOrDeactivateMemberDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_REMOVE, {
      workspaceId,
    });

    const membership = await this.prisma.workspaceMembership.findUnique({
      where: { id: memberId },
      include: { workspace: true },
    });

    if (!membership || membership.workspaceId !== workspaceId) {
      throw new NotFoundException('Workspace member not found.');
    }

    if (membership.workspace.ownerId === membership.userId) {
      throw new ForbiddenException({
        code: 'LAST_OWNER_REMOVAL_DENIED',
        message: 'The supreme workspace owner cannot be removed.',
      });
    }
    await this.assertCanManageMember(userId, workspaceId, membership as any);

    if (['INVITED', 'DRAFT'].includes(membership.status)) {
      await this.prisma.$transaction(async (tx) => {
        await tx.invitation.updateMany({
          where: { membershipId: memberId, status: { in: ['PENDING', 'SENT', 'DELIVERED', 'EXPIRED'] } },
          data: { status: 'REVOKED', revokedAt: new Date() },
        });
        await tx.employee.deleteMany({ where: { membershipId: memberId } });
        await tx.workspaceMembership.delete({ where: { id: memberId } });
      });
      await this.audit.logEvent({
        userId,
        workspaceId,
        action: 'account.pending_cancelled',
        resourceType: 'workspace_membership',
        resourceId: memberId,
      });
      return { message: 'Pending account cancelled. Its activation link no longer works.' };
    }

    if (dto?.reassignTasksToUserId && dto.unassignOpenTasks) {
      throw new BadRequestException({
        code: 'TASK_HANDOFF_CONFLICT',
        message: 'Choose either a person to receive open tasks or to unassign them, not both.',
      });
    }
    if (dto?.reassignTasksToUserId === membership.userId) {
      throw new BadRequestException({
        code: 'TASK_HANDOFF_INVALID',
        message: 'Open tasks cannot be handed to the person being removed.',
      });
    }
    await this.reassignMemberWorkIfRequested(workspaceId, membership.userId, dto, false, userId);

    // Transactional operational cleanup preserving historical tasks, attendance, comments, decisions, and membership anchor
    const cleanupMeta = await this.prisma.$transaction(async (tx) =>
      cleanupWorkspaceOperationalStateTx(tx, {
        workspaceId,
        targetUserId: membership.userId,
        actorId: userId,
        membershipId: memberId,
        reason: dto?.reason || 'WORKSPACE_REMOVED',
        outbox: this.outboxService,
        openTasks: dto?.unassignOpenTasks ? 'UNASSIGN' : 'KEEP',
      }),
    );

    await finalizeLifecyclePostCommit({
      prisma: this.prisma,
      authz: this.authz,
      approvalEngine: this.approvalEngine,
      actorId: userId,
      targetUserId: membership.userId,
      workspaceIds: [workspaceId],
      subordinateUserIds: cleanupMeta.subordinateUserIds,
      pendingSeatIds: cleanupMeta.pendingSeatIds,
      reason: 'MEMBERSHIP_REVOKED',
    });

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'membership.removed',
      resourceType: 'workspace_membership',
      resourceId: memberId,
      metadata: {
        targetUserId: membership.userId,
        reassignedTasksTo: dto?.reassignTasksToUserId,
        reassignedProjectsTo: dto?.reassignProjectsToUserId,
        unassignedOpenTasks: cleanupMeta.unassignedOpenTasks,
        releasedModuleSeats: cleanupMeta.releasedModuleSeats,
        reason: dto?.reason,
      },
    });

    this.notify(
      'ACCESS_REMOVED',
      membership.userId,
      workspaceId,
      userId,
      'Removed from workspace',
      'You no longer have access to this workspace. Your account and other workspaces are not affected.',
    );
    return { message: 'Member successfully removed from workspace. Historical records preserved.' };
  }

  private async reassignMemberWorkIfRequested(
    workspaceId: string,
    departingUserId: string,
    dto?: RemoveOrDeactivateMemberDto,
    unlinkMemberships = true,
    actorId?: string,
  ) {
    if (dto?.reassignTasksToUserId) {
      const target = await this.prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: dto.reassignTasksToUserId } },
      });
      if (!target || target.status !== 'ACTIVE') {
        throw new BadRequestException('Task reassignment recipient must be an active workspace member.');
      }
      if (target.taskAssignmentEligible === false) {
        throw new BadRequestException({
          code: 'TASK_HANDOFF_INELIGIBLE',
          message: 'That person cannot be assigned tasks in this workspace. Choose someone else.',
        });
      }

      const openAssignments = await this.prisma.taskAssignment.findMany({
        where: {
          workspaceId,
          userId: departingUserId,
          task: {
            deletedAt: null,
            status: { category: { notIn: ['DONE', 'CANCELLED'] } },
          },
        },
        select: { id: true, taskId: true },
      });

      for (const a of openAssignments) {
        const exists = await this.prisma.taskAssignment.findUnique({
          where: { taskId_userId: { taskId: a.taskId, userId: dto.reassignTasksToUserId } },
        });
        if (!exists) {
          await this.prisma.taskAssignment.create({
            data: {
              workspaceId,
              taskId: a.taskId,
              userId: dto.reassignTasksToUserId,
              assignedBy: actorId || departingUserId,
            },
          });
        }
        await this.prisma.taskAssignment.delete({ where: { id: a.id } });
      }
    }

    if (dto?.reassignProjectsToUserId) {
      const target = await this.prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: dto.reassignProjectsToUserId } },
      });
      if (!target || target.status !== 'ACTIVE') {
        throw new BadRequestException('Project ownership recipient must be an active workspace member.');
      }

      await this.prisma.project.updateMany({
        where: { workspaceId, ownerId: departingUserId, deletedAt: null },
        data: { ownerId: dto.reassignProjectsToUserId },
      });

      await (this.prisma as any).department
        ?.updateMany?.({
          where: { workspaceId, managerId: departingUserId, deletedAt: null },
          data: { managerId: dto.reassignProjectsToUserId },
        })
        ?.catch?.(() => null);
    }

    if (!unlinkMemberships) return;
    // Remove department & project memberships when removing a member
    await (this.prisma as any).departmentMember
      ?.deleteMany?.({
        where: {
          userId: departingUserId,
          department: { workspaceId },
        },
      })
      ?.catch?.(() => null);

    await (this.prisma as any).projectMember
      ?.deleteMany?.({
        where: {
          userId: departingUserId,
          project: { workspaceId },
        },
      })
      ?.catch?.(() => null);
  }

  /**
   * Computes an offboarding impact summary prior to suspending, deactivating, or removing a member.
   */
  async getMemberOffboardingImpact(userId: string, workspaceId: string, memberId: string) {
    await this.authz.assertPermission(userId, PermissionKey.EMPLOYEES_VIEW, { workspaceId });

    const membership = await this.prisma.workspaceMembership.findFirst({
      where: { id: memberId, workspaceId },
      include: {
        user: { select: { id: true, displayName: true, phoneNumber: true, email: true } },
        employee: { select: { id: true, employeeCode: true, fullName: true } },
      },
    });
    if (!membership) {
      throw new NotFoundException('Workspace member not found.');
    }

    const targetUid = membership.userId;
    const [
      openTasks,
      managedProjects,
      departmentsManaged,
      departmentMemberships,
      pendingApprovals,
      recurringTasks,
    ] = await Promise.all([
      this.prisma.taskAssignment
        .count({
          where: {
            workspaceId,
            userId: targetUid,
            task: { deletedAt: null, status: { category: { notIn: ['DONE', 'CANCELLED'] } } },
          },
        })
        .catch(() => 0),
      this.prisma.project
        .count({ where: { workspaceId, ownerId: targetUid, deletedAt: null } })
        .catch(() => 0),
      this.prisma.department
        .count({ where: { workspaceId, managerId: targetUid, deletedAt: null } })
        .catch(() => 0),
      this.prisma.departmentMember
        .count({ where: { userId: targetUid, department: { workspaceId, deletedAt: null } } })
        .catch(() => 0),
      this.prisma.approvalRequest
        .count({
          where: {
            workspaceId,
            status: 'PENDING',
            OR: [{ requestedById: targetUid }, { delegatedToUserId: targetUid }],
          },
        })
        .catch(() => 0),
      this.prisma.task
        .count({
          where: {
            workspaceId,
            recurrenceSeriesId: { not: null },
            deletedAt: null,
            assignments: { some: { userId: targetUid } },
          },
        })
        .catch(() => 0),
    ]);

    return {
      memberId,
      userId: targetUid,
      user: membership.user,
      employee: membership.employee,
      impact: {
        openTasks,
        managedProjects,
        departmentsManaged,
        departmentMemberships,
        pendingApprovals,
        recurringTasks,
      },
    };
  }

  /**
   * Configures per-member module access (e.g. Attendance ON + Reports OFF, or Tasks OFF).
   */
  async updateMemberModuleAccess(
    userId: string,
    workspaceId: string,
    memberId: string,
    dto: UpdateMemberModuleAccessDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.PERMISSIONS_MANAGE, { workspaceId });

    const membership = await this.prisma.workspaceMembership.findUnique({
      where: { id: memberId },
      include: { workspace: true },
    });

    if (!membership || membership.workspaceId !== workspaceId) {
      throw new NotFoundException('Workspace member not found.');
    }

    if (membership.workspace.ownerId === membership.userId) {
      throw new ForbiddenException({
        code: 'OWNER_MODULE_ACCESS_PROTECTED',
        message: 'Workspace owner retains access to all enabled workspace modules.',
      });
    }

    if (membership.userId === userId) {
      throw new ForbiddenException({
        code: 'CANNOT_MANAGE_SELF',
        message: 'You cannot change your own module access permissions.',
      });
    }

    await this.assertCanManageMember(userId, workspaceId, membership as any);

    const sanitized: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(dto.moduleAccess || {})) {
      if ((ALL_WORKSPACE_MODULES as string[]).includes(k)) {
        sanitized[k] = Boolean(v);
      }
    }

    const updated = await this.prisma.workspaceMembership.update({
      where: { id: memberId },
      data: { moduleAccess: JSON.stringify(sanitized) } as any,
    });

    await this.authz.invalidateAndNotify?.(workspaceId, membership.userId, userId, 'PERMISSIONS_UPDATED', true);

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'membership.module_access.updated',
      resourceType: 'workspace_membership',
      resourceId: memberId,
      newValues: { targetUserId: membership.userId, moduleAccess: sanitized },
    });
    const off = Object.entries(sanitized || {})
      .filter(([, v]) => v === false)
      .map(([k]) => k);
    await this.announceMemberChange('workspace.permission.changed', workspaceId, userId, membership.userId, {
      change_summary: off.length ? `Module access updated. Turned off: ${off.join(', ')}` : 'Module access updated',
    });

    return {
      ...updated,
      moduleAccess: sanitized,
    };
  }

  /**
   * Explicitly converts a Guest or Project Collaborator into a regular internal workspace member/employee.
   */
  async convertGuestToMember(
    userId: string,
    workspaceId: string,
    memberId: string,
    dto: ConvertGuestMemberDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_EDIT, { workspaceId });
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_MANAGE_ROLES, {
      workspaceId,
    });

    const membership = await this.prisma.workspaceMembership.findUnique({
      where: { id: memberId },
      include: { user: true, workspace: true },
    });
    if (!membership || membership.workspaceId !== workspaceId) {
      throw new NotFoundException('Workspace member not found.');
    }

    await this.assertCanManageMember(userId, workspaceId, membership as any);
    if (!SCOPED_MEMBER_TYPES.includes(membership.memberType)) {
      throw new BadRequestException({
        code: 'NOT_A_GUEST',
        message: 'Only guests and project collaborators can be converted to members.',
      });
    }
    // An active guest already holds a seat, so a conversion never adds one. Anyone else must first come back
    // through activation or reactivation, where identity and the seat are checked (PHX-015).
    if (membership.status !== 'ACTIVE') {
      throw new BadRequestException({
        code: 'MEMBER_NOT_ACTIVE',
        message: 'Only an active guest can be converted. Activate or reactivate this person first.',
      });
    }

    const targetRoleId =
      dto.roleId ||
      (await this.authz.getSystemRoleId(
        dto.memberType === 'MANAGER' ? SystemRoleKey.MANAGER : SystemRoleKey.MEMBER,
        'WORKSPACE',
      ));

    const targetRole = await (this.prisma as any).role?.findUnique?.({ where: { id: targetRoleId } });
    if (targetRole) {
      if (targetRole.workspaceId && targetRole.workspaceId !== workspaceId) {
        throw new BadRequestException({
          code: 'INVALID_WORKSPACE_REFERENCE',
          message: 'The selected role does not belong to this workspace.',
        });
      }
      if (targetRole.key === SystemRoleKey.OWNER) {
        throw new ForbiddenException({
          code: 'OWNER_ROLE_PROTECTED',
          message: 'Cannot convert a member directly into Workspace Owner.',
        });
      }
      const roleMappedType = memberTypeForRole(targetRole.key, targetRole.isSystemRole);
      if (isRestrictedMemberType(roleMappedType)) {
        throw new BadRequestException({
          code: 'INVALID_CONVERSION_ROLE',
          message: 'Converted members must receive an internal workspace role.',
        });
      }
    }
    const resolvedMemberType =
      dto.memberType ||
      (targetRole ? memberTypeForRole(targetRole.key, targetRole.isSystemRole) : null) ||
      'EMPLOYEE';

    await this.authz.validateDelegationCeiling(userId, targetRoleId, { workspaceId });

    const updated = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.workspaceMembership.updateMany({
        where: { id: memberId, workspaceId, status: 'ACTIVE', memberType: membership.memberType },
        data: { permissionRevision: { increment: 1 } },
      });
      if (claimed.count === 0) throw this.memberChanged();
      // Rights given to the guest one by one do not follow them into the new role
      await tx.memberPermissionOverride.deleteMany({ where: { membershipId: memberId } });
      const mem = await tx.workspaceMembership.update({
        where: { id: memberId },
        data: {
          roleId: targetRoleId,
          memberType: resolvedMemberType,
          accountType: null,
          departmentId: dto.departmentId ?? (membership as any).departmentId,
          designation: dto.designation ?? (membership as any).designation,
          expiresAt: null,
          scopedProjectIds: null,
          scopedTaskIds: null,
          guestPermissions: null,
          taskAssignmentEligible: true,
        } as any,
        include: { role: true },
      });

      if ((tx as any).employee?.upsert) {
        const existingEmp = await tx.employee.findUnique({
          where: { workspaceId_userId: { workspaceId, userId: membership.userId } },
        });
        const empCode =
          existingEmp?.employeeCode || `EMP-${Date.now().toString(36).toUpperCase().slice(-4)}`;
        await tx.employee.upsert({
          where: { workspaceId_userId: { workspaceId, userId: membership.userId } },
          create: {
            workspaceId,
            userId: membership.userId,
            membershipId: mem.id,
            employeeCode: empCode,
            fullName: membership.user?.displayName || 'Team Member',
            email: membership.user?.email,
            phoneNumber: membership.user?.phoneNumber,
            departmentId: dto.departmentId ?? (membership as any).departmentId,
            designation: dto.designation ?? (membership as any).designation,
            status: 'ACTIVE',
          },
          update: {
            membershipId: mem.id,
            status: 'ACTIVE',
            departmentId: dto.departmentId ?? existingEmp?.departmentId,
            designation: dto.designation ?? existingEmp?.designation,
          },
        });
      }

      if (dto.departmentId && (tx as any).departmentMember?.upsert) {
        await tx.departmentMember.upsert({
          where: { departmentId_userId: { departmentId: dto.departmentId, userId: membership.userId } },
          create: {
            departmentId: dto.departmentId,
            userId: membership.userId,
            departmentRole: dto.memberType === 'MANAGER' ? 'MANAGER' : 'MEMBER',
            addedBy: userId,
          },
          update: {},
        });
      }

      return mem;
    });

    await this.authz.invalidateAndNotify?.(workspaceId, membership.userId, userId, 'PERMISSIONS_UPDATED', true);

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'membership.guest_converted',
      resourceType: 'workspace_membership',
      resourceId: memberId,
      newValues: { roleId: targetRoleId, memberType: resolvedMemberType },
    });
    await this.announceMemberChange('workspace.membership.changed', workspaceId, userId, membership.userId, {
      membership_status: 'a full member',
    });

    return updated;
  }

  async bulkMemberAction(userId: string, workspaceId: string, dto: BulkMemberActionDto) {
    const workspace = await this.prisma.workspace.findUnique({ where: { id: workspaceId } });
    if (!workspace) throw new NotFoundException('Workspace not found.');

    if (dto.action === 'CHANGE_ROLE') {
      if (!dto.roleId) throw new BadRequestException('roleId is required for CHANGE_ROLE.');
      await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_MANAGE_ROLES, {
        workspaceId,
      });
      await this.authz.validateDelegationCeiling(userId, dto.roleId, { workspaceId });
    } else if (dto.action === 'SUSPEND' || dto.action === 'REACTIVATE') {
      await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_SUSPEND, {
        workspaceId,
      });
    } else if (dto.action === 'DEACTIVATE') {
      await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_DEACTIVATE, {
        workspaceId,
      });
    } else if (dto.action === 'CHANGE_DEPARTMENT') {
      await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_MEMBERS_EDIT, {
        workspaceId,
      });
    }

    // Every item goes through the single-member operation, so no safety rule can be skipped in bulk
    const failures: Array<{ memberId: string; message: string }> = [];
    let affectedCount = 0;
    for (const memberId of dto.memberIds) {
      try {
        if (dto.action === 'SUSPEND') await this.suspendMember(userId, workspaceId, memberId);
        else if (dto.action === 'REACTIVATE') await this.reactivateMember(userId, workspaceId, memberId);
        else if (dto.action === 'DEACTIVATE') await this.deactivateMember(userId, workspaceId, memberId);
        else if (dto.action === 'CHANGE_ROLE') {
          await this.updateMemberRole(userId, workspaceId, memberId, dto.roleId as string);
        } else if (dto.action === 'CHANGE_DEPARTMENT') {
          await this.updateMemberProfile(userId, workspaceId, memberId, {
            departmentId: dto.departmentId ?? null,
          });
        }
        affectedCount++;
      } catch (err) {
        const res = (err as { getResponse?: () => unknown }).getResponse?.() as { message?: string } | undefined;
        failures.push({
          memberId,
          message: typeof res?.message === 'string' ? res.message : 'Could not be updated.',
        });
      }
    }

    this.authz.invalidatePermissionCache?.(workspaceId);

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: `membership.bulk.${dto.action.toLowerCase()}`,
      resourceType: 'workspace_membership',
      metadata: { memberIds: dto.memberIds, affectedCount },
    });

    return { affectedCount, failures };
  }

  async getWorkspacePermissions(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });
    return this.authz.getUserEffectivePermissions(userId, { workspaceId });
  }

  async getWorkspacePermissionMatrix(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });
    return this.authz.resolveEffectivePermissionMatrix(userId, workspaceId);
  }

  async uploadBrandingLogo(
    userId: string,
    workspaceId: string,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_UPDATE, { workspaceId });
    if (!this.platformStorage) {
      throw new BadRequestException({ code: 'STORAGE_UNAVAILABLE', message: 'Storage service unavailable.' });
    }
    const inspected = inspectAndValidateUpload({
      originalFileName: file?.originalname || 'logo.png',
      mimeType: file?.mimetype,
      buffer: file?.buffer,
      maxBytes: 5 * 1024 * 1024,
      requireImage: true,
    });
    const uploaded = await this.platformStorage.uploadFile({
      workspaceId,
      ownerUserId: userId,
      entityType: 'WORKSPACE_LOGO',
      entityId: workspaceId,
      originalFileName: inspected.cleanFileName,
      mimeType: inspected.verifiedMimeType,
      buffer: inspected.buffer,
      isPrivate: true,
    });
    const logoUrl = `/api/v1/files/assets/${uploaded.assetId}/download?inline=1&workspaceId=${encodeURIComponent(workspaceId)}`;
    try {
      await this.updateWorkspace(userId, workspaceId, { logoUrl } as any);
    } catch (err) {
      await this.platformStorage
        .deleteObject({
          providerKey: uploaded.providerKey,
          storageKey: uploaded.storageKey,
          bucketName: uploaded.bucketName,
          assetId: uploaded.assetId,
        })
        .catch(() => undefined);
      throw err;
    }
    return {
      logoUrl,
      asset: uploaded,
    };
  }
}
