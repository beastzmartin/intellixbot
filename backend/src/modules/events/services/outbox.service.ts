import { assertNotSimulated } from '../../../common/simulation/simulation-guard';
import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DomainEvent } from '../interfaces/domain-event.interface';
import { v4 as uuidv4 } from 'uuid';
import { Prisma } from '@prisma/client';
import { currentAutomationOrigin, originData } from '../automation-origin.context';
import {
  createWorkerInstanceId,
  recordWorkerTelemetry,
  sanitizeWorkerError,
} from '../../../core/database/worker-lease.util';

export type EventHandler = (event: DomainEvent) => Promise<void>;

const OUTBOX_LEASE_MS = 120_000;
const OUTBOX_BATCH_SIZE = 25;
const OUTBOX_MAX_ATTEMPTS = 5;
const OUTBOX_MAX_BATCHES_PER_PASS = 8;

@Injectable()
export class OutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxService.name);
  private readonly instanceId = createWorkerInstanceId('outbox');
  private handlers: Map<string, EventHandler[]> = new Map();
  private pollInterval: NodeJS.Timeout | null = null;
  private isProcessing = false;
  private tickInFlight = false;
  private inFlight: Promise<number> | null = null;
  private devModeLogged = false;
  private dispatchedEventIds = new Set<string>();
  private lastRecovery = 0;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    // Start background poller every 1000ms without queuing overlapping timer ticks
    this.pollInterval = setInterval(() => {
      if (this.inFlight || this.tickInFlight) return;
      this.tickInFlight = true;
      this.processPendingEvents()
        .catch((err) => {
          this.logger.error(`Outbox processing failed: ${sanitizeWorkerError(err)}`, err.stack);
        })
        .finally(() => {
          this.tickInFlight = false;
        });
    }, 1000);
    this.pollInterval.unref?.();
  }

  onModuleDestroy() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }

  /**
   * Register a domain event consumer (e.g. Realtime Gateway or Notification Engine).
   */
  subscribe(eventType: string | '*', handler: EventHandler) {
    const list = this.handlers.get(eventType) || [];
    list.push(handler);
    this.handlers.set(eventType, list);
  }

  /**
   * Helper to construct and durably persist an event within a transaction or standalone.
   * Standalone events are persisted as PENDING first and transition to PUBLISHED only after
   * registered handlers succeed, ensuring handler failures remain retryable with bounded backoff.
   */
  async recordEvent(
    event: Omit<DomainEvent, 'eventId' | 'occurredAt' | 'eventVersion' | 'resourceVersion'> & {
      eventId?: string;
      occurredAt?: string;
      eventVersion?: number;
      resourceVersion?: number;
    },
    prismaTx?: Prisma.TransactionClient,
  ): Promise<DomainEvent> {
    assertNotSimulated('outbox');
    const client = prismaTx || this.prisma;
    // Events caused by an Automation Studio step carry its origin (loop prevention, chain depth)
    const stamped = originData(currentAutomationOrigin(), event.data);
    if (stamped) event = { ...event, data: stamped };
    const fullEvent: DomainEvent = {
      eventId: event.eventId || uuidv4(),
      eventType: event.eventType,
      eventVersion: event.eventVersion || 1,
      occurredAt: event.occurredAt || new Date().toISOString(),
      organizationId: event.organizationId || null,
      workspaceId: event.workspaceId,
      actorId: event.actorId || null,
      resourceType: event.resourceType,
      resourceId: event.resourceId,
      resourceVersion: event.resourceVersion || 1,
      correlationId: event.correlationId || uuidv4(),
      data: event.data,
    };

    const canPersist = typeof client?.outboxEvent?.create === 'function';
    let persisted = false;
    if (canPersist) {
      try {
        await client.outboxEvent.create({
          data: {
            id: fullEvent.eventId,
            eventType: fullEvent.eventType,
            eventVersion: fullEvent.eventVersion,
            organizationId: fullEvent.organizationId,
            workspaceId: fullEvent.workspaceId,
            aggregateType: fullEvent.resourceType.toUpperCase(),
            aggregateId: fullEvent.resourceId,
            aggregateVersion: fullEvent.resourceVersion,
            payload: JSON.stringify(fullEvent),
            status: 'PENDING',
            processedAt: null,
            availableAt: new Date(),
          },
        });
        persisted = true;
      } catch (err: any) {
        // Inside a transaction the change and its event belong together
        if (prismaTx) throw err;
        // Duplicate eventId was already durably recorded
        if (err?.code === 'P2002') {
          this.logger.debug(`Skipped duplicate outbox event ${fullEvent.eventId}`);
          return fullEvent;
        }
        this.logger.warn(`Failed to persist outbox event ${fullEvent.eventId}: ${sanitizeWorkerError(err)}`);
        return fullEvent;
      }
    }

    if (!prismaTx) {
      await this.dispatchStandaloneNow(fullEvent, persisted, !canPersist);
    }

    return fullEvent;
  }

  private async dispatchStandaloneNow(
    fullEvent: DomainEvent,
    persisted: boolean,
    allowUnpersistedMock = false,
  ): Promise<void> {
    if (!persisted && !allowUnpersistedMock) return;
    const completedIndices = new Set<number>();
    const hasSqlSupport =
      typeof this.prisma.$queryRaw === 'function' && typeof this.prisma.outboxEvent?.updateMany === 'function';
    const executionId = uuidv4();
    const leaseUntil = new Date(Date.now() + OUTBOX_LEASE_MS);

    if (persisted && typeof this.prisma.outboxEvent?.updateMany === 'function') {
      let claim: { count: number };
      try {
        claim = await this.prisma.outboxEvent.updateMany({
          where: { id: fullEvent.eventId, status: 'PENDING' },
          data: {
            status: 'PROCESSING',
            attempts: { increment: 1 },
            ...(hasSqlSupport ? { availableAt: leaseUntil } : {}),
          },
        });
      } catch (err: any) {
        this.logger.warn(
          `Outbox claim failed for ${fullEvent.eventId}; leaving PENDING for poller: ${sanitizeWorkerError(err)}`,
        );
        return;
      }
      if (!claim || claim.count === 0) {
        // Already claimed by background poller worker
        return;
      }
    }

    try {
      await this.dispatchToHandlers(fullEvent, completedIndices, executionId);
      if (persisted) {
        if (hasSqlSupport) {
          const fin = await this.prisma.outboxEvent
            .updateMany({
              where: { id: fullEvent.eventId, status: 'PROCESSING', attempts: 1, availableAt: leaseUntil },
              data: { status: 'PUBLISHED', processedAt: new Date(), lastErrorCode: null },
            })
            .catch(() => ({ count: 0 }));
          if (!fin || fin.count === 0) {
            this.logger.warn(`Outbox standalone lease lost before publishing ${fullEvent.eventId} (exec=${executionId})`);
          }
        } else if (typeof this.prisma.outboxEvent?.update === 'function') {
          await this.prisma.outboxEvent
            .update({
              where: { id: fullEvent.eventId },
              data: { status: 'PUBLISHED', processedAt: new Date(), lastErrorCode: null },
            })
            .catch(() => null);
        }
      }
    } catch (err: any) {
      const errMsg = sanitizeWorkerError(err) || 'DISPATCH_ERROR';
      this.logger.warn(
        `Immediate dispatch failed for outbox event ${fullEvent.eventId} (${fullEvent.eventType}): ${errMsg}`,
      );
      if (persisted) {
        const retryAt = new Date(Date.now() + 4000);
        const failData = {
          status: 'FAILED',
          availableAt: retryAt,
          lastErrorCode: errMsg.slice(0, 200),
          payload: JSON.stringify({
            ...fullEvent,
            __completedHandlerIndices: Array.from(completedIndices),
          }),
        };
        if (hasSqlSupport) {
          await this.prisma.outboxEvent
            .updateMany({
              where: { id: fullEvent.eventId, status: 'PROCESSING', attempts: 1, availableAt: leaseUntil },
              data: failData,
            })
            .catch(() => null);
        } else if (typeof this.prisma.outboxEvent?.update === 'function') {
          await this.prisma.outboxEvent
            .update({
              where: { id: fullEvent.eventId },
              data: failData,
            })
            .catch(() => null);
        }
      }
    }
  }

  /**
   * Poll and process pending outbox events with exponential backoff and single-flight concurrency control.
   */
  async processPendingEvents(): Promise<number> {
    while (this.inFlight) {
      await this.inFlight;
    }
    const run = this.executePendingBatch();
    this.inFlight = run;
    try {
      return await run;
    } finally {
      if (this.inFlight === run) {
        this.inFlight = null;
      }
    }
  }

  private async executePendingBatch(): Promise<number> {
    if (this.isProcessing) return 0;
    this.isProcessing = true;
    const startedMs = Date.now();
    const executionId = uuidv4();
    let totalProcessed = 0;
    let totalClaimed = 0;
    let totalFailed = 0;
    let recoveredStale = 0;
    let deadLettered = 0;
    let batchError: string | null = null;

    try {
      const hasSqlSupport =
        typeof this.prisma.$queryRaw === 'function' && typeof this.prisma.outboxEvent?.updateMany === 'function';

      if (hasSqlSupport) {
        const now = new Date();
        const staleUpdatedCutoff = new Date(now.getTime() - OUTBOX_LEASE_MS);
        const nowIso = now.toISOString();
        const staleUpdatedCutoffIso = staleUpdatedCutoff.toISOString();
        const recRows = await this.prisma.$queryRaw<
          Array<{ recoveredCount: number; deadLetteredCount: number }>
        >`
          WITH expired AS (
            SELECT "id", "attempts"
            FROM "outbox_events"
            WHERE "status" = 'PROCESSING'
              AND ("available_at" <= (${nowIso})::timestamp OR "updated_at" < (${staleUpdatedCutoffIso})::timestamp)
            FOR UPDATE SKIP LOCKED
          ),
          dead AS (
            UPDATE "outbox_events" o
            SET "status" = 'DEAD_LETTER',
                "last_error_code" = 'MAX_ATTEMPTS_EXCEEDED',
                "updated_at" = (${nowIso})::timestamp
            FROM expired e
            WHERE o."id" = e."id" AND e."attempts" >= ${OUTBOX_MAX_ATTEMPTS}
            RETURNING o."id"
          ),
          recoverable AS (
            UPDATE "outbox_events" o
            SET "status" = 'FAILED',
                "last_error_code" = 'STALE_WORKER_LOCK',
                "available_at" = (${nowIso})::timestamp,
                "updated_at" = (${nowIso})::timestamp
            FROM expired e
            WHERE o."id" = e."id" AND e."attempts" < ${OUTBOX_MAX_ATTEMPTS}
            RETURNING o."id"
          )
          SELECT
            (SELECT count(*)::int FROM recoverable) AS "recoveredCount",
            (SELECT count(*)::int FROM dead) AS "deadLetteredCount"
        `;
        recoveredStale = Number(recRows?.[0]?.recoveredCount || 0);
        deadLettered = Number(recRows?.[0]?.deadLetteredCount || 0);

        for (let pass = 0; pass < OUTBOX_MAX_BATCHES_PER_PASS; pass++) {
          const passNow = new Date();
          const leaseUntil = new Date(passNow.getTime() + OUTBOX_LEASE_MS);
          const passNowIso = passNow.toISOString();
          const leaseUntilIso = leaseUntil.toISOString();
          const claimedRows = await this.prisma.$queryRaw<
            Array<{ id: string; payload: string; attempts: number; availableAt: Date }>
          >`
            UPDATE "outbox_events" o
            SET "status" = 'PROCESSING',
                "attempts" = o."attempts" + 1,
                "available_at" = (${leaseUntilIso})::timestamp,
                "updated_at" = (${passNowIso})::timestamp
            FROM (
              SELECT "id"
              FROM "outbox_events"
              WHERE "status" IN ('PENDING', 'FAILED')
                AND "attempts" < ${OUTBOX_MAX_ATTEMPTS}
                AND "available_at" <= (${passNowIso})::timestamp
              ORDER BY "available_at" ASC, "created_at" ASC
              LIMIT ${OUTBOX_BATCH_SIZE}
              FOR UPDATE SKIP LOCKED
            ) c
            WHERE o."id" = c."id"
            RETURNING
              o."id" AS "id",
              o."payload" AS "payload",
              o."attempts" AS "attempts",
              o."available_at" AS "availableAt"
          `;
          if (!claimedRows || claimedRows.length === 0) break;
          totalClaimed += claimedRows.length;

          for (const record of claimedRows) {
            const parsedEnvelope = JSON.parse(record.payload);
            const completedIndices = new Set<number>(
              Array.isArray(parsedEnvelope.__completedHandlerIndices) ? parsedEnvelope.__completedHandlerIndices : [],
            );
            const claimedAttempt = Number(record.attempts || 1);
            const { __completedHandlerIndices: _skip, ...domainEvent } = parsedEnvelope;
            try {
              await this.dispatchToHandlers(domainEvent as DomainEvent, completedIndices, `${executionId}:${record.id}`);
              const published = await this.prisma.outboxEvent.updateMany({
                where: {
                  id: record.id,
                  status: 'PROCESSING',
                  attempts: claimedAttempt,
                  availableAt: leaseUntil,
                },
                data: { status: 'PUBLISHED', processedAt: new Date(), lastErrorCode: null },
              });
              if (published && published.count > 0) {
                totalProcessed++;
              } else {
                this.logger.warn(`Outbox ownership lost before publishing event ${record.id} (exec=${executionId})`);
              }
            } catch (err: any) {
              totalFailed++;
              const delaySeconds = Math.min(300, Math.pow(2, claimedAttempt) * 2);
              const retryTime = new Date(Date.now() + delaySeconds * 1000);
              const errMsg = sanitizeWorkerError(err) || 'DISPATCH_ERROR';
              const isDead = claimedAttempt >= OUTBOX_MAX_ATTEMPTS;
              if (isDead) deadLettered++;
              await this.prisma.outboxEvent.updateMany({
                where: {
                  id: record.id,
                  status: 'PROCESSING',
                  attempts: claimedAttempt,
                  availableAt: leaseUntil,
                },
                data: {
                  status: isDead ? 'DEAD_LETTER' : 'FAILED',
                  availableAt: retryTime,
                  lastErrorCode: errMsg.slice(0, 200),
                  payload: JSON.stringify({
                    ...domainEvent,
                    __completedHandlerIndices: Array.from(completedIndices),
                  }),
                },
              });
              this.logger.error(`Error processing outbox event ${record.id}: ${errMsg}`);
            }
          }

          if (claimedRows.length < OUTBOX_BATCH_SIZE) break;
        }
        return totalProcessed;
      }

      // Mock/fallback path for isolated unit tests without SQL support
      const now = new Date();
      if (now.getTime() - this.lastRecovery > 60_000 && typeof this.prisma.outboxEvent.updateMany === 'function') {
        this.lastRecovery = now.getTime();
        await this.prisma.outboxEvent.updateMany({
          where: { status: 'PROCESSING', updatedAt: { lt: new Date(now.getTime() - OUTBOX_LEASE_MS) }, attempts: { lt: OUTBOX_MAX_ATTEMPTS } },
          data: { status: 'FAILED', lastErrorCode: 'STALE_WORKER_LOCK' },
        });
        await this.prisma.outboxEvent.updateMany({
          where: { status: 'PROCESSING', updatedAt: { lt: new Date(now.getTime() - OUTBOX_LEASE_MS) }, attempts: { gte: OUTBOX_MAX_ATTEMPTS } },
          data: { status: 'DEAD_LETTER', lastErrorCode: 'MAX_ATTEMPTS_EXCEEDED' },
        });
      }
      const events = await this.prisma.outboxEvent.findMany({
        where: {
          status: { in: ['PENDING', 'FAILED'] },
          attempts: { lt: OUTBOX_MAX_ATTEMPTS },
          availableAt: { lte: now },
        },
        orderBy: { createdAt: 'asc' },
        take: OUTBOX_BATCH_SIZE,
      });

      if (events.length === 0) return 0;

      for (const record of events) {
        const parsedEnvelope = JSON.parse(record.payload);
        const completedIndices = new Set<number>(
          Array.isArray(parsedEnvelope.__completedHandlerIndices) ? parsedEnvelope.__completedHandlerIndices : [],
        );
        try {
          if (typeof this.prisma.outboxEvent.updateMany === 'function') {
            const claim = await this.prisma.outboxEvent.updateMany({
              where: {
                id: record.id,
                status: { in: ['PENDING', 'FAILED'] },
                attempts: { lt: OUTBOX_MAX_ATTEMPTS },
              },
              data: { status: 'PROCESSING', attempts: { increment: 1 } },
            });
            if (!claim || claim.count === 0) continue;
          } else {
            await this.prisma.outboxEvent.update({
              where: { id: record.id },
              data: { status: 'PROCESSING', attempts: { increment: 1 } },
            });
          }
          totalClaimed++;

          const { __completedHandlerIndices: _skip, ...domainEvent } = parsedEnvelope;
          await this.dispatchToHandlers(domainEvent as DomainEvent, completedIndices, `${executionId}:${record.id}`);

          await this.prisma.outboxEvent.update({
            where: { id: record.id },
            data: { status: 'PUBLISHED', processedAt: new Date(), lastErrorCode: null },
          });
          totalProcessed++;
        } catch (err: any) {
          totalFailed++;
          const nextAttempt = (record.attempts || 0) + 1;
          const delaySeconds = Math.min(300, Math.pow(2, nextAttempt) * 2);
          const retryTime = new Date(Date.now() + delaySeconds * 1000);
          const { __completedHandlerIndices: _old, ...cleanEnvelope } = parsedEnvelope;
          const errMsg = sanitizeWorkerError(err) || 'DISPATCH_ERROR';

          await this.prisma.outboxEvent.update({
            where: { id: record.id },
            data: {
              status: nextAttempt >= OUTBOX_MAX_ATTEMPTS ? 'DEAD_LETTER' : 'FAILED',
              availableAt: retryTime,
              lastErrorCode: errMsg.slice(0, 200),
              payload: JSON.stringify({
                ...cleanEnvelope,
                __completedHandlerIndices: Array.from(completedIndices),
              }),
            },
          });
          this.logger.error(`Error processing outbox event ${record.id}: ${errMsg}`);
        }
      }

      return totalProcessed;
    } catch (err: any) {
      batchError = sanitizeWorkerError(err);
      if (!this.devModeLogged) {
        this.logger.warn(`Outbox poller database unavailable (running in dev fallback mode): ${batchError}`);
        this.devModeLogged = true;
      }
      return 0;
    } finally {
      this.isProcessing = false;
      if (totalClaimed > 0 || recoveredStale > 0 || deadLettered > 0 || batchError) {
        await recordWorkerTelemetry(this.prisma, {
          workerKey: 'outbox',
          instanceId: this.instanceId,
          executionId,
          lastRunAt: new Date().toISOString(),
          lastDurationMs: Date.now() - startedMs,
          lastSuccessAt: batchError ? undefined : new Date().toISOString(),
          lastError: batchError,
          claimedCount: totalClaimed,
          processedCount: totalProcessed,
          failedCount: totalFailed,
          recoveredStaleCount: recoveredStale,
          deadLetteredCount: deadLettered,
        });
      }
    }
  }

  /**
   * Internal dispatcher calling registered handlers, skipping already-completed handler indices on partial-failure retry.
   */
  private async dispatchToHandlers(
    event: DomainEvent,
    completedIndices?: Set<number>,
    executionKey?: string,
  ) {
    // Only use an in-process Set when invoked outside an execution-owned DB claim (legacy callers/mocks).
    const localKey = executionKey ? null : event.eventId || null;
    if (localKey && (!completedIndices || completedIndices.size === 0)) {
      if (this.dispatchedEventIds.has(localKey)) return;
      this.dispatchedEventIds.add(localKey);
      if (this.dispatchedEventIds.size > 1000) {
        const oldest = this.dispatchedEventIds.values().next().value;
        if (oldest) this.dispatchedEventIds.delete(oldest);
      }
    }

    const specificHandlers = this.handlers.get(event.eventType) || [];
    const wildcardHandlers = this.handlers.get('*') || [];
    const allHandlers = [...specificHandlers, ...wildcardHandlers];

    try {
      for (let idx = 0; idx < allHandlers.length; idx++) {
        if (completedIndices?.has(idx)) continue;
        await allHandlers[idx](event);
        completedIndices?.add(idx);
      }
    } catch (err) {
      if (localKey) this.dispatchedEventIds.delete(localKey);
      throw err;
    }
  }
}
