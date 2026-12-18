import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';

export type HrmsAuditCategory =
  | 'PROFILE'
  | 'CONFIDENTIAL'
  | 'BANK'
  | 'DOCUMENT'
  | 'ORG'
  | 'BULK'
  | 'SETTINGS'
  | 'LEAVE'
  | 'SHIFT'
  | 'POLICY'
  | 'PAYROLL'
  | 'COMPENSATION'
  | 'EXPENSE'
  | 'RECRUITMENT'
  | 'ONBOARDING'
  | 'PERFORMANCE'
  | 'LEARNING'
  | 'ASSET'
  | 'HELPDESK'
  | 'GRIEVANCE'
  | 'OFFBOARDING'
  | 'SELF_SERVICE'
  | 'TAX'
  | 'ANALYTICS'
  | 'AUTOMATION'
  | 'TRANSFER';

export interface LogHrmsAuditInput {
  workspaceId: string;
  actorId?: string | null;
  employeeId?: string | null;
  documentId?: string | null;
  category: HrmsAuditCategory;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  summary: string;
  metadata?: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

@Injectable()
export class HrmsAuditService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  async logInTx(tx: Prisma.TransactionClient, input: LogHrmsAuditInput): Promise<void> {
    await tx.hrmsAuditLog.create({
      data: {
        workspaceId: input.workspaceId,
        actorId: input.actorId ?? null,
        employeeId: input.employeeId ?? null,
        documentId: input.documentId ?? null,
        category: input.category,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        summary: input.summary,
        metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
      },
    });
  }

  async logSecondary(input: LogHrmsAuditInput): Promise<void> {
    if (!this.audit) return;
    await this.audit
      .logEvent({
        userId: input.actorId || undefined,
        workspaceId: input.workspaceId,
        action: `hrms.${input.action.toLowerCase()}`,
        resourceType: input.resourceType,
        resourceId: input.resourceId || undefined,
        metadata: {
          category: input.category,
          summary: input.summary,
          employeeId: input.employeeId || undefined,
          documentId: input.documentId || undefined,
          ...(input.metadata || {}),
        },
      })
      .catch(() => null);
  }

  async log(input: LogHrmsAuditInput): Promise<void> {
    try {
      await this.prisma.hrmsAuditLog.create({
        data: {
          workspaceId: input.workspaceId,
          actorId: input.actorId ?? null,
          employeeId: input.employeeId ?? null,
          documentId: input.documentId ?? null,
          category: input.category,
          action: input.action,
          resourceType: input.resourceType,
          resourceId: input.resourceId ?? null,
          summary: input.summary,
          metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
          ipAddress: input.ipAddress ?? null,
          userAgent: input.userAgent ?? null,
        },
      });
    } catch {
      // Never lose core business flow if secondary audit insert fails in degraded mode
    }

    await this.logSecondary(input);
  }

  async query(
    workspaceId: string,
    filters?: {
      employeeId?: string;
      category?: string;
      action?: string;
      limit?: number;
      offset?: number;
    },
  ) {
    const take = Math.min(200, Math.max(1, Number(filters?.limit) || 50));
    const skip = Math.max(0, Number(filters?.offset) || 0);
    const where: Prisma.HrmsAuditLogWhereInput = {
      workspaceId,
      ...(filters?.employeeId ? { employeeId: filters.employeeId } : {}),
      ...(filters?.category && filters.category !== 'ALL' ? { category: filters.category } : {}),
      ...(filters?.action ? { action: filters.action } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.hrmsAuditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take,
        skip,
        include: {
          employee: { select: { id: true, employeeCode: true, fullName: true } },
          document: { select: { id: true, title: true, category: true } },
        },
      }),
      this.prisma.hrmsAuditLog.count({ where }),
    ]);

    const actorIds = [...new Set(items.map((i) => i.actorId).filter((id): id is string => Boolean(id)))];
    const actors = actorIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, displayName: true, email: true, avatarUrl: true },
        })
      : [];
    const actorMap = new Map(actors.map((a) => [a.id, a]));

    return {
      items: items.map((item) => ({
        ...item,
        actor: item.actorId ? actorMap.get(item.actorId) || null : null,
      })),
      total,
      limit: take,
      offset: skip,
    };
  }
}
