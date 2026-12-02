import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';

const SECRET_KEY_PATTERN = /password|secret|token|key|credential|pass|auth/i;

export function redactSensitiveFields(input: unknown): unknown {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) return input.map((item) => redactSensitiveFields(item));
  if (typeof input !== 'object') return input;

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (SECRET_KEY_PATTERN.test(k) && typeof v === 'string' && v.length > 0) {
      out[k] = '[REDACTED]';
    } else if (typeof v === 'object' && v !== null) {
      out[k] = redactSensitiveFields(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

@Injectable()
export class NotificationAuditService {
  private readonly logger = new Logger(NotificationAuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(entry: {
    scope: 'PLATFORM' | 'WORKSPACE' | 'USER';
    workspaceId?: string | null;
    actorUserId?: string | null;
    actorLabel?: string | null;
    action: string;
    targetType: string;
    targetId: string;
    before?: unknown;
    after?: unknown;
    reason?: string | null;
    ipAddress?: string | null;
  }): Promise<void> {
    try {
      await this.prisma.notificationAuditLog.create({
        data: {
          scope: entry.scope,
          workspaceId: entry.workspaceId || null,
          actorUserId: entry.actorUserId || null,
          actorLabel: entry.actorLabel || null,
          action: entry.action,
          targetType: entry.targetType,
          targetId: entry.targetId,
          beforeJson:
            entry.before !== undefined ? JSON.stringify(redactSensitiveFields(entry.before)) : null,
          afterJson:
            entry.after !== undefined ? JSON.stringify(redactSensitiveFields(entry.after)) : null,
          reason: entry.reason || null,
          ipAddress: entry.ipAddress || null,
        },
      });
    } catch (err) {
      this.logger.warn(`Failed to write notification audit log: ${(err as Error).message}`);
    }
  }

  async list(params: {
    scope?: 'PLATFORM' | 'WORKSPACE' | 'USER';
    workspaceId?: string;
    action?: string;
    targetType?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 25));
    const where: any = {
      ...(params.scope ? { scope: params.scope } : {}),
      ...(params.workspaceId ? { workspaceId: params.workspaceId } : {}),
      ...(params.action ? { action: { contains: params.action, mode: 'insensitive' } } : {}),
      ...(params.targetType ? { targetType: params.targetType } : {}),
    };
    if (params.from || params.to) {
      where.createdAt = {
        ...(params.from ? { gte: new Date(params.from) } : {}),
        ...(params.to ? { lte: new Date(params.to) } : {}),
      };
    }

    const [items, total] = await Promise.all([
      this.prisma.notificationAuditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.notificationAuditLog.count({ where }),
    ]);

    return {
      items: items.map((row) => ({
        ...row,
        before: this.parseJson(row.beforeJson),
        after: this.parseJson(row.afterJson),
      })),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  private parseJson(raw: string | null): unknown {
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
}
