import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { readEvidenceRules } from '../domain/evidence-rules';
import { evidenceRetentionDue, redactEvidenceForRetention } from '../domain/evidence-retention';

export interface EvidenceRetentionResult {
  at: string;
  mode: 'REPORT' | 'APPLY';
  proofsDue: number;
  proofsExpired: number;
  attachmentsHidden: number;
}

/**
 * Applies the `retentionDays` set in a task's completion-evidence rules (see evidence-retention.ts).
 * Report-only unless EVIDENCE_RETENTION_MODE=apply: the default never changes data, it only counts
 * what would expire. Apply mode soft-deletes the proof's attachment rows (files stay in storage) and
 * redacts the evidence values; proofs on review hold are never touched.
 */
@Injectable()
export class TaskEvidenceRetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TaskEvidenceRetentionService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      void this.sweep().catch((e) => this.logger.warn(`Evidence retention sweep failed: ${e?.message}`));
    }, 12 * 3_600_000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(now = new Date(), mode: 'REPORT' | 'APPLY' = this.configuredMode()): Promise<EvidenceRetentionResult> {
    const result: EvidenceRetentionResult = { at: now.toISOString(), mode, proofsDue: 0, proofsExpired: 0, attachmentsHidden: 0 };
    if (this.running) return result;
    this.running = true;
    try {
      const tasks = await this.prisma.task.findMany({
        where: { completionEvidenceRules: { contains: '"retentionDays"' } },
        select: { id: true, workspaceId: true, completionEvidenceRules: true },
        take: 500,
      });
      for (const task of tasks) {
        const days = readEvidenceRules(task.completionEvidenceRules)?.retentionDays;
        if (!days) continue;
        const proofs = await this.prisma.taskCompletionProof.findMany({
          where: { taskId: task.id, workspaceId: task.workspaceId, status: { in: ['APPROVED', 'REJECTED', 'SUPERSEDED'] } },
          select: { id: true, status: true, submittedAt: true, reviewedAt: true, evidenceJson: true, attachmentsJson: true },
        });
        for (const proof of proofs) {
          if (!evidenceRetentionDue(proof, days, now)) continue;
          result.proofsDue++;
          if (mode !== 'APPLY') continue;
          const ids = this.attachmentIds(proof.attachmentsJson, proof.evidenceJson);
          await this.prisma.$transaction(async (tx) => {
            if (ids.length) {
              const r = await tx.taskAttachment.updateMany({
                where: { id: { in: ids }, taskId: task.id, workspaceId: task.workspaceId, deletedAt: null },
                data: { deletedAt: now },
              });
              result.attachmentsHidden += r.count;
            }
            await tx.taskCompletionProof.update({
              where: { id: proof.id },
              data: { evidenceJson: redactEvidenceForRetention(proof.evidenceJson, now) },
            });
          });
          result.proofsExpired++;
        }
      }
      if (result.proofsDue) {
        this.logger.log(
          `Evidence retention (${mode}): ${result.proofsDue} due, ${result.proofsExpired} expired, ${result.attachmentsHidden} attachments hidden`,
        );
      }
      return result;
    } finally {
      this.running = false;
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
