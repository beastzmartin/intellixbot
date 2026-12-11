import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { channelRouterRegistry } from '../../integrations-hub/core/channel-router.registry';
import {
  getZonedParts,
  normalizeTimeZone,
  zonedWallClockToUtc,
} from '../../../common/utils/timezone-date.util';
import {
  ALL_NOTIFICATION_CHANNELS,
  DeliveryRoutingMode,
  NotificationChannelType,
  NotificationPriority,
} from '../constants/notification.types';
import { NotificationRegistryService } from './notification-registry.service';
import { NotificationAuditService } from './notification-audit.service';
import {
  getEquivalentNotificationEventKeys,
  normalizeNotificationEventKey,
} from '../constants/notification-event-registry';
import { normalizeAudienceSpec } from '../constants/notification-audience';

export interface PolicyActor {
  userId?: string | null;
  label?: string | null;
  ipAddress?: string | null;
}

export interface NotificationSystemSettings {
  defaultRetentionDays: number;
  maxQueueBatchSize: number;
  workerPollIntervalMs: number;
  maxRetryAttempts: number;
  retryBaseBackoffSeconds: number;
  quietHoursMaxDeferHours: number;
  otpAlwaysBypass: boolean;
  requireWhatsAppConsent: boolean;
  includeEmailUnsubscribeLink: boolean;
  allowWorkspaceTemplates: boolean;
  allowWhatsAppWorkspaceMapping: boolean;
  defaultDigestTime: string;
}

const DEFAULT_SYSTEM_SETTINGS: NotificationSystemSettings = {
  defaultRetentionDays: 90,
  maxQueueBatchSize: 50,
  workerPollIntervalMs: 5000,
  maxRetryAttempts: 4,
  retryBaseBackoffSeconds: 60,
  quietHoursMaxDeferHours: 18,
  otpAlwaysBypass: true,
  requireWhatsAppConsent: true,
  includeEmailUnsubscribeLink: true,
  allowWorkspaceTemplates: true,
  allowWhatsAppWorkspaceMapping: true,
  defaultDigestTime: '09:00',
};

const SYSTEM_SETTINGS_CHANNEL_KEY = 'SYSTEM_SETTINGS';

@Injectable()
export class NotificationPolicyService implements OnModuleInit {
  private readonly logger = new Logger(NotificationPolicyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: NotificationRegistryService,
    private readonly audit: NotificationAuditService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensurePlatformChannelConfigs().catch((err) => {
      this.logger.warn(`Failed to seed platform channel configs: ${err?.message}`);
    });
  }

  private safeJson<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  async ensurePlatformChannelConfigs(): Promise<void> {
    const defaults: Array<{
      channel: string;
      isEnabled: boolean;
      dailyLimit: number | null;
      monthlyLimit: number | null;
      rateLimitPerMinute: number | null;
    }> = [
      { channel: 'IN_APP', isEnabled: true, dailyLimit: 100000, monthlyLimit: 2500000, rateLimitPerMinute: 600 },
      { channel: 'EMAIL', isEnabled: true, dailyLimit: 10000, monthlyLimit: 200000, rateLimitPerMinute: 120 },
      { channel: 'WHATSAPP', isEnabled: true, dailyLimit: 5000, monthlyLimit: 100000, rateLimitPerMinute: 60 },
      // Push channels stay disabled by default until credentials & device tokens exist
      { channel: 'WEB_PUSH', isEnabled: false, dailyLimit: 50000, monthlyLimit: 1000000, rateLimitPerMinute: 300 },
      { channel: 'MOBILE_PUSH', isEnabled: false, dailyLimit: 50000, monthlyLimit: 1000000, rateLimitPerMinute: 300 },
    ];

    for (const d of defaults) {
      await this.prisma.notificationChannelConfig.upsert({
        where: { scopeKey_channel: { scopeKey: 'PLATFORM', channel: d.channel } },
        update: {},
        create: {
          scopeKey: 'PLATFORM',
          workspaceId: null,
          channel: d.channel,
          isEnabled: d.isEnabled,
          isForcedDisabled: false,
          isAvailableToWorkspace: true,
          dailyLimit: d.dailyLimit,
          monthlyLimit: d.monthlyLimit,
          rateLimitPerMinute: d.rateLimitPerMinute,
          quotaWarningThresholdPct: 80,
          quotaExhaustedAction: 'BLOCK',
          routingMode: 'ALL_SELECTED',
          mandatoryCategoriesJson: JSON.stringify(['SECURITY']),
        },
      });
    }

    await this.prisma.notificationChannelConfig.upsert({
      where: {
        scopeKey_channel: { scopeKey: 'PLATFORM', channel: SYSTEM_SETTINGS_CHANNEL_KEY },
      },
      update: {},
      create: {
        scopeKey: 'PLATFORM',
        workspaceId: null,
        channel: SYSTEM_SETTINGS_CHANNEL_KEY,
        isEnabled: true,
        configJson: JSON.stringify(DEFAULT_SYSTEM_SETTINGS),
      },
    });
  }

  /** The workspace's own account (not the official sender) is the first sender for this channel. */
  private async workspaceOwnChannelCarries(workspaceId: string, channel: 'EMAIL' | 'WHATSAPP'): Promise<boolean> {
    const router = channelRouterRegistry.router;
    if (!router?.resolveRoute) return false;
    const plan = await router.resolveRoute(workspaceId, channel).catch(() => null);
    return plan?.primary === 'WORKSPACE';
  }

  async getSystemSettings(): Promise<NotificationSystemSettings> {
    await this.ensurePlatformChannelConfigs();
    const row = await this.prisma.notificationChannelConfig.findUnique({
      where: { scopeKey_channel: { scopeKey: 'PLATFORM', channel: SYSTEM_SETTINGS_CHANNEL_KEY } },
    });
    const parsed = this.safeJson<Partial<NotificationSystemSettings>>(row?.configJson, {});
    return { ...DEFAULT_SYSTEM_SETTINGS, ...parsed };
  }

  async updateSystemSettings(
    patch: Partial<NotificationSystemSettings>,
    actor: PolicyActor,
  ): Promise<NotificationSystemSettings> {
    const before = await this.getSystemSettings();
    const next: NotificationSystemSettings = {
      defaultRetentionDays: Math.max(7, Math.min(3650, Number(patch.defaultRetentionDays ?? before.defaultRetentionDays))),
      maxQueueBatchSize: Math.max(5, Math.min(500, Number(patch.maxQueueBatchSize ?? before.maxQueueBatchSize))),
      workerPollIntervalMs: Math.max(1000, Math.min(60000, Number(patch.workerPollIntervalMs ?? before.workerPollIntervalMs))),
      maxRetryAttempts: Math.max(0, Math.min(10, Number(patch.maxRetryAttempts ?? before.maxRetryAttempts))),
      retryBaseBackoffSeconds: Math.max(10, Math.min(3600, Number(patch.retryBaseBackoffSeconds ?? before.retryBaseBackoffSeconds))),
      quietHoursMaxDeferHours: Math.max(1, Math.min(72, Number(patch.quietHoursMaxDeferHours ?? before.quietHoursMaxDeferHours))),
      otpAlwaysBypass: true, // Always strictly enforce OTP isolation regardless of incoming payload
      requireWhatsAppConsent: patch.requireWhatsAppConsent ?? before.requireWhatsAppConsent,
      includeEmailUnsubscribeLink: patch.includeEmailUnsubscribeLink ?? before.includeEmailUnsubscribeLink,
      allowWorkspaceTemplates: patch.allowWorkspaceTemplates ?? before.allowWorkspaceTemplates,
      allowWhatsAppWorkspaceMapping: patch.allowWhatsAppWorkspaceMapping ?? before.allowWhatsAppWorkspaceMapping,
      defaultDigestTime: /^\d{2}:\d{2}$/.test(String(patch.defaultDigestTime || ''))
        ? String(patch.defaultDigestTime)
        : before.defaultDigestTime,
    };

    await this.prisma.notificationChannelConfig.upsert({
      where: { scopeKey_channel: { scopeKey: 'PLATFORM', channel: SYSTEM_SETTINGS_CHANNEL_KEY } },
      update: { configJson: JSON.stringify(next), updatedBy: actor.userId || null },
      create: {
        scopeKey: 'PLATFORM',
        channel: SYSTEM_SETTINGS_CHANNEL_KEY,
        isEnabled: true,
        configJson: JSON.stringify(next),
        updatedBy: actor.userId || null,
      },
    });

    await this.audit.record({
      scope: 'PLATFORM',
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'SYSTEM_SETTINGS_UPDATED',
      targetType: 'notification_system_settings',
      targetId: 'PLATFORM',
      before,
      after: next,
      reason: 'Updated global notification system settings',
      ipAddress: actor.ipAddress,
    });

    return next;
  }

  async getPlatformChannelConfigs() {
    await this.ensurePlatformChannelConfigs();
    const rows = await this.prisma.notificationChannelConfig.findMany({
      where: { scopeKey: 'PLATFORM', channel: { in: ALL_NOTIFICATION_CHANNELS } },
      orderBy: { channel: 'asc' },
    });
    const providers = await this.prisma.notificationProvider.findMany();

    return rows.map((r) => {
      const chProviders = providers.filter((p) => p.channel === r.channel);
      const hasConfiguredProvider =
        r.channel === 'IN_APP'
          ? true
          : chProviders.some((p) => p.isConfigured && p.isEnabled);
      return {
        ...r,
        mandatoryCategories: this.safeJson<string[]>(r.mandatoryCategoriesJson, ['SECURITY']),
        config: this.safeJson<Record<string, any>>(r.configJson, {}),
        providerConfigured: hasConfiguredProvider,
        providersCount: chProviders.length,
        enabledProvidersCount: chProviders.filter((p) => p.isEnabled).length,
      };
    });
  }

  async updatePlatformChannelConfig(
    channel: NotificationChannelType,
    patch: {
      isEnabled?: boolean;
      isForcedDisabled?: boolean;
      isAvailableToWorkspace?: boolean;
      dailyLimit?: number | null;
      monthlyLimit?: number | null;
      rateLimitPerMinute?: number | null;
      quotaWarningThresholdPct?: number;
      quotaExhaustedAction?: string;
      routingMode?: string;
      primaryChannel?: string | null;
      fallbackChannel?: string | null;
      mandatoryCategories?: string[];
      reason?: string;
    },
    actor: PolicyActor,
  ) {
    await this.ensurePlatformChannelConfigs();
    if (!ALL_NOTIFICATION_CHANNELS.includes(channel)) {
      throw new BadRequestException({ code: 'INVALID_CHANNEL', message: `Invalid channel ${channel}.` });
    }

    const before = await this.prisma.notificationChannelConfig.findUnique({
      where: { scopeKey_channel: { scopeKey: 'PLATFORM', channel } },
    });

    if ((channel === 'WEB_PUSH' || channel === 'MOBILE_PUSH') && patch.isEnabled === true) {
      const configuredPush = await this.prisma.notificationProvider.findFirst({
        where: { channel, isConfigured: true },
      });
      if (!configuredPush) {
        throw new BadRequestException({
          code: 'PUSH_PROVIDER_NOT_CONFIGURED',
          message: `Cannot enable ${channel} globally until its push provider credentials are configured and enabled.`,
        });
      }
    }

    const updated = await this.prisma.notificationChannelConfig.update({
      where: { scopeKey_channel: { scopeKey: 'PLATFORM', channel } },
      data: {
        isEnabled: patch.isEnabled ?? before?.isEnabled ?? false,
        isForcedDisabled: patch.isForcedDisabled ?? before?.isForcedDisabled ?? false,
        isAvailableToWorkspace: patch.isAvailableToWorkspace ?? before?.isAvailableToWorkspace ?? true,
        dailyLimit: patch.dailyLimit !== undefined ? patch.dailyLimit : before?.dailyLimit,
        monthlyLimit: patch.monthlyLimit !== undefined ? patch.monthlyLimit : before?.monthlyLimit,
        rateLimitPerMinute:
          patch.rateLimitPerMinute !== undefined ? patch.rateLimitPerMinute : before?.rateLimitPerMinute,
        quotaWarningThresholdPct: patch.quotaWarningThresholdPct ?? before?.quotaWarningThresholdPct ?? 80,
        quotaExhaustedAction: patch.quotaExhaustedAction ?? before?.quotaExhaustedAction ?? 'BLOCK',
        routingMode: patch.routingMode ?? before?.routingMode ?? 'ALL_SELECTED',
        primaryChannel: patch.primaryChannel !== undefined ? patch.primaryChannel : before?.primaryChannel,
        fallbackChannel: patch.fallbackChannel !== undefined ? patch.fallbackChannel : before?.fallbackChannel,
        mandatoryCategoriesJson: patch.mandatoryCategories
          ? JSON.stringify(patch.mandatoryCategories)
          : before?.mandatoryCategoriesJson ?? '["SECURITY"]',
        updatedBy: actor.userId || null,
      },
    });

    await this.audit.record({
      scope: 'PLATFORM',
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'PLATFORM_CHANNEL_UPDATED',
      targetType: 'notification_channel_config',
      targetId: channel,
      before,
      after: updated,
      reason: patch.reason || `Updated global policy for ${channel}`,
      ipAddress: actor.ipAddress,
    });

    return {
      ...updated,
      mandatoryCategories: this.safeJson<string[]>(updated.mandatoryCategoriesJson, ['SECURITY']),
    };
  }

  async setEmergencyKillSwitch(
    channel: NotificationChannelType,
    disabled: boolean,
    reason: string | undefined,
    actor: PolicyActor,
  ) {
    const res = await this.updatePlatformChannelConfig(
      channel,
      { isForcedDisabled: disabled, reason: reason || (disabled ? 'Emergency kill switch engaged' : 'Emergency kill switch cleared') },
      actor,
    );
    await this.audit.record({
      scope: 'PLATFORM',
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: disabled ? 'EMERGENCY_KILL_SWITCH_ENABLED' : 'EMERGENCY_KILL_SWITCH_CLEARED',
      targetType: 'notification_channel_config',
      targetId: channel,
      after: { isForcedDisabled: disabled },
      reason,
      ipAddress: actor.ipAddress,
    });
    return res;
  }

  async listPlatformWorkspacePolicies(params?: { search?: string; page?: number; pageSize?: number }) {
    const page = Math.max(1, Number(params?.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(params?.pageSize || 25)));
    const where: any = { deletedAt: null };
    if (params?.search?.trim()) {
      where.name = { contains: params.search.trim(), mode: 'insensitive' };
    }

    const [total, workspaces] = await Promise.all([
      this.prisma.workspace.count({ where }),
      this.prisma.workspace.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          timezone: true,
        },
      }),
    ]);

    const wsIds = workspaces.map((w) => w.id);
    const [configs, settings] = await Promise.all([
      this.prisma.notificationChannelConfig.findMany({
        where: { scopeKey: { in: wsIds } },
      }),
      this.prisma.notificationWorkspaceSetting.findMany({
        where: { workspaceId: { in: wsIds } },
      }),
    ]);

    const settingsByWs = new Map(settings.map((s) => [s.workspaceId, s]));
    const configsByWs = new Map<string, any[]>();
    for (const c of configs) {
      const list = configsByWs.get(c.scopeKey) || [];
      list.push(c);
      configsByWs.set(c.scopeKey, list);
    }

    return {
      total,
      page,
      pageSize,
      items: workspaces.map((w) => ({
        workspace: w,
        settings: settingsByWs.get(w.id) || null,
        channelConfigs: configsByWs.get(w.id) || [],
      })),
    };
  }

  async updatePlatformWorkspacePolicy(
    workspaceId: string,
    channel: NotificationChannelType,
    patch: {
      isEnabled?: boolean;
      isForcedDisabled?: boolean;
      isAvailableToWorkspace?: boolean;
      dailyLimit?: number | null;
      monthlyLimit?: number | null;
      rateLimitPerMinute?: number | null;
      quotaWarningThresholdPct?: number;
      quotaExhaustedAction?: string;
      reason?: string;
    },
    actor: PolicyActor,
  ) {
    if (!ALL_NOTIFICATION_CHANNELS.includes(channel)) {
      throw new BadRequestException({ code: 'INVALID_CHANNEL', message: `Invalid channel ${channel}.` });
    }
    const existing = await this.prisma.notificationChannelConfig.findUnique({
      where: { scopeKey_channel: { scopeKey: workspaceId, channel } },
    });

    const saved = await this.prisma.notificationChannelConfig.upsert({
      where: { scopeKey_channel: { scopeKey: workspaceId, channel } },
      update: {
        isEnabled: patch.isEnabled ?? existing?.isEnabled ?? true,
        isForcedDisabled: patch.isForcedDisabled ?? existing?.isForcedDisabled ?? false,
        isAvailableToWorkspace: patch.isAvailableToWorkspace ?? existing?.isAvailableToWorkspace ?? true,
        dailyLimit: patch.dailyLimit !== undefined ? patch.dailyLimit : existing?.dailyLimit,
        monthlyLimit: patch.monthlyLimit !== undefined ? patch.monthlyLimit : existing?.monthlyLimit,
        rateLimitPerMinute:
          patch.rateLimitPerMinute !== undefined ? patch.rateLimitPerMinute : existing?.rateLimitPerMinute,
        quotaWarningThresholdPct: patch.quotaWarningThresholdPct ?? existing?.quotaWarningThresholdPct ?? 80,
        quotaExhaustedAction: patch.quotaExhaustedAction ?? existing?.quotaExhaustedAction ?? 'BLOCK',
        updatedBy: actor.userId || null,
      },
      create: {
        scopeKey: workspaceId,
        workspaceId,
        channel,
        isEnabled: patch.isEnabled ?? true,
        isForcedDisabled: patch.isForcedDisabled ?? false,
        isAvailableToWorkspace: patch.isAvailableToWorkspace ?? true,
        dailyLimit: patch.dailyLimit ?? null,
        monthlyLimit: patch.monthlyLimit ?? null,
        rateLimitPerMinute: patch.rateLimitPerMinute ?? null,
        quotaWarningThresholdPct: patch.quotaWarningThresholdPct ?? 80,
        quotaExhaustedAction: patch.quotaExhaustedAction ?? 'BLOCK',
        updatedBy: actor.userId || null,
      },
    });

    await this.audit.record({
      scope: 'PLATFORM',
      workspaceId,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'PLATFORM_WORKSPACE_POLICY_UPDATED',
      targetType: 'notification_channel_config',
      targetId: `${workspaceId}:${channel}`,
      before: existing,
      after: saved,
      reason: patch.reason || `Updated workspace ${channel} policy`,
      ipAddress: actor.ipAddress,
    });

    return saved;
  }

  async ensureWorkspaceDefaults(workspaceId: string) {
    const existing = await this.prisma.notificationWorkspaceSetting.findUnique({
      where: { workspaceId },
    });
    if (existing) return existing;

    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { timezone: true, brandName: true, name: true, logoUrl: true, brandColor: true, contactEmail: true },
    });

    return this.prisma.notificationWorkspaceSetting.create({
      data: {
        workspaceId,
        isEnabled: true,
        suppressSelfNotifications: true,
        defaultRoutingMode: 'ALL_SELECTED',
        primaryChannel: 'IN_APP',
        quietTimezone: normalizeTimeZone(ws?.timezone, 'UTC'),
        brandingFromName: ws?.brandName || ws?.name || null,
        brandingLogoUrl: ws?.logoUrl || null,
        brandingAccentColor: ws?.brandColor || '#4f46e5',
        brandingReplyTo: ws?.contactEmail || null,
      },
    });
  }

  async getWorkspacePolicy(workspaceId: string) {
    const [settings, platformChannels, wsChannelRows, eventRows, catalogEvents] = await Promise.all([
      this.ensureWorkspaceDefaults(workspaceId),
      this.getPlatformChannelConfigs(),
      this.prisma.notificationChannelConfig.findMany({ where: { scopeKey: workspaceId } }),
      this.prisma.notificationWorkspaceEventConfig.findMany({ where: { workspaceId } }),
      this.registry.listEvents({ includeInactive: false }),
    ]);

    const wsChannelMap = new Map(wsChannelRows.map((c) => [c.channel, c]));
    const wsEventMap = new Map<string, any>();
    for (const e of eventRows) {
      const canonical = normalizeNotificationEventKey(e.eventKey);
      if (!wsEventMap.has(canonical) || e.eventKey === canonical) {
        wsEventMap.set(canonical, e);
      }
    }

    const channels = ALL_NOTIFICATION_CHANNELS.map((ch) => {
      const p = platformChannels.find((c) => c.channel === ch);
      const w = wsChannelMap.get(ch);
      const platformLockedReason = !p
        ? 'Platform policy missing'
        : p.isForcedDisabled
        ? 'Temporarily disabled by Platform Emergency Kill Switch'
        : !p.isEnabled
        ? ch === 'WEB_PUSH' || ch === 'MOBILE_PUSH'
          ? 'Push channel disabled globally until provider keys and client registrations are configured'
          : `${ch} is disabled at the Platform level`
        : !p.isAvailableToWorkspace
        ? `${ch} is not unlocked for workspaces by the Platform Super Admin`
        : w?.isForcedDisabled
        ? `${ch} is locked off for this workspace by Platform Super Admin`
        : w && !w.isAvailableToWorkspace
        ? `${ch} access has been restricted for this workspace by Platform Super Admin`
        : null;

      return {
        channel: ch,
        platformEnabled: Boolean(p?.isEnabled && !p?.isForcedDisabled && p?.isAvailableToWorkspace),
        workspaceAvailable: Boolean(!platformLockedReason),
        workspaceEnabled: platformLockedReason ? false : w ? w.isEnabled : ch === 'IN_APP' || ch === 'EMAIL',
        platformLockedReason,
        dailyLimit: w?.dailyLimit ?? p?.dailyLimit ?? null,
        monthlyLimit: w?.monthlyLimit ?? p?.monthlyLimit ?? null,
        rateLimitPerMinute: w?.rateLimitPerMinute ?? p?.rateLimitPerMinute ?? null,
        routingMode: w?.routingMode || settings.defaultRoutingMode,
        primaryChannel: w?.primaryChannel || settings.primaryChannel,
        fallbackChannel: w?.fallbackChannel || settings.fallbackChannel,
      };
    });

    const chAvailMap = new Map(channels.map((c) => [c.channel, c]));
    const eventMatrix = catalogEvents.map((ev) => {
      const ov = wsEventMap.get(ev.eventKey);
      const isMandatory = ev.isPlatformMandatory || ev.classification === 'MANDATORY';
      const defaultRecipients = ev.defaultRecipients;
      const inApp = ov ? ov.inAppEnabled : ev.defaultChannels.includes('IN_APP');
      const email = ov ? ov.emailEnabled : ev.defaultChannels.includes('EMAIL');
      const whatsapp = ov ? ov.whatsappEnabled : ev.defaultChannels.includes('WHATSAPP');
      const push = ov ? ov.pushEnabled : ev.defaultChannels.includes('WEB_PUSH') || ev.defaultChannels.includes('MOBILE_PUSH');

      return {
        eventKey: ev.eventKey,
        displayName: ev.displayName,
        description: ev.description,
        module: ev.module,
        category: ev.category,
        availableChannels: ev.availableChannels,
        availableVariables: ev.availableVariables,
        platformEnabled: ev.isPlatformEnabled,
        isPlatformMandatory: ev.isPlatformMandatory,
        classification: isMandatory ? 'MANDATORY' : ov?.classification || ev.classification,
        enabled: isMandatory ? true : ev.isPlatformEnabled ? ov?.enabled ?? ev.defaultEnabled : false,
        inAppEnabled: chAvailMap.get('IN_APP')?.workspaceAvailable ? inApp : false,
        emailEnabled: chAvailMap.get('EMAIL')?.workspaceAvailable ? email : false,
        whatsappEnabled: chAvailMap.get('WHATSAPP')?.workspaceAvailable ? whatsapp : false,
        pushEnabled:
          chAvailMap.get('WEB_PUSH')?.workspaceAvailable || chAvailMap.get('MOBILE_PUSH')?.workspaceAvailable
            ? push
            : false,
        recipientTypes: ov ? this.safeJson<string[]>(ov.recipientTypesJson, defaultRecipients) : defaultRecipients,
        specificUserIds: ov ? this.safeJson<string[]>(ov.specificUserIdsJson, []) : [],
        specificRoleKeys: ov ? this.safeJson<string[]>(ov.specificRoleKeysJson, []) : [],
        audience: ov ? normalizeAudienceSpec((ov as any).audienceJson) : {},
        deliveryTiming: ov?.deliveryTiming || 'IMMEDIATE',
        delayMinutes: ov?.delayMinutes ?? 0,
        priority: ov?.priority || ev.defaultPriority,
        scopeType: ov?.scopeType || 'WORKSPACE',
        scopeId: ov?.scopeId || null,
        isImplemented: ev.isImplemented,
      };
    });

    return {
      settings: {
        ...settings,
        defaultRecipients: this.safeJson<string[]>(settings.defaultRecipientsJson, ['TASK_ASSIGNEE']),
        allowedUrgentCategories: this.safeJson<string[]>(settings.allowedUrgentCategoriesJson, ['SECURITY', 'APPROVAL', 'ESCALATION']),
      },
      channels,
      eventMatrix,
    };
  }

  async updateWorkspaceSettings(
    workspaceId: string,
    patch: {
      isEnabled?: boolean;
      suppressSelfNotifications?: boolean;
      defaultRoutingMode?: string;
      primaryChannel?: string;
      fallbackChannel?: string | null;
      defaultRecipients?: string[];
      defaultTimingMode?: string;
      quietHoursEnabled?: boolean;
      quietStartTime?: string;
      quietEndTime?: string;
      quietWorkingDays?: string;
      quietWeekendPolicy?: string;
      quietTimezone?: string;
      holidayCalendarEnabled?: boolean;
      allowedUrgentCategories?: string[];
      digestEnabled?: boolean;
      digestFrequency?: string;
      digestTime?: string;
      brandingFromName?: string | null;
      brandingReplyTo?: string | null;
      brandingLogoUrl?: string | null;
      brandingAccentColor?: string | null;
      brandingFooterText?: string | null;
      retentionDays?: number;
      channelToggles?: Array<{ channel: NotificationChannelType; isEnabled: boolean }>;
    },
    actor: PolicyActor,
  ) {
    const before = await this.ensureWorkspaceDefaults(workspaceId);
    const updated = await this.prisma.notificationWorkspaceSetting.update({
      where: { workspaceId },
      data: {
        isEnabled: patch.isEnabled ?? before.isEnabled,
        suppressSelfNotifications: patch.suppressSelfNotifications ?? before.suppressSelfNotifications,
        defaultRoutingMode: patch.defaultRoutingMode ?? before.defaultRoutingMode,
        primaryChannel: patch.primaryChannel ?? before.primaryChannel,
        fallbackChannel: patch.fallbackChannel !== undefined ? patch.fallbackChannel : before.fallbackChannel,
        defaultRecipientsJson: patch.defaultRecipients
          ? JSON.stringify(patch.defaultRecipients)
          : before.defaultRecipientsJson,
        defaultTimingMode: patch.defaultTimingMode ?? before.defaultTimingMode,
        quietHoursEnabled: patch.quietHoursEnabled ?? before.quietHoursEnabled,
        quietStartTime: patch.quietStartTime ?? before.quietStartTime,
        quietEndTime: patch.quietEndTime ?? before.quietEndTime,
        quietWorkingDays: patch.quietWorkingDays ?? before.quietWorkingDays,
        quietWeekendPolicy: patch.quietWeekendPolicy ?? before.quietWeekendPolicy,
        quietTimezone: patch.quietTimezone ? normalizeTimeZone(patch.quietTimezone, before.quietTimezone) : before.quietTimezone,
        holidayCalendarEnabled: patch.holidayCalendarEnabled ?? before.holidayCalendarEnabled,
        allowedUrgentCategoriesJson: patch.allowedUrgentCategories
          ? JSON.stringify(patch.allowedUrgentCategories)
          : before.allowedUrgentCategoriesJson,
        digestEnabled: patch.digestEnabled ?? before.digestEnabled,
        digestFrequency: patch.digestFrequency ?? before.digestFrequency,
        digestTime: patch.digestTime ?? before.digestTime,
        brandingFromName: patch.brandingFromName !== undefined ? patch.brandingFromName : before.brandingFromName,
        brandingReplyTo: patch.brandingReplyTo !== undefined ? patch.brandingReplyTo : before.brandingReplyTo,
        brandingLogoUrl: patch.brandingLogoUrl !== undefined ? patch.brandingLogoUrl : before.brandingLogoUrl,
        brandingAccentColor: patch.brandingAccentColor !== undefined ? patch.brandingAccentColor : before.brandingAccentColor,
        brandingFooterText: patch.brandingFooterText !== undefined ? patch.brandingFooterText : before.brandingFooterText,
        retentionDays: patch.retentionDays ? Math.max(7, Math.min(3650, Number(patch.retentionDays))) : before.retentionDays,
        updatedBy: actor.userId || null,
      },
    });

    if (patch.channelToggles?.length) {
      const platformChannels = await this.getPlatformChannelConfigs();
      for (const t of patch.channelToggles) {
        const p = platformChannels.find((c) => c.channel === t.channel);
        const wsPolicy = await this.prisma.notificationChannelConfig.findUnique({
          where: { scopeKey_channel: { scopeKey: workspaceId, channel: t.channel } },
        });
        if (t.isEnabled && (!p || p.isForcedDisabled || !p.isEnabled || !p.isAvailableToWorkspace || wsPolicy?.isForcedDisabled || wsPolicy?.isAvailableToWorkspace === false)) {
          throw new BadRequestException({
            code: 'CHANNEL_RESTRICTED_BY_PLATFORM',
            message: `Channel ${t.channel} cannot be enabled because it is disabled or restricted by the Platform Super Admin.`,
          });
        }
        await this.prisma.notificationChannelConfig.upsert({
          where: { scopeKey_channel: { scopeKey: workspaceId, channel: t.channel } },
          update: { isEnabled: t.isEnabled, updatedBy: actor.userId || null },
          create: {
            scopeKey: workspaceId,
            workspaceId,
            channel: t.channel,
            isEnabled: t.isEnabled,
            updatedBy: actor.userId || null,
          },
        });
      }
    }

    await this.audit.record({
      scope: 'WORKSPACE',
      workspaceId,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'WORKSPACE_NOTIFICATION_SETTINGS_UPDATED',
      targetType: 'notification_workspace_settings',
      targetId: workspaceId,
      before,
      after: updated,
      reason: 'Updated workspace notification settings',
      ipAddress: actor.ipAddress,
    });

    return this.getWorkspacePolicy(workspaceId);
  }

  async updateWorkspaceEventMatrix(
    workspaceId: string,
    updates: Array<{
      eventKey: string;
      enabled?: boolean;
      inAppEnabled?: boolean;
      emailEnabled?: boolean;
      whatsappEnabled?: boolean;
      pushEnabled?: boolean;
      recipientTypes?: string[];
      specificUserIds?: string[];
      specificRoleKeys?: string[];
      audience?: Record<string, any>;
      deliveryTiming?: string;
      delayMinutes?: number;
      priority?: string;
      scopeType?: string;
      scopeId?: string | null;
      classification?: string;
    }>,
    actor: PolicyActor,
  ) {
    const policy = await this.getWorkspacePolicy(workspaceId);
    const chMap = new Map(policy.channels.map((c) => [c.channel, c]));

    for (const u of updates) {
      const canonicalKey = normalizeNotificationEventKey(u.eventKey) || u.eventKey;
      const desc = this.registry.getDescriptor(canonicalKey);
      const isPlatformMandatory = Boolean(desc?.isPlatformMandatory || desc?.classification === 'MANDATORY');
      if (isPlatformMandatory && u.enabled === false) {
        throw new BadRequestException({
          code: 'MANDATORY_EVENT_LOCKED',
          message: `Event ${canonicalKey} is classified as MANDATORY at platform level and cannot be disabled.`,
        });
      }

      const existing = await this.prisma.notificationWorkspaceEventConfig.findUnique({
        where: { workspaceId_eventKey: { workspaceId, eventKey: canonicalKey } },
      });

      const inApp = chMap.get('IN_APP')?.workspaceAvailable ? (u.inAppEnabled ?? existing?.inAppEnabled ?? true) : false;
      const email = chMap.get('EMAIL')?.workspaceAvailable ? (u.emailEnabled ?? existing?.emailEnabled ?? true) : false;
      const wa = chMap.get('WHATSAPP')?.workspaceAvailable ? (u.whatsappEnabled ?? existing?.whatsappEnabled ?? false) : false;
      const pushAllowed = chMap.get('WEB_PUSH')?.workspaceAvailable || chMap.get('MOBILE_PUSH')?.workspaceAvailable;
      const push = pushAllowed ? (u.pushEnabled ?? existing?.pushEnabled ?? false) : false;

      await this.prisma.notificationWorkspaceEventConfig.upsert({
        where: { workspaceId_eventKey: { workspaceId, eventKey: canonicalKey } },
        update: {
          enabled: isPlatformMandatory ? true : u.enabled ?? existing?.enabled ?? desc?.defaultEnabled ?? true,
          inAppEnabled: inApp,
          emailEnabled: email,
          whatsappEnabled: wa,
          pushEnabled: push,
          recipientTypesJson: u.recipientTypes
            ? JSON.stringify(u.recipientTypes)
            : existing?.recipientTypesJson ?? JSON.stringify(desc?.defaultRecipients || []),
          specificUserIdsJson: u.specificUserIds
            ? JSON.stringify(u.specificUserIds)
            : existing?.specificUserIdsJson ?? '[]',
          specificRoleKeysJson: u.specificRoleKeys
            ? JSON.stringify(u.specificRoleKeys)
            : existing?.specificRoleKeysJson ?? '[]',
          audienceJson: u.audience
            ? JSON.stringify(normalizeAudienceSpec(u.audience))
            : existing?.audienceJson ?? '{}',
          deliveryTiming: u.deliveryTiming ?? existing?.deliveryTiming ?? 'IMMEDIATE',
          delayMinutes: u.delayMinutes ?? existing?.delayMinutes ?? 0,
          priority: u.priority ?? existing?.priority ?? desc?.defaultPriority ?? 'MEDIUM',
          scopeType: u.scopeType ?? existing?.scopeType ?? 'WORKSPACE',
          scopeId: u.scopeId !== undefined ? u.scopeId : existing?.scopeId ?? null,
          classification: isPlatformMandatory ? 'MANDATORY' : u.classification ?? existing?.classification ?? 'OPTIONAL',
          updatedBy: actor.userId || null,
        },
        create: {
          workspaceId,
          eventKey: canonicalKey,
          enabled: isPlatformMandatory ? true : u.enabled ?? desc?.defaultEnabled ?? true,
          inAppEnabled: inApp,
          emailEnabled: email,
          whatsappEnabled: wa,
          pushEnabled: push,
          recipientTypesJson: JSON.stringify(u.recipientTypes ?? desc?.defaultRecipients ?? []),
          specificUserIdsJson: JSON.stringify(u.specificUserIds ?? []),
          specificRoleKeysJson: JSON.stringify(u.specificRoleKeys ?? []),
          audienceJson: JSON.stringify(normalizeAudienceSpec(u.audience)),
          deliveryTiming: u.deliveryTiming ?? 'IMMEDIATE',
          delayMinutes: u.delayMinutes ?? 0,
          priority: u.priority ?? desc?.defaultPriority ?? 'MEDIUM',
          scopeType: u.scopeType ?? 'WORKSPACE',
          scopeId: u.scopeId ?? null,
          classification: isPlatformMandatory ? 'MANDATORY' : u.classification ?? desc?.classification ?? 'OPTIONAL',
          updatedBy: actor.userId || null,
        },
      });
    }

    await this.audit.record({
      scope: 'WORKSPACE',
      workspaceId,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'WORKSPACE_EVENT_MATRIX_UPDATED',
      targetType: 'notification_workspace_event_configs',
      targetId: workspaceId,
      after: { updatedCount: updates.length, eventKeys: updates.map((u) => u.eventKey).slice(0, 20) },
      reason: 'Updated workspace notification event matrix',
      ipAddress: actor.ipAddress,
    });

    return this.getWorkspacePolicy(workspaceId);
  }

  async resetWorkspaceToDefaults(workspaceId: string, actor: PolicyActor) {
    await this.prisma.notificationWorkspaceEventConfig.deleteMany({ where: { workspaceId } });
    await this.audit.record({
      scope: 'WORKSPACE',
      workspaceId,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'WORKSPACE_EVENTS_RESET_TO_DEFAULTS',
      targetType: 'notification_workspace_event_configs',
      targetId: workspaceId,
      reason: 'Reset workspace notification events to platform defaults',
      ipAddress: actor.ipAddress,
    });
    return this.getWorkspacePolicy(workspaceId);
  }

  async enableAllEligibleEvents(workspaceId: string, actor: PolicyActor) {
    const policy = await this.getWorkspacePolicy(workspaceId);
    const updates = policy.eventMatrix
      .filter((e) => e.platformEnabled)
      .map((e) => ({ eventKey: e.eventKey, enabled: true }));
    return this.updateWorkspaceEventMatrix(workspaceId, updates, actor);
  }

  async disableAllOptionalEvents(workspaceId: string, actor: PolicyActor) {
    const policy = await this.getWorkspacePolicy(workspaceId);
    const updates = policy.eventMatrix
      .filter((e) => e.classification !== 'MANDATORY' && !e.isPlatformMandatory)
      .map((e) => ({ eventKey: e.eventKey, enabled: false }));
    return this.updateWorkspaceEventMatrix(workspaceId, updates, actor);
  }

  async getUserPreferenceMatrix(userId: string, workspaceId?: string) {
    const [events, userPrefs, quiet, consents, platformChannels, wsPolicy] = await Promise.all([
      this.registry.listEvents({ includeInactive: false }),
      this.prisma.notificationUserPreference.findMany({
        where: { userId, scopeKey: { in: workspaceId ? ['GLOBAL', workspaceId] : ['GLOBAL'] } },
      }),
      this.getQuietHours(userId),
      this.listConsents(userId, workspaceId),
      this.getPlatformChannelConfigs(),
      workspaceId ? this.getWorkspacePolicy(workspaceId) : Promise.resolve(null),
    ]);

    const wsEventMap = new Map((wsPolicy?.eventMatrix || []).map((e) => [e.eventKey, e]));
    const wsChannelMap = new Map((wsPolicy?.channels || []).map((c) => [c.channel, c]));
    const pChannelMap = new Map(platformChannels.map((c) => [c.channel, c]));

    const prefLookup = (ch: string, cat: string, evKey: string) => {
      const equiv = getEquivalentNotificationEventKeys(evKey);
      return (
        userPrefs.find((p) => workspaceId && p.scopeKey === workspaceId && p.channel === ch && p.eventKey === evKey) ||
        userPrefs.find((p) => workspaceId && p.scopeKey === workspaceId && p.channel === ch && equiv.includes(p.eventKey)) ||
        userPrefs.find((p) => workspaceId && p.scopeKey === workspaceId && p.channel === ch && p.category === cat && p.eventKey === '*') ||
        userPrefs.find((p) => p.scopeKey === 'GLOBAL' && p.channel === ch && p.eventKey === evKey) ||
        userPrefs.find((p) => p.scopeKey === 'GLOBAL' && p.channel === ch && equiv.includes(p.eventKey)) ||
        userPrefs.find((p) => p.scopeKey === 'GLOBAL' && p.channel === ch && p.category === cat && p.eventKey === '*')
      );
    };

    const items = events.map((ev) => {
      const wsEv = wsEventMap.get(ev.eventKey);
      const isMandatory = Boolean(
        ev.isPlatformMandatory || ev.classification === 'MANDATORY' || wsEv?.classification === 'MANDATORY',
      );
      const channels = ALL_NOTIFICATION_CHANNELS.map((ch) => {
        const plat = pChannelMap.get(ch);
        const wsCh = wsChannelMap.get(ch);
        const platEnabled = Boolean(plat?.isEnabled && !plat?.isForcedDisabled && plat?.isAvailableToWorkspace);
        const wsEnabled = wsCh
          ? Boolean(wsCh.workspaceAvailable && wsCh.workspaceEnabled)
          : platEnabled;
        const wsEvChannelAllowed = wsEv
          ? ch === 'IN_APP'
            ? wsEv.inAppEnabled
            : ch === 'EMAIL'
            ? wsEv.emailEnabled
            : ch === 'WHATSAPP'
            ? wsEv.whatsappEnabled
            : wsEv.pushEnabled
          : ev.defaultChannels.includes(ch);

        const pref = prefLookup(ch, ev.category, ev.eventKey);
        const lockedReason = isMandatory
          ? 'Mandatory policy cannot be disabled by individual preferences'
          : !platEnabled
          ? plat?.isForcedDisabled
            ? 'Channel paused globally by emergency switch'
            : 'Channel disabled by Platform Super Admin'
          : !wsEnabled || !wsEvChannelAllowed
          ? 'Disabled for this event or channel by Workspace Admin'
          : null;

        const effectiveEnabled = isMandatory
          ? platEnabled && wsEnabled
          : platEnabled && wsEnabled && wsEvChannelAllowed
          ? pref
            ? pref.enabled
            : ev.defaultChannels.includes(ch)
          : false;

        return {
          channel: ch,
          enabled: effectiveEnabled,
          userPreferred: pref ? pref.enabled : ev.defaultChannels.includes(ch),
          deliveryFrequency: pref?.deliveryFrequency || 'INSTANT',
          soundEnabled: pref?.soundEnabled ?? true,
          locked: Boolean(lockedReason),
          lockedReason,
        };
      });

      return {
        eventKey: ev.eventKey,
        displayName: ev.displayName,
        module: ev.module,
        category: ev.category,
        isMandatory,
        channels,
      };
    });

    return {
      workspaceId: workspaceId || null,
      quietHours: quiet,
      consents,
      preferences: items,
      rawPreferences: userPrefs,
    };
  }

  async updateUserPreferences(
    userId: string,
    updates: Array<{
      workspaceId?: string | null;
      channel: NotificationChannelType;
      category: string;
      eventKey?: string;
      enabled?: boolean;
      deliveryFrequency?: string;
      soundEnabled?: boolean;
    }>,
  ) {
    for (const u of updates) {
      const evKey = u.eventKey && u.eventKey !== '*' ? normalizeNotificationEventKey(u.eventKey) : '*';
      const scopeKey = u.workspaceId || 'GLOBAL';

      if (evKey !== '*') {
        const desc = this.registry.getDescriptor(evKey);
        if ((desc?.isPlatformMandatory || desc?.classification === 'MANDATORY') && u.enabled === false) {
          throw new BadRequestException({
            code: 'MANDATORY_NOTIFICATION_CANNOT_DISABLE',
            message: `${desc?.displayName || evKey} is mandatory and cannot be disabled.`,
          });
        }
        if (u.workspaceId) {
          const equiv = getEquivalentNotificationEventKeys(evKey);
          const wsEv = await this.prisma.notificationWorkspaceEventConfig.findFirst({
            where: { workspaceId: u.workspaceId, eventKey: { in: equiv } },
          });
          if (wsEv?.classification === 'MANDATORY' && u.enabled === false) {
            throw new BadRequestException({
              code: 'WORKSPACE_MANDATORY_LOCKED',
              message: `${evKey} is mandatory in this workspace.`,
            });
          }
        }
      }

      if (u.enabled === true) {
        const p = await this.prisma.notificationChannelConfig.findUnique({
          where: { scopeKey_channel: { scopeKey: 'PLATFORM', channel: u.channel } },
        });
        if (!p || !p.isEnabled || p.isForcedDisabled || !p.isAvailableToWorkspace) {
          throw new BadRequestException({
            code: 'CHANNEL_UNAVAILABLE',
            message: `${u.channel} is unavailable at the platform level.`,
          });
        }
        if (u.workspaceId) {
          const w = await this.prisma.notificationChannelConfig.findUnique({
            where: { scopeKey_channel: { scopeKey: u.workspaceId, channel: u.channel } },
          });
          if (w && (!w.isEnabled || w.isForcedDisabled || !w.isAvailableToWorkspace)) {
            throw new BadRequestException({
              code: 'WORKSPACE_CHANNEL_DISABLED',
              message: `${u.channel} is not permitted in this workspace.`,
            });
          }
        }
      }

      await this.prisma.notificationUserPreference.upsert({
        where: {
          userId_scopeKey_channel_category_eventKey: {
            userId,
            scopeKey,
            channel: u.channel,
            category: u.category,
            eventKey: evKey,
          },
        },
        update: {
          enabled: u.enabled ?? true,
          deliveryFrequency: u.deliveryFrequency ?? 'INSTANT',
          soundEnabled: u.soundEnabled ?? true,
        },
        create: {
          userId,
          scopeKey,
          workspaceId: u.workspaceId || null,
          channel: u.channel,
          category: u.category,
          eventKey: evKey,
          enabled: u.enabled ?? true,
          deliveryFrequency: u.deliveryFrequency ?? 'INSTANT',
          soundEnabled: u.soundEnabled ?? true,
        },
      });
    }

    return this.getUserPreferenceMatrix(userId, updates[0]?.workspaceId || undefined);
  }

  async getQuietHours(userId: string) {
    const existing = await this.prisma.notificationQuietHours.findUnique({ where: { userId } });
    if (existing) {
      return {
        ...existing,
        allowedUrgentCategoriesList: this.safeJson<string[]>(
          existing.allowedUrgentCategories,
          ['SECURITY', 'APPROVAL', 'ESCALATION'],
        ),
      };
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
    const created = await this.prisma.notificationQuietHours.create({
      data: {
        userId,
        timezone: normalizeTimeZone(user?.timezone, 'UTC'),
      },
    });
    return {
      ...created,
      allowedUrgentCategoriesList: ['SECURITY', 'APPROVAL', 'ESCALATION'],
    };
  }

  async updateQuietHours(
    userId: string,
    dto: {
      enabled?: boolean;
      startTime?: string;
      endTime?: string;
      daysOfWeek?: string;
      timezone?: string;
      dndUntil?: string | Date | null;
      weekendPreference?: string;
      weekendDays?: string;
      holidayCalendarEnabled?: boolean;
      allowedUrgentCategories?: string[];
      digestEnabled?: boolean;
      digestFrequency?: string;
      digestTime?: string;
      digestWeekday?: number;
      soundEnabled?: boolean;
    },
  ) {
    const current = await this.getQuietHours(userId);
    const updated = await this.prisma.notificationQuietHours.update({
      where: { userId },
      data: {
        enabled: dto.enabled ?? current.enabled,
        startTime: dto.startTime ?? current.startTime,
        endTime: dto.endTime ?? current.endTime,
        daysOfWeek: dto.daysOfWeek ?? current.daysOfWeek,
        timezone: dto.timezone ? normalizeTimeZone(dto.timezone, current.timezone) : current.timezone,
        dndUntil: dto.dndUntil !== undefined ? (dto.dndUntil ? new Date(dto.dndUntil) : null) : current.dndUntil,
        weekendPreference: dto.weekendPreference ?? current.weekendPreference,
        weekendDays: dto.weekendDays ?? current.weekendDays,
        holidayCalendarEnabled: dto.holidayCalendarEnabled ?? current.holidayCalendarEnabled,
        allowedUrgentCategories: dto.allowedUrgentCategories
          ? JSON.stringify(dto.allowedUrgentCategories)
          : current.allowedUrgentCategories,
        digestEnabled: dto.digestEnabled ?? current.digestEnabled,
        digestFrequency: dto.digestFrequency ?? current.digestFrequency,
        digestTime: dto.digestTime ?? current.digestTime,
        digestWeekday: dto.digestWeekday ?? current.digestWeekday,
        soundEnabled: dto.soundEnabled ?? current.soundEnabled,
      },
    });
    return {
      ...updated,
      allowedUrgentCategoriesList: this.safeJson<string[]>(
        updated.allowedUrgentCategories,
        ['SECURITY', 'APPROVAL', 'ESCALATION'],
      ),
    };
  }

  async listConsents(userId: string, workspaceId?: string) {
    const scopeKeys = workspaceId ? ['GLOBAL', workspaceId] : ['GLOBAL'];
    return this.prisma.notificationConsent.findMany({
      where: { userId, scopeKey: { in: scopeKeys } },
      orderBy: { channel: 'asc' },
    });
  }

  async updateConsent(
    userId: string,
    dto: {
      workspaceId?: string | null;
      channel: NotificationChannelType;
      category?: string;
      status: 'OPTED_IN' | 'OPTED_OUT';
      source?: string;
    },
    actor: PolicyActor,
  ) {
    const scopeKey = dto.workspaceId || 'GLOBAL';
    const category = dto.category || 'ALL';
    const now = new Date();
    const saved = await this.prisma.notificationConsent.upsert({
      where: {
        userId_scopeKey_channel_category: { userId, scopeKey, channel: dto.channel, category },
      },
      update: {
        status: dto.status,
        source: dto.source || 'USER_SETTINGS',
        consentedAt: dto.status === 'OPTED_IN' ? now : undefined,
        revokedAt: dto.status === 'OPTED_OUT' ? now : null,
        updatedBy: actor.userId || userId,
      },
      create: {
        userId,
        scopeKey,
        workspaceId: dto.workspaceId || null,
        channel: dto.channel,
        category,
        status: dto.status,
        source: dto.source || 'USER_SETTINGS',
        consentedAt: dto.status === 'OPTED_IN' ? now : null,
        revokedAt: dto.status === 'OPTED_OUT' ? now : null,
        updatedBy: actor.userId || userId,
      },
    });

    await this.audit.record({
      scope: 'USER',
      workspaceId: dto.workspaceId || null,
      actorUserId: actor.userId || userId,
      actorLabel: actor.label,
      action: dto.status === 'OPTED_OUT' ? 'NOTIFICATION_CONSENT_OPTED_OUT' : 'NOTIFICATION_CONSENT_OPTED_IN',
      targetType: 'notification_consent',
      targetId: `${userId}:${dto.channel}:${category}`,
      after: saved,
      ipAddress: actor.ipAddress,
    });

    return saved;
  }

  /**
   * Level 1 -> Level 2 -> Scoped Rules -> Level 3 deterministic evaluation for a single recipient.
   */
  async evaluateDeliveryPolicy(params: {
    workspaceId?: string | null;
    userId?: string | null;
    eventKey: string;
    priority?: NotificationPriority;
    ruleChannels?: NotificationChannelType[];
    ruleRoutingMode?: DeliveryRoutingMode;
    ruleFallbackChannel?: NotificationChannelType | null;
    ruleSuppressSelf?: boolean;
    ruleBypassQuietHours?: boolean;
    now?: Date;
  }): Promise<{
    eventEnabled: boolean;
    isMandatory: boolean;
    allowedChannels: NotificationChannelType[];
    blockedReasons: Record<string, string>;
    routingMode: DeliveryRoutingMode;
    primaryChannel: NotificationChannelType;
    fallbackChannel?: NotificationChannelType | null;
    deliveryFrequency: 'INSTANT' | 'DAILY_DIGEST' | 'WEEKLY_DIGEST';
    quietHoursDecision: { deferred: boolean; deliverAt?: Date; reason?: string };
    suppressSelf: boolean;
    workspaceBranding: { name?: string | null; logoUrl?: string | null; accentColor?: string | null; footerText?: string | null; replyTo?: string | null };
  }> {
    const canonicalKey = normalizeNotificationEventKey(params.eventKey);
    const equivalentKeys = getEquivalentNotificationEventKeys(canonicalKey);
    const desc = this.registry.getDescriptor(canonicalKey);
    const sysSettings = await this.getSystemSettings();
    const now = params.now || new Date();

    const [platEv, platChannels, wsSettings, wsChannels, wsEventRows, wsMeta] = await Promise.all([
      this.prisma.notificationEventDefinition.findUnique({ where: { eventKey: canonicalKey } }).catch(() => null),
      this.prisma.notificationChannelConfig.findMany({
        where: { scopeKey: 'PLATFORM', channel: { in: ALL_NOTIFICATION_CHANNELS } },
      }),
      params.workspaceId
        ? this.ensureWorkspaceDefaults(params.workspaceId)
        : Promise.resolve(null),
      params.workspaceId
        ? this.prisma.notificationChannelConfig.findMany({ where: { scopeKey: params.workspaceId } })
        : Promise.resolve([]),
      params.workspaceId
        ? this.prisma.notificationWorkspaceEventConfig.findMany({
            where: { workspaceId: params.workspaceId, eventKey: { in: equivalentKeys } },
          })
        : Promise.resolve([]),
      params.workspaceId
        ? this.prisma.workspace.findUnique({
            where: { id: params.workspaceId },
            select: { name: true, brandName: true, logoUrl: true, brandColor: true, timezone: true },
          })
        : Promise.resolve(null),
    ]);
    const wsEventCfg =
      wsEventRows.find((r) => r.eventKey === canonicalKey) || wsEventRows[0] || null;

    const isMandatory = Boolean(
      desc?.isPlatformMandatory ||
        desc?.classification === 'MANDATORY' ||
        platEv?.isPlatformMandatory ||
        platEv?.classification === 'MANDATORY' ||
        wsEventCfg?.classification === 'MANDATORY',
    );

    const blockedReasons: Record<string, string> = {};

    // Platform or Workspace level event enablement check
    if (platEv && !platEv.isPlatformEnabled && !isMandatory) {
      return {
        eventEnabled: false,
        isMandatory,
        allowedChannels: [],
        blockedReasons: { EVENT: 'Event disabled globally by Platform Super Admin' },
        routingMode: 'ALL_SELECTED',
        primaryChannel: 'IN_APP',
        deliveryFrequency: 'INSTANT',
        quietHoursDecision: { deferred: false },
        suppressSelf: wsSettings?.suppressSelfNotifications ?? true,
        workspaceBranding: {},
      };
    }

    if (wsSettings && !wsSettings.isEnabled && !isMandatory) {
      return {
        eventEnabled: false,
        isMandatory,
        allowedChannels: [],
        blockedReasons: { EVENT: 'Notifications disabled in workspace settings' },
        routingMode: 'ALL_SELECTED',
        primaryChannel: 'IN_APP',
        deliveryFrequency: 'INSTANT',
        quietHoursDecision: { deferred: false },
        suppressSelf: wsSettings.suppressSelfNotifications,
        workspaceBranding: {},
      };
    }

    if (!isMandatory && wsEventCfg && !wsEventCfg.enabled) {
      return {
        eventEnabled: false,
        isMandatory,
        allowedChannels: [],
        blockedReasons: { EVENT: `Event ${params.eventKey} disabled by workspace owner` },
        routingMode: 'ALL_SELECTED',
        primaryChannel: 'IN_APP',
        deliveryFrequency: 'INSTANT',
        quietHoursDecision: { deferred: false },
        suppressSelf: wsSettings?.suppressSelfNotifications ?? true,
        workspaceBranding: {},
      };
    }

    const [userPrefs, userQuiet, userConsents] = params.userId
      ? await Promise.all([
          this.prisma.notificationUserPreference.findMany({
            where: {
              userId: params.userId,
              scopeKey: { in: params.workspaceId ? ['GLOBAL', params.workspaceId] : ['GLOBAL'] },
            },
          }),
          this.prisma.notificationQuietHours.findUnique({ where: { userId: params.userId } }),
          this.prisma.notificationConsent.findMany({
            where: {
              userId: params.userId,
              scopeKey: { in: params.workspaceId ? ['GLOBAL', params.workspaceId] : ['GLOBAL'] },
            },
          }),
        ])
      : [[], null, []];

    const candidates: NotificationChannelType[] =
      params.ruleChannels && params.ruleChannels.length > 0
        ? params.ruleChannels
        : wsEventCfg
        ? ([
            wsEventCfg.inAppEnabled ? 'IN_APP' : null,
            wsEventCfg.emailEnabled ? 'EMAIL' : null,
            wsEventCfg.whatsappEnabled ? 'WHATSAPP' : null,
            wsEventCfg.pushEnabled ? 'WEB_PUSH' : null,
            wsEventCfg.pushEnabled ? 'MOBILE_PUSH' : null,
          ].filter(Boolean) as NotificationChannelType[])
        : desc?.defaultChannels || ['IN_APP'];

    const platChMap = new Map(platChannels.map((c) => [c.channel, c]));
    const wsChMap = new Map(wsChannels.map((c) => [c.channel, c]));
    const allowedChannels: NotificationChannelType[] = [];

    let preferredFrequency: 'INSTANT' | 'DAILY_DIGEST' | 'WEEKLY_DIGEST' = 'INSTANT';

    for (const ch of candidates) {
      if (desc && !desc.availableChannels.includes(ch)) {
        blockedReasons[ch] = `Event ${params.eventKey} does not support ${ch}`;
        continue;
      }

      const pc = platChMap.get(ch);
      if (pc?.isForcedDisabled) {
        blockedReasons[ch] = `Platform emergency kill switch active for ${ch}`;
        continue;
      }
      if (!pc || !pc.isEnabled || !pc.isAvailableToWorkspace) {
        // The platform switched its official sender off. A workspace that sends through its own account (and is
        // allowed to) is not affected (P0-4); the delivery worker then sends without any official fallback.
        const ownChannelCarries =
          (ch === 'EMAIL' || ch === 'WHATSAPP') && params.workspaceId
            ? await this.workspaceOwnChannelCarries(params.workspaceId, ch)
            : false;
        if (!ownChannelCarries) {
          blockedReasons[ch] = !pc ? `Platform emergency kill switch active for ${ch}` : `${ch} disabled or restricted at platform level`;
          continue;
        }
      }

      const wc = wsChMap.get(ch);
      if (wc && (wc.isForcedDisabled || !wc.isAvailableToWorkspace || !wc.isEnabled)) {
        blockedReasons[ch] = `${ch} disabled for this workspace`;
        continue;
      }

      // Consent check applies even to mandatory notifications ("respect recipient consent, privacy and provider restrictions")
      const consentOptOut = userConsents.find(
        (c) => c.channel === ch && (c.category === 'ALL' || c.category === desc?.category) && c.status === 'OPTED_OUT',
      );
      if (consentOptOut && ch !== 'IN_APP') {
        blockedReasons[ch] = `Recipient explicitly opted out of ${ch} (${consentOptOut.source})`;
        continue;
      }
      if (ch === 'WHATSAPP' && sysSettings.requireWhatsAppConsent) {
        const waConsent = userConsents.find((c) => c.channel === 'WHATSAPP');
        if (waConsent?.status === 'OPTED_OUT') {
          blockedReasons[ch] = 'Recipient opted out of WhatsApp messages';
          continue;
        }
      }

      if (!isMandatory && params.userId) {
        const cat = desc?.category || 'TASK_UPDATE';
        const pref =
          userPrefs.find((u) => params.workspaceId && u.scopeKey === params.workspaceId && u.channel === ch && u.eventKey === canonicalKey) ||
          userPrefs.find((u) => params.workspaceId && u.scopeKey === params.workspaceId && u.channel === ch && equivalentKeys.includes(u.eventKey)) ||
          userPrefs.find((u) => params.workspaceId && u.scopeKey === params.workspaceId && u.channel === ch && u.category === cat && u.eventKey === '*') ||
          userPrefs.find((u) => u.scopeKey === 'GLOBAL' && u.channel === ch && u.eventKey === canonicalKey) ||
          userPrefs.find((u) => u.scopeKey === 'GLOBAL' && u.channel === ch && equivalentKeys.includes(u.eventKey)) ||
          userPrefs.find((u) => u.scopeKey === 'GLOBAL' && u.channel === ch && u.category === cat && u.eventKey === '*');

        if (pref && !pref.enabled) {
          blockedReasons[ch] = 'Disabled in individual user preferences';
          continue;
        }
        if (pref && pref.deliveryFrequency !== 'INSTANT' && ch === 'EMAIL') {
          preferredFrequency = pref.deliveryFrequency as 'DAILY_DIGEST' | 'WEEKLY_DIGEST';
        }
      }

      allowedChannels.push(ch);
    }

    if (userQuiet?.digestEnabled && desc?.supportedOptions?.supportsDigest && !isMandatory && preferredFrequency === 'INSTANT') {
      preferredFrequency = (userQuiet.digestFrequency === 'WEEKLY' ? 'WEEKLY_DIGEST' : 'DAILY_DIGEST');
    }

    const effectivePriority = (params.priority || (wsEventCfg?.priority as NotificationPriority) || desc?.defaultPriority || 'MEDIUM');
    const quietDecision = this.evaluateQuietHoursDeferral({
      now,
      category: desc?.category || 'TASK_UPDATE',
      priority: effectivePriority,
      isMandatory,
      bypassQuietHours: params.ruleBypassQuietHours,
      userQuiet,
      wsSettings,
      maxDeferHours: sysSettings.quietHoursMaxDeferHours,
    });

    return {
      eventEnabled: true,
      isMandatory,
      allowedChannels: Array.from(new Set(allowedChannels)),
      blockedReasons,
      routingMode: (params.ruleRoutingMode || (wsSettings?.defaultRoutingMode as DeliveryRoutingMode) || 'ALL_SELECTED'),
      primaryChannel: (wsSettings?.primaryChannel as NotificationChannelType) || 'IN_APP',
      fallbackChannel:
        params.ruleFallbackChannel !== undefined
          ? params.ruleFallbackChannel
          : ((wsSettings?.fallbackChannel as NotificationChannelType | null) ?? null),
      deliveryFrequency: isMandatory ? 'INSTANT' : preferredFrequency,
      quietHoursDecision: quietDecision,
      suppressSelf:
        params.ruleSuppressSelf !== undefined
          ? params.ruleSuppressSelf
          : wsSettings?.suppressSelfNotifications ?? true,
      workspaceBranding: {
        name: wsSettings?.brandingFromName || wsMeta?.brandName || wsMeta?.name || null,
        logoUrl: wsSettings?.brandingLogoUrl || wsMeta?.logoUrl || null,
        accentColor: wsSettings?.brandingAccentColor || wsMeta?.brandColor || '#4f46e5',
        footerText: wsSettings?.brandingFooterText || null,
        replyTo: wsSettings?.brandingReplyTo || null,
      },
    };
  }

  private evaluateQuietHoursDeferral(params: {
    now: Date;
    category: string;
    priority: NotificationPriority;
    isMandatory: boolean;
    bypassQuietHours?: boolean;
    userQuiet: any;
    wsSettings: any;
    maxDeferHours: number;
  }): { deferred: boolean; deliverAt?: Date; reason?: string } {
    if (params.isMandatory || params.bypassQuietHours) {
      return { deferred: false };
    }

    const q = params.userQuiet?.enabled ? params.userQuiet : params.wsSettings?.quietHoursEnabled ? {
      enabled: true,
      startTime: params.wsSettings.quietStartTime,
      endTime: params.wsSettings.quietEndTime,
      daysOfWeek: params.wsSettings.quietWorkingDays,
      timezone: params.wsSettings.quietTimezone,
      weekendPreference: params.wsSettings.quietWeekendPolicy,
      weekendDays: '6,7',
      dndUntil: null,
      allowedUrgentCategories: params.wsSettings.allowedUrgentCategoriesJson,
    } : null;

    // Check manual DND mute even when scheduled quietHours toggle is false
    if (params.userQuiet?.dndUntil && new Date(params.userQuiet.dndUntil) > params.now) {
      const cap = new Date(params.now.getTime() + params.maxDeferHours * 3_600_000);
      const until = new Date(params.userQuiet.dndUntil);
      return {
        deferred: true,
        deliverAt: until > cap ? cap : until,
        reason: 'Deferred during user Do Not Disturb window',
      };
    }

    if (!q || !q.enabled) {
      return { deferred: false };
    }

    const allowedUrgent = this.safeJson<string[]>(
      q.allowedUrgentCategories,
      ['SECURITY', 'APPROVAL', 'ESCALATION'],
    );
    if (params.priority === 'URGENT' && allowedUrgent.includes(params.category)) {
      return { deferred: false };
    }

    const tz = normalizeTimeZone(q.timezone, 'UTC');
    const parts = getZonedParts(params.now, tz);
    // ISO weekday: 1=Mon .. 7=Sun
    const isoDay = parts.weekday === 0 ? 7 : parts.weekday;
    const weekendDays = String(q.weekendDays || '6,7')
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => !Number.isNaN(n));

    if (q.weekendPreference === 'SUPPRESS_WEEKEND' && weekendDays.includes(isoDay)) {
      const next = zonedWallClockToUtc(parts.year, parts.month, parts.day + 1, 8, 0, 0, tz);
      return { deferred: true, deliverAt: next, reason: 'Deferred for weekend quiet policy' };
    }

    const activeDays = String(q.daysOfWeek || '1,2,3,4,5')
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => !Number.isNaN(n));

    if (activeDays.length > 0 && !activeDays.includes(isoDay)) {
      return { deferred: false };
    }

    const parseHm = (hm: string, fallbackH: number, fallbackM: number) => {
      const [h, m] = String(hm || '').split(':').map(Number);
      return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : fallbackH * 60 + fallbackM;
    };
    const startMin = parseHm(q.startTime, 22, 0);
    const endMin = parseHm(q.endTime, 8, 0);
    const curMin = parts.hour * 60 + parts.minute;

    const inWindow = startMin < endMin ? curMin >= startMin && curMin < endMin : curMin >= startMin || curMin < endMin;
    if (!inWindow) {
      return { deferred: false };
    }

    const endH = Math.floor(endMin / 60);
    const endM = endMin % 60;
    const addDays = startMin < endMin ? 0 : curMin >= startMin ? 1 : 0;
    let deliverAt = zonedWallClockToUtc(parts.year, parts.month, parts.day + addDays, endH, endM, 0, tz);
    if (deliverAt <= params.now) {
      deliverAt = zonedWallClockToUtc(parts.year, parts.month, parts.day + 1, endH, endM, 0, tz);
    }

    return {
      deferred: true,
      deliverAt,
      reason: `Deferred until end of quiet hours (${q.endTime} ${tz})`,
    };
  }
}
