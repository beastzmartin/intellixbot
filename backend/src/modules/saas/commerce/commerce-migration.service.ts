import { Injectable, Logger } from '@nestjs/common';
import { Prisma, SubscriptionItem, WorkspaceSubscription } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { CATALOG_BY_KEY, LIMIT_KEYS, PlanTerms, parseJson } from '../core/catalog';
import { EntitlementsService } from '../core/entitlements.service';
import { PlatformSettingsService } from '../core/platform-settings.service';
import { SubscriptionsService } from '../core/subscriptions.service';
import { UnifiedEntitlementsService } from '../core/unified-entitlements.service';
import { WalletLedgerEngine } from '../core/wallet-ledger.engine';
import { COMMERCE_BACKFILL_VERSION, LIVE_ITEM_STATUSES } from './commerce.constants';
import { resolveEntitlements } from './entitlement-resolver';

type Tx = Prisma.TransactionClient;
type Severity = 'ERROR' | 'WARNING';
const LIVE = [...LIVE_ITEM_STATUSES] as string[];

export interface MigrationException {
  workspaceId: string | null;
  kind: string;
  severity: Severity;
  detail: Record<string, unknown>;
}

export interface EntitlementView {
  planCode: string;
  modules: string[];
  limits: Record<string, number | null>;
  seatModules: Record<string, string[]>;
}

export interface RunReport {
  runId: string;
  job: string;
  dryRun: boolean;
  processed: number;
  changed: number;
  errors: number;
  warnings: number;
  exceptions: MigrationException[];
  summary: Record<string, unknown>;
}

const usable = (k: string) => {
  const d = CATALOG_BY_KEY.get(k);
  return Boolean(d && d.kind !== 'LIMIT' && d.available);
};
const sortMap = (m: Map<string, string[]>): Record<string, string[]> =>
  Object.fromEntries(
    [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, [...v].sort()]),
  );

/**
 * Expand -> backfill -> validate -> switch, per workspace and resumable (DEC-491, runbook in
 * docs/billing/unified-commerce/05_MIGRATION_RUNBOOK.md). Never deletes or rewrites a commercial record: the
 * backfill only fills the NEW columns, the switch only flips `entitlement_engine`, rollback flips it back.
 */
@Injectable()
export class CommerceMigrationService {
  private readonly logger = new Logger(CommerceMigrationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly unified: UnifiedEntitlementsService,
    private readonly ledger: WalletLedgerEngine,
    private readonly entitlements: EntitlementsService,
  ) {}

  // ------------------------------------------------------------------ Views

  /** Exactly what the legacy engine reads (EntitlementsService.load before overrides/flags). */
  legacyView(sub: WorkspaceSubscription, items: SubscriptionItem[]): EntitlementView {
    const terms =
      parseJson<PlanTerms | null>(sub.terms, null) ||
      this.subscriptions.legacyTerms(sub.memberLimit);
    const limits = { ...Object.fromEntries(LIMIT_KEYS.map((k) => [k, null])), ...terms.limits };
    if (limits.seats !== null && limits.seats !== undefined) limits.seats += sub.seats;
    const seatModules = new Map<string, string[]>();
    if (sub.billingMode === 'MODULAR') {
      for (const i of items.filter((x) => LIVE.includes(x.status))) {
        for (const k of parseJson<{ entitlementKeys?: string[] }>(i.terms, {}).entitlementKeys ||
          []) {
          seatModules.set(k, [...(seatModules.get(k) || []), i.moduleCode]);
        }
      }
    }
    const modules = terms.modules.filter(usable).sort();
    for (const k of [...seatModules.keys()]) if (!modules.includes(k)) seatModules.delete(k);
    return { planCode: terms.planCode, modules, limits, seatModules: sortMap(seatModules) };
  }

  /** The base plan the unified engine would use for this row (the snapshot it already has, or its plan terms). */
  candidateBase(sub: WorkspaceSubscription): string | null {
    if (sub.basePlanTerms) return sub.basePlanTerms;
    if (sub.billingMode === 'MODULAR') return null;
    return sub.terms || JSON.stringify(this.subscriptions.legacyTerms(sub.memberLimit));
  }

  async unifiedView(
    sub: WorkspaceSubscription,
    items: SubscriptionItem[],
    now = new Date(),
  ): Promise<EntitlementView> {
    const s = await this.settings.all();
    const projected = { ...sub, basePlanTerms: this.candidateBase(sub) };
    const r = resolveEntitlements({
      base: this.unified.base(projected),
      modules: items.map((i) => this.unified.moduleSource(i)),
      subscriptionStatus: this.subscriptions.effectiveStatus(sub, now),
      coreKeys: s['billing.modular.coreKeys'],
      trialExcludedKeys: s['billing.trial.excludedFeatures'],
      trialMemberLimit: s['billing.trial.memberLimit'],
      now,
    });
    return {
      planCode: r.planCode,
      modules: [...r.modules].sort(),
      limits: { ...Object.fromEntries(LIMIT_KEYS.map((k) => [k, null])), ...r.limits },
      seatModules: sortMap(r.seatModules),
    };
  }

  diff(a: EntitlementView, b: EntitlementView): Record<string, unknown> | null {
    const out: Record<string, unknown> = {};
    if (a.planCode !== b.planCode) out.planCode = { legacy: a.planCode, unified: b.planCode };
    const onlyLegacy = a.modules.filter((k) => !b.modules.includes(k));
    const onlyUnified = b.modules.filter((k) => !a.modules.includes(k));
    if (onlyLegacy.length || onlyUnified.length) out.modules = { onlyLegacy, onlyUnified };
    const limits: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(a.limits), ...Object.keys(b.limits)])) {
      if ((a.limits[k] ?? null) !== (b.limits[k] ?? null))
        limits[k] = { legacy: a.limits[k] ?? null, unified: b.limits[k] ?? null };
    }
    if (Object.keys(limits).length) out.limits = limits;
    if (JSON.stringify(a.seatModules) !== JSON.stringify(b.seatModules))
      out.seatModules = { legacy: a.seatModules, unified: b.seatModules };
    return Object.keys(out).length ? out : null;
  }

  // ------------------------------------------------------------------ Runs

  private async startRun(job: string, dryRun: boolean, startedBy?: string | null) {
    return this.prisma.commerceMigrationRun.create({
      data: { job, version: COMMERCE_BACKFILL_VERSION, dryRun, startedBy: startedBy ?? null },
    });
  }

  private async finishRun(
    runId: string,
    job: string,
    dryRun: boolean,
    r: {
      processed: number;
      changed: number;
      exceptions: MigrationException[];
      summary: Record<string, unknown>;
      failed?: boolean;
    },
  ): Promise<RunReport> {
    if (r.exceptions.length) {
      await this.prisma.commerceMigrationException.createMany({
        data: r.exceptions.map((e) => ({
          runId,
          workspaceId: e.workspaceId,
          kind: e.kind,
          severity: e.severity,
          detail: e.detail as Prisma.InputJsonValue,
        })),
      });
    }
    const errors = r.exceptions.filter((e) => e.severity === 'ERROR').length;
    await this.prisma.commerceMigrationRun.update({
      where: { id: runId },
      data: {
        status: r.failed ? 'FAILED' : 'COMPLETED',
        processed: r.processed,
        changed: r.changed,
        exceptionCount: r.exceptions.length,
        summary: r.summary as Prisma.InputJsonValue,
        finishedAt: new Date(),
      },
    });
    return {
      runId,
      job,
      dryRun,
      processed: r.processed,
      changed: r.changed,
      errors,
      warnings: r.exceptions.length - errors,
      exceptions: r.exceptions,
      summary: r.summary,
    };
  }

  private async lockSub(tx: Tx, id: string): Promise<WorkspaceSubscription> {
    await tx.$queryRaw`SELECT 1 FROM "workspace_subscriptions" WHERE "id" = ${id} FOR UPDATE`;
    return tx.workspaceSubscription.findUniqueOrThrow({ where: { id } });
  }

  /**
   * Phase B. Fills base_plan_terms and item provenance for rows below the current backfill version. Re-running is
   * harmless (rows already at the version are skipped under a row lock), and an interrupted run simply resumes.
   */
  async backfill(
    opts: { dryRun?: boolean; batchSize?: number; startedBy?: string | null } = {},
  ): Promise<RunReport> {
    const dryRun = Boolean(opts.dryRun);
    const run = await this.startRun('BACKFILL', dryRun, opts.startedBy);
    const exceptions: MigrationException[] = [];
    let processed = 0;
    let changed = 0;
    let cursor: string | undefined;
    const take = Math.min(Math.max(opts.batchSize || 200, 1), 1000);
    for (;;) {
      const page = await this.prisma.workspaceSubscription.findMany({
        where: {
          commerceBackfillVersion: { lt: COMMERCE_BACKFILL_VERSION },
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        orderBy: { id: 'asc' },
        take,
        select: { id: true },
      });
      if (!page.length) break;
      for (const { id } of page) {
        processed++;
        const outcome = await this.prisma.$transaction(async (tx) => {
          const sub = await this.lockSub(tx, id);
          if (sub.commerceBackfillVersion >= COMMERCE_BACKFILL_VERSION) return 'SKIPPED' as const;
          const items = await tx.subscriptionItem.findMany({ where: { subscriptionId: sub.id } });
          const paidBefore = await tx.payment.count({
            where: {
              workspaceId: sub.workspaceId,
              purpose: 'MODULAR',
              status: 'SUCCEEDED',
              amountMinor: { gt: 0 },
            },
          });
          const source =
            sub.status === 'TRIAL'
              ? 'TRIAL'
              : sub.status === 'COMPLIMENTARY' && !paidBefore
                ? 'COMPLIMENTARY_GRANT'
                : 'PAID_ADDON';
          if (
            sub.status === 'COMPLIMENTARY' &&
            paidBefore &&
            items.some((i) => LIVE.includes(i.status))
          ) {
            exceptions.push({
              workspaceId: sub.workspaceId,
              kind: 'PROVENANCE_AMBIGUOUS',
              severity: 'WARNING',
              detail: {
                note: 'Complimentary subscription with paid module history; items kept as PAID_ADDON.',
              },
            });
          }
          const base = this.candidateBase(sub);
          if (dryRun) return 'WOULD_CHANGE' as const;
          for (const i of items) {
            const data: Prisma.SubscriptionItemUpdateInput = {};
            if (!i.startsAt) data.startsAt = i.addedAt;
            if (i.source === 'PAID_ADDON' && source !== 'PAID_ADDON' && LIVE.includes(i.status))
              data.source = source;
            if (Object.keys(data).length) {
              await tx.subscriptionItem.update({ where: { id: i.id }, data });
              await tx.entitlementGrantEvent.create({
                data: {
                  workspaceId: sub.workspaceId,
                  sourceType: (data.source as string) || i.source,
                  sourceRef: i.moduleCode,
                  action: 'BACKFILLED',
                  before: { source: i.source, startsAt: i.startsAt },
                  after: {
                    source: data.source ?? i.source,
                    startsAt: data.startsAt ?? i.startsAt,
                  } as Prisma.InputJsonValue,
                  origin: 'SYSTEM',
                  reason: `commerce backfill v${COMMERCE_BACKFILL_VERSION}`,
                },
              });
            }
          }
          await tx.workspaceSubscription.update({
            where: { id: sub.id },
            data: {
              basePlanTerms: sub.basePlanTerms ?? base,
              commerceBackfillVersion: COMMERCE_BACKFILL_VERSION,
            },
          });
          return 'CHANGED' as const;
        });
        if (outcome !== 'SKIPPED') changed++;
        cursor = id;
      }
      await this.prisma.commerceMigrationRun.update({
        where: { id: run.id },
        data: { cursor, processed },
      });
    }
    return this.finishRun(run.id, 'BACKFILL', dryRun, {
      processed,
      changed,
      exceptions,
      summary: { version: COMMERCE_BACKFILL_VERSION },
    });
  }

  /** Phase C. Compares old and new effective entitlements and checks every money balance; writes an exception report. */
  async validate(
    opts: { workspaceIds?: string[]; startedBy?: string | null } = {},
  ): Promise<RunReport> {
    const run = await this.startRun('VALIDATE', true, opts.startedBy);
    const exceptions: MigrationException[] = [];
    const now = new Date();
    const subs = await this.prisma.workspaceSubscription.findMany({
      where: {
        workspace: { type: { not: 'PERSONAL' } },
        ...(opts.workspaceIds ? { workspaceId: { in: opts.workspaceIds } } : {}),
      },
      orderBy: { id: 'asc' },
    });
    let parityOk = 0;
    for (const sub of subs) {
      const items = await this.prisma.subscriptionItem.findMany({
        where: { subscriptionId: sub.id },
      });
      // Already-unified rows are checked against their own mirror (legacy view of the mirror = what a rollback gives)
      const d =
        sub.entitlementEngine === 'UNIFIED'
          ? null
          : this.diff(this.legacyView(sub, items), await this.unifiedView(sub, items, now));
      if (d)
        exceptions.push({
          workspaceId: sub.workspaceId,
          kind: 'ENTITLEMENT_MISMATCH',
          severity: 'ERROR',
          detail: d,
        });
      else parityOk++;
      const live = items.filter((i) => LIVE.includes(i.status));
      const seats = await this.prisma.moduleSeatAssignment.groupBy({
        by: ['moduleCode'],
        where: { workspaceId: sub.workspaceId },
        _count: { _all: true },
      });
      for (const s of seats) {
        const it = live.find((i) => i.moduleCode === s.moduleCode);
        if (!it)
          exceptions.push({
            workspaceId: sub.workspaceId,
            kind: 'ORPHANED_SEAT_ASSIGNMENT',
            severity: 'WARNING',
            detail: { moduleCode: s.moduleCode, assigned: s._count._all },
          });
        else if (s._count._all > it.seats)
          exceptions.push({
            workspaceId: sub.workspaceId,
            kind: 'SEATS_OVER_ASSIGNED',
            severity: 'WARNING',
            detail: { moduleCode: s.moduleCode, assigned: s._count._all, seats: it.seats },
          });
      }
      if (
        sub.basePlanTerms &&
        live.some((i) => i.anchor === 'OWN' && ['PAID_ADDON', 'BUNDLE'].includes(i.source))
      ) {
        exceptions.push({
          workspaceId: sub.workspaceId,
          kind: 'COMPOSED_RENEWAL_PENDING',
          severity: 'WARNING',
          detail: {
            note: 'Base plan + paid modules: combined renewal invoicing is Phase 02.',
            modules: live
              .filter((i) => i.anchor === 'OWN')
              .map((i) => ({ code: i.moduleCode, endsAt: i.endsAt })),
          },
        });
      }
    }

    // Money: wallets, holds, legacy mirror
    for (const issue of await this.ledger.reconcile(
      opts.workspaceIds?.length === 1 ? opts.workspaceIds[0] : undefined,
      now,
    )) {
      if (opts.workspaceIds && !opts.workspaceIds.includes(issue.workspaceId)) continue;
      exceptions.push({
        workspaceId: issue.workspaceId,
        kind: `WALLET_${issue.kind}`,
        severity: issue.kind === 'STALE_HOLD' ? 'WARNING' : 'ERROR',
        detail: { ...issue },
      });
    }
    const wsFilter = opts.workspaceIds ? { workspaceId: { in: opts.workspaceIds } } : {};
    const wallets = await this.prisma.wallet.groupBy({
      by: ['currency', 'kind'],
      where: wsFilter,
      _sum: { balanceMinor: true },
      _count: { _all: true },
    });
    const holds = await this.prisma.walletHold.groupBy({
      by: ['currency'],
      where: { ...wsFilter, status: 'HELD' },
      _sum: { amountMinor: true },
      _count: { _all: true },
    });

    // AI credits: buckets, ledger agreement, open requests and liabilities (kept in their own ledger)
    const accounts = await this.prisma.aiCreditAccount.findMany({ where: wsFilter });
    for (const a of accounts) {
      const total = a.includedNanos + a.trialNanos + a.purchasedNanos;
      if (a.includedNanos < 0n || a.trialNanos < 0n || a.purchasedNanos < 0n) {
        exceptions.push({
          workspaceId: a.workspaceId,
          kind: 'AI_NEGATIVE_BUCKET',
          severity: 'ERROR',
          detail: {
            included: a.includedNanos.toString(),
            trial: a.trialNanos.toString(),
            purchased: a.purchasedNanos.toString(),
          },
        });
      }
      const last = await this.prisma.aiCreditEntry.findFirst({
        where: { workspaceId: a.workspaceId, bucket: { not: 'POSTPAID' } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      if (last && last.balanceAfterNanos !== total) {
        exceptions.push({
          workspaceId: a.workspaceId,
          kind: 'AI_BALANCE_LEDGER_MISMATCH',
          severity: 'ERROR',
          detail: { ledger: last.balanceAfterNanos.toString(), account: total.toString() },
        });
      }
    }
    const aiTotals = await this.prisma.aiCreditAccount.aggregate({
      where: wsFilter,
      _sum: { includedNanos: true, trialNanos: true, purchasedNanos: true },
    });
    const postpaid = await this.prisma.aiCreditEntry.aggregate({
      where: { ...wsFilter, bucket: 'POSTPAID' },
      _sum: { amountNanos: true },
    });
    const pendingAddons = await this.prisma.aiAddonOrder.count({
      where: { ...wsFilter, status: 'PENDING' },
    });
    const pendingAiRequests = await this.prisma.aiBillingRequest.count({
      where: { ...wsFilter, status: 'PENDING' },
    });

    // Orders: a verified payment must have been fulfilled
    const unfulfilled = await this.prisma.payment.findMany({
      where: { ...wsFilter, status: 'SUCCEEDED', fulfilledAt: null },
      select: { id: true, workspaceId: true, purpose: true, amountMinor: true, currency: true },
    });
    for (const p of unfulfilled)
      exceptions.push({
        workspaceId: p.workspaceId,
        kind: 'UNFULFILLED_PAYMENT',
        severity: 'ERROR',
        detail: p,
      });
    const openOrders = await this.prisma.payment.count({
      where: { ...wsFilter, status: { in: ['CREATED', 'PENDING'] } },
    });

    const summary = {
      workspaces: subs.length,
      entitlementParityOk: parityOk,
      engines: {
        unified: subs.filter((s) => s.entitlementEngine === 'UNIFIED').length,
        legacy: subs.filter((s) => s.entitlementEngine !== 'UNIFIED').length,
      },
      wallets: wallets.map((w) => ({
        currency: w.currency,
        bucket: w.kind,
        wallets: w._count._all,
        balanceMinor: w._sum.balanceMinor || 0,
      })),
      openHolds: holds.map((h) => ({
        currency: h.currency,
        holds: h._count._all,
        amountMinor: h._sum.amountMinor || 0,
      })),
      aiCredits: {
        includedNanos: (aiTotals._sum.includedNanos ?? 0n).toString(),
        trialNanos: (aiTotals._sum.trialNanos ?? 0n).toString(),
        purchasedNanos: (aiTotals._sum.purchasedNanos ?? 0n).toString(),
        postpaidLedgerNanos: (postpaid._sum.amountNanos ?? 0n).toString(),
        pendingAddonOrders: pendingAddons,
        pendingAiBillingRequests: pendingAiRequests,
      },
      orders: { unfulfilledPaid: unfulfilled.length, open: openOrders },
    };
    return this.finishRun(run.id, 'VALIDATE', true, {
      processed: subs.length,
      changed: 0,
      exceptions,
      summary,
    });
  }

  /**
   * Phase D. Switches backfilled workspaces whose entitlements are identical under both engines, re-checked under
   * the row lock at the moment of the switch. Mismatches stay on LEGACY and are reported.
   */
  async switch(
    opts: { workspaceIds?: string[]; dryRun?: boolean; startedBy?: string | null } = {},
  ): Promise<RunReport> {
    const dryRun = Boolean(opts.dryRun);
    const run = await this.startRun('SWITCH', dryRun, opts.startedBy);
    const exceptions: MigrationException[] = [];
    const subs = await this.prisma.workspaceSubscription.findMany({
      where: {
        entitlementEngine: 'LEGACY',
        workspace: { type: { not: 'PERSONAL' } },
        ...(opts.workspaceIds ? { workspaceId: { in: opts.workspaceIds } } : {}),
      },
      select: { id: true, workspaceId: true },
      orderBy: { id: 'asc' },
    });
    let changed = 0;
    for (const { id, workspaceId } of subs) {
      const r = await this.prisma.$transaction(async (tx) => {
        const sub = await this.lockSub(tx, id);
        if (sub.entitlementEngine !== 'LEGACY') return 'SKIPPED';
        if (sub.commerceBackfillVersion < COMMERCE_BACKFILL_VERSION) {
          exceptions.push({
            workspaceId,
            kind: 'NOT_BACKFILLED',
            severity: 'ERROR',
            detail: { version: sub.commerceBackfillVersion },
          });
          return 'BLOCKED';
        }
        // The legacy row is the truth until now: refresh the base snapshot from it, then prove parity
        const fresh = {
          ...sub,
          basePlanTerms:
            sub.billingMode === 'MODULAR'
              ? null
              : sub.terms || JSON.stringify(this.subscriptions.legacyTerms(sub.memberLimit)),
        };
        const items = await tx.subscriptionItem.findMany({ where: { subscriptionId: sub.id } });
        const d = this.diff(this.legacyView(sub, items), await this.unifiedView(fresh, items));
        if (d) {
          exceptions.push({
            workspaceId,
            kind: 'ENTITLEMENT_MISMATCH',
            severity: 'ERROR',
            detail: d,
          });
          return 'BLOCKED';
        }
        if (dryRun) return 'WOULD_SWITCH';
        await tx.workspaceSubscription.update({
          where: { id },
          data: { basePlanTerms: fresh.basePlanTerms, entitlementEngine: 'UNIFIED' },
        });
        await tx.entitlementGrantEvent.create({
          data: {
            workspaceId,
            sourceType: fresh.basePlanTerms ? 'BASE_PLAN' : 'PAID_ADDON',
            sourceRef: sub.planCode,
            action: 'ENGINE_SWITCHED',
            before: { engine: 'LEGACY' },
            after: { engine: 'UNIFIED' },
            actorId: opts.startedBy ?? null,
            origin: 'SYSTEM',
            reason: 'Validated parity',
          },
        });
        return 'SWITCHED';
      });
      if (r === 'SWITCHED' || r === 'WOULD_SWITCH') changed++;
      if (r === 'SWITCHED') this.entitlements.invalidate(workspaceId);
    }
    return this.finishRun(run.id, 'SWITCH', dryRun, {
      processed: subs.length,
      changed,
      exceptions,
      summary: { switched: dryRun ? 0 : changed },
    });
  }

  /** Forward-recovery: flips workspaces back to the legacy engine. Keeps every item, grant and ledger row. */
  async rollback(opts: {
    workspaceIds: string[];
    startedBy?: string | null;
    reason: string;
  }): Promise<RunReport> {
    const run = await this.startRun('ROLLBACK', false, opts.startedBy);
    const exceptions: MigrationException[] = [];
    let changed = 0;
    for (const workspaceId of opts.workspaceIds) {
      const done = await this.prisma.$transaction(async (tx) => {
        const head = await tx.workspaceSubscription.findUnique({
          where: { workspaceId },
          select: { id: true },
        });
        if (!head) return false;
        const sub = await this.lockSub(tx, head.id);
        if (sub.entitlementEngine !== 'UNIFIED') return false;
        const live = await tx.subscriptionItem.count({
          where: { subscriptionId: sub.id, status: { in: LIVE } },
        });
        if (sub.basePlanTerms && live) {
          exceptions.push({
            workspaceId,
            kind: 'ROLLBACK_COMPOSED',
            severity: 'WARNING',
            detail: {
              note: 'Legacy engine reads the composed mirror: every module stays, but keys a module also covers need a seat.',
            },
          });
        }
        await tx.workspaceSubscription.update({
          where: { id: sub.id },
          data: { entitlementEngine: 'LEGACY' },
        });
        await tx.entitlementGrantEvent.create({
          data: {
            workspaceId,
            sourceType: 'BASE_PLAN',
            sourceRef: sub.planCode,
            action: 'ENGINE_ROLLED_BACK',
            before: { engine: 'UNIFIED' },
            after: { engine: 'LEGACY' },
            actorId: opts.startedBy ?? null,
            origin: 'SYSTEM',
            reason: opts.reason,
          },
        });
        return true;
      });
      if (done) {
        changed++;
        this.entitlements.invalidate(workspaceId);
      }
    }
    return this.finishRun(run.id, 'ROLLBACK', false, {
      processed: opts.workspaceIds.length,
      changed,
      exceptions,
      summary: { reason: opts.reason },
    });
  }
}
