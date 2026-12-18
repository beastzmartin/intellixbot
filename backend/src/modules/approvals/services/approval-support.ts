import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';
import { Prisma } from '@prisma/client';

export type Tx = Prisma.TransactionClient;
export const TX = { timeout: 30_000, maxWait: 15_000 };

export const notFound = (code = 'APPROVAL_NOT_FOUND', message = 'Approval request not found.') => new NotFoundException({ code, message });
export const bad = (code: string, message: string, extra: object = {}) => new BadRequestException({ code, message, ...extra });
export const conflict = (code: string, message: string, extra: object = {}) => new ConflictException({ code, message, ...extra });
export const denied = (code: string, message: string) => new ForbiddenException({ code, message });

export const OPEN = ['PENDING', 'IN_REVIEW'];
export const ACTIVE_REQUEST = ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'];
export const LIVE_STAGE = ['ACTIVE', 'WAITING', 'BLOCKED'];

/** Set only while the engine applies an approved change, so its own guards let it through. */
export const applying = new AsyncLocalStorage<{ taskId?: string; entityId?: string; checkpoint: string; requestId: string }>();

/** Set while Attendance/HRMS decide methods run linked approval synchronously, deferring side-effect application to the caller's locked tx. */
export const synchronousLinkedDecide = new AsyncLocalStorage<boolean>();

export const json = (v: unknown) => JSON.parse(JSON.stringify(v ?? null)) as Prisma.InputJsonValue;

export async function lockRequest(tx: Tx, id: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM approval_requests WHERE id = ${id} FOR UPDATE`;
  if (!rows.length) throw notFound();
  return tx.approvalRequest.findUniqueOrThrow({ where: { id } });
}

export async function audit(
  tx: Tx,
  e: { workspaceId: string; requestId?: string | null; action: string; actorId: string; stageIndex?: number | null; fromState?: string; toState?: string; notes?: string | null; metadata?: unknown },
) {
  await tx.approvalAuditLog.create({
    data: {
      workspaceId: e.workspaceId,
      requestId: e.requestId || null,
      action: e.action,
      actorId: e.actorId,
      stageIndex: e.stageIndex ?? null,
      fromState: e.fromState || null,
      toState: e.toState || null,
      notes: e.notes || null,
      metadata: e.metadata === undefined ? null : JSON.stringify(e.metadata),
    },
  });
}

const LIMIT = 4;
let running = 0;
const waiting: Array<() => void> = [];
/** At most a few at a time in this process; the others wait in order. */
export async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= LIMIT) await new Promise<void>((go) => waiting.push(go));
  else running++;
  try {
    return await fn();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}
