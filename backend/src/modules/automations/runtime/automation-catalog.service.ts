import { ConflictException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AutomationRule, Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { getZonedParts, normalizeTimeZone } from '../../../common/utils/timezone-date.util';
import { AuditService } from '../../audit/audit.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { CentralWalletService } from '../../saas/core/central-wallet.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import {
  AutomationCapabilityRegistry,
  CapabilityDescriptor,
} from '../foundation/capability-registry';
import { altPortsOf } from '../foundation/definition-validator';
import { analyzeGraph, reachOf } from '../foundation/graph-analysis';
import { fromLegacyConfig, readLegacyColumns } from '../foundation/legacy-adapter';
import { parseDefinition, WorkflowDefinition } from '../foundation/workflow-definition';
import { FLOW_SUBWORKFLOW } from './runtime-capabilities';
import { AUTOMATION_CLOCK, Clock, RUNTIME_LIMITS } from './runtime.types';

const json = (v: unknown) => v as Prisma.InputJsonValue;
export const DASHBOARD_WINDOWS = [1, 7, 30, 90] as const;

/** How a run counts on the dashboard. One mapping for both engines, so totals and the list agree. */
export const OUTCOME_OF: Record<string, 'SUCCEEDED' | 'FAILED' | 'PENDING' | 'OTHER'> = {
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
  PARTIALLY_SUCCEEDED: 'FAILED',
  EXPIRED: 'FAILED',
  QUEUED: 'PENDING',
  RUNNING: 'PENDING',
  WAITING: 'PENDING',
  PAUSED: 'PENDING',
  SKIPPED: 'OTHER',
  CANCELLED: 'OTHER',
};

export interface CatalogQuery {
  search?: string;
  status?: string;
  engine?: string;
  module?: string;
  ownerId?: string;
  page?: number;
  pageSize?: number;
}

/**
 * Read side and housekeeping for the Automation Studio web: rule catalog, dashboard, unified execution list,
 * duplicate, delete and cost estimates. Visibility: people with automation.manage see every rule of the workspace;
 * readers see workspace-wide rules plus project rules of projects they can open and department rules of their
 * departments. Counts use the same filter as rows.
 */
@Injectable()
export class AutomationCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly registry: AutomationCapabilityRegistry,
    private readonly entitlements: EntitlementsService,
    private readonly wallet: CentralWalletService,
    private readonly audit: AuditService,
    @Inject(AUTOMATION_CLOCK) private readonly clock: Clock,
    @Optional() private readonly projectAccess?: ProjectAccessService,
  ) {}

  /** Prisma filter for the rules this person may see. */
  async visibleRules(
    userId: string,
    workspaceId: string,
  ): Promise<Prisma.AutomationRuleWhereInput> {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, { workspaceId });
    const base: Prisma.AutomationRuleWhereInput = { workspaceId };
    if (await this.authz.can(userId, PermissionKey.AUTOMATION_MANAGE, { workspaceId })) return base;
    const projects =
      (await this.projectAccess?.getAccessibleProjectIds(userId, workspaceId).catch(() => [])) ||
      [];
    const departments = (
      await this.prisma.departmentMember.findMany({
        where: { userId, department: { workspaceId, deletedAt: null } },
        select: { departmentId: true },
      })
    ).map((d) => d.departmentId);
    return {
      ...base,
      OR: [
        { scopeType: 'WORKSPACE' },
        { scopeType: 'PROJECT', scopeId: { in: projects } },
        { scopeType: 'DEPARTMENT', scopeId: { in: departments } },
      ],
    };
  }

  /** The definition a list row describes: the published version, else the draft, else the converted classic rule. */
  private definitionOf(
    rule: AutomationRule & {
      versions: Array<{
        definition: Prisma.JsonValue;
        triggerConfig: string;
        conditionConfig: string | null;
        actionConfig: string;
      }>;
    },
  ): WorkflowDefinition | null {
    const v = rule.versions[0];
    if (v?.definition) return parseDefinition(v.definition).definition;
    if (rule.draftDefinition) return parseDefinition(rule.draftDefinition).definition;
    if (v) {
      const legacy = readLegacyColumns(v);
      return legacy.config ? fromLegacyConfig(legacy.config, rule, this.registry) : null;
    }
    return null;
  }

  private modulesOf(def: WorkflowDefinition | null): string[] {
    if (!def) return [];
    const out = new Set<string>();
    for (const n of def.nodes) {
      const d = this.registry.get(n.capability.key, n.capability.version);
      if (d) out.add(d.ownerModule);
    }
    return [...out].sort();
  }

  async catalog(userId: string, workspaceId: string, q: CatalogQuery) {
    const where: Prisma.AutomationRuleWhereInput = {
      AND: [
        await this.visibleRules(userId, workspaceId),
        q.status ? { status: q.status } : { status: { not: 'ARCHIVED' } },
        q.engine ? { engine: q.engine } : {},
        q.ownerId ? { createdById: q.ownerId } : {},
        q.search?.trim()
          ? {
              OR: [
                { name: { contains: q.search.trim(), mode: 'insensitive' } },
                { description: { contains: q.search.trim(), mode: 'insensitive' } },
              ],
            }
          : {},
      ],
    };
    const page = Math.max(1, Math.floor(q.page || 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(q.pageSize || 20)));
    const rules = await this.prisma.automationRule.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: 2000,
      include: {
        creator: { select: { id: true, displayName: true } },
        versions: {
          orderBy: { version: 'desc' },
          take: 1,
          select: {
            id: true,
            version: true,
            definition: true,
            triggerConfig: true,
            conditionConfig: true,
            actionConfig: true,
            publishedAt: true,
          },
        },
      },
    });
    const rows = rules
      .map((r) => {
        const def = this.definitionOf(r);
        const trigger = def?.nodes.find((n) => n.kind === 'TRIGGER');
        const td = trigger
          ? this.registry.get(trigger.capability.key, trigger.capability.version)
          : undefined;
        return {
          id: r.id,
          name: r.name,
          description: r.description,
          status: r.status,
          engine: r.engine,
          scope: { type: r.scopeType, id: r.scopeId },
          owner: r.creator,
          activeVersion: r.activeVersion,
          publishedAt: r.versions[0]?.publishedAt ?? null,
          draftRevision: r.draftRevision,
          hasUnpublishedDraft:
            Boolean(r.draftDefinition) &&
            r.draftUpdatedAt !== null &&
            (!r.versions[0] || r.draftUpdatedAt > r.versions[0].publishedAt),
          trigger: td ? { key: td.key, title: td.title } : null,
          steps: def ? def.nodes.filter((n) => n.kind !== 'TRIGGER').length : 0,
          modules: this.modulesOf(def),
          updatedAt: r.updatedAt,
        };
      })
      .filter((r) => !q.module || r.modules.includes(q.module));
    const items = rows.slice((page - 1) * pageSize, page * pageSize);
    const ids = items.map((i) => i.id);
    const [lastStudio, lastLegacy] = await Promise.all([
      this.prisma.automationRun.findMany({
        where: { ruleId: { in: ids } },
        orderBy: { createdAt: 'desc' },
        distinct: ['ruleId'],
        select: { ruleId: true, status: true, createdAt: true },
      }),
      this.prisma.automationExecution.findMany({
        where: { ruleId: { in: ids } },
        orderBy: { createdAt: 'desc' },
        distinct: ['ruleId'],
        select: { ruleId: true, status: true, createdAt: true },
      }),
    ]);
    const last = new Map<string, { status: string; at: Date }>();
    for (const x of [...lastStudio, ...lastLegacy]) {
      const seen = last.get(x.ruleId);
      if (!seen || seen.at < x.createdAt) last.set(x.ruleId, { status: x.status, at: x.createdAt });
    }
    return {
      items: items.map((i) => ({ ...i, lastRun: last.get(i.id) ?? null })),
      total: rows.length,
      page,
      pageSize,
      owners: [...new Map(rules.map((r) => [r.creator.id, r.creator])).values()],
      modules: [...new Set(rows.flatMap((r) => r.modules))].sort(),
    };
  }

  private window(days: number) {
    const d = (DASHBOARD_WINDOWS as readonly number[]).includes(days) ? days : 7;
    const to = this.clock.now();
    return { days: d, from: new Date(to.getTime() - d * 86_400_000), to };
  }

  /**
   * Window: the last `days` days ending now (default 7). Executions are runs of either engine created in the window.
   * Success rate = succeeded / (succeeded + failed) over runs in the window that finished; cancelled and skipped runs
   * are left out, pending runs are not finished. Pending also counts runs still open now that started earlier.
   */
  async dashboard(userId: string, workspaceId: string, days = 7) {
    const visible = await this.visibleRules(userId, workspaceId);
    const { from, to, days: d } = this.window(days);
    const ruleIds = (
      await this.prisma.automationRule.findMany({ where: visible, select: { id: true } })
    ).map((r) => r.id);
    const [rulesTotal, rulesActive, studio, legacy, openStudio, ws] = await Promise.all([
      this.prisma.automationRule.count({
        where: { AND: [visible, { status: { not: 'ARCHIVED' } }] },
      }),
      this.prisma.automationRule.count({ where: { AND: [visible, { status: 'ACTIVE' }] } }),
      this.prisma.automationRun.findMany({
        where: { ruleId: { in: ruleIds }, createdAt: { gte: from, lte: to } },
        select: { status: true, createdAt: true },
      }),
      this.prisma.automationExecution.findMany({
        where: { ruleId: { in: ruleIds }, createdAt: { gte: from, lte: to } },
        select: { status: true, createdAt: true },
      }),
      this.prisma.automationRun.count({
        where: {
          ruleId: { in: ruleIds },
          status: { in: ['QUEUED', 'RUNNING', 'WAITING', 'PAUSED'] },
          createdAt: { lt: from },
        },
      }),
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } }),
    ]);
    const tz = normalizeTimeZone(ws?.timezone);
    const dayKey = (t: Date) => {
      const p = getZonedParts(t, tz);
      return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    };
    const series = new Map<
      string,
      { date: string; succeeded: number; failed: number; other: number }
    >();
    for (let i = d - 1; i >= 0; i--) {
      const key = dayKey(new Date(to.getTime() - i * 86_400_000));
      series.set(key, { date: key, succeeded: 0, failed: 0, other: 0 });
    }
    const totals = { executions: 0, succeeded: 0, failed: 0, pending: openStudio, other: 0 };
    for (const r of [...studio, ...legacy]) {
      const o = OUTCOME_OF[r.status] || 'OTHER';
      totals.executions++;
      const bucket = series.get(dayKey(r.createdAt));
      if (o === 'SUCCEEDED') {
        totals.succeeded++;
        if (bucket) bucket.succeeded++;
      } else if (o === 'FAILED') {
        totals.failed++;
        if (bucket) bucket.failed++;
      } else if (o === 'PENDING') totals.pending++;
      else {
        totals.other++;
        if (bucket) bucket.other++;
      }
    }
    const finished = totals.succeeded + totals.failed;
    return {
      window: { days: d, from: from.toISOString(), to: to.toISOString(), timezone: tz },
      rules: { total: rulesTotal, active: rulesActive },
      executions: totals,
      successRate: finished ? Math.round((totals.succeeded / finished) * 1000) / 10 : null,
      successRateDenominator: finished,
      series: [...series.values()],
    };
  }

  /** Runs of both engines in the same window and visibility as the dashboard, newest first. */
  async executions(
    userId: string,
    workspaceId: string,
    q: { days?: number; outcome?: string; ruleId?: string; page?: number; pageSize?: number },
  ) {
    const visible = await this.visibleRules(userId, workspaceId);
    const { from, to } = this.window(q.days ?? 7);
    const rules = await this.prisma.automationRule.findMany({
      where: { AND: [visible, q.ruleId ? { id: q.ruleId } : {}] },
      select: { id: true, name: true },
    });
    const ids = rules.map((r) => r.id);
    const names = new Map(rules.map((r) => [r.id, r.name]));
    const [studio, legacy] = await Promise.all([
      this.prisma.automationRun.findMany({
        where: { ruleId: { in: ids }, createdAt: { gte: from, lte: to } },
        select: {
          id: true,
          ruleId: true,
          status: true,
          billingStatus: true,
          createdAt: true,
          finishedAt: true,
          triggerKind: true,
          failureCode: true,
        },
      }),
      this.prisma.automationExecution.findMany({
        where: { ruleId: { in: ids }, createdAt: { gte: from, lte: to } },
        select: {
          id: true,
          ruleId: true,
          status: true,
          createdAt: true,
          completedAt: true,
          triggerEvent: true,
          failureCode: true,
        },
      }),
    ]);
    const all = [
      ...studio.map((r) => ({
        id: r.id,
        engine: 'STUDIO_V1',
        ruleId: r.ruleId,
        ruleName: names.get(r.ruleId) ?? '',
        status: r.status,
        outcome: OUTCOME_OF[r.status] || 'OTHER',
        billingStatus: r.billingStatus,
        trigger: r.triggerKind,
        startedAt: r.createdAt,
        finishedAt: r.finishedAt,
        failureCode: r.failureCode,
      })),
      ...legacy.map((r) => ({
        id: r.id,
        engine: 'LEGACY',
        ruleId: r.ruleId,
        ruleName: names.get(r.ruleId) ?? '',
        status: r.status,
        outcome: OUTCOME_OF[r.status] || 'OTHER',
        billingStatus: 'NONE',
        trigger: r.triggerEvent,
        startedAt: r.createdAt,
        finishedAt: r.completedAt,
        failureCode: r.failureCode,
      })),
    ]
      .filter((r) => !q.outcome || r.outcome === q.outcome)
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
    const page = Math.max(1, Math.floor(q.page || 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(q.pageSize || 20)));
    return {
      items: all.slice((page - 1) * pageSize, page * pageSize),
      total: all.length,
      page,
      pageSize,
    };
  }

  /** A new Studio draft from a rule's published (or draft) definition. Never starts a run or touches money. */
  async duplicate(userId: string, ruleId: string) {
    const rule = await this.prisma.automationRule.findUnique({
      where: { id: ruleId },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!rule)
      throw new NotFoundException({
        code: 'AUTOMATION_NOT_FOUND',
        message: 'Automation rule not found.',
      });
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_MANAGE, {
      workspaceId: rule.workspaceId,
    });
    await this.entitlements.assertCapacity(rule.workspaceId, 'automations_max');
    const def = this.definitionOf(rule);
    const copy = await this.prisma.automationRule.create({
      data: {
        workspaceId: rule.workspaceId,
        name: `Copy of ${rule.name}`.slice(0, 120),
        description: rule.description,
        status: 'DRAFT',
        engine: 'STUDIO_V1',
        activeVersion: 0,
        createdById: userId,
        scopeType: def?.scope.type ?? rule.scopeType,
        scopeId: def?.scope.id ?? rule.scopeId,
        draftDefinition: def ? json(def) : undefined,
        draftRevision: def ? 1 : 0,
        draftUpdatedAt: def ? this.clock.now() : null,
        draftUpdatedById: def ? userId : null,
      },
    });
    await this.audit.logEvent({
      userId,
      workspaceId: rule.workspaceId,
      action: 'automation.duplicated',
      resourceType: 'automation_rule',
      resourceId: copy.id,
      metadata: { sourceRuleId: rule.id },
    });
    return { id: copy.id, name: copy.name, status: copy.status, draftRevision: copy.draftRevision };
  }

  /**
   * Deletes a rule that never ran and was never published. Anything with history (versions or runs) is kept for the
   * audit trail: archive it instead.
   */
  async remove(userId: string, ruleId: string) {
    const rule = await this.prisma.automationRule.findUnique({ where: { id: ruleId } });
    if (!rule)
      throw new NotFoundException({
        code: 'AUTOMATION_NOT_FOUND',
        message: 'Automation rule not found.',
      });
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_MANAGE, {
      workspaceId: rule.workspaceId,
    });
    const [versions, runs, execs] = await Promise.all([
      this.prisma.automationRuleVersion.count({ where: { ruleId } }),
      this.prisma.automationRun.count({ where: { ruleId } }),
      this.prisma.automationExecution.count({ where: { ruleId } }),
    ]);
    if (versions || runs || execs) {
      throw new ConflictException({
        code: 'AUTOMATION_HAS_HISTORY',
        message: 'This automation has published versions or runs. Archive it to keep its history.',
      });
    }
    await this.prisma.automationRule.delete({ where: { id: ruleId } });
    await this.audit.logEvent({
      userId,
      workspaceId: rule.workspaceId,
      action: 'automation.deleted',
      resourceType: 'automation_rule',
      resourceId: ruleId,
      previousValues: { name: rule.name, status: rule.status },
    });
    return { deleted: true };
  }

  /**
   * What each step would cost now, for display only: it never reserves, never charges and never authorizes spend.
   * Amounts and budgets are shown only to people with billing.view; others see the classification.
   */
  async estimate(userId: string, workspaceId: string, raw: unknown) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, { workspaceId });
    const parsed = parseDefinition(raw);
    const now = this.clock.now();
    const canSeeMoney = await this.authz.can(userId, PermissionKey.BILLING_VIEW, { workspaceId });
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { type: true },
    });
    const personal = (ws?.type || '').toUpperCase() === 'PERSONAL';
    const spendSummary =
      canSeeMoney && !personal
        ? await this.wallet.getSpendSummary(workspaceId, 'AUTOMATION', now)
        : canSeeMoney
          ? await this.wallet.getControl(workspaceId, 'AUTOMATION')
          : null;
    const facts = parsed.definition ? this.graphFacts(parsed.definition) : null;
    const steps = [];
    for (const n of parsed.definition?.nodes || []) {
      if (n.kind === 'TRIGGER') continue;
      const d = this.registry.get(n.capability.key, n.capability.version);
      const base = {
        nodeId: n.id,
        // Whether the step runs on every run or only on some branches / outcomes
        reach: facts?.order ? reachOf(facts, n.id) : 'CONDITIONAL',
        capability: `${n.capability.key}@${n.capability.version}`,
        title: d?.title ?? n.capability.key,
        classification: d?.billing.mode ?? 'UNKNOWN',
        meterKey: d && d.billing.mode !== 'NONE' ? d.billing.meterKey : null,
        onInsufficientFunds:
          d?.billing.mode === 'PER_USE' ? (n.runtime?.onInsufficientFunds ?? 'PAUSE') : null,
      };
      if (!d) {
        steps.push({ ...base, estimate: { kind: 'UNKNOWN', reason: 'CAPABILITY_UNKNOWN' } });
        continue;
      }
      if (d.billing.mode !== 'PER_USE') {
        steps.push({
          ...base,
          estimate: {
            kind:
              d.billing.mode === 'RUN_METER'
                ? 'RUN_METER'
                : d.billing.mode === 'SERVICE_METERED'
                  ? 'SERVICE_METERED'
                  : 'NONE',
          },
        });
        continue;
      }
      if (personal) {
        steps.push({ ...base, estimate: { kind: 'UNAVAILABLE', reason: 'PERSONAL_WORKSPACE' } });
        continue;
      }
      const policy = this.registry.staticUnavailability(d);
      if (policy.includes('BILLING_CONTRACT_MISSING')) {
        steps.push({ ...base, estimate: { kind: 'UNKNOWN', reason: 'BILLING_CONTRACT_MISSING' } });
        continue;
      }
      if (!canSeeMoney) {
        steps.push({ ...base, estimate: { kind: 'HIDDEN', reason: 'BILLING_VIEW_REQUIRED' } });
        continue;
      }
      const q = await this.wallet.quote(workspaceId, d.billing.meterKey, 1, now);
      const rate = await this.prisma.usageRate.findUnique({
        where: { metric: d.billing.meterKey },
      });
      steps.push({
        ...base,
        estimate:
          q.kind === 'CHARGEABLE' || q.kind === 'INCLUDED' || (q.kind === 'FREE' && rate)
            ? {
                kind: q.kind,
                amountMinor: q.amountMinor,
                currency: q.currency,
                unit: 1,
                unitPriceMinor: q.unitPriceMinor,
                unitSize: q.unitSize,
                priceVersion: q.priceVersion,
              }
            : { kind: 'UNKNOWN', reason: 'PRICE_MISSING' },
      });
    }
    const range =
      canSeeMoney && !personal && parsed.definition
        ? await this.costBounds(workspaceId, parsed.definition, now)
        : null;
    return {
      estimatedAt: now.toISOString(),
      // A quote is a preview. The charge is decided again when the step runs, at the price then.
      authorizesSpend: false,
      billingVisible: canSeeMoney,
      range: range
        ? {
            minMinor: range.minMinor,
            maxMinor: range.maxMinor,
            currency: range.currency,
            exact: range.exact,
            unknownSteps: range.unknownSteps,
            conditionalPaidSteps: range.conditionalPaidSteps,
          }
        : null,
      spend: spendSummary
        ? {
            paused: spendSummary.paused,
            pausedReason: spendSummary.pausedReason,
            monthlyBudgetMinor: spendSummary.monthlyBudgetMinor,
            ...('walletAvailableMinor' in spendSummary
              ? {
                  monthlyUsedMinor: spendSummary.monthlyUsedMinor,
                  monthlyRemainingMinor: spendSummary.monthlyRemainingMinor,
                  walletBalanceMinor: spendSummary.walletBalanceMinor,
                  walletHeldMinor: spendSummary.walletHeldMinor,
                  walletAvailableMinor: spendSummary.walletAvailableMinor,
                  walletCurrency: spendSummary.walletCurrency,
                  runAllowance: spendSummary.runAllowance,
                }
              : {}),
          }
        : null,
      steps,
      billingLink: '/billing',
    };
  }

  private descriptorsOf(def: WorkflowDefinition): Map<string, CapabilityDescriptor> {
    const out = new Map<string, CapabilityDescriptor>();
    for (const n of def.nodes) {
      const d = this.registry.get(n.capability.key, n.capability.version);
      if (d) out.set(n.id, d);
    }
    return out;
  }

  graphFacts(def: WorkflowDefinition) {
    const descriptors = this.descriptorsOf(def);
    return analyzeGraph(def, (id) => altPortsOf(def, id, descriptors));
  }

  /**
   * Per-run cost bounds of a definition, in minor units, for policy checks and the estimate range.
   * - min: paid steps reached on every run, at today's quote (an included allowance counts as 0).
   * - max: every reachable paid step — parallel and alternative branches plus pinned sub-workflows added together —
   *   at the full unit price (as if the allowance were used up). Conservative on purpose: it never under-states a run.
   * Disconnected draft nodes (`UNREACHABLE`) are ignored until connected. Steps without a verified billing contract
   * or price are `unknownSteps` (not in either bound).
   */
  async costBounds(
    workspaceId: string,
    def: WorkflowDefinition,
    now = this.clock.now(),
    seenRules = new Set<string>(),
    depth = 0,
  ): Promise<{
    minMinor: number;
    maxMinor: number;
    currency: string | null;
    exact: boolean;
    unknownSteps: string[];
    conditionalPaidSteps: string[];
  }> {
    const facts = this.graphFacts(def);
    let minMinor = 0;
    let maxMinor = 0;
    let currency: string | null = null;
    const unknownSteps: string[] = [];
    const conditionalPaidSteps: string[] = [];
    for (const n of def.nodes) {
      const reach = facts.order ? reachOf(facts, n.id) : 'CONDITIONAL';
      if (reach === 'UNREACHABLE') continue;

      if (
        n.capability.key === FLOW_SUBWORKFLOW &&
        depth < RUNTIME_LIMITS.maxSubworkflowDepth &&
        typeof n.config.ruleId === 'string' &&
        typeof n.config.version === 'number' &&
        !seenRules.has(n.config.ruleId)
      ) {
        const childRow = await this.prisma.automationRuleVersion.findFirst({
          where: {
            ruleId: n.config.ruleId,
            version: n.config.version,
            rule: { workspaceId, engine: 'STUDIO_V1' },
          },
        });
        const childDef = childRow?.definition
          ? parseDefinition(childRow.definition).definition
          : null;
        if (childDef) {
          const nextSeen = new Set(seenRules);
          nextSeen.add(n.config.ruleId);
          const sub = await this.costBounds(workspaceId, childDef, now, nextSeen, depth + 1);
          currency = currency ?? sub.currency;
          maxMinor += sub.maxMinor;
          if (reach === 'ALWAYS') minMinor += sub.minMinor;
          if (sub.unknownSteps.length) unknownSteps.push(n.id);
          if (
            (reach === 'CONDITIONAL' && (sub.maxMinor > 0 || sub.unknownSteps.length > 0)) ||
            sub.conditionalPaidSteps.length > 0
          ) {
            conditionalPaidSteps.push(n.id);
          }
        }
        continue;
      }

      const d = this.registry.get(n.capability.key, n.capability.version);
      if (!d || d.billing.mode !== 'PER_USE') continue;
      if (reach === 'CONDITIONAL') conditionalPaidSteps.push(n.id);
      if (this.registry.staticUnavailability(d).includes('BILLING_CONTRACT_MISSING')) {
        unknownSteps.push(n.id);
        continue;
      }
      const rate = await this.prisma.usageRate.findUnique({
        where: { metric: d.billing.meterKey },
      });
      if (!rate) {
        unknownSteps.push(n.id);
        continue;
      }
      currency = currency ?? rate.currency;
      const full =
        rate.isActive && rate.amountMinor > 0 ? Math.ceil(rate.amountMinor / rate.unitSize) : 0;
      maxMinor += full;
      if (reach === 'ALWAYS') {
        const q = await this.wallet.quote(workspaceId, d.billing.meterKey, 1, now);
        minMinor += q.kind === 'CHARGEABLE' ? q.amountMinor : 0;
      }
    }
    return {
      minMinor,
      maxMinor,
      currency,
      exact: minMinor === maxMinor && !unknownSteps.length,
      unknownSteps,
      conditionalPaidSteps,
    };
  }
}
