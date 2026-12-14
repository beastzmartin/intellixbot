import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { WhatsAppAssistantSettings } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformActor, PlatformAuditService } from '../../saas/core/platform-audit.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { HubCoreService } from '../core/hub-core.service';
import { fieldIssues, HubActor } from '../core/hub-util';
import type { AssistantLimitsDto, AssistantSettingsDto } from '../dto/hub.dto';
import { WhatsAppAssistantPolicyService } from './whatsapp-assistant-policy.service';

export const ASSISTANT_DEFAULTS = {
  enabled: false,
  platformNumber: false,
  workspaceNumber: false,
  tasks: true,
  ideas: false,
  voice: false,
  manageTasks: true,
  language: 'auto',
};

/**
 * Limits for every workspace, set by platform staff only. Customers neither set nor see them.
 * The limit columns in whatsapp_assistant_settings are from before 2026-12-14 and are no longer read.
 */
export interface AssistantLimits {
  textPerUserPerDay: number;
  voicePerUserPerDay: number;
  requestsPerDay: number;
  repliesPerMonth: number;
}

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
  ) {}

  /** The platform's emergency stop. Read at most every 10 seconds per server (PlatformSettingsService). */
  paused(): Promise<boolean> {
    return this.platform.get('whatsappAssistant.paused');
  }

  /** Read at most every 10 seconds per server, like the pause. */
  async limits(): Promise<AssistantLimits> {
    const [textPerUserPerDay, voicePerUserPerDay, requestsPerDay, repliesPerMonth] =
      await Promise.all([
        this.platform.get('whatsappAssistant.textPerUserPerDay'),
        this.platform.get('whatsappAssistant.voicePerUserPerDay'),
        this.platform.get('whatsappAssistant.requestsPerDay'),
        this.platform.get('whatsappAssistant.repliesPerMonth'),
      ]);
    return { textPerUserPerDay, voicePerUserPerDay, requestsPerDay, repliesPerMonth };
  }

  async setLimits(actor: PlatformActor, dto: AssistantLimitsDto): Promise<AssistantLimits> {
    const reason = reasonOf(dto.reason);
    const previous = await this.limits();
    const { textPerUserPerDay, voicePerUserPerDay, requestsPerDay, repliesPerMonth } = dto;
    const updated = { textPerUserPerDay, voicePerUserPerDay, requestsPerDay, repliesPerMonth };
    await this.platform.set({
      'whatsappAssistant.textPerUserPerDay': textPerUserPerDay,
      'whatsappAssistant.voicePerUserPerDay': voicePerUserPerDay,
      'whatsappAssistant.requestsPerDay': requestsPerDay,
      'whatsappAssistant.repliesPerMonth': repliesPerMonth,
    });
    await this.platformAudit.log(actor, {
      action: 'integrations_hub.assistant_limits_changed',
      targetType: 'platform_setting',
      targetId: 'whatsappAssistant.limits',
      previous: { ...previous },
      updated,
      reason,
    });
    return this.limits();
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
    const [row, canManage, paused, connection, usage] = await Promise.all([
      this.forWorkspace(workspaceId),
      this.core.can(actorId, workspaceId, 'integrations.manage'),
      this.paused(),
      this.connection(workspaceId),
      this.usage(workspaceId),
    ]);
    const s = row ?? ASSISTANT_DEFAULTS;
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
        manageTasks: s.manageTasks,
        language: s.language,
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
    };
  }

  async update(
    actor: HubActor & { userId: string },
    workspaceId: string,
    dto: AssistantSettingsDto,
  ) {
    await this.core.assert(actor.userId, workspaceId, 'integrations.manage');
    const before = await this.forWorkspace(workspaceId);
    const next = { ...ASSISTANT_DEFAULTS, ...pick(before), ...defined(dto) };
    if (next.enabled) {
      const problems: Record<string, string> = {};
      if (!this.policy.inRollout(workspaceId))
        problems.enabled = 'The WhatsApp assistant is not available for this workspace yet.';
      if (!next.platformNumber && !next.workspaceNumber)
        problems.platformNumber = 'Choose at least one WhatsApp number.';
      if (next.workspaceNumber && !(await this.connection(workspaceId)))
        problems.workspaceNumber = 'Connect your own WhatsApp Business number first.';
      if (!next.tasks && !next.ideas) problems.tasks = 'Choose tasks, ideas or both.';
      if (Object.keys(problems).length) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: Object.values(problems)[0],
          fieldIssues: fieldIssues(problems),
        });
      }
    }
    await this.prisma.whatsAppAssistantSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, ...next, updatedBy: actor.userId },
      update: { ...next, updatedBy: actor.userId },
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
      },
    });
    return this.view(actor.userId, workspaceId);
  }

  async setPaused(actor: PlatformActor, paused: boolean, reason: string) {
    const text = reasonOf(reason);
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

  /** Results only. How much was used, and of what limit, is for platform staff. */
  private async usage(workspaceId: string) {
    const created = await this.prisma.whatsAppAssistantAction.groupBy({
      by: ['type'],
      where: {
        workspaceId,
        createdAt: { gte: new Date(`${monthOf(new Date())}-01T00:00:00.000Z`) },
        state: { in: ['CREATED', 'APPROVAL_PENDING'] },
      },
      _count: true,
    });
    const of = (type: string) => created.find((c) => c.type === type)?._count ?? 0;
    return {
      thisMonth: { tasksCreated: of('TASK_CREATE'), ideasCreated: of('IDEA_CREATE') },
    };
  }
}

/** Platform changes are audited with the reason, so there must be one. */
function reasonOf(reason: string): string {
  const text = String(reason || '').trim();
  if (text.length < 5)
    throw new BadRequestException({
      code: 'REASON_REQUIRED',
      message: 'Give a reason of at least 5 characters.',
    });
  return text;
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
