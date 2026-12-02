import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, Inject, forwardRef } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalActionsService } from './approval-actions.service';
import { ApprovalEngineService } from './approval-engine.service';
import { ApprovalRulesService } from './approval-rules.service';
import { OPEN } from './approval-support';

/**
 * Time-based work, driven only by what is stored in PostgreSQL: deadlines, reminders, escalations, waits, retries,
 * ended delegations and reviewers who left. A restart continues where the last run stopped; two servers may run it at
 * once because every step locks its request and is logged once.
 */
@Injectable()
export class ApprovalWorkerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ApprovalWorkerService.name);
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private last = 0;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => ApprovalEngineService)) private readonly engine: ApprovalEngineService,
    @Inject(forwardRef(() => ApprovalRulesService)) private readonly rules: ApprovalRulesService,
    @Inject(forwardRef(() => ApprovalActionsService)) private readonly actions: ApprovalActionsService,
  ) {}

  async onApplicationBootstrap() {
    await this.rules.convertLegacy().catch((e) => this.logger.warn(`Earlier approval rules could not be converted yet: ${e.message}`));
    await this.engine.adoptLegacy().catch((e) => this.logger.warn(`Earlier approval requests could not be continued yet: ${e.message}`));
    if (process.env.NODE_ENV === 'test') return; // Tests call tick() themselves
    this.timer = setInterval(() => void this.tick(), 10_000);
    this.timer.unref?.();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const guard = async (what: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (e: any) {
        this.logger.warn(`${what}: ${e.message}`);
      }
    };
    try {
      const due = await this.prisma.approvalRequestStage.findMany({ where: { status: { in: ['ACTIVE', 'WAITING'] }, nextActionAt: { lte: now } }, select: { id: true }, orderBy: { nextActionAt: 'asc' }, take: 50 });
      for (const s of due) await guard(`Deadline of level ${s.id}`, () => this.engine.runDue(s.id));
      await guard('Actions', () => this.actions.recover());
      if (now.getTime() - this.last >= 30_000 || process.env.NODE_ENV === 'test') {
        this.last = now.getTime();
        await guard('Delegations', () => this.prisma.approvalDelegation.updateMany({ where: { isActive: true, endDate: { lte: now } }, data: { isActive: false } }));
        const seats = await this.prisma.$queryRaw<Array<{ id: string }>>`
          SELECT a.id FROM approval_stage_approvers a
          JOIN approval_request_stages s ON s.id = a.stage_id AND s.status = 'ACTIVE'
          JOIN users u ON u.id = a.user_id
          LEFT JOIN workspace_memberships m ON m.workspace_id = a.workspace_id AND m.user_id = a.user_id
          LEFT JOIN employees e ON e.membership_id = m.id AND e.deleted_at IS NULL
          LEFT JOIN approval_delegations d ON d.id = a.delegation_id
          WHERE a.status = 'PENDING' AND (
            u.status <> 'ACTIVE' OR u.deleted_at IS NOT NULL
            OR (NOT a.is_external AND (m.id IS NULL OR m.status <> 'ACTIVE' OR m.expires_at < now() OR e.status IN ('SUSPENDED', 'DEACTIVATED', 'TERMINATED')))
            OR (a.delegation_id IS NOT NULL AND (d.id IS NULL OR NOT d.is_active OR d.end_date <= now()))
          ) LIMIT 100`;
        for (const s of seats) await guard(`Reviewer ${s.id}`, () => this.engine.repairSeat(s.id));
        // An archived or deleted task is not reviewed any further
        const orphans = await this.prisma.approvalRequest.findMany({
          where: { engineVersion: { gte: 2 }, status: { in: [...OPEN, 'CHANGES_REQUESTED'] }, taskId: { not: null }, task: { deletedAt: { not: null } } },
          select: { id: true, requestedById: true },
          take: 50,
        });
        for (const r of orphans) await guard(`Request ${r.id}`, () => this.engine.close(r.requestedById, r.id, 'CANCELLED', 'The task was deleted.'));
      }
    } catch (e: any) {
      this.logger.warn(`Approval worker: ${e.message}`);
    } finally {
      this.busy = false;
    }
  }
}
