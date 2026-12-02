import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DomainEvent } from '../interfaces/domain-event.interface';
import { v4 as uuidv4 } from 'uuid';
import { Prisma } from '@prisma/client';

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
   * Helper to construct and persist an event within a transaction or directly.
   */
  async recordEvent(
    event: Omit<DomainEvent, 'eventId' | 'occurredAt' | 'eventVersion'> & {
      eventId?: string;
      occurredAt?: string;
      eventVersion?: number;
    },
    prismaTx?: Prisma.TransactionClient,
  ): Promise<DomainEvent> {
    const client = prismaTx || this.prisma;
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

    let immediateDispatched = false;
    if (!prismaTx) {
      immediateDispatched = true;
      this.dispatchToHandlers(fullEvent).catch((err) => {
        this.logger.warn(`Immediate dispatch failed for ${fullEvent.eventId}: ${err.message}`);
      });
    }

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
          status: immediateDispatched ? 'PUBLISHED' : 'PENDING',
          processedAt: immediateDispatched ? new Date() : null,
          availableAt: new Date(),
        },
      });
    } catch (err: any) {
      // Inside a transaction the change and its event belong together
      if (prismaTx) throw err;
      this.logger.warn(`Failed to persist outbox event: ${err.message}`);
    }

    return fullEvent;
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
      // Events a stopped server left half-way
      if (now.getTime() - this.lastRecovery > 60_000 && typeof this.prisma.outboxEvent.updateMany === 'function') {
        this.lastRecovery = now.getTime();
        await this.prisma.outboxEvent.updateMany({
          where: { status: 'PROCESSING', updatedAt: { lt: new Date(now.getTime() - 300_000) } },
          data: { status: 'FAILED' },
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

      for (const record of events) {
        try {
          // Mark PROCESSING
          await this.prisma.outboxEvent.update({
            where: { id: record.id },
            data: { status: 'PROCESSING', attempts: { increment: 1 } },
          });

          const domainEvent: DomainEvent = JSON.parse(record.payload);
          await this.dispatchToHandlers(domainEvent);

          // Mark PUBLISHED
          await this.prisma.outboxEvent.update({
            where: { id: record.id },
            data: { status: 'PUBLISHED', processedAt: new Date() },
          });
        } catch (err: any) {
          const nextAttempt = record.attempts + 1;
          const delaySeconds = Math.pow(2, nextAttempt) * 2; // exponential backoff: 4s, 8s, 16s...
          const retryTime = new Date(Date.now() + delaySeconds * 1000);

          await this.prisma.outboxEvent.update({
            where: { id: record.id },
            data: {
              status: nextAttempt >= 5 ? 'DEAD_LETTER' : 'FAILED',
              availableAt: retryTime,
              lastErrorCode: err.message || 'DISPATCH_ERROR',
            },
          });
          this.logger.error(`Error processing outbox event ${record.id}: ${err.message}`);
        }
      }

      return events.length;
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
   * Internal dispatcher calling registered handlers.
   */
  private async dispatchToHandlers(event: DomainEvent) {
    if (event.eventId) {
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
      for (const handler of allHandlers) {
        await handler(event);
      }
    } catch (err) {
      // A retry has to reach the handlers again
      if (event.eventId) this.dispatchedEventIds.delete(event.eventId);
      throw err;
    }
  }
}
