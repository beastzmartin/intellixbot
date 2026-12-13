import { Inject, Injectable, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { WhatsAppInboundEvent } from '@prisma/client';
import { normalizeTimeZone } from '../../../common/utils/timezone-date.util';
import { PrismaService } from '../../../core/database/prisma.service';
import { AssistantRoute, REPLIES, routeMessage, plainName } from './whatsapp-assistant-router';
import {
  AssistantChannelContext,
  AssistantInput,
  AssistantInputHandler,
  AssistantReplyDraft,
  AssistantReplyPurpose,
  TRANSIENT_AI_CODES,
  TransientInboundError,
  WHATSAPP_ASSISTANT_INPUT_HANDLER,
} from './whatsapp-assistant.types';
import { WhatsAppAssistantPolicyService } from './whatsapp-assistant-policy.service';
import { WhatsAppAssistantBillingService } from './whatsapp-assistant-billing.service';
import { WhatsAppAssistantDraftingService } from './whatsapp-assistant-drafting.service';
import { WhatsAppAssistantQuotaService } from './whatsapp-assistant-quota.service';
import { EligibleWorkspace, WhatsAppIdentityService } from './whatsapp-identity.service';
import { MediaError, WhatsAppMediaService } from './whatsapp-media.service';
import { WhatsAppSessionService, WorkspaceSelection } from './whatsapp-session.service';

export interface EventOutcome {
  status: 'PROCESSED' | 'IGNORED' | 'FAILED';
  /** Reason code for operators. Never message content. */
  note: string;
  workspaceId?: string | null;
  reply?: AssistantReplyDraft | null;
}

export const AWAITING_WORKSPACE = 'AWAITING_WORKSPACE';
const MAX_WAITING_MESSAGES = 10;
const SELECTION_REPLY_RE = /^ws:([A-Za-z0-9_-]{1,64}):(\d{1,2})$/;

const TEXT_TYPES = new Set(['text', 'button', 'interactive']);
const ANSWERABLE_TYPES = new Set([
  ...TEXT_TYPES,
  'audio',
  'voice',
  'image',
  'video',
  'document',
  'sticker',
  'location',
  'contacts',
]);

/** Commands that concern an existing draft rather than new work. */
const DRAFT_COMMANDS: ReadonlySet<string> = new Set([
  'CONFIRM',
  'CANCEL',
  'STATUS',
  'NUMBER',
  'EDIT',
  'RESUME',
  'ACK',
]);

const say = (purpose: AssistantReplyPurpose, text: string): AssistantReplyDraft => ({
  purpose,
  text,
});

/**
 * Decides what one message from a verified person means and answers it. It never creates or changes a task or an
 * idea itself: authorized content goes to WhatsAppAssistantDraftingService, while drafting is switched on.
 */
@Injectable()
export class WhatsAppAssistantConversationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly identity: WhatsAppIdentityService,
    private readonly sessions: WhatsAppSessionService,
    private readonly media: WhatsAppMediaService,
    private readonly policy: WhatsAppAssistantPolicyService,
    private readonly quota: WhatsAppAssistantQuotaService,
    private readonly billing: WhatsAppAssistantBillingService,
    private readonly drafts: WhatsAppAssistantDraftingService,
    @Optional()
    @Inject(WHATSAPP_ASSISTANT_INPUT_HANDLER)
    private readonly handler?: AssistantInputHandler,
  ) {}

  /** Services from feature modules, resolved lazily so this module adds no import cycles (as McpServerService does). */
  private svc<T>(path: string, name: string): T {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return this.moduleRef.get(require(path)[name], { strict: false }) as T;
  }

  async handle(
    event: WhatsAppInboundEvent,
    channel: AssistantChannelContext,
    userId: string,
  ): Promise<EventOutcome> {
    // Reactions, system notices and the like are not messages to answer
    if (!ANSWERABLE_TYPES.has(event.messageType || ''))
      return { status: 'IGNORED', note: 'NOT_A_MESSAGE' };
    const typed = this.route(event);

    // Consent comes first: it works for every verified sender, whatever their workspaces are
    if (typed?.type === 'STOP' || typed?.type === 'START') {
      if (channel.kind === 'PLATFORM')
        await this.identity.setPlatformConsent(userId, typed.type === 'STOP');
      if (typed.type === 'STOP') await this.drafts.withdrawAll(userId, channel);
      // No goodbye message: after STOP nothing more is sent
      return {
        status: 'PROCESSED',
        note: `CONSENT_${typed.type}`,
        reply: typed.type === 'START' ? say('STATUS', REPLIES.started) : null,
      };
    }
    const pinned = channel.kind === 'WORKSPACE' ? channel.workspaceId : undefined;
    if (await this.identity.isOptedOut(userId, pinned ?? null))
      return { status: 'IGNORED', note: 'OPTED_OUT' };

    // If no answer could be sent, do no AI or media work either
    const gate = this.policy.evaluateDispatchPolicy({ channel, lastInboundAt: event.providerTime });
    if (gate.decision !== 'SESSION_TEXT' && gate.decision !== 'SESSION_INTERACTIVE') {
      return { status: 'IGNORED', note: `NO_REPLY_${gate.reasonCode}` };
    }

    const eligible = await this.identity.eligibleWorkspaces(userId, channel.kind, pinned);
    if (!eligible.length) {
      // On the platform number (which also sends OTPs) answer only people who clearly addressed the assistant.
      // On a workspace number stay silent: this person may simply be writing to that business.
      const asked =
        channel.kind === 'PLATFORM' &&
        typed !== null &&
        (['HELP', 'WORKSPACE', 'MY_TASKS'].includes(typed.type) ||
          (typed.type === 'CONTENT' && typed.intentHint !== null));
      return {
        status: 'IGNORED',
        note: 'NO_ELIGIBLE_WORKSPACE',
        reply: asked ? say('HELP', REPLIES.noWorkspace) : null,
      };
    }

    const selection =
      channel.kind === 'PLATFORM' ? await this.sessions.selection(channel, userId) : null;
    const tapped = event.replyId?.match(SELECTION_REPLY_RE);
    // A bare number answers the workspace list while one is open; "1 K7P4" always means that draft
    if (tapped || (typed?.type === 'NUMBER' && selection && !typed.code)) {
      return this.choose(
        event,
        channel,
        userId,
        eligible,
        selection,
        tapped ? Number(tapped[2]) : (typed as { value: number }).value,
        tapped?.[1],
      );
    }

    const current = await this.currentWorkspace(channel, userId, eligible);
    switch (typed?.type) {
      case 'EMPTY':
        return {
          status: 'IGNORED',
          note: 'UNSUPPORTED_TYPE',
          workspaceId: current?.id,
          reply: say('HELP', REPLIES.unsupported),
        };
      case 'HELP':
        return {
          status: 'PROCESSED',
          note: 'HELP',
          workspaceId: current?.id,
          reply: say('HELP', REPLIES.help(current?.name ?? null)),
        };
      case 'WORKSPACE':
        if (channel.kind === 'WORKSPACE')
          return this.done(
            'WORKSPACE_PINNED',
            eligible[0],
            say('STATUS', REPLIES.workspacePinned(eligible[0].name)),
          );
        if (eligible.length === 1)
          return this.done(
            'WORKSPACE_ONLY',
            eligible[0],
            say('STATUS', REPLIES.onlyWorkspace(eligible[0].name)),
          );
        return this.ask(event, channel, userId, eligible, selection, false);
      case 'CANCEL':
        if (selection && typed.code === null) {
          await this.sessions.clearSelection(channel, userId);
          return {
            status: 'PROCESSED',
            note: 'CANCELLED',
            reply: say('STATUS', REPLIES.cancelled),
          };
        }
        break;
      case 'RESUME':
        // The list is rebuilt from today's permissions; messages that were waiting keep waiting
        if (selection) return this.ask(event, channel, userId, eligible, selection, false);
        break;
    }

    if (!current) {
      // Drafts carry their own workspace, so answering one needs no current workspace
      const aboutDraft =
        typed && DRAFT_COMMANDS.has(typed.type) && !(typed.type === 'EDIT' && !typed.code);
      if (aboutDraft && this.drafting()) return this.process(event, channel, userId, eligible[0]);
      return this.ask(event, channel, userId, eligible, selection, true);
    }
    // New work after a workspace list means the person moved on: a later "1" must not answer the old list
    if (selection && (!typed || typed.type === 'CONTENT'))
      await this.sessions.clearSelection(channel, userId);
    return this.process(event, channel, userId, current);
  }

  private drafting(): AssistantInputHandler | null {
    return this.handler && this.policy.draftingEnabled() ? this.handler : null;
  }

  /** The workspace a message goes to without asking, or null when the person has to choose. */
  private async currentWorkspace(
    channel: AssistantChannelContext,
    userId: string,
    eligible: EligibleWorkspace[],
  ): Promise<EligibleWorkspace | null> {
    if (eligible.length === 1) return eligible[0];
    const recent = await this.sessions.recentWorkspace(channel, userId);
    const match = eligible.find((w) => w.id === recent) ?? null;
    if (recent && !match) await this.sessions.forgetWorkspace(channel, userId);
    return match;
  }

  private async ask(
    event: WhatsAppInboundEvent,
    channel: AssistantChannelContext,
    userId: string,
    eligible: EligibleWorkspace[],
    open: WorkspaceSelection | null,
    holdThisMessage: boolean,
  ): Promise<EventOutcome> {
    const route = this.route(event);
    const hold =
      holdThisMessage && (!route || ['CONTENT', 'MY_TASKS', 'EDIT'].includes(route.type));
    if (holdThisMessage && !hold)
      return {
        status: 'PROCESSED',
        note: 'NOTHING_WAITING',
        reply: say('STATUS', REPLIES.nothingWaiting),
      };

    const waiting = (open?.pendingEventIds ?? []).filter((id) => id !== event.id);
    if (hold) waiting.push(event.id);
    // A second message before the answer joins the first; asking again would only cost another message
    const alreadyAsked =
      hold && open && waiting.length > 1 && waiting.length <= MAX_WAITING_MESSAGES;
    await this.sessions.startSelection(channel, userId, {
      workspaceIds: alreadyAsked ? open.workspaceIds : eligible.map((w) => w.id),
      pendingEventIds: waiting.slice(-MAX_WAITING_MESSAGES),
      askedAt: alreadyAsked ? new Date(open.askedAt) : (event.providerTime ?? new Date()),
      selectionId: alreadyAsked ? open.selectionId : undefined,
    });
    return {
      status: 'PROCESSED',
      note: hold ? AWAITING_WORKSPACE : 'WORKSPACE_LIST',
      reply: alreadyAsked
        ? null
        : say('WORKSPACE_PROMPT', REPLIES.chooseWorkspace(eligible.map((w) => w.name))),
    };
  }

  private async choose(
    event: WhatsAppInboundEvent,
    channel: AssistantChannelContext,
    userId: string,
    eligible: EligibleWorkspace[],
    selection: WorkspaceSelection | null,
    number: number,
    selectionId?: string,
  ): Promise<EventOutcome> {
    if (!selection || (selectionId !== undefined && selectionId !== selection.selectionId)) {
      return {
        status: 'PROCESSED',
        note: 'SELECTION_EXPIRED',
        reply: say('CLARIFY', REPLIES.nothingToChoose),
      };
    }
    // Delivered late: this number was typed before the question was caused, so it answers something else
    if (event.providerTime && event.providerTime.getTime() < selection.askedAt)
      return { status: 'IGNORED', note: 'STALE_SELECTION' };
    const id = selection.workspaceIds[number - 1];
    if (!id)
      return {
        status: 'PROCESSED',
        note: 'SELECTION_OUT_OF_RANGE',
        reply: say('CLARIFY', REPLIES.badNumber(selection.workspaceIds.length)),
      };
    const workspace = eligible.find((w) => w.id === id);
    if (!workspace) {
      await this.sessions.clearSelection(channel, userId);
      return {
        status: 'PROCESSED',
        note: 'SELECTION_NOT_ELIGIBLE',
        reply: say('CLARIFY', REPLIES.workspaceLost),
      };
    }
    await this.sessions.rememberWorkspace(channel, userId, workspace.id);

    const pending = selection.pendingEventIds.length
      ? await this.prisma.whatsAppInboundEvent.findMany({
          where: {
            id: { in: selection.pendingEventIds },
            userId,
            connectionId: event.connectionId,
            phoneNumberId: event.phoneNumberId,
            fromPhone: event.fromPhone,
            processNote: AWAITING_WORKSPACE,
          },
          orderBy: [{ providerTime: 'asc' }, { createdAt: 'asc' }],
        })
      : [];
    if (!pending.length) {
      await this.sessions.clearSelection(channel, userId);
      return this.done(
        'WORKSPACE_SELECTED',
        workspace,
        say('STATUS', REPLIES.workspaceChosen(workspace.name)),
      );
    }
    // This message answers the first one waiting; the others go back to the inbox and now have a workspace.
    // The selection is cleared last, so a retry after a temporary failure still finds it.
    const [first, ...rest] = pending;
    const outcome = await this.process(first, channel, userId, workspace);
    if (rest.length) {
      await this.prisma.whatsAppInboundEvent.updateMany({
        where: {
          id: { in: rest.map((r) => r.id) },
          processStatus: 'PROCESSED',
          processNote: AWAITING_WORKSPACE,
        },
        data: {
          processStatus: 'RECEIVED',
          processNote: null,
          processedAt: null,
          attempts: 0,
          nextAttemptAt: null,
        },
      });
    }
    await this.prisma.whatsAppInboundEvent.update({
      where: { id: first.id },
      data: { processNote: 'WORKSPACE_CHOSEN', workspaceId: workspace.id },
    });
    await this.sessions.clearSelection(channel, userId);
    return outcome;
  }

  /** The person and the workspace are known and authorized. Voice is downloaded and transcribed only here. */
  private async process(
    event: WhatsAppInboundEvent,
    channel: AssistantChannelContext,
    userId: string,
    workspace: EligibleWorkspace,
  ): Promise<EventOutcome> {
    const voice = this.isVoice(event);
    let text = event.text ?? '';
    const refusal = await this.refuseAiWork(event, channel, userId, workspace, voice);
    if (refusal) return refusal;
    if (voice) {
      const heard = await this.transcript(event, channel, userId, workspace);
      if (typeof heard !== 'string') return heard;
      text = heard;
    }
    let route: AssistantRoute = routeMessage(text);
    // Spoken words are content. Nobody opts out, cancels or confirms by being misheard.
    if (voice && route.type !== 'CONTENT' && route.type !== 'MY_TASKS')
      route = { type: 'CONTENT', intentHint: null, text };

    if (route.type === 'MY_TASKS') return this.myTasks(userId, workspace);
    if (route.type === 'CONTENT' && route.intentHint && !route.text) {
      return this.done(
        'NEEDS_DETAILS',
        workspace,
        say('CLARIFY', REPLIES.describe(route.intentHint)),
      );
    }
    const handler = this.drafting();
    if (!handler) {
      // "Edit the brochure" is work, not a command, when there are no drafts to edit
      if (route.type === 'EDIT') route = { type: 'CONTENT', intentHint: null, text };
      if (route.type === 'ACK') return this.done('ACK', workspace, null);
      if (route.type !== 'CONTENT') {
        const empty = route.type === 'NUMBER' ? REPLIES.nothingToChoose : REPLIES.nothingWaiting;
        return this.done('NOTHING_WAITING', workspace, say('STATUS', empty));
      }
      return this.done('DRAFTING_NOT_ENABLED', workspace, say('STATUS', REPLIES.draftingOff));
    }

    const content = route.type === 'CONTENT' ? route : null;
    const input: AssistantInput = {
      eventId: event.id,
      providerMessageId: event.providerEventId.replace(/^(?:ws:[^:]+:)?msg:/, ''),
      channel,
      actorUserId: userId,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      capabilities: workspace.capabilities,
      kind: voice ? 'VOICE' : event.replyId ? 'INTERACTIVE' : 'TEXT',
      intentHint: content?.intentHint ?? null,
      command: content ? null : (route.type as AssistantInput['command']),
      code: 'code' in route ? route.code : null,
      number: route.type === 'NUMBER' ? route.value : null,
      text: 'text' in route ? route.text : text,
      replyId: event.replyId ?? undefined,
      occurredAt: (event.providerTime ?? event.createdAt).toISOString(),
      sourceMediaId: event.mediaId ?? undefined,
    };
    const result = await handler.handle(input);
    if (result && 'delegate' in result) {
      return result.delegate === 'MY_TASKS'
        ? this.myTasks(userId, workspace)
        : this.done('HELP', workspace, say('HELP', REPLIES.help(workspace.name)));
    }
    return {
      ...this.done('HANDED_OFF', workspace, result),
      workspaceId: result?.workspaceId ?? workspace.id,
    };
  }

  /**
   * Limits and money, checked before anything that costs something. Commands, answers and task lists are free of both.
   * A limit is explained once a day; after that the assistant stays silent rather than paying for the same sentence.
   */
  private async refuseAiWork(
    event: WhatsAppInboundEvent,
    channel: AssistantChannelContext,
    userId: string,
    workspace: EligibleWorkspace,
    voice: boolean,
  ): Promise<EventOutcome | null> {
    const type = voice ? 'CONTENT' : routeMessage(event.text).type;
    if (type !== 'CONTENT' && type !== 'EDIT') return null;
    if (
      voice
        ? !this.policy.voiceEnabled(channel.kind) || !workspace.settings.voice
        : !this.drafting()
    )
      return null;
    const blocked = await this.billing.replyBlocked(workspace.id, channel.kind);
    if (blocked) return this.done(`NO_REPLY_${blocked}`, workspace, null);
    const over = await this.quota.admitRequest(event, userId, workspace.settings, voice);
    if (!over) return null;
    const text =
      over.code === 'WORKSPACE_LIMIT'
        ? REPLIES.workspaceLimit
        : REPLIES.dailyLimit(
            voice,
            voice ? workspace.settings.voicePerUserPerDay : workspace.settings.textPerUserPerDay,
          );
    return this.done(`LIMIT_${over.code}`, workspace, over.tell ? say('ERROR', text) : null);
  }

  private async transcript(
    event: WhatsAppInboundEvent,
    channel: AssistantChannelContext,
    userId: string,
    workspace: EligibleWorkspace,
  ): Promise<string | EventOutcome> {
    if (event.normalizedText) return event.normalizedText;
    const no = (note: string, text: string): EventOutcome =>
      this.done(note, workspace, say('ERROR', text));
    if (!this.policy.voiceEnabled(channel.kind) || !workspace.settings.voice)
      return no('VOICE_DISABLED', REPLIES.voiceOff);
    if (!event.mediaId) return no('VOICE_NO_MEDIA', REPLIES.voiceUnreadable);

    // Plan, budget, role and workspace switches are checked before anything is downloaded
    const asTask = workspace.capabilities.createTask;
    const feature = asTask ? 'tasks.ai_voice' : 'ideas.ai_voice';
    const actor = { userId, workspaceId: workspace.id };
    const ai = this.svc<any>('../../ai/services/ai-engine.service', 'AiEngineService');
    const availability = (await ai.availability(actor, [feature]))[feature];
    if (!availability?.available)
      return no(`VOICE_${availability?.code || 'AI_DISABLED'}`, REPLIES.voiceUnavailable);

    let audio: Buffer;
    try {
      audio = await this.media.fetchVoice(channel, event.mediaId);
    } catch (err) {
      if (!(err instanceof MediaError)) throw err;
      if (err.failure === 'TRANSIENT') throw new TransientInboundError(`MEDIA_${err.message}`);
      const note = `VOICE_${err.failure}:${err.message}`.slice(0, 190);
      if (err.failure === 'EXPIRED') return no(note, REPLIES.voiceExpired);
      if (err.failure === 'TOO_LONG' || err.failure === 'TOO_LARGE')
        return no(note, REPLIES.voiceTooLong(this.policy.audioLimits().maxSeconds));
      return no(
        note,
        err.failure === 'UNSUPPORTED' ? REPLIES.voiceUnreadable : REPLIES.voiceUnavailable,
      );
    }

    let text: string;
    try {
      const result = asTask
        ? await this.svc<any>(
            '../../tasks/ai/ai-task-creator.service',
            'AiTaskCreatorService',
          ).transcribe(actor, audio)
        : await this.svc<any>('../../ideas/ai/idea-ai.service', 'IdeaAiService').transcribe(
            userId,
            workspace.id,
            audio,
          );
      text = String(result?.text || '')
        .trim()
        .slice(0, 4096);
    } catch (err: any) {
      const code = typeof err?.code === 'string' ? err.code : '';
      if (!code.startsWith('AI_')) throw err;
      if (TRANSIENT_AI_CODES.has(code)) throw new TransientInboundError(code);
      return no(
        `VOICE_${code}`,
        code === 'AI_UNSUPPORTED_AUDIO' || code === 'AI_INVALID_INPUT'
          ? REPLIES.voiceUnreadable
          : REPLIES.voiceUnavailable,
      );
    }
    if (!/[\p{L}\p{N}]/u.test(text)) return no('VOICE_EMPTY', REPLIES.voiceEmpty);
    // Stored at once: a later failure retries the rest without paying for the same audio again
    await this.prisma.whatsAppInboundEvent.update({
      where: { id: event.id },
      data: { normalizedText: text },
    });
    return text;
  }

  private async myTasks(userId: string, workspace: EligibleWorkspace): Promise<EventOutcome> {
    const tasks = this.svc<any>('../../tasks/services/tasks.service', 'TasksService');
    const load = async (statusCategory: string): Promise<any[]> => {
      const res = await tasks.queryTasks(userId, {
        workspaceId: workspace.id,
        scope: 'MINE',
        mineMode: 'ASSIGNED_TO_ME',
        statusCategory,
        sortBy: 'dueDate',
        sortDirection: 'asc',
        limit: 5,
      });
      return Array.isArray(res) ? res : res?.items || res?.data || res?.tasks || [];
    };
    let open: any[];
    try {
      open = (await Promise.all(['ACTIVE', 'NOT_STARTED'].map(load))).flat();
    } catch (err: any) {
      if (err?.getStatus?.() !== 403) throw err;
      return this.done('MY_TASKS_FORBIDDEN', workspace, say('STATUS', REPLIES.myTasksOff));
    }
    const due = (t: any) => (t.dueDate ? new Date(t.dueDate).getTime() : Number.MAX_SAFE_INTEGER);
    const top = open.sort((a, b) => due(a) - due(b)).slice(0, 5);
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspace.id },
      select: { timezone: true },
    });
    const day = new Intl.DateTimeFormat('en-GB', {
      timeZone: normalizeTimeZone(ws?.timezone || 'UTC'),
      day: 'numeric',
      month: 'short',
    });
    const lines = top.map(
      (t, i) =>
        `${i + 1}. ${plainName(String(t.title))}${t.dueDate ? ` (due ${day.format(new Date(t.dueDate))})` : ''}`,
    );
    const text = lines.length
      ? [`Your next tasks in ${plainName(workspace.name)}:`, ...lines].join('\n')
      : `You have no open tasks in ${plainName(workspace.name)}.`;
    return this.done('MY_TASKS', workspace, say('ACTION_RESULT', text));
  }

  /** null for voice. A captioned photo or file counts as unsupported: its caption is not the whole message. */
  private route(event: WhatsAppInboundEvent): AssistantRoute | null {
    if (this.isVoice(event)) return null;
    return TEXT_TYPES.has(event.messageType || '') ? routeMessage(event.text) : { type: 'EMPTY' };
  }

  private isVoice(event: WhatsAppInboundEvent): boolean {
    return event.messageType === 'audio' || event.messageType === 'voice';
  }

  private done(
    note: string,
    workspace: EligibleWorkspace,
    reply: AssistantReplyDraft | null,
  ): EventOutcome {
    return { status: 'PROCESSED', note, workspaceId: workspace.id, reply };
  }
}
