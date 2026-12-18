import { isLocalRuntime } from '../../../config/runtime-mode';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional, forwardRef } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import {
  SignOffTarget,
  currentCycle,
  inCycle,
  lockSignOff,
  refreshSignOff,
  refreshSignOffsOfClient,
} from './client-signoff.helper';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { OutboxService } from '../../events/services/outbox.service';
import {
  assertInvitationRecipient,
  verifiedIdentity,
} from '../../../common/utils/invitation-recipient.util';
import { PhoneService } from '../../auth/services/phone.service';
import { IntellixService } from '../../auth/providers/intellix/intellix.service';
import { EmailService } from '../../invitations/services/email.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { ProjectProgressService } from '../../projects/services/project-progress.service';
import { ProjectCollaborationService } from '../../projects/services/project-collaboration.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  DEFAULT_CLIENT_PERMISSIONS,
  ClientPermissionsMap,
  AttachExistingClientDto,
  InviteNewProjectClientDto,
  UpdateProjectClientAccessDto,
  AcceptClientInvitationDto,
  CreateClientApprovalRequestDto,
  ResubmitClientApprovalDto,
} from '../dto/client.dto';

@Injectable()
export class ProjectClientsService {
  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional() private readonly phoneService?: PhoneService,
    @Optional() private readonly intellixService?: IntellixService,
    @Optional() private readonly emailService?: EmailService,
    @Optional() private readonly configService?: ConfigService,
    @Optional()
    @Inject(forwardRef(() => ProjectAccessService))
    private readonly projectAccess?: ProjectAccessService,
    @Optional()
    @Inject(forwardRef(() => ProjectProgressService))
    private readonly projectProgress?: ProjectProgressService,
    @Optional()
    @Inject(forwardRef(() => ProjectCollaborationService))
    private readonly projectCollaboration?: ProjectCollaborationService,
  ) {}

  private normalizePhone(phone?: string | null): string | null {
    if (!phone || !phone.trim()) return null;
    try {
      return this.phoneService ? this.phoneService.normalizeToE164(phone.trim()) : phone.trim();
    } catch {
      return phone.trim();
    }
  }

  private getWebBaseUrl(): string {
    return (
      this.configService?.get<string>('intellix.appWebUrl') ||
      process.env.APP_WEB_URL ||
      'http://localhost:3000'
    ).replace(/\/$/, '');
  }

  private buildAcceptUrl(rawToken: string): string {
    return `${this.getWebBaseUrl()}/invitations/client/accept?token=${encodeURIComponent(rawToken)}`;
  }

  private buildPortalUrl(projectId: string): string {
    return `${this.getWebBaseUrl()}/client-portal?projectId=${encodeURIComponent(projectId)}`;
  }

  public mergeClientPermissions(
    partial?: Partial<ClientPermissionsMap> | string | null,
    role?: string,
  ): ClientPermissionsMap {
    let base: ClientPermissionsMap = { ...DEFAULT_CLIENT_PERMISSIONS };
    if (role === 'CLIENT_VIEWER') {
      base = {
        ...base,
        uploadFiles: false,
        addComments: false,
        submitTaskRequests: false,
        submitFeedback: false,
        approveDeliverables: false,
      };
    } else if (role === 'CLIENT_APPROVER') {
      base = {
        ...base,
        submitFeedback: true,
        approveDeliverables: true,
      };
    }

    if (!partial) return base;
    const parsed = typeof partial === 'string' ? JSON.parse(partial || '{}') : partial;
    return { ...base, ...parsed };
  }

  private async assertCanManageProjectClients(userId: string, projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, workspaceId: true, name: true, ownerId: true, deletedAt: true },
    });
    if (!project || project.deletedAt) {
      throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    if (project.ownerId === userId) {
      return project;
    }

    try {
      if (this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, projectId, 'manage_members');
        return project;
      }
    } catch {
      // Fallback to workspace permission check
    }

    await this.authz.assertPermission(userId, PermissionKey.PROJECT_MANAGE_CLIENTS, {
      workspaceId: project.workspaceId,
    });
    return project;
  }

  async listProjectClients(userId: string, projectId: string) {
    try {
      if (this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, projectId, 'view');
      }

      const [clients, invitations, approvals] = await Promise.all([
        this.prisma.projectClient.findMany({
          where: { projectId },
          include: {
            client: {
              select: {
                id: true,
                clientType: true,
                name: true,
                companyName: true,
                email: true,
                phoneNumber: true,
                contactPerson: true,
                designation: true,
                avatarUrl: true,
                logoUrl: true,
                internalNotes: true,
                status: true,
              },
            },
            contact: {
              select: {
                id: true,
                fullName: true,
                email: true,
                phoneNumber: true,
                designation: true,
                isPrimary: true,
                status: true,
              },
            },
            user: {
              select: {
                id: true,
                displayName: true,
                email: true,
                phoneNumber: true,
                lastActiveAt: true,
                avatarUrl: true,
              },
            },
          },
          orderBy: [{ createdAt: 'desc' }],
        }),
        this.prisma.clientInvitation.findMany({
          where: { projectId },
          orderBy: [{ createdAt: 'desc' }],
          take: 50,
          select: {
            id: true,
            clientId: true,
            contactId: true,
            fullName: true,
            companyName: true,
            email: true,
            phoneNumber: true,
            projectRole: true,
            permissionsJson: true,
            deliveryChannels: true,
            deliveryStatus: true,
            deliveryError: true,
            status: true,
            expiresAt: true,
            acceptedAt: true,
            createdAt: true,
          },
        }),
        this.prisma.clientApproval.findMany({
          where: { projectId },
          orderBy: [{ createdAt: 'desc' }],
          take: 30,
          include: {
            history: { orderBy: { createdAt: 'desc' } },
            client: { select: { id: true, name: true } },
            requester: { select: { id: true, displayName: true } },
            reviewer: { select: { id: true, displayName: true } },
          },
        }),
      ]);

      return {
        clients: clients.map((pc) => ({
          ...pc,
          permissions: this.mergeClientPermissions(pc.permissionsJson, pc.projectRole),
          pendingInvitation:
            invitations.find(
              (inv) =>
                inv.clientId === pc.clientId &&
                (inv.contactId === pc.contactId || (!inv.contactId && !pc.contactId)) &&
                inv.status === 'PENDING',
            ) || null,
        })),
        invitations,
        approvals,
      };
    } catch (err: any) {
      if (
        err.code === 'P1001' ||
        err.message?.includes('database server') ||
        isLocalRuntime()
      ) {
        return {
          clients: [],
          invitations: [],
          approvals: [],
        };
      }
      throw err;
    }
  }

  private async dispatchInvitationChannels(params: {
    invitationId: string;
    rawToken: string;
    phoneNumber?: string | null;
    email?: string | null;
    projectName: string;
    workspaceName: string;
    workspaceLogoUrl?: string | null;
    inviterName: string;
    clientName: string;
    personalMessage?: string | null;
    expiresAt: Date;
    sendViaWhatsapp?: boolean;
    sendViaEmail?: boolean;
  }) {
    const acceptUrl = this.buildAcceptUrl(params.rawToken);
    let routeWorkspaceId: string | null = null;
    try {
      const row = await this.prisma.clientInvitation.findUnique({ where: { id: params.invitationId }, select: { workspaceId: true } });
      routeWorkspaceId = row?.workspaceId || null;
    } catch {
      // Offline development store or no row yet: the platform channel is used
      routeWorkspaceId = null;
    }
    const channels: string[] = ['LINK'];
    let whatsappResult: any = null;
    let emailResult: any = null;

    if (params.sendViaWhatsapp && params.phoneNumber && this.intellixService) {
      channels.push('WHATSAPP');
      whatsappResult = await this.intellixService.sendClientInvitation(
        {
          recipientPhoneNumber: params.phoneNumber,
          workspaceId: routeWorkspaceId,
          projectName: params.projectName,
          inviterName: params.inviterName,
          clientName: params.clientName,
          acceptUrl,
        },
        params.invitationId,
      );
    }

    if (params.sendViaEmail && params.email && this.emailService) {
      channels.push('EMAIL');
      emailResult = await this.emailService.sendInvitationEmail({
        toEmail: params.email,
        workspaceName: `${params.workspaceName} — ${params.projectName}`,
        workspaceLogoUrl: params.workspaceLogoUrl,
        inviterName: params.inviterName,
        roleName: 'External Client',
        personalMessage: params.personalMessage,
        acceptUrl,
        expiresAt: params.expiresAt,
        workspaceId: routeWorkspaceId,
      });
    }

    const errors = [whatsappResult?.errorMessage, emailResult?.errorMessage].filter(Boolean);
    const anySent = Boolean(whatsappResult?.success || emailResult?.success);
    const deliveryStatus = anySent
      ? 'SENT'
      : errors.length > 0
        ? errors.some((e) => String(e).includes('not configured'))
          ? 'CONFIGURATION_ERROR'
          : 'FAILED'
        : 'LINK_READY';

    return {
      acceptUrl,
      channels: channels.join(','),
      deliveryStatus,
      deliveryError: errors.length > 0 ? errors.join(' | ') : null,
      providerMessageId:
        whatsappResult?.providerMessageId || emailResult?.providerMessageId || null,
      whatsappResult,
      emailResult,
    };
  }

  async attachExistingClient(userId: string, projectId: string, dto: AttachExistingClientDto) {
    const project = await this.assertCanManageProjectClients(userId, projectId);

    const client = await this.prisma.client.findUnique({
      where: { id: dto.clientId },
      include: { contacts: { where: { status: 'ACTIVE' } } },
    });
    if (!client || client.deletedAt || client.workspaceId !== project.workspaceId) {
      throw new NotFoundException({
        code: 'CLIENT_NOT_FOUND',
        message: 'Workspace client not found.',
      });
    }
    if (client.status !== 'ACTIVE') {
      throw new BadRequestException({
        code: 'CLIENT_INACTIVE',
        message: 'Only active clients can be attached to a project.',
      });
    }

    const contact = dto.contactId
      ? client.contacts.find((c) => c.id === dto.contactId)
      : client.contacts.find((c) => c.isPrimary) || client.contacts[0] || null;

    const projectRole = dto.projectRole || 'EXTERNAL_CLIENT';
    const permissions = this.mergeClientPermissions(
      {
        ...dto.permissions,
        ...(dto.receiveWhatsappUpdates !== undefined
          ? { receiveWhatsappUpdates: dto.receiveWhatsappUpdates }
          : {}),
        ...(dto.receiveEmailUpdates !== undefined
          ? { receiveEmailUpdates: dto.receiveEmailUpdates }
          : {}),
      },
      projectRole,
    );

    const targetUserId = contact?.userId || client.userId || null;
    const existingLink = await this.prisma.projectClient.findFirst({
      where: {
        projectId,
        clientId: client.id,
        contactId: contact?.id || null,
      },
    });

    const projectClient = existingLink
      ? await this.prisma.projectClient.update({
          where: { id: existingLink.id },
          data: {
            projectRole,
            status: targetUserId
              ? 'ACTIVE'
              : existingLink.status === 'REVOKED'
                ? 'INVITED'
                : existingLink.status,
            userId: targetUserId || existingLink.userId,
            permissionsJson: JSON.stringify(permissions),
            notificationFrequency: dto.notificationFrequency || 'INSTANT',
            receiveWhatsappUpdates: permissions.receiveWhatsappUpdates,
            receiveEmailUpdates: permissions.receiveEmailUpdates,
          },
        })
      : await this.prisma.projectClient.create({
          data: {
            workspaceId: project.workspaceId,
            projectId,
            clientId: client.id,
            contactId: contact?.id || null,
            userId: targetUserId,
            projectRole,
            status: targetUserId ? 'ACTIVE' : 'INVITED',
            permissionsJson: JSON.stringify(permissions),
            notificationFrequency: dto.notificationFrequency || 'INSTANT',
            receiveWhatsappUpdates: permissions.receiveWhatsappUpdates,
            receiveEmailUpdates: permissions.receiveEmailUpdates,
            addedBy: userId,
          },
        });

    let invitationResult: any = null;
    if (dto.sendInviteNotification !== false || !targetUserId) {
      invitationResult = await this.createInvitationForProjectClient(userId, project, {
        client,
        contactId: contact?.id || null,
        fullName: contact?.fullName || client.contactPerson || client.name,
        email: contact?.email || client.email,
        phoneNumber: contact?.phoneNumber || client.phoneNumber,
        projectRole,
        permissions,
        personalMessage: dto.personalMessage,
        sendViaWhatsapp: dto.sendViaWhatsapp ?? false,
        sendViaEmail: dto.sendViaEmail ?? Boolean(contact?.email || client.email),
      });
    }

    await this.projectCollaboration?.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.client.attached',
      entityType: 'client',
      entityId: client.id,
      newValue: client.name,
    });

    await this.audit.logEvent({
      userId,
      workspaceId: project.workspaceId,
      action: 'project.client.attached',
      resourceType: 'project_client',
      resourceId: projectClient.id,
      newValues: { projectId, clientId: client.id, projectRole },
    });

    return {
      projectClient: { ...projectClient, permissions },
      invitation: invitationResult,
    };
  }

  /**
   * One client contact with access to several projects. Reuses an existing client organization or
   * contact instead of creating a duplicate, and never creates an employee or membership.
   */
  async createClientAccount(
    userId: string,
    workspaceId: string,
    dto: {
      name: string;
      companyName?: string;
      contactPerson: string;
      designation?: string;
      email?: string;
      phoneNumber?: string;
      clientId?: string;
      projectIds: string[];
      projectRole?: string;
      permissions?: Record<string, boolean>;
      personalMessage?: string;
      sendViaWhatsapp?: boolean;
      sendViaEmail?: boolean;
    },
  ) {
    const projects = [];
    for (const id of dto.projectIds) {
      const project = await this.assertCanManageProjectClients(userId, id);
      if (project.workspaceId !== workspaceId) {
        throw new BadRequestException({
          code: 'INVALID_WORKSPACE_REFERENCE',
          message: 'One or more selected projects do not belong to this workspace.',
        });
      }
      projects.push(project);
    }
    const email = dto.email?.trim().toLowerCase() || null;
    const phone = this.normalizePhone(dto.phoneNumber);
    const unknown = Object.keys(dto.permissions || {}).filter(
      (k) => !(k in DEFAULT_CLIENT_PERMISSIONS),
    );
    if (unknown.length) throw new BadRequestException(`Unknown client permission: ${unknown[0]}`);
    const projectRole = dto.projectRole || 'EXTERNAL_CLIENT';
    const permissions = this.mergeClientPermissions(dto.permissions, projectRole);

    const { client, contact, reusedContact } = await this.resolveClientContact(
      userId,
      workspaceId,
      { ...dto, email, phone },
    );
    let first: any = null;
    for (const [index, project] of projects.entries()) {
      const link = await this.prisma.projectClient.findFirst({
        where: { projectId: project.id, clientId: client.id, contactId: contact.id },
      });
      const data = {
        projectRole,
        permissionsJson: JSON.stringify(permissions),
        receiveWhatsappUpdates: permissions.receiveWhatsappUpdates,
        receiveEmailUpdates: permissions.receiveEmailUpdates,
      };
      if (link) {
        await this.prisma.projectClient.update({
          where: { id: link.id },
          data: { ...data, ...(link.status === 'REVOKED' ? { status: 'INVITED' } : {}) },
        });
      } else {
        await this.prisma.projectClient.create({
          data: {
            ...data,
            workspaceId,
            projectId: project.id,
            clientId: client.id,
            contactId: contact.id,
            userId: contact.userId,
            status: contact.userId ? 'ACTIVE' : 'INVITED',
            notificationFrequency: 'INSTANT',
            addedBy: userId,
          },
        });
      }
      if (contact.userId) continue; // already onboarded: access is live, nothing to accept
      // One message per person: the other projects are unlocked by the same acceptance
      const inv = await this.createInvitationForProjectClient(userId, project, {
        client,
        contactId: contact.id,
        fullName: contact.fullName,
        email,
        phoneNumber: phone,
        projectRole,
        permissions,
        personalMessage: dto.personalMessage,
        sendViaWhatsapp: index === 0 && dto.sendViaWhatsapp,
        sendViaEmail: index === 0 && dto.sendViaEmail,
      });
      first = first || inv;
    }
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'client.account.created',
      resourceType: 'client_contact',
      resourceId: contact.id,
      newValues: { clientId: client.id, projectIds: dto.projectIds, projectRole, reusedContact },
    });
    return {
      client,
      contact,
      reusedContact,
      acceptUrl: (first?.acceptUrl as string) || null,
      delivery: first
        ? {
            status: String(first.deliveryStatus),
            channels: String(first.deliveryChannels),
            error: first.deliveryError || null,
          }
        : null,
    };
  }

  private async resolveClientContact(
    userId: string,
    workspaceId: string,
    dto: {
      name: string;
      companyName?: string;
      contactPerson?: string;
      designation?: string;
      clientId?: string;
      clientType?: string;
      email: string | null;
      phone: string | null;
    },
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        const match = [
          ...(dto.email ? [{ email: dto.email }] : []),
          ...(dto.phone ? [{ phoneNumber: dto.phone }] : []),
        ];
        const existing = match.length
          ? await tx.clientContact.findFirst({
              where: {
                workspaceId,
                OR: match,
                status: { not: 'REVOKED' },
                ...(dto.clientId ? { clientId: dto.clientId } : {}),
                client: { deletedAt: null },
              },
              include: { client: true },
            })
          : null;
        if (existing) {
          return { client: existing.client, contact: existing, reusedContact: true };
        }
        let client = dto.clientId
          ? await tx.client.findFirst({ where: { id: dto.clientId, workspaceId, deletedAt: null } })
          : dto.companyName?.trim()
            ? await tx.client.findFirst({
                where: {
                  workspaceId,
                  deletedAt: null,
                  companyName: { equals: dto.companyName.trim(), mode: 'insensitive' },
                },
              })
            : null;
        if (dto.clientId && !client) {
          throw new BadRequestException({
            code: 'INVALID_WORKSPACE_REFERENCE',
            message: 'The selected client does not belong to this workspace.',
          });
        }
        const isPrimary = !client;
        if (!client) await this.entitlements?.assertCapacity(workspaceId, 'clients_max');
        client =
          client ||
          (await tx.client.create({
            data: {
              workspaceId,
              clientType: dto.clientType || (dto.companyName ? 'COMPANY' : 'INDIVIDUAL'),
              name: dto.name.trim(),
              companyName: dto.companyName?.trim() || null,
              email: dto.email,
              phoneNumber: dto.phone,
              contactPerson: dto.contactPerson?.trim() || dto.name.trim(),
              designation: dto.designation?.trim() || null,
              status: 'ACTIVE',
              createdBy: userId,
            },
          }));
        const contact = await tx.clientContact.create({
          data: {
            workspaceId,
            clientId: client.id,
            fullName: dto.contactPerson?.trim() || dto.name.trim(),
            email: dto.email,
            phoneNumber: dto.phone,
            designation: dto.designation?.trim() || null,
            isPrimary,
            status: 'ACTIVE',
          },
        });
        return { client, contact, reusedContact: false };
      },
      { isolationLevel: 'Serializable' },
    );
  }

  async inviteNewClient(userId: string, projectId: string, dto: InviteNewProjectClientDto) {
    const project = await this.assertCanManageProjectClients(userId, projectId);

    const email = dto.email?.trim().toLowerCase() || null;
    const phone = this.normalizePhone(dto.phoneNumber);
    if (!email && !phone && !dto.contactPerson) {
      throw new BadRequestException({
        code: 'CLIENT_CONTACT_REQUIRED',
        message:
          'Provide at least an email address or WhatsApp mobile number to invite the client.',
      });
    }

    // Reuses an existing contact or company; never creates an Employee or WorkspaceMembership
    const { client, contact } = await this.resolveClientContact(userId, project.workspaceId, {
      ...dto,
      email,
      phone,
    });

    const projectRole = dto.projectRole || 'EXTERNAL_CLIENT';
    const permissions = this.mergeClientPermissions(
      {
        ...dto.permissions,
        ...(dto.receiveWhatsappUpdates !== undefined
          ? { receiveWhatsappUpdates: dto.receiveWhatsappUpdates }
          : {}),
        ...(dto.receiveEmailUpdates !== undefined
          ? { receiveEmailUpdates: dto.receiveEmailUpdates }
          : {}),
      },
      projectRole,
    );

    const access = {
      projectRole,
      permissionsJson: JSON.stringify(permissions),
      notificationFrequency: dto.notificationFrequency || 'INSTANT',
      receiveWhatsappUpdates: permissions.receiveWhatsappUpdates,
      receiveEmailUpdates: permissions.receiveEmailUpdates,
    };
    const linked = await this.prisma.projectClient.findFirst({
      where: { projectId, clientId: client.id, contactId: contact.id },
    });
    const projectClient = linked
      ? await this.prisma.projectClient.update({ where: { id: linked.id }, data: access })
      : await this.prisma.projectClient.create({
          data: {
            ...access,
            workspaceId: project.workspaceId,
            projectId,
            clientId: client.id,
            contactId: contact.id,
            userId: contact.userId,
            status: contact.userId ? 'ACTIVE' : 'INVITED',
            addedBy: userId,
          },
        });

    const invitation = await this.createInvitationForProjectClient(userId, project, {
      client,
      contactId: contact.id,
      fullName: contact.fullName,
      email,
      phoneNumber: phone,
      projectRole,
      permissions,
      personalMessage: dto.personalMessage,
      expiresInDays: dto.expiresInDays ? Number(dto.expiresInDays) : 14,
      sendViaWhatsapp: dto.sendViaWhatsapp ?? Boolean(phone),
      sendViaEmail: dto.sendViaEmail ?? Boolean(email),
    });

    await this.projectCollaboration?.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.client.invited',
      entityType: 'client',
      entityId: client.id,
      newValue: `${client.name} (${contact.fullName})`,
    });

    return {
      client,
      contact,
      projectClient: { ...projectClient, permissions },
      invitation,
    };
  }

  private async createInvitationForProjectClient(
    userId: string,
    project: { id: string; workspaceId: string; name: string },
    opts: {
      client: { id: string; name: string; companyName?: string | null };
      contactId: string | null;
      fullName?: string | null;
      email?: string | null;
      phoneNumber?: string | null;
      projectRole: string;
      permissions: ClientPermissionsMap;
      personalMessage?: string | null;
      expiresInDays?: number;
      sendViaWhatsapp?: boolean;
      sendViaEmail?: boolean;
    },
  ) {
    // Revoke earlier pending invitations for same contact/client on project
    await this.prisma.clientInvitation.updateMany({
      where: {
        projectId: project.id,
        clientId: opts.client.id,
        contactId: opts.contactId,
        status: 'PENDING',
      },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const ttlDays = Math.min(Math.max(opts.expiresInDays || 14, 1), 90);
    const expiresAt = new Date(Date.now() + ttlDays * 86400000);

    const [inviter, workspace] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { displayName: true } }),
      this.prisma.workspace.findUnique({
        where: { id: project.workspaceId },
        select: { name: true, logoUrl: true },
      }),
    ]);

    const inv = await this.prisma.clientInvitation.create({
      data: {
        workspaceId: project.workspaceId,
        projectId: project.id,
        clientId: opts.client.id,
        contactId: opts.contactId,
        fullName: opts.fullName || opts.client.name,
        companyName: opts.client.companyName || null,
        email: opts.email || null,
        phoneNumber: opts.phoneNumber || null,
        projectRole: opts.projectRole,
        permissionsJson: JSON.stringify(opts.permissions),
        personalMessage: opts.personalMessage?.trim() || null,
        tokenHash,
        status: 'PENDING',
        expiresAt,
        invitedBy: userId,
      },
    });

    const delivery = await this.dispatchInvitationChannels({
      invitationId: inv.id,
      rawToken,
      phoneNumber: opts.phoneNumber,
      email: opts.email,
      projectName: project.name,
      workspaceName: workspace?.name || 'Workspace',
      workspaceLogoUrl: workspace?.logoUrl,
      inviterName: inviter?.displayName || 'Project Manager',
      clientName: opts.fullName || opts.client.name,
      personalMessage: opts.personalMessage,
      expiresAt,
      sendViaWhatsapp: opts.sendViaWhatsapp,
      sendViaEmail: opts.sendViaEmail,
    });

    const updated = await this.prisma.clientInvitation.update({
      where: { id: inv.id },
      data: {
        deliveryChannels: delivery.channels,
        deliveryStatus: delivery.deliveryStatus,
        deliveryError: delivery.deliveryError,
        providerMessageId: delivery.providerMessageId,
      },
    });

    return {
      ...updated,
      acceptUrl: delivery.acceptUrl,
      rawToken,
      delivery,
    };
  }

  async resendClientInvitation(userId: string, projectId: string, invitationId: string) {
    const project = await this.assertCanManageProjectClients(userId, projectId);
    const inv = await this.prisma.clientInvitation.findUnique({
      where: { id: invitationId },
      include: { client: true },
    });
    if (!inv || inv.projectId !== projectId) {
      throw new NotFoundException({
        code: 'CLIENT_INVITATION_NOT_FOUND',
        message: 'Invitation not found.',
      });
    }
    if (inv.status === 'ACCEPTED') {
      throw new BadRequestException({
        code: 'INVITATION_ALREADY_ACCEPTED',
        message: 'Client has already accepted.',
      });
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 14 * 86400000);

    const [inviter, workspace] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { displayName: true } }),
      this.prisma.workspace.findUnique({
        where: { id: project.workspaceId },
        select: { name: true, logoUrl: true },
      }),
    ]);

    const delivery = await this.dispatchInvitationChannels({
      invitationId: inv.id,
      rawToken,
      phoneNumber: inv.phoneNumber,
      email: inv.email,
      projectName: project.name,
      workspaceName: workspace?.name || 'Workspace',
      workspaceLogoUrl: workspace?.logoUrl,
      inviterName: inviter?.displayName || 'Project Manager',
      clientName: inv.fullName || inv.client.name,
      personalMessage: inv.personalMessage,
      expiresAt,
      sendViaWhatsapp: inv.deliveryChannels.includes('WHATSAPP') || Boolean(inv.phoneNumber),
      sendViaEmail: inv.deliveryChannels.includes('EMAIL') || Boolean(inv.email),
    });

    const updated = await this.prisma.clientInvitation.update({
      where: { id: inv.id },
      data: {
        tokenHash,
        expiresAt,
        status: 'PENDING',
        revokedAt: null,
        deliveryStatus: delivery.deliveryStatus,
        deliveryError: delivery.deliveryError,
        providerMessageId: delivery.providerMessageId,
      },
    });

    return { ...updated, acceptUrl: delivery.acceptUrl, delivery };
  }

  async revokeClientInvitation(userId: string, projectId: string, invitationId: string) {
    const project = await this.assertCanManageProjectClients(userId, projectId);
    const inv = await this.prisma.clientInvitation.findUnique({ where: { id: invitationId } });
    if (!inv || inv.projectId !== projectId) {
      throw new NotFoundException({
        code: 'CLIENT_INVITATION_NOT_FOUND',
        message: 'Invitation not found.',
      });
    }

    const updated = await this.prisma.clientInvitation.update({
      where: { id: invitationId },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });

    await this.projectCollaboration?.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.client.invitation_revoked',
      entityType: 'client_invitation',
      entityId: invitationId,
    });

    return updated;
  }

  async updateProjectClient(
    userId: string,
    projectId: string,
    projectClientId: string,
    dto: UpdateProjectClientAccessDto,
  ) {
    const project = await this.assertCanManageProjectClients(userId, projectId);

    const existing = await this.prisma.projectClient.findUnique({ where: { id: projectClientId } });
    if (!existing || existing.projectId !== projectId) {
      throw new NotFoundException({
        code: 'PROJECT_CLIENT_NOT_FOUND',
        message: 'Project client link not found.',
      });
    }

    const nextRole = dto.projectRole || existing.projectRole;
    const nextPermissions = dto.permissions
      ? this.mergeClientPermissions(
          {
            ...this.mergeClientPermissions(existing.permissionsJson, existing.projectRole),
            ...dto.permissions,
          },
          nextRole,
        )
      : this.mergeClientPermissions(existing.permissionsJson, nextRole);

    if (dto.receiveWhatsappUpdates !== undefined) {
      nextPermissions.receiveWhatsappUpdates = dto.receiveWhatsappUpdates;
    }
    if (dto.receiveEmailUpdates !== undefined) {
      nextPermissions.receiveEmailUpdates = dto.receiveEmailUpdates;
    }

    const updated = await this.prisma.projectClient.update({
      where: { id: projectClientId },
      data: {
        projectRole: nextRole,
        status: dto.status,
        permissionsJson: JSON.stringify(nextPermissions),
        notificationFrequency: dto.notificationFrequency,
        receiveWhatsappUpdates: nextPermissions.receiveWhatsappUpdates,
        receiveEmailUpdates: nextPermissions.receiveEmailUpdates,
      },
    });

    await this.projectCollaboration?.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.client.permissions_updated',
      entityType: 'project_client',
      entityId: projectClientId,
      newValue: dto.status ? `Role ${nextRole} (${dto.status})` : nextRole,
    });

    await this.audit.logEvent({
      userId,
      workspaceId: project.workspaceId,
      action: 'project.client.updated',
      resourceType: 'project_client',
      resourceId: projectClientId,
      newValues: { status: updated.status, projectRole: nextRole },
    });

    if (updated.status !== existing.status) await refreshSignOffsOfClient(this.prisma, existing.clientId, projectId);

    return { ...updated, permissions: nextPermissions };
  }

  async removeProjectClient(userId: string, projectId: string, projectClientId: string) {
    const project = await this.assertCanManageProjectClients(userId, projectId);
    const existing = await this.prisma.projectClient.findUnique({
      where: { id: projectClientId },
      include: { client: { select: { name: true } } },
    });
    if (!existing || existing.projectId !== projectId) {
      throw new NotFoundException({
        code: 'PROJECT_CLIENT_NOT_FOUND',
        message: 'Project client link not found.',
      });
    }

    // Revoke any pending invitations + revoke access immediately
    await this.prisma.$transaction([
      this.prisma.clientInvitation.updateMany({
        where: {
          projectId,
          clientId: existing.clientId,
          contactId: existing.contactId,
          status: 'PENDING',
        },
        data: { status: 'REVOKED', revokedAt: new Date() },
      }),
      this.prisma.projectClient.update({
        where: { id: projectClientId },
        data: { status: 'REVOKED' },
      }),
    ]);
    await refreshSignOffsOfClient(this.prisma, existing.clientId, projectId);

    await this.projectCollaboration?.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.client.removed',
      entityType: 'client',
      entityId: existing.clientId,
      previousValue: existing.client.name,
    });

    return { success: true };
  }

  /**
   * Public token verification preview for Client Invitation link.
   */
  async verifyClientInvitationToken(rawToken: string) {
    if (!rawToken?.trim()) {
      throw new BadRequestException({
        code: 'INVALID_TOKEN',
        message: 'Invitation token is required.',
      });
    }
    const tokenHash = crypto.createHash('sha256').update(rawToken.trim()).digest('hex');

    const inv = await this.prisma.clientInvitation.findFirst({
      where: { tokenHash },
      include: {
        project: {
          select: {
            id: true,
            name: true,
            description: true,
            icon: true,
            color: true,
            status: true,
          },
        },
        workspace: {
          select: { id: true, name: true, logoUrl: true, brandName: true, brandColor: true },
        },
        client: {
          select: { id: true, name: true, companyName: true, clientType: true, logoUrl: true },
        },
        inviter: { select: { id: true, displayName: true, avatarUrl: true } },
      },
    });

    if (!inv) {
      throw new NotFoundException({
        code: 'INVITATION_NOT_FOUND',
        message: 'Invalid invitation link.',
      });
    }

    let computedStatus = inv.status;
    if (inv.status === 'PENDING' && inv.expiresAt < new Date()) {
      computedStatus = 'EXPIRED';
      await this.prisma.clientInvitation.update({
        where: { id: inv.id },
        data: { status: 'EXPIRED' },
      });
    }

    return {
      id: inv.id,
      status: computedStatus,
      fullName: inv.fullName,
      companyName: inv.companyName,
      maskedPhone: inv.phoneNumber
        ? `${inv.phoneNumber.slice(0, 3)}••••${inv.phoneNumber.slice(-4)}`
        : null,
      email: inv.email,
      projectRole: inv.projectRole,
      personalMessage: inv.personalMessage,
      expiresAt: inv.expiresAt,
      project: inv.project,
      workspace: inv.workspace,
      client: inv.client,
      inviter: inv.inviter,
    };
  }

  /**
   * Authenticated acceptance of a client invitation.
   * Strictly links or updates User as EXTERNAL_CLIENT (or preserves existing account) WITHOUT creating any internal workspace or Employee record!
   */
  async acceptClientInvitation(userId: string, rawToken: string, dto?: AcceptClientInvitationDto) {
    const tokenHash = crypto.createHash('sha256').update(rawToken.trim()).digest('hex');

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'Authenticated user not found.',
      });
    }

    const result = await this.prisma.$transaction(
      async (tx) => {
        const inv = await tx.clientInvitation.findFirst({
          where: { tokenHash },
          include: {
            project: { select: { id: true, workspaceId: true, name: true, ownerId: true } },
            client: { select: { id: true, name: true } },
          },
        });

        if (!inv) {
          throw new NotFoundException({
            code: 'INVITATION_NOT_FOUND',
            message: 'Invitation not found.',
          });
        }
        if (inv.status === 'REVOKED') {
          throw new ForbiddenException({
            code: 'INVITATION_REVOKED',
            message: 'This invitation has been revoked.',
          });
        }
        if (inv.status === 'ACCEPTED') {
          throw new BadRequestException({
            code: 'INVITATION_ALREADY_ACCEPTED',
            message: 'Invitation already accepted.',
          });
        }
        if (inv.expiresAt < new Date() || inv.status === 'EXPIRED') {
          await tx.clientInvitation.update({ where: { id: inv.id }, data: { status: 'EXPIRED' } });
          throw new BadRequestException({
            code: 'INVITATION_EXPIRED',
            message: 'This invitation has expired.',
          });
        }

        // Verify phone/email match when invitation explicitly targets an identity
        const verified = verifiedIdentity(user);
        assertInvitationRecipient(
          { phone: this.normalizePhone(inv.phoneNumber), email: inv.email },
          { phone: this.normalizePhone(verified.phone), email: verified.email },
          'IDENTITY_MISMATCH',
        );

        // Ensure external client User profile gets displayName/onboardingCompletedAt WITHOUT creating any Employee or internal WorkspaceMembership!
        const hasInternalMembership = await tx.workspaceMembership.count({
          where: { userId, status: 'ACTIVE', workspace: { type: { not: 'PERSONAL' } } },
        });
        const nextAccountType = hasInternalMembership > 0 ? 'HYBRID' : 'EXTERNAL_CLIENT';

        await tx.user.update({
          where: { id: userId },
          data: {
            displayName:
              user.displayName || dto?.displayName?.trim() || inv.fullName || inv.client.name,
            accountType:
              user.accountType === 'INTERNAL' && hasInternalMembership > 0
                ? 'HYBRID'
                : nextAccountType,
            onboardingCompletedAt: user.onboardingCompletedAt || new Date(),
          },
        });

        await tx.client.update({
          where: { id: inv.clientId },
          data: { userId: inv.contactId ? undefined : userId },
        });

        if (inv.contactId) {
          await tx.clientContact.update({
            where: { id: inv.contactId },
            data: { userId, status: 'ACTIVE' },
          });
        }

        const existingPc = await tx.projectClient.findFirst({
          where: {
            projectId: inv.projectId,
            clientId: inv.clientId,
            contactId: inv.contactId,
          },
        });

        const projectClient = existingPc
          ? await tx.projectClient.update({
              where: { id: existingPc.id },
              data: {
                userId,
                status: 'ACTIVE',
                projectRole: inv.projectRole,
                permissionsJson: inv.permissionsJson,
                lastActiveAt: new Date(),
              },
            })
          : await tx.projectClient.create({
              data: {
                workspaceId: inv.workspaceId,
                projectId: inv.projectId,
                clientId: inv.clientId,
                contactId: inv.contactId,
                userId,
                projectRole: inv.projectRole,
                status: 'ACTIVE',
                permissionsJson: inv.permissionsJson,
                lastActiveAt: new Date(),
              },
            });

        // The same proven contact may have been given several projects: unlock all of them at once
        if (inv.contactId && typeof (tx as any).projectClient?.updateMany === 'function') {
          await tx.projectClient.updateMany({
            where: {
              workspaceId: inv.workspaceId,
              clientId: inv.clientId,
              contactId: inv.contactId,
              status: 'INVITED',
            },
            data: { userId, status: 'ACTIVE', lastActiveAt: new Date() },
          });
          await tx.clientInvitation.updateMany({
            where: {
              workspaceId: inv.workspaceId,
              clientId: inv.clientId,
              contactId: inv.contactId,
              status: 'PENDING',
              id: { not: inv.id },
            },
            data: { status: 'ACCEPTED', acceptedByUserId: userId, acceptedAt: new Date() },
          });
        }

        const updatedInv = await tx.clientInvitation.update({
          where: { id: inv.id },
          data: {
            status: 'ACCEPTED',
            acceptedByUserId: userId,
            acceptedAt: new Date(),
          },
        });

        return {
          inv: updatedInv,
          projectClient,
          project: inv.project,
          clientName: inv.fullName || inv.client.name,
        };
      },
      { isolationLevel: 'Serializable' },
    );

    await this.projectCollaboration?.logProjectActivity({
      workspaceId: result.project.workspaceId,
      projectId: result.project.id,
      actorId: userId,
      activityType: 'project.client.accepted',
      entityType: 'client',
      entityId: result.projectClient.clientId,
      newValue: result.clientName,
      visibility: 'CLIENT_VISIBLE',
    });

    await this.outboxService?.recordEvent({
      eventType: 'client.invitation.accepted',
      workspaceId: result.project.workspaceId,
      actorId: userId,
      resourceType: 'project',
      resourceId: result.project.id,
      resourceVersion: 1,
      data: {
        projectId: result.project.id,
        projectName: result.project.name,
        clientId: result.projectClient.clientId,
        clientName: result.clientName,
        invitedBy: result.inv.invitedBy,
      },
    });

    return {
      accepted: true,
      projectId: result.project.id,
      projectClientId: result.projectClient.id,
      redirectUrl: `/client-portal?projectId=${encodeURIComponent(result.project.id)}`,
    };
  }

  /**
   * Requests client feedback or deliverable approval on a Task, Milestone, File, or Deliverable.
   */
  async createClientApprovalRequest(
    userId: string,
    projectId: string,
    dto: CreateClientApprovalRequestDto,
  ) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, workspaceId: true, name: true, ownerId: true, deletedAt: true },
    });
    if (!project || project.deletedAt) {
      throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    if (this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, projectId, 'view');
    }
    if (project.ownerId !== userId) {
      await this.authz
        .assertPermission(userId, PermissionKey.PROJECT_REQUEST_CLIENT_APPROVAL, {
          workspaceId: project.workspaceId,
        })
        .catch(async () => {
          if (this.projectAccess) {
            await this.projectAccess.assertProjectAction(userId, projectId, 'edit_project');
          }
        });
    }

    if (dto.clientId) {
      const linked = await this.prisma.projectClient.count({
        where: { projectId, clientId: dto.clientId, status: { in: ['ACTIVE', 'INVITED'] }, client: { status: 'ACTIVE' } },
      });
      if (!linked) {
        throw new BadRequestException({ code: 'CLIENT_NOT_ON_PROJECT', message: 'This client is not on the project, so they could not answer.' });
      }
    }

    const target = { projectId, entityType: dto.entityType, entityId: dto.entityId };
    const { approvals, asked } = await this.prisma.$transaction(async (tx) => {
      await lockSignOff(tx, target);
      // PHX-022: a question about a task is about its current completion cycle; open questions of an earlier cycle
      // are no longer answerable and do not stand in for a new one
      const cycle = await currentCycle(tx, target);
      // "All clients" asks each of them, so one answer never speaks for the others. One open question per client:
      // a second delivery of the same request finds the first one.
      const reviewers: Array<string | null> = dto.clientId ? [dto.clientId] : await this.clientsWhoMayApprove(tx, target);
      if (!reviewers.length) reviewers.push(null);
      const open = await tx.clientApproval.findMany({
        where: {
          ...target,
          approvalStageId: null,
          status: 'AWAITING_CLIENT_APPROVAL',
          ...inCycle(cycle),
        },
        include: { history: true, requester: { select: { id: true, displayName: true } } },
        orderBy: { requestedAt: 'asc' },
      });
      const missing = reviewers.filter((id) => !open.some((o) => o.clientId === id));
      const standing = open.filter((o) => reviewers.includes(o.clientId));
      if (!missing.length) return { approvals: standing, asked: [] as typeof open };

      // Ensure underlying Task or Milestone becomes visible to clients and records AWAITING_CLIENT_APPROVAL
      if (dto.entityType === 'TASK') {
        const task = await tx.task.findUnique({ where: { id: dto.entityId } });
        if (!task || task.projectId !== projectId) {
          throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Project task not found.' });
        }
        await tx.task.update({
          where: { id: task.id },
          data: {
            requiresClientApproval: true,
            visibility: task.visibility === 'INTERNAL_ONLY' ? 'CLIENT_VISIBLE' : task.visibility,
          },
        });
      } else if (dto.entityType === 'MILESTONE') {
        const ms = await tx.milestone.findUnique({ where: { id: dto.entityId } });
        if (!ms || ms.projectId !== projectId) {
          throw new NotFoundException({
            code: 'MILESTONE_NOT_FOUND',
            message: 'Project milestone not found.',
          });
        }
        await tx.milestone.update({
          where: { id: ms.id },
          data: {
            requiresClientApproval: true,
            visibility: ms.visibility === 'INTERNAL_ONLY' ? 'CLIENT_VISIBLE' : ms.visibility,
          },
        });
      } else if (dto.entityType === 'FILE') {
        const file = await tx.projectAttachment.findUnique({ where: { id: dto.entityId } });
        if (file && file.projectId === projectId) {
          await tx.projectAttachment.update({
            where: { id: file.id },
            data: {
              visibility: file.visibility === 'INTERNAL_ONLY' ? 'CLIENT_VISIBLE' : file.visibility,
            },
          });
        }
      }

      const asked: typeof open = [];
      for (const clientId of missing) {
        const created = await tx.clientApproval.create({
          data: {
            workspaceId: project.workspaceId,
            projectId,
            clientId,
            entityType: dto.entityType,
            entityId: dto.entityId,
            title: dto.title.trim(),
            description: dto.description?.trim() || null,
            status: 'AWAITING_CLIENT_APPROVAL',
            requestedById: userId,
            supportingFileIds: dto.supportingFileIds?.length ? JSON.stringify(dto.supportingFileIds) : null,
            completionCycle: cycle,
          },
        });
        await tx.clientApprovalHistory.create({
          data: {
            approvalId: created.id,
            actorId: userId,
            action: 'REQUESTED',
            comment: dto.description?.trim() || null,
            supportingFileIds: dto.supportingFileIds?.length ? JSON.stringify(dto.supportingFileIds) : null,
          },
        });
        asked.push(
          await tx.clientApproval.findUniqueOrThrow({
            where: { id: created.id },
            include: { history: true, requester: { select: { id: true, displayName: true } } },
          }),
        );
      }
      await refreshSignOff(tx, target);
      return { approvals: [...standing, ...asked], asked };
    });
    // One request in the answer, as before; `approvals` lists one per client
    const answer = { ...(asked[0] || approvals[0]), approvals };

    // Everybody was already asked, and has not answered yet
    if (!asked.length) return answer;

    await this.projectCollaboration?.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'client.approval.requested',
      entityType: dto.entityType.toLowerCase(),
      entityId: dto.entityId,
      newValue: dto.title.trim(),
      visibility: 'CLIENT_VISIBLE',
    });

    await this.projectProgress?.recalculateProjectProgress(projectId);

    // Dispatch authorized notification to client users (in-app + configured WhatsApp/Email)
    for (const approval of asked)
      await this.notifyProjectClients({
        workspaceId: project.workspaceId,
        projectId,
        projectName: project.name,
        clientId: approval.clientId,
        eventType: 'client.approval.requested',
        title: `Approval Requested: ${dto.title}`,
        body: `Please review and respond to ${dto.entityType.toLowerCase()} deliverable "${dto.title}" on ${project.name}.`,
        deduplicationPrefix: `approval_req:${approval.id}`,
        isImportant: true,
      });

    return answer;
  }

  /** The clients of a project who can open a deliverable in the portal and sign it off. */
  private async clientsWhoMayApprove(tx: Prisma.TransactionClient, t: SignOffTarget): Promise<string[]> {
    const links = await tx.projectClient.findMany({
      where: { projectId: t.projectId, status: 'ACTIVE', userId: { not: null }, client: { status: 'ACTIVE', deletedAt: null } },
      select: { clientId: true, projectRole: true, permissionsJson: true },
      orderBy: { createdAt: 'asc' },
    });
    const select = { visibility: true, visibleClientIds: true } as const;
    const shared =
      t.entityType === 'TASK'
        ? await tx.task.findUnique({ where: { id: t.entityId }, select })
        : t.entityType === 'MILESTONE'
          ? await tx.milestone.findUnique({ where: { id: t.entityId }, select })
          : null;
    const only: string[] | null = shared?.visibility === 'SELECTED_CLIENTS' && shared.visibleClientIds ? JSON.parse(shared.visibleClientIds) : null;
    return [
      ...new Set(
        links
          .filter((l) => this.mergeClientPermissions(l.permissionsJson, l.projectRole).approveDeliverables && (!only || only.includes(l.clientId)))
          .map((l) => l.clientId),
      ),
    ];
  }

  async resubmitClientApproval(
    userId: string,
    projectId: string,
    approvalId: string,
    dto: ResubmitClientApprovalDto,
  ) {
    const approval = await this.prisma.clientApproval.findUnique({
      where: { id: approvalId },
      include: { project: { select: { id: true, workspaceId: true, name: true } } },
    });
    if (!approval || approval.projectId !== projectId) {
      throw new NotFoundException({
        code: 'CLIENT_APPROVAL_NOT_FOUND',
        message: 'Client approval item not found.',
      });
    }

    if (this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, projectId, 'create_edit_tasks');
    }
    if (approval.approvalStageId) {
      throw new ConflictException({ code: 'CLIENT_APPROVAL_IN_WORKFLOW', message: 'This belongs to an approval request. Submit that request again instead.' });
    }
    const pendingWithClient = () =>
      new ConflictException({ code: 'CLIENT_APPROVAL_PENDING', message: 'The client has not answered the last version yet.', approvalId });
    if (approval.status === 'AWAITING_CLIENT_APPROVAL') throw pendingWithClient();

    const updated = await this.prisma.$transaction(async (tx) => {
      await lockSignOff(tx, approval);
      // PHX-022: a resubmission asks about the task as it is now, so it belongs to the task's current cycle. Within a
      // cycle the other clients' answers stay as they are (decision of 14 Dec).
      const cycle = await currentCycle(tx, approval);
      // The next review cycle starts once, and only after the last one was answered
      const started = await tx.clientApproval.updateMany({
        where: { id: approvalId, status: approval.status, submissionCount: approval.submissionCount },
        data: {
          completionCycle: cycle,
          status: 'AWAITING_CLIENT_APPROVAL',
          reviewedByUserId: null,
          reviewedAt: null,
          submissionCount: { increment: 1 },
          supportingFileIds: dto.supportingFileIds?.length
            ? JSON.stringify(dto.supportingFileIds)
            : approval.supportingFileIds,
        },
      });
      if (!started.count) throw pendingWithClient();

      await tx.clientApprovalHistory.create({
        data: {
          approvalId,
          actorId: userId,
          action: 'RESUBMITTED',
          comment: dto.note?.trim() || null,
          supportingFileIds: dto.supportingFileIds?.length
            ? JSON.stringify(dto.supportingFileIds)
            : null,
        },
      });

      await refreshSignOff(tx, approval);

      return tx.clientApproval.findUnique({
        where: { id: approvalId },
        include: { history: { orderBy: { createdAt: 'desc' } } },
      });
    });

    await this.notifyProjectClients({
      workspaceId: approval.workspaceId,
      projectId,
      projectName: approval.project.name,
      clientId: approval.clientId,
      eventType: 'client.approval.requested',
      title: `Deliverable Resubmitted: ${approval.title}`,
      body:
        dto.note?.trim() ||
        `Deliverable "${approval.title}" was updated and resubmitted for your review.`,
      deduplicationPrefix: `approval_resubmit:${approvalId}:${updated?.submissionCount || 2}`,
      isImportant: true,
    });

    return updated;
  }

  /**
   * Sends authorized project notifications strictly to eligible ACTIVE project clients
   * according to their permission flags & frequency preferences, avoiding duplicates.
   */
  async notifyProjectClients(params: {
    workspaceId: string;
    projectId: string;
    projectName: string;
    clientId?: string | null;
    eventType: string;
    title: string;
    body: string;
    deduplicationPrefix: string;
    isImportant?: boolean;
  }) {
    const projectClients = await this.prisma.projectClient.findMany({
      where: {
        projectId: params.projectId,
        status: 'ACTIVE',
        ...(params.clientId ? { clientId: params.clientId } : {}),
        client: { status: 'ACTIVE', deletedAt: null },
      },
      include: {
        client: { select: { id: true, email: true, phoneNumber: true, name: true } },
        contact: { select: { id: true, email: true, phoneNumber: true, fullName: true } },
        user: { select: { id: true, email: true, phoneNumber: true, displayName: true } },
      },
    });

    const portalUrl = this.buildPortalUrl(params.projectId);

    for (const pc of projectClients) {
      const perms = this.mergeClientPermissions(pc.permissionsJson, pc.projectRole);
      if (pc.notificationFrequency === 'IMPORTANT_ONLY' && !params.isImportant) {
        continue;
      }

      // 1. In-app notification when client user is linked
      if (pc.userId) {
        const dedupInApp = `${params.deduplicationPrefix}:inapp:${pc.userId}`;
        const exists = await this.prisma.notification
          .findUnique({ where: { deduplicationKey: dedupInApp } })
          .catch(() => null);
        if (!exists) {
          await this.prisma.notification
            .create({
              data: {
                recipientUserId: pc.userId,
                workspaceId: params.workspaceId,
                type: 'CLIENT_PROJECT_UPDATE',
                category: 'PROJECT_UPDATE',
                resourceType: 'project',
                resourceId: params.projectId,
                title: params.title,
                body: params.body,
                metadata: JSON.stringify({ projectId: params.projectId, portalUrl }),
                deduplicationKey: dedupInApp,
              },
            })
            .catch(() => {});
        }
      }

      // Skip immediate external sends for digest preferences until digest batch runs
      if (
        pc.notificationFrequency === 'DAILY_SUMMARY' ||
        pc.notificationFrequency === 'WEEKLY_SUMMARY'
      ) {
        await this.prisma.clientNotificationDeliveryLog
          .create({
            data: {
              workspaceId: params.workspaceId,
              projectId: params.projectId,
              clientId: pc.clientId,
              recipientUserId: pc.userId,
              channel: 'DIGEST_QUEUE',
              eventType: params.eventType,
              frequency: pc.notificationFrequency,
              status: 'PENDING',
              deduplicationKey: `${params.deduplicationPrefix}:digest:${pc.id}`,
            },
          })
          .catch(() => {});
        continue;
      }

      // 2. WhatsApp update notification (only if enabled, permitted, and template configured)
      const phone = pc.user?.phoneNumber || pc.contact?.phoneNumber || pc.client.phoneNumber;
      if (
        pc.receiveWhatsappUpdates &&
        perms.receiveWhatsappUpdates &&
        phone &&
        this.intellixService
      ) {
        const dedupWa = `${params.deduplicationPrefix}:wa:${pc.id}`;
        const existingLog = await this.prisma.clientNotificationDeliveryLog
          .findUnique({
            where: { deduplicationKey: dedupWa },
          })
          .catch(() => null);

        if (!existingLog) {
          const waRes = await this.intellixService.sendProjectNotificationTemplate(
            {
              recipientPhoneNumber: phone,
              workspaceId: params.workspaceId,
              projectName: params.projectName,
              eventTitle: params.title,
              eventSummary: params.body,
              portalUrl,
            },
            dedupWa,
          );
          await this.prisma.clientNotificationDeliveryLog
            .create({
              data: {
                workspaceId: params.workspaceId,
                projectId: params.projectId,
                clientId: pc.clientId,
                recipientUserId: pc.userId,
                channel: 'WHATSAPP',
                eventType: params.eventType,
                frequency: pc.notificationFrequency,
                status: waRes.success
                  ? 'SENT'
                  : waRes.status === 'CONFIGURATION_ERROR'
                    ? 'SKIPPED_UNCONFIGURED'
                    : 'FAILED',
                providerMessageId: waRes.providerMessageId || null,
                errorMessage: waRes.errorMessage || null,
                deduplicationKey: dedupWa,
              },
            })
            .catch(() => {});
        }
      }

      // 3. Email update notification (only if enabled, permitted, and provider configured)
      const email = pc.user?.email || pc.contact?.email || pc.client.email;
      if (pc.receiveEmailUpdates && perms.receiveEmailUpdates && email && this.emailService) {
        const dedupEmail = `${params.deduplicationPrefix}:email:${pc.id}`;
        const existingLog = await this.prisma.clientNotificationDeliveryLog
          .findUnique({
            where: { deduplicationKey: dedupEmail },
          })
          .catch(() => null);

        if (!existingLog) {
          const mailRes = await this.emailService.sendTransactionalEmail({
            toEmail: email,
            workspaceName: params.projectName,
            subject: `[${params.projectName}] ${params.title}`,
            title: params.title,
            bodyText: params.body,
            actionLabel: 'View in Client Portal',
            actionUrl: portalUrl,
            workspaceId: params.workspaceId,
            source: 'PROJECT_UPDATE',
          });
          await this.prisma.clientNotificationDeliveryLog
            .create({
              data: {
                workspaceId: params.workspaceId,
                projectId: params.projectId,
                clientId: pc.clientId,
                recipientUserId: pc.userId,
                channel: 'EMAIL',
                eventType: params.eventType,
                frequency: pc.notificationFrequency,
                status: mailRes.success
                  ? 'SENT'
                  : mailRes.status === 'CONFIGURATION_ERROR'
                    ? 'SKIPPED_UNCONFIGURED'
                    : 'FAILED',
                providerMessageId: mailRes.providerMessageId || null,
                errorMessage: mailRes.errorMessage || null,
                deduplicationKey: dedupEmail,
              },
            })
            .catch(() => {});
        }
      }
    }
  }
}
