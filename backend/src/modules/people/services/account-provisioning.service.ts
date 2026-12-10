import { EntitlementsService } from '../../saas/core/entitlements.service';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Invitation, Prisma, User } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { AuthRepository } from '../../auth/services/auth-repository.service';
import { ChallengeService } from '../../auth/services/challenge.service';
import { normalizeEmail } from '../../auth/services/identifier.service';
import { PhoneService } from '../../auth/services/phone.service';
import { RateLimiterService } from '../../auth/services/rate-limiter.service';
import { WorkspaceAuthPolicyService } from '../../auth/services/workspace-auth-policy.service';
import { ProjectClientsService } from '../../clients/services/project-clients.service';
import { EmployeesService } from '../../hr/services/employees.service';
import { resolveAncestorChainUserIds } from '../../hr/hierarchy-graph.helper';
import { InvitationsService } from '../../invitations/services/invitations.service';
import {
  ALL_WORKSPACE_MODULES,
  PermissionKey,
  PermissionScope,
} from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { WorkspacesService } from '../../workspaces/services/workspaces.service';
import {
  AccessOptionsDto,
  BulkAccountsDto,
  CheckIdentityDto,
  CreateAccountDto,
  ResendActivationDto,
  UpdatePendingContactDto,
} from '../dto/people.dto';
import {
  ACCOUNT_PRESETS,
  ACCOUNT_TYPES,
  AccessConfig,
  AccountPreset,
  AccountType,
  SCOPED_ACCOUNT_PERMISSIONS,
} from '../people.constants';

const OPEN = ['PENDING', 'SENT', 'DELIVERED'];

export type CreateOutcome =
  'ADDED' | 'CREATED' | 'DRAFT_SAVED' | 'EXISTING_USER_INVITED' | 'CLIENT_INVITED' | 'ALREADY_PROCESSED';

export interface CreateAccountResult {
  outcome: CreateOutcome;
  memberId: string | null;
  employeeId: string | null;
  fullName: string;
  /** Secure link to hand over manually. Opens nothing until the contact is verified. */
  activationUrl: string | null;
  delivery: { status: string; channels: string; error: string | null } | null;
  warnings: string[];
}

interface Contact {
  email: string | null;
  phone: string | null;
}

@Injectable()
export class AccountProvisioningService {
  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly repo: AuthRepository,
    private readonly phones: PhoneService,
    private readonly limiter: RateLimiterService,
    private readonly challenges: ChallengeService,
    private readonly signInPolicy: WorkspaceAuthPolicyService,
    private readonly invitations: InvitationsService,
    private readonly employees: EmployeesService,
    private readonly projectClients: ProjectClientsService,
    private readonly workspaces: WorkspacesService,
  ) {}

  // ------------------------------------------------------------- Presets & identity

  /** Account types with the role each uses and whether this actor may grant it. */
  async presets(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.INVITATION_CREATE, { workspaceId });
    const roles = await this.prisma.role.findMany({
      where: { scope: 'WORKSPACE', OR: [{ workspaceId: null }, { workspaceId }] },
      include: { permissions: { include: { permission: { select: { key: true } } } } },
    });
    return Promise.all(
      ACCOUNT_TYPES.map(async (type) => {
        const preset = ACCOUNT_PRESETS[type];
        // A workspace's customised copy of a system role wins over the shared default
        const role =
          roles.find((r) => r.key === preset.roleKey && r.workspaceId === workspaceId) ||
          roles.find((r) => r.key === preset.roleKey && r.workspaceId === null);
        const allowed = role
          ? await this.authz
              .validateDelegationCeiling(actorId, role.id, { workspaceId })
              .then(() => true)
              .catch(() => false)
          : preset.roleKey === null;
        return {
          ...preset,
          roleId: role?.id || null,
          roleName: role?.name || null,
          rolePermissions: role
            ? role.permissions
                .filter((x) => x.granted !== false && x.scope !== 'NO_ACCESS')
                .map((x) => ({ key: x.permission.key, scope: x.scope }))
            : [],
          allowed,
        };
      }),
    );
  }

  private normalizeContact(dto: { email?: string; phoneNumber?: string }): Contact {
    return {
      email: dto.email?.trim() ? normalizeEmail(dto.email) : null,
      phone: dto.phoneNumber?.trim() ? this.phones.normalizeToE164(dto.phoneNumber.trim()) : null,
    };
  }

  /** The verified global account behind these contacts, if any. Two different owners is a conflict. */
  private async findExistingUser(contact: Contact): Promise<User | null> {
    const [byPhone, byEmail] = await Promise.all([
      contact.phone ? this.repo.findUserByPhone(contact.phone) : null,
      contact.email ? this.repo.findUserByVerifiedEmail(contact.email) : null,
    ]);
    if (byPhone && byEmail && byPhone.id !== byEmail.id) {
      throw new ConflictException({
        code: 'IDENTITY_CONFLICT',
        message:
          'The email and mobile number belong to two different accounts. Use only one of them.',
      });
    }
    return byPhone || byEmail;
  }

  /** Pending account already prepared for these contacts inside this workspace. */
  private findPendingHere(workspaceId: string, contact: Contact): Promise<Invitation | null> {
    return this.prisma.invitation.findFirst({
      where: {
        workspaceId,
        kind: 'ACTIVATION',
        status: { in: [...OPEN, 'EXPIRED'] },
        OR: [
          ...(contact.phone ? [{ recipientPhoneNumber: contact.phone }] : []),
          ...(contact.email ? [{ recipientEmail: contact.email }] : []),
        ],
      },
    });
  }

  /**
   * Reveals only what the workspace needs to avoid a duplicate. Never names, other workspaces, or
   * any detail of an account that is not a member here.
   */
  async checkIdentity(actorId: string, workspaceId: string, dto: CheckIdentityDto) {
    await this.authz.assertPermission(actorId, PermissionKey.INVITATION_CREATE, { workspaceId });
    await this.limiter.consume('people:identity', actorId, 60, 900);
    const contact = this.normalizeContact(dto);
    this.assertContact(contact);
    const user = await this.findExistingUser(contact);
    if (user) {
      const member = await this.prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: user.id } },
      });
      if (member && member.status !== 'REMOVED') {
        return { result: 'ALREADY_MEMBER' as const, memberId: member.id, status: member.status };
      }
      return { result: 'EXISTING_ACCOUNT' as const };
    }
    const pending = await this.findPendingHere(workspaceId, contact);
    if (pending) return { result: 'ALREADY_PENDING' as const, memberId: pending.membershipId };
    return { result: 'AVAILABLE' as const };
  }

  private assertContact(contact: Contact): void {
    if (contact.email || contact.phone) return;
    throw new BadRequestException({
      code: 'CONTACT_REQUIRED',
      message: 'Enter an email address or a WhatsApp number.',
    });
  }

  // ------------------------------------------------------------- Create

  async createAccount(
    actorId: string,
    workspaceId: string,
    dto: CreateAccountDto,
  ): Promise<CreateAccountResult> {
    await this.authz.assertPermission(actorId, PermissionKey.INVITATION_CREATE, { workspaceId });
    const preset = ACCOUNT_PRESETS[dto.accountType];
    const contact = this.normalizeContact(dto);
    this.assertContact(contact);
    const key = dto.idempotencyKey?.trim() || null;
    if (key) {
      const done = await this.prisma.invitation.findUnique({
        where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: key } },
      });
      if (done) return this.processed(done, dto.fullName);
    }
    this.invitations.enforceInvitationRateLimit(actorId, workspaceId);
    await this.assertWorkspaceOpen(workspaceId);

    if (preset.type === 'EXTERNAL_CLIENT') {
      return this.createClient(actorId, workspaceId, dto, contact);
    }

    if (dto.activationMethod === 'DIRECT' && !contact.phone) {
      throw new BadRequestException({
        code: 'PHONE_REQUIRED',
        message: 'Enter a mobile number. The person signs in with it.',
      });
    }
    const prepared = await this.prepare(actorId, workspaceId, dto, preset);
    const existing = await this.findExistingUser(contact);
    if (existing) {
      const member = await this.prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: existing.id } },
      });
      if (member && member.status !== 'REMOVED') throw this.alreadyMember(member.id);
      if (dto.activationMethod === 'DIRECT') {
        return this.addExisting(actorId, workspaceId, dto, contact, preset, prepared, existing);
      }
      return this.inviteExisting(actorId, workspaceId, dto, contact, preset, prepared);
    }
    const pending = await this.findPendingHere(workspaceId, contact);
    if (pending) {
      throw new ConflictException({
        code: 'ACCOUNT_ALREADY_PENDING',
        message: 'An account for this contact is already waiting for activation.',
        memberId: pending.membershipId,
      });
    }
    if (dto.employeeCode && preset.employee) {
      const taken = await this.prisma.employee.findUnique({
        where: { workspaceId_employeeCode: { workspaceId, employeeCode: dto.employeeCode } },
      });
      if (taken) {
        throw new ConflictException({
          code: 'EMPLOYEE_ID_TAKEN',
          message: `Employee ID ${dto.employeeCode} is already in use.`,
        });
      }
    }
    await this.assertSeat(workspaceId);
    return this.provision(actorId, workspaceId, dto, contact, preset, prepared, key);
  }

  private processed(inv: Invitation, fullName: string): CreateAccountResult {
    return {
      outcome: 'ALREADY_PROCESSED',
      memberId: inv.membershipId,
      employeeId: null,
      fullName: inv.fullName || fullName,
      activationUrl: null,
      delivery: {
        status: inv.deliveryStatus,
        channels: inv.deliveryChannels,
        error: inv.deliveryError,
      },
      warnings: [],
    };
  }

  private alreadyMember(memberId: string): ConflictException {
    return new ConflictException({
      code: 'ALREADY_MEMBER',
      message: 'This person is already a member of this workspace.',
      memberId,
    });
  }

  private async assertWorkspaceOpen(workspaceId: string): Promise<void> {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { type: true, status: true },
    });
    if (!ws) throw new NotFoundException('Workspace not found.');
    if (ws.type === 'PERSONAL') {
      throw new BadRequestException({
        code: 'CANNOT_INVITE_TO_PERSONAL_WORKSPACE',
        message: 'Personal workspaces are private. Use a team or business workspace.',
      });
    }
  }

  private async assertSeat(workspaceId: string): Promise<void> {
    const seat = await this.workspaces.checkSubscriptionSeatAvailability(workspaceId);
    if (!seat.allowed) {
      throw new BadRequestException({
        code: 'SUBSCRIPTION_SEAT_LIMIT_REACHED',
        message: `This workspace allows ${seat.memberLimit} members. Add member slots in Billing & Plan or remove a member first.`,
      });
    }
  }

  /** Validates role, privileges, scopes, and references before anything is written. */
  private async prepare(
    actorId: string,
    workspaceId: string,
    dto: AccessOptionsDto,
    preset: AccountPreset,
  ) {
    const departmentIds = [
      ...new Set([dto.departmentId, ...(dto.additionalDepartmentIds || [])]),
    ].filter(Boolean) as string[];
    const projectIds = [...new Set(dto.projectIds || [])];
    const managedDepartmentIds = dto.managedDepartmentIds || [];
    const managedProjectIds = dto.managedProjectIds || [];

    let roleId: string;
    if (preset.scoped || preset.type === 'VIEWER') {
      // Restricted accounts always use their own role; an internal role can never be attached
      roleId = await this.presetRoleId(workspaceId, preset);
    } else if (dto.roleId) {
      roleId = dto.roleId;
    } else if (preset.roleKey) {
      roleId = await this.presetRoleId(workspaceId, preset);
    } else {
      throw new BadRequestException({ code: 'ROLE_REQUIRED', message: 'Choose a role.' });
    }
    await this.invitations.assertWorkspaceReferences(workspaceId, {
      roleId,
      departmentIds: [...departmentIds, ...managedDepartmentIds],
      projectIds: [...projectIds, ...managedProjectIds],
      taskIds: dto.taskIds,
      memberUserIds: [
        ...(dto.reportingManagerId ? [dto.reportingManagerId] : []),
        ...(dto.reportingUserIds || []),
      ],
    });
    if (dto.reportingManagerId && dto.reportingUserIds?.length) {
      if (dto.reportingUserIds.includes(dto.reportingManagerId)) {
        throw new BadRequestException({
          code: 'CIRCULAR_REPORTING',
          message: 'Reporting manager cannot also report to the provisioned user.',
        });
      }
      const ancestors = await resolveAncestorChainUserIds(this.prisma, workspaceId, [dto.reportingManagerId]);
      if (dto.reportingUserIds.some((rid) => ancestors.includes(rid))) {
        throw new BadRequestException({
          code: 'CIRCULAR_REPORTING',
          message: 'Selected reporting manager and direct reports would create a circular chain.',
        });
      }
    }
    await this.authz.validateDelegationCeiling(actorId, roleId, { workspaceId });

    if (preset.scoped && projectIds.length === 0 && !(dto.taskIds || []).length) {
      throw new BadRequestException({
        code: 'SCOPE_REQUIRED',
        message: 'Select at least one project or task for restricted access.',
      });
    }
    if (
      preset.scoped &&
      (departmentIds.length || managedDepartmentIds.length || managedProjectIds.length)
    ) {
      throw new BadRequestException({
        code: 'SCOPED_ACCOUNT_LIMIT',
        message: 'Guests and collaborators cannot belong to departments or manage projects.',
      });
    }
    const overrides = dto.customPermissions || [];
    for (const o of overrides) {
      if (!['ALLOW', 'DENY'].includes(o.effect)) {
        throw new BadRequestException('Permission effect must be ALLOW or DENY.');
      }
      if (
        preset.scoped &&
        o.effect === 'ALLOW' &&
        !SCOPED_ACCOUNT_PERMISSIONS.test(o.permissionKey)
      ) {
        throw new BadRequestException({
          code: 'SCOPED_ACCOUNT_LIMIT',
          message: `Restricted accounts cannot receive ${o.permissionKey}.`,
        });
      }
    }
    await this.authz.assertCanDelegatePermissions(
      actorId,
      workspaceId,
      overrides
        .filter((o) => o.effect === 'ALLOW')
        .map((o) => ({
          key: o.permissionKey,
          scope: (o.scope as PermissionScope) || PermissionScope.ALL,
          granted: true,
        })),
    );
    const accessExpiresAt = dto.accessExpiresAt ? new Date(dto.accessExpiresAt) : null;
    if (accessExpiresAt && accessExpiresAt <= new Date()) {
      throw new BadRequestException('Access must expire in the future.');
    }
    const moduleAccess = dto.moduleAccess
      ? Object.fromEntries(
          Object.entries(dto.moduleAccess)
            .filter(([k]) => (ALL_WORKSPACE_MODULES as string[]).includes(k))
            .map(([k, v]) => [k, Boolean(v)]),
        )
      : null;
    const config: AccessConfig = {
      accountType: preset.type,
      allowedLoginMethods: dto.allowedLoginMethods || null,
      managedDepartmentIds,
      managedProjectIds,
      reportingUserIds: dto.reportingUserIds || [],
    };
    return { roleId, departmentIds, projectIds, overrides, accessExpiresAt, moduleAccess, config };
  }

  private async presetRoleId(workspaceId: string, preset: AccountPreset): Promise<string> {
    const custom = await this.prisma.role.findFirst({
      where: { workspaceId, key: preset.roleKey as string, scope: 'WORKSPACE' },
    });
    return custom?.id || this.authz.getSystemRoleId(preset.roleKey as string, 'WORKSPACE');
  }

  private channels(dto: AccessOptionsDto, contact: Contact) {
    const method = dto.activationMethod || (contact.phone ? 'WHATSAPP' : 'EMAIL');
    const auto = !['NONE', 'LINK', 'DIRECT'].includes(method);
    if (method === 'DIRECT') return { method, whatsapp: false, email: false };
    return {
      method,
      whatsapp: Boolean(
        contact.phone &&
        (dto.sendViaWhatsapp ?? (auto && (method === 'WHATSAPP' || !contact.email))),
      ),
      email: Boolean(
        contact.email && (dto.sendViaEmail ?? (auto && (method !== 'WHATSAPP' || !contact.phone))),
      ),
    };
  }

  /** Things that would stop this person activating, stated up front instead of failing later. */
  private activationWarnings(contact: Contact, dto: AccessOptionsDto): string[] {
    const out: string[] = [];
    const wa = contact.phone && this.challenges.isChannelAvailable('WHATSAPP');
    const em = contact.email && this.challenges.isChannelAvailable('EMAIL');
    if (!wa && !em) {
      out.push(
        'This person cannot verify their contact yet: the delivery channel for it is not configured on this server.',
      );
    }
    const m = dto.allowedLoginMethods;
    if (m?.length && !m.includes('PASSWORD') && !m.includes('GOOGLE')) {
      if (m.includes('EMAIL_OTP') && !m.includes('WHATSAPP_OTP') && !contact.email) {
        out.push('Only email sign-in is allowed, but no email address was entered.');
      }
      if (m.includes('WHATSAPP_OTP') && !m.includes('EMAIL_OTP') && !contact.phone) {
        out.push('Only WhatsApp sign-in is allowed, but no WhatsApp number was entered.');
      }
    }
    return out;
  }

  private async linkExpiry(workspaceId: string): Promise<Date> {
    const days = (await this.signInPolicy.get(workspaceId)).invitationExpiryDays || 7;
    return new Date(Date.now() + days * 86_400_000);
  }

  private async provision(
    actorId: string,
    workspaceId: string,
    dto: CreateAccountDto,
    contact: Contact,
    preset: AccountPreset,
    prepared: Awaited<ReturnType<AccountProvisioningService['prepare']>>,
    idempotencyKey: string | null,
  ): Promise<CreateAccountResult> {
    const { method, whatsapp, email } = this.channels(dto, contact);
    const draft = method === 'NONE';
    const rawToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = await this.linkExpiry(workspaceId);
    const fullName = dto.fullName.trim();
    const config: AccessConfig = {
      ...prepared.config,
      alternatePhone: dto.alternatePhone?.trim() || null,
      avatarUrl: dto.avatarUrl?.trim() || null,
    };

    const write = async (employeeCode: string | null) =>
      this.prisma.$transaction(
        async (tx) => {
          const userId = await this.pendingUserId(tx, contact, fullName);
          const membership = await tx.workspaceMembership.create({
            data: {
              workspaceId,
              userId,
              roleId: prepared.roleId,
              status: draft ? 'DRAFT' : 'INVITED',
              memberType: preset.memberType,
              accountType: preset.type,
              allowedLoginMethods: dto.allowedLoginMethods?.length
                ? JSON.stringify(dto.allowedLoginMethods)
                : null,
              invitedBy: actorId,
              departmentId: prepared.departmentIds[0] || null,
              designation: dto.designation?.trim() || null,
              reportingManagerId: dto.reportingManagerId || null,
              employmentType: dto.employmentType || 'FULL_TIME',
              employeeCode,
              moduleAccess: prepared.moduleAccess ? JSON.stringify(prepared.moduleAccess) : null,
              scopedProjectIds:
                preset.scoped && prepared.projectIds.length
                  ? JSON.stringify(prepared.projectIds)
                  : null,
              scopedTaskIds: dto.taskIds?.length ? JSON.stringify(dto.taskIds) : null,
              guestPermissions: dto.guestPermissions ? JSON.stringify(dto.guestPermissions) : null,
              taskAssignmentEligible:
                dto.taskAssignmentEligible ?? (preset.employee || preset.scoped),
              expiresAt: prepared.accessExpiresAt,
            },
          });
          let employeeId: string | null = null;
          if (preset.employee) {
            const emp = await tx.employee.create({
              data: {
                workspaceId,
                userId,
                membershipId: membership.id,
                employeeCode: employeeCode as string,
                fullName,
                email: contact.email,
                phoneNumber: contact.phone,
                alternatePhone: config.alternatePhone,
                avatarUrl: config.avatarUrl,
                departmentId: prepared.departmentIds[0] || null,
                designation: dto.designation?.trim() || null,
                reportingManagerId: dto.reportingManagerId || null,
                employmentType: dto.employmentType || 'FULL_TIME',
                joiningDate: dto.joiningDate ? new Date(dto.joiningDate) : new Date(),
                status: 'PENDING',
                settings: JSON.stringify({
                  attendanceEnabled: prepared.moduleAccess?.attendance !== false,
                  leaveEnabled: prepared.moduleAccess?.leave !== false,
                }),
              },
            });
            employeeId = emp.id;
          }
          if (prepared.overrides.length) {
            const perms = await tx.permission.findMany({
              where: { key: { in: prepared.overrides.map((o) => o.permissionKey) } },
            });
            const byKey = new Map(perms.map((x) => [x.key, x.id]));
            for (const o of prepared.overrides) {
              const permissionId = byKey.get(o.permissionKey);
              if (!permissionId) {
                throw new BadRequestException(`Unknown permission ${o.permissionKey}.`);
              }
              await tx.memberPermissionOverride.create({
                data: {
                  workspaceId,
                  membershipId: membership.id,
                  permissionId,
                  effect: o.effect,
                  scope:
                    o.effect === 'DENY'
                      ? PermissionScope.NO_ACCESS
                      : o.scope || PermissionScope.ALL,
                  grantedBy: actorId,
                },
              });
            }
          }
          const invitation = await tx.invitation.create({
            data: {
              workspaceId,
              kind: 'ACTIVATION',
              provisionedUserId: userId,
              membershipId: membership.id,
              activationMethod: method,
              accessExpiresAt: prepared.accessExpiresAt,
              accessConfig: JSON.stringify(config),
              idempotencyKey,
              recipientPhoneNumber: contact.phone,
              recipientEmail: contact.email,
              fullName,
              invitationType: preset.invitationType,
              roleId: prepared.roleId,
              departmentId: prepared.departmentIds[0] || null,
              departmentIds: prepared.departmentIds.length
                ? JSON.stringify(prepared.departmentIds)
                : null,
              departmentRole: 'MEMBER',
              projectIds: prepared.projectIds.length ? JSON.stringify(prepared.projectIds) : null,
              projectRole: preset.projectRole === 'MANAGER' ? 'MEMBER' : preset.projectRole,
              designation: dto.designation?.trim() || null,
              reportingManagerId: dto.reportingManagerId || null,
              employmentType: dto.employmentType || 'FULL_TIME',
              personalMessage: dto.personalMessage?.trim() || null,
              tokenHash: crypto.createHash('sha256').update(rawToken).digest('hex'),
              invitedBy: actorId,
              status: 'PENDING',
              expiresAt,
            },
            include: { role: { select: { name: true } } },
          });
          return { membership, employeeId, invitation };
        },
        { isolationLevel: 'Serializable', timeout: 15_000 },
      );

    const created = await this.withRetry(async () =>
      write(
        preset.employee
          ? dto.employeeCode || (await this.employees.generateUniqueEmployeeCode(workspaceId))
          : null,
      ),
    );

    let delivery: CreateAccountResult['delivery'] = null;
    if (method === 'DIRECT') {
      await this.activateDirectly(actorId, workspaceId, created.invitation.id, rawToken);
    } else if (!draft) {
      const d = await this.dispatch(
        actorId,
        created.invitation,
        created.invitation.role.name,
        rawToken,
        whatsapp,
        email,
      );
      delivery = { status: d.deliveryStatus, channels: d.channels, error: d.deliveryError };
    }
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: draft ? 'account.draft_saved' : 'account.created',
      resourceType: 'workspace_membership',
      resourceId: created.membership.id,
      newValues: {
        accountType: preset.type,
        roleId: prepared.roleId,
        activationMethod: method,
        departmentIds: prepared.departmentIds,
        projectIds: prepared.projectIds,
      },
    });
    if (!draft && dto.notifyReportingManager && dto.reportingManagerId) {
      await this.prisma.notification
        .create({
          data: {
            recipientUserId: dto.reportingManagerId,
            workspaceId,
            actorId,
            type: 'NEW_REPORT',
            category: 'MEMBERSHIP',
            resourceType: 'workspace_membership',
            resourceId: created.membership.id,
            title: 'New team member',
            body: `${fullName} will report to you once their account is activated.`,
          },
        })
        .catch(() => null);
    }
    return {
      outcome: method === 'DIRECT' ? 'ADDED' : draft ? 'DRAFT_SAVED' : 'CREATED',
      memberId: created.membership.id,
      employeeId: created.employeeId,
      fullName,
      activationUrl: draft || method === 'DIRECT' ? null : this.invitations.buildAcceptUrl(rawToken, true),
      delivery,
      warnings: this.activationWarnings(contact, dto),
    };
  }

  /** One pending global account per contact, shared by every workspace that prepares access for it. */
  private async pendingUserId(
    tx: Prisma.TransactionClient,
    contact: Contact,
    fullName: string,
  ): Promise<string> {
    const prior = await tx.invitation.findFirst({
      where: {
        kind: 'ACTIVATION',
        provisionedUserId: { not: null },
        status: { in: [...OPEN, 'EXPIRED'] },
        OR: [
          ...(contact.phone ? [{ recipientPhoneNumber: contact.phone }] : []),
          ...(contact.email ? [{ recipientEmail: contact.email }] : []),
        ],
      },
      orderBy: { createdAt: 'asc' },
    });
    if (prior?.provisionedUserId) {
      const user = await tx.user.findUnique({ where: { id: prior.provisionedUserId } });
      if (user?.status === 'PENDING_ACTIVATION') return user.id;
    }
    const user = await tx.user.create({
      data: {
        // Contacts stay off the global account until their owner proves them
        displayName: fullName.slice(0, 50),
        status: 'PENDING_ACTIVATION',
        accountType: 'INTERNAL',
      },
    });
    return user.id;
  }

  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (err) {
        const code = (err as { code?: string }).code;
        // Serialization conflict or a concurrently taken generated employee code
        if (!['P2034', 'P2002'].includes(code || '') || attempt >= 4) {
          if (code === 'P2002') {
            throw new ConflictException({
              code: 'ACCOUNT_CONFLICT',
              message: 'This account or employee ID was just created. Refresh and check the list.',
            });
          }
          throw err;
        }
      }
    }
  }

  private async dispatch(
    actorId: string,
    invitation: Invitation,
    roleName: string,
    rawToken: string,
    whatsapp: boolean,
    email: boolean,
  ) {
    const [actor, workspace] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: actorId }, select: { displayName: true } }),
      this.prisma.workspace.findUnique({
        where: { id: invitation.workspaceId as string },
        select: { name: true, logoUrl: true },
      }),
    ]);
    const d = await this.invitations.dispatchChannels({
      activation: true,
      invitationId: invitation.id,
      rawToken,
      canonicalPhone: invitation.recipientPhoneNumber,
      recipientEmail: invitation.recipientEmail,
      workspaceName: workspace?.name || 'Workspace',
      workspaceLogoUrl: workspace?.logoUrl,
      inviterName: actor?.displayName || 'Workspace Admin',
      roleName,
      personalMessage: invitation.personalMessage,
      expiresAt: invitation.expiresAt,
      sendViaWhatsapp: whatsapp,
      sendViaEmail: email,
    });
    await this.prisma.invitation.update({
      where: { id: invitation.id },
      data: {
        status: d.status,
        deliveryChannels: d.channels,
        deliveryStatus: d.deliveryStatus,
        deliveryError: d.deliveryError,
        providerMessageId: d.providerMessageId,
        lastSentAt: d.deliveryStatus === 'SENT' ? new Date() : null,
        failedAt: d.deliveryStatus === 'FAILED' ? new Date() : null,
      },
    });
    if (invitation.workspaceId && invitation.activationMethod !== 'DIRECT') {
      await this.invitations.announceInvited(actorId, {
        id: invitation.id,
        workspaceId: invitation.workspaceId,
        fullName: invitation.fullName,
        roleName,
        inviterName: actor?.displayName || null,
      });
    }
    return d;
  }

  /** An account already exists: it keeps its identity and chooses whether to join. */
  /**
   * Opens access now, without an invitation. The number itself is the key: only someone who can
   * receive its one-time code can sign in, and that first sign-in marks the number verified.
   */
  private async activateDirectly(
    actorId: string,
    workspaceId: string,
    invitationId: string,
    rawToken: string,
  ): Promise<string> {
    const inv = await this.prisma.invitation.findUniqueOrThrow({ where: { id: invitationId } });
    const phone = inv.recipientPhoneNumber;
    const userId = inv.provisionedUserId;
    if (!phone || !userId) {
      throw new BadRequestException({
        code: 'PHONE_REQUIRED',
        message: 'Enter a mobile number. The person signs in with it.',
      });
    }
    const owner = await this.repo.findUserByPhone(phone);
    if (owner && owner.id !== userId) {
      throw new ConflictException({
        code: 'ACCOUNT_CONFLICT',
        message: 'This number was just used for another account. Refresh and try again.',
      });
    }
    await this.prisma.user.updateMany({
      where: { id: userId, status: 'PENDING_ACTIVATION' },
      // Their own first sign-in starts the short member onboarding
      data: { status: 'ACTIVE', phoneNumber: phone },
    });
    const res = (await this.invitations.acceptInvitation(userId, phone, invitationId, rawToken)) as {
      membershipId?: string;
    };
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'account.added_directly',
      resourceType: 'user',
      resourceId: userId,
    });
    return res?.membershipId || inv.membershipId || '';
  }

  /** Adds a person who already has an account, without asking them to accept first. */
  private async addExisting(
    actorId: string,
    workspaceId: string,
    dto: CreateAccountDto,
    contact: Contact,
    preset: AccountPreset,
    prepared: Awaited<ReturnType<AccountProvisioningService['prepare']>>,
    user: User,
  ): Promise<CreateAccountResult> {
    if (user.status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'This number belongs to an account that is not active.',
      });
    }
    await this.assertSeat(workspaceId);
    const invited = await this.inviteExisting(actorId, workspaceId, dto, contact, preset, prepared);
    const token = decodeURIComponent((invited.activationUrl || '').split('token=')[1] || '');
    const inv = await this.prisma.invitation.findFirstOrThrow({
      where: { tokenHash: crypto.createHash('sha256').update(token).digest('hex') },
    });
    if (!user.displayName) {
      await this.prisma.user.update({ where: { id: user.id }, data: { displayName: dto.fullName.trim().slice(0, 50) } });
    }
    await this.invitations.acceptInvitation(user.id, contact.phone, inv.id, token, contact.email || undefined);
    const member = await this.prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId, userId: user.id } },
    });
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'account.added_directly',
      resourceType: 'user',
      resourceId: user.id,
    });
    return {
      ...invited,
      outcome: 'ADDED',
      memberId: member.id,
      activationUrl: null,
      delivery: null,
      warnings: ['This number already has an account. It was added with that account; nothing else about it changed.'],
    };
  }

  /** Turns a waiting invitation or draft into access now. */
  async activateNow(actorId: string, workspaceId: string, memberId: string): Promise<CreateAccountResult> {
    await this.authz.assertPermission(actorId, PermissionKey.INVITATION_CREATE, { workspaceId });
    const { membership, invitation } = await this.pendingInvitation(workspaceId, memberId);
    const rawToken = crypto.randomBytes(32).toString('hex');
    if (!invitation.recipientPhoneNumber) {
      throw new BadRequestException({
        code: 'PHONE_REQUIRED',
        message: 'Add a mobile number first. The person signs in with it.',
      });
    }
    await this.prisma.invitation.update({
      where: { id: invitation.id },
      data: {
        tokenHash: crypto.createHash('sha256').update(rawToken).digest('hex'),
        expiresAt: await this.linkExpiry(workspaceId),
        status: 'PENDING',
        activationMethod: 'DIRECT',
      },
    });
    if (membership.status === 'DRAFT') {
      await this.prisma.workspaceMembership.update({ where: { id: memberId }, data: { status: 'INVITED' } });
    }
    await this.activateDirectly(actorId, workspaceId, invitation.id, rawToken);
    return {
      outcome: 'ADDED',
      memberId,
      employeeId: null,
      fullName: invitation.fullName || '',
      activationUrl: null,
      delivery: null,
      warnings: [],
    };
  }

  private async inviteExisting(
    actorId: string,
    workspaceId: string,
    dto: CreateAccountDto,
    contact: Contact,
    preset: AccountPreset,
    prepared: Awaited<ReturnType<AccountProvisioningService['prepare']>>,
  ): Promise<CreateAccountResult> {
    const { whatsapp, email } = this.channels(
      { ...dto, activationMethod: dto.activationMethod === 'NONE' ? 'LINK' : dto.activationMethod },
      contact,
    );
    const res = await this.invitations.createInvitation(
      actorId,
      {
        // Direct adds skip the "invited" announcement; the join itself is announced.
        ...({ activationMethod: dto.activationMethod } as Record<string, unknown>),
        workspaceId,
        fullName: dto.fullName,
        recipientPhoneNumber: contact.phone || undefined,
        recipientEmail: contact.email || undefined,
        invitationType: preset.invitationType,
        roleId: prepared.roleId,
        departmentIds: prepared.departmentIds,
        projectIds: prepared.projectIds,
        projectRole: preset.projectRole === 'MANAGER' ? 'MEMBER' : preset.projectRole,
        designation: dto.designation,
        reportingManagerId: dto.reportingManagerId,
        joiningDate: dto.joiningDate,
        employmentType: dto.employmentType,
        customPermissions: prepared.overrides,
        moduleAccess: prepared.moduleAccess || undefined,
        scopedTaskIds: dto.taskIds,
        guestPermissions: dto.guestPermissions,
        taskAssignmentEligible: dto.taskAssignmentEligible,
        personalMessage: dto.personalMessage,
        sendViaWhatsapp: whatsapp,
        sendViaEmail: email,
      } as never,
      {
        accessConfig: {
          ...prepared.config,
          employeeCode: dto.employeeCode || null,
          alternatePhone: dto.alternatePhone || null,
        },
        accessExpiresAt: prepared.accessExpiresAt,
      },
    );
    const invitation = (res as { invitation: Record<string, unknown> }).invitation;
    return {
      outcome: 'EXISTING_USER_INVITED',
      memberId: null,
      employeeId: null,
      fullName: dto.fullName.trim(),
      activationUrl: (res as { inviteUrl: string }).inviteUrl,
      delivery: {
        status: String(invitation.deliveryStatus),
        channels: String(invitation.deliveryChannels),
        error: (invitation.deliveryError as string) || null,
      },
      warnings: [
        'This contact already has an account. They will join with it after accepting; nothing else about the account was changed.',
      ],
    };
  }

  private async createClient(
    actorId: string,
    workspaceId: string,
    dto: CreateAccountDto,
    contact: Contact,
  ): Promise<CreateAccountResult> {
    const projectIds = [...new Set(dto.projectIds || [])];
    if (projectIds.length === 0) {
      throw new BadRequestException({
        code: 'CLIENT_PROJECT_REQUIRED',
        message: 'Select at least one project to share with this client.',
      });
    }
    await this.invitations.assertWorkspaceReferences(workspaceId, { projectIds });
    const { whatsapp, email } = this.channels(dto, contact);
    const res = await this.projectClients.createClientAccount(actorId, workspaceId, {
      name: dto.companyName?.trim() || dto.fullName.trim(),
      companyName: dto.companyName,
      contactPerson: dto.fullName.trim(),
      designation: dto.designation,
      email: contact.email || undefined,
      phoneNumber: contact.phone || undefined,
      clientId: dto.clientId,
      projectIds,
      projectRole: dto.clientRole,
      permissions: dto.clientPermissions,
      personalMessage: dto.personalMessage,
      sendViaWhatsapp: whatsapp,
      sendViaEmail: email,
    });
    return {
      outcome: 'CLIENT_INVITED',
      memberId: null,
      employeeId: null,
      fullName: dto.fullName.trim(),
      activationUrl: res.acceptUrl,
      delivery: res.delivery,
      warnings: [
        ...this.activationWarnings(contact, dto),
        ...(res.reusedContact ? ['This client contact already existed and was reused.'] : []),
      ],
    };
  }

  // ------------------------------------------------------------- Bulk

  async bulk(actorId: string, workspaceId: string, dto: BulkAccountsDto) {
    await this.authz.assertPermission(actorId, PermissionKey.INVITATION_IMPORT, { workspaceId });
    const departments = await this.prisma.department.findMany({
      where: { workspaceId, deletedAt: null },
      select: { id: true, name: true },
    });
    const commonPreset = ACCOUNT_PRESETS[dto.common.accountType];
    if (commonPreset.type !== 'EXTERNAL_CLIENT') {
      await this.prepare(actorId, workspaceId, dto.common, commonPreset);
    }

    const seen = new Map<string, number>();
    type Row = {
      index: number;
      fullName: string;
      status: 'READY' | 'EXISTING_ACCOUNT' | 'SKIPPED' | 'ERROR' | 'CREATED' | 'FAILED';
      message: string | null;
      outcome?: CreateOutcome;
      activationUrl?: string | null;
      input?: CreateAccountDto;
    };
    const rows: Row[] = [];
    for (const [index, raw] of dto.rows.entries()) {
      const row: Row = {
        index,
        fullName: raw.fullName?.trim() || '',
        status: 'READY',
        message: null,
      };
      rows.push(row);
      try {
        if (row.fullName.length < 2) throw new BadRequestException('Name is required.');
        const contact = this.normalizeContact(raw);
        this.assertContact(contact);
        const dup = [contact.email, contact.phone]
          .filter(Boolean)
          .map((c) => seen.get(c as string));
        const first = dup.find((d) => d !== undefined);
        if (first !== undefined) {
          row.status = 'SKIPPED';
          row.message = `Same contact as row ${first + 1}.`;
          continue;
        }
        for (const c of [contact.email, contact.phone]) if (c) seen.set(c, index);

        let accountType: AccountType = dto.common.accountType;
        if (raw.accountType?.trim()) {
          const key = raw.accountType
            .trim()
            .toUpperCase()
            .replace(/[\s-]+/g, '_') as AccountType;
          if (!ACCOUNT_TYPES.includes(key)) {
            throw new BadRequestException(`Unknown account type "${raw.accountType}".`);
          }
          accountType = key;
        }
        let departmentId = dto.common.departmentId;
        if (raw.department?.trim()) {
          const q = raw.department.trim().toLowerCase();
          const d = departments.find((x) => x.id === raw.department || x.name.toLowerCase() === q);
          if (!d) throw new BadRequestException(`Department "${raw.department}" was not found.`);
          departmentId = d.id;
        }
        const identity = await this.identityOf(workspaceId, contact);
        if (identity === 'MEMBER' || identity === 'PENDING') {
          row.status = 'SKIPPED';
          row.message =
            identity === 'MEMBER'
              ? 'Already a member of this workspace.'
              : 'Already waiting for activation.';
          continue;
        }
        if (identity === 'EXISTING') {
          row.status = 'EXISTING_ACCOUNT';
          row.message = 'Has an account and will receive an invitation.';
        }
        row.input = {
          ...dto.common,
          accountType,
          roleId: accountType === dto.common.accountType ? dto.common.roleId : undefined,
          departmentId,
          fullName: row.fullName,
          email: raw.email,
          phoneNumber: raw.phoneNumber,
          designation: raw.designation || dto.common.designation,
          employeeCode: raw.employeeCode || undefined,
          companyName: raw.companyName,
          idempotencyKey: `${dto.batchKey}:${index}`,
        };
      } catch (err) {
        row.status = 'ERROR';
        row.message = this.messageOf(err);
      }
    }

    if (!dto.dryRun) {
      for (const row of rows) {
        if (!row.input) continue;
        try {
          const res = await this.createAccount(actorId, workspaceId, row.input);
          row.status = res.outcome === 'ALREADY_PROCESSED' ? 'SKIPPED' : 'CREATED';
          row.message =
            res.outcome === 'ALREADY_PROCESSED'
              ? 'Already created by this import.'
              : res.warnings[0] || null;
          row.outcome = res.outcome;
          row.activationUrl = res.activationUrl;
        } catch (err) {
          row.status = 'FAILED';
          row.message = this.messageOf(err);
        }
      }
      await this.audit.logEvent({
        userId: actorId,
        workspaceId,
        action: 'account.bulk_created',
        resourceType: 'workspace',
        resourceId: workspaceId,
        metadata: {
          total: rows.length,
          created: rows.filter((r) => r.status === 'CREATED').length,
          failed: rows.filter((r) => ['FAILED', 'ERROR'].includes(r.status)).length,
        },
      });
    }
    const count = (...s: Row['status'][]) => rows.filter((r) => s.includes(r.status)).length;
    const seat = await this.workspaces.checkSubscriptionSeatAvailability(workspaceId);
    return {
      dryRun: Boolean(dto.dryRun),
      total: rows.length,
      ready: count('READY', 'EXISTING_ACCOUNT'),
      created: count('CREATED'),
      skipped: count('SKIPPED'),
      failed: count('ERROR', 'FAILED'),
      availableSeats: seat.activeMembers || seat.availableSeats ? seat.availableSeats : null,
      rows: rows.map(({ input: _input, ...r }) => r),
    };
  }

  private async identityOf(workspaceId: string, contact: Contact) {
    const user = await this.findExistingUser(contact);
    if (user) {
      const m = await this.prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: user.id } },
      });
      return m && m.status !== 'REMOVED' ? 'MEMBER' : 'EXISTING';
    }
    return (await this.findPendingHere(workspaceId, contact)) ? 'PENDING' : 'NEW';
  }

  private messageOf(err: unknown): string {
    const r = (err as { getResponse?: () => unknown }).getResponse?.();
    const m = typeof r === 'string' ? r : (r as { message?: unknown })?.message;
    if (Array.isArray(m)) return m.join(' ');
    return typeof m === 'string' ? m : 'Could not be created. Please try again.';
  }

  // ------------------------------------------------------------- Pending accounts

  private async pendingInvitation(workspaceId: string, memberId: string) {
    const membership = await this.prisma.workspaceMembership.findFirst({
      where: { id: memberId, workspaceId },
    });
    if (!membership) throw new NotFoundException('Member not found.');
    const invitation = await this.prisma.invitation.findFirst({
      where: {
        workspaceId,
        membershipId: memberId,
        kind: 'ACTIVATION',
        status: { in: [...OPEN, 'EXPIRED'] },
      },
      include: { role: { select: { name: true } } },
    });
    if (!invitation || !['INVITED', 'DRAFT'].includes(membership.status)) {
      throw new BadRequestException({
        code: 'ACCOUNT_NOT_PENDING',
        message: 'This account is not waiting for activation.',
      });
    }
    return { membership, invitation };
  }

  async resendActivation(
    actorId: string,
    workspaceId: string,
    memberId: string,
    dto: ResendActivationDto,
  ): Promise<CreateAccountResult> {
    await this.authz.assertPermission(actorId, PermissionKey.INVITATION_RESEND, { workspaceId });
    const { membership, invitation } = await this.pendingInvitation(workspaceId, memberId);
    this.invitations.enforceInvitationRateLimit(actorId, workspaceId);
    const rawToken = crypto.randomBytes(32).toString('hex');
    const contact = { email: invitation.recipientEmail, phone: invitation.recipientPhoneNumber };
    const updated = await this.prisma.invitation.update({
      where: { id: invitation.id },
      data: {
        tokenHash: crypto.createHash('sha256').update(rawToken).digest('hex'),
        expiresAt: await this.linkExpiry(workspaceId),
        status: 'PENDING',
        resendCount: { increment: 1 },
        activationMethod:
          invitation.activationMethod === 'NONE' ? 'LINK' : invitation.activationMethod,
      },
    });
    if (membership.status === 'DRAFT') {
      await this.prisma.workspaceMembership.update({
        where: { id: memberId },
        data: { status: 'INVITED' },
      });
    }
    const d = await this.dispatch(
      actorId,
      updated,
      invitation.role.name,
      rawToken,
      Boolean(contact.phone && (dto.sendViaWhatsapp ?? !contact.email)),
      Boolean(contact.email && (dto.sendViaEmail ?? true)),
    );
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'account.activation_resent',
      resourceType: 'workspace_membership',
      resourceId: memberId,
      metadata: { deliveryStatus: d.deliveryStatus },
    });
    return {
      outcome: 'CREATED',
      memberId,
      employeeId: null,
      fullName: invitation.fullName || '',
      activationUrl: d.acceptUrl,
      delivery: { status: d.deliveryStatus, channels: d.channels, error: d.deliveryError },
      warnings: this.activationWarnings(contact, { accountType: 'EMPLOYEE' }),
    };
  }

  /** A pending contact may be corrected because nobody has proven it. A verified one never can. */
  async updatePendingContact(
    actorId: string,
    workspaceId: string,
    memberId: string,
    dto: UpdatePendingContactDto,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.INVITATION_EDIT, { workspaceId });
    const { invitation } = await this.pendingInvitation(workspaceId, memberId);
    const contact = this.normalizeContact(dto);
    this.assertContact(contact);
    const user = await this.findExistingUser(contact);
    if (user) {
      throw new ConflictException({
        code: 'EXISTING_ACCOUNT',
        message:
          'This contact already has an account. Cancel this one and invite the existing user.',
      });
    }
    const other = await this.findPendingHere(workspaceId, contact);
    if (other && other.id !== invitation.id) {
      throw new ConflictException({
        code: 'ACCOUNT_ALREADY_PENDING',
        message: 'Another pending account uses this contact.',
        memberId: other.membershipId,
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const sharedElsewhere = await tx.invitation.count({
        where: {
          provisionedUserId: invitation.provisionedUserId,
          id: { not: invitation.id },
          status: { in: [...OPEN, 'EXPIRED'] },
        },
      });
      let userId = invitation.provisionedUserId as string;
      if (sharedElsewhere) {
        // Another workspace prepared access for the old contact: leave that account alone
        userId = (
          await tx.user.create({
            data: { displayName: invitation.fullName, status: 'PENDING_ACTIVATION' },
          })
        ).id;
        await tx.workspaceMembership.update({ where: { id: memberId }, data: { userId } });
        await tx.employee.updateMany({ where: { membershipId: memberId }, data: { userId } });
      }
      await tx.invitation.update({
        where: { id: invitation.id },
        data: {
          provisionedUserId: userId,
          recipientEmail: contact.email,
          recipientPhoneNumber: contact.phone,
          // The old link was sent to the old contact
          tokenHash: crypto.createHash('sha256').update(crypto.randomBytes(32)).digest('hex'),
        },
      });
      await tx.employee.updateMany({
        where: { membershipId: memberId },
        data: { email: contact.email, phoneNumber: contact.phone },
      });
    });
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'account.pending_contact_updated',
      resourceType: 'workspace_membership',
      resourceId: memberId,
    });
    return { updated: true, message: 'Contact updated. Resend the activation to send a new link.' };
  }

  assertNotScopedSelf(actorId: string, targetUserId: string): void {
    if (actorId === targetUserId) {
      throw new ForbiddenException({
        code: 'CANNOT_MANAGE_SELF',
        message: 'You cannot change your own access.',
      });
    }
  }
}
