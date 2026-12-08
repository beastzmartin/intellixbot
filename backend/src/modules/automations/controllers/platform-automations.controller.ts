import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformAuditService } from '../../saas/core/platform-audit.service';
import {
  Admin,
  AdminContext,
  Can,
  PlatformController,
} from '../../saas/platform/platform-admin.guard';
import { ACTIONS, TRIGGERS } from '../domain/catalog';
import { EXAMPLES } from '../domain/examples';
import { AutomationPolicyDto } from '../dto/automation.dto';
import { AutomationPolicyService } from '../services/automation-policy.service';
import { AutomationRuntimeService } from '../services/automation-runtime.service';

/**
 * Super Admin controls for Automation Studio (Part 2). Aggregates only: counts, health and error reasons per
 * workspace. Never rule contents, run variables, message bodies or credentials of a workspace.
 */
@ApiTags('Platform Administration')
@PlatformController()
@Controller('platform/automations')
export class PlatformAutomationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: AutomationPolicyService,
    private readonly runtime: AutomationRuntimeService,
    private readonly audit: PlatformAuditService,
  ) {}

  @Get()
  @Can('automations.read')
  @ApiOperation({
    summary: 'Policy, catalog, queue health, failures, integration health and usage',
  })
  async overview() {
    const now = new Date();
    const d1 = new Date(now.getTime() - 86_400_000);
    const period = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const [policy, queue, oldest, failed24h, failures, hooks, senders, usage, rules] =
      await Promise.all([
        this.policy.get(),
        this.prisma.automationRun.groupBy({
          by: ['status'],
          where: { mode: 'LIVE', status: { in: ['QUEUED', 'RUNNING', 'WAITING'] } },
          _count: true,
        }),
        this.prisma.automationRun.findFirst({
          where: {
            mode: 'LIVE',
            status: 'QUEUED',
            OR: [{ wakeAt: null }, { wakeAt: { lte: now } }],
          },
          orderBy: { createdAt: 'asc' },
          select: { createdAt: true },
        }),
        this.prisma.automationRun.groupBy({
          by: ['workspaceId'],
          where: { mode: 'LIVE', status: { in: ['FAILED', 'PARTIAL'] }, finishedAt: { gte: d1 } },
          _count: true,
          orderBy: { _count: { workspaceId: 'desc' } },
          take: 20,
        }),
        this.prisma.automationRunStep.groupBy({
          by: ['actionKey', 'error'],
          where: {
            status: { in: ['FAILED', 'UNKNOWN'] },
            finishedAt: { gte: d1 },
            run: { mode: 'LIVE' },
          },
          _count: true,
          orderBy: { _count: { actionKey: 'desc' } },
          take: 20,
        }),
        this.prisma.automationWebhook.aggregate({ _count: true, _sum: { rejectedCount: true } }),
        this.prisma.integrationConnection.groupBy({
          by: ['providerKey', 'status'],
          where: { providerKey: { in: ['WHATSAPP_CLOUD', 'SMTP'] }, scope: 'WORKSPACE' },
          _count: true,
        }),
        this.prisma.usageCounter.findMany({
          where: { metric: 'automation_runs', period },
          orderBy: { value: 'desc' },
          take: 20,
          select: { workspaceId: true, value: true },
        }),
        this.prisma.automationRule.groupBy({ by: ['status'], _count: true }),
      ]);
    const wsIds = Array.from(
      new Set([...failed24h.map((f) => f.workspaceId), ...usage.map((u) => u.workspaceId)]),
    );
    const names = new Map(
      (
        await this.prisma.workspace.findMany({
          where: { id: { in: wsIds } },
          select: { id: true, name: true },
        })
      ).map((w) => [w.id, w.name]),
    );
    return {
      policy,
      catalog: {
        triggers: TRIGGERS.map((t) => ({
          key: t.key,
          label: t.label,
          module: t.module,
          available: t.availability.state === 'AVAILABLE',
        })),
        actions: ACTIONS.map((a) => ({
          key: a.key,
          label: a.label,
          module: a.module,
          available: a.availability.state === 'AVAILABLE',
        })),
        examples: EXAMPLES.map((e) => ({ id: e.id, name: e.name, category: e.category })),
      },
      rules: Object.fromEntries(rules.map((r) => [r.status, r._count])),
      queue: {
        ...Object.fromEntries(queue.map((q) => [q.status, q._count])),
        oldestDueAt: oldest?.createdAt ?? null,
      },
      failingWorkspaces24h: failed24h.map((f) => ({
        workspaceId: f.workspaceId,
        workspace: names.get(f.workspaceId) || 'Deleted workspace',
        failedRuns: f._count,
      })),
      failureReasons24h: failures.map((f) => ({
        actionKey: f.actionKey,
        reason: f.error || 'No reason recorded',
        count: f._count,
      })),
      integrations: {
        webhooks: { endpoints: hooks._count, rejectedCalls: hooks._sum.rejectedCount || 0 },
        connections: senders.map((s) => ({
          provider: s.providerKey,
          status: s.status,
          count: s._count,
        })),
      },
      usageThisMonth: usage.map((u) => ({
        workspaceId: u.workspaceId,
        workspace: names.get(u.workspaceId) || 'Deleted workspace',
        runs: u.value,
      })),
    };
  }

  @Put('policy')
  @Can('automations.manage')
  @ApiOperation({ summary: 'Change the platform automation policy (audited)' })
  async setPolicy(@Admin() a: AdminContext, @Body() dto: AutomationPolicyDto) {
    const { reason, ...patch } = dto;
    const { previous, current } = await this.policy.set(patch);
    await this.audit.log(a, {
      action: 'automations.policy.updated',
      targetType: 'automation_policy',
      previous,
      updated: current,
      reason: reason || null,
    });
    return current;
  }

  @Post('retention/run')
  @HttpCode(200)
  @Can('automations.manage')
  @ApiOperation({ summary: 'Apply run retention now (audited)' })
  async runRetention(@Admin() a: AdminContext) {
    const removed = await this.runtime.applyRetention();
    await this.audit.log(a, {
      action: 'automations.retention.run',
      targetType: 'automation_runs',
      updated: { removed },
    });
    return { removed };
  }
}
