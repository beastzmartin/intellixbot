import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { parseJson } from '../core/catalog';
import { MeteringService } from '../core/metering.service';
import { PlatformAuditService } from '../core/platform-audit.service';
import { AdminContext } from './platform-admin.guard';
import { ListQuery, SupportAccessDto, TicketReplyDto, TicketUpdateDto } from './platform.dto';
import { pageOf, paging, sortOf } from './util';

const contains = (s: string) => ({ contains: s, mode: 'insensitive' as const });

@Injectable()
export class SupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: PlatformAuditService,
    private readonly metering: MeteringService,
    private readonly authz: AuthorizationService,
  ) {}

  // --------------------------------------------------------------- Customer

  async open(userId: string, dto: { category: string; subject: string; body: string; workspaceId?: string }) {
    if (dto.workspaceId) await this.assertMember(userId, dto.workspaceId);
    const open = await this.prisma.supportTicket.count({ where: { userId, createdAt: { gt: new Date(Date.now() - 3_600_000) } } });
    if (open >= 10) throw new BadRequestException({ code: 'TOO_MANY_TICKETS', message: 'You opened several requests recently. Please wait a while.' });
    const t = await this.prisma.supportTicket.create({
      data: {
        userId,
        workspaceId: dto.workspaceId,
        category: dto.category,
        subject: dto.subject,
        messages: { create: { authorId: userId, authorKind: 'CUSTOMER', body: dto.body } },
      },
    });
    return this.mineOne(userId, t.id);
  }

  private async assertMember(userId: string, workspaceId: string) {
    const ws = await this.prisma.workspace.findFirst({
      where: { id: workspaceId, OR: [{ ownerId: userId }, { members: { some: { userId, status: 'ACTIVE' } } }] },
    });
    if (!ws) throw new ForbiddenException({ code: 'NOT_A_MEMBER', message: 'You are not a member of this workspace.' });
    return ws;
  }

  mine(userId: string) {
    return this.prisma.supportTicket.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' }, take: 100 });
  }

  async mineOne(userId: string, id: string) {
    const t = await this.prisma.supportTicket.findFirst({
      where: { id, userId },
      // Internal notes never leave the platform team
      include: { messages: { where: { isInternal: false }, orderBy: { createdAt: 'asc' } } },
    });
    if (!t) throw new NotFoundException('Request not found.');
    return { ...t, assigneeId: undefined, messages: t.messages.map((m) => ({ id: m.id, author: m.authorKind === 'CUSTOMER' ? 'You' : 'Support', authorKind: m.authorKind, body: m.body, createdAt: m.createdAt })) };
  }

  async customerReply(userId: string, id: string, body: string) {
    const t = await this.prisma.supportTicket.findFirst({ where: { id, userId } });
    if (!t) throw new NotFoundException('Request not found.');
    if (t.status === 'CLOSED') throw new BadRequestException({ code: 'TICKET_CLOSED', message: 'This request is closed. Open a new one.' });
    await this.prisma.$transaction([
      this.prisma.supportTicketMessage.create({ data: { ticketId: id, authorId: userId, authorKind: 'CUSTOMER', body } }),
      this.prisma.supportTicket.update({ where: { id }, data: { status: ['WAITING_CUSTOMER', 'RESOLVED'].includes(t.status) ? 'OPEN' : t.status, resolvedAt: null } }),
    ]);
    return this.mineOne(userId, id);
  }

  // ------------------------------------------------------------------ Admin

  async list(q: ListQuery) {
    const where: Prisma.SupportTicketWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.category ? { category: q.category } : {}),
      ...(q.type ? { priority: q.type } : {}),
      ...(q.search ? { OR: [{ subject: contains(q.search) }, { user: { displayName: contains(q.search) } }, { workspace: { name: contains(q.search) } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.supportTicket.findMany({
        where,
        orderBy: sortOf(q, ['updatedAt', 'createdAt', 'number'] as const, 'updatedAt'),
        skip: paging(q).skip,
        take: paging(q).take,
        include: { user: { select: { id: true, displayName: true, email: true } }, workspace: { select: { id: true, name: true, type: true } } },
      }),
      this.prisma.supportTicket.count({ where }),
    ]);
    return pageOf(rows.map((t) => ({ ...t, workspace: t.workspace?.type === 'PERSONAL' ? { id: t.workspace.id, name: 'Personal workspace' } : t.workspace })), total, q);
  }

  async get(id: string) {
    const t = await this.prisma.supportTicket.findUnique({
      where: { id },
      include: { user: { select: { id: true, displayName: true, email: true, phoneNumber: true } }, workspace: { select: { id: true, name: true, type: true } }, messages: { orderBy: { createdAt: 'asc' } }, grants: { orderBy: { createdAt: 'desc' } } },
    });
    if (!t) throw new NotFoundException('Ticket not found.');
    const ids = [...new Set([...t.messages.map((m) => m.authorId), t.assigneeId || ''])];
    const people = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } });
    const name = (x: string | null) => people.find((p) => p.id === x)?.displayName || null;
    const errors = t.workspaceId
      ? await this.prisma.messageDelivery.findMany({ where: { workspaceId: t.workspaceId, status: { in: ['FAILED', 'CONFIGURATION_ERROR', 'BLOCKED'] } }, orderBy: { createdAt: 'desc' }, take: 10, select: { channel: true, category: true, status: true, errorCode: true, errorMessage: true, createdAt: true } })
      : [];
    return { ...t, assignee: name(t.assigneeId), messages: t.messages.map((m) => ({ ...m, author: name(m.authorId) || 'Unknown' })), recentErrors: errors };
  }

  async assignees() {
    const rows = await this.prisma.platformAdmin.findMany({ where: { status: 'ACTIVE' }, include: { user: { select: { id: true, displayName: true } } } });
    return rows.map((r) => r.user);
  }

  async update(admin: AdminContext, id: string, dto: TicketUpdateDto) {
    const t = await this.prisma.supportTicket.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Ticket not found.');
    if (dto.assigneeId) {
      const a = await this.prisma.platformAdmin.findFirst({ where: { userId: dto.assigneeId, status: 'ACTIVE' } });
      if (!a) throw new BadRequestException({ code: 'INVALID_ASSIGNEE', message: 'Choose an active administrator.' });
    }
    const now = new Date();
    const changes = (['status', 'priority', 'assigneeId'] as const).filter((k) => dto[k] !== undefined && dto[k] !== t[k]);
    if (!changes.length) return this.get(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.supportTicket.update({
        where: { id },
        data: { ...dto, ...(dto.status === 'RESOLVED' ? { resolvedAt: now } : {}), ...(dto.status === 'CLOSED' ? { closedAt: now } : {}) },
      });
      await tx.supportTicketMessage.create({
        data: { ticketId: id, authorId: admin.userId, authorKind: 'SYSTEM', isInternal: true, body: changes.map((k) => `${k}: ${t[k] || 'none'} → ${dto[k] || 'none'}`).join('; ') },
      });
    });
    return this.get(id);
  }

  async reply(admin: AdminContext, id: string, dto: TicketReplyDto) {
    const t = await this.prisma.supportTicket.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Ticket not found.');
    await this.prisma.$transaction(async (tx) => {
      await tx.supportTicketMessage.create({ data: { ticketId: id, authorId: admin.userId, authorKind: 'ADMIN', isInternal: Boolean(dto.internal), body: dto.body } });
      if (!dto.internal) await tx.supportTicket.update({ where: { id }, data: { status: ['RESOLVED', 'CLOSED'].includes(t.status) ? t.status : 'WAITING_CUSTOMER' } });
    });
    return this.get(id);
  }

  // ---------------------------------------------------------- Support access

  async requestAccess(admin: AdminContext, dto: SupportAccessDto) {
    const ws = await this.prisma.workspace.findUnique({ where: { id: dto.workspaceId } });
    if (!ws || ws.deletedAt) throw new NotFoundException('Workspace not found.');
    if (ws.type === 'PERSONAL') throw new ForbiddenException({ code: 'PERSONAL_WORKSPACE_PRIVATE', message: 'Personal workspaces are private and cannot be opened by support.' });
    if (!dto.scope.length) throw new BadRequestException({ code: 'SCOPE_REQUIRED', message: 'Choose what you need to see.' });
    const g = await this.prisma.$transaction(async (tx) => {
      const grant = await tx.supportAccessGrant.create({
        data: { workspaceId: ws.id, ticketId: dto.ticketId, adminUserId: admin.userId, scope: JSON.stringify(dto.scope), reason: dto.reason, hours: dto.hours },
      });
      await this.audit.log(admin, { action: 'support.access.requested', targetType: 'support_access', targetId: grant.id, workspaceId: ws.id, updated: { scope: dto.scope, hours: dto.hours }, reason: dto.reason }, tx);
      return grant;
    });
    await this.metering.notifyOwner(ws.id, 'SUPPORT_ACCESS_REQUESTED', 'Support asked for temporary access', 'Review and approve or decline it in Billing & Support.', `support-access:${g.id}`);
    return g;
  }

  async workspaceGrants(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.SETTINGS_SECURITY, { workspaceId });
    const rows = await this.prisma.supportAccessGrant.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, take: 50 });
    return rows.map((g) => ({ ...g, scope: parseJson<string[]>(g.scope, []), adminUserId: undefined, status: this.grantStatus(g) }));
  }

  private grantStatus(g: { status: string; expiresAt: Date | null }): string {
    return g.status === 'APPROVED' && g.expiresAt && g.expiresAt <= new Date() ? 'EXPIRED' : g.status;
  }

  /** Only someone who controls the workspace's security can approve, and can withdraw at any time. */
  async decide(user: { id: string; displayName: string | null }, workspaceId: string, grantId: string, decision: 'APPROVE' | 'DENY' | 'REVOKE') {
    await this.authz.assertPermission(user.id, PermissionKey.SETTINGS_SECURITY, { workspaceId });
    const g = await this.prisma.supportAccessGrant.findFirst({ where: { id: grantId, workspaceId } });
    if (!g) throw new NotFoundException('Request not found.');
    if (g.adminUserId === user.id && decision === 'APPROVE') throw new ForbiddenException({ code: 'SELF_ACTION', message: 'Someone else must approve your own request.' });
    const from = decision === 'REVOKE' ? 'APPROVED' : 'REQUESTED';
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.supportAccessGrant.updateMany({
        where: { id: grantId, status: from },
        data: {
          status: decision === 'APPROVE' ? 'APPROVED' : decision === 'DENY' ? 'DENIED' : 'REVOKED',
          decidedBy: user.id,
          decidedAt: now,
          ...(decision === 'APPROVE' ? { expiresAt: new Date(now.getTime() + g.hours * 3_600_000) } : {}),
        },
      });
      if (!r.count) throw new BadRequestException({ code: 'INVALID_STATE', message: 'This request was already handled.' });
      await this.audit.log(
        { userId: null, label: `Customer: ${user.displayName || 'workspace administrator'}` },
        { action: `support.access.${decision === 'APPROVE' ? 'granted' : decision === 'DENY' ? 'denied' : 'revoked'}`, targetType: 'support_access', targetId: grantId, workspaceId, updated: { scope: parseJson(g.scope, []) } },
        tx,
      );
    });
    return this.workspaceGrants(user.id, workspaceId);
  }

  async myGrants(admin: AdminContext) {
    const rows = await this.prisma.supportAccessGrant.findMany({ where: { adminUserId: admin.userId }, orderBy: { createdAt: 'desc' }, take: 50, include: { workspace: { select: { id: true, name: true } } } });
    return rows.map((g) => ({ ...g, scope: parseJson<string[]>(g.scope, []), status: this.grantStatus(g) }));
  }

  /** Read-only diagnostics within the approved scope and time. Never titles, descriptions, files, or messages. */
  async diagnostics(admin: AdminContext, grantId: string) {
    const g = await this.prisma.supportAccessGrant.findFirst({ where: { id: grantId, adminUserId: admin.userId } });
    if (!g) throw new NotFoundException('Access grant not found.');
    if (this.grantStatus(g) !== 'APPROVED') throw new ForbiddenException({ code: 'ACCESS_NOT_ACTIVE', message: `This access is ${this.grantStatus(g).toLowerCase()}.` });
    const scope = parseJson<string[]>(g.scope, []);
    const workspaceId = g.workspaceId;
    await this.prisma.supportAccessGrant.update({ where: { id: g.id }, data: { lastUsedAt: new Date(), useCount: { increment: 1 } } });
    await this.audit.log(admin, { action: 'support.access.used', targetType: 'support_access', targetId: g.id, workspaceId, updated: { scope } });
    const p = this.prisma;
    const since = new Date(Date.now() - 30 * 86_400_000);
    return {
      workspaceId,
      scope,
      expiresAt: g.expiresAt,
      settings: scope.includes('SETTINGS') ? await p.workspaceSettings.findUnique({ where: { workspaceId }, select: { enabledModules: true, workingDays: true, inAppNotifications: true, emailNotifications: true, whatsappNotifications: true, taskReminders: true, requireTaskApproval: true } }) : undefined,
      members: scope.includes('MEMBERS') ? await p.workspaceMembership.findMany({ where: { workspaceId }, take: 500, select: { status: true, memberType: true, joinedAt: true, user: { select: { displayName: true } }, role: { select: { name: true } } } }) : undefined,
      delivery: scope.includes('DELIVERY') ? await p.messageDelivery.findMany({ where: { workspaceId, createdAt: { gt: since } }, orderBy: { createdAt: 'desc' }, take: 100, select: { channel: true, category: true, status: true, errorCode: true, errorMessage: true, recipientMasked: true, createdAt: true } }) : undefined,
      automation: scope.includes('AUTOMATION') ? await p.automationExecution.findMany({ where: { workspaceId, status: { in: ['FAILED', 'SKIPPED', 'PARTIALLY_SUCCEEDED'] }, createdAt: { gt: since } }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, ruleId: true, status: true, failureCode: true, triggerEvent: true, createdAt: true } }) : undefined,
      tasks: scope.includes('TASK_METADATA') ? await p.task.groupBy({ by: ['priority'], where: { workspaceId, deletedAt: null }, _count: true }) : undefined,
    };
  }
}
