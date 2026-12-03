import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AiOpsService } from './ai-ops.service';

/**
 * Control-center upkeep every 30 minutes: retention, price history, credit corrections after cost reconciliation,
 * unavailable-model, key and provider-credit alerts. Off under NODE_ENV=test unless AI_BACKGROUND_JOBS=true.
 */
@Injectable()
export class AiControlSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiControlSchedulerService.name);
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(private readonly ops: AiOpsService) {}

  onModuleInit() {
    const enabled = process.env.AI_BACKGROUND_JOBS
      ? process.env.AI_BACKGROUND_JOBS === 'true'
      : process.env.NODE_ENV !== 'test';
    if (!enabled) return;
    const every = Math.max(
      5 * 60_000,
      Number(process.env.AI_CONTROL_JOBS_INTERVAL_MS) || 30 * 60_000,
    );
    this.timer = setInterval(() => void this.tick(), every);
    this.timer.unref();
    setTimeout(() => void this.tick(), 60_000).unref();
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.running?.catch(() => undefined);
  }

  tick() {
    if (this.running) return this.running;
    this.running = this.ops
      .upkeep()
      .then((r) => {
        if (Object.values(r).some((n) => n > 0))
          this.logger.log(`AI control upkeep: ${JSON.stringify(r)}`);
      })
      .catch((err) => this.logger.warn(`AI control upkeep failed: ${(err as Error).message}`))
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }
}
