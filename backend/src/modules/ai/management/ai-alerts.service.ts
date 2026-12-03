import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { MeteringService } from '../../saas/core/metering.service';

/** Workspace alerts that also reach the workspace owner through the notification system. */
const NOTIFY: Partial<Record<AiAlertKind, string>> = {
  BUDGET_THRESHOLD: 'ai.usage_warning',
  QUOTA_THRESHOLD: 'ai.usage_warning',
  BUDGET_EXHAUSTED: 'ai.limit_reached',
  QUOTA_REACHED: 'ai.limit_reached',
  LOW_CREDITS: 'ai.credits_low',
  CREDITS_EXHAUSTED: 'ai.credits_exhausted',
};

export type AiAlertKind =
  | 'BUDGET_THRESHOLD'
  | 'BUDGET_EXHAUSTED'
  | 'LOW_CREDITS'
  | 'CREDITS_EXHAUSTED'
  | 'QUOTA_THRESHOLD'
  | 'QUOTA_REACHED'
  | 'MODEL_UNAVAILABLE'
  | 'KEY_PROBLEM'
  | 'PROVIDER_LOW_CREDITS';

export interface RaiseAlert {
  kind: AiAlertKind;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  workspaceId?: string | null;
  /** One open alert per key; raising the same key again only refreshes it. */
  dedupeKey: string;
  message: string;
  data?: Record<string, unknown>;
}

/** Budget, credit, quota, key and model alerts, shown in Super Admin and, for a workspace's own, in its settings. */
@Injectable()
export class AiAlertsService {
  private readonly logger = new Logger(AiAlertsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly metering?: MeteringService,
  ) {}

  /** Sends a workspace notification for an AI billing event. Never throws. */
  async notify(
    workspaceId: string,
    eventKey: string,
    vars: Record<string, string>,
    dedupe: string,
    fallback: { title: string; body: string },
  ) {
    if (!this.metering) return;
    try {
      await this.metering.notifyBilling(
        workspaceId,
        eventKey,
        { action_url: '/settings?tab=ai-billing', ...vars },
        dedupe,
        fallback,
      );
    } catch (err) {
      this.logger.warn(`AI notification ${eventKey} failed: ${(err as Error).message}`);
    }
  }

  private async notifyAlert(a: RaiseAlert, alertId: string) {
    const event = NOTIFY[a.kind];
    if (!event || !a.workspaceId) return;
    // Per-member quota alerts are about one person; the owner is told only about workspace-wide ones
    if (a.data && typeof a.data.userId === 'string') return;
    await this.notify(
      a.workspaceId,
      event,
      { message: a.message },
      `ai-alert:${alertId}:${a.dedupeKey}`,
      { title: a.kind.includes('CREDITS') ? 'AI credits' : 'AI usage', body: a.message },
    );
  }

  /** Creates the alert once per dedupe key. A RESOLVED alert with the same key is reopened. */
  async raise(a: RaiseAlert): Promise<void> {
    try {
      const existing = await this.prisma.aiAlert.findUnique({ where: { dedupeKey: a.dedupeKey } });
      if (existing) {
        if (existing.status === 'RESOLVED') {
          await this.notifyAlert(a, `${existing.id}:${Date.now()}`);
          await this.prisma.aiAlert.update({
            where: { id: existing.id },
            data: {
              status: 'OPEN',
              message: a.message,
              severity: a.severity,
              dataJson: JSON.stringify(a.data || {}),
              acknowledgedAt: null,
              acknowledgedBy: null,
            },
          });
        }
        return;
      }
      const created = await this.prisma.aiAlert.create({
        data: {
          kind: a.kind,
          severity: a.severity,
          workspaceId: a.workspaceId ?? null,
          dedupeKey: a.dedupeKey,
          message: a.message,
          dataJson: JSON.stringify(a.data || {}),
        },
      });
      await this.notifyAlert(a, created.id);
    } catch (err) {
      // Two settlements raising the same alert at once: the other one created it
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return;
      this.logger.warn(`AI alert could not be recorded: ${(err as Error).message}`);
    }
  }

  /** Closes open alerts whose key starts with the prefix (the condition cleared). */
  async resolve(dedupePrefix: string): Promise<number> {
    const r = await this.prisma.aiAlert.updateMany({
      where: { dedupeKey: { startsWith: dedupePrefix }, status: { not: 'RESOLVED' } },
      data: { status: 'RESOLVED' },
    });
    return r.count;
  }

  async list(q: {
    workspaceId?: string | null;
    status?: string;
    kind?: string;
    limit?: number;
    onlyWorkspace?: boolean;
  }) {
    const where: Prisma.AiAlertWhereInput = {};
    if (q.status) where.status = q.status;
    if (q.kind) where.kind = q.kind;
    if (q.onlyWorkspace) where.workspaceId = q.workspaceId ?? '__none__';
    else if (q.workspaceId) where.workspaceId = q.workspaceId;
    const rows = await this.prisma.aiAlert.findMany({
      where,
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      take: Math.min(200, q.limit || 100),
    });
    const wsIds = [
      ...new Set(rows.map((r) => r.workspaceId).filter((x): x is string => Boolean(x))),
    ];
    const names = new Map(
      (
        await this.prisma.workspace.findMany({
          where: { id: { in: wsIds } },
          select: { id: true, name: true },
        })
      ).map((w) => [w.id, w.name]),
    );
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      severity: r.severity,
      status: r.status,
      message: r.message,
      workspaceId: r.workspaceId,
      workspaceName: r.workspaceId ? names.get(r.workspaceId) || null : null,
      data: safeJson(r.dataJson),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      acknowledgedAt: r.acknowledgedAt,
    }));
  }

  async acknowledge(id: string, userId: string, workspaceId?: string) {
    const r = await this.prisma.aiAlert.updateMany({
      where: { id, status: 'OPEN', ...(workspaceId ? { workspaceId } : {}) },
      data: { status: 'ACKNOWLEDGED', acknowledgedBy: userId, acknowledgedAt: new Date() },
    });
    return { updated: r.count };
  }

  async openCount() {
    return this.prisma.aiAlert.count({ where: { status: 'OPEN' } });
  }
}

function safeJson(s: string): Record<string, unknown> {
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
