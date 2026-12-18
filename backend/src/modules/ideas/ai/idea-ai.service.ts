import { ConflictException, Injectable } from '@nestjs/common';
import { AiActor, AiEngineService, AiResultMeta } from '../../ai/services/ai-engine.service';
import { AiPromptsService } from '../../ai/services/ai-prompts.service';
import { AiSettingsService } from '../../ai/services/ai-settings.service';
import { detectLanguage, languageInstruction } from '../../ai/core/language';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { approvalSatisfied, IdeaActor, ideaCapabilities } from '../idea-rules';
import { ideaVisibilityWhere } from '../idea-visibility';
import { IdeaConversionService } from '../services/idea-conversion.service';
import { IdeaCoreService, parseTags } from '../services/idea-core.service';
import {
  ACTION_TASKS,
  ASSIST_TEMPLATE,
  actionSchema,
  clip,
  composeIdeaDescription,
  composeProposalDescription,
  DISCUSSION_TEMPLATE,
  discussionDigest,
  DiscussionItem,
  discussionSchema,
  EFFORT_LABELS,
  IDEA_AI_ACTIONS,
  IDEA_TEMPLATES,
  IdeaAiAction,
  ideaText,
  LIMITS,
  PROPOSAL_TEMPLATE,
  proposalSchema,
  rankSimilar,
  resolveAction,
  resolveDiscussion,
  resolveProposal,
  resolveStructuredIdea,
  withFigureReview,
  SIMILAR_RELATIONS,
  SIMILAR_TEMPLATE,
  similarSchema,
  STRUCTURE_TEMPLATE,
  structuredIdeaSchema,
  taskInstruction,
} from './idea-ai';

export const IDEA_AI_FEATURES = {
  structure: 'ideas.ai_structure',
  voice: 'ideas.ai_voice',
  assist: 'ideas.ai_assist',
  discussion: 'ideas.ai_discussion',
  similar: 'ideas.ai_similar',
  proposal: 'ideas.ai_proposal',
} as const;

interface Draft {
  title: string;
  description?: string | null;
  category?: string | null;
}

/**
 * AI for the Ideas module, on top of the Intellix AI Engine. Every call first resolves the person through the
 * Ideas module's own rules (idea.read, the idea's space and visibility, capabilities), then sends the engine only
 * what that person may already see. Results are drafts returned to the screen: saving, publishing, approving or
 * converting always goes through the existing idea endpoints with the person's confirmation.
 */
@Injectable()
export class IdeaAiService {
  constructor(
    private readonly core: IdeaCoreService,
    private readonly ai: AiEngineService,
    private readonly aiSettings: AiSettingsService,
    private readonly authz: AuthorizationService,
    private readonly conversion: IdeaConversionService,
    prompts: AiPromptsService,
  ) {
    for (const t of IDEA_TEMPLATES) prompts.register(t);
  }

  private aiActor(a: IdeaActor): AiActor {
    return { userId: a.userId, workspaceId: a.workspaceId };
  }

  private publicMeta(m: AiResultMeta) {
    return {
      requestId: m.requestId,
      model: m.model,
      cached: m.cached,
      fallbackUsed: m.fallbackUsed,
      latencyMs: m.latencyMs,
      inputLanguage: m.inputLanguage,
    };
  }

  private async categories(actor: IdeaActor): Promise<string[]> {
    const rows = await this.core.prisma.workspaceIdea.findMany({
      where: ideaVisibilityWhere(actor),
      distinct: ['category'],
      select: { category: true },
      take: 40,
    });
    return [...new Set(['GENERAL', ...rows.map((r) => r.category)])];
  }

  // ---- availability ----------------------------------------------------------------------------------------

  async context(userId: string, workspaceId: string) {
    const actor = await this.core.actor(userId, workspaceId);
    const [features, platform] = await Promise.all([
      this.ai.availability({ userId, workspaceId }, Object.values(IDEA_AI_FEATURES)),
      this.aiSettings.platformConfig(),
    ]);
    const byName = Object.fromEntries(
      Object.entries(IDEA_AI_FEATURES).map(([name, key]) => [name, features[key]]),
    ) as Record<keyof typeof IDEA_AI_FEATURES, (typeof features)[string]>;
    return {
      available: Object.values(features).some((f) => f.available),
      reason: Object.values(features).every((f) => !f.available)
        ? Object.values(features)[0]?.reason || null
        : null,
      features: byName,
      actions: IDEA_AI_ACTIONS,
      effortLevels: EFFORT_LABELS,
      categories: await this.categories(actor),
      permissions: { create: actor.permissions.create, promote: actor.permissions.promote },
      limits: {
        maxInputChars: Math.min(platform.maxInputChars, 12_000),
        maxAudioBytes: platform.maxAudioBytes,
        maxAudioSeconds: platform.maxAudioSeconds,
      },
    };
  }

  // ---- capture ---------------------------------------------------------------------------------------------

  async transcribe(userId: string, workspaceId: string, audio: Buffer, language?: string | null) {
    const actor = await this.core.actor(userId, workspaceId);
    this.core.require(actor.permissions.create, 'Your role cannot create ideas.');
    const vocabulary = (await this.categories(actor))
      .map((c) => c.toLowerCase().replace(/_/g, ' '))
      .join(', ');
    const r = await this.ai.transcribe({
      actor: this.aiActor(actor),
      feature: IDEA_AI_FEATURES.voice,
      audio,
      language: language || null,
      vocabulary,
    });
    return {
      text: r.text,
      language: r.language,
      durationSeconds: r.durationSeconds,
      meta: this.publicMeta(r.meta),
    };
  }

  /** Rough thoughts → a structured idea draft. Nothing is saved; the person reviews it in the idea form. */
  async structure(
    userId: string,
    workspaceId: string,
    input: { text: string; outputLanguage?: string | null; regenerate?: boolean },
  ) {
    const actor = await this.core.actor(userId, workspaceId);
    this.core.require(actor.permissions.create, 'Your role cannot create ideas.');
    const categories = await this.categories(actor);
    const { data, meta } = await this.ai.structured({
      actor: this.aiActor(actor),
      feature: IDEA_AI_FEATURES.structure,
      operation: 'EXTRACT',
      template: STRUCTURE_TEMPLATE.key,
      inputText: input.text,
      variables: {
        text: input.text,
        categories: categories.join(', '),
        languageInstruction: languageInstruction(
          detectLanguage(input.text),
          input.outputLanguage || null,
        ),
      },
      schema: structuredIdeaSchema(categories),
      schemaName: 'structured_idea',
      temperature: input.regenerate ? 0.7 : 0.3,
      maxOutputTokens: 2500,
      cache: !input.regenerate,
    });
    const idea = withFigureReview(resolveStructuredIdea(data, categories), input.text);
    return { idea, description: composeIdeaDescription(idea), meta: this.publicMeta(meta) };
  }

  // ---- actions on an idea or a draft -----------------------------------------------------------------------

  private async subject(actor: IdeaActor, ideaId?: string | null, draft?: Draft | null) {
    if (ideaId) {
      const idea = await this.core.load(actor, ideaId);
      return {
        idea,
        text: ideaText({ ...idea, tags: parseTags(idea.tags) }),
        title: idea.title,
        description: idea.description,
      };
    }
    this.core.require(Boolean(draft?.title?.trim()), 'Give the idea a title first.');
    this.core.require(actor.permissions.create, 'Your role cannot create ideas.');
    return {
      idea: null,
      text: ideaText({
        title: draft!.title,
        description: draft!.description,
        category: draft!.category,
      }),
      title: draft!.title,
      description: draft!.description || null,
    };
  }

  async action(
    userId: string,
    workspaceId: string,
    input: {
      action: IdeaAiAction;
      ideaId?: string | null;
      draft?: Draft | null;
      note?: string | null;
      outputLanguage?: string | null;
      regenerate?: boolean;
    },
  ) {
    const actor = await this.core.actor(userId, workspaceId);
    const s = await this.subject(actor, input.ideaId, input.draft);
    const { data, meta } = await this.ai.structured({
      actor: this.aiActor(actor),
      feature: IDEA_AI_FEATURES.assist,
      operation:
        input.action === 'summarize'
          ? 'SUMMARIZE'
          : input.action === 'improve'
            ? 'REWRITE'
            : 'GENERATE',
      template: ASSIST_TEMPLATE.key,
      inputText: s.text,
      variables: {
        task: ACTION_TASKS[input.action],
        idea: s.text,
        note: clip(input.note || '', 500),
        languageInstruction: languageInstruction(
          detectLanguage(`${s.title}\n${s.description || ''}`),
          input.outputLanguage || null,
        ),
      },
      schema: actionSchema(input.action),
      schemaName: `idea_${input.action}`,
      temperature: input.action === 'alternatives' ? 0.8 : input.regenerate ? 0.7 : 0.3,
      maxOutputTokens: input.action === 'expand' || input.action === 'action_plan' ? 4000 : 2500,
      cache: !input.regenerate,
    });
    return {
      action: input.action,
      result: resolveAction(input.action, data),
      // Lets the screen warn when the idea changed while the result was being written
      source: s.idea ? { ideaId: s.idea.id, updatedAt: s.idea.updatedAt } : null,
      canApply: s.idea ? ideaCapabilities(actor, s.idea).edit : true,
      meta: this.publicMeta(meta),
    };
  }

  // ---- discussion ------------------------------------------------------------------------------------------

  async discussion(
    userId: string,
    workspaceId: string,
    ideaId: string,
    input: { outputLanguage?: string | null; regenerate?: boolean },
  ) {
    const actor = await this.core.actor(userId, workspaceId);
    const idea = await this.core.load(actor, ideaId);
    await this.ai.assertAvailable(this.aiActor(actor), IDEA_AI_FEATURES.discussion);
    const prisma = this.core.prisma;
    const [rows, reactions] = await Promise.all([
      prisma.ideaComment.findMany({
        where: { ideaId: idea.id, deletedAt: null },
        select: {
          id: true,
          kind: true,
          body: true,
          parentId: true,
          suggestionStatus: true,
          createdAt: true,
          authorId: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
      }),
      prisma.ideaReaction.findMany({
        where: { ideaId: idea.id, targetId: idea.id },
        select: { emoji: true },
      }),
    ]);
    const people = await prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.authorId))] } },
      select: { id: true, displayName: true },
    });
    const names = new Map(people.map((p) => [p.id, p.displayName || 'Member']));
    const items: DiscussionItem[] = rows.map((r) => ({
      id: r.id,
      kind: r.kind === 'SUGGESTION' ? 'SUGGESTION' : 'COMMENT',
      authorName: names.get(r.authorId) || 'Member',
      body: r.body,
      createdAt: r.createdAt,
      parentId: r.parentId,
      suggestionStatus: r.suggestionStatus,
    }));
    const digest = discussionDigest(items, idea.voteCount, reactions);
    if (!items.length) {
      // Nothing to summarise: no AI call, no cost
      return { counts: digest.counts, summary: null, insufficient: true, meta: null };
    }
    const text = ideaText({ ...idea, tags: parseTags(idea.tags) });
    const { data, meta } = await this.ai.structured({
      actor: this.aiActor(actor),
      feature: IDEA_AI_FEATURES.discussion,
      operation: 'SUMMARIZE',
      template: DISCUSSION_TEMPLATE.key,
      inputText: `${text}\n${digest.lines}`,
      variables: {
        idea: clip(text, 1500),
        counts: JSON.stringify(digest.counts),
        discussion: digest.lines,
        languageInstruction: languageInstruction(
          detectLanguage(digest.lines),
          input.outputLanguage || null,
        ),
      },
      schema: discussionSchema([...digest.keys.keys()]),
      schemaName: 'idea_discussion',
      temperature: input.regenerate ? 0.6 : 0.2,
      maxOutputTokens: 2500,
      cache: !input.regenerate,
    });
    return {
      counts: digest.counts,
      summary: resolveDiscussion(data, digest.keys),
      insufficient: items.length < 3,
      meta: this.publicMeta(meta),
    };
  }

  // ---- similar ideas ---------------------------------------------------------------------------------------

  async similar(
    userId: string,
    workspaceId: string,
    input: { ideaId?: string | null; draft?: Draft | null; explain?: boolean },
  ) {
    const actor = await this.core.actor(userId, workspaceId);
    const s = await this.subject(actor, input.ideaId, input.draft);
    // Only ideas this person can see are ever compared, so nothing hidden can leak through a match
    const pool = await this.core.prisma.workspaceIdea.findMany({
      where: { AND: [ideaVisibilityWhere(actor), ...(s.idea ? [{ id: { not: s.idea.id } }] : [])] },
      select: {
        id: true,
        title: true,
        description: true,
        visibility: true,
        voteCount: true,
        linkedTaskId: true,
        archivedAt: true,
        stage: { select: { name: true, kind: true } },
      },
      orderBy: { lastActivityAt: 'desc' },
      take: LIMITS.similarPool,
    });
    const ranked = rankSimilar({ title: s.title, description: s.description }, pool);
    const byId = new Map(pool.map((p) => [p.id, p]));
    let matches = ranked.map((r) => {
      const p = byId.get(r.id)!;
      return {
        id: p.id,
        title: p.title,
        visibility: p.visibility,
        stage: p.stage?.name || null,
        converted: Boolean(p.linkedTaskId),
        archived: Boolean(p.archivedAt),
        votes: p.voteCount,
        score: r.score,
        sharedTerms: r.shared,
        relation: null as (typeof SIMILAR_RELATIONS)[number] | null,
        reason: null as string | null,
      };
    });
    let meta: ReturnType<IdeaAiService['publicMeta']> | null = null;
    if (input.explain && matches.length) {
      const keys = new Map(matches.map((m, i) => [`I${i + 1}`, m.id]));
      const candidates = matches
        .map(
          (m, i) =>
            `[I${i + 1}] ${m.title}: ${clip(byId.get(m.id)!.description || '', 300).replace(/\s*\n\s*/g, ' ')}`,
        )
        .join('\n');
      const r = await this.ai.structured<{
        matches: Array<{ key: string; relation: string; reason: string }>;
      }>({
        actor: this.aiActor(actor),
        feature: IDEA_AI_FEATURES.similar,
        operation: 'EXTRACT',
        template: SIMILAR_TEMPLATE.key,
        inputText: `${s.text}\n${candidates}`,
        variables: { idea: clip(s.text, 2000), candidates },
        schema: similarSchema([...keys.keys()]),
        schemaName: 'similar_ideas',
        temperature: 0.1,
        maxOutputTokens: 1500,
      });
      meta = this.publicMeta(r.meta);
      const verdicts = new Map<string, { relation: string; reason: string }>();
      for (const m of r.data.matches || []) {
        const id = keys.get(m.key);
        if (id && !verdicts.has(id)) verdicts.set(id, m);
      }
      matches = matches
        .map((m) => {
          const v = verdicts.get(m.id);
          return v
            ? {
                ...m,
                relation: (SIMILAR_RELATIONS as readonly string[]).includes(v.relation)
                  ? (v.relation as (typeof SIMILAR_RELATIONS)[number])
                  : 'RELATED',
                reason: String(v.reason || '').slice(0, 300) || null,
              }
            : m;
        })
        // Ideas the AI found related come first, in its order of strength; the rest keep their score order
        .sort((a, b) => Number(Boolean(b.relation)) - Number(Boolean(a.relation)));
    }
    return { matches, explained: Boolean(input.explain && matches.length), meta };
  }

  // ---- conversion ------------------------------------------------------------------------------------------

  /** Opens the AI Task Creator with the idea as its instruction. Deterministic: no AI call here. */
  async taskPlan(userId: string, workspaceId: string, ideaId: string) {
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    if (idea.linkedTaskId) {
      throw new ConflictException({
        code: 'IDEA_ALREADY_CONVERTED',
        message: 'This idea is already a task.',
        taskId: idea.linkedTaskId,
      });
    }
    this.core.require(can.promote, 'You cannot turn this idea into tasks.');
    if (!approvalSatisfied(idea)) {
      throw new ConflictException({
        code: 'APPROVAL_REQUIRED',
        message: 'This idea needs approval before it can become tasks.',
      });
    }
    return {
      instruction: taskInstruction(idea),
      projectId: idea.projectId,
      departmentId: idea.departmentId,
      requiresShareConfirmation: idea.visibility === 'PRIVATE',
    };
  }

  linkTasks(
    userId: string,
    workspaceId: string,
    ideaId: string,
    taskIds: string[],
    confirmShare?: boolean,
  ) {
    return this.conversion.linkCreatedTasks(userId, workspaceId, ideaId, taskIds, confirmShare);
  }

  async proposal(
    userId: string,
    workspaceId: string,
    ideaId: string,
    input: { note?: string | null; outputLanguage?: string | null; regenerate?: boolean },
  ) {
    const actor = await this.core.actor(userId, workspaceId);
    const idea = await this.core.load(actor, ideaId);
    const departments = await this.core.prisma.department.findMany({
      where: { workspaceId, deletedAt: null, status: 'ACTIVE' },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 60,
    });
    const keys = new Map(departments.map((d, i) => [`D${i + 1}`, d]));
    const text = ideaText({ ...idea, tags: parseTags(idea.tags) });
    const { data, meta } = await this.ai.structured({
      actor: this.aiActor(actor),
      feature: IDEA_AI_FEATURES.proposal,
      operation: 'GENERATE',
      template: PROPOSAL_TEMPLATE.key,
      inputText: text,
      variables: {
        idea: text,
        departments: [...keys.entries()].map(([k, d]) => `${k}: ${d.name}`).join('; ') || '(none)',
        note: clip(input.note || '', 500),
        languageInstruction: languageInstruction(
          detectLanguage(`${idea.title}\n${idea.description || ''}`),
          input.outputLanguage || null,
        ),
      },
      schema: proposalSchema([...keys.keys()]),
      schemaName: 'project_proposal',
      temperature: input.regenerate ? 0.7 : 0.3,
      maxOutputTokens: 3500,
      cache: !input.regenerate,
    });
    const proposal = resolveProposal(data, keys);
    const canCreateProject = await this.authz.can(userId, PermissionKey.PROJECT_CREATE, {
      workspaceId,
    });
    return {
      proposal,
      description: composeProposalDescription(proposal, idea.title),
      canCreateProject,
      meta: this.publicMeta(meta),
    };
  }
}
