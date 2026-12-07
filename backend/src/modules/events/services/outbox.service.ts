import { assertNotSimulated } from '../../../common/simulation/simulation-guard';
import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DomainEvent } from '../interfaces/domain-event.interface';
import { v4 as uuidv4 } from 'uuid';
import { Prisma } from '@prisma/client';
import { currentAutomationOrigin, originData } from '../automation-origin.context';

export type EventHandler = (event: DomainEvent) => Promise<void>;

@Injectable()
export class OutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxService.name);
  private handlers: Map<string, EventHandler[]> = new Map();
  private pollInterval: NodeJS.Timeout | null = null;
  private isProcessing = false;
  private inFlight: Promise<number> | null = null;
  private devModeLogged = false;
  private dispatchedEventIds = new Set<string>();
  private lastRecovery = 0;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    // Start background poller every 1000ms without queuing overlapping timer ticks
    this.pollInterval = setInterval(() => {
      if (this.inFlight) return;
      this.processPendingEvents().catch((err) => {
        this.logger.error(`Outbox processing failed: ${err.message}`, err.stack);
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

    let persisted = false;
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
      this.logger.warn(`Failed to persist outbox event ${fullEvent.eventId}: ${err.message}`);
    }

    if (!prismaTx) {
      await this.dispatchStandaloneNow(fullEvent, persisted);
    }

    return fullEvent;
  }

  private async dispatchStandaloneNow(fullEvent: DomainEvent, persisted: boolean): Promise<void> {
    const completedIndices = new Set<number>();
    if (persisted && typeof this.prisma.outboxEvent?.updateMany === 'function') {
      const claim = await this.prisma.outboxEvent
        .updateMany({
          where: { id: fullEvent.eventId, status: 'PENDING' },
          data: { status: 'PROCESSING', attempts: { increment: 1 } },
        })
        .catch(() => ({ count: 1 }));
      if (claim.count === 0) {
        // Already claimed by background poller worker
        return;
      }
    }

    try {
      await this.dispatchToHandlers(fullEvent, completedIndices);
      if (persisted && typeof this.prisma.outboxEvent?.update === 'function') {
        await this.prisma.outboxEvent
          .update({
            where: { id: fullEvent.eventId },
            data: { status: 'PUBLISHED', processedAt: new Date(), lastErrorCode: null },
          })
          .catch(() => null);
      }
    } catch (err: any) {
      this.logger.warn(
        `Immediate dispatch failed for outbox event ${fullEvent.eventId} (${fullEvent.eventType}): ${err?.message}`,
      );
      if (persisted && typeof this.prisma.outboxEvent?.update === 'function') {
        const retryAt = new Date(Date.now() + 4000);
        await this.prisma.outboxEvent
          .update({
            where: { id: fullEvent.eventId },
            data: {
              status: 'FAILED',
              availableAt: retryAt,
              lastErrorCode: String(err?.message || 'DISPATCH_ERROR').slice(0, 200),
              payload: JSON.stringify({
                ...fullEvent,
                __completedHandlerIndices: Array.from(completedIndices),
              }),
            },
          })
          .catch(() => null);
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

    try {
      const now = new Date();
      // Events a stopped server left half-way (recover stale PROCESSING rows older than 2 minutes)
      if (now.getTime() - this.lastRecovery > 60_000 && typeof this.prisma.outboxEvent.updateMany === 'function') {
        this.lastRecovery = now.getTime();
        await this.prisma.outboxEvent.updateMany({
          where: { status: 'PROCESSING', updatedAt: { lt: new Date(now.getTime() - 120_000) }, attempts: { lt: 5 } },
          data: { status: 'FAILED', lastErrorCode: 'STALE_WORKER_LOCK' },
        });
        await this.prisma.outboxEvent.updateMany({
          where: { status: 'PROCESSING', updatedAt: { lt: new Date(now.getTime() - 120_000) }, attempts: { gte: 5 } },
          data: { status: 'DEAD_LETTER', lastErrorCode: 'MAX_ATTEMPTS_EXCEEDED' },
        });
      }
      const events = await this.prisma.outboxEvent.findMany({
        where: {
          status: { in: ['PENDING', 'FAILED'] },
          attempts: { lt: 5 },
          availableAt: { lte: now },
        },
        orderBy: { createdAt: 'asc' },
        take: 25,
      });

      if (events.length === 0) return 0;

      let processedCount = 0;
      for (const record of events) {
        const parsedEnvelope = JSON.parse(record.payload);
        const completedIndices = new Set<number>(
          Array.isArray(parsedEnvelope.__completedHandlerIndices) ? parsedEnvelope.__completedHandlerIndices : [],
        );
        try {
          // Atomic claim across multiple competing workers
          if (typeof this.prisma.outboxEvent.updateMany === 'function') {
            const claim = await this.prisma.outboxEvent.updateMany({
              where: {
                id: record.id,
                status: { in: ['PENDING', 'FAILED'] },
                attempts: { lt: 5 },
              },
              data: { status: 'PROCESSING', attempts: { increment: 1 } },
            });
            if (claim.count === 0) continue;
          } else {
            await this.prisma.outboxEvent.update({
              where: { id: record.id },
              data: { status: 'PROCESSING', attempts: { increment: 1 } },
            });
          }

          const { __completedHandlerIndices: _skip, ...domainEvent } = parsedEnvelope;
          await this.dispatchToHandlers(domainEvent as DomainEvent, completedIndices);

          // Mark PUBLISHED
          await this.prisma.outboxEvent.update({
            where: { id: record.id },
            data: { status: 'PUBLISHED', processedAt: new Date(), lastErrorCode: null },
          });
          processedCount++;
        } catch (err: any) {
          const nextAttempt = (record.attempts || 0) + 1;
          const delaySeconds = Math.min(300, Math.pow(2, nextAttempt) * 2); // bounded exponential backoff: 4s..300s
          const retryTime = new Date(Date.now() + delaySeconds * 1000);
          const { __completedHandlerIndices: _old, ...cleanEnvelope } = parsedEnvelope;

          await this.prisma.outboxEvent.update({
            where: { id: record.id },
            data: {
              status: nextAttempt >= 5 ? 'DEAD_LETTER' : 'FAILED',
              availableAt: retryTime,
              lastErrorCode: String(err?.message || 'DISPATCH_ERROR').slice(0, 200),
              payload: JSON.stringify({
                ...cleanEnvelope,
                __completedHandlerIndices: Array.from(completedIndices),
              }),
            },
          });
          this.logger.error(`Error processing outbox event ${record.id}: ${err.message}`);
        }
      }

      return processedCount;
    } catch (err: any) {
      if (!this.devModeLogged) {
        this.logger.warn(`Outbox poller database unavailable (running in dev fallback mode): ${err.message}`);
        this.devModeLogged = true;
      }
      return 0;
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Internal dispatcher calling registered handlers, skipping already-completed handler indices on partial-failure retry.
   */
  private async dispatchToHandlers(event: DomainEvent, completedIndices?: Set<number>) {
    if (event.eventId && (!completedIndices || completedIndices.size === 0)) {
      if (this.dispatchedEventIds.has(event.eventId)) return;
      this.dispatchedEventIds.add(event.eventId);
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
      // A retry has to reach the remaining failed handlers again
      if (event.eventId) this.dispatchedEventIds.delete(event.eventId);
      throw err;
    }
  }
}
