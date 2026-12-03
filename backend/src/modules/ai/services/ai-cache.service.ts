import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';

/**
 * Workspace-scoped cache of successful deterministic AI results. Keys are SHA-256 digests that include the
 * workspace id, feature, template version, model chain, routing and the full input, so an entry can never be
 * served to another workspace or after a prompt or model change.
 */
@Injectable()
export class AiCacheService {
  private readonly logger = new Logger(AiCacheService.name);

  constructor(private readonly prisma: PrismaService) {}

  key(parts: unknown[]): string {
    return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  }

  async get<T>(workspaceId: string, cacheKey: string): Promise<{ value: T; model: string } | null> {
    const row = await this.prisma.aiResponseCache.findUnique({ where: { cacheKey } });
    if (!row || row.workspaceId !== workspaceId) return null;
    if (row.expiresAt.getTime() <= Date.now()) {
      await this.prisma.aiResponseCache.delete({ where: { cacheKey } }).catch(() => undefined);
      return null;
    }
    await this.prisma.aiResponseCache
      .update({ where: { cacheKey }, data: { hitCount: { increment: 1 } } })
      .catch(() => undefined);
    try {
      return { value: JSON.parse(row.responseJson) as T, model: row.model };
    } catch {
      return null;
    }
  }

  async set(
    workspaceId: string,
    cacheKey: string,
    feature: string,
    model: string,
    value: unknown,
    ttlSeconds: number,
  ) {
    if (ttlSeconds <= 0) return;
    const data = {
      workspaceId,
      feature,
      model,
      responseJson: JSON.stringify(value),
      expiresAt: new Date(Date.now() + ttlSeconds * 1000),
      hitCount: 0,
    };
    await this.prisma.aiResponseCache
      .upsert({ where: { cacheKey }, create: { cacheKey, ...data }, update: data })
      .catch((err) => this.logger.warn(`AI cache write failed: ${err.message}`));
  }

  async clearWorkspace(workspaceId: string): Promise<number> {
    return (await this.prisma.aiResponseCache.deleteMany({ where: { workspaceId } })).count;
  }

  async prune(): Promise<number> {
    return (
      await this.prisma.aiResponseCache.deleteMany({ where: { expiresAt: { lt: new Date() } } })
    ).count;
  }
}
