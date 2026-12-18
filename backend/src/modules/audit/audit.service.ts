import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import { AuthorizationService } from '../rbac/services/authorization.service';
import { PermissionKey } from '../rbac/constants/permissions.constant';

export interface RecordAuditEventParams {
  userId?: string;
  organizationId?: string;
  workspaceId?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  result?: 'SUCCESS' | 'FAILURE';
  metadata?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
}

const SENSITIVE_KEYS = new Set([
  'password',
  'otp',
  'otphash',
  'token',
  'accesstoken',
  'refreshtoken',
  'sharetoken',
  'secret',
  'apikey',
  'authorization',
  'tokenhash',
]);

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz?: AuthorizationService,
  ) {}

  /**
   * Recursively redacts any sensitive credentials/tokens/OTPs before persisting to audit logs.
   */
  private redactSensitive(value: unknown): unknown {
    if (value === null || value === undefined) return value;
    if (Array.isArray(value)) {
      return value.map((item) => this.redactSensitive(item));
    }
    if (typeof value === 'object') {
      const output: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (SENSITIVE_KEYS.has(k.toLowerCase())) {
          output[k] = '[REDACTED]';
        } else {
          output[k] = this.redactSensitive(v);
        }
      }
      return output;
    }
    return value;
  }

  async logEvent(params: RecordAuditEventParams, tx?: any): Promise<void> {
    const db = tx || this.prisma;
    try {
      this.logger.log(
        `[AUDIT] Action: ${params.action} | Resource: ${params.resourceType}:${params.resourceId || 'none'} | User: ${params.userId || 'anonymous'} | Result: ${params.result || 'SUCCESS'}`,
      );

      if (!db?.auditLog?.create) return;

      const safeMetadata = params.metadata ? this.redactSensitive(params.metadata) : null;
      const safePrev = params.previousValues ? this.redactSensitive(params.previousValues) : null;
      const safeNew = params.newValues ? this.redactSensitive(params.newValues) : null;

      await db.auditLog.create({
        data: {
          userId: params.userId,
          organizationId: params.organizationId,
          workspaceId: params.workspaceId,
          action: params.action,
          resourceType: params.resourceType,
          resourceId: params.resourceId,
          previousValues: safePrev ? JSON.stringify(safePrev) : null,
          newValues: safeNew ? JSON.stringify(safeNew) : null,
          result: params.result || 'SUCCESS',
          metadata: safeMetadata ? JSON.stringify(safeMetadata) : null,
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        },
      });
    } catch (err) {
      if (tx) {
        throw err;
      }
      this.logger.warn(`Failed to record audit log event: ${(err as Error).message}`);
    }
  }

  async listWorkspaceAuditLogs(
    actorId: string,
    workspaceId: string,
    query: {
      action?: string;
      resourceType?: string;
      userId?: string;
      result?: string;
      page?: number;
      limit?: number;
    } = {},
  ) {
    if (this.authz) {
      await this.authz.assertPermission(actorId, PermissionKey.AUDIT_READ, { workspaceId });
    }

    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit || 25)));
    const skip = (page - 1) * limit;

    const where: Record<string, unknown> = { workspaceId };
    if (query.action) where.action = { contains: query.action, mode: 'insensitive' };
    if (query.resourceType) where.resourceType = query.resourceType;
    if (query.userId) where.userId = query.userId;
    if (query.result) where.result = query.result;

    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        include: {
          user: {
            select: { id: true, displayName: true, phoneNumber: true, avatarUrl: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return {
      items: items.map((item) => ({
        ...item,
        previousValues: item.previousValues ? JSON.parse(item.previousValues) : null,
        newValues: item.newValues ? JSON.parse(item.newValues) : null,
        metadata: item.metadata ? JSON.parse(item.metadata) : null,
      })),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
}
