import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { WhatsAppAssistantSettings } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { CentralWalletService } from '../../saas/core/central-wallet.service';
import { PlatformActor, PlatformAuditService } from '../../saas/core/platform-audit.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { HubCoreService } from '../core/hub-core.service';
import { fieldIssues, HubActor } from '../core/hub-util';
import type { AssistantSettingsDto } from '../dto/hub.dto';
import { WhatsAppAssistantPolicyService } from './whatsapp-assistant-policy.service';

export const ASSISTANT_DEFAULTS = {
  enabled: false,
  platformNumber: false,
  workspaceNumber: false,
  tasks: true,
  ideas: false,
  voice: false,
  textPerUserPerDay: 100,
  voicePerUserPerDay: 20,
  requestsPerDay: 500,
  repliesPerMonth: 1000,
  retentionDays: 90,
};

/** Why something is off, outermost reason first. Safe to show: no secrets, no other workspace's data. */
export type AssistantStatus =
  | 'ENABLED'
  | 'DISABLED'
  | 'PLATFORM_DISABLED'
  | 'PAUSED'
  | 'NOT_IN_ROLLOUT'
  | 'PROVIDER_UNVERIFIED'
  | 'NO_CONNECTION'
  | 'NOT_IN_PLAN';

/**
 * The single source for "may the assistant do this here?". Order: platform switch, platform pause, rollout list,
 * the workspace's own switch, the number, the capability. Permissions and limits are checked per person after that.
 * Nothing is cached, so a change applies to the next message.
 */
@Injectable()
export class WhatsAppAssistantSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly policy: WhatsAppAssistantPolicyService,
    private readonly core: HubCoreService,
    private readonly platform: PlatformSettingsService,
    private readonly platformAudit: PlatformAuditService,
    private readonly wallet: CentralWalletService,
  ) {}

  /** The platform's emergency stop. Read at most every 10 seconds per server (PlatformSettingsService). */
  paused(): Promise<boolean> {
    return this.platform.get('whatsappAssistant.paused');
  }

  async forWorkspace(workspaceId: string): Promise<WhatsAppAssistantSettings | null> {
    return this.prisma.whatsAppAssistantSettings.findUnique({ where: { workspaceId } });
  }

  /** May messages to this workspace's own number be kept and handled at all? */
  async workspaceNumberOn(workspaceId: string): Promise<boolean> {
    if (!this.policy.getFlags().enabled || !this.policy.inRollout(workspaceId)) return false;
    const s = await this.forWorkspace(workspaceId);
    return Boolean(s?.enabled && s.workspaceNumber);
  }

  async view(actorId: string, workspaceId: string) {
    await this.core.assert(actorId, workspaceId, 'integrations.read');
    const [row, canManage, paused, connection, usage, billing] = await Promise.all([
      this.forWorkspace(workspaceId),
      this.core.can(actorId, workspaceId, 'integrations.manage'),
      this.paused(),
      this.connection(workspaceId),
      this.usage(workspaceId),
      this.billing(workspaceId),
    ]);
    const s = row ?? { ...ASSISTANT_DEFAULTS, costsAcceptedAt: null };
    const flags = this.policy.getFlags();
    const base: AssistantStatus = !flags.enabled
      ? 'PLATFORM_DISABLED'
      : paused
        ? 'PAUSED'
        : !this.policy.inRollout(workspaceId)
          ? 'NOT_IN_ROLLOUT'
          : !s.enabled
            ? 'DISABLED'
            : 'ENABLED';
    const on = (
      wanted: boolean,
      verified: boolean,
      extra?: AssistantStatus | null,
    ): AssistantStatus =>
      base !== 'ENABLED'
        ? base
        : !wanted
          ? 'DISABLED'
          : !verified
            ? 'PROVIDER_UNVERIFIED'
            : (extra ?? 'ENABLED');
    const plan = await this.planBlocks(actorId, workspaceId);
    const drafting = this.policy.draftingEnabled();
    const platformNumber = on(s.platformNumber, flags.platformTextEnabled);
    const workspaceNumber = on(
      s.workspaceNumber,
      flags.workspaceTextEnabled,
      connection ? null : 'NO_CONNECTION',
    );
    return {
      canManage,
      settings: {
        enabled: s.enabled,
        platformNumber: s.platformNumber,
        workspaceNumber: s.workspaceNumber,
        tasks: s.tasks,
        ideas: s.ideas,
        voice: s.voice,
        textPerUserPerDay: s.textPerUserPerDay,
        voicePerUserPerDay: s.voicePerUserPerDay,
        requestsPerDay: s.requestsPerDay,
        repliesPerMonth: s.repliesPerMonth,
        retentionDays: s.retentionDays,
        messageCostsAccepted: Boolean(s.costsAcceptedAt),
      },
      status: {
        assistant: base,
        platformNumber,
        workspaceNumber,
        tasks: on(s.tasks, drafting, plan['tasks.ai_draft'] ? 'NOT_IN_PLAN' : null),
        ideas: on(s.ideas, drafting, plan['ideas.ai_structure'] ? 'NOT_IN_PLAN' : null),
        platformVoice: on(
          s.voice && s.platformNumber,
          this.policy.voiceEnabled('PLATFORM'),
          plan['tasks.ai_voice'] ? 'NOT_IN_PLAN' : null,
        ),
        workspaceVoice: on(
          s.voice && s.workspaceNumber,
          this.policy.voiceEnabled('WORKSPACE'),
          plan['tasks.ai_voice'] ? 'NOT_IN_PLAN' : null,
        ),
      },
      // Fixed on purpose; shown so nobody looks for a switch
      rules: {
        confirmationRequired: true,
        templateMessages: false,
        draftMinutes: 15,
        workspaceChoiceMinutes: 10,
      },
      ownNumberConnected: Boolean(connection),
      ownNumber: connection?.externalAccount ?? null,
      usage,
      billing,
    };
  }

  async update(
    actor: HubActor & { userId: string },
    workspaceId: string,
    dto: AssistantSettingsDto,
  ) {
    await this.core.assert(actor.userId, workspaceId, 'integrations.manage');
    const before = await this.forWorkspace(workspaceId);
    const { acceptMessageCosts, ...change } = dto;
    const next = { ...ASSISTANT_DEFAULTS, ...pick(before), ...defined(change) };
    const accepted = Boolean(before?.costsAcceptedAt) || acceptMessageCosts === true;
    if (next.enabled) {
      const problems: Record<string, string> = {};
      if (!this.policy.inRollout(workspaceId))
        problems.enabled = 'The WhatsApp assistant is not available for this workspace yet.';
      if (!next.platformNumber && !next.workspaceNumber)
        problems.platformNumber = 'Choose at least one WhatsApp number.';
      if (next.workspaceNumber && !(await this.connection(workspaceId)))
        problems.workspaceNumber = 'Connect your own WhatsApp Business number first.';
      if (!next.tasks && !next.ideas) problems.tasks = 'Choose tasks, ideas or both.';
      if (!accepted)
        problems.acceptMessageCosts = 'Confirm that WhatsApp replies and AI use can cost money.';
      if (Object.keys(problems).length) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: Object.values(problems)[0],
          fieldIssues: fieldIssues(problems),
        });
      }
    }
    const costs =
      acceptMessageCosts === true && !before?.costsAcceptedAt
        ? { costsAcceptedAt: new Date(), costsAcceptedBy: actor.userId }
        : {};
    await this.prisma.whatsAppAssistantSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, ...next, ...costs, updatedBy: actor.userId },
      update: { ...next, ...costs, updatedBy: actor.userId },
    });
    const changed = (Object.keys(next) as Array<keyof typeof next>).filter(
      (k) => next[k] !== { ...ASSISTANT_DEFAULTS, ...pick(before) }[k],
    );
    await this.core.log({
      providerKey: 'WHATSAPP_CLOUD',
      workspaceId,
      actor,
      action: 'ASSISTANT_SETTINGS',
      summary:
        next.enabled === (before?.enabled ?? false)
          ? 'WhatsApp assistant settings changed'
          : `WhatsApp assistant switched ${next.enabled ? 'on' : 'off'}`,
      detail: {
        changed: Object.fromEntries(changed.map((k) => [k, next[k]])),
        ...(Object.keys(costs).length ? { messageCostsAccepted: true } : {}),
      },
    });
    return this.view(actor.userId, workspaceId);
  }

  async setPaused(actor: PlatformActor, paused: boolean, reason: string) {
    const text = String(reason || '').trim();
    if (text.length < 5)
      throw new BadRequestException({
        code: 'REASON_REQUIRED',
        message: 'Give a reason of at least 5 characters.',
      });
    const previous = await this.paused();
    await this.platform.set({
      'whatsappAssistant.paused': paused,
      'whatsappAssistant.pausedReason': paused ? text : '',
    });
    await this.platformAudit.log(actor, {
      action: paused ? 'integrations_hub.assistant_paused' : 'integrations_hub.assistant_resumed',
      targetType: 'platform_setting',
      targetId: 'whatsappAssistant.paused',
      previous: { paused: previous },
      updated: { paused },
      reason: text,
    });
    return { paused };
  }

  private connection(workspaceId: string) {
    return this.prisma.integrationConnection.findFirst({
      where: {
        workspaceId,
        providerKey: 'WHATSAPP_CLOUD',
        scope: 'WORKSPACE',
        status: 'CONNECTED',
        isEnabled: true,
      },
      select: { id: true, externalAccount: true },
    });
  }

  private async planBlocks(userId: string, workspaceId: string): Promise<Record<string, boolean>> {
    const features = ['tasks.ai_draft', 'ideas.ai_structure', 'tasks.ai_voice'];
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const ai = this.moduleRef.get(
        require('../../ai/services/ai-engine.service').AiEngineService,
        { strict: false },
      );
      const a = await ai.availability({ userId, workspaceId }, features);
      return Object.fromEntries(features.map((f) => [f, a[f]?.code === 'AI_NOT_IN_PLAN']));
    } catch {
      return {};
    }
  }

  /**
   * What the next reply from the platform's number costs. A price that is not set is null, never "free".
   * The balance itself belongs to the wallet page; here only whether it covers one reply.
   */
  private async billing(workspaceId: string) {
    const [rate, quote] = await Promise.all([
      this.prisma.usageRate.findUnique({ where: { metric: 'whatsapp_messages' } }),
      this.wallet.quote(workspaceId, 'whatsapp_messages', 1),
    ]);
    const priced = Boolean(rate?.isActive && rate.amountMinor > 0);
    return {
      price:
        rate && priced
          ? { amountMinor: rate.amountMinor, unitSize: rate.unitSize, currency: rate.currency }
          : null,
      nextReply:
        quote.kind === 'INCLUDED'
          ? ('INCLUDED' as const)
          : quote.kind === 'CHARGEABLE'
            ? ('WALLET' as const)
            : ('NO_PRICE' as const),
      walletCovers:
        quote.kind !== 'CHARGEABLE' ||
        (await this.wallet.available(workspaceId)) >= quote.amountMinor,
    };
  }

  private async usage(workspaceId: string) {
    const now = new Date();
    const rows = await this.prisma.whatsAppAssistantUsage.findMany({
      where: { subject: `ws:${workspaceId}`, period: { in: [dayOf(now), monthOf(now)] } },
    });
    const value = (metric: string, period: string) =>
      rows.find((r) => r.metric === metric && r.period === period)?.value ?? 0;
    const monthStart = new Date(`${monthOf(now)}-01T00:00:00.000Z`);
    const [created, spend] = await Promise.all([
      this.prisma.whatsAppAssistantAction.groupBy({
        by: ['type', 'state'],
        where: { workspaceId, createdAt: { gte: monthStart } },
        _count: true,
      }),
      this.prisma.whatsAppAssistantSend.groupBy({
        by: ['priceStatus', 'currency'],
        where: {
          workspaceId,
          createdAt: { gte: monthStart },
          status: { notIn: ['REFUSED', 'FAILED', 'RESERVED'] },
        },
        _count: true,
        _sum: { amountMinor: true },
      }),
    ]);
    const done = (type: string) =>
      created
        .filter((c) => c.type === type && ['CREATED', 'APPROVAL_PENDING'].includes(c.state))
        .reduce((n, c) => n + c._count, 0);
    return {
      today: { requests: value('REQUEST', dayOf(now)), voiceNotes: value('VOICE', dayOf(now)) },
      thisMonth: {
        replies: value('REPLY', monthOf(now)),
        tasksCreated: done('TASK_CREATE'),
        ideasCreated: done('IDEA_CREATE'),
        // Messages without a configured rate are listed as unknown, never as free
        cost: spend.map((s) => ({
          priceStatus: s.priceStatus,
          currency: s.currency,
          messages: s._count,
          amountMinor: s.priceStatus === 'CONFIGURED' ? (s._sum.amountMinor ?? 0) : null,
        })),
      },
    };
  }
}

export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);
export const monthOf = (d: Date): string => d.toISOString().slice(0, 7);

const defined = <T extends object>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
const pick = (row: WhatsAppAssistantSettings | null): Partial<typeof ASSISTANT_DEFAULTS> =>
  row
    ? (Object.fromEntries(
        Object.keys(ASSISTANT_DEFAULTS).map((k) => [k, row[k as keyof WhatsAppAssistantSettings]]),
      ) as Partial<typeof ASSISTANT_DEFAULTS>)
    : {};
