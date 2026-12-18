import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AiCacheService } from './ai-cache.service';
import { AiCatalogService } from './ai-catalog.service';
import { AiLedgerService } from './ai-ledger.service';

/**
 * Background upkeep: refreshes the model catalog when it is older than the configured interval, replaces
 * estimated costs with OpenRouter's recorded costs, releases abandoned reservations and prunes the cache.
 * Off under NODE_ENV=test unless AI_BACKGROUND_JOBS=true.
 */
@Injectable()
export class AiSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiSchedulerService.name);
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;

  constructor(
    private readonly catalog: AiCatalogService,
    private readonly ledger: AiLedgerService,
    private readonly cache: AiCacheService,
  ) {}

  onModuleInit() {
    const enabled = process.env.AI_BACKGROUND_JOBS
      ? process.env.AI_BACKGROUND_JOBS === 'true'
      : process.env.NODE_ENV !== 'test';
    if (!enabled) return;
    const every = Math.max(60_000, Number(process.env.AI_JOBS_INTERVAL_MS) || 10 * 60_000);
    this.timer = setInterval(() => void this.tick(), every);
    this.timer.unref();
    setTimeout(() => void this.tick(), 15_000).unref();
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.running?.catch(() => undefined);
  }

  /** One maintenance pass; overlapping passes are skipped. */
  tick(): Promise<void> {
    if (this.running) return this.running;
    this.running = (async () => {
      try {
        if (await this.catalog.isStale()) await this.catalog.refresh();
      } catch (err) {
        this.logger.warn(`AI catalog refresh failed: ${(err as Error).message}`);
      }
      try {
        // Groq is synced on its own schedule, only when switched on and a platform Groq key exists
        await this.catalog.refreshGroqIfDue();
      } catch (err) {
        this.logger.warn(`Groq catalog refresh failed: ${(err as Error).message}`);
      }
      try {
        const r = await this.ledger.reconcile();
        if (r.reconciled || r.abandoned)
          this.logger.log(
            `AI costs reconciled: ${r.reconciled}, abandoned released: ${r.abandoned}`,
          );
        await this.cache.prune();
      } catch (err) {
        this.logger.warn(`AI ledger upkeep failed: ${(err as Error).message}`);
      }
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }
}
