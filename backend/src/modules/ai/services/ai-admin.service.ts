import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/audit.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PlatformActor, PlatformAuditService } from '../../saas/core/platform-audit.service';
import {
  AiModelKind,
  AiPlatformConfig,
  AiWorkspaceConfig,
  BUILTIN_FEATURES,
  nanosToUsd,
  AI_FEATURE_GROUPS,
  featureKind,
  featureMatches,
} from '../core/ai.constants';
import { AiException, ProviderError } from '../core/ai-errors';
import { REWRITE_MODES, SUMMARY_LENGTHS } from '../prompts/prompt-templates';
import { OpenRouterClient } from '../openrouter/openrouter.client';
import { AiCacheService } from './ai-cache.service';
import { AiCatalogService } from './ai-catalog.service';
import { AiLedgerService } from './ai-ledger.service';
import { strictestLimit } from './ai-engine.service';
import { AiPromptsService } from './ai-prompts.service';
import {
  AiSettingsService,
  normalizePlatformConfig,
  normalizeWorkspaceConfig,
} from './ai-settings.service';

/** The keys of an object whose value is not undefined. */
export function definedOnly<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

export interface RequestActor {
  userId: string;
  ip?: string | null;
  userAgent?: string | null;
}

/** Workspace and platform administration of the AI Engine: settings, keys, models, usage, prompts. */
@Injectable()
export class AiAdminService {
  constructor(
    private readonly settings: AiSettingsService,
    private readonly catalog: AiCatalogService,
    private readonly ledger: AiLedgerService,
    private readonly prompts: AiPromptsService,
    private readonly cache: AiCacheService,
    private readonly client: OpenRouterClient,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  // ==== workspace ==============================================================================================

  async workspaceOverview(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, 'workspace.read', { workspaceId });
    const [canUse, canRead, canManage] = await Promise.all([
      this.authz.can(userId, 'ai.use', { workspaceId }),
      this.authz.can(userId, 'ai.read', { workspaceId }),
      this.authz.can(userId, 'ai.manage', { workspaceId }),
    ]);
    const platform = await this.settings.platformConfig();
    const config = await this.settings.workspaceConfig(workspaceId);
    const keys = await this.settings.workspaceKeyStatus(workspaceId);
    const budget = config.monthlyBudgetUsd ?? platform.defaultWorkspaceMonthlyBudgetUsd;
    const spent = canRead || canManage ? await this.ledger.monthToDate({ workspaceId }) : null;
    return {
      available:
        platform.enabled &&
        config.enabled &&
        (keys.platform.configured || keys.workspace.configured),
      platformEnabled: platform.enabled,
      rights: { canUse, canRead, canManage },
      config: canManage || canRead ? config : { enabled: config.enabled },
      keys: canManage
        ? keys
        : {
            platform: { configured: keys.platform.configured },
            workspace: { configured: keys.workspace.configured },
          },
      allowWorkspaceKeys: platform.allowWorkspaceKeys,
      defaults: {
        textModel: platform.defaultTextModel,
        textFallbacks: platform.textFallbackModels,
        transcriptionModel: platform.defaultTranscriptionModel,
        transcriptionFallbacks: platform.transcriptionFallbackModels,
      },
      budget:
        spent === null
          ? null
          : {
              monthlyBudgetUsd: budget,
              spentThisMonthUsd: spent,
              remainingUsd: budget === null ? null : Math.max(0, budget - spent),
            },
      features: Object.keys(BUILTIN_FEATURES),
      featureGroups: featureStates(platform, config),
      rewriteModes: Object.keys(REWRITE_MODES),
      summaryLengths: Object.keys(SUMMARY_LENGTHS),
      limits: {
        maxInputChars: platform.maxInputChars,
        maxAudioBytes: platform.maxAudioBytes,
        maxAudioSeconds: platform.maxAudioSeconds,
      },
    };
  }

  async updateWorkspaceSettings(
    actor: RequestActor,
    workspaceId: string,
    patch: Partial<AiWorkspaceConfig>,
    asPlatform = false,
  ) {
    if (!asPlatform) await this.authz.assertPermission(actor.userId, 'ai.manage', { workspaceId });
    const previous = await this.settings.workspaceConfig(workspaceId);
    // Unset DTO fields must not reset stored values (e.g. DEVICE_ONLY voice back to CLOUD)
    patch = definedOnly(patch);
    const next = normalizeWorkspaceConfig({
      ...previous,
      ...patch,
      featureModels: patch.featureModels ?? previous.featureModels,
    });
    const platform = await this.settings.platformConfig();
    const issues: Array<{ field: string; message: string }> = [];
    const check = async (field: string, model: string | null | undefined, kind: AiModelKind) => {
      if (!model) return;
      const allowed =
        kind === 'TEXT' ? platform.allowedTextModels : platform.allowedTranscriptionModels;
      if (allowed.length && !allowed.includes(model))
        issues.push({
          field,
          message: `${model} is not on the platform's list of allowed models.`,
        });
      else if (!this.catalog.isUsable(await this.catalog.get(model), kind))
        issues.push({
          field,
          message: `${model} is not an available ${kind === 'TEXT' ? 'text' : 'speech-to-text'} model.`,
        });
    };
    await check('textModel', next.textModel, 'TEXT');
    await check('transcriptionModel', next.transcriptionModel, 'TRANSCRIPTION');
    for (const [feature, choice] of Object.entries(next.featureModels)) {
      const kind: AiModelKind = featureKind(feature);
      await check(`featureModels.${feature}.model`, choice.model, kind);
      for (const f of choice.fallbacks || [])
        await check(`featureModels.${feature}.fallbacks`, f, kind);
    }
    if (issues.length)
      throw new BadRequestException({
        code: 'AI_SETTINGS_INVALID',
        message: issues[0].message,
        fieldIssues: issues,
      });
    await this.settings.saveWorkspaceConfig(workspaceId, next, actor.userId);
    if (!next.cacheEnabled && previous.cacheEnabled) await this.cache.clearWorkspace(workspaceId);
    await this.audit.logEvent({
      userId: actor.userId,
      workspaceId,
      action: 'AI_SETTINGS_UPDATED',
      resourceType: 'AI_SETTINGS',
      resourceId: workspaceId,
      previousValues: previous as unknown as Record<string, unknown>,
      newValues: next as unknown as Record<string, unknown>,
      ipAddress: actor.ip || undefined,
      userAgent: actor.userAgent || undefined,
    });
    return next;
  }

  async setWorkspaceKey(
    actor: RequestActor,
    workspaceId: string,
    apiKey: string,
    asPlatform = false,
  ) {
    if (!asPlatform) await this.authz.assertPermission(actor.userId, 'ai.manage', { workspaceId });
    const platform = await this.settings.platformConfig();
    if (!platform.allowWorkspaceKeys) {
      throw new ForbiddenException({
        code: 'AI_WORKSPACE_KEYS_DISABLED',
        message: 'The platform does not allow workspaces to use their own OpenRouter key.',
      });
    }
    const info = await this.verifyKey(apiKey);
    await this.settings.setWorkspaceKey(workspaceId, apiKey, actor.userId);
    await this.settings.markWorkspaceKeyVerified(workspaceId);
    await this.audit.logEvent({
      userId: actor.userId,
      workspaceId,
      action: 'AI_KEY_UPDATED',
      resourceType: 'AI_SETTINGS',
      resourceId: workspaceId,
      metadata: { keyHint: `…${apiKey.slice(-4)}` },
      ipAddress: actor.ip || undefined,
      userAgent: actor.userAgent || undefined,
    });
    return { saved: true, key: info, status: await this.settings.workspaceKeyStatus(workspaceId) };
  }

  async removeWorkspaceKey(actor: RequestActor, workspaceId: string, asPlatform = false) {
    if (!asPlatform) await this.authz.assertPermission(actor.userId, 'ai.manage', { workspaceId });
    await this.settings.setWorkspaceKey(workspaceId, null, actor.userId);
    await this.audit.logEvent({
      userId: actor.userId,
      workspaceId,
      action: 'AI_KEY_REMOVED',
      resourceType: 'AI_SETTINGS',
      resourceId: workspaceId,
      ipAddress: actor.ip || undefined,
    });
    return { removed: true };
  }

  async testWorkspaceKey(userId: string, workspaceId: string, asPlatform = false) {
    if (!asPlatform) await this.authz.assertPermission(userId, 'ai.manage', { workspaceId });
    const key = await this.settings.workspaceKey(workspaceId);
    if (!key)
      throw new BadRequestException({
        code: 'AI_NO_KEY',
        message: 'This workspace has no OpenRouter key saved.',
      });
    const info = await this.verifyKey(key);
    await this.settings.markWorkspaceKeyVerified(workspaceId);
    return { ok: true, key: info };
  }

  /** Models members of this workspace may pick, with current prices. */
  async workspaceModels(userId: string, workspaceId: string, kind?: AiModelKind, search?: string) {
    await this.authz.assertPermission(userId, 'ai.use', { workspaceId });
    const platform = await this.settings.platformConfig();
    await this.catalog.ensureLoaded();
    const views = await this.catalog.list({ kind, search });
    return views.filter((v) => {
      const allowed =
        v.kind === 'TEXT' ? platform.allowedTextModels : platform.allowedTranscriptionModels;
      return !allowed.length || allowed.includes(v.id);
    });
  }

  async workspaceUsage(userId: string, workspaceId: string, days: number) {
    const canRead = await this.authz.can(userId, 'ai.read', { workspaceId });
    if (!canRead) {
      // Members see their own usage only
      await this.authz.assertPermission(userId, 'ai.use', { workspaceId });
      return { scope: 'MINE', ...(await this.ledger.usage({ workspaceId, userId, days })) };
    }
    const platform = await this.settings.platformConfig();
    const config = await this.settings.workspaceConfig(workspaceId);
    const budget = config.monthlyBudgetUsd ?? platform.defaultWorkspaceMonthlyBudgetUsd;
    const spent = await this.ledger.monthToDate({ workspaceId });
    return {
      scope: 'WORKSPACE',
      budget: {
        monthlyBudgetUsd: budget,
        spentThisMonthUsd: spent,
        remainingUsd: budget === null ? null : Math.max(0, budget - spent),
      },
      ...(await this.ledger.usage({ workspaceId, days })),
    };
  }

  async workspaceRequests(
    userId: string,
    workspaceId: string,
    q: {
      status?: string;
      feature?: string;
      model?: string;
      page?: number;
      pageSize?: number;
      mine?: boolean;
    },
  ) {
    const canRead = await this.authz.can(userId, 'ai.read', { workspaceId });
    if (!canRead) await this.authz.assertPermission(userId, 'ai.use', { workspaceId });
    return this.ledger.listRequests({
      workspaceId,
      userId: !canRead || q.mine ? userId : undefined,
      status: q.status,
      feature: q.feature,
      model: q.model,
      page: Math.max(1, Number(q.page) || 1),
      pageSize: Math.min(100, Math.max(1, Number(q.pageSize) || 25)),
    });
  }

  // ==== platform ===============================================================================================

  async platformOverview(days: number) {
    const [config, row, keyStatus, usage, platformSpent, allSpent] = await Promise.all([
      this.settings.platformConfig(),
      this.settings.platformRow(),
      this.settings.keyStatus(),
      this.ledger.usage({ days }),
      this.ledger.monthToDate({ keySource: 'PLATFORM' }),
      this.ledger.monthToDate({}),
    ]);
    const counts = await this.settings.prisma.aiModel.groupBy({
      by: ['kind', 'isAvailable'],
      _count: { _all: true },
    });
    const topWorkspaces = await this.settings.prisma.$queryRaw<
      Array<{
        workspaceId: string;
        workspaceName: string | null;
        requests: number;
        cost_nanos: bigint;
      }>
    >`
      SELECT r.workspace_id AS "workspaceId", w.name AS "workspaceName", COUNT(*)::int AS requests, COALESCE(SUM(r.cost_nanos), 0)::bigint AS cost_nanos
      FROM ai_requests r LEFT JOIN workspaces w ON w.id = r.workspace_id
      WHERE r.created_at >= ${new Date(Date.now() - days * 86_400_000)} AND r.workspace_id IS NOT NULL
      GROUP BY 1, 2 ORDER BY 4 DESC, 3 DESC LIMIT 10`;
    return {
      enabled: config.enabled,
      keys: keyStatus,
      catalog: {
        refreshedAt: row.catalogRefreshedAt,
        error: row.catalogError,
        text: counts
          .filter((c) => c.kind === 'TEXT' && c.isAvailable)
          .reduce((s, c) => s + c._count._all, 0),
        transcription: counts
          .filter((c) => c.kind === 'TRANSCRIPTION' && c.isAvailable)
          .reduce((s, c) => s + c._count._all, 0),
        unavailable: counts.filter((c) => !c.isAvailable).reduce((s, c) => s + c._count._all, 0),
      },
      budget: {
        platformMonthlyBudgetUsd: config.platformMonthlyBudgetUsd,
        platformKeySpentThisMonthUsd: platformSpent,
        allKeysSpentThisMonthUsd: allSpent,
      },
      usage,
      topWorkspaces: topWorkspaces.map((t) => ({
        workspaceId: t.workspaceId,
        workspaceName: t.workspaceName,
        requests: t.requests,
        costUsd: nanosToUsd(t.cost_nanos),
      })),
    };
  }

  async platformSettings() {
    return { config: await this.settings.platformConfig(), keys: await this.settings.keyStatus() };
  }

  async updatePlatformSettings(
    actor: PlatformActor,
    patch: Partial<AiPlatformConfig>,
    reason: string,
  ) {
    const previous = await this.settings.platformConfig();
    // DTO instances carry every declared field (ES2022 class fields), unset ones as undefined: drop those so a
    // partial update changes only what was sent instead of resetting the rest to defaults
    patch = definedOnly(patch);
    const next = normalizePlatformConfig({
      ...previous,
      ...patch,
      provider: { ...previous.provider, ...definedOnly(patch.provider || {}) },
      featureModels: patch.featureModels ?? previous.featureModels,
    });
    // Every model named in platform settings must exist in the live catalog with the right kind
    const catalog = await this.catalog.all();
    if (catalog.length) {
      const issues: Array<{ field: string; message: string }> = [];
      const need = (field: string, ids: string[], kind: AiModelKind) => {
        for (const id of ids) {
          const row = catalog.find((m) => m.id === id);
          if (!this.catalog.isUsable(row, kind))
            issues.push({
              field,
              message: `${id} is not an available ${kind === 'TEXT' ? 'text' : 'speech-to-text'} model on OpenRouter.`,
            });
        }
      };
      // Only models the administrator is adding are checked: a default that OpenRouter later retired must not
      // block unrelated changes (the engine skips unavailable models at run time)
      const added = (ids: string[], before: string[]) => ids.filter((m) => !before.includes(m));
      need('defaultTextModel', added([next.defaultTextModel], [previous.defaultTextModel]), 'TEXT');
      need(
        'textFallbackModels',
        added(next.textFallbackModels, previous.textFallbackModels),
        'TEXT',
      );
      need(
        'defaultTranscriptionModel',
        added([next.defaultTranscriptionModel], [previous.defaultTranscriptionModel]),
        'TRANSCRIPTION',
      );
      need(
        'transcriptionFallbackModels',
        added(next.transcriptionFallbackModels, previous.transcriptionFallbackModels),
        'TRANSCRIPTION',
      );
      need('allowedTextModels', added(next.allowedTextModels, previous.allowedTextModels), 'TEXT');
      need(
        'allowedTranscriptionModels',
        added(next.allowedTranscriptionModels, previous.allowedTranscriptionModels),
        'TRANSCRIPTION',
      );
      for (const [feature, c] of Object.entries(next.featureModels)) {
        const before = previous.featureModels[feature];
        need(
          `featureModels.${feature}`,
          added(
            [c.model, ...(c.fallbacks || [])],
            before ? [before.model, ...(before.fallbacks || [])] : [],
          ),
          featureKind(feature),
        );
      }
      if (issues.length)
        throw new BadRequestException({
          code: 'AI_SETTINGS_INVALID',
          message: issues[0].message,
          fieldIssues: issues,
        });
    }
    await this.settings.savePlatformConfig(next, actor.userId);
    await this.platformAudit.log(actor, {
      action: 'AI_SETTINGS_UPDATED',
      targetType: 'AI_PLATFORM',
      targetId: 'platform',
      previous,
      updated: next,
      reason,
    });
    return next;
  }

  async setPlatformKey(actor: PlatformActor, apiKey: string, reason: string) {
    const info = await this.verifyKey(apiKey);
    await this.settings.setPlatformKey(apiKey, actor.userId);
    await this.settings.markPlatformKeyVerified();
    await this.platformAudit.log(actor, {
      action: 'AI_PLATFORM_KEY_UPDATED',
      targetType: 'AI_PLATFORM',
      targetId: 'platform',
      updated: { keyHint: `…${apiKey.slice(-4)}` },
      reason,
    });
    // The catalog can now be read with the key
    this.catalog.refresh().catch(() => undefined);
    return { saved: true, key: info, status: await this.settings.keyStatus() };
  }

  async removePlatformKey(actor: PlatformActor, reason: string) {
    await this.settings.setPlatformKey(null, actor.userId);
    await this.platformAudit.log(actor, {
      action: 'AI_PLATFORM_KEY_REMOVED',
      targetType: 'AI_PLATFORM',
      targetId: 'platform',
      reason,
    });
    return { removed: true, status: await this.settings.keyStatus() };
  }

  async testPlatformKey() {
    const key = await this.settings.platformKey();
    if (!key)
      throw new BadRequestException({
        code: 'AI_NO_KEY',
        message: 'No OpenRouter key is configured for the platform.',
      });
    const info = await this.verifyKey(key.apiKey);
    if (key.origin === 'DATABASE') await this.settings.markPlatformKeyVerified();
    return { ok: true, origin: key.origin, key: info };
  }

  async refreshCatalog(actor: PlatformActor) {
    const counts = await this.catalog.refresh();
    await this.platformAudit.log(actor, {
      action: 'AI_CATALOG_REFRESHED',
      targetType: 'AI_PLATFORM',
      targetId: 'platform',
      updated: counts,
    });
    return counts;
  }

  async platformModels(q: { kind?: AiModelKind; search?: string; includeUnavailable?: boolean }) {
    return this.catalog.list({
      kind: q.kind,
      search: q.search,
      availableOnly: !q.includeUnavailable,
    });
  }

  async platformRequests(q: {
    workspaceId?: string;
    status?: string;
    feature?: string;
    model?: string;
    page?: number;
    pageSize?: number;
  }) {
    return this.ledger.listRequests({
      workspaceId: q.workspaceId,
      status: q.status,
      feature: q.feature,
      model: q.model,
      page: Math.max(1, Number(q.page) || 1),
      pageSize: Math.min(100, Math.max(1, Number(q.pageSize) || 25)),
    });
  }

  listPrompts() {
    return this.prompts.list();
  }

  async createPromptVersion(
    actor: PlatformActor,
    key: string,
    body: { system: string; user: string; notes?: string | null },
    reason: string,
  ) {
    const row = await this.prompts.createVersion(key, body, actor.userId);
    await this.platformAudit.log(actor, {
      action: 'AI_PROMPT_VERSION_CREATED',
      targetType: 'AI_PROMPT',
      targetId: `${key}@${row.version}`,
      updated: { key, version: row.version },
      reason,
    });
    return row;
  }

  async activatePromptVersion(actor: PlatformActor, key: string, version: number, reason: string) {
    const res = await this.prompts.activate(key, version);
    await this.platformAudit.log(actor, {
      action: 'AI_PROMPT_VERSION_ACTIVATED',
      targetType: 'AI_PROMPT',
      targetId: `${key}@${version}`,
      previous: { version: res.previousVersion },
      updated: { version },
      reason,
    });
    return res;
  }

  async reconcile() {
    const [costs, pruned] = await Promise.all([this.ledger.reconcile(), this.cache.prune()]);
    return { ...costs, cacheEntriesPruned: pruned };
  }

  private async verifyKey(apiKey: string) {
    try {
      return await this.client.keyInfo(apiKey);
    } catch (err) {
      if (err instanceof ProviderError) {
        if (err.code === 'AI_KEY_INVALID')
          throw new AiException(
            'AI_KEY_INVALID',
            'OpenRouter rejected this key. Check that it was copied completely.',
          );
        throw new AiException(err.code, `The key could not be checked: ${err.message}`);
      }
      throw err;
    }
  }
}

/** Every switchable feature with whether it runs here and the daily limit that applies to one member. */
export function featureStates(
  platform: Pick<AiPlatformConfig, 'disabledFeatures' | 'featureDailyLimits'>,
  workspace: Pick<AiWorkspaceConfig, 'disabledFeatures' | 'featureDailyLimits'>,
) {
  return Object.entries(AI_FEATURE_GROUPS).map(([key, group]) => ({
    key,
    label: group.label,
    offByPlatform: platform.disabledFeatures.some((r) => featureMatches(r, key)),
    offByWorkspace: workspace.disabledFeatures.some((r) => featureMatches(r, key)),
    dailyLimit: strictestLimit(platform, workspace, key)?.limit ?? null,
    features: Object.entries(group.features).map(([feature, label]) => ({
      key: feature,
      label,
      offByPlatform: platform.disabledFeatures.some((r) => featureMatches(r, feature)),
      offByWorkspace: workspace.disabledFeatures.some((r) => featureMatches(r, feature)),
      dailyLimit: strictestLimit(platform, workspace, feature)?.limit ?? null,
    })),
  }));
}
