import { EntitlementsService } from '../../saas/core/entitlements.service';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, NotFoundException, Optional, forwardRef } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { ACCOUNT_PRESETS, AccessConfig, memberTypeForRole } from '../../people/people.constants';
import { RESTRICTED_MEMBER_TYPES } from '../../people/member-types';
import { AccountNoticeService } from '../../auth/services/account-notice.service';
import { assertInvitationRecipient } from '../../../common/utils/invitation-recipient.util';
import { SecurityEventType } from '../../auth/auth.constants';
import { SecurityEventService } from '../../auth/services/security-event.service';
import { WorkspaceAuthPolicyService } from '../../auth/services/workspace-auth-policy.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { PhoneService } from '../../auth/services/phone.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { IntellixService } from '../../auth/providers/intellix/intellix.service';
import { EmailService } from './email.service';
import { EmployeesService } from '../../hr/services/employees.service';
import {
  acquireHierarchyLock,
  assertValidReportingMutations,
  resolveAncestorChainUserIds,
} from '../../hr/hierarchy-graph.helper';
import { ProjectClientsService } from '../../clients/services/project-clients.service';
import { OutboxService } from '../../events/services/outbox.service';
import {
  assertSeatAvailableTx,
  isSerializationFailure,
  resolveWorkspaceSeatLimit,
  withSerializableRetry,
} from '../../workspaces/services/seat-capacity.helper';
import {
  CreateInvitationDto,
  BulkCreateInvitationsDto,
  CsvImportInvitationsDto,
  UpdateInvitationDto,
  ExtendInvitationDto,
  UpdateDeliveryStatusDto,
} from '../dto/invitation.dto';
import {
  PermissionKey,
  PermissionScope,
  SystemRoleKey,
} from '../../rbac/constants/permissions.constant';

const ACCEPTABLE_INVITATION_STATUSES = ['PENDING', 'SENT', 'DELIVERED'];

@Injectable()
export class InvitationsService {
  private readonly inviteRateMap = new Map<string, { count: number; resetAt: number }>();

  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly phoneService: PhoneService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional() private readonly intellixService?: IntellixService,
    @Optional() private readonly emailService?: EmailService,
    @Optional() private readonly employeesService?: EmployeesService,
    @Optional() private readonly configService?: ConfigService,
    @Optional()
    @Inject(forwardRef(() => ProjectClientsService))
    private readonly projectClientsService?: ProjectClientsService,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly signInPolicy?: WorkspaceAuthPolicyService,
    @Optional() private readonly securityEvents?: SecurityEventService,
    @Optional() private readonly notices?: AccountNoticeService,
  ) {}

  private isOfflineDev(err: unknown): boolean {
    return Boolean(
      this.devStore?.isDatabaseConnectionError(err) && this.devStore?.isDevModeActive(),
    );
  }

  private resolveDevRoleMeta(roleId: string, invitationType?: string) {
    const inferredKey = roleId.startsWith('dev_role_')
      ? roleId.replace(/^dev_role_/, '').toUpperCase()
      : (invitationType || 'MEMBER').toUpperCase();
    const labelMap: Record<string, string> = {
      OWNER: 'Owner',
      ADMIN: 'Admin',
      MANAGER: 'Manager',
      MEMBER: 'Member',
      PROJECT_COLLABORATOR: 'Project Collaborator',
      GUEST: 'Guest',
    };
    return {
      id: roleId,
      key: inferredKey,
      name: labelMap[inferredKey] || 'Member',
    };
  }

  private parseStringArray(raw?: string | null): string[] {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  /** Every referenced record must belong to this workspace; otherwise access could cross tenants. */
  async assertWorkspaceReferences(
    workspaceId: string,
    refs: {
      roleId?: string;
      departmentIds?: string[];
      projectIds?: string[];
      taskIds?: string[];
      memberUserIds?: string[];
    },
  ): Promise<void> {
    const unique = (ids?: string[]) => Array.from(new Set((ids || []).filter(Boolean)));
    const p = this.prisma as any;
    const check = async (
      model: string,
      ids: string[],
      where: Record<string, unknown>,
      label: string,
    ) => {
      if (ids.length === 0 || typeof p[model]?.count !== 'function') return;
      let found: number;
      try {
        found = await p[model].count({ where });
      } catch (err) {
        if (this.isOfflineDev(err)) return;
        throw err;
      }
      if (found !== undefined && found !== ids.length) {
        throw new BadRequestException({
          code: 'INVALID_WORKSPACE_REFERENCE',
          message: `One or more selected ${label} do not belong to this workspace.`,
        });
      }
    };
    const roles = unique(refs.roleId ? [refs.roleId] : []).filter(
      (id) => !id.startsWith('dev_role_'),
    );
    const depts = unique(refs.departmentIds);
    const projects = unique(refs.projectIds);
    const tasks = unique(refs.taskIds);
    const users = unique(refs.memberUserIds);
    await check(
      'role',
      roles,
      { id: { in: roles }, scope: 'WORKSPACE', OR: [{ workspaceId: null }, { workspaceId }] },
      'roles',
    );
    await check(
      'department',
      depts,
      { id: { in: depts }, workspaceId, deletedAt: null, status: 'ACTIVE' },
      'departments',
    );
    await check(
      'project',
      projects,
      { id: { in: projects }, workspaceId, deletedAt: null },
      'projects',
    );
    await check('task', tasks, { id: { in: tasks }, workspaceId, deletedAt: null }, 'tasks');
    await check(
      'workspaceMembership',
      users,
      {
        workspaceId,
        userId: { in: users },
        status: 'ACTIVE',
        memberType: { notIn: [...RESTRICTED_MEMBER_TYPES] },
      },
      'people',
    );
  }

  private async resolveRoleIdFromDto(dto: CreateInvitationDto): Promise<string> {
    if (dto.roleId) return dto.roleId;
    const type = (dto.invitationType || 'EMPLOYEE').toUpperCase();
    const roleMap: Record<string, SystemRoleKey> = {
      EMPLOYEE: SystemRoleKey.MEMBER,
      MANAGER: SystemRoleKey.MANAGER,
      ADMIN: SystemRoleKey.ADMIN,
      DEPARTMENT_MEMBER: SystemRoleKey.MEMBER,
      PROJECT_COLLABORATOR: SystemRoleKey.PROJECT_COLLABORATOR,
      GUEST: SystemRoleKey.GUEST,
    };
    const key = roleMap[type] || SystemRoleKey.MEMBER;
    try {
      return await this.authz.getSystemRoleId(key, 'WORKSPACE');
    } catch (err) {
      if (this.isOfflineDev(err)) {
        return `dev_role_${key.toLowerCase()}`;
      }
      try {
        // Fallback to MEMBER if seeded DB doesn't have PROJECT_COLLABORATOR yet
        return await this.authz.getSystemRoleId(SystemRoleKey.MEMBER, 'WORKSPACE');
      } catch (fallbackErr) {
        if (this.isOfflineDev(fallbackErr)) {
          return `dev_role_${key.toLowerCase()}`;
        }
        throw fallbackErr;
      }
    }
  }

  enforceInvitationRateLimit(actorId: string, scopeId: string) {
    const key = `${actorId}:${scopeId}`;
    const now = Date.now();
    const entry = this.inviteRateMap.get(key);
    if (!entry || entry.resetAt <= now) {
      this.inviteRateMap.set(key, { count: 1, resetAt: now + 60 * 60 * 1000 });
      return;
    }
    if (entry.count >= 100) {
      throw new HttpException(
        {
          code: 'INVITATION_RATE_LIMIT_EXCEEDED',
          message: 'Hourly invitation rate limit exceeded. Please try again later.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    entry.count += 1;
  }

  private getWebBaseUrl(): string {
    return (
      this.configService?.get<string>('intellix.appWebUrl') ||
      process.env.APP_WEB_URL ||
      'http://localhost:3000'
    ).replace(/\/$/, '');
  }

  buildAcceptUrl(rawToken: string, activation = false): string {
    const path = activation ? '/activate' : '/invitations/accept';
    return `${this.getWebBaseUrl()}${path}?token=${encodeURIComponent(rawToken)}`;
  }

  async dispatchChannels(params: {
    /** Owner-created account: the link opens the activation flow instead of invitation acceptance. */
    activation?: boolean;
    invitationId: string;
    rawToken: string;
    canonicalPhone: string | null;
    recipientEmail: string | null;
    workspaceName: string;
    workspaceLogoUrl?: string | null;
    inviterName: string;
    roleName: string;
    personalMessage?: string | null;
    expiresAt: Date;
    sendViaWhatsapp?: boolean;
    sendViaEmail?: boolean;
  }) {
    const acceptUrl = this.buildAcceptUrl(params.rawToken, params.activation);
    // The workspace's own WhatsApp number or SMTP server sends the invitation when it has one
    let routeWorkspaceId: string | null = null;
    try {
      const row = await this.prisma.invitation.findUnique({ where: { id: params.invitationId }, select: { workspaceId: true } });
      routeWorkspaceId = row?.workspaceId || null;
    } catch {
      // Offline development store or no row yet: the platform channel is used
      routeWorkspaceId = null;
    }
    const channels: string[] = ['LINK'];
    let whatsappResult: {
      success: boolean;
      status: string;
      providerMessageId?: string;
      errorMessage?: string;
    } | null = null;
    let emailResult: {
      success: boolean;
      status: string;
      providerMessageId?: string;
      errorMessage?: string;
    } | null = null;

    if (params.sendViaWhatsapp && params.canonicalPhone && this.intellixService) {
      channels.push('WHATSAPP');
      whatsappResult = await this.intellixService.sendWorkspaceInvitation(
        {
          recipientPhoneNumber: params.canonicalPhone,
          workspaceId: routeWorkspaceId,
          workspaceName: params.workspaceName,
          inviterName: params.inviterName,
          roleName: params.roleName,
          acceptUrl,
        },
        params.invitationId,
      );
    }

    if (params.sendViaEmail && params.recipientEmail && this.emailService) {
      channels.push('EMAIL');
      emailResult = await this.emailService.sendInvitationEmail({
        toEmail: params.recipientEmail,
        workspaceName: params.workspaceName,
        workspaceLogoUrl: params.workspaceLogoUrl,
        inviterName: params.inviterName,
        roleName: params.roleName,
        personalMessage: params.personalMessage,
        acceptUrl,
        expiresAt: params.expiresAt,
        workspaceId: routeWorkspaceId,
      });
    }

    const anySent = Boolean(whatsappResult?.success || emailResult?.success);
    const anyFailed = Boolean(
      (whatsappResult && !whatsappResult.success) || (emailResult && !emailResult.success),
    );
    const deliveryErrors = [whatsappResult?.errorMessage, emailResult?.errorMessage].filter(
      Boolean,
    );
    const providerMessageId =
      whatsappResult?.providerMessageId || emailResult?.providerMessageId || null;

    let status = 'PENDING';
    let deliveryStatus = 'PENDING';
    if (anySent) {
      status = 'SENT';
      deliveryStatus = 'SENT';
    } else if (anyFailed && !params.sendViaWhatsapp && !params.sendViaEmail) {
      status = 'PENDING';
    } else if (anyFailed) {
      deliveryStatus = 'FAILED';
      // The link itself still works, so a failed message must never make the invitation unacceptable
      status = 'PENDING';
    }

    return {
      acceptUrl,
      channels: channels.join(','),
      status,
      deliveryStatus,
      deliveryError: deliveryErrors.length > 0 ? deliveryErrors.join(' | ') : null,
      providerMessageId,
      whatsappResult,
      emailResult,
    };
  }

  /**
   * Creates an invitation via WhatsApp, Email, or Shareable Link.
   */
  async createInvitation(
    userId: string,
    dto: CreateInvitationDto,
    access?: { accessConfig?: AccessConfig; accessExpiresAt?: Date | null },
  ) {
    if (!dto.organizationId && !dto.workspaceId) {
      throw new BadRequestException('Either organizationId or workspaceId must be specified.');
    }

    if (dto.organizationId && dto.workspaceId) {
      throw new BadRequestException(
        'Cannot invite to both organization and workspace simultaneously.',
      );
    }

    if (
      !dto.recipientPhoneNumber &&
      !dto.recipientEmail &&
      !dto.allowLinkOnly &&
      !dto.isReusableLink
    ) {
      throw new BadRequestException(
        'Provide either a WhatsApp mobile number, an email address, or enable link-only invitation.',
      );
    }

    const invitationType = (dto.invitationType || 'EMPLOYEE').toUpperCase();

    // Handle External Client delegation via strictly isolated Client Portal module
    if (invitationType === 'EXTERNAL_CLIENT') {
      if (!dto.workspaceId) {
        throw new BadRequestException('External clients must be invited to a workspace project.');
      }
      if (!this.projectClientsService) {
        throw new BadRequestException('Client invitation subsystem is unavailable.');
      }
      let wsCheck: any = null;
      try {
        wsCheck = await this.prisma.workspace?.findUnique?.({
          where: { id: dto.workspaceId },
          select: { id: true, name: true, type: true },
        });
      } catch (err) {
        if (!this.isOfflineDev(err)) throw err;
      }
      if (!wsCheck && this.devStore?.isDevModeActive()) {
        wsCheck = this.devStore.workspaces.get(dto.workspaceId) || null;
      }
      if ((wsCheck as any)?.type === 'PERSONAL' || (wsCheck as any)?.workspaceType === 'PERSONAL') {
        throw new BadRequestException({
          code: 'CANNOT_INVITE_TO_PERSONAL_WORKSPACE',
          message:
            'Personal workspaces are private. Create a Team or Business workspace to collaborate with clients.',
        });
      }

      const targetProjectIds = dto.projectIds || [];
      if (targetProjectIds.length === 0) {
        throw new BadRequestException(
          'Select at least one authorized project for the External Client.',
        );
      }

      const results: any[] = [];
      let createdClientId = dto.clientId || null;

      for (let i = 0; i < targetProjectIds.length; i++) {
        const pid = targetProjectIds[i];
        if (createdClientId) {
          const attached = await this.projectClientsService.attachExistingClient(userId, pid, {
            clientId: createdClientId,
            projectRole: (dto.clientRole as any) || 'EXTERNAL_CLIENT',
            permissions: dto.clientPermissions as any,
            personalMessage: dto.personalMessage,
            sendViaWhatsapp: dto.sendViaWhatsapp,
            sendViaEmail: dto.sendViaEmail,
          });
          results.push(attached);
        } else {
          const invited = await this.projectClientsService.inviteNewClient(userId, pid, {
            name: dto.clientName || dto.companyName || dto.fullName || 'External Client',
            companyName: dto.companyName,
            contactPerson: dto.fullName,
            designation: dto.designation,
            email: dto.recipientEmail,
            phoneNumber: dto.recipientPhoneNumber,
            projectRole: (dto.clientRole as any) || 'EXTERNAL_CLIENT',
            permissions: dto.clientPermissions as any,
            personalMessage: dto.personalMessage,
            sendViaWhatsapp: dto.sendViaWhatsapp,
            sendViaEmail: dto.sendViaEmail,
          });
          createdClientId = (invited as any)?.projectClient?.clientId || createdClientId;
          results.push(invited);
        }
      }

      const primary = results[0] || {};
      const invObj = primary.invitation || primary;
      return {
        isClientInvitation: true,
        invitation: invObj?.invitation || invObj,
        shareToken: invObj?.shareToken || '',
        inviteUrl: invObj?.inviteUrl || invObj?.acceptUrl || '',
        clientResults: results,
        automatedDeliveryStatus: invObj?.automatedDeliveryStatus || 'LINK_READY',
        deliveryNote:
          invObj?.deliveryNote ||
          'External client invitation created. Client will access authorized projects via Client Portal without creating an employee profile.',
      };
    }

    let prefetchedWs: any = null;
    if (dto.workspaceId) {
      try {
        prefetchedWs = await this.prisma.workspace?.findUnique?.({
          where: { id: dto.workspaceId },
          select: { id: true, name: true, logoUrl: true, type: true } as any,
        });
      } catch (err) {
        if (!this.isOfflineDev(err)) throw err;
      }
      if (!prefetchedWs && this.devStore?.isDevModeActive()) {
        prefetchedWs = this.devStore.workspaces.get(dto.workspaceId) || null;
      }
      if (
        (prefetchedWs as any)?.type === 'PERSONAL' ||
        (prefetchedWs as any)?.workspaceType === 'PERSONAL'
      ) {
        throw new BadRequestException({
          code: 'CANNOT_INVITE_TO_PERSONAL_WORKSPACE',
          message:
            'Personal workspaces are strictly private. Create a Team or Business workspace to collaborate.',
        });
      }
    }

    const effectiveRoleId = await this.resolveRoleIdFromDto(dto);
    this.enforceInvitationRateLimit(userId, dto.workspaceId || dto.organizationId || 'global');

    const canonicalPhone = dto.recipientPhoneNumber?.trim()
      ? this.phoneService.normalizeToE164(dto.recipientPhoneNumber.trim())
      : null;
    const normalizedEmail = dto.recipientEmail?.trim()
      ? dto.recipientEmail.trim().toLowerCase()
      : null;

    let scopeName = 'Workspace';
    let scopeLogo: string | null = null;

    const allDeptIds = Array.from(
      new Set([...(dto.departmentIds || []), ...(dto.departmentId ? [dto.departmentId] : [])]),
    );
    const allProjectIds = Array.from(new Set(dto.projectIds || []));

    if (dto.organizationId) {
      await this.authz.assertPermission(userId, PermissionKey.INVITATION_CREATE, {
        organizationId: dto.organizationId,
      });
      await this.authz.validateDelegationCeiling(userId, effectiveRoleId, {
        organizationId: dto.organizationId,
      });

      const org = await this.prisma.organization?.findUnique?.({
        where: { id: dto.organizationId },
        select: { name: true, logoUrl: true },
      });
      if (org) {
        scopeName = org.name;
        scopeLogo = org.logoUrl;
      }

      if (canonicalPhone || normalizedEmail) {
        // Email-only invitations are checked too, not just phone ones (P0-4)
        const existingMember = await this.prisma.organizationMembership.findFirst({
          where: {
            organizationId: dto.organizationId,
            status: 'ACTIVE',
            user: {
              OR: [
                ...(canonicalPhone ? [{ phoneNumber: canonicalPhone }] : []),
                ...(normalizedEmail ? [{ email: normalizedEmail }] : []),
              ],
            },
          },
        });
        if (existingMember) {
          throw new BadRequestException({
            code: 'ALREADY_ORGANIZATION_MEMBER',
            message: 'A person with this contact is already an active member of this organization.',
          });
        }
      }
    } else if (dto.workspaceId) {
      const ws = prefetchedWs;

      await this.authz.assertPermission(userId, PermissionKey.INVITATION_CREATE, {
        workspaceId: dto.workspaceId,
      });
      await this.assertWorkspaceReferences(dto.workspaceId, {
        roleId: effectiveRoleId,
        departmentIds: allDeptIds,
        projectIds: allProjectIds,
        taskIds: dto.scopedTaskIds,
        memberUserIds: dto.reportingManagerId ? [dto.reportingManagerId] : [],
      });
      await this.authz.validateDelegationCeiling(userId, effectiveRoleId, {
        workspaceId: dto.workspaceId,
      });

      if (dto.isReusableLink) {
        let targetRole: any = null;
        try {
          targetRole = await this.prisma.role.findUnique({ where: { id: effectiveRoleId } });
        } catch (err) {
          if (!this.isOfflineDev(err)) throw err;
        }
        if (!targetRole && this.devStore?.isDevModeActive()) {
          targetRole = this.resolveDevRoleMeta(effectiveRoleId, invitationType);
        }
        if (targetRole && ['OWNER', 'ADMIN'].includes(targetRole.key)) {
          throw new ForbiddenException({
            code: 'REUSABLE_LINK_PRIVILEGED_ROLE_FORBIDDEN',
            message: 'Public or reusable invitation links cannot grant Owner or Admin privileges.',
          });
        }
      }

      if (dto.customPermissions && dto.customPermissions.length > 0) {
        const allows = dto.customPermissions
          .filter((p) => p.effect === 'ALLOW')
          .map((p) => ({
            key: p.permissionKey,
            scope: (p.scope as PermissionScope) || PermissionScope.ALL,
            granted: true,
          }));
        await this.authz.assertCanDelegatePermissions(userId, dto.workspaceId, allows);
      }

      if (ws) {
        scopeName = (ws as any).name || scopeName;
        scopeLogo = (ws as any).logoUrl ?? scopeLogo;
      }

      if (canonicalPhone || normalizedEmail) {
        let existingMember: any = null;
        let usedDevMembers = false;
        try {
          existingMember = await this.prisma.workspaceMembership.findFirst({
            where: {
              workspaceId: dto.workspaceId,
              status: 'ACTIVE',
              user: {
                OR: [
                  ...(canonicalPhone ? [{ phoneNumber: canonicalPhone }] : []),
                  ...(normalizedEmail ? [{ email: normalizedEmail }] : []),
                ],
              },
            },
          });
        } catch (err) {
          if (!this.isOfflineDev(err)) throw err;
          usedDevMembers = true;
          const members = this.devStore?.getWorkspaceMembers(dto.workspaceId) || [];
          existingMember =
            members.find(
              (m) =>
                m.status === 'ACTIVE' &&
                ((canonicalPhone && m.user?.phoneNumber === canonicalPhone) ||
                  (normalizedEmail && m.user?.email?.toLowerCase() === normalizedEmail)),
            ) || null;
        }
        if (existingMember) {
          // If inviting an active member specifically into departments or projects, add those directly
          if (
            dto.assignDirectlyIfExisting !== false &&
            (allDeptIds.length > 0 || allProjectIds.length > 0)
          ) {
            if (allDeptIds.length > 0) {
              await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_MANAGE_MEMBERS, {
                workspaceId: dto.workspaceId,
              });
            }
            if (allProjectIds.length > 0) {
              await this.authz.assertPermission(userId, PermissionKey.PROJECT_MANAGE_MEMBERS, {
                workspaceId: dto.workspaceId,
              });
            }

            if (!usedDevMembers) {
              await this.prisma.$transaction(async (tx) => {
                for (const deptId of allDeptIds) {
                  if ((tx as any).departmentMember?.upsert) {
                    await tx.departmentMember.upsert({
                      where: {
                        departmentId_userId: {
                          departmentId: deptId,
                          userId: existingMember.userId,
                        },
                      },
                      create: {
                        departmentId: deptId,
                        userId: existingMember.userId,
                        departmentRole: dto.departmentRole || 'MEMBER',
                        addedBy: userId,
                      },
                      update: {
                        departmentRole: dto.departmentRole || 'MEMBER',
                      },
                    });
                  }
                }

                for (const projId of allProjectIds) {
                  if ((tx as any).projectMember?.upsert) {
                    await (tx as any).projectMember.upsert({
                      where: {
                        projectId_userId: { projectId: projId, userId: existingMember.userId },
                      },
                      create: {
                        workspaceId: dto.workspaceId!,
                        projectId: projId,
                        userId: existingMember.userId,
                        role: dto.projectRole || 'MEMBER',
                        addedBy: userId,
                      },
                      update: {
                        role: dto.projectRole || 'MEMBER',
                      },
                    });
                  }
                }
              });
            }

            return {
              directAssignment: true,
              memberUserId: existingMember.userId,
              assignedDepartments: allDeptIds,
              assignedProjects: allProjectIds,
              message:
                'This person is already an active workspace member and was added directly to the selected departments/projects.',
              invitation: null,
              shareToken: '',
              inviteUrl: '',
              automatedDeliveryStatus: 'DIRECT_ADDED',
              deliveryNote: 'Existing workspace member assigned directly.',
            };
          }

          throw new BadRequestException(
            'User with this contact is already an active member of this workspace.',
          );
        }
      }

      // Enforce subscription seat capacity for internal memberships when configured
      if ((this.prisma as any).workspaceSubscription?.findUnique) {
        const sub = await this.prisma.workspaceSubscription
          .findUnique({ where: { workspaceId: dto.workspaceId } })
          .catch(() => null);
        if (sub) {
          const activeCount = await this.prisma.workspaceMembership
            .count({
              where: { workspaceId: dto.workspaceId, status: { in: ['ACTIVE', 'INVITED'] } },
            })
            .catch(() => 0);
          // Plan terms and purchased seats are the authority; the column is a mirror for older readers
          const ent = await this.entitlements?.forWorkspace(dto.workspaceId);
          const seatLimit = ent ? (ent.limits.seats ?? Number.MAX_SAFE_INTEGER) : sub.memberLimit;
          if (activeCount >= seatLimit) {
            throw new BadRequestException({
              code: 'SUBSCRIPTION_SEAT_LIMIT_REACHED',
              message: `This workspace allows ${seatLimit} members. Add member slots in Billing & Plan before inviting more people.`,
            });
          }
        }
      }
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    // Invalidate prior pending invitations for the same recipient in this scope
    if (!dto.isReusableLink && (canonicalPhone || normalizedEmail)) {
      try {
        await this.prisma.invitation.updateMany({
          where: {
            organizationId: dto.organizationId || null,
            workspaceId: dto.workspaceId || null,
            status: { in: ACCEPTABLE_INVITATION_STATUSES },
            OR: [
              ...(canonicalPhone ? [{ recipientPhoneNumber: canonicalPhone }] : []),
              ...(normalizedEmail ? [{ recipientEmail: normalizedEmail }] : []),
            ],
          },
          data: {
            status: 'REVOKED',
            revokedAt: new Date(),
          },
        });
      } catch (err) {
        if (!this.isOfflineDev(err)) throw err;
        for (const inv of this.devStore!.invitations.values()) {
          if (
            (inv.organizationId || null) === (dto.organizationId || null) &&
            (inv.workspaceId || null) === (dto.workspaceId || null) &&
            ACCEPTABLE_INVITATION_STATUSES.includes(inv.status) &&
            ((canonicalPhone && inv.recipientPhoneNumber === canonicalPhone) ||
              (normalizedEmail && inv.recipientEmail === normalizedEmail))
          ) {
            inv.status = 'REVOKED';
            inv.revokedAt = new Date();
          }
        }
      }
    }

    const policyDays = dto.workspaceId
      ? (await this.signInPolicy?.get(dto.workspaceId))?.invitationExpiryDays
      : null;
    const policyLimit = policyDays ? new Date(Date.now() + policyDays * 86_400_000) : null;
    const requestedExpiry = dto.expiresAt
      ? new Date(dto.expiresAt)
      : policyLimit || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const expiresAt = policyLimit && requestedExpiry > policyLimit ? policyLimit : requestedExpiry;
    if (expiresAt <= new Date()) {
      throw new BadRequestException('Invitation expiration date must be in the future.');
    }

    let role: any = null;
    try {
      role = await this.prisma.role.findUnique({
        where: { id: effectiveRoleId },
        select: { id: true, name: true, key: true },
      });
    } catch (err) {
      if (!this.isOfflineDev(err)) throw err;
    }
    if (!role && this.devStore?.isDevModeActive()) {
      role = this.resolveDevRoleMeta(effectiveRoleId, invitationType);
    }

    let inviter: any = null;
    try {
      inviter = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, displayName: true, avatarUrl: true, phoneNumber: true },
      });
    } catch (err) {
      if (!this.isOfflineDev(err)) throw err;
    }
    if (!inviter && this.devStore?.isDevModeActive()) {
      const devWs = dto.workspaceId ? this.devStore.workspaces.get(dto.workspaceId) : null;
      const devMember = dto.workspaceId
        ? this.devStore.getWorkspaceMembers(dto.workspaceId).find((m) => m.userId === userId)
        : null;
      inviter = {
        id: userId,
        displayName:
          devMember?.user?.displayName ||
          (devWs?.ownerId === userId ? 'Workspace Admin' : 'Team Member'),
        avatarUrl: null,
        phoneNumber: devMember?.user?.phoneNumber || null,
      };
    }

    let invitation: any = null;
    let offlineCreated = false;
    const invitationData = {
      organizationId: dto.organizationId || null,
      workspaceId: dto.workspaceId || null,
      recipientPhoneNumber: canonicalPhone,
      recipientEmail: normalizedEmail,
      fullName: dto.fullName?.trim() || null,
      invitationType,
      roleId: effectiveRoleId,
      departmentId: allDeptIds[0] || null,
      departmentIds: allDeptIds.length > 0 ? JSON.stringify(allDeptIds) : null,
      departmentRole: dto.departmentRole || 'MEMBER',
      projectIds: allProjectIds.length > 0 ? JSON.stringify(allProjectIds) : null,
      projectRole: dto.projectRole || 'MEMBER',
      moduleAccess: dto.moduleAccess ? JSON.stringify(dto.moduleAccess) : null,
      scopedTaskIds: dto.scopedTaskIds?.length ? JSON.stringify(dto.scopedTaskIds) : null,
      guestPermissions: dto.guestPermissions ? JSON.stringify(dto.guestPermissions) : null,
      taskAssignmentEligible: dto.taskAssignmentEligible ?? invitationType !== 'GUEST',
      isReusableLink: Boolean(dto.isReusableLink),
      maxUses: dto.isReusableLink ? dto.maxUses || 25 : null,
      designation: dto.designation?.trim() || null,
      reportingManagerId: dto.reportingManagerId || null,
      joiningDate: dto.joiningDate ? new Date(dto.joiningDate) : null,
      employmentType: dto.employmentType || 'FULL_TIME',
      accessExpiresAt: access?.accessExpiresAt || null,
      accessConfig: access?.accessConfig ? JSON.stringify(access.accessConfig) : null,
      customPermissions: dto.customPermissions ? JSON.stringify(dto.customPermissions) : null,
      personalMessage: dto.personalMessage?.trim() || null,
      tokenHash,
      invitedBy: userId,
      status: 'PENDING',
      deliveryChannels: 'LINK',
      deliveryStatus: 'PENDING',
      deliveryError: null as string | null,
      providerMessageId: null as string | null,
      expiresAt,
    };

    try {
      invitation = await this.prisma.invitation.create({
        data: {
          organizationId: dto.organizationId,
          workspaceId: dto.workspaceId,
          recipientPhoneNumber: canonicalPhone,
          recipientEmail: normalizedEmail,
          fullName: dto.fullName?.trim(),
          invitationType,
          roleId: effectiveRoleId,
          departmentId: allDeptIds[0] || null,
          departmentIds: allDeptIds.length > 0 ? JSON.stringify(allDeptIds) : null,
          departmentRole: dto.departmentRole || 'MEMBER',
          projectIds: allProjectIds.length > 0 ? JSON.stringify(allProjectIds) : null,
          projectRole: dto.projectRole || 'MEMBER',
          moduleAccess: dto.moduleAccess ? JSON.stringify(dto.moduleAccess) : null,
          scopedTaskIds: dto.scopedTaskIds?.length ? JSON.stringify(dto.scopedTaskIds) : null,
          guestPermissions: dto.guestPermissions ? JSON.stringify(dto.guestPermissions) : null,
          taskAssignmentEligible: dto.taskAssignmentEligible ?? invitationType !== 'GUEST',
          isReusableLink: Boolean(dto.isReusableLink),
          maxUses: dto.isReusableLink ? dto.maxUses || 25 : null,
          designation: dto.designation?.trim(),
          reportingManagerId: dto.reportingManagerId,
          joiningDate: dto.joiningDate ? new Date(dto.joiningDate) : null,
          employmentType: dto.employmentType || 'FULL_TIME',
          accessExpiresAt: access?.accessExpiresAt || null,
          accessConfig: access?.accessConfig ? JSON.stringify(access.accessConfig) : null,
          customPermissions: dto.customPermissions ? JSON.stringify(dto.customPermissions) : null,
          personalMessage: dto.personalMessage?.trim(),
          tokenHash,
          invitedBy: userId,
          status: 'PENDING',
          expiresAt,
        } as any,
        include: {
          role: { select: { id: true, name: true, key: true } },
          organization: { select: { id: true, name: true } },
          workspace: { select: { id: true, name: true } },
        },
      });
    } catch (err) {
      if (!this.isOfflineDev(err)) throw err;
      offlineCreated = true;
      const now = new Date();
      invitation = {
        id: `dev_inv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        ...invitationData,
        role: role || this.resolveDevRoleMeta(effectiveRoleId, invitationType),
        organization: null,
        workspace: prefetchedWs
          ? {
              id: prefetchedWs.id,
              name: prefetchedWs.name,
              slug: prefetchedWs.slug,
              logoUrl: prefetchedWs.logoUrl ?? null,
              brandColor: prefetchedWs.brandColor ?? null,
              icon: prefetchedWs.icon ?? null,
              color: prefetchedWs.color ?? null,
            }
          : null,
        inviter,
        createdAt: now,
        updatedAt: now,
      };
      this.devStore!.invitations.set(invitation.id, invitation);
    }

    const dispatch = await this.dispatchChannels({
      invitationId: invitation.id,
      rawToken,
      canonicalPhone,
      recipientEmail: normalizedEmail,
      workspaceName: invitation.workspace?.name || invitation.organization?.name || scopeName,
      workspaceLogoUrl: scopeLogo,
      inviterName: inviter?.displayName || 'Workspace Admin',
      roleName: invitation.role?.name || role?.name || 'Member',
      personalMessage: dto.personalMessage,
      expiresAt,
      sendViaWhatsapp: dto.sendViaWhatsapp,
      sendViaEmail: dto.sendViaEmail,
    });

    if (
      dispatch.channels !== 'LINK' ||
      dispatch.status !== 'PENDING' ||
      dispatch.deliveryStatus !== 'PENDING'
    ) {
      const deliveryPatch = {
        deliveryChannels: dispatch.channels,
        deliveryStatus: dispatch.deliveryStatus,
        deliveryError: dispatch.deliveryError,
        providerMessageId: dispatch.providerMessageId,
        status: dispatch.status,
        lastSentAt: dispatch.deliveryStatus === 'SENT' ? new Date() : null,
        failedAt: dispatch.deliveryStatus === 'FAILED' ? new Date() : null,
      };
      if (offlineCreated) {
        Object.assign(invitation, deliveryPatch);
      } else {
        await this.prisma.invitation
          .update({
            where: { id: invitation.id },
            data: deliveryPatch,
          })
          .catch((err) => {
            if (!this.isOfflineDev(err)) throw err;
          });
      }
    }

    if (dto.workspaceId && (dto as any).activationMethod !== 'DIRECT') {
      await this.announceInvited(userId, {
        id: invitation.id,
        workspaceId: dto.workspaceId,
        fullName: invitation.fullName,
        roleName: invitation.role?.name || role?.name || null,
        inviterName: inviter?.displayName || null,
      });
    }

    try {
      await this.audit.logEvent({
        userId,
        organizationId: dto.organizationId,
        workspaceId: dto.workspaceId,
        action: 'invitation.created',
        resourceType: 'invitation',
        resourceId: invitation.id,
        metadata: {
          recipientPhone: canonicalPhone ? this.phoneService.maskPhoneNumber(canonicalPhone) : null,
          recipientEmail: normalizedEmail,
          roleId: effectiveRoleId,
          invitationType,
          channels: dispatch.channels,
          deliveryStatus: dispatch.deliveryStatus,
          expiresAt: expiresAt.toISOString(),
        },
      });
    } catch (err) {
      if (!this.isOfflineDev(err)) throw err;
    }

    return {
      invitation: {
        id: invitation.id,
        organizationId: invitation.organizationId,
        workspaceId: invitation.workspaceId,
        invitationType: (invitation as any).invitationType || invitationType,
        fullName: invitation.fullName,
        recipientPhoneNumber: canonicalPhone
          ? this.phoneService.maskPhoneNumber(canonicalPhone)
          : null,
        recipientEmail: normalizedEmail,
        role: invitation.role,
        organization: invitation.organization,
        workspace: invitation.workspace,
        expiresAt: invitation.expiresAt,
        isReusableLink: Boolean((invitation as any).isReusableLink),
        maxUses: (invitation as any).maxUses ?? null,
        status: dispatch.status,
        deliveryStatus: dispatch.deliveryStatus,
        deliveryError: dispatch.deliveryError,
        deliveryChannels: dispatch.channels,
      },
      shareToken: rawToken,
      inviteUrl: dispatch.acceptUrl,
      automatedDeliveryStatus: dispatch.whatsappResult?.success ? 'SENT' : 'BLOCKED',
      deliveryNote:
        dispatch.deliveryError ||
        (dispatch.deliveryStatus === 'SENT'
          ? 'Invitation dispatched successfully.'
          : 'Share the secure invitation link directly with the invitee.'),
    };
  }

  /**
   * Bulk create invitations.
   */
  async bulkCreateInvitations(userId: string, workspaceId: string, dto: BulkCreateInvitationsDto) {
    const results: Array<{ index: number; success: boolean; data?: unknown; error?: string }> = [];
    for (let i = 0; i < dto.invitations.length; i++) {
      try {
        const res = await this.createInvitation(userId, {
          ...dto.invitations[i],
          workspaceId,
          organizationId: undefined,
        });
        results.push({ index: i, success: true, data: res });
      } catch (err) {
        results.push({ index: i, success: false, error: (err as Error).message });
      }
    }
    return {
      total: dto.invitations.length,
      succeeded: results.filter((r) => r.success).length,
      failed: results.filter((r) => !r.success).length,
      results,
    };
  }

  /**
   * Bulk import invitations from CSV text.
   */
  async importCsvInvitations(userId: string, workspaceId: string, dto: CsvImportInvitationsDto) {
    await this.authz.assertPermission(userId, PermissionKey.INVITATION_IMPORT, { workspaceId });

    const lines = dto.csvContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) {
      throw new BadRequestException('CSV must contain a header row and at least one data row.');
    }

    const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
    const idx = (name: string) => headers.findIndex((h) => h === name || h.includes(name));

    const nameCol = idx('name');
    const emailCol = idx('email');
    const phoneCol = idx('phone');
    const roleCol = idx('role');
    const deptCol = idx('department');
    const desigCol = idx('designation');
    const typeCol = idx('employment');

    const roles = await this.prisma.role.findMany({
      where: { scope: 'WORKSPACE', OR: [{ workspaceId: null }, { workspaceId }] },
    });
    const memberRole = roles.find((r) => r.key === 'MEMBER');
    const fallbackRoleId = dto.defaultRoleId || memberRole?.id;
    if (!fallbackRoleId) {
      throw new BadRequestException('A defaultRoleId is required when roles are omitted.');
    }

    const invitations: CreateInvitationDto[] = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map((c) => c.trim());
      const rawRole = roleCol >= 0 ? cols[roleCol] : '';
      const matchedRole = rawRole
        ? roles.find(
            (r) =>
              r.id === rawRole ||
              r.key.toLowerCase() === rawRole.toLowerCase() ||
              r.name.toLowerCase() === rawRole.toLowerCase(),
          )
        : null;

      invitations.push({
        workspaceId,
        fullName: nameCol >= 0 ? cols[nameCol] || undefined : undefined,
        recipientEmail: emailCol >= 0 ? cols[emailCol] || undefined : undefined,
        recipientPhoneNumber: phoneCol >= 0 ? cols[phoneCol] || undefined : undefined,
        roleId: matchedRole?.id || fallbackRoleId,
        departmentId: deptCol >= 0 && cols[deptCol] ? cols[deptCol] : undefined,
        designation: desigCol >= 0 ? cols[desigCol] || undefined : undefined,
        employmentType: typeCol >= 0 ? cols[typeCol] || undefined : undefined,
        sendViaWhatsapp: dto.sendViaWhatsapp,
        sendViaEmail: dto.sendViaEmail,
      });
    }

    return this.bulkCreateInvitations(userId, workspaceId, { invitations });
  }

  /**
   * Lists invitations for a given organization or workspace.
   */
  async listInvitationsForScope(
    userId: string,
    context: { organizationId?: string; workspaceId?: string },
    statusFilter?: string,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.INVITATION_READ, context);

    try {
      // Auto-mark expired invitations
      await this.prisma.invitation.updateMany?.({
        where: {
          organizationId: context.organizationId || null,
          workspaceId: context.workspaceId || null,
          status: { in: ACCEPTABLE_INVITATION_STATUSES },
          expiresAt: { lte: new Date() },
        },
        data: { status: 'EXPIRED' },
      });

      const where: any = {
        organizationId: context.organizationId || null,
        workspaceId: context.workspaceId || null,
      };
      if (statusFilter && statusFilter !== 'ALL') {
        where.status = statusFilter;
      }

      return await this.prisma.invitation.findMany({
        where,
        include: {
          role: { select: { id: true, name: true, key: true } },
          inviter: { select: { id: true, displayName: true, phoneNumber: true } },
        },
        orderBy: [{ createdAt: 'desc' }],
      });
    } catch (err) {
      if (!this.isOfflineDev(err)) throw err;
      const now = new Date();
      return Array.from(this.devStore!.invitations.values())
        .filter((inv) => {
          if ((inv.organizationId || null) !== (context.organizationId || null)) return false;
          if ((inv.workspaceId || null) !== (context.workspaceId || null)) return false;
          if (ACCEPTABLE_INVITATION_STATUSES.includes(inv.status) && inv.expiresAt <= now) {
            inv.status = 'EXPIRED';
          }
          if (statusFilter && statusFilter !== 'ALL' && inv.status !== statusFilter) return false;
          return true;
        })
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }
  }

  /**
   * Public preview of an invitation token so unauthenticated recipients can authenticate & accept.
   */
  async verifyInvitationToken(rawToken: string) {
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    let invitation: any = null;
    let fromDevStore = false;

    try {
      invitation = await this.prisma.invitation.findFirst({
        where: { tokenHash },
        include: {
          workspace: {
            select: {
              id: true,
              name: true,
              slug: true,
              logoUrl: true,
              brandColor: true,
              icon: true,
            },
          },
          organization: { select: { id: true, name: true, slug: true, logoUrl: true } },
          role: { select: { id: true, name: true, key: true } },
          inviter: { select: { id: true, displayName: true, avatarUrl: true } },
        },
      });
    } catch (err) {
      if (!this.isOfflineDev(err)) throw err;
      fromDevStore = true;
      invitation =
        Array.from(this.devStore!.invitations.values()).find(
          (inv) => inv.tokenHash === tokenHash,
        ) || null;
    }

    if (!invitation) {
      throw new NotFoundException({
        code: 'INVITATION_NOT_FOUND',
        message: 'Invitation token is invalid or has been replaced.',
      });
    }

    const isExpired = invitation.expiresAt <= new Date();
    if (isExpired && ACCEPTABLE_INVITATION_STATUSES.includes(invitation.status)) {
      if (fromDevStore) {
        invitation.status = 'EXPIRED';
      } else {
        await this.prisma.invitation
          .update({
            where: { id: invitation.id },
            data: { status: 'EXPIRED' },
          })
          .catch(() => null);
      }
    }

    const deptIds = this.parseStringArray((invitation as any).departmentIds);
    const projectIds = this.parseStringArray((invitation as any).projectIds);
    const projects =
      projectIds.length > 0 &&
      !fromDevStore &&
      typeof (this.prisma as any).project?.findMany === 'function'
        ? await (this.prisma as any).project
            .findMany({
              where: { id: { in: projectIds } },
              select: { id: true, name: true, color: true },
            })
            .catch(() => [])
        : projectIds
            .map((id) => this.devStore?.projects.get(id))
            .filter(Boolean)
            .map((p: any) => ({ id: p.id, name: p.name, color: p.color }));
    const allDeptLookupIds = Array.from(
      new Set([...deptIds, ...(invitation.departmentId ? [invitation.departmentId] : [])]),
    );
    const departments =
      allDeptLookupIds.length > 0 &&
      !fromDevStore &&
      typeof (this.prisma as any).department?.findMany === 'function'
        ? await (this.prisma as any).department
            .findMany({
              where: { id: { in: allDeptLookupIds } },
              select: { id: true, name: true, color: true },
            })
            .catch(() => [])
        : allDeptLookupIds
            .map((id) => this.devStore?.departments.get(id))
            .filter(Boolean)
            .map((d: any) => ({ id: d.id, name: d.name, color: d.color }));

    return {
      id: invitation.id,
      status: isExpired ? 'EXPIRED' : invitation.status,
      invitationType: (invitation as any).invitationType || 'EMPLOYEE',
      kind: (invitation as any).kind || 'INVITATION',
      activationMethod: (invitation as any).activationMethod || null,
      expiresAt: invitation.expiresAt,
      fullName: invitation.fullName,
      designation: invitation.designation,
      personalMessage: invitation.personalMessage,
      isReusableLink: Boolean((invitation as any).isReusableLink),
      maskedPhone: invitation.recipientPhoneNumber
        ? this.phoneService.maskPhoneNumber(invitation.recipientPhoneNumber)
        : null,
      recipientEmail: invitation.recipientEmail,
      workspace: invitation.workspace,
      organization: invitation.organization,
      role: invitation.role,
      inviter: invitation.inviter,
      projects,
      departments,
    };
  }

  /**
   * Retrieves all pending, unexpired invitations matching the authenticated user's phone or email.
   */
  async getPendingInvitationsForUser(userPhoneNumber: string | null, userEmail?: string) {
    const canonicalPhone = userPhoneNumber
      ? this.phoneService.normalizeToE164(userPhoneNumber)
      : null;
    const normalizedEmail = userEmail ? userEmail.trim().toLowerCase() : null;

    const orClauses: Array<Record<string, unknown>> = [];
    if (canonicalPhone) orClauses.push({ recipientPhoneNumber: canonicalPhone });
    if (normalizedEmail) orClauses.push({ recipientEmail: normalizedEmail });
    if (orClauses.length === 0) return [];

    try {
      return await this.prisma.invitation.findMany({
        where: {
          OR: orClauses,
          status: { in: ACCEPTABLE_INVITATION_STATUSES },
          expiresAt: { gt: new Date() },
        },
        include: {
          organization: { select: { id: true, name: true, slug: true, logoUrl: true } },
          workspace: {
            select: { id: true, name: true, slug: true, icon: true, color: true, logoUrl: true },
          },
          role: { select: { id: true, name: true, key: true } },
          inviter: { select: { id: true, displayName: true, avatarUrl: true } },
        },
        orderBy: [{ createdAt: 'desc' }],
      });
    } catch (err) {
      if (!this.isOfflineDev(err)) throw err;
      const now = new Date();
      return Array.from(this.devStore!.invitations.values())
        .filter(
          (inv) =>
            ACCEPTABLE_INVITATION_STATUSES.includes(inv.status) &&
            inv.expiresAt > now &&
            ((canonicalPhone && inv.recipientPhoneNumber === canonicalPhone) ||
              (normalizedEmail && inv.recipientEmail === normalizedEmail)),
        )
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }
  }

  async getPendingInvitationsForPhone(userPhoneNumber: string) {
    return this.getPendingInvitationsForUser(userPhoneNumber);
  }

  /**
   * Updates pending invitation details before acceptance.
   * Automatically invalidates outdated invitation tokens if permissions/role/scope change.
   */
  async updateInvitation(userId: string, invitationId: string, dto: UpdateInvitationDto) {
    const invitation = await this.prisma.invitation.findUnique({ where: { id: invitationId } });
    if (!invitation) throw new NotFoundException('Invitation not found.');

    await this.authz.assertPermission(userId, PermissionKey.INVITATION_EDIT, {
      organizationId: invitation.organizationId || undefined,
      workspaceId: invitation.workspaceId || undefined,
    });

    if (!ACCEPTABLE_INVITATION_STATUSES.includes(invitation.status)) {
      throw new BadRequestException('Only pending or sent invitations can be edited.');
    }

    if (dto.roleId) {
      await this.authz.validateDelegationCeiling(userId, dto.roleId, {
        organizationId: invitation.organizationId || undefined,
        workspaceId: invitation.workspaceId || undefined,
      });
    }

    // Editing an invitation grants rights just like creating one does (PHX-013)
    if (dto.customPermissions?.length && invitation.workspaceId) {
      await this.authz.assertCanDelegatePermissions(
        userId,
        invitation.workspaceId,
        dto.customPermissions
          .filter((p) => p.effect === 'ALLOW')
          .map((p) => ({
            key: p.permissionKey,
            scope: (p.scope as PermissionScope) || PermissionScope.ALL,
            granted: true,
          })),
      );
    }

    const permissionScopeChanged =
      (dto.roleId !== undefined && dto.roleId !== invitation.roleId) ||
      dto.departmentIds !== undefined ||
      dto.projectIds !== undefined ||
      dto.moduleAccess !== undefined ||
      dto.customPermissions !== undefined;

    let rotatedTokenHash: string | undefined;
    let rotatedRawToken: string | undefined;
    if (permissionScopeChanged) {
      rotatedRawToken = crypto.randomBytes(32).toString('hex');
      rotatedTokenHash = crypto.createHash('sha256').update(rotatedRawToken).digest('hex');
    }

    const updated = await this.prisma.invitation.update({
      where: { id: invitationId },
      data: {
        ...(dto.fullName !== undefined ? { fullName: dto.fullName } : {}),
        ...(dto.roleId !== undefined ? { roleId: dto.roleId } : {}),
        ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
        ...(dto.departmentIds !== undefined
          ? {
              departmentIds: JSON.stringify(dto.departmentIds),
              departmentId: dto.departmentIds[0] ?? null,
            }
          : {}),
        ...(dto.departmentRole !== undefined ? { departmentRole: dto.departmentRole } : {}),
        ...(dto.projectIds !== undefined ? { projectIds: JSON.stringify(dto.projectIds) } : {}),
        ...(dto.projectRole !== undefined ? { projectRole: dto.projectRole } : {}),
        ...(dto.moduleAccess !== undefined
          ? { moduleAccess: JSON.stringify(dto.moduleAccess) }
          : {}),
        ...(dto.customPermissions !== undefined
          ? { customPermissions: JSON.stringify(dto.customPermissions) }
          : {}),
        ...(dto.designation !== undefined ? { designation: dto.designation } : {}),
        ...(dto.reportingManagerId !== undefined
          ? { reportingManagerId: dto.reportingManagerId }
          : {}),
        ...(dto.joiningDate !== undefined
          ? { joiningDate: dto.joiningDate ? new Date(dto.joiningDate) : null }
          : {}),
        ...(dto.employmentType !== undefined ? { employmentType: dto.employmentType } : {}),
        ...(dto.personalMessage !== undefined ? { personalMessage: dto.personalMessage } : {}),
        ...(dto.expiresAt !== undefined ? { expiresAt: new Date(dto.expiresAt) } : {}),
        ...(rotatedTokenHash ? { tokenHash: rotatedTokenHash } : {}),
      } as any,
      include: { role: { select: { id: true, name: true, key: true } } },
    });

    await this.audit.logEvent({
      userId,
      organizationId: invitation.organizationId || undefined,
      workspaceId: invitation.workspaceId || undefined,
      action: 'invitation.updated',
      resourceType: 'invitation',
      resourceId: invitationId,
      metadata: { tokenRotated: Boolean(rotatedTokenHash) },
    });

    return {
      ...updated,
      ...(rotatedRawToken
        ? { shareToken: rotatedRawToken, inviteUrl: this.buildAcceptUrl(rotatedRawToken) }
        : {}),
    };
  }

  async retryFailedDelivery(
    userId: string,
    invitationId: string,
    options?: { sendViaWhatsapp?: boolean; sendViaEmail?: boolean },
  ) {
    return this.resendInvitation(userId, invitationId, options);
  }

  /**
   * Extends invitation expiration date.
   */
  async extendInvitation(userId: string, invitationId: string, dto: ExtendInvitationDto) {
    const invitation = await this.prisma.invitation.findUnique({ where: { id: invitationId } });
    if (!invitation) throw new NotFoundException('Invitation not found.');

    await this.authz.assertPermission(userId, PermissionKey.INVITATION_RESEND, {
      organizationId: invitation.organizationId || undefined,
      workspaceId: invitation.workspaceId || undefined,
    });

    if (invitation.status === 'ACCEPTED' || invitation.status === 'REVOKED') {
      throw new BadRequestException(
        `Cannot extend an invitation with status '${invitation.status}'.`,
      );
    }

    const base = invitation.expiresAt > new Date() ? invitation.expiresAt : new Date();
    const nextExpiry = dto.expiresAt
      ? new Date(dto.expiresAt)
      : new Date(base.getTime() + (dto.extendDays || 7) * 24 * 60 * 60 * 1000);

    const updated = await this.prisma.invitation.update({
      where: { id: invitationId },
      data: {
        expiresAt: nextExpiry,
        status: invitation.status === 'EXPIRED' ? 'PENDING' : invitation.status,
      },
    });

    await this.audit.logEvent({
      userId,
      workspaceId: invitation.workspaceId || undefined,
      action: 'invitation.extended',
      resourceType: 'invitation',
      resourceId: invitationId,
      newValues: { expiresAt: nextExpiry.toISOString() },
    });

    return updated;
  }

  /**
   * Resends an invitation, rotating its single-use token and optionally re-dispatching channels.
   */
  async resendInvitation(
    userId: string,
    invitationId: string,
    options?: { sendViaWhatsapp?: boolean; sendViaEmail?: boolean },
  ) {
    const invitation = await this.prisma.invitation.findUnique({
      where: { id: invitationId },
      include: {
        workspace: { select: { id: true, name: true, logoUrl: true } },
        organization: { select: { id: true, name: true, logoUrl: true } },
        role: { select: { id: true, name: true } },
      },
    });

    if (!invitation) throw new NotFoundException('Invitation not found.');

    await this.authz.assertPermission(userId, PermissionKey.INVITATION_RESEND, {
      organizationId: invitation.organizationId || undefined,
      workspaceId: invitation.workspaceId || undefined,
    });

    if (invitation.status === 'ACCEPTED' || invitation.status === 'REVOKED') {
      throw new BadRequestException(
        `Cannot resend an invitation with status '${invitation.status}'.`,
      );
    }

    this.enforceInvitationRateLimit(
      userId,
      invitation.workspaceId || invitation.organizationId || 'global',
    );

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt =
      invitation.expiresAt > new Date()
        ? invitation.expiresAt
        : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const inviter = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { displayName: true },
    });

    const channelsList = (invitation.deliveryChannels || '').split(',');
    const useWhatsapp =
      options?.sendViaWhatsapp ??
      (channelsList.includes('WHATSAPP') && !!invitation.recipientPhoneNumber);
    const useEmail =
      options?.sendViaEmail ?? (channelsList.includes('EMAIL') && !!invitation.recipientEmail);

    const dispatch = await this.dispatchChannels({
      invitationId: invitation.id,
      rawToken,
      activation: (invitation as any).kind === 'ACTIVATION',
      canonicalPhone: invitation.recipientPhoneNumber,
      recipientEmail: invitation.recipientEmail,
      workspaceName: invitation.workspace?.name || invitation.organization?.name || 'Workspace',
      workspaceLogoUrl: invitation.workspace?.logoUrl || invitation.organization?.logoUrl,
      inviterName: inviter?.displayName || 'Workspace Admin',
      roleName: invitation.role?.name || 'Member',
      personalMessage: invitation.personalMessage,
      expiresAt,
      sendViaWhatsapp: useWhatsapp,
      sendViaEmail: useEmail,
    });

    const updated = await this.prisma.invitation.update({
      where: { id: invitation.id },
      data: {
        tokenHash,
        expiresAt,
        resendCount: { increment: 1 },
        lastSentAt: new Date(),
        deliveryChannels: dispatch.channels,
        deliveryStatus: dispatch.deliveryStatus,
        deliveryError: dispatch.deliveryError,
        providerMessageId: dispatch.providerMessageId,
        status: dispatch.status,
      },
    });

    await this.audit.logEvent({
      userId,
      workspaceId: invitation.workspaceId || undefined,
      action: 'invitation.resent',
      resourceType: 'invitation',
      resourceId: invitation.id,
      metadata: { resendCount: updated.resendCount, deliveryStatus: dispatch.deliveryStatus },
    });

    return {
      invitation: updated,
      shareToken: rawToken,
      inviteUrl: dispatch.acceptUrl,
      deliveryNote: dispatch.deliveryError || 'Invitation token rotated and resent.',
    };
  }

  /**
   * Updates provider delivery status (SENT / DELIVERED / FAILED).
   */
  async updateDeliveryStatus(userId: string, invitationId: string, dto: UpdateDeliveryStatusDto) {
    const invitation = await this.prisma.invitation.findUnique({ where: { id: invitationId } });
    if (!invitation) throw new NotFoundException('Invitation not found.');

    await this.authz.assertPermission(userId, PermissionKey.INVITATION_READ, {
      organizationId: invitation.organizationId || undefined,
      workspaceId: invitation.workspaceId || undefined,
    });

    return this.prisma.invitation.update({
      where: { id: invitationId },
      data: {
        deliveryStatus: dto.deliveryStatus,
        ...(dto.providerMessageId ? { providerMessageId: dto.providerMessageId } : {}),
        ...(dto.errorMessage ? { deliveryError: dto.errorMessage } : {}),
        ...(dto.deliveryStatus === 'DELIVERED' &&
        ACCEPTABLE_INVITATION_STATUSES.includes(invitation.status)
          ? { status: 'DELIVERED' }
          : {}),
        ...(dto.deliveryStatus === 'FAILED' ? { failedAt: new Date() } : {}),
      },
    });
  }

  /**
   * Transactionally accepts an invitation, creates/links membership & employee profile,
   * sets department/manager/permissions, notifies inviter, and logs audit trail.
   */
  /** `userPhoneNumber` / `userEmail` must already be ownership-verified by the caller. */
  /**
   * Tells workspace admins that someone was invited (employee.invited). The invitee is not a member
   * yet, so they are never a recipient; contact details stay out of the payload.
   */
  async announceInvited(
    actorId: string,
    inv: { id: string; workspaceId: string; fullName?: string | null; roleName?: string | null; inviterName?: string | null },
  ): Promise<void> {
    await (this.outboxService as any)
      ?.recordEvent?.({
        eventType: 'employee.invited',
        workspaceId: inv.workspaceId,
        actorId,
        resourceType: 'invitation',
        resourceId: inv.id,
        resourceVersion: 1,
        data: {
          invitationId: inv.id,
          memberName: inv.fullName || 'A new member',
          role_name: inv.roleName || 'Member',
          inviter_name: inv.inviterName || '',
        },
      })
      ?.catch?.(() => null);
  }

  /** Nobody joins a workspace or organization that is closed, or a workspace whose organization is. */
  private async assertScopeOpen(invitation: {
    organization?: { status: string; deletedAt?: Date | null } | null;
    workspace?: { status: string; deletedAt?: Date | null; organizationId?: string | null } | null;
  }): Promise<void> {
    const closed = (x?: { status: string; deletedAt?: Date | null } | null) =>
      Boolean(x && (x.deletedAt || ['SUSPENDED', 'ARCHIVED', 'DELETED'].includes(x.status)));
    const parentId = invitation.workspace?.organizationId;
    const parent = parentId
      ? await this.prisma.organization?.findUnique?.({
          where: { id: parentId },
          select: { status: true, deletedAt: true },
        })
      : null;
    if (closed(invitation.organization) || closed(invitation.workspace) || closed(parent)) {
      throw new ForbiddenException({
        code: 'INVITATION_SCOPE_CLOSED',
        message: 'This organization or workspace is not active. Contact an administrator.',
      });
    }
  }

  private async activeMembershipId(
    tx: Prisma.TransactionClient,
    invitation: { organizationId: string | null; workspaceId: string | null },
    userId: string,
  ): Promise<string | null> {
    const row = invitation.organizationId
      ? await tx.organizationMembership.findUnique({
          where: {
            organizationId_userId: { organizationId: invitation.organizationId, userId },
          },
          select: { id: true, status: true },
        })
      : invitation.workspaceId
        ? await tx.workspaceMembership?.findUnique?.({
            where: { workspaceId_userId: { workspaceId: invitation.workspaceId, userId } },
            select: { id: true, status: true },
          })
        : null;
    return row?.status === 'ACTIVE' ? row.id : null;
  }

  async acceptInvitation(
    userId: string,
    userPhoneNumber: string | null,
    invitationId: string,
    shareToken?: string,
    userEmail?: string,
  ) {
    const canonicalPhone = userPhoneNumber
      ? this.phoneService.normalizeToE164(userPhoneNumber)
      : null;
    const normalizedEmail = userEmail ? userEmail.trim().toLowerCase() : null;

    let invitation =
      invitationId && invitationId !== 'token'
        ? await this.prisma.invitation.findUnique({
            where: { id: invitationId },
            include: { organization: true, workspace: true },
          })
        : null;

    if (!invitation && shareToken) {
      const tokenHash = crypto.createHash('sha256').update(shareToken).digest('hex');
      invitation = await this.prisma.invitation.findFirst({
        where: { tokenHash },
        include: { organization: true, workspace: true },
      });
    }

    if (!invitation) {
      throw new NotFoundException({
        code: 'INVITATION_NOT_FOUND',
        message: 'The requested invitation was not found.',
      });
    }

    if (!ACCEPTABLE_INVITATION_STATUSES.includes(invitation.status)) {
      throw new BadRequestException({
        code: `INVITATION_${invitation.status}`,
        message: `This invitation cannot be accepted because it has status '${invitation.status}'.`,
      });
    }

    if (invitation.expiresAt <= new Date()) {
      await this.prisma.invitation.update({
        where: { id: invitation.id },
        data: { status: 'EXPIRED' },
      });
      throw new BadRequestException({
        code: 'INVITATION_EXPIRED',
        message: 'This invitation has expired. Please request a new invitation.',
      });
    }

    // Addressed invitations require a verified matching contact; open links require the secret token
    assertInvitationRecipient(
      { phone: invitation.recipientPhoneNumber, email: invitation.recipientEmail },
      { phone: canonicalPhone, email: normalizedEmail },
    );
    if (!invitation.recipientPhoneNumber && !invitation.recipientEmail) {
      const presented = shareToken
        ? crypto.createHash('sha256').update(shareToken).digest('hex')
        : null;
      if (presented !== invitation.tokenHash) {
        throw new ForbiddenException({
          code: 'INVITATION_TOKEN_REQUIRED',
          message: 'Open the original invitation link to accept this invitation.',
        });
      }
    }

    if ((invitation as any).workspace?.type === 'PERSONAL') {
      throw new BadRequestException({
        code: 'CANNOT_INVITE_TO_PERSONAL_WORKSPACE',
        message: 'Cannot join a private Personal Workspace.',
      });
    }

    await this.assertScopeOpen(invitation);

    const isReusable = Boolean((invitation as any).isReusableLink);
    if (
      isReusable &&
      (invitation as any).maxUses &&
      (invitation as any).useCount >= (invitation as any).maxUses
    ) {
      await this.prisma.invitation.update({
        where: { id: invitation.id },
        data: { status: 'EXPIRED' },
      });
      throw new BadRequestException({
        code: 'INVITATION_USAGE_LIMIT_REACHED',
        message: 'This invitation link has reached its maximum usage limit.',
      });
    }

    const guestAccessDays = invitation.workspaceId
      ? (await this.signInPolicy?.get(invitation.workspaceId))?.guestAccessDays
      : null;
    // Read outside the writing transaction; enforced inside it (P0-4)
    const seatLimit = invitation.workspaceId
      ? await resolveWorkspaceSeatLimit(
          { entitlements: this.entitlements, prisma: this.prisma as any },
          invitation.workspaceId,
        )
      : null;

    let result: {
      membershipId: string;
      employeeId?: string;
      invitation: any;
      alreadyMember?: boolean;
    };
    try {
      result = await this.serializableTransaction(
        async (tx) => {
          // Re-verify status inside serializable transaction to prevent concurrent double-acceptance
          const freshInv: any = await tx.invitation.findUnique({
            where: { id: invitation!.id },
            select: { id: true, status: true, isReusableLink: true, maxUses: true, useCount: true },
          });
          if (freshInv && !ACCEPTABLE_INVITATION_STATUSES.includes(freshInv.status)) {
            throw new ConflictException({
              code: 'INVITATION_ALREADY_PROCESSED',
              message: 'This invitation has already been accepted or revoked.',
            });
          }

          // An open link is for people who are not in yet. It never changes the access of an active member, in
          // either direction, and does not count as a use (PHX-016).
          if (isReusable) {
            const active = await this.activeMembershipId(tx, invitation!, userId);
            if (active) return { membershipId: active, invitation, alreadyMember: true };
          }

          // 1. Atomic claim (single-use marks ACCEPTED; reusable increments useCount until exhausted)
          const nextUseCount = (freshInv?.useCount || 0) + 1;
          const exhaustedReusable =
            Boolean(freshInv?.isReusableLink) &&
            freshInv?.maxUses &&
            nextUseCount >= freshInv.maxUses;

          const updatedInv = await tx.invitation.update({
            where: { id: invitation!.id },
            data:
              isReusable && !exhaustedReusable
                ? { useCount: nextUseCount }
                : {
                    status: 'ACCEPTED',
                    acceptedBy: userId,
                    acceptedAt: new Date(),
                    ...(isReusable ? { useCount: nextUseCount } : {}),
                  },
          });

          let createdMembershipId = '';
          let createdEmployeeId: string | undefined;

          if (invitation!.organizationId) {
            // An invitation must never demote the owner or undo an administrator's suspension
            if (invitation!.organization?.ownerId === userId) {
              throw new BadRequestException({
                code: 'ALREADY_ORGANIZATION_OWNER',
                message: 'You already own this organization.',
              });
            }
            const currentOrgMember = await tx.organizationMembership.findUnique({
              where: {
                organizationId_userId: { organizationId: invitation!.organizationId, userId },
              },
              select: { status: true },
            });
            if (currentOrgMember?.status === 'SUSPENDED') {
              throw new ForbiddenException({
                code: 'MEMBERSHIP_SUSPENDED',
                message:
                  'Your access to this organization is suspended. Contact an organization administrator.',
              });
            }
            const mem = await tx.organizationMembership.upsert({
              where: {
                organizationId_userId: {
                  organizationId: invitation!.organizationId,
                  userId,
                },
              },
              create: {
                organizationId: invitation!.organizationId,
                userId,
                roleId: invitation!.roleId,
                invitedBy: invitation!.invitedBy,
                status: 'ACTIVE',
              },
              update: {
                roleId: invitation!.roleId,
                status: 'ACTIVE',
              },
            });
            createdMembershipId = mem.id;
          } else if (invitation!.workspaceId) {
            const wsId = invitation!.workspaceId;
            const invType = ((invitation as any).invitationType || 'EMPLOYEE').toUpperCase();
            const allDeptIds = Array.from(
              new Set([
                ...this.parseStringArray((invitation as any).departmentIds),
                ...(invitation!.departmentId ? [invitation!.departmentId] : []),
              ]),
            );
            const allProjectIds = this.parseStringArray((invitation as any).projectIds);

            // An invitation must never undo an administrator's suspension or demote the owner
            if ((invitation as any).workspace?.ownerId === userId) {
              throw new BadRequestException({
                code: 'ALREADY_WORKSPACE_OWNER',
                message: 'You already own this workspace.',
              });
            }
            const current = await (tx as any).workspaceMembership?.findUnique?.({
              where: { workspaceId_userId: { workspaceId: wsId, userId } },
              select: { id: true, status: true },
            });
            if (current && ['SUSPENDED', 'DEACTIVATED'].includes(current.status)) {
              throw new ForbiddenException({
                code: 'MEMBERSHIP_SUSPENDED',
                message:
                  'Your access to this workspace is suspended. Contact a workspace administrator.',
              });
            }

            // Seat capacity is decided here, in the same transaction that writes the membership.
            // A pending account's INVITED membership already reserves its seat, so adopting it
            // (or re-accepting while INVITED/ACTIVE) never counts twice.
            await assertSeatAvailableTx(tx, {
              workspaceId: wsId,
              limit: seatLimit,
              userId,
              reservedMembershipId: invitation!.kind === 'ACTIVATION' ? invitation!.membershipId : null,
            });
            // A former member returns with exactly the access this invitation grants (P1-4)
            const returning = Boolean(current && ['REMOVED', 'DECLINED'].includes(current.status));

            const config: AccessConfig | null = (invitation as any).accessConfig
              ? JSON.parse((invitation as any).accessConfig)
              : null;
            const preset = config ? ACCOUNT_PRESETS[config.accountType] : null;
            // Owner-created account: the configured pending records become this person's records
            const adopted = await this.adoptPendingRecords(tx, invitation as any, userId);

            const isGuest = invType === 'GUEST';
            const guestExpiresAt =
              (invitation as any).accessExpiresAt ||
              (guestAccessDays
                ? new Date(Date.now() + guestAccessDays * 86_400_000)
                : invitation!.expiresAt);
            const noEmployee = preset ? !preset.employee : false;
            const isCollaborator = invType === 'PROJECT_COLLABORATOR';
            const invitedRole =
              !preset && invitation!.roleId && typeof (tx as any).role?.findUnique === 'function'
                ? await (tx as any).role
                    .findUnique({
                      where: { id: invitation!.roleId },
                      select: { key: true, isSystemRole: true },
                    })
                    .catch(() => null)
                : null;
            const roleDerivedMemberType = invitedRole
              ? memberTypeForRole(invitedRole.key, invitedRole.isSystemRole)
              : null;
            const memberType = preset
              ? preset.memberType
              : isGuest
                ? 'GUEST'
                : isCollaborator
                  ? 'PROJECT_COLLABORATOR'
                  : invType === 'ADMIN'
                    ? 'ADMIN'
                    : invType === 'MANAGER'
                      ? 'MANAGER'
                      : roleDerivedMemberType &&
                          !RESTRICTED_MEMBER_TYPES.includes(roleDerivedMemberType) &&
                          roleDerivedMemberType !== 'OWNER'
                        ? roleDerivedMemberType
                        : 'EMPLOYEE';

            const mem = await tx.workspaceMembership.upsert({
              where: {
                workspaceId_userId: {
                  workspaceId: wsId,
                  userId,
                },
              },
              create: {
                workspaceId: wsId,
                userId,
                roleId: invitation!.roleId,
                memberType,
                invitedBy: invitation!.invitedBy,
                departmentId: allDeptIds[0] || invitation!.departmentId,
                designation: invitation!.designation,
                reportingManagerId: invitation!.reportingManagerId,
                employmentType: invitation!.employmentType || 'FULL_TIME',
                moduleAccess: (invitation as any).moduleAccess || null,
                scopedProjectIds:
                  (isGuest || isCollaborator) && allProjectIds.length > 0
                    ? JSON.stringify(allProjectIds)
                    : null,
                scopedTaskIds: (invitation as any).scopedTaskIds || null,
                guestPermissions: (invitation as any).guestPermissions || null,
                expiresAt: isGuest ? guestExpiresAt : (invitation as any).accessExpiresAt || null,
                accountType: config?.accountType || null,
                allowedLoginMethods: config?.allowedLoginMethods?.length
                  ? JSON.stringify(config.allowedLoginMethods)
                  : null,
                taskAssignmentEligible:
                  (invitation as any).taskAssignmentEligible !== undefined
                    ? Boolean((invitation as any).taskAssignmentEligible)
                    : !isGuest,
                status: 'ACTIVE',
              } as any,
              update: adopted
                ? { status: 'ACTIVE', joinedAt: new Date() }
                : ({
                    roleId: invitation!.roleId,
                    memberType,
                    departmentId: allDeptIds[0] || invitation!.departmentId,
                    designation: invitation!.designation,
                    reportingManagerId: invitation!.reportingManagerId,
                    employmentType: invitation!.employmentType || 'FULL_TIME',
                    // Access is rebuilt from this invitation, never inherited from a past membership
                    moduleAccess: invitation!.moduleAccess || null,
                    scopedProjectIds:
                      (isGuest || isCollaborator) && allProjectIds.length > 0
                        ? JSON.stringify(allProjectIds)
                        : null,
                    scopedTaskIds: invitation!.scopedTaskIds || null,
                    guestPermissions: invitation!.guestPermissions || null,
                    taskAssignmentEligible:
                      invitation!.taskAssignmentEligible !== undefined &&
                      invitation!.taskAssignmentEligible !== null
                        ? Boolean(invitation!.taskAssignmentEligible)
                        : !isGuest,
                    ...(returning
                      ? { joinedAt: new Date(), permissionRevision: { increment: 1 } }
                      : {}),
                    expiresAt: isGuest
                      ? guestExpiresAt
                      : (invitation as any).accessExpiresAt || null,
                    accountType: config?.accountType || null,
                    allowedLoginMethods: config?.allowedLoginMethods?.length
                      ? JSON.stringify(config.allowedLoginMethods)
                      : null,
                    status: 'ACTIVE',
                    suspendedAt: null,
                    deactivatedAt: null,
                    removedAt: null,
                  } as any),
            });
            createdMembershipId = mem.id;

            // Access is rebuilt from this invitation, so overrides granted under an earlier role do not survive it
            if (current && !adopted) {
              await tx.memberPermissionOverride.deleteMany({ where: { membershipId: mem.id } });
            }

            // If external/scoped user also joins an internal workspace elsewhere, maintain clean separation with HYBRID flag
            if ((tx as any).user?.findUnique && (tx as any).user?.update && !isGuest && !isCollaborator) {
              const acct = await tx.user.findUnique({
                where: { id: userId },
                select: { accountType: true },
              });
              if (
                ['EXTERNAL_CLIENT', 'GUEST', 'PROJECT_COLLABORATOR'].includes(
                  (acct as any)?.accountType,
                )
              ) {
                await tx.user.update({
                  where: { id: userId },
                  data: { accountType: 'HYBRID' } as any,
                });
              }
            }

            // Create or link Employee profile ONLY for internal workspace roles (not temporary Guests or restricted Collaborators)
            if (!isGuest && !isCollaborator && !noEmployee && (tx as any).employee?.upsert) {
              const user = await tx.user.findUnique({
                where: { id: userId },
                select: { displayName: true, email: true, phoneNumber: true, avatarUrl: true },
              });

              const existingEmp = await tx.employee.findUnique({
                where: { workspaceId_userId: { workspaceId: wsId, userId } },
              });

              const employeeCode =
                existingEmp?.employeeCode ||
                config?.employeeCode ||
                (this.employeesService
                  ? await this.employeesService.generateUniqueEmployeeCode(wsId)
                  : `EMP-${Date.now().toString(36).toUpperCase().slice(-4)}`);

              const emp = await tx.employee.upsert({
                where: { workspaceId_userId: { workspaceId: wsId, userId } },
                create: {
                  workspaceId: wsId,
                  userId,
                  membershipId: mem.id,
                  employeeCode,
                  fullName: user?.displayName || invitation!.fullName || 'Workspace Member',
                  email: user?.email || invitation!.recipientEmail,
                  phoneNumber: user?.phoneNumber || invitation!.recipientPhoneNumber,
                  alternatePhone: config?.alternatePhone || null,
                  avatarUrl: config?.avatarUrl || user?.avatarUrl,
                  departmentId: allDeptIds[0] || invitation!.departmentId,
                  designation: invitation!.designation,
                  reportingManagerId: invitation!.reportingManagerId,
                  employmentType: invitation!.employmentType || 'FULL_TIME',
                  joiningDate: invitation!.joiningDate || new Date(),
                  status: 'ACTIVE',
                  settings: JSON.stringify({
                    attendanceEnabled: true,
                    leaveEnabled: true,
                  }),
                },
                update: adopted
                  ? { membershipId: mem.id, status: 'ACTIVE' }
                  : {
                      membershipId: mem.id,
                      deletedAt: null,
                      departmentId:
                        allDeptIds[0] || invitation!.departmentId || existingEmp?.departmentId,
                      designation: invitation!.designation ?? existingEmp?.designation,
                      reportingManagerId:
                        invitation!.reportingManagerId ?? existingEmp?.reportingManagerId,
                      employmentType:
                        invitation!.employmentType || existingEmp?.employmentType || 'FULL_TIME',
                      status: 'ACTIVE',
                    },
              });
              createdEmployeeId = emp.id;

              await tx.workspaceMembership.update({
                where: { id: mem.id },
                data: { employeeCode: emp.employeeCode },
              });
            }

            // Link all configured DepartmentMember rows
            if (allDeptIds.length > 0 && (tx as any).departmentMember?.upsert) {
              for (const deptId of allDeptIds) {
                await tx.departmentMember.upsert({
                  where: {
                    departmentId_userId: {
                      departmentId: deptId,
                      userId,
                    },
                  },
                  create: {
                    departmentId: deptId,
                    userId,
                    departmentRole: (invitation as any).departmentRole || 'MEMBER',
                    addedBy: invitation!.invitedBy,
                  },
                  update: {
                    departmentRole: (invitation as any).departmentRole || 'MEMBER',
                  },
                });
              }
            }

            // Link all configured ProjectMember rows
            if (allProjectIds.length > 0 && (tx as any).projectMember?.upsert) {
              for (const projId of allProjectIds) {
                await (tx as any).projectMember.upsert({
                  where: {
                    projectId_userId: {
                      projectId: projId,
                      userId,
                    },
                  },
                  create: {
                    workspaceId: wsId,
                    projectId: projId,
                    userId,
                    role: (invitation as any).projectRole || (isGuest ? 'VIEWER' : 'MEMBER'),
                    addedBy: invitation!.invitedBy,
                  },
                  update: {
                    role: (invitation as any).projectRole || (isGuest ? 'VIEWER' : 'MEMBER'),
                  },
                });
              }
            }

            if (config)
              await this.applyManagedScopes(tx, wsId, userId, invitation!.invitedBy, config, invitation!.reportingManagerId || undefined);
            else if (invitation!.reportingManagerId) {
              await acquireHierarchyLock(tx, wsId);
              await assertValidReportingMutations(tx, wsId, [
                { userId, reportingManagerId: invitation!.reportingManagerId },
              ]);
            }

            // Apply custom permission overrides if specified
            if (invitation!.customPermissions && (tx as any).memberPermissionOverride?.create) {
              try {
                const overrides = JSON.parse(invitation!.customPermissions) as Array<{
                  permissionKey: string;
                  effect: string;
                  scope?: string;
                }>;
                const perms = await tx.permission.findMany({
                  where: { key: { in: overrides.map((o) => o.permissionKey) } },
                });
                const permByKey = new Map(perms.map((p) => [p.key, p.id]));
                for (const ov of overrides) {
                  const permId = permByKey.get(ov.permissionKey);
                  if (!permId) continue;
                  await tx.memberPermissionOverride.upsert({
                    where: {
                      membershipId_permissionId: {
                        membershipId: mem.id,
                        permissionId: permId,
                      },
                    },
                    create: {
                      workspaceId: wsId,
                      membershipId: mem.id,
                      permissionId: permId,
                      effect: ov.effect,
                      scope: ov.scope || 'ALL',
                      grantedBy: invitation!.invitedBy,
                    },
                    update: {
                      effect: ov.effect,
                      scope: ov.scope || 'ALL',
                    },
                  });
                }
              } catch {
                // Ignore malformed customPermissions JSON
              }
            }

            // Remember workspace as active for user
            if ((tx as any).userWorkspacePreference?.upsert) {
              await tx.userWorkspacePreference.upsert({
                where: { userId },
                create: { userId, lastActiveWorkspaceId: wsId },
                update: { lastActiveWorkspaceId: wsId },
              });
            }

            // Notify inviter
            if ((tx as any).notification?.create) {
              await tx.notification.create({
                data: {
                  recipientUserId: invitation!.invitedBy,
                  workspaceId: wsId,
                  actorId: userId,
                  type: 'INVITATION_ACCEPTED',
                  category: 'MEMBERSHIP',
                  resourceType: 'invitation',
                  resourceId: invitation!.id,
                  title: 'Invitation Accepted',
                  body: `${invitation!.fullName || canonicalPhone || normalizedEmail || 'A new member'} joined the workspace.`,
                },
              });
            }
          }

          return {
            membershipId: createdMembershipId,
            employeeId: createdEmployeeId,
            invitation: updatedInv,
          };
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (err: any) {
      if (err?.code === 'P2025' || isSerializationFailure(err)) {
        throw new ConflictException({
          code: 'INVITATION_ALREADY_PROCESSED',
          message: 'This invitation has already been accepted or revoked.',
        });
      }
      throw err;
    }

    if (result.alreadyMember) {
      return {
        message: 'You are already a member. Your access has not changed.',
        alreadyMember: true,
        membershipId: result.membershipId,
        employeeId: undefined,
        invitationType: (invitation as any).invitationType || 'EMPLOYEE',
        workspaceId: invitation.workspaceId,
        organizationId: invitation.organizationId,
        invitationId: invitation.id,
      };
    }

    // Awaited: the caller's next request, on any instance, must see the committed membership (PHX-016)
    if (invitation.organizationId) {
      await this.authz.invalidateOrganizationCache?.(
        invitation.organizationId,
        userId,
        userId,
        'ORG_MEMBERSHIP_CHANGED',
      );
    }
    if (invitation.workspaceId) {
      await this.authz.invalidateAndNotify?.(
        invitation.workspaceId,
        userId,
        userId,
        'MEMBERSHIP_ACTIVATED',
        true,
      );
      void this.notices?.send({
        kind: 'WELCOME',
        userId,
        workspaceId: invitation.workspaceId,
        actorId: invitation.invitedBy,
        title: `Welcome to ${invitation.workspace?.name || 'your workspace'}`,
        body: 'Your access is active. Sign in any time to see your work.',
        actionLabel: 'Open workspace',
        actionPath: '/dashboard',
      });
    }

    await this.audit.logEvent({
      userId,
      organizationId: invitation.organizationId || undefined,
      workspaceId: invitation.workspaceId || undefined,
      action: 'invitation.accepted',
      resourceType: 'invitation',
      resourceId: invitation.id,
      metadata: {
        acceptedBy: userId,
        membershipId: result.membershipId,
        employeeId: result.employeeId,
      },
    });

    await this.securityEvents?.record(userId, SecurityEventType.INVITATION_ACCEPTED, {
      metadata: {
        workspaceId: invitation.workspaceId,
        invitationType: (invitation as any).invitationType || 'EMPLOYEE',
      },
    });

    if (invitation.workspaceId && this.outboxService) {
      await (this.outboxService as any)
        .recordEvent?.({
          eventType: 'member.invitation.accepted',
          workspaceId: invitation.workspaceId,
          actorId: userId,
          resourceType: 'workspace_membership',
          resourceId: result.membershipId,
          resourceVersion: 1,
          data: {
            userId,
            invitationId: result.invitation.id,
            invitationType: (invitation as any).invitationType || 'EMPLOYEE',
            employeeId: result.employeeId || null,
            // DIRECT = an admin added the person without an invitation step.
            activationMethod: (invitation as any).activationMethod || null,
            memberName: (invitation as any).fullName || null,
          },
        })
        ?.catch?.(() => null);
    }

    if (invitation.workspaceId) {
      const affected = await resolveAncestorChainUserIds(this.prisma, invitation.workspaceId, [userId]);
      for (const uid of affected) {
        await this.authz.invalidateAndNotify?.(invitation.workspaceId, uid, userId, 'HIERARCHY_UPDATED', true);
      }
    }

    return {
      message: 'Invitation successfully accepted. Membership active.',
      membershipId: result.membershipId,
      employeeId: result.employeeId,
      invitationType: (invitation as any).invitationType || 'EMPLOYEE',
      workspaceId: invitation.workspaceId,
      organizationId: invitation.organizationId,
      invitationId: result.invitation.id,
    };
  }

  /**
   * A SERIALIZABLE transaction retried from a fresh snapshot on serialization failure (P2034), so
   * a crowd accepting one reusable link gets real answers (joined, seat limit reached, or already
   * processed) instead of a spurious conflict.
   */
  private serializableTransaction<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
    options: { isolationLevel: 'Serializable' },
  ): Promise<T> {
    return withSerializableRetry(() => this.prisma.$transaction(fn, options));
  }

  /**
   * Re-points an owner-created pending membership (and employee profile) to the person who proved
   * the contact. Pending rows have no history, so a redundant copy is simply discarded.
   */
  private async adoptPendingRecords(tx: any, invitation: any, userId: string): Promise<boolean> {
    if (invitation.kind !== 'ACTIVATION' || !invitation.membershipId) return false;
    const pending = await tx.workspaceMembership.findUnique({
      where: { id: invitation.membershipId },
    });
    if (!pending || !['INVITED', 'DRAFT'].includes(pending.status)) return false;
    if (pending.userId === userId) return true;
    const own = await tx.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId: pending.workspaceId, userId } },
    });
    const ownEmployee = await tx.employee.findUnique({
      where: { workspaceId_userId: { workspaceId: pending.workspaceId, userId } },
    });
    if (own) {
      await tx.employee.deleteMany({ where: { membershipId: pending.id } });
      await tx.workspaceMembership.delete({ where: { id: pending.id } });
      return false;
    }
    if (ownEmployee) await tx.employee.deleteMany({ where: { membershipId: pending.id } });
    else await tx.employee.updateMany({ where: { membershipId: pending.id }, data: { userId } });
    await tx.workspaceMembership.update({ where: { id: pending.id }, data: { userId } });
    return true;
  }

  private async applyManagedScopes(
    tx: any,
    workspaceId: string,
    userId: string,
    actorId: string,
    config: AccessConfig,
    assignedManagerId?: string,
  ): Promise<void> {
    await acquireHierarchyLock(tx, workspaceId);
    const proposals = [
      ...(assignedManagerId ? [{ userId, reportingManagerId: assignedManagerId }] : []),
      ...(config.reportingUserIds || [])
        .filter((id) => id && id !== userId)
        .map((id) => ({ userId: id, reportingManagerId: userId })),
    ];
    if (proposals.length > 0) {
      await assertValidReportingMutations(tx, workspaceId, proposals);
    }

    const preset = ACCOUNT_PRESETS[config.accountType];
    for (const departmentId of config.managedDepartmentIds || []) {
      const departmentRole = preset.departmentRole === 'HEAD' ? 'HEAD' : 'MANAGER';
      await tx.departmentMember.upsert({
        where: { departmentId_userId: { departmentId, userId } },
        create: { departmentId, userId, departmentRole, addedBy: actorId },
        update: { departmentRole },
      });
      if (departmentRole === 'HEAD') {
        // Only fills a vacancy; never displaces a current head
        await tx.department.updateMany({
          where: { id: departmentId, workspaceId, managerId: null },
          data: { managerId: userId },
        });
      }
    }
    for (const projectId of config.managedProjectIds || []) {
      await tx.projectMember.upsert({
        where: { projectId_userId: { projectId, userId } },
        create: { workspaceId, projectId, userId, role: 'MANAGER', addedBy: actorId },
        update: { role: 'MANAGER' },
      });
    }
    if (config.reportingUserIds?.length) {
      const where = {
        workspaceId,
        userId: { in: config.reportingUserIds.filter((id) => id !== userId) },
      };
      await tx.employee.updateMany({ where, data: { reportingManagerId: userId } });
      await tx.workspaceMembership.updateMany({ where, data: { reportingManagerId: userId } });
    }
  }

  /**
   * Declines an invitation.
   */
  async declineInvitation(
    userId: string,
    userPhoneNumber: string | null,
    invitationId: string,
    userEmail?: string,
  ) {
    const canonicalPhone = userPhoneNumber
      ? this.phoneService.normalizeToE164(userPhoneNumber)
      : null;

    let invitation: any = null;
    let fromDevStore = false;
    try {
      invitation = await this.prisma.invitation.findUnique({
        where: { id: invitationId },
      });
    } catch (err) {
      if (!this.isOfflineDev(err)) throw err;
      fromDevStore = true;
      invitation = this.devStore!.invitations.get(invitationId) || null;
    }

    if (!invitation) {
      throw new NotFoundException('Invitation not found.');
    }

    assertInvitationRecipient(
      { phone: invitation.recipientPhoneNumber, email: invitation.recipientEmail },
      { phone: canonicalPhone, email: userEmail?.trim().toLowerCase() || null },
    );
    if (
      (!invitation.recipientPhoneNumber && !invitation.recipientEmail) ||
      !ACCEPTABLE_INVITATION_STATUSES.includes(invitation.status)
    ) {
      // Declining a shared link would cancel it for everyone else
      throw new BadRequestException({
        code: 'INVITATION_NOT_DECLINABLE',
        message: 'This invitation cannot be declined.',
      });
    }

    if (fromDevStore) {
      invitation.status = 'DECLINED';
      invitation.declinedAt = new Date();
    } else {
      await this.prisma.invitation.update({
        where: { id: invitationId },
        data: {
          status: 'DECLINED',
          declinedAt: new Date(),
        },
      });
    }

    try {
      await this.audit.logEvent({
        userId,
        organizationId: invitation.organizationId || undefined,
        workspaceId: invitation.workspaceId || undefined,
        action: 'invitation.declined',
        resourceType: 'invitation',
        resourceId: invitationId,
      });
    } catch (err) {
      if (!this.isOfflineDev(err)) throw err;
    }

    return { message: 'Invitation declined.' };
  }

  /**
   * Cancels an owner-created account that was never activated. It has no history, so its pending rows
   * are removed; the revoked invitation and the audit log remain as the record.
   */
  async discardPendingAccount(membershipId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const pending = await tx.workspaceMembership.findFirst({
        where: { id: membershipId, status: { in: ['INVITED', 'DRAFT'] } },
      });
      if (!pending) return false;
      await tx.invitation.updateMany({
        where: { membershipId, status: { in: [...ACCEPTABLE_INVITATION_STATUSES, 'EXPIRED'] } },
        data: { status: 'REVOKED', revokedAt: new Date() },
      });
      await tx.employee.deleteMany({ where: { membershipId } });
      await tx.workspaceMembership.delete({ where: { id: membershipId } });
      return true;
    });
  }

  /**
   * Revokes a pending invitation.
   */
  async revokeInvitation(userId: string, invitationId: string) {
    let invitation: any = null;
    let fromDevStore = false;
    try {
      invitation = await this.prisma.invitation.findUnique({
        where: { id: invitationId },
      });
    } catch (err) {
      if (!this.isOfflineDev(err)) throw err;
      fromDevStore = true;
      invitation = this.devStore!.invitations.get(invitationId) || null;
    }

    if (!invitation) {
      throw new NotFoundException('Invitation not found.');
    }

    await this.authz.assertPermission(userId, PermissionKey.INVITATION_REVOKE, {
      organizationId: invitation.organizationId || undefined,
      workspaceId: invitation.workspaceId || undefined,
    });

    if (!['PENDING', 'SENT', 'DELIVERED', 'EXPIRED', 'FAILED'].includes(invitation.status)) {
      throw new BadRequestException({
        code: 'INVITATION_NOT_REVOCABLE',
        message: `This invitation is already ${String(invitation.status).toLowerCase()}.`,
      });
    }
    if (!fromDevStore && invitation.kind === 'ACTIVATION' && invitation.membershipId) {
      await this.discardPendingAccount(invitation.membershipId);
    }

    if (fromDevStore) {
      invitation.status = 'REVOKED';
      invitation.revokedAt = new Date();
    } else {
      await this.prisma.invitation.update({
        where: { id: invitationId },
        data: {
          status: 'REVOKED',
          revokedAt: new Date(),
        },
      });
    }

    try {
      await this.audit.logEvent({
        userId,
        organizationId: invitation.organizationId || undefined,
        workspaceId: invitation.workspaceId || undefined,
        action: 'invitation.revoked',
        resourceType: 'invitation',
        resourceId: invitationId,
      });
    } catch (err) {
      if (!this.isOfflineDev(err)) throw err;
    }

    return { message: 'Invitation successfully revoked.' };
  }
}
