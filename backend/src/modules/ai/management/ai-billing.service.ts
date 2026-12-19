import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PlatformActor, PlatformAuditService } from '../../saas/core/platform-audit.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { featureMatches, NANOS_PER_USD } from '../core/ai.constants';
import { rateScaledNanosToMinorCeil, usdNanosToCentsCeil } from '../../saas/commerce/money';
import { redactInternals } from '../core/redact-internals.interceptor';
import { AiAdminService } from '../services/ai-admin.service';
import { AiSettingsService } from '../services/ai-settings.service';
import { AiAlertsService } from './ai-alerts.service';
import { AiAnalyticsService, toCsv, UsageFilter } from './ai-analytics.service';
import { AiControlAdminService } from './ai-control-admin.service';
import { AiControlHooksService } from './ai-control-hooks.service';
import { AiControlStore } from './ai-control-store.service';
import { AiCreditsService } from './ai-credits.service';
import {
  decideFeature,
  describeScope,
  featureCatalog,
  nanosToUsdNumber,
  usdToNanosExact,
} from './control.core';

type Tx = Prisma.TransactionClient;

/** Marker inside invoice lines so AI invoices can be listed among a workspace's invoices. */
const AI_SOURCE = 'AI';

export const MODE_LABEL: Record<string, string> = {
  CREDITS: 'Prepaid AI credits',
  USAGE: 'Usage-based (billed monthly)',
  BUDGET: 'Included in your subscription',
  FREE: 'Free',
};

const fmtMoney = (minor: number, currency: string) => `${currency} ${(minor / 100).toFixed(2)}`;
const fmtUsd = (usd: number) => `$${usd.toFixed(usd < 1 ? 4 : 2)}`;

/**
 * AI billing that sits on the credit ledger: workspace requests for credits or higher limits and their approval,
 * AI invoices in the workspace's normal invoice series (downloadable from Billing), usage invoices for postpaid
 * workspaces, the read-only workspace view (customer charges only, never provider costs) and Super Admin's
 * per-workspace management.
 */
@Injectable()
export class AiBillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly store: AiControlStore,
    private readonly credits: AiCreditsService,
    private readonly alerts: AiAlertsService,
    private readonly admin: AiControlAdminService,
    private readonly analytics: AiAnalyticsService,
    private readonly hooks: AiControlHooksService,
    private readonly settings: AiSettingsService,
    private readonly engineAdmin: AiAdminService,
    private readonly platformSettings: PlatformSettingsService,
    private readonly platformAudit: PlatformAuditService,
    private readonly authz: AuthorizationService,
  ) {}

  // ==== workspace access =====================================================================================

  /**
   * Owners and admins (`ai.manage`) or anyone allowed to see billing (`billing.view`).
   * Personal workspace owners see and request AI credits for their own personal workspace
   * without requiring organizational billing permissions.
   */
  async access(userId: string, workspaceId: string) {
    const ws = await this.prisma.workspace
      ?.findUnique?.({
        where: { id: workspaceId },
        select: { id: true, type: true, ownerId: true },
      })
      .catch(() => null);

    if ((ws?.type || '').toUpperCase() === 'PERSONAL') {
      if (ws?.ownerId !== userId) {
        throw new ForbiddenException({
          code: 'AI_FORBIDDEN',
          message: 'Only the personal workspace owner can view AI usage and credits.',
        });
      }
      return { canRequest: true, canDownloadInvoices: false };
    }

    await this.authz.assertPermission(userId, 'workspace.read', { workspaceId });
    const [aiManage, billView, billManage, aiRequest, invoices] = await Promise.all([
      this.authz.can(userId, 'ai.manage', { workspaceId }),
      this.authz.can(userId, 'billing.view', { workspaceId }),
      this.authz.can(userId, 'billing.manage', { workspaceId }),
      this.authz.can(userId, 'billing.ai.request', { workspaceId }),
      this.authz.can(userId, 'billing.invoices.download', { workspaceId }),
    ]);
    if (!aiManage && !billView && !billManage)
      throw new ForbiddenException({
        code: 'AI_FORBIDDEN',
        message: 'Only workspace owners and admins can see AI usage and billing.',
      });
    // billing.view alone reads; requesting credits and downloading invoices need their own permission.
    return { canRequest: aiManage || billManage || aiRequest, canDownloadInvoices: billManage || invoices };
  }

  // ==== workspace: read-only view ============================================================================

  /**
   * Computes sanitized credential ownership (PLATFORM, WORKSPACE, DISABLED or UNAVAILABLE) and whether
   * platform-funded fallback is allowed. Never exposes platform keys, platform hints or provider costs.
   */
  private async credentialGovernance(workspaceId: string) {
    const [platform, wsConfig, platformCreds, wsCreds] = await Promise.all([
      this.settings.platformConfig(),
      this.settings.workspaceConfig(workspaceId),
      this.settings.platformCredentialStatus(),
      this.settings.workspaceCredentialStatus(workspaceId),
    ]);
    const providers = (['OPENROUTER', 'GROQ'] as const).map((p) => {
      const label = p === 'GROQ' ? 'Groq' : 'OpenRouter';
      const pfEnabled = platform.providers[p].enabled;
      const pfCred = platformCreds.find((c) => c.provider === p);
      const wsCred = wsCreds.find((c) => c.provider === p);
      const wsUsable = Boolean(
        platform.allowWorkspaceKeys && wsCred?.configured && !wsCred.disabledAt,
      );
      const pfUsable = Boolean(pfCred?.configured && !pfCred.disabledAt && !wsConfig.requireOwnKey);
      const effectiveOwnership: 'PLATFORM' | 'WORKSPACE' | 'DISABLED' | 'UNAVAILABLE' =
        !platform.enabled || !wsConfig.enabled || !pfEnabled || (wsCred?.configured && Boolean(wsCred.disabledAt) && wsConfig.requireOwnKey)
          ? 'DISABLED'
          : wsUsable
            ? 'WORKSPACE'
            : pfUsable
              ? 'PLATFORM'
              : 'UNAVAILABLE';
      return {
        provider: p,
        label,
        providerEnabled: pfEnabled,
        effectiveOwnership,
        workspaceKeyConfigured: Boolean(wsCred?.configured),
        workspaceKeyDisabled: Boolean(wsCred?.disabledAt),
      };
    });
    const activeProviders = providers.filter((p) =>
      wsConfig.providerPreference === 'AUTO' || !platform.allowWorkspaceProviderChoice
        ? p.providerEnabled
        : p.provider === wsConfig.providerPreference,
    );
    const hasWs = activeProviders.some((p) => p.effectiveOwnership === 'WORKSPACE');
    const hasPf = activeProviders.some((p) => p.effectiveOwnership === 'PLATFORM');
    const overall: 'PLATFORM' | 'WORKSPACE' | 'DISABLED' | 'UNAVAILABLE' =
      !platform.enabled || !wsConfig.enabled
        ? 'DISABLED'
        : hasWs
          ? 'WORKSPACE'
          : hasPf
            ? 'PLATFORM'
            : activeProviders.every((p) => p.effectiveOwnership === 'DISABLED')
              ? 'DISABLED'
              : 'UNAVAILABLE';
    return {
      effectiveOwnership: overall,
      // A workspace using its own BYOK key or marked requireOwnKey never silently falls back to platform funds
      platformFallbackAllowed: !wsConfig.requireOwnKey && !hasWs && hasPf,
      byokAllowed: platform.allowWorkspaceKeys,
      requireOwnKey: wsConfig.requireOwnKey,
      voiceProcessing: wsConfig.voiceProcessing,
      providerPreference: platform.allowWorkspaceProviderChoice
        ? wsConfig.providerPreference
        : platform.routingStrategy,
      providers,
    };
  }

  /** Allowance, credits, limits with what is left, next reset, features and month-to-date charges. */
  async workspaceOverview(userId: string, workspaceId: string) {
    const rights = await this.access(userId, workspaceId);
    const [summary, limits, features, month, pending, credentialGovernance] = await Promise.all([
      this.credits.summary(workspaceId),
      this.admin.limitStatus(workspaceId, null),
      this.features(workspaceId),
      this.analytics.totals({
        workspaceId,
        from: new Date(
          Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1),
        ).toISOString(),
        to: new Date().toISOString(),
      }),
      this.prisma.aiBillingRequest.count({ where: { workspaceId, status: 'PENDING' } }),
      this.credentialGovernance(workspaceId),
    ]);
    const plan = await this.prisma.workspaceSubscription.findUnique({
      where: { workspaceId },
      select: { planName: true, planCode: true },
    });
    const allowance = summary.planCode
      ? await this.prisma.aiPlanAllowance.findUnique({ where: { planCode: summary.planCode } })
      : null;
    const audio = limits.filter((l) => l.metric === 'AUDIO_MINUTES');
    const requests = limits.filter((l) => l.metric === 'REQUESTS');
    const resets = limits.map((l) => new Date(l.resetsAt).getTime()).filter(Number.isFinite);
    return {
      rights,
      plan: plan ? { code: plan.planCode, name: plan.planName } : null,
      billing: {
        mode: summary.mode,
        modeLabel: MODE_LABEL[summary.mode] || summary.mode,
        unlimited: summary.unlimited,
        monthlyIncludedUsd: summary.monthlyIncludedUsd,
        trialUsd: allowance ? nanosToUsdNumber(allowance.trialNanos) : 0,
        trialExpiresAt: summary.trialExpiresAt,
      },
      credits: {
        balanceUsd: summary.balanceUsd,
        balanceInr: summary.balanceInr,
        includedUsd: summary.buckets.includedUsd,
        trialUsd: summary.buckets.trialUsd,
        purchasedUsd: summary.buckets.purchasedUsd,
        lowBalanceUsd: summary.lowBalanceUsd,
      },
      thisMonth: {
        requests: month.requests,
        succeeded: month.succeeded,
        failed: month.failed,
        inputTokens: month.promptTokens,
        outputTokens: month.completionTokens,
        audioMinutes: month.audioMinutes,
        chargedUsd: month.chargedUsd,
        chargedInr: month.chargedInr,
      },
      limits: limits.map((l) => ({
        id: l.id,
        name: l.name,
        metric: l.metric,
        period: l.period,
        featureRule: l.featureRule,
        enforcement: l.enforcement,
        limit: l.limitValue,
        used: l.used,
        remaining: l.remaining,
        percent: l.percent,
        resetsAt: l.resetsAt,
      })),
      requestsRemaining: requests.length ? Math.min(...requests.map((l) => l.remaining)) : null,
      voice: audio.length
        ? {
            usedMinutes: Math.max(...audio.map((l) => l.used)),
            remainingMinutes: Math.min(...audio.map((l) => l.remaining)),
          }
        : { usedMinutes: month.audioMinutes, remainingMinutes: null },
      nextResetAt: resets.length ? new Date(Math.min(...resets)) : null,
      features,
      pendingRequests: pending,
      usdInrRate: summary.usdInrRate,
      credentialGovernance,
    };
  }

  /** Each AI feature with whether this workspace can use it and, if not, why (no rule internals). */
  async features(workspaceId: string) {
    const platform = await this.settings.platformConfig();
    const ws = await this.settings.workspaceConfig(workspaceId);
    const subject = { ...(await this.hooks.subject(workspaceId, '__workspace__')), roleKey: null };
    const [platformRules, wsRules] = await Promise.all([
      this.store.platformRules(),
      this.store.workspaceRules(workspaceId),
    ]);
    const planAllowed =
      platform.allowedPlanCodes.length === 0 ||
      (subject.planCode ? platform.allowedPlanCodes.includes(subject.planCode) : false);
    const off = (list: string[], key: string) => list.some((r) => featureMatches(r, key));
    // Cross-group switches repeat features listed in their own groups; the workspace sees each feature once
    return featureCatalog()
      .filter((g) => !g.crossGroup)
      .map((g) => ({
        key: g.key,
        label: g.label,
        features: g.features.map((f) => {
          const d = decideFeature(platformRules, wsRules, subject, f.key);
          const reason = !platform.enabled
            ? 'AI is switched off on the platform.'
            : !ws.enabled
              ? 'AI is switched off for this workspace.'
              : !planAllowed
                ? 'Not included in your plan.'
                : off(platform.disabledFeatures, f.key) || off(ws.disabledFeatures, f.key)
                  ? 'Not available for this workspace.'
                  : !d.allowed
                    ? `Not available for ${d.rule ? describeScope(d.rule) : 'this workspace'}.`
                    : null;
          return { key: f.key, label: f.label, available: reason === null, reason };
        }),
      }));
  }

  async workspaceUsage(userId: string, workspaceId: string, f: UsageFilter) {
    await this.access(userId, workspaceId);
    const filter = { ...f, workspaceId };
    const [totals, byFeature, byMember, byDay] = await Promise.all([
      this.analytics.totals(filter),
      this.analytics.breakdown(filter, 'feature', 100),
      this.analytics.breakdown(filter, 'member', 200),
      this.analytics.breakdown(filter, 'day', 400),
    ]);
    return redactInternals({ totals, byFeature, byMember, byDay });
  }

  async workspaceActivity(
    userId: string,
    workspaceId: string,
    f: UsageFilter & { page?: number; limit?: number },
  ) {
    await this.access(userId, workspaceId);
    const r = await this.analytics.requests({ ...f, workspaceId });
    return {
      items: r.items.map((i) => ({
        id: i.id,
        createdAt: i.createdAt,
        userName: i.userName,
        feature: i.feature,
        operation: i.operation,
        status: i.status,
        errorCode: i.errorCode,
        inputTokens: i.promptTokens,
        outputTokens: i.completionTokens,
        audioSeconds: i.audioSeconds,
        chargedUsd: i.chargedUsd,
        latencyMs: i.latencyMs,
      })),
      meta: r.meta,
    };
  }

  async workspaceCredits(
    userId: string,
    workspaceId: string,
    q: { page?: number; limit?: number; type?: string; from?: string; to?: string },
  ) {
    await this.access(userId, workspaceId);
    return this.credits.entries(workspaceId, { ...q, internal: false });
  }

  async workspaceInvoices(userId: string, workspaceId: string) {
    const rights = await this.access(userId, workspaceId);
    const rows = await this.prisma.workspaceInvoice.findMany({
      where: { workspaceId, lines: { contains: `"source":"${AI_SOURCE}"` } },
      orderBy: { issuedAt: 'desc' },
      take: 100,
    });
    return {
      canDownload: rights.canDownloadInvoices,
      items: rows.map((i) => ({
        id: i.id,
        invoiceNumber: i.invoiceNumber,
        status: i.status,
        amount: i.amountCents / 100,
        currency: i.currency,
        issuedAt: i.issuedAt,
        paidAt: i.paidAt,
        dueAt: i.dueAt,
        periodStart: i.periodStart,
        periodEnd: i.periodEnd,
        description: this.lines(i.lines)[0]?.description ?? 'AI',
        // The PDF comes from the normal Billing invoice download
        pdfPath: `/workspaces/${workspaceId}/billing/invoices/${i.id}/pdf`,
      })),
    };
  }

  async workspaceExport(
    userId: string,
    workspaceId: string,
    f: UsageFilter,
    dataset: 'requests' | 'members' | 'features' | 'credits',
  ) {
    await this.access(userId, workspaceId);
    const rows = await this.analytics.exportRows({ ...f, workspaceId }, dataset, false);
    return toCsv(rows);
  }

  // ==== workspace: requests for credits or a higher limit ====================================================

  async listRequests(q: { workspaceId?: string; status?: string; kind?: string }) {
    const rows = await this.prisma.aiBillingRequest.findMany({
      where: {
        ...(q.workspaceId ? { workspaceId: q.workspaceId } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.kind ? { kind: q.kind } : {}),
      },
      include: { workspace: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.flatMap((r) => [r.requestedBy, r.decidedBy || '']))] } },
      select: { id: true, displayName: true },
    });
    const names = new Map(users.map((u) => [u.id, u.displayName || 'Member']));
    const limitIds = rows.map((r) => r.limitId).filter((x): x is string => Boolean(x));
    const limits = await this.prisma.aiLimitPolicy.findMany({
      where: { id: { in: limitIds } },
      select: { id: true, name: true, metric: true, period: true, limitValue: true },
    });
    const limitMap = new Map(limits.map((l) => [l.id, l]));
    return rows.map((r) => {
      const l = r.limitId ? limitMap.get(r.limitId) : null;
      return {
        id: r.id,
        workspaceId: r.workspaceId,
        workspaceName: r.workspace.name,
        kind: r.kind,
        status: r.status,
        message: r.message,
        creditsUsd:
          r.requestedCreditsNanos === null ? null : nanosToUsdNumber(r.requestedCreditsNanos),
        limit: l
          ? {
              id: l.id,
              name: l.name,
              metric: l.metric,
              period: l.period,
              current: Number(l.limitValue.toString()),
            }
          : null,
        requestedLimitValue:
          r.requestedLimitValue === null ? null : Number(r.requestedLimitValue.toString()),
        paymentReference: r.paymentReference,
        requestedBy: names.get(r.requestedBy) || null,
        decidedBy: r.decidedBy ? names.get(r.decidedBy) || null : null,
        decidedAt: r.decidedAt,
        decisionNote: r.decisionNote,
        grantedCreditsUsd:
          r.grantedCreditsNanos === null ? null : nanosToUsdNumber(r.grantedCreditsNanos),
        invoiceId: r.invoiceId,
        createdAt: r.createdAt,
      };
    });
  }

  async createRequest(
    userId: string,
    workspaceId: string,
    dto: {
      kind: 'CREDITS' | 'LIMIT_INCREASE';
      message: string;
      creditsUsd?: number;
      limitId?: string;
      requestedLimitValue?: number;
      paymentReference?: string;
    },
  ) {
    const rights = await this.access(userId, workspaceId);
    if (!rights.canRequest)
      throw new ForbiddenException({
        code: 'AI_FORBIDDEN',
        message: 'Only workspace owners and admins can ask for AI credits or limits.',
      });
    const open = await this.prisma.aiBillingRequest.count({
      where: { workspaceId, status: 'PENDING' },
    });
    if (open >= 5)
      throw new ConflictException({
        code: 'AI_REQUEST_PENDING',
        message: 'This workspace already has five requests waiting for a decision.',
      });
    let limitId: string | null = null;
    if (dto.kind === 'CREDITS') {
      if (!dto.creditsUsd)
        throw new BadRequestException({
          code: 'AI_REQUEST_INVALID',
          message: 'Enter how much AI credit you need.',
          fieldIssues: [{ field: 'creditsUsd', message: 'Enter an amount.' }],
        });
    } else {
      // The limit must be one that applies to this workspace
      const applicable = await this.admin.limitStatus(workspaceId, userId);
      const l = applicable.find((x) => x.id === dto.limitId);
      if (!l)
        throw new BadRequestException({
          code: 'AI_REQUEST_INVALID',
          message: 'Choose one of the limits that apply to this workspace.',
          fieldIssues: [{ field: 'limitId', message: 'Choose a limit.' }],
        });
      if (dto.requestedLimitValue !== undefined && dto.requestedLimitValue <= l.limitValue)
        throw new BadRequestException({
          code: 'AI_REQUEST_INVALID',
          message: `Ask for more than the current ${l.limitValue}.`,
          fieldIssues: [
            { field: 'requestedLimitValue', message: 'Higher than the current limit.' },
          ],
        });
      limitId = l.id;
    }
    const row = await this.prisma.aiBillingRequest.create({
      data: {
        workspaceId,
        kind: dto.kind,
        message: dto.message.trim(),
        requestedCreditsNanos:
          dto.kind === 'CREDITS' && dto.creditsUsd ? usdToNanosExact(dto.creditsUsd) : null,
        limitId,
        requestedLimitValue:
          dto.kind === 'LIMIT_INCREASE' && dto.requestedLimitValue !== undefined
            ? new Prisma.Decimal(dto.requestedLimitValue.toFixed(6))
            : null,
        paymentReference: dto.paymentReference?.trim() || null,
        requestedBy: userId,
      },
    });
    return (await this.listRequests({ workspaceId })).find((r) => r.id === row.id);
  }

  async cancelRequest(userId: string, workspaceId: string, id: string) {
    const rights = await this.access(userId, workspaceId);
    if (!rights.canRequest)
      throw new ForbiddenException({ code: 'AI_FORBIDDEN', message: 'Not allowed.' });
    const r = await this.prisma.aiBillingRequest.updateMany({
      where: { id, workspaceId, status: 'PENDING' },
      data: { status: 'CANCELLED', decidedBy: userId, decidedAt: new Date() },
    });
    if (!r.count)
      throw new NotFoundException({
        code: 'AI_REQUEST_NOT_FOUND',
        message: 'No pending request to cancel.',
      });
    return { cancelled: true };
  }

  /**
   * Decides once (a second decision gets 409). CREDITS: grants the credit and, when an amount is given, issues a
   * PAID invoice for the payment confirmed outside the app. LIMIT_INCREASE: sets a limit for this workspace
   * (a workspace-scoped platform limit with the same measure and period) at the approved value.
   */
  async decideRequest(
    actor: PlatformActor,
    id: string,
    d: {
      decision: 'APPROVED' | 'REJECTED';
      reason: string;
      creditsUsd?: number;
      limitValue?: number;
      invoiceAmount?: number;
      invoiceCurrency?: 'INR' | 'USD';
    },
  ) {
    const req = await this.prisma.aiBillingRequest.findUnique({ where: { id } });
    if (!req)
      throw new NotFoundException({ code: 'AI_REQUEST_NOT_FOUND', message: 'Request not found.' });
    const userId = actor.userId as string;
    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.aiBillingRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: d.decision,
          decidedBy: userId,
          decidedAt: new Date(),
          decisionNote: d.reason,
        },
      });
      if (changed.count !== 1)
        throw new ConflictException({
          code: 'AI_REQUEST_DECIDED',
          message: 'This request was already decided.',
        });
      if (d.decision === 'REJECTED') return {};
      if (req.kind === 'CREDITS') {
        const amount = d.creditsUsd
          ? usdToNanosExact(d.creditsUsd)
          : (req.requestedCreditsNanos ?? 0n);
        if (amount <= 0n)
          throw new BadRequestException({
            code: 'AI_REQUEST_INVALID',
            message: 'Enter the credit to grant.',
          });
        await this.credits.grantInTx(tx, req.workspaceId, amount, {
          key: `request:${id}`,
          reference: `Approved request ${id.slice(0, 8)}`,
          reason: d.reason,
          userId,
        });
        let invoiceId: string | null = null;
        if (d.invoiceAmount && d.invoiceAmount > 0) {
          const currency = d.invoiceCurrency || 'INR';
          const minor = Math.round(d.invoiceAmount * 100);
          const inv = await this.issueInvoice(tx, req.workspaceId, {
            status: 'PAID',
            currency,
            lines: [
              {
                description: `AI credits (${fmtUsd(nanosToUsdNumber(amount))})`,
                quantity: 1,
                unitMinor: minor,
                amountMinor: minor,
              },
            ],
            reference: req.paymentReference,
          });
          invoiceId = inv?.id ?? null;
        }
        await tx.aiBillingRequest.update({
          where: { id },
          data: { grantedCreditsNanos: amount, invoiceId },
        });
        return { creditsNanos: amount, invoiceId };
      }
      // LIMIT_INCREASE
      const base = req.limitId
        ? await tx.aiLimitPolicy.findUnique({ where: { id: req.limitId } })
        : null;
      if (!base)
        throw new BadRequestException({
          code: 'AI_REQUEST_INVALID',
          message: 'The limit in this request no longer exists.',
        });
      const value =
        d.limitValue ??
        (req.requestedLimitValue === null ? null : Number(req.requestedLimitValue.toString()));
      if (value === null || !Number.isFinite(value) || value < 0)
        throw new BadRequestException({
          code: 'AI_REQUEST_INVALID',
          message: 'Enter the new limit.',
          fieldIssues: [{ field: 'limitValue', message: 'Enter the new limit.' }],
        });
      const own =
        base.ownerType === 'PLATFORM' &&
        base.scopeType === 'WORKSPACE' &&
        base.scopeId === req.workspaceId;
      const data = {
        limitValue: new Prisma.Decimal(value.toFixed(6)),
      };
      let grantedId: string;
      if (own) {
        await tx.aiLimitPolicy.update({ where: { id: base.id }, data });
        grantedId = base.id;
      } else {
        // An exception for this workspace replaces the wider limit for it: the wider one is skipped for this
        // workspace by giving the exception the same measure, period and feature
        const created = await tx.aiLimitPolicy.create({
          data: {
            ownerType: 'PLATFORM',
            name: `${base.name} (raised for this workspace)`,
            featureRule: base.featureRule,
            scopeType: 'WORKSPACE',
            scopeId: req.workspaceId,
            metric: base.metric,
            period: base.period,
            resetAnchorDay: base.resetAnchorDay,
            perMember: base.perMember,
            enforcement: base.enforcement,
            alertAtPct: base.alertAtPct,
            createdBy: userId,
            ...data,
          },
        });
        grantedId = created.id;
        await this.exempt(tx, base.id, req.workspaceId);
      }
      await tx.aiBillingRequest.update({ where: { id }, data: { grantedLimitId: grantedId } });
      return { limitId: grantedId };
    });
    this.store.invalidate();
    await this.platformAudit.log(actor, {
      action: `ai.billing_request.${d.decision.toLowerCase()}`,
      targetType: 'AI_BILLING_REQUEST',
      targetId: id,
      workspaceId: req.workspaceId,
      reason: d.reason,
      updated: JSON.parse(
        JSON.stringify(result, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
      ),
    });
    const what = req.kind === 'CREDITS' ? 'AI credits' : 'a higher AI limit';
    await this.alerts.notify(
      req.workspaceId,
      'ai.billing_request_decided',
      {
        status: d.decision === 'APPROVED' ? 'approved' : 'rejected',
        message:
          d.decision === 'APPROVED'
            ? `Your request for ${what} was approved. ${d.reason}`
            : `Your request for ${what} was not approved: ${d.reason}`,
        reason: d.reason,
      },
      `ai-request:${id}`,
      {
        title: `AI request ${d.decision === 'APPROVED' ? 'approved' : 'rejected'}`,
        body: d.reason,
      },
    );
    if (d.decision === 'APPROVED' && 'creditsNanos' in result && result.creditsNanos)
      await this.notifyCredits(req.workspaceId, result.creditsNanos, d.reason, `request:${id}`);
    return (await this.listRequests({ workspaceId: req.workspaceId })).find((r) => r.id === id);
  }

  /**
   * Workspace exceptions replace the wider limit they raise: the wider limit stops applying to this workspace.
   * Recorded as a DENY-free exemption list on the limit (scope ids in `exempt:` feature policies would be
   * confusing), so it is kept in the control settings.
   */
  private async exempt(tx: Tx, limitId: string, workspaceId: string) {
    const row = await tx.aiControlSettings.findUnique({ where: { id: 'platform' } });
    let raw: Record<string, unknown> = {};
    try {
      raw = JSON.parse(row?.configJson || '{}');
    } catch {
      raw = {};
    }
    const ex = (
      raw.limitExemptions && typeof raw.limitExemptions === 'object' ? raw.limitExemptions : {}
    ) as Record<string, string[]>;
    ex[limitId] = [...new Set([...(ex[limitId] || []), workspaceId])];
    raw.limitExemptions = ex;
    await tx.aiControlSettings.upsert({
      where: { id: 'platform' },
      create: { id: 'platform', configJson: JSON.stringify(raw) },
      update: { configJson: JSON.stringify(raw) },
    });
  }

  async notifyCredits(workspaceId: string, nanos: bigint, reason: string, dedupe: string) {
    await this.alerts.notify(
      workspaceId,
      'ai.credits_added',
      { amount: fmtUsd(nanosToUsdNumber(nanos)), reason },
      `ai-credits:${dedupe}`,
      {
        title: 'AI credits added',
        body: `${fmtUsd(nanosToUsdNumber(nanos))} of AI credit was added.`,
      },
    );
  }

  // ==== invoices =============================================================================================

  private lines(raw: string | null): Array<{ description: string }> {
    try {
      const v = JSON.parse(raw || '[]');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }

  /**
   * An invoice in the workspace's normal series (same numbering, seller and buyer details as subscription
   * invoices), marked as AI so the AI billing page lists it. Null when the workspace has no subscription record.
   */
  async issueInvoice(
    tx: Tx,
    workspaceId: string,
    o: {
      status: 'PAID' | 'OPEN';
      currency: string;
      lines: Array<{
        description: string;
        quantity: number;
        unitMinor: number;
        amountMinor: number;
      }>;
      periodStart?: Date;
      periodEnd?: Date;
      dueAt?: Date | null;
      reference?: string | null;
      period?: string;
    },
  ) {
    const sub = await tx.workspaceSubscription.findUnique({ where: { workspaceId } });
    if (!sub) return null;
    const s = await this.platformSettings.all();
    const year = new Date().getUTCFullYear();
    const [row] = await tx.$queryRaw<Array<{ value: string }>>`
      INSERT INTO "system_settings" ("id","key","value","updated_at")
      VALUES (gen_random_uuid()::text, ${`billing.invoiceCounter.${year}`}, '1', now())
      ON CONFLICT ("key") DO UPDATE SET "value" = (("system_settings"."value")::int + 1)::text, "updated_at" = now()
      RETURNING "value"`;
    const number = `${s['billing.invoicePrefix']}-${year}-${String(row.value).padStart(5, '0')}`;
    const customer = sub.customerId
      ? await tx.billingCustomer.findUnique({ where: { id: sub.customerId } })
      : null;
    const total = o.lines.reduce((t, l) => t + l.amountMinor, 0);
    const now = new Date();
    return tx.workspaceInvoice.create({
      data: {
        workspaceId,
        subscriptionId: sub.id,
        customerId: customer?.id ?? null,
        invoiceNumber: number,
        amountCents: total,
        subtotalMinor: total,
        discountMinor: 0,
        taxMinor: 0,
        taxDetails: '[]',
        lines: JSON.stringify(
          o.lines.map((l) => ({
            ...l,
            source: AI_SOURCE,
            ...(o.period ? { period: o.period } : {}),
            ...(o.reference ? { reference: o.reference } : {}),
          })),
        ),
        currency: o.currency,
        status: o.status,
        paidAt: o.status === 'PAID' ? now : null,
        dueAt: o.dueAt ?? null,
        periodStart: o.periodStart ?? now,
        periodEnd: o.periodEnd ?? now,
        seller: JSON.stringify({
          name: s['billing.sellerName'],
          address: s['billing.sellerAddress'],
          taxId: s['billing.sellerTaxId'],
          sac: s['billing.sacCode'],
        }),
        buyer: JSON.stringify({
          name: customer?.companyName || customer?.name,
          email: customer?.billingEmail,
          taxId: customer?.taxId,
        }),
      },
    });
  }

  /** After an add-on approval: a PAID invoice for its price (once per order). */
  async invoiceAddonOrder(orderId: string) {
    const order = await this.prisma.aiAddonOrder.findUnique({ where: { id: orderId } });
    if (!order || order.status !== 'APPROVED' || order.invoiceId || order.priceMinor <= 0)
      return order;
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-invoice:${orderId}`}))`;
      const fresh = await tx.aiAddonOrder.findUnique({ where: { id: orderId } });
      if (!fresh || fresh.invoiceId) return;
      const inv = await this.issueInvoice(tx, order.workspaceId, {
        status: 'PAID',
        currency: order.currency,
        lines: [
          {
            description: `AI add-on: ${order.planName} (${fmtUsd(nanosToUsdNumber(order.creditsNanos))} credit)`,
            quantity: 1,
            unitMinor: order.priceMinor,
            amountMinor: order.priceMinor,
          },
        ],
      });
      if (inv)
        await tx.aiAddonOrder.update({ where: { id: orderId }, data: { invoiceId: inv.id } });
    });
    await this.notifyCredits(
      order.workspaceId,
      order.creditsNanos,
      order.planName,
      `addon:${orderId}`,
    );
    return this.prisma.aiAddonOrder.findUnique({ where: { id: orderId } });
  }

  /**
   * Usage invoice for a postpaid workspace and month: every charge, correction and refund of that month on the
   * POSTPAID ledger. INR uses each request's historical rate. One invoice per workspace, month and currency.
   */
  async usageInvoice(
    actor: PlatformActor,
    workspaceId: string,
    month: string,
    currency: 'INR' | 'USD',
    reason: string,
  ) {
    const start = new Date(`${month}-01T00:00:00.000Z`);
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    if (end > new Date(Date.now() + 86_400_000 * 31))
      throw new BadRequestException({
        code: 'AI_INVOICE_INVALID',
        message: 'Choose a past month.',
      });
    const rows = await this.prisma.$queryRaw<
      Array<{ usd: string; inr: string | null; unrated: number }>
    >`
      SELECT COALESCE(SUM(-e.amount_nanos), 0)::text AS usd,
             SUM(-e.amount_nanos::numeric * fx.rate)::text AS inr,
             COUNT(*) FILTER (WHERE fx.rate IS NULL)::int AS unrated
      FROM ai_credit_entries e
      LEFT JOIN LATERAL (
        SELECT rate FROM ai_fx_rates x WHERE x.quote = 'INR' AND x.effective_from <= e.created_at
        ORDER BY x.effective_from DESC LIMIT 1) fx ON TRUE
      WHERE e.workspace_id = ${workspaceId} AND e.bucket = 'POSTPAID'
        AND e.created_at >= ${start} AND e.created_at < ${end}`;
    // Exact: the month's total is settled once, rounded up to the paisa/cent, with no floating point (DEC-495)
    const usdNanos = BigInt(rows[0]?.usd ?? '0');
    if (usdNanos <= 0n)
      throw new BadRequestException({
        code: 'AI_INVOICE_EMPTY',
        message: 'Nothing was charged to this workspace on usage billing in that month.',
      });
    if (currency === 'INR' && (rows[0]?.unrated ?? 0) > 0)
      throw new BadRequestException({
        code: 'AI_FX_MISSING',
        message: 'Some charges have no USD → INR rate in force; add a rate or invoice in USD.',
      });
    const minor = Number(
      currency === 'INR' ? rateScaledNanosToMinorCeil(rows[0]?.inr ?? '0') : usdNanosToCentsCeil(usdNanos),
    );
    const inv = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-usage-invoice:${workspaceId}`}))`;
      const existing = await tx.workspaceInvoice.findFirst({
        where: {
          workspaceId,
          currency,
          status: { not: 'VOID' },
          lines: { contains: `"period":"${month}"` },
        },
      });
      if (existing)
        throw new ConflictException({
          code: 'AI_INVOICE_EXISTS',
          message: `Invoice ${existing.invoiceNumber} already covers ${month}.`,
        });
      const created = await this.issueInvoice(tx, workspaceId, {
        status: 'OPEN',
        currency,
        period: month,
        periodStart: start,
        periodEnd: new Date(end.getTime() - 1),
        dueAt: new Date(Date.now() + 15 * 86_400_000),
        lines: [
          {
            description: `AI usage for ${month}`,
            quantity: 1,
            unitMinor: minor,
            amountMinor: minor,
          },
        ],
      });
      if (!created)
        throw new BadRequestException({
          code: 'AI_INVOICE_NO_SUBSCRIPTION',
          message: 'This workspace has no subscription record to invoice against.',
        });
      return created;
    });
    await this.platformAudit.log(actor, {
      action: 'ai.usage_invoice.issued',
      targetType: 'WORKSPACE_INVOICE',
      targetId: inv.id,
      workspaceId,
      reason,
      updated: { month, currency, amount: minor / 100 },
    });
    await this.alerts.notify(
      workspaceId,
      'billing.invoice_issued',
      {
        amount: fmtMoney(minor, currency),
        invoice_number: inv.invoiceNumber,
        due_date: (inv.dueAt as Date).toISOString().slice(0, 10),
        action_url: '/billing?tab=ai',
      },
      `invoice:${inv.id}`,
      {
        title: `Invoice ${inv.invoiceNumber} issued`,
        body: `${fmtMoney(minor, currency)} for AI usage in ${month}.`,
      },
    );
    return { id: inv.id, invoiceNumber: inv.invoiceNumber, amount: minor / 100, currency };
  }

  async audit(
    actor: PlatformActor,
    action: string,
    targetId: string,
    workspaceId: string,
    reason: string,
  ) {
    await this.platformAudit.log(actor, {
      action,
      targetType: 'AI_CREDITS',
      targetId,
      workspaceId,
      reason,
    });
  }

  // ==== Super Admin: workspace management ====================================================================

  /** Workspaces with their AI billing mode, balance and this month's use, charges and cost. */
  async workspaces(q: { search?: string; mode?: string; page?: number; limit?: number }) {
    const limit = Math.min(100, Math.max(1, q.limit || 25));
    const page = Math.max(1, q.page || 1);
    const where: Prisma.WorkspaceWhereInput = {
      deletedAt: null,
      ...(q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {}),
    };
    let total: number;
    let list: Array<{ id: string; name: string }>;
    if (q.mode) {
      // The mode comes from the account or the plan, so it is worked out per workspace before paging
      const all = await this.prisma.workspace.findMany({
        where,
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 5_000,
      });
      const accounts = new Map(
        (
          await this.prisma.aiCreditAccount.findMany({
            where: { workspaceId: { in: all.map((w) => w.id) } },
          })
        ).map((a) => [a.workspaceId, a]),
      );
      const matching: typeof all = [];
      for (const w of all)
        if ((await this.credits.mode(w.id, accounts.get(w.id) ?? null)) === q.mode)
          matching.push(w);
      total = matching.length;
      list = matching.slice((page - 1) * limit, page * limit);
    } else {
      [total, list] = await Promise.all([
        this.prisma.workspace.count({ where }),
        this.prisma.workspace.findMany({
          where,
          select: { id: true, name: true },
          orderBy: { name: 'asc' },
          skip: (page - 1) * limit,
          take: limit,
        }),
      ]);
    }
    const ids = list.map((w) => w.id);
    const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    const [accounts, subs, usage, pending] = await Promise.all([
      this.prisma.aiCreditAccount.findMany({ where: { workspaceId: { in: ids } } }),
      this.prisma.workspaceSubscription.findMany({
        where: { workspaceId: { in: ids } },
        select: { workspaceId: true, planCode: true, planName: true },
      }),
      ids.length
        ? this.prisma.$queryRaw<
            Array<{ workspace_id: string; n: number; cost: string; charged: string }>
          >`
            SELECT workspace_id, COUNT(*)::int AS n,
                   COALESCE(SUM(cost_nanos) FILTER (WHERE key_source = 'PLATFORM'), 0)::text AS cost,
                   COALESCE(SUM(charged_nanos), 0)::text AS charged
            FROM ai_requests WHERE workspace_id IN (${Prisma.join(ids)}) AND created_at >= ${monthStart}
            GROUP BY workspace_id`
        : Promise.resolve([]),
      this.prisma.aiBillingRequest.groupBy({
        by: ['workspaceId'],
        where: { workspaceId: { in: ids }, status: 'PENDING' },
        _count: { _all: true },
      }),
    ]);
    const acc = new Map(accounts.map((a) => [a.workspaceId, a]));
    const sub = new Map(subs.map((s) => [s.workspaceId, s]));
    const use = new Map(usage.map((u) => [u.workspace_id, u]));
    const pend = new Map(pending.map((p) => [p.workspaceId, p._count._all]));
    const items = await Promise.all(
      list.map(async (w) => {
        const a = acc.get(w.id) ?? null;
        const u = use.get(w.id);
        const mode = await this.credits.mode(w.id, a);
        return {
          workspaceId: w.id,
          name: w.name,
          plan: sub.get(w.id)?.planName ?? null,
          planCode: sub.get(w.id)?.planCode ?? null,
          mode,
          modeOverride: a?.modeOverride ?? null,
          unlimited: a?.unlimited ?? false,
          customPricing: Boolean(
            a &&
            (a.markupBpsOverride !== null ||
              a.fixedFeeNanosOverride !== null ||
              (a.featureRatesJson && a.featureRatesJson !== '{}')),
          ),
          balanceUsd: a ? nanosToUsdNumber(a.includedNanos + a.trialNanos + a.purchasedNanos) : 0,
          monthRequests: u?.n ?? 0,
          monthCostUsd: u ? Number(BigInt(u.cost)) / NANOS_PER_USD : 0,
          monthChargedUsd: u ? Number(BigInt(u.charged)) / NANOS_PER_USD : 0,
          pendingRequests: pend.get(w.id) ?? 0,
        };
      }),
    );
    return {
      items,
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  /** One workspace: pricing and credits, AI settings, rules and limits that apply, 30-day figures, requests. */
  async workspaceDetail(workspaceId: string) {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, name: true, ownerId: true },
    });
    if (!ws)
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    const from = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const [
      account,
      config,
      keyStatus,
      rules,
      platformRules,
      limits,
      status,
      financials,
      forecast,
      requests,
      features,
      entries,
      providerCredentials,
      credentialGovernance,
    ] = await Promise.all([
      this.credits.adminSummary(workspaceId),
      this.settings.workspaceConfig(workspaceId),
      this.settings.workspaceKeyStatus(workspaceId),
      this.admin.listPolicies('WORKSPACE', workspaceId),
      this.admin.listPolicies('PLATFORM'),
      this.prisma.aiLimitPolicy.findMany({
        where: {
          OR: [
            { ownerType: 'WORKSPACE', workspaceId },
            { ownerType: 'PLATFORM', scopeType: 'WORKSPACE', scopeId: workspaceId },
          ],
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.admin.limitStatus(workspaceId, null),
      this.analytics.financials({ workspaceId, from }),
      this.analytics.forecast(workspaceId),
      this.listRequests({ workspaceId }),
      this.features(workspaceId),
      this.credits.entries(workspaceId, { limit: 25, internal: true }),
      this.settings.workspaceCredentialStatus(workspaceId),
      this.credentialGovernance(workspaceId),
    ]);
    const [roles, members] = await Promise.all([
      this.prisma.role.findMany({
        where: { scope: 'WORKSPACE', OR: [{ workspaceId: null }, { workspaceId }] },
        select: { key: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.workspaceMembership.findMany({
        where: { workspaceId, status: 'ACTIVE' },
        select: { userId: true, user: { select: { displayName: true } } },
        take: 500,
      }),
    ]);
    return {
      workspace: { id: ws.id, name: ws.name },
      roles,
      members: members.map((m) => ({ userId: m.userId, name: m.user.displayName || 'Member' })),
      account,
      config,
      key: keyStatus.workspace,
      providerCredentials,
      credentialGovernance,
      rules,
      workspaceRules: (
        platformRules as Array<{ scopeType: string; scopeId: string | null }>
      ).filter((r) => r.scopeType === 'WORKSPACE' && r.scopeId === workspaceId),
      limits: limits.map((l) => ({ ...l, limitValue: Number(l.limitValue.toString()) })),
      limitStatus: status,
      last30Days: financials,
      forecast,
      requests,
      features,
      entries,
    };
  }

  /** Super Admin changes a workspace's own AI settings (features, models, cache, data policy, budget). */
  async updateWorkspaceSettings(
    actor: PlatformActor,
    workspaceId: string,
    patch: Record<string, unknown>,
    reason: string,
  ) {
    const next = await this.engineAdmin.updateWorkspaceSettings(
      { userId: actor.userId as string, ip: null, userAgent: null },
      workspaceId,
      patch,
      true,
    );
    await this.platformAudit.log(actor, {
      action: 'ai.workspace.settings_updated',
      targetType: 'AI_SETTINGS',
      targetId: workspaceId,
      workspaceId,
      reason,
      updated: next as unknown as Record<string, unknown>,
    });
    return next;
  }

  async setWorkspaceKey(
    actor: PlatformActor,
    workspaceId: string,
    apiKey: string | null,
    reason: string,
  ) {
    const r = apiKey
      ? await this.engineAdmin.setWorkspaceKey(
          { userId: actor.userId as string, ip: null, userAgent: null },
          workspaceId,
          apiKey,
          true,
        )
      : await this.engineAdmin.removeWorkspaceKey(
          { userId: actor.userId as string, ip: null, userAgent: null },
          workspaceId,
          true,
        );
    await this.platformAudit.log(actor, {
      action: apiKey ? 'ai.workspace.key_set' : 'ai.workspace.key_removed',
      targetType: 'AI_SETTINGS',
      targetId: workspaceId,
      workspaceId,
      reason,
      updated: apiKey ? { keyHint: `…${apiKey.slice(-4)}` } : null,
    });
    return r;
  }
}
