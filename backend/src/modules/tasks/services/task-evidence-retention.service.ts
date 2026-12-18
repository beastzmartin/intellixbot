import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  acquireSystemLease,
  createWorkerInstanceId,
  recordWorkerTelemetry,
  releaseSystemLease,
  sanitizeWorkerError,
} from '../../../core/database/worker-lease.util';
import { readEvidenceRules } from '../domain/evidence-rules';
import { evidenceRetentionDue, isRetentionExpired, redactEvidenceForRetention } from '../domain/evidence-retention';

export interface EvidenceRetentionResult {
  at: string;
  mode: 'REPORT' | 'APPLY';
  proofsDue: number;
  proofsExpired: number;
  attachmentsHidden: number;
  tasksScanned?: number;
  skippedDueToLease?: boolean;
}

const EVIDENCE_RETENTION_LEASE_KEY = 'ops.evidenceRetentionLease';
const EVIDENCE_RETENTION_CURSOR_KEY = 'ops.evidenceRetentionCursor';
const EVIDENCE_RETENTION_LEASE_TTL_MS = 300_000;

/**
 * Applies the `retentionDays` set in a task's completion-evidence rules (see evidence-retention.ts).
 * Report-only unless EVIDENCE_RETENTION_MODE=apply: the default never changes data, it only counts
 * what would expire. Apply mode soft-deletes the proof's attachment rows (files stay in storage) and
 * redacts the evidence values; proofs on review hold are never touched.
 */
@Injectable()
export class TaskEvidenceRetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TaskEvidenceRetentionService.name);
  private readonly instanceId = createWorkerInstanceId('evd-retention');
  private timer: NodeJS.Timeout | null = null;
  private tickInFlight = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return;
    this.timer = setInterval(() => {
      if (this.tickInFlight) return;
      this.tickInFlight = true;
      void this.sweep()
        .catch((e) => this.logger.warn(`Evidence retention sweep failed: ${sanitizeWorkerError(e)}`))
        .finally(() => {
          this.tickInFlight = false;
        });
    }, 12 * 3_600_000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(
    now = new Date(),
    mode: 'REPORT' | 'APPLY' = this.configuredMode(),
    options?: { batchSize?: number; maxTasks?: number; ownerId?: string },
  ): Promise<EvidenceRetentionResult> {
    const result: EvidenceRetentionResult = {
      at: now.toISOString(),
      mode,
      proofsDue: 0,
      proofsExpired: 0,
      attachmentsHidden: 0,
      tasksScanned: 0,
    };
    const startedMs = Date.now();
    const executionId = randomUUID();
    const ownerId = options?.ownerId || this.instanceId;
    const lease = await acquireSystemLease(this.prisma, {
      key: EVIDENCE_RETENTION_LEASE_KEY,
      ownerId,
      executionId,
      ttlMs: EVIDENCE_RETENTION_LEASE_TTL_MS,
      now,
      description: 'Distributed lease for completion-evidence retention sweep',
    });
    if (!lease) {
      return { ...result, skippedDueToLease: true };
    }

    const batchSize = Math.max(1, Math.min(500, Number(options?.batchSize || 200)));
    const maxTasks = Math.max(1, Number(options?.maxTasks || 10_000));
    const hasSqlSupport = typeof this.prisma.$queryRaw === 'function';
    let lastError: string | null = null;

    try {
      let cursorTaskId = await this.readCursor();
      let exhausted = false;

      while ((result.tasksScanned || 0) < maxTasks) {
        const take = Math.min(batchSize, maxTasks - (result.tasksScanned || 0));
        let tasks = await this.prisma.task.findMany({
          where: {
            completionEvidenceRules: { contains: '"retentionDays"' },
            ...(cursorTaskId ? { id: { gt: cursorTaskId } } : {}),
          },
          select: { id: true, workspaceId: true, completionEvidenceRules: true },
          orderBy: { id: 'asc' },
          take,
        });

        // Wrapped past end: if starting from a non-null cursor yielded 0 tasks, restart from head once
        if (tasks.length === 0 && cursorTaskId) {
          cursorTaskId = null;
          await this.writeCursor(null);
          if ((result.tasksScanned || 0) === 0) {
            tasks = await this.prisma.task.findMany({
              where: { completionEvidenceRules: { contains: '"retentionDays"' } },
              select: { id: true, workspaceId: true, completionEvidenceRules: true },
              orderBy: { id: 'asc' },
              take,
            });
          }
        }

        if (tasks.length === 0) {
          exhausted = true;
          break;
        }

        for (const task of tasks) {
          result.tasksScanned = (result.tasksScanned || 0) + 1;
          cursorTaskId = task.id;
          const days = readEvidenceRules(task.completionEvidenceRules)?.retentionDays;
          if (!days) continue;

          const proofs = await this.prisma.taskCompletionProof.findMany({
            where: {
              taskId: task.id,
              workspaceId: task.workspaceId,
              status: { in: ['APPROVED', 'REJECTED', 'SUPERSEDED'] },
              OR: [{ evidenceJson: null }, { evidenceJson: { not: { contains: '"expiredAt"' } } }],
            },
            select: { id: true, status: true, submittedAt: true, reviewedAt: true, evidenceJson: true, attachmentsJson: true },
            orderBy: [{ reviewedAt: 'asc' }, { submittedAt: 'asc' }, { id: 'asc' }],
          });

          for (const proof of proofs) {
            if (!evidenceRetentionDue(proof, days, now)) continue;
            result.proofsDue++;
            if (mode !== 'APPLY') continue;
            const ids = this.attachmentIds(proof.attachmentsJson, proof.evidenceJson);

            await this.prisma.$transaction(async (tx) => {
              let target = proof;
              if (hasSqlSupport && typeof (tx as any).$queryRaw === 'function') {
                const locked = await (tx as any).$queryRaw<
                  Array<{ id: string; status: string; submittedAt: Date; reviewedAt: Date | null; evidenceJson: string | null }>
                >`
                  SELECT "id", "status", "submitted_at" AS "submittedAt", "reviewed_at" AS "reviewedAt", "evidence_json" AS "evidenceJson"
                  FROM "task_completion_proofs"
                  WHERE "id" = ${proof.id}
                  FOR UPDATE SKIP LOCKED
                `;
                if (!locked || locked.length === 0) return;
                target = locked[0] as any;
                if (isRetentionExpired(target) || !evidenceRetentionDue(target, days, now)) return;
              }
              if (ids.length) {
                const r = await tx.taskAttachment.updateMany({
                  where: { id: { in: ids }, taskId: task.id, workspaceId: task.workspaceId, deletedAt: null },
                  data: { deletedAt: now },
                });
                result.attachmentsHidden += r.count;
              }
              await tx.taskCompletionProof.update({
                where: { id: target.id },
                data: { evidenceJson: redactEvidenceForRetention(target.evidenceJson, now) },
              });
              result.proofsExpired++;
            });
          }
        }

        if (tasks.length < take) {
          exhausted = true;
          break;
        }
      }

      await this.writeCursor(exhausted ? null : cursorTaskId);

      if (result.proofsDue) {
        this.logger.log(
          `Evidence retention (${mode}): ${result.proofsDue} due, ${result.proofsExpired} expired, ${result.attachmentsHidden} attachments hidden`,
        );
      }
      return result;
    } catch (err: any) {
      lastError = sanitizeWorkerError(err);
      throw err;
    } finally {
      await releaseSystemLease(this.prisma, lease, new Date()).catch(() => false);
      await recordWorkerTelemetry(this.prisma, {
        workerKey: 'evidence_retention',
        instanceId: ownerId,
        executionId,
        lastRunAt: now.toISOString(),
        lastDurationMs: Date.now() - startedMs,
        lastSuccessAt: lastError ? undefined : now.toISOString(),
        lastError,
        claimedCount: result.proofsDue,
        processedCount: result.proofsExpired,
        failedCount: lastError ? 1 : 0,
        recoveredStaleCount: 0,
      });
    }
  }

  private async readCursor(): Promise<string | null> {
    if (typeof this.prisma?.systemSetting?.findUnique !== 'function') return null;
    try {
      const row = await this.prisma.systemSetting.findUnique({ where: { key: EVIDENCE_RETENTION_CURSOR_KEY } });
      return row?.value?.trim() || null;
    } catch {
      return null;
    }
  }

  private async writeCursor(cursorId: string | null): Promise<void> {
    if (typeof this.prisma?.systemSetting?.upsert !== 'function') return;
    try {
      await this.prisma.systemSetting.upsert({
        where: { key: EVIDENCE_RETENTION_CURSOR_KEY },
        create: {
          key: EVIDENCE_RETENTION_CURSOR_KEY,
          value: cursorId || '',
          description: 'Keyset cursor for incremental evidence retention sweep progress',
        },
        update: { value: cursorId || '' },
      });
    } catch {
      // Non-critical progress checkpoint
    }
  }

  private configuredMode(): 'REPORT' | 'APPLY' {
    return String(process.env.EVIDENCE_RETENTION_MODE || '').toLowerCase() === 'apply' ? 'APPLY' : 'REPORT';
  }

  private attachmentIds(attachmentsJson: string | null, evidenceJson: string | null): string[] {
    const ids = new Set<string>();
    try {
      for (const a of JSON.parse(attachmentsJson || '[]') || []) if (a?.attachmentId) ids.add(String(a.attachmentId));
    } catch {
      /* malformed: nothing to hide */
    }
    try {
      const sig = JSON.parse(evidenceJson || '{}')?.signature;
      if (sig?.attachmentId) ids.add(String(sig.attachmentId));
    } catch {
      /* ignore */
    }
    return Array.from(ids);
  }
}
