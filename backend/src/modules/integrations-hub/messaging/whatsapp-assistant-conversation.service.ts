import { Inject, Injectable, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { WhatsAppInboundEvent } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  AssistantLanguage,
  detectLanguage,
  inLanguage,
  isLanguage,
  language,
  tr,
} from './whatsapp-assistant-language';
import {
  AssistantRoute,
  plainName,
  REPLIES,
  routeMessage,
  routeTap,
} from './whatsapp-assistant-router';
import { Place, WhatsAppAssistantWorkspaceService } from './whatsapp-assistant-workspace.service';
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
import { WhatsAppAssistantSendsService } from './whatsapp-assistant-sends.service';
import { WhatsAppAssistantSettingsService } from './whatsapp-assistant-settings.service';
import { WhatsAppAssistantDraftingService } from './whatsapp-assistant-drafting.service';
import { offer } from './whatsapp-assistant-preview';
import { WhatsAppAssistantQuotaService } from './whatsapp-assistant-quota.service';
import { EligibleWorkspace, WhatsAppIdentityService } from './whatsapp-identity.service';
import { MediaError, WhatsAppMediaService } from './whatsapp-media.service';
import { Awaiting, WhatsAppSessionService, WorkspaceSelection } from './whatsapp-session.service';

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
  'TO_TASK',
]);
/** What a voice note may ask for directly. Nobody opts out, cancels or confirms by being misheard. */
const SPOKEN: ReadonlySet<string> = new Set([
  'CONTENT',
  'LIST',
  'MY_IDEAS',
  'TASK_REF',
  'EDIT',
  'GREETING',
  'MENU',
  'HELP',
]);
/** Requests that wait while the person chooses a workspace. */
const HOLDABLE: ReadonlySet<string> = new Set([
  'CONTENT',
  'LIST',
  'MY_IDEAS',
  'TASK_REF',
  'NEW',
  'EDIT',
  'GREETING',
  'MENU',
  'BACK',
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
    private readonly sends: WhatsAppAssistantSendsService,
    private readonly settings: WhatsAppAssistantSettingsService,
    private readonly drafts: WhatsAppAssistantDraftingService,
    private readonly views: WhatsAppAssistantWorkspaceService,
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
    const outcome = await inLanguage(await this.languageOf(event, channel, userId), () =>
      this.respond(event, channel, userId),
    );
    // What a short answer will refer to from now on
    const reply = outcome.reply;
    if (reply?.numbered && reply.interactive)
      await this.sessions.showOptions(
        channel,
        userId,
        reply.interactive.options.map((o) => o.id),
      );
    else if (reply && ['DRAFT_PREVIEW', 'CLARIFY', 'WORKSPACE_PROMPT'].includes(reply.purpose))
      await this.sessions.clearOptions(channel, userId);
    if (reply?.awaits) await this.sessions.await(channel, userId, reply.awaits);
    return outcome;
  }

  /** The language of this message, else of the conversation, else of the account. */
  private async languageOf(
    event: WhatsAppInboundEvent,
    channel: AssistantChannelContext,
    userId: string,
  ): Promise<AssistantLanguage> {
    const said = event.replyId ? null : detectLanguage(event.normalizedText ?? event.text);
    if (said) {
      await this.sessions.setLanguage(channel, userId, said);
      return said;
    }
    const before = await this.sessions.language(channel, userId);
    if (before) return before;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { locale: true },
    });
    return user?.locale?.toLowerCase().startsWith('hi') ? 'hi' : 'en';
  }

  private async respond(
    event: WhatsAppInboundEvent,
    channel: AssistantChannelContext,
    userId: string,
  ): Promise<EventOutcome> {
    // Reactions, system notices and the like are not messages to answer
    if (!ANSWERABLE_TYPES.has(event.messageType || ''))
      return { status: 'IGNORED', note: 'NOT_A_MESSAGE' };
    let typed = this.route(event);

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
        (['GREETING', 'MENU', 'HELP', 'WORKSPACE', 'LIST', 'NEW'].includes(typed.type) ||
          (typed.type === 'CONTENT' && typed.intentHint !== null));
      return {
        status: 'IGNORED',
        note: 'NO_ELIGIBLE_WORKSPACE',
        reply: asked ? say('HELP', REPLIES.noWorkspace) : null,
      };
    }

    // A bare number picks from the numbered list shown last. Asking anything else in between removes that list.
    if (typed?.type === 'NUMBER' && !typed.code) {
      const shown = await this.sessions.shownOptions(channel, userId);
      const sentAt = event.providerTime?.getTime() ?? Date.now();
      if (shown && sentAt + 999 >= shown.shownAt) {
        const id = shown.ids[typed.value - 1];
        if (!id)
          return {
            status: 'PROCESSED',
            note: 'OPTION_OUT_OF_RANGE',
            reply: say('CLARIFY', REPLIES.badNumber(shown.ids.length)),
          };
        typed = routeTap(id);
      }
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
    const go = () => this.answer(event, channel, userId, eligible, selection, typed, current);
    const fixed = current?.settings.language;
    return isLanguage(fixed) && fixed !== language() ? inLanguage(fixed, go) : go();
  }

  private async answer(
    event: WhatsAppInboundEvent,
    channel: AssistantChannelContext,
    userId: string,
    eligible: EligibleWorkspace[],
    selection: WorkspaceSelection | null,
    typed: AssistantRoute | null,
    current: EligibleWorkspace | null,
  ): Promise<EventOutcome> {
    if (event.replyId && !typed)
      return this.about(current, 'OPTION_EXPIRED', say('STATUS', REPLIES.optionExpired));
    switch (typed?.type) {
      case 'EMPTY':
        return {
          ...this.about(current, 'UNSUPPORTED_TYPE', say('HELP', REPLIES.unsupported)),
          status: 'IGNORED',
        };
      case 'HELP':
        return this.about(current, 'HELP', say('HELP', REPLIES.help(current?.name ?? null)));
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
          return this.about(current, 'CANCELLED', say('STATUS', REPLIES.cancelled));
        }
        if (typed.code === null) {
          const waiting = await this.sessions.awaiting(channel, userId);
          await this.sessions.stopAwaiting(channel, userId);
          if (waiting && waiting.for !== 'EDIT')
            return this.about(current, 'CANCELLED', say('STATUS', REPLIES.cancelled));
        }
        break;
      case 'RESET':
        await Promise.all([
          this.sessions.clearSelection(channel, userId),
          this.sessions.clearOptions(channel, userId),
          this.sessions.stopAwaiting(channel, userId),
          this.drafts.withdrawAll(userId, channel),
        ]);
        return this.about(current, 'RESET', say('STATUS', REPLIES.reset));
      case 'PICK': {
        // The list belongs to its own workspace, also after the person switched to another
        const refs = await this.sessions.tasks(channel, userId, typed.list);
        const home = refs && eligible.find((w) => w.id === refs.workspaceId);
        if (!home)
          return this.about(current, 'OPTION_EXPIRED', say('STATUS', REPLIES.optionExpired));
        return this.process(event, channel, userId, home, eligible.length > 1, typed);
      }
      case 'RESUME':
        // The list is rebuilt from today's permissions; messages that were waiting keep waiting
        if (selection) return this.ask(event, channel, userId, eligible, selection, false);
        break;
    }

    if (!current) {
      // Drafts carry their own workspace, so answering one needs no current workspace
      const aboutDraft =
        typed && DRAFT_COMMANDS.has(typed.type) && !(typed.type === 'EDIT' && !typed.code);
      if (aboutDraft && this.drafting())
        return this.process(event, channel, userId, eligible[0], true, typed);
      return this.ask(event, channel, userId, eligible, selection, true);
    }
    // New work after a workspace list means the person moved on: a later "1" must not answer the old list
    if (selection && (!typed || typed.type === 'CONTENT'))
      await this.sessions.clearSelection(channel, userId);
    return this.process(event, channel, userId, current, eligible.length > 1, typed);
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
    const hold = holdThisMessage && (!route || HOLDABLE.has(route.type));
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
    const asked = await this.sessions.startSelection(channel, userId, {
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
        : {
            ...say('WORKSPACE_PROMPT', REPLIES.chooseWorkspace(eligible.map((w) => w.name))),
            interactive: {
              kind: 'LIST',
              bodyText: tr(
                'Which workspace is this for?',
                'यह किस वर्कस्पेस के लिए है?',
                'Yeh kis workspace ke liye hai?',
              ),
              listButton: tr('Choose workspace', 'वर्कस्पेस चुनें', 'Workspace chunein'),
              options: eligible.map((w, i) => ({
                id: `ws:${asked.selectionId}:${i + 1}`,
                title: plainName(w.name),
              })),
            },
          },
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
    const outcome = await this.process(first, channel, userId, workspace, true, this.route(first));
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
    several: boolean,
    typed: AssistantRoute | null,
  ): Promise<EventOutcome> {
    const voice = this.isVoice(event);
    const refusal = await this.refuseAiWork(event, channel, userId, workspace, typed);
    if (refusal) return refusal;
    if (!voice) {
      const route = typed ?? { type: 'EMPTY' as const };
      return this.act(event, channel, userId, workspace, several, route, event.text ?? '');
    }
    const heard = await this.transcript(event, channel, userId, workspace);
    if (typeof heard !== 'string') return heard;
    const said = routeMessage(heard);
    const route: AssistantRoute = SPOKEN.has(said.type)
      ? said
      : { type: 'CONTENT', intentHint: null, text: heard };
    const go = () => this.act(event, channel, userId, workspace, several, route, heard);
    // Only now is it known which language was spoken
    const spoken = isLanguage(workspace.settings.language) ? null : detectLanguage(heard);
    if (!spoken || spoken === language()) return go();
    await this.sessions.setLanguage(channel, userId, spoken);
    return inLanguage(spoken, go);
  }

  /** Carries out one understood request. Text, voice, taps and the classifier all end up here. */
  private async act(
    event: WhatsAppInboundEvent,
    channel: AssistantChannelContext,
    userId: string,
    workspace: EligibleWorkspace,
    several: boolean,
    asked: AssistantRoute,
    text: string,
  ): Promise<EventOutcome> {
    let route = asked;
    const place: Place = { channel, userId, workspace };
    const tapped = Boolean(event.replyId);
    const awaiting = tapped ? null : await this.sessions.awaiting(channel, userId);
    if (!tapped) route = await this.inContext(event, channel, userId, route, awaiting);
    // A tap says what it is about, so the question asked before no longer waits for free text
    else await this.sessions.stopAwaiting(channel, userId);

    const view = await this.show(place, route, several);
    if (view) return this.done(route.type, workspace, view);
    if (route.type === 'CONTENT' && route.intentHint && !route.text) {
      return this.done('NEEDS_DETAILS', workspace, {
        ...say('CLARIFY', REPLIES.describe(route.intentHint)),
        awaits: { for: route.intentHint },
      });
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
      kind: this.isVoice(event) ? 'VOICE' : event.replyId ? 'INTERACTIVE' : 'TEXT',
      intentHint: content?.intentHint ?? null,
      command:
        content || route.type === 'TASK_REF' || route.type === 'PICK'
          ? null
          : (route.type as AssistantInput['command']),
      code: 'code' in route ? route.code : null,
      number: route.type === 'NUMBER' ? route.value : null,
      text: 'text' in route ? route.text : text,
      replyId: event.replyId ?? undefined,
      occurredAt: (event.providerTime ?? event.createdAt).toISOString(),
      sourceMediaId: event.mediaId ?? undefined,
    };
    if (route.type === 'TASK_REF' || route.type === 'PICK')
      return this.existing(place, input, route);
    const result = await handler.handle(input);
    if (awaiting) await this.sessions.stopAwaiting(channel, userId);
    if (result && 'delegate' in result) {
      const answer = result.delegate;
      if (answer.type === 'TASK_REF') return this.existing(place, input, answer);
      if (answer.type === 'WORKSPACE')
        return several
          ? this.ask(
              event,
              channel,
              userId,
              await this.identity.eligibleWorkspaces(userId, channel.kind),
              null,
              false,
            )
          : this.done(
              'WORKSPACE_ONLY',
              workspace,
              say('STATUS', REPLIES.onlyWorkspace(workspace.name)),
            );
      return this.done(answer.type, workspace, await this.show(place, answer, several));
    }
    return {
      ...this.done('HANDED_OFF', workspace, result),
      workspaceId: result?.workspaceId ?? workspace.id,
    };
  }

  /** Reads free text as the answer to the question asked last, or as a remark about the message it quotes. */
  private async inContext(
    event: WhatsAppInboundEvent,
    channel: AssistantChannelContext,
    userId: string,
    route: AssistantRoute,
    awaiting: Awaiting | null,
  ): Promise<AssistantRoute> {
    const free = route.type === 'CONTENT' && !route.intentHint;
    const answers = ['CONFIRM', 'CANCEL', 'STATUS', 'NUMBER', 'EDIT'].includes(route.type);
    if (event.contextMessageId && (free || (answers && 'code' in route && !route.code))) {
      const code = await this.drafts.codeShownBy(userId, channel, event.contextMessageId);
      if (code)
        return route.type === 'CONTENT'
          ? { type: 'EDIT', code, text: route.text }
          : ({ ...route, code } as AssistantRoute);
    }
    if (!awaiting || route.type !== 'CONTENT' || route.intentHint) return route;
    return awaiting.for === 'EDIT'
      ? { type: 'EDIT', code: awaiting.code, text: route.text }
      : { ...route, intentHint: awaiting.for };
  }

  /** Everything that only shows something. Null when the request is something else. */
  private async show(
    p: Place,
    route: AssistantRoute,
    several: boolean,
  ): Promise<AssistantReplyDraft | null> {
    const drafting = Boolean(this.drafting());
    switch (route.type) {
      case 'GREETING':
        return this.views.greeting(p, drafting, several);
      case 'BACK':
        await this.sessions.stopAwaiting(p.channel, p.userId);
        return this.views.menu(p, drafting, several);
      case 'MENU':
        return this.views.menu(p, drafting, several);
      case 'HELP':
        return say('HELP', REPLIES.help(p.workspace.name));
      case 'LIST':
        return this.views.list(p, route.filter);
      case 'MY_IDEAS':
        return this.views.ideas(p);
      case 'NEW':
        return drafting
          ? { ...say('CLARIFY', REPLIES.describe(route.what)), awaits: { for: route.what } }
          : say('STATUS', REPLIES.draftingOff);
      case 'PICK': {
        if (route.verb !== 'DETAILS') return null;
        if (route.pick === 'more')
          return (await this.views.more(p, route.list)) ?? say('STATUS', REPLIES.optionExpired);
        const refs = await this.sessions.tasks(p.channel, p.userId, route.list);
        const id = refs?.taskIds[Number(route.pick) - 1];
        return id ? this.views.details(p, id) : say('STATUS', REPLIES.optionExpired);
      }
      case 'TASK_REF': {
        if (route.verb !== 'DETAILS') return null;
        const found = await this.views.find(p, route.ref, 'DETAILS');
        if (!found.length) return say('CLARIFY', this.views.notFound());
        return found.length === 1
          ? this.views.details(p, found[0].id)
          : this.views.choose(p, found);
      }
      default:
        return null;
    }
  }

  /** "Complete" or "start" for an existing task: finds it and asks. The change itself waits for the confirmation. */
  private async existing(
    p: Place,
    input: AssistantInput,
    route: Extract<AssistantRoute, { type: 'TASK_REF' | 'PICK' }>,
  ): Promise<EventOutcome> {
    if (route.verb === 'DETAILS')
      return this.done(route.type, p.workspace, await this.show(p, route, false));
    const verb = route.verb;
    if (!(await this.views.mayChange(p, verb)))
      return this.done('CHANGE_NOT_ALLOWED', p.workspace, say('ERROR', this.views.changesOff()));
    let found: Awaited<ReturnType<WhatsAppAssistantWorkspaceService['find']>>;
    if (route.type === 'PICK') {
      const refs = await this.sessions.tasks(p.channel, p.userId, route.list);
      const id = refs?.taskIds[Number(route.pick) - 1];
      const row = id ? await this.views.row(p, id) : null;
      found = row ? [row] : [];
    } else found = await this.views.find(p, route.ref, verb);
    const can = found.filter((t) => !this.views.already(t, verb));
    if (!can.length)
      return this.done(
        found.length ? 'NOTHING_TO_CHANGE' : 'TASK_NOT_FOUND',
        p.workspace,
        say('STATUS', found.length ? this.views.already(found[0], verb)! : this.views.notFound()),
      );
    return this.done('HANDED_OFF', p.workspace, await this.drafts.proposeChange(input, verb, can));
  }

  /**
   * Limits, checked before any AI work. Commands, answers and task lists do not count.
   * A limit is explained once a day, without its number: limits are set by the platform and not shown to customers.
   */
  private async refuseAiWork(
    event: WhatsAppInboundEvent,
    channel: AssistantChannelContext,
    userId: string,
    workspace: EligibleWorkspace,
    typed: AssistantRoute | null,
  ): Promise<EventOutcome | null> {
    const voice = this.isVoice(event);
    const type = voice ? 'CONTENT' : typed?.type;
    if (typed?.type === 'EDIT' && (!typed.text || event.replyId)) return null;
    if (type !== 'CONTENT' && type !== 'EDIT') return null;
    if (
      voice
        ? !this.policy.voiceEnabled(channel.kind) || !workspace.settings.voice
        : !this.drafting()
    )
      return null;
    if (!(await this.sends.repliesLeft(workspace.id)))
      return this.done('NO_REPLY_REPLY_LIMIT', workspace, null);
    const limits = await this.settings.limits();
    const over = await this.quota.admitRequest(event, userId, workspace.id, limits, voice);
    if (!over) return null;
    const text =
      over.code === 'WORKSPACE_LIMIT' ? REPLIES.workspaceLimit : REPLIES.dailyLimit(voice);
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

  /** Null for voice and for a tap that is not known. A captioned photo counts as unsupported: there is more to it. */
  private route(event: WhatsAppInboundEvent): AssistantRoute | null {
    if (this.isVoice(event)) return null;
    // A tap means its id, never the words on the button
    if (event.replyId) {
      if (SELECTION_REPLY_RE.test(event.replyId)) return { type: 'EMPTY' };
      const tap = routeTap(event.replyId);
      // Quick replies of notification templates carry ids of their own: those are read as text
      if (tap || event.messageType === 'interactive') return tap;
      event.replyId = null;
    }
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
    return {
      status: 'PROCESSED',
      note,
      workspaceId: workspace.id,
      reply: reply && this.withNext(workspace, reply),
    };
  }

  /** Like `done`, for answers that are also given before a workspace was chosen. */
  private about(
    workspace: EligibleWorkspace | null,
    note: string,
    reply: AssistantReplyDraft,
  ): EventOutcome {
    return workspace
      ? this.done(note, workspace, reply)
      : { status: 'PROCESSED', note, reply: offer(reply, ['menu']) };
  }

  /** No answer is a dead end: one without choices of its own gets the steps this person can take next. */
  private withNext(workspace: EligibleWorkspace, reply: AssistantReplyDraft): AssistantReplyDraft {
    if (reply.awaits) return offer(reply, ['menu']);
    const can = workspace.capabilities;
    const create = !this.drafting()
      ? []
      : can.createTask
        ? (['new-task'] as const)
        : can.createIdea
          ? (['new-idea'] as const)
          : [];
    return offer(reply, [...create, 'tasks', 'menu']);
  }
}
