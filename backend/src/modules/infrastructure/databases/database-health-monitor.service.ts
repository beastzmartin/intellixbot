import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DatabaseRegistryService } from './database-registry.service';

/**
 * Checks every enabled registered database every DB_HEALTH_CHECK_INTERVAL_MS (default 60 s, minimum 15 s).
 * A lease row in system_settings keeps several API instances from checking at the same time.
 */
@Injectable()
export class DatabaseHealthMonitorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseHealthMonitorService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private ticks = 0;
  readonly intervalMs = Math.max(15_000, Number(process.env.DB_HEALTH_CHECK_INTERVAL_MS) || 60_000);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: DatabaseRegistryService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return;
    if (process.env.DB_HEALTH_MONITOR_ENABLED === 'false') return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async lease(): Promise<boolean> {
    const seconds = Math.max(10, Math.floor(this.intervalMs / 1000) - 5);
    const rows = await this.prisma.$queryRaw<Array<{ value: string }>>`
      INSERT INTO "system_settings" ("id","key","value","updated_at")
      VALUES (gen_random_uuid()::text, 'ops.dbRegistryMonitorLease', to_char(now(),'YYYY-MM-DD HH24:MI:SS'), now())
      ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updated_at" = now()
      WHERE "system_settings"."updated_at" < now() - make_interval(secs => ${seconds})
      RETURNING "value"`;
    return rows.length > 0;
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      if (!(await this.lease())) return;
      const servers = await this.prisma.databaseServer.findMany({ where: { status: { not: 'DISABLED' } }, select: { id: true } });
      if (servers.length) {
        const expected = await this.registry.expectedMigrations();
        for (const s of servers) {
          // checkServer records failures itself; one bad database never stops the others
          await this.registry.checkServer(s.id, expected).catch((e) => this.logger.debug(`Check skipped: ${(e as Error).message}`));
        }
      }
      if (++this.ticks % 60 === 1) await this.registry.pruneSamples();
    } catch (err) {
      this.logger.debug(`Database monitor skipped: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
