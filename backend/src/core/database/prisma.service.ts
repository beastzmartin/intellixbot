import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  /** True once PostgreSQL has answered. From then on it is the only source of truth. */
  connected = false;

  async onModuleInit() {
    try {
      await this.$connect();
      this.connected = true;
      this.logger.log('PostgreSQL database connection successfully established via Prisma.');
    } catch (error) {
      this.logger.warn(
        `Database connection could not be established at initialization: ${(error as Error).message}. Will retry on demand.`,
      );
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
    this.logger.log('PostgreSQL database connection gracefully closed.');
  }

  /**
   * Performs an active health query against PostgreSQL.
   */
  async checkHealth(): Promise<{ isHealthy: boolean; latencyMs?: number; error?: string }> {
    const start = Date.now();
    try {
      await this.$queryRaw`SELECT 1`;
      this.connected = true;
      return {
        isHealthy: true,
        latencyMs: Date.now() - start,
      };
    } catch (error) {
      return {
        isHealthy: false,
        error: (error as Error).message,
      };
    }
  }
}
