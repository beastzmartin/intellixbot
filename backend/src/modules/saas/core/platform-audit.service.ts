import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';

export interface PlatformActor {
  userId: string | null;
  label: string;
  ipAddress?: string;
  requestId?: string;
}
export interface PlatformAuditEntry {
  action: string;
  targetType: string;
  targetId?: string | null;
  workspaceId?: string | null;
  previous?: unknown;
  updated?: unknown;
  reason?: string | null;
}

const SECRET = /pass(word)?|otp|token|secret|api_?key|authorization|recovery|credential|signature/i;

function redact(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redact);
  if (v instanceof Date) return v.toISOString();
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, SECRET.test(k) ? '[REDACTED]' : redact(x)]),
    );
  }
  return v;
}

export const SYSTEM_ACTOR: PlatformActor = { userId: null, label: 'System' };

/** Independent of workspace audit logs. Append-only in the database and hash-chained. */
@Injectable()
export class PlatformAuditService {
  constructor(private readonly prisma: PrismaService) {}

  private digest(r: {
    prevHash: string;
    adminUserId: string | null;
    adminLabel: string;
    action: string;
    targetType: string;
    targetId: string | null;
    workspaceId: string | null;
    previous: string | null;
    updated: string | null;
    reason: string | null;
    createdAt: Date;
  }): string {
    return crypto
      .createHash('sha256')
      .update(
        JSON.stringify([
          r.prevHash,
          r.adminUserId,
          r.adminLabel,
          r.action,
          r.targetType,
          r.targetId,
          r.workspaceId,
          r.previous,
          r.updated,
          r.reason,
          r.createdAt.toISOString(),
        ]),
      )
      .digest('hex');
  }

  /** Pass the transaction of the change so neither can be saved without the other. */
  async log(actor: PlatformActor, e: PlatformAuditEntry, tx?: Prisma.TransactionClient): Promise<void> {
    const write = async (t: Prisma.TransactionClient) => {
      await t.$executeRaw`SELECT pg_advisory_xact_lock(727101)`;
      const last = await t.platformAuditLog.findFirst({
        orderBy: { sequence: 'desc' },
        select: { hash: true },
      });
      const row = {
        prevHash: last?.hash || 'GENESIS',
        adminUserId: actor.userId,
        adminLabel: actor.label,
        action: e.action,
        targetType: e.targetType,
        targetId: e.targetId ?? null,
        workspaceId: e.workspaceId ?? null,
        previous: e.previous === undefined || e.previous === null ? null : JSON.stringify(redact(e.previous)),
        updated: e.updated === undefined || e.updated === null ? null : JSON.stringify(redact(e.updated)),
        reason: e.reason ?? null,
        createdAt: new Date(),
      };
      await t.platformAuditLog.create({
        data: {
          ...row,
          ipAddress: actor.ipAddress,
          requestId: actor.requestId,
          hash: this.digest(row),
        },
      });
    };
    await (tx ? write(tx) : this.prisma.$transaction(write));
  }

  /** Recomputes the chain and reports the first record that does not match. */
  async verify(): Promise<{ intact: boolean; checked: number; brokenAt: number | null }> {
    let prev = 'GENESIS';
    let checked = 0;
    let cursor = 0;
    for (;;) {
      const rows = await this.prisma.platformAuditLog.findMany({
        where: { sequence: { gt: cursor } },
        orderBy: { sequence: 'asc' },
        take: 1000,
      });
      if (!rows.length) return { intact: true, checked, brokenAt: null };
      for (const r of rows) {
        if (r.prevHash !== prev || this.digest(r) !== r.hash) {
          return { intact: false, checked, brokenAt: r.sequence };
        }
        prev = r.hash;
        cursor = r.sequence;
        checked++;
      }
    }
  }
}
