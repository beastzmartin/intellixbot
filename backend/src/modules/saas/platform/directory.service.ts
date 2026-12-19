import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, User } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { IntellixService } from '../../auth/providers/intellix/intellix.service';
import { AccountNoticeService, ChannelResult } from '../../auth/services/account-notice.service';
import { IdentifierService, normalizeEmail } from '../../auth/services/identifier.service';
import { PhoneService } from '../../auth/services/phone.service';
import { SessionService } from '../../auth/services/session.service';
import { EmailService } from '../../invitations/services/email.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { SystemRoleKey } from '../../rbac/constants/permissions.constant';
import { WorkspacesService } from '../../workspaces/services/workspaces.service';
import { parseJson } from '../core/catalog';
import { EntitlementsService } from '../core/entitlements.service';
import { PlatformAuditService } from '../core/platform-audit.service';
import { PlatformSettingsService } from '../core/platform-settings.service';
import { SubscriptionsService } from '../core/subscriptions.service';
import { AdminContext } from './platform-admin.guard';
import { AdminCustomerDto, CreateCustomerWorkspaceDto, CreateUserDto, ListQuery } from './platform.dto';
import { pageOf, paging, range, sortOf } from './util';

const contains = (s: string) => ({ contains: s, mode: 'insensitive' as const });

/** Users, workspaces, and customers as account metadata. Never reads tasks, files, or messages. */
@Injectable()
export class PlatformDirectoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: PlatformAuditService,
    private readonly sessions: SessionService,
    private readonly identifiers: IdentifierService,
    private readonly phones: PhoneService,
    private readonly email: EmailService,
    private readonly intellix: IntellixService,
    private readonly notices: AccountNoticeService,
    private readonly workspaces: WorkspacesService,
    private readonly authz: AuthorizationService,
    private readonly entitlements: EntitlementsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly settings: PlatformSettingsService,
  ) {}

  // ------------------------------------------------------------------ Users

  async users(q: ListQuery) {
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...(q.status ? { status: q.status } : {}),
      ...(q.type ? { accountType: q.type } : {}),
      ...(q.category === 'UNVERIFIED' ? { emailVerifiedAt: null, phoneVerifiedAt: null } : {}),
      ...(q.category === 'MFA' ? { mfaCredentials: { some: { confirmedAt: { not: null } } } } : {}),
      ...(range(q) ? { createdAt: range(q) } : {}),
      ...(q.search
        ? { OR: [{ displayName: contains(q.search) }, { email: contains(q.search) }, { phoneNumber: contains(q.search) }, { id: q.search }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: sortOf(q, ['createdAt', 'displayName', 'lastActiveAt', 'lastLoginAt'] as const, 'createdAt'),
        ...paging2(q),
        include: {
          passwordCredential: { select: { userId: true } },
          oauthAccounts: { select: { provider: true } },
          mfaCredentials: { select: { confirmedAt: true } },
          sessions: { where: { revokedAt: null }, orderBy: { lastActivityAt: 'desc' }, take: 1, select: { lastActivityAt: true } },
          _count: { select: { workspaceMemberships: { where: { status: 'ACTIVE' } }, sessions: { where: { revokedAt: null, expiresAt: { gt: new Date() } } } } },
          platformAdmin: { select: { status: true } },
        },
      }),
      this.prisma.user.count({ where }),
    ]);
    return pageOf(rows.map((u) => this.userRow(u)), total, q);
  }

  private userRow(
    u: User & {
      passwordCredential?: unknown;
      oauthAccounts?: Array<{ provider: string }>;
      mfaCredentials?: Array<{ confirmedAt: Date | null }>;
      sessions?: Array<{ lastActivityAt: Date }>;
      _count?: { workspaceMemberships: number; sessions: number };
      platformAdmin?: { status: string } | null;
    },
  ) {
    return {
      id: u.id,
      name: u.displayName,
      email: u.email,
      phoneNumber: u.phoneNumber,
      emailVerified: Boolean(u.emailVerifiedAt),
      phoneVerified: Boolean(u.phoneVerifiedAt),
      loginMethods: [
        ...(u.passwordCredential ? ['PASSWORD'] : []),
        ...(u.phoneVerifiedAt ? ['WHATSAPP_OTP'] : []),
        ...(u.emailVerifiedAt ? ['EMAIL_OTP'] : []),
        ...(u.oauthAccounts || []).map((o) => o.provider),
      ],
      mfaEnabled: Boolean(u.mfaCredentials?.some((m) => m.confirmedAt)),
      status: u.status,
      suspensionReason: u.suspensionReason,
      accountType: u.accountType,
      registeredAt: u.createdAt,
      lastActiveAt: u.sessions?.[0]?.lastActivityAt || u.lastActiveAt || u.lastLoginAt,
      workspaceCount: u._count?.workspaceMemberships ?? 0,
      activeSessions: u._count?.sessions ?? 0,
      isPlatformAdmin: u.platformAdmin?.status === 'ACTIVE',
    };
  }

  async user(id: string) {
    const u = await this.prisma.user.findUnique({
      where: { id },
      include: {
        passwordCredential: { select: { userId: true } },
        oauthAccounts: { select: { provider: true } },
        mfaCredentials: { select: { confirmedAt: true } },
        sessions: { where: { revokedAt: null }, orderBy: { lastActivityAt: 'desc' }, take: 1, select: { lastActivityAt: true } },
        _count: { select: { workspaceMemberships: { where: { status: 'ACTIVE' } }, sessions: { where: { revokedAt: null, expiresAt: { gt: new Date() } } } } },
        platformAdmin: { select: { status: true } },
        workspaceMemberships: {
          include: { workspace: { select: { id: true, name: true, type: true, status: true, ownerId: true } }, role: { select: { name: true } } },
        },
        billingCustomers: { select: { id: true, name: true } },
        supportTickets: { orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, number: true, subject: true, status: true } },
      },
    });
    if (!u) throw new NotFoundException('User not found.');
    const businessWsIds = u.workspaceMemberships
      .filter((m) => m.workspace.type !== 'PERSONAL')
      .map((m) => m.workspace.id);
    const [subs, wallets] = businessWsIds.length
      ? await Promise.all([
          this.prisma.workspaceSubscription.findMany({
            where: { workspaceId: { in: businessWsIds } },
            select: {
              workspaceId: true,
              planId: true,
              planCode: true,
              planName: true,
              billingMode: true,
              status: true,
              billingCycle: true,
              currentPeriodEnd: true,
              trialEndsAt: true,
            },
          }),
          this.prisma.wallet.findMany({
            where: { workspaceId: { in: businessWsIds } },
            select: { workspaceId: true, kind: true, currency: true, balanceMinor: true },
          }),
        ])
      : [[], []];
    const subByWs = new Map(subs.map((s) => [s.workspaceId, s]));
    const walletsByWs = new Map<string, Array<{ kind: string; currency: string; balanceMinor: number }>>();
    for (const w of wallets) {
      const list = walletsByWs.get(w.workspaceId) || [];
      list.push({ kind: w.kind, currency: w.currency, balanceMinor: w.balanceMinor });
      walletsByWs.set(w.workspaceId, list);
    }
    return {
      ...this.userRow(u),
      memberships: u.workspaceMemberships
        // The existence of a private workspace is shown; its content and name are not
        .map((m) => {
          const isPersonal = m.workspace.type === 'PERSONAL';
          const wsWallets = isPersonal ? [] : walletsByWs.get(m.workspace.id) || [];
          return {
            workspaceId: m.workspace.id,
            workspace: isPersonal ? 'Personal workspace' : m.workspace.name,
            type: m.workspace.type,
            workspaceStatus: m.workspace.status,
            isOwner: m.workspace.ownerId === u.id,
            role: m.role.name,
            status: m.status,
            joinedAt: m.joinedAt,
            subscription: isPersonal ? null : subByWs.get(m.workspace.id) || null,
            walletBalanceMinor: wsWallets.reduce((sum, x) => sum + x.balanceMinor, 0),
            walletCurrency: wsWallets[0]?.currency || 'INR',
            wallets: wsWallets,
          };
        }),
      customers: u.billingCustomers,
      tickets: u.supportTickets,
    };
  }

  async securityEvents(id: string, q: ListQuery) {
    const [rows, total] = await Promise.all([
      this.prisma.securityEvent.findMany({ where: { userId: id }, orderBy: { createdAt: 'desc' }, ...paging2(q) }),
      this.prisma.securityEvent.count({ where: { userId: id } }),
    ]);
    return pageOf(
      rows.map((e) => ({ id: e.id, type: e.type, result: e.result, ipAddress: e.ipAddress, userAgent: e.userAgent, createdAt: e.createdAt })),
      total,
      q,
    );
  }

  /** Prepares an account that becomes usable only after its owner proves the contact. No password is set. */
  async createUser(admin: AdminContext, dto: CreateUserDto) {
    const email = dto.email ? normalizeEmail(dto.email) : null;
    const phone = dto.phone ? this.identifiers.parse(dto.phone, '+91').value : null;
    if (!email && !phone) {
      throw new BadRequestException({ code: 'CONTACT_REQUIRED', message: 'Enter an email address or a WhatsApp number.' });
    }
    const taken = await this.prisma.user.findFirst({
      where: { OR: [...(email ? [{ email, emailVerifiedAt: { not: null } }] : []), ...(phone ? [{ phoneNumber: phone }] : [])] },
    });
    if (taken) {
      throw new ConflictException({ code: 'ACCOUNT_EXISTS', message: 'An account with this contact already exists. Use the existing account.', memberId: taken.id });
    }
    if (phone && dto.direct !== false) return this.createDirect(admin, dto, phone);
    const roleId = await this.authz.getSystemRoleId(SystemRoleKey.OWNER, 'WORKSPACE');
    const created = await this.prisma.$transaction(async (tx) => {
      const prior = await tx.invitation.findFirst({
        where: {
          kind: 'ACTIVATION',
          provisionedUserId: { not: null },
          status: { in: ['PENDING', 'SENT', 'DELIVERED', 'EXPIRED'] },
          OR: [...(email ? [{ recipientEmail: email }] : []), ...(phone ? [{ recipientPhoneNumber: phone }] : [])],
        },
      });
      const pending = prior?.provisionedUserId
        ? await tx.user.findFirst({ where: { id: prior.provisionedUserId, status: 'PENDING_ACTIVATION' } })
        : null;
      const user =
        pending || (await tx.user.create({ data: { displayName: dto.fullName, status: 'PENDING_ACTIVATION', accountType: 'INTERNAL' } }));
      if (!pending) {
        await tx.invitation.create({
          data: {
            kind: 'ACTIVATION',
            invitationType: 'EMPLOYEE',
            fullName: dto.fullName,
            recipientEmail: email,
            recipientPhoneNumber: phone,
            provisionedUserId: user.id,
            roleId,
            // Claimed by proving the contact at registration. There is no usable link token.
            tokenHash: crypto.randomBytes(32).toString('hex'),
            invitedBy: admin.userId,
            expiresAt: new Date(Date.now() + 30 * 86_400_000),
          },
        });
      }
      await this.audit.log(admin, { action: 'user.created', targetType: 'user', targetId: user.id, updated: { name: dto.fullName }, reason: dto.reason }, tx);
      return user;
    });
    const delivery = dto.notify === false ? [] : await this.inviteContact(dto.fullName, email, phone);
    return { userId: created.id, status: created.status, registerUrl: this.notices.webUrl('/register'), delivery };
  }

  /** Ready at once. The person signs in with the number and its one-time code. */
  private async createDirect(admin: AdminContext, dto: CreateUserDto, phone: string) {
    const user = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: { displayName: dto.fullName, phoneNumber: phone, status: 'ACTIVE', accountType: 'INTERNAL', onboardingCompletedAt: new Date() },
      });
      await this.audit.log(admin, { action: 'user.created', targetType: 'user', targetId: u.id, updated: { name: dto.fullName, direct: true }, reason: dto.reason }, tx);
      return u;
    });
    return { userId: user.id, status: user.status, registerUrl: this.notices.webUrl('/login'), delivery: [] as ChannelResult[] };
  }

  private async inviteContact(name: string, email: string | null, phone: string | null): Promise<ChannelResult[]> {
    const app = await this.settings.get('branding.appName');
    const url = this.notices.webUrl('/register');
    const out: ChannelResult[] = [];
    const title = `Your ${app} account is ready`;
    const body = `${name}, finish setting up your account by verifying this contact. You choose your own sign-in method.`;
    if (email) {
      const r = await this.email.sendTransactionalEmail({ toEmail: email, subject: title, title, bodyText: body, actionLabel: 'Set up account', actionUrl: url, category: 'INVITATION' });
      out.push({ channel: 'EMAIL', status: r.status });
    }
    if (phone) {
      const r = await this.intellix.sendAccountNotice(this.phones.formatForIntellix(phone), title, `${body} ${url}`, 'platform-invite');
      out.push({ channel: 'WHATSAPP', status: r.status });
    }
    return out;
  }

  async resendInvite(admin: AdminContext, userId: string, reason: string) {
    const inv = await this.prisma.invitation.findFirst({
      where: { provisionedUserId: userId, kind: 'ACTIVATION', workspaceId: null, status: { not: 'ACCEPTED' } },
      orderBy: { createdAt: 'desc' },
    });
    if (!inv) {
      throw new BadRequestException({ code: 'NOTHING_TO_RESEND', message: 'This account is already verified, or was created by a workspace. The workspace can resend its own activation.' });
    }
    if (inv.lastSentAt && Date.now() - inv.lastSentAt.getTime() < 60_000) {
      throw new BadRequestException({ code: 'RESEND_TOO_SOON', message: 'Wait a minute before sending again.' });
    }
    await this.prisma.invitation.update({ where: { id: inv.id }, data: { lastSentAt: new Date(), resendCount: { increment: 1 }, expiresAt: new Date(Date.now() + 30 * 86_400_000) } });
    const delivery = await this.inviteContact(inv.fullName || 'Hello', inv.recipientEmail, inv.recipientPhoneNumber);
    await this.audit.log(admin, { action: 'user.verification.resent', targetType: 'user', targetId: userId, reason });
    return { delivery };
  }

  private async target(admin: AdminContext, id: string): Promise<User> {
    const u = await this.prisma.user.findUnique({ where: { id }, include: { platformAdmin: true } });
    if (!u) throw new NotFoundException('User not found.');
    if (id === admin.userId) throw new ForbiddenException({ code: 'SELF_ACTION', message: 'You cannot do this to your own account.' });
    if (u.platformAdmin && u.platformAdmin.status === 'ACTIVE' && !admin.isPrimaryOwner) {
      throw new ForbiddenException({ code: 'ADMIN_PROTECTED', message: 'Only the platform owner can do this to an administrator.' });
    }
    if (u.platformAdmin?.isPrimaryOwner) throw new ForbiddenException({ code: 'OWNER_PROTECTED', message: 'The platform owner account is protected.' });
    return u;
  }

  /** Blocks the whole account everywhere. Workspace-level suspension is separate and untouched. */
  async suspendUser(admin: AdminContext, id: string, reason: string) {
    const u = await this.target(admin, id);
    if (u.status !== 'ACTIVE') throw new BadRequestException({ code: 'NOT_ACTIVE', message: 'Only active accounts can be suspended.' });
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { status: 'SUSPENDED', suspendedAt: new Date(), suspensionReason: reason } });
      await this.audit.log(admin, { action: 'user.suspended', targetType: 'user', targetId: id, previous: { status: u.status }, updated: { status: 'SUSPENDED' }, reason }, tx);
    });
    await this.sessions.revokeAllUserSessions(id, 'PLATFORM_SUSPENDED');
    return this.user(id);
  }

  async reactivateUser(admin: AdminContext, id: string, reason: string) {
    const u = await this.target(admin, id);
    if (u.status !== 'SUSPENDED') throw new BadRequestException({ code: 'NOT_SUSPENDED', message: 'This account is not suspended.' });
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { status: 'ACTIVE', suspendedAt: null, suspensionReason: null } });
      await this.audit.log(admin, { action: 'user.reactivated', targetType: 'user', targetId: id, previous: { status: u.status }, updated: { status: 'ACTIVE' }, reason }, tx);
    });
    return this.user(id);
  }

  async revokeSessions(admin: AdminContext, id: string, reason: string) {
    await this.target(admin, id);
    await this.sessions.revokeAllUserSessions(id, 'PLATFORM_REVOKED');
    await this.audit.log(admin, { action: 'user.sessions.revoked', targetType: 'user', targetId: id, reason });
    return { revoked: true };
  }

  /** Asks the account owner to reset their own password. The administrator never sees or sets one. */
  async requestRecovery(admin: AdminContext, id: string, reason: string) {
    const u = await this.target(admin, id);
    const url = this.notices.webUrl('/forgot-password');
    const delivery: ChannelResult[] = [];
    const title = 'Reset your password';
    const body = 'Support sent you this link so you can choose a new password. Only you can do this, after verifying your own contact.';
    if (u.email && u.emailVerifiedAt) {
      const r = await this.email.sendTransactionalEmail({ toEmail: u.email, subject: title, title, bodyText: body, actionLabel: 'Reset password', actionUrl: url, category: 'SECURITY' });
      delivery.push({ channel: 'EMAIL', status: r.status });
    }
    if (u.phoneNumber && u.phoneVerifiedAt) {
      const r = await this.intellix.sendAccountNotice(this.phones.formatForIntellix(u.phoneNumber), title, `${body} ${url}`, 'platform-recovery');
      delivery.push({ channel: 'WHATSAPP', status: r.status });
    }
    await this.audit.log(admin, { action: 'user.recovery.requested', targetType: 'user', targetId: id, updated: { delivery }, reason });
    return { delivery };
  }

  // ------------------------------------------------------------- Workspaces

  async listWorkspaces(q: ListQuery) {
    const where: Prisma.WorkspaceWhereInput = {
      deletedAt: null,
      status: q.status || { not: 'DELETED' },
      type: q.type === 'PERSONAL' ? 'PERSONAL' : q.type ? q.type : { not: 'PERSONAL' },
      ...(q.plan ? { subscription: { planCode: q.plan } } : {}),
      ...(q.category ? { subscription: { status: q.category } } : {}),
      ...(range(q) ? { createdAt: range(q) } : {}),
      ...(q.search
        ? { OR: [{ name: contains(q.search) }, { id: q.search }, { owner: { displayName: contains(q.search) } }, { owner: { email: contains(q.search) } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.workspace.findMany({
        where,
        orderBy: sortOf(q, ['createdAt', 'name', 'updatedAt'] as const, 'createdAt'),
        ...paging2(q),
        include: {
          owner: { select: { id: true, displayName: true, email: true, phoneNumber: true } },
          subscription: true,
          _count: { select: { members: { where: { status: { in: ['ACTIVE', 'INVITED'] } } } } },
        },
      }),
      this.prisma.workspace.count({ where }),
    ]);
    const items = [];
    for (const w of rows) {
      const e = await this.entitlements.forWorkspace(w.id);
      const personal = w.type === 'PERSONAL';
      const last = await this.prisma.workspaceMembership.aggregate({ where: { workspaceId: w.id }, _max: { lastActiveAt: true } });
      items.push({
        id: w.id,
        name: personal ? 'Personal workspace' : w.name,
        type: w.type,
        owner: { id: w.owner.id, name: w.owner.displayName, email: w.owner.email, phoneNumber: w.owner.phoneNumber },
        registeredAt: w.createdAt,
        planCode: e?.planCode || null,
        planName: e?.planName || null,
        subscriptionStatus: e?.status || null,
        members: w._count.members,
        seatLimit: e?.limits.seats ?? null,
        modules: personal ? [] : [...(e?.modules || [])],
        storageBytes: await this.entitlements.storageBytes(w.id),
        whatsappMessages: personal ? 0 : await this.entitlements.currentUsage(w.id, 'whatsapp_messages'),
        lastActivityAt: last._max.lastActiveAt || w.updatedAt,
        status: w.status,
        suspensionReason: w.suspensionReason,
      });
    }
    return pageOf(items, total, q);
  }

  async workspace(id: string) {
    const w = await this.prisma.workspace.findUnique({
      where: { id },
      include: { owner: { select: { id: true, displayName: true, email: true, phoneNumber: true, status: true } } },
    });
    if (!w || w.deletedAt) throw new NotFoundException('Workspace not found.');
    if (w.type === 'PERSONAL') {
      return {
        id: w.id,
        name: 'Personal workspace',
        type: w.type,
        status: w.status,
        owner: w.owner,
        registeredAt: w.createdAt,
        private: true,
      };
    }
    const sub = await this.subscriptions.ensure(id);
    const e = await this.entitlements.forWorkspace(id);
    const usage: Record<string, { used: number; limit: number | null }> = {};
    for (const [k, limit] of Object.entries(e?.limits || {})) {
      usage[k] = { used: await this.entitlements.currentUsage(id, k), limit };
    }
    const [events, payments, invoices, audit, wallets, grants] = await Promise.all([
      this.prisma.subscriptionEvent.findMany({ where: { workspaceId: id }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.payment.findMany({ where: { workspaceId: id }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, purpose: true, provider: true, status: true, amountMinor: true, currency: true, createdAt: true } }),
      this.prisma.workspaceInvoice.findMany({ where: { workspaceId: id }, orderBy: { issuedAt: 'desc' }, take: 20, select: { id: true, invoiceNumber: true, amountCents: true, currency: true, status: true, issuedAt: true } }),
      this.prisma.platformAuditLog.findMany({ where: { workspaceId: id }, orderBy: { sequence: 'desc' }, take: 30, select: { id: true, action: true, adminLabel: true, reason: true, createdAt: true } }),
      this.prisma.wallet.findMany({ where: { workspaceId: id } }),
      this.prisma.supportAccessGrant.findMany({ where: { workspaceId: id }, orderBy: { createdAt: 'desc' }, take: 10 }),
    ]);
    const attendanceGovernance = await this.entitlements.getWorkspaceAttendanceGovernance(id).catch(() => null);
    return {
      id: w.id,
      name: w.name,
      type: w.type,
      status: w.status,
      suspensionReason: w.suspensionReason,
      owner: w.owner,
      registeredAt: w.createdAt,
      country: w.country,
      contactEmail: w.contactEmail,
      contactPhone: w.contactPhone,
      subscription: sub && { ...sub, status: this.subscriptions.effectiveStatus(sub), terms: parseJson(sub.terms, null), overrides: parseJson(sub.overrides, {}), pendingChange: parseJson(sub.pendingChange, null) },
      entitlements: e && { access: e.access, modules: [...e.modules], denied: e.denied, limits: e.limits },
      usage,
      attendanceGovernance,
      events,
      payments,
      invoices,
      audit,
      wallets,
      grants,
    };
  }

  async createWorkspace(admin: AdminContext, dto: CreateCustomerWorkspaceDto) {
    let ownerId = dto.ownerUserId;
    let invite: Awaited<ReturnType<PlatformDirectoryService['createUser']>> | null = null;
    if (!ownerId) {
      if (!dto.owner) throw new BadRequestException({ code: 'OWNER_REQUIRED', message: 'Choose an existing owner or enter a new one.' });
      invite = await this.createUser(admin, { ...dto.owner, reason: dto.reason });
      ownerId = invite.userId;
    }
    const owner = await this.prisma.user.findUnique({ where: { id: ownerId } });
    if (!owner || !['ACTIVE', 'PENDING_ACTIVATION'].includes(owner.status)) {
      throw new BadRequestException({ code: 'OWNER_NOT_AVAILABLE', message: 'The owner account is not active.' });
    }
    const created = await this.workspaces.createWorkspace(ownerId, { name: dto.name, type: 'ORGANIZATION' } as never, true);
    const workspaceId = (created as { id: string }).id;
    await this.subscriptions.ensure(workspaceId);
    await this.audit.log(admin, { action: 'workspace.created', targetType: 'workspace', targetId: workspaceId, workspaceId, updated: { name: dto.name, ownerId }, reason: dto.reason });
    return { workspaceId, ownerId, invite };
  }

  private async businessWorkspace(id: string) {
    const w = await this.prisma.workspace.findUnique({ where: { id } });
    if (!w || w.deletedAt || w.status === 'DELETED') throw new NotFoundException('Workspace not found.');
    if (w.type === 'PERSONAL') {
      throw new ForbiddenException({ code: 'PERSONAL_WORKSPACE_PRIVATE', message: 'Personal workspaces are private. Suspend the account instead if required.' });
    }
    return w;
  }

  private async setWorkspaceStatus(admin: AdminContext, id: string, to: 'SUSPENDED' | 'ACTIVE' | 'ARCHIVED', from: string[], action: string, reason: string) {
    const w = await this.businessWorkspace(id);
    if (!from.includes(w.status)) {
      throw new BadRequestException({ code: 'INVALID_STATE', message: `This workspace is ${w.status.toLowerCase()}.` });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.workspace.update({
        where: { id },
        data: {
          status: to,
          suspendedAt: to === 'SUSPENDED' ? new Date() : null,
          suspensionReason: to === 'SUSPENDED' ? reason : null,
          archivedAt: to === 'ARCHIVED' ? new Date() : to === 'ACTIVE' ? null : w.archivedAt,
        },
      });
      await this.audit.log(admin, { action, targetType: 'workspace', targetId: id, workspaceId: id, previous: { status: w.status }, updated: { status: to }, reason }, tx);
    });
    this.entitlements.invalidate(id);
    await this.authz.invalidateAndNotify(id, undefined, admin.userId, 'WORKSPACE_STATUS_CHANGED');
    return this.workspace(id);
  }

  suspendWorkspace(admin: AdminContext, id: string, reason: string) {
    return this.setWorkspaceStatus(admin, id, 'SUSPENDED', ['ACTIVE', 'ARCHIVED'], 'workspace.suspended', reason);
  }
  reactivateWorkspace(admin: AdminContext, id: string, reason: string) {
    return this.setWorkspaceStatus(admin, id, 'ACTIVE', ['SUSPENDED', 'ARCHIVED'], 'workspace.reactivated', reason);
  }
  archiveWorkspace(admin: AdminContext, id: string, reason: string) {
    return this.setWorkspaceStatus(admin, id, 'ARCHIVED', ['ACTIVE', 'SUSPENDED'], 'workspace.archived', reason);
  }

  async invitations(q: ListQuery) {
    const where: Prisma.InvitationWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.type ? { kind: q.type } : {}),
      ...(q.search ? { OR: [{ fullName: contains(q.search) }, { recipientEmail: contains(q.search) }, { recipientPhoneNumber: contains(q.search) }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.invitation.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...paging2(q),
        select: {
          id: true, kind: true, fullName: true, recipientEmail: true, recipientPhoneNumber: true, invitationType: true, status: true,
          deliveryStatus: true, deliveryError: true, createdAt: true, expiresAt: true, acceptedAt: true, provisionedUserId: true,
          workspace: { select: { id: true, name: true } },
        },
      }),
      this.prisma.invitation.count({ where }),
    ]);
    return pageOf(rows, total, q);
  }

  // -------------------------------------------------------------- Customers

  async customers(q: ListQuery) {
    const soon = new Date(Date.now() + 14 * 86_400_000);
    const some = (s: Prisma.WorkspaceSubscriptionWhereInput): Prisma.BillingCustomerWhereInput => ({ subscriptions: { some: s } });
    const category: Record<string, Prisma.BillingCustomerWhereInput> = {
      NEW: { createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
      TRIAL: some({ status: 'TRIAL' }),
      FREE: { firstPaymentAt: null, NOT: some({ status: { in: ['TRIAL', 'SUSPENDED'] } }) },
      PAID: { firstPaymentAt: { not: null }, ...some({ status: { in: ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'] } }) },
      ENTERPRISE: { isEnterprise: true },
      EXPIRING: some({ OR: [{ status: 'TRIAL', trialEndsAt: { lte: soon } }, { status: 'ACTIVE', currentPeriodEnd: { lte: soon } }] }),
      CANCELLED: some({ OR: [{ status: { in: ['CANCELLED', 'EXPIRED'] } }, { cancelAtPeriodEnd: true }] }),
      SUSPENDED: { OR: [some({ status: 'SUSPENDED' }), some({ workspace: { status: 'SUSPENDED' } }), { primaryUser: { status: 'SUSPENDED' } }] },
    };
    const where: Prisma.BillingCustomerWhereInput = {
      AND: [
        q.category && category[q.category] ? category[q.category] : {},
        q.search
          ? { OR: [{ name: contains(q.search) }, { companyName: contains(q.search) }, { billingEmail: contains(q.search) }, { primaryUser: { phoneNumber: contains(q.search) } }] }
          : {},
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.billingCustomer.findMany({
        where,
        orderBy: sortOf(q, ['createdAt', 'name', 'firstPaymentAt'] as const, 'createdAt'),
        ...paging2(q),
        include: {
          primaryUser: { select: { id: true, displayName: true, email: true, phoneNumber: true, status: true } },
          subscriptions: { include: { workspace: { select: { id: true, name: true, status: true } } } },
        },
      }),
      this.prisma.billingCustomer.count({ where }),
    ]);
    const paid = await this.prisma.payment.groupBy({
      by: ['customerId', 'currency'],
      where: { customerId: { in: rows.map((r) => r.id) }, status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] } },
      _sum: { amountMinor: true, refundedMinor: true },
    });
    return pageOf(
      rows.map((c) => ({
        id: c.id,
        name: c.name,
        companyName: c.companyName,
        owner: c.primaryUser,
        billingEmail: c.billingEmail,
        isEnterprise: c.isEnterprise,
        createdAt: c.createdAt,
        firstPaymentAt: c.firstPaymentAt,
        workspaces: c.subscriptions.map((s) => ({ id: s.workspaceId, name: s.workspace.name, planName: s.planName, status: this.subscriptions.effectiveStatus(s), workspaceStatus: s.workspace.status })),
        totalPaid: paid.filter((p) => p.customerId === c.id).map((p) => ({ currency: p.currency, amountMinor: (p._sum.amountMinor || 0) - (p._sum.refundedMinor || 0) })),
      })),
      total,
      q,
    );
  }

  async customer(id: string) {
    const c = await this.prisma.billingCustomer.findUnique({
      where: { id },
      include: {
        primaryUser: { select: { id: true, displayName: true, email: true, phoneNumber: true, status: true, createdAt: true } },
        subscriptions: { include: { workspace: { select: { id: true, name: true, status: true, createdAt: true } } } },
        payments: { orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, workspaceId: true, purpose: true, provider: true, status: true, amountMinor: true, refundedMinor: true, currency: true, createdAt: true } },
        notes: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!c) throw new NotFoundException('Customer not found.');
    const ids = c.subscriptions.map((s) => s.workspaceId);
    const [tickets, invoices, history, authors] = await Promise.all([
      this.prisma.supportTicket.findMany({ where: { OR: [{ userId: c.primaryUserId }, { workspaceId: { in: ids } }] }, orderBy: { updatedAt: 'desc' }, take: 30, select: { id: true, number: true, subject: true, status: true, priority: true, updatedAt: true } }),
      this.prisma.workspaceInvoice.findMany({ where: { customerId: id }, orderBy: { issuedAt: 'desc' }, take: 50, select: { id: true, invoiceNumber: true, amountCents: true, currency: true, status: true, issuedAt: true, workspaceId: true } }),
      this.prisma.subscriptionEvent.findMany({ where: { workspaceId: { in: ids } }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.user.findMany({ where: { id: { in: c.notes.map((n) => n.authorId) } }, select: { id: true, displayName: true } }),
    ]);
    return {
      ...c,
      address: parseJson(c.address, null),
      notes: c.notes.map((n) => ({ ...n, author: authors.find((a) => a.id === n.authorId)?.displayName || 'Administrator' })),
      subscriptions: c.subscriptions.map((s) => ({ id: s.id, workspaceId: s.workspaceId, workspace: s.workspace.name, workspaceStatus: s.workspace.status, planName: s.planName, status: this.subscriptions.effectiveStatus(s), currentPeriodEnd: s.currentPeriodEnd, trialEndsAt: s.trialEndsAt })),
      tickets,
      invoices,
      history,
    };
  }

  async updateCustomer(admin: AdminContext, id: string, dto: AdminCustomerDto) {
    const before = await this.prisma.billingCustomer.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Customer not found.');
    await this.prisma.$transaction(async (tx) => {
      const { address, ...rest } = dto;
      const after = await tx.billingCustomer.update({ where: { id }, data: { ...rest, ...(address ? { address: JSON.stringify(address) } : {}) } });
      await this.audit.log(admin, { action: 'customer.updated', targetType: 'customer', targetId: id, previous: before, updated: after }, tx);
    });
    return this.customer(id);
  }

  async addNote(admin: AdminContext, id: string, body: string) {
    await this.customer(id);
    await this.prisma.customerNote.create({ data: { customerId: id, authorId: admin.userId, body } });
    return this.customer(id);
  }

  /** One search box over accounts, workspaces, customers, and tickets the role may see. */
  async search(admin: AdminContext, term: string) {
    if (term.length < 2) return { users: [], workspaces: [], customers: [], tickets: [] };
    const has = (p: string) => admin.permissions.includes(p);
    const q: ListQuery = { search: term, limit: 5 };
    const n = Number(term.replace(/^#/, ''));
    return {
      users: has('users.read') ? (await this.users(q)).items.map((u) => ({ id: u.id, name: u.name, detail: u.email || u.phoneNumber })) : [],
      workspaces: has('workspaces.read')
        ? (await this.prisma.workspace.findMany({ where: { type: { not: 'PERSONAL' }, deletedAt: null, OR: [{ name: contains(term) }, { id: term }] }, take: 5, select: { id: true, name: true, status: true } })).map((w) => ({ id: w.id, name: w.name, detail: w.status }))
        : [],
      customers: has('customers.read') ? (await this.customers(q)).items.map((c) => ({ id: c.id, name: c.companyName || c.name, detail: c.billingEmail })) : [],
      tickets: has('support.read')
        ? (await this.prisma.supportTicket.findMany({ where: { OR: [{ subject: contains(term) }, ...(Number.isInteger(n) && n > 0 && n < 2_000_000_000 ? [{ number: n }] : [])] }, take: 5 })).map((t) => ({ id: t.id, name: `#${t.number} ${t.subject}`, detail: t.status }))
        : [],
    };
  }
}

function paging2(q: ListQuery) {
  const { skip, take } = paging(q);
  return { skip, take };
}
