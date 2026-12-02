import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { IntegrationJob } from '@prisma/client';
import * as os from 'os';
import { PrismaService } from '../../../core/database/prisma.service';
import { sanitizeIntegrationError } from './hub-util';

export type JobHandler = (job: IntegrationJob, payload: Record<string, any>) => Promise<Record<string, unknown> | void>;

/** Thrown by a handler when retrying cannot help (bad configuration, revoked access). */
export class PermanentJobError extends Error {}

export const JOB_LEASE_MS = 5 * 60_000;

export function retryDelayMs(attempt: number): number {
  // 30 s, 1 min, 2 min, 4 min, 8 min ... capped at 1 hour, with up to 20 % jitter
  const base = Math.min(3_600_000, 30_000 * Math.pow(2, Math.max(0, attempt - 1)));
  return Math.round(base * (1 + Math.random() * 0.2));
}

/**
 * Durable integration queue in PostgreSQL. Jobs are claimed with a conditional update (safe across servers),
 * deduplicated by key while waiting, leased while running and retried with exponential backoff.
 */
@Injectable()
export class HubJobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HubJobsService.name);
  private readonly handlers = new Map<string, JobHandler>();
  private readonly workerId = `${os.hostname()}:${process.pid}`;
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.INTEGRATION_WORKER_ENABLED === 'false') return;
    this.timer = setInterval(() => void this.tick(), 3_000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  register(kind: string, handler: JobHandler) {
    this.handlers.set(kind, handler);
  }

  /** Adds a job unless an identical one is already waiting. Returns the waiting job. */
  async enqueue(params: {
    kind: string;
    connectionId?: string | null;
    workspaceId?: string | null;
    dedupeKey?: string | null;
    payload?: Record<string, unknown>;
    delayMs?: number;
    maxAttempts?: number;
    createdBy?: string | null;
  }): Promise<IntegrationJob> {
    const runAfter = new Date(Date.now() + (params.delayMs || 0));
    if (params.dedupeKey) {
      const waiting = await this.prisma.integrationJob.findFirst({ where: { dedupeKey: params.dedupeKey, status: 'PENDING' } });
      if (waiting) {
        // Keep the earliest start time and the newest payload
        return this.prisma.integrationJob.update({
          where: { id: waiting.id },
          data: { payloadJson: JSON.stringify(params.payload || {}), runAfter: waiting.runAfter < runAfter ? waiting.runAfter : runAfter },
        });
      }
    }
    try {
      return await this.prisma.integrationJob.create({
        data: {
          kind: params.kind,
          connectionId: params.connectionId || null,
          workspaceId: params.workspaceId || null,
          dedupeKey: params.dedupeKey || null,
          payloadJson: JSON.stringify(params.payload || {}),
          maxAttempts: params.maxAttempts || 6,
          runAfter,
          createdBy: params.createdBy || null,
        },
      });
    } catch (err: any) {
      // Another server queued the same work a moment ago
      if (err?.code === 'P2002' && params.dedupeKey) {
        return this.prisma.integrationJob.findFirstOrThrow({ where: { dedupeKey: params.dedupeKey, status: 'PENDING' } });
      }
      throw err;
    }
  }

  async tick(limit = 20): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    let processed = 0;
    try {
      const now = new Date();
      // Jobs a stopped server left half-way go back to the queue
      await this.prisma.integrationJob.updateMany({
        where: { status: 'PROCESSING', lockedAt: { lt: new Date(now.getTime() - JOB_LEASE_MS) } },
        data: { status: 'FAILED', lockedBy: null, lockedAt: null, lastError: 'The worker stopped before finishing; retrying.' },
      });
      const due = await this.prisma.integrationJob.findMany({
        where: { status: { in: ['PENDING', 'FAILED'] }, runAfter: { lte: now } },
        orderBy: { runAfter: 'asc' },
        take: limit,
        select: { id: true },
      });
      for (const { id } of due) {
        if (await this.runOne(id)) processed++;
      }
    } catch (err: any) {
      this.logger.warn(`Integration worker: ${err.message}`);
    } finally {
      this.busy = false;
    }
    return processed;
  }

  /** Processes every due job until the queue is empty (tests and manual resync). */
  async drain(maxRounds = 20): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxRounds; i++) {
      const n = await this.tick(50);
      total += n;
      if (n === 0) break;
    }
    return total;
  }

  private async runOne(id: string): Promise<boolean> {
    const now = new Date();
    const claim = await this.prisma.integrationJob.updateMany({
      where: { id, status: { in: ['PENDING', 'FAILED'] }, runAfter: { lte: now } },
      data: { status: 'PROCESSING', lockedBy: this.workerId, lockedAt: now, startedAt: now, attempts: { increment: 1 } },
    });
    if (claim.count === 0) return false;
    const job = await this.prisma.integrationJob.findUnique({ where: { id } });
    if (!job) return false;
    const handler = this.handlers.get(job.kind);
    if (!handler) {
      await this.finish(job, 'DEAD', null, `No handler for ${job.kind}`);
      return true;
    }
    let payload: Record<string, any> = {};
    try {
      payload = JSON.parse(job.payloadJson || '{}');
    } catch {
      payload = {};
    }
    try {
      const result = await handler(job, payload);
      await this.finish(job, 'SUCCEEDED', result || null, null);
    } catch (err: any) {
      const message = sanitizeIntegrationError(err);
      if (err instanceof PermanentJobError || job.attempts >= job.maxAttempts) {
        await this.finish(job, 'DEAD', null, message);
      } else {
        await this.prisma.integrationJob.update({
          where: { id: job.id },
          data: {
            status: 'FAILED',
            lockedBy: null,
            lockedAt: null,
            lastError: message,
            runAfter: new Date(Date.now() + retryDelayMs(job.attempts)),
          },
        });
      }
    }
    return true;
  }

  private async finish(job: IntegrationJob, status: 'SUCCEEDED' | 'DEAD', result: unknown, error: string | null) {
    await this.prisma.integrationJob.update({
      where: { id: job.id },
      data: {
        status,
        lockedBy: null,
        lockedAt: null,
        finishedAt: new Date(),
        lastError: error,
        resultJson: result ? JSON.stringify(result).slice(0, 4000) : null,
      },
    });
  }

  async retry(jobId: string) {
    try {
      return await this.prisma.integrationJob.updateMany({
        where: { id: jobId, status: { in: ['DEAD', 'FAILED'] } },
        data: { status: 'PENDING', runAfter: new Date(), attempts: 0, lastError: null },
      });
    } catch (err: any) {
      // The same work is already waiting in the queue; this copy is no longer needed
      if (err?.code === 'P2002') {
        await this.prisma.integrationJob.update({ where: { id: jobId }, data: { status: 'CANCELLED', finishedAt: new Date() } });
        return { count: 1 };
      }
      throw err;
    }
  }

  async cancelForConnection(connectionId: string) {
    await this.prisma.integrationJob.updateMany({
      where: { connectionId, status: { in: ['PENDING', 'FAILED'] } },
      data: { status: 'CANCELLED', finishedAt: new Date() },
    });
  }
}
