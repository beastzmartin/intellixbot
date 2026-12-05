import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  ALL_NOTIFICATION_CHANNELS,
  ALL_RECIPIENT_TYPES,
  NotificationChannelType,
  NotificationRecipientType,
  SELECTOR_RECIPIENT_TYPES,
} from '../constants/notification.types';
import { describeExclusion, normalizeAudienceSpec } from '../constants/notification-audience';
import { normalizeNotificationEventKey } from '../constants/notification-event-registry';
import { NotificationRecipientService } from './notification-recipient.service';
import { NotificationPolicyService } from './notification-policy.service';

export interface AudiencePreviewInput {
  eventKey?: string;
  recipientTypes: string[];
  specificUserIds?: string[];
  specificRoleKeys?: string[];
  audience?: unknown;
  channels?: string[];
  resourceType?: string;
  resourceId?: string;
  departmentId?: string | null;
  projectId?: string | null;
  targetUserId?: string | null;
  /** Preview as if this member caused the event (self-suppression). Defaults to the caller. */
  actorUserId?: string | null;
}

const PREVIEW_LIST_LIMIT = 100;
const VALID_TYPES = new Set(ALL_RECIPIENT_TYPES.map((t) => t.key as string));

/**
 * Engine V2 audience preview: who would receive a notification right now,
 * on which channels they can be reached, and who is left out and why.
 * Resolution runs through the same code path as real delivery.
 */
@Injectable()
export class NotificationAudienceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly recipients: NotificationRecipientService,
    private readonly policy: NotificationPolicyService,
  ) {}

  async preview(workspaceId: string, callerId: string, input: AudiencePreviewInput) {
    const recipientTypes = (input.recipientTypes || []).filter((t) => VALID_TYPES.has(t)) as NotificationRecipientType[];
    if (recipientTypes.length === 0 && !(input.specificUserIds || []).length) {
      throw new BadRequestException({ code: 'AUDIENCE_EMPTY', message: 'Choose at least one audience.' });
    }
    const audience = normalizeAudienceSpec(input.audience);
    const warnings: string[] = [];
    for (const t of SELECTOR_RECIPIENT_TYPES) {
      if (!recipientTypes.includes(t)) continue;
      if (t === 'SELECTED_TEAMS' && !audience.teamIds?.length) warnings.push('Selected teams is on, but no team is chosen.');
      if (t === 'SELECTED_DEPARTMENTS' && !audience.departmentIds?.length) {
        warnings.push('Selected departments is on, but no department is chosen.');
      }
      if (t === 'PERMISSION_GROUP' && !audience.permissionKeys?.length) {
        warnings.push('People with a permission is on, but no permission is chosen.');
      }
    }

    const eventKey = input.eventKey ? normalizeNotificationEventKey(input.eventKey) || input.eventKey : undefined;
    const result = await this.recipients.resolveRecipientsDetailed({
      workspaceId,
      actorId: input.actorUserId === undefined ? callerId : input.actorUserId,
      recipientTypes,
      specificUserIds: input.specificUserIds,
      specificRoleKeys: input.specificRoleKeys,
      audience,
      // The previewed person anchors reporting-line audiences; they are only a
      // recipient when "Subject / affected user" is chosen.
      subjectUserId: input.targetUserId || null,
      targetUserId: recipientTypes.includes('TARGET_USER') ? input.targetUserId || null : null,
      resourceType: (input.resourceType || 'WORKSPACE').toUpperCase(),
      resourceId: input.resourceId || workspaceId,
      departmentId: input.departmentId || null,
      projectId: input.projectId || null,
      eventKey,
      suppressSelf: true,
    });

    const requested = (input.channels?.length ? input.channels : ['IN_APP']).filter((c): c is NotificationChannelType =>
      (ALL_NOTIFICATION_CHANNELS as string[]).includes(c),
    );
    const policy = await this.policy.getWorkspacePolicy(workspaceId);
    const channelState = new Map(policy.channels.map((c: any) => [c.channel, c]));
    const unavailableChannels = requested
      .filter((c) => !channelState.get(c)?.workspaceAvailable)
      .map((c) => ({ channel: c, reason: channelState.get(c)?.platformLockedReason || 'Not available' }));

    const ids = result.recipients.map((r) => r.userId);
    const [devices, optOuts] = await Promise.all([
      ids.length
        ? this.prisma.notificationDeviceToken.findMany({
            where: { userId: { in: ids }, status: 'ACTIVE' },
            select: { userId: true, platform: true },
          })
        : Promise.resolve([] as Array<{ userId: string; platform: string }>),
      ids.length
        ? this.prisma.notificationConsent.findMany({
            where: { userId: { in: ids }, status: 'OPTED_OUT', scopeKey: { in: ['GLOBAL', workspaceId] } },
            select: { userId: true, channel: true },
          })
        : Promise.resolve([] as Array<{ userId: string; channel: string }>),
    ]);
    const hasWeb = new Set(devices.filter((d) => d.platform === 'WEB').map((d) => d.userId));
    const hasMobile = new Set(devices.filter((d) => d.platform !== 'WEB').map((d) => d.userId));
    const optedOut = new Set(optOuts.map((o) => `${o.userId}:${o.channel}`));

    const channelCounts: Record<string, number> = Object.fromEntries(requested.map((c) => [c, 0]));
    const recipients = result.recipients.map((r) => {
      const reachable: Record<string, boolean> = {};
      for (const ch of requested) {
        let ok = Boolean(channelState.get(ch)?.workspaceAvailable) && !optedOut.has(`${r.userId}:${ch}`);
        if (ch === 'EMAIL') ok = ok && Boolean(r.email);
        if (ch === 'WHATSAPP') ok = ok && Boolean(r.phoneNumber);
        if (ch === 'WEB_PUSH') ok = ok && hasWeb.has(r.userId);
        if (ch === 'MOBILE_PUSH') ok = ok && hasMobile.has(r.userId);
        reachable[ch] = ok;
        if (ok) channelCounts[ch] += 1;
      }
      return { userId: r.userId, displayName: r.displayName, sourceTypes: r.sourceTypes, channels: reachable };
    });

    const missingNames = result.excluded.filter((e) => !e.displayName).map((e) => e.userId);
    const names = missingNames.length
      ? await this.prisma.user.findMany({
          where: { id: { in: missingNames } },
          select: { id: true, displayName: true, email: true },
        })
      : [];
    const nameOf = new Map(names.map((n) => [n.id, n.displayName || n.email || 'User']));
    const excluded = result.excluded.map((e) => ({
      userId: e.userId,
      displayName: e.displayName || nameOf.get(e.userId) || 'User',
      sourceTypes: e.sourceTypes,
      reason: e.reason,
      reasonLabel: describeExclusion(e.reason),
    }));

    return {
      estimatedRecipients: recipients.length,
      truncated: result.truncated,
      channelCounts,
      unavailableChannels,
      warnings,
      recipients: recipients.slice(0, PREVIEW_LIST_LIMIT),
      excluded: excluded.slice(0, PREVIEW_LIST_LIMIT),
      excludedCount: excluded.length,
      listLimit: PREVIEW_LIST_LIMIT,
      resolvedAt: new Date().toISOString(),
    };
  }

  /** Teams, departments and permission keys an admin can pick in the audience selector. */
  async selectorOptions(workspaceId: string) {
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { organizationId: true } });
    const [departments, teams, roles, clients] = await Promise.all([
      this.prisma.department.findMany({
        where: { workspaceId, deletedAt: null, status: 'ACTIVE' },
        select: { id: true, name: true, parentDepartmentId: true },
        orderBy: { name: 'asc' },
      }),
      ws?.organizationId
        ? this.prisma.team.findMany({
            where: { organizationId: ws.organizationId, status: 'ACTIVE' },
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
          })
        : Promise.resolve([] as Array<{ id: string; name: string }>),
      this.prisma.role
        .findMany({
          where: { scope: 'WORKSPACE', OR: [{ workspaceId }, { workspaceId: null, isSystemRole: true }] },
          select: { key: true, name: true },
          orderBy: { name: 'asc' },
        })
        .catch(() => [] as Array<{ key: string; name: string }>),
      this.prisma.client.findMany({
        where: { workspaceId, deletedAt: null, status: 'ACTIVE' },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
    ]);
    const roleKeys = Array.from(new Map(roles.map((r) => [r.key, r])).values());
    return {
      recipientTypes: ALL_RECIPIENT_TYPES,
      selectorRecipientTypes: SELECTOR_RECIPIENT_TYPES,
      departments,
      teams,
      roles: roleKeys,
      clients,
    };
  }
}
