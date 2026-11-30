import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Announcement, Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { IntellixService } from '../../auth/providers/intellix/intellix.service';
import { AccountNoticeService } from '../../auth/services/account-notice.service';
import { PhoneService } from '../../auth/services/phone.service';
import { EmailService } from '../../invitations/services/email.service';
import { parseJson } from '../core/catalog';
import { PlatformAuditService } from '../core/platform-audit.service';
import { AdminContext } from './platform-admin.guard';
import { AnnouncementDto, ListQuery } from './platform.dto';
import { pageOf, paging } from './util';

interface Audience {
  kind: string;
  targets: string[];
}

@Injectable()
export class AnnouncementsService {
  private readonly logger = new Logger(AnnouncementsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: PlatformAuditService,
    private readonly email: EmailService,
    private readonly intellix: IntellixService,
    private readonly phones: PhoneService,
    private readonly notices: AccountNoticeService,
  ) {}

  async list(q: ListQuery) {
    const where: Prisma.AnnouncementWhereInput = { ...(q.status ? { status: q.status } : {}), ...(q.search ? { title: { contains: q.search, mode: 'insensitive' } } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.announcement.findMany({ where, orderBy: { createdAt: 'desc' }, skip: paging(q).skip, take: paging(q).take }),
      this.prisma.announcement.count({ where }),
    ]);
    const counts = await this.prisma.announcementDelivery.groupBy({ by: ['announcementId', 'channel', 'status'], where: { announcementId: { in: rows.map((r) => r.id) } }, _count: true });
    return pageOf(
      rows.map((a) => ({
        ...a,
        audience: parseJson(a.audience, null),
        channels: parseJson<string[]>(a.channels, []),
        results: counts.filter((c) => c.announcementId === a.id).map((c) => ({ channel: c.channel, status: c.status, count: c._count })),
      })),
      total,
      q,
    );
  }

  private data(dto: AnnouncementDto) {
    if (['WORKSPACES', 'PLANS', 'ROLES'].includes(dto.audience) && !dto.targets?.length) {
      throw new BadRequestException({ code: 'TARGETS_REQUIRED', message: 'Choose who should receive this.' });
    }
    if (!dto.channels.length) throw new BadRequestException({ code: 'CHANNEL_REQUIRED', message: 'Choose at least one channel.' });
    return {
      type: dto.type,
      title: dto.title,
      body: dto.body,
      actionUrl: dto.actionUrl || null,
      audience: JSON.stringify({ kind: dto.audience, targets: dto.targets || [] }),
      channels: JSON.stringify(dto.channels),
      startsAt: dto.startsAt ? new Date(dto.startsAt) : null,
      endsAt: dto.endsAt ? new Date(dto.endsAt) : null,
    };
  }

  async save(admin: AdminContext, dto: AnnouncementDto, id?: string) {
    const data = this.data(dto);
    if (id) {
      const r = await this.prisma.announcement.updateMany({ where: { id, status: { in: ['DRAFT', 'SCHEDULED'] } }, data });
      if (!r.count) throw new BadRequestException({ code: 'ALREADY_SENT', message: 'A sent announcement cannot be edited.' });
    }
    const a = id ? await this.prisma.announcement.findUniqueOrThrow({ where: { id } }) : await this.prisma.announcement.create({ data: { ...data, createdBy: admin.userId } });
    return { ...a, recipients: (await this.recipients(a)).length };
  }

  async send(admin: AdminContext, id: string) {
    const a = await this.prisma.announcement.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Announcement not found.');
    const later = a.startsAt && a.startsAt > new Date();
    const r = await this.prisma.announcement.updateMany({ where: { id, status: 'DRAFT' }, data: { status: later ? 'SCHEDULED' : 'SENDING' } });
    if (!r.count) throw new BadRequestException({ code: 'ALREADY_SENT', message: 'This announcement was already sent or scheduled.' });
    await this.audit.log(admin, { action: later ? 'announcement.scheduled' : 'announcement.sent', targetType: 'announcement', targetId: id, updated: { title: a.title, audience: a.audience, channels: a.channels } });
    if (!later) void this.deliver(id);
    return { status: later ? 'SCHEDULED' : 'SENDING' };
  }

  async cancel(admin: AdminContext, id: string) {
    const r = await this.prisma.announcement.updateMany({ where: { id, status: { in: ['DRAFT', 'SCHEDULED', 'SENT'] } }, data: { status: 'CANCELLED', endsAt: new Date() } });
    if (!r.count) throw new BadRequestException({ code: 'INVALID_STATE', message: 'This announcement cannot be cancelled.' });
    await this.audit.log(admin, { action: 'announcement.cancelled', targetType: 'announcement', targetId: id });
    return { status: 'CANCELLED' };
  }

  /** Runs from the scheduler: starts due announcements and resumes ones a restart interrupted. */
  async tick(): Promise<void> {
    await this.prisma.announcement.updateMany({ where: { status: 'SCHEDULED', startsAt: { lte: new Date() } }, data: { status: 'SENDING' } });
    const open = await this.prisma.announcement.findMany({ where: { status: 'SENDING', updatedAt: { lt: new Date(Date.now() - 120_000) } }, select: { id: true } });
    const due = await this.prisma.announcement.findMany({ where: { status: 'SENDING', deliveries: { none: {} } }, select: { id: true } });
    for (const id of new Set([...open, ...due].map((x) => x.id))) await this.deliver(id);
  }

  private async recipients(a: Announcement): Promise<string[]> {
    const { kind, targets } = parseJson<Audience>(a.audience, { kind: 'ALL', targets: [] });
    const members = (where: Prisma.WorkspaceWhereInput) =>
      this.prisma.workspaceMembership.findMany({
        where: { status: 'ACTIVE', user: { status: 'ACTIVE' }, workspace: { type: { not: 'PERSONAL' }, status: 'ACTIVE', deletedAt: null, ...where } },
        distinct: ['userId'],
        select: { userId: true },
      });
    let rows: Array<{ userId: string }>;
    if (kind === 'WORKSPACES') rows = await members({ id: { in: targets } });
    else if (kind === 'PLANS') rows = await members({ subscription: { planCode: { in: targets } } });
    else if (kind === 'TRIAL') rows = await members({ subscription: { status: 'TRIAL' } });
    else if (kind === 'PAID') rows = await members({ subscription: { status: { in: ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'] }, customer: { firstPaymentAt: { not: null } } } });
    else if (kind === 'ROLES') {
      rows = await this.prisma.workspaceMembership.findMany({ where: { status: 'ACTIVE', user: { status: 'ACTIVE' }, role: { key: { in: targets } }, workspace: { type: { not: 'PERSONAL' } } }, distinct: ['userId'], select: { userId: true } });
    } else rows = (await this.prisma.user.findMany({ where: { status: 'ACTIVE', deletedAt: null }, select: { id: true } })).map((u) => ({ userId: u.id }));
    return rows.map((r) => r.userId);
  }

  async deliver(id: string): Promise<void> {
    try {
      const a = await this.prisma.announcement.findUnique({ where: { id } });
      if (!a || a.status !== 'SENDING') return;
      const channels = parseJson<string[]>(a.channels, []);
      const promotional = a.type === 'PROMOTION';
      for (const userId of await this.recipients(a)) {
        for (const channel of channels) {
          // Claiming the row first means a retry or a second instance can never send twice
          const claim = await this.prisma.announcementDelivery.createMany({ data: [{ announcementId: id, userId, channel, status: 'PENDING' }], skipDuplicates: true });
          if (!claim.count) continue;
          const r = await this.sendOne(a, userId, channel, promotional);
          await this.prisma.announcementDelivery.update({ where: { announcementId_userId_channel: { announcementId: id, userId, channel } }, data: r });
        }
      }
      await this.prisma.announcement.update({ where: { id }, data: { status: 'SENT', sentAt: new Date() } });
    } catch (err) {
      this.logger.warn(`Announcement ${id} interrupted: ${(err as Error).message}`);
    }
  }

  private async sendOne(a: Announcement, userId: string, channel: string, promotional: boolean): Promise<{ status: string; detail?: string }> {
    if (channel === 'IN_APP') return { status: 'SENT' };
    const u = await this.prisma.user.findUnique({ where: { id: userId }, include: { notificationPreferences: { where: { workspaceId: null, category: promotional ? 'PROMOTION' : 'ANNOUNCEMENT', channel } } } });
    const pref = u?.notificationPreferences[0];
    // Offers need an explicit opt-in. Service messages can be opted out of, except security and incidents
    if (promotional && !pref?.enabled) return { status: 'SKIPPED', detail: 'No marketing consent' };
    if (pref && !pref.enabled && !['SECURITY', 'INCIDENT'].includes(a.type)) return { status: 'SKIPPED', detail: 'Turned off by the user' };
    const url = a.actionUrl ? (a.actionUrl.startsWith('/') ? this.notices.webUrl(a.actionUrl) : a.actionUrl) : undefined;
    if (channel === 'EMAIL') {
      if (!u?.email || !u.emailVerifiedAt) return { status: 'SKIPPED', detail: 'No verified email' };
      const r = await this.email.sendTransactionalEmail({ toEmail: u.email, subject: a.title, title: a.title, bodyText: a.body, actionLabel: 'Learn more', actionUrl: url, category: 'ANNOUNCEMENT' });
      return { status: r.status, detail: r.errorMessage?.slice(0, 200) };
    }
    if (!u?.phoneNumber || !u.phoneVerifiedAt) return { status: 'SKIPPED', detail: 'No verified WhatsApp number' };
    const r = await this.intellix.sendAnnouncement(this.phones.formatForIntellix(u.phoneNumber), a.title, url ? `${a.body} ${url}` : a.body);
    return { status: r.success ? 'SENT' : r.status === 'CONFIGURATION_ERROR' ? 'CONFIGURATION_ERROR' : 'FAILED', detail: r.errorMessage?.slice(0, 200) };
  }

  // -------------------------------------------------------------- Recipient

  async active(userId: string) {
    const now = new Date();
    const rows = await this.prisma.announcementDelivery.findMany({
      where: {
        userId,
        channel: 'IN_APP',
        dismissedAt: null,
        status: 'SENT',
        announcement: { status: { in: ['SENT', 'SENDING'] }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      },
      orderBy: { createdAt: 'desc' },
      take: 5,
      include: { announcement: { select: { type: true, title: true, body: true, actionUrl: true } } },
    });
    return rows.map((r) => ({ id: r.id, ...r.announcement }));
  }

  async dismiss(userId: string, id: string) {
    await this.prisma.announcementDelivery.updateMany({ where: { id, userId }, data: { dismissedAt: new Date() } });
    return { dismissed: true };
  }

  async deliveries(q: ListQuery) {
    const where: Prisma.AnnouncementDeliveryWhereInput = { ...(q.status ? { status: q.status } : {}), ...(q.type ? { channel: q.type } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.announcementDelivery.findMany({ where, orderBy: { createdAt: 'desc' }, skip: paging(q).skip, take: paging(q).take, include: { announcement: { select: { title: true, type: true } } } }),
      this.prisma.announcementDelivery.count({ where }),
    ]);
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, displayName: true } });
    return pageOf(rows.map((r) => ({ ...r, user: users.find((u) => u.id === r.userId)?.displayName || null })), total, q);
  }
}
