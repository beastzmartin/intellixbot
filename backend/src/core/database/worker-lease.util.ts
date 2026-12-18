import { randomUUID } from 'crypto';

export interface WorkerLeasePayload {
  ownerId: string | null;
  executionId: string | null;
  acquiredAt?: string | null;
  expiresAt: string;
  releasedAt?: string | null;
}

export interface AcquiredLease {
  key: string;
  ownerId: string;
  executionId: string;
  expiresAt: Date;
}

export interface WorkerRunTelemetry {
  workerKey: string;
  instanceId: string;
  executionId: string;
  lastRunAt: string;
  lastDurationMs: number;
  lastSuccessAt?: string | null;
  lastError?: string | null;
  claimedCount: number;
  processedCount: number;
  failedCount: number;
  skippedCount?: number;
  recoveredStaleCount: number;
  deadLetteredCount?: number;
}

export function createWorkerInstanceId(prefix: string): string {
  return `${prefix}:${process.pid}:${randomUUID().slice(0, 8)}`;
}

export function sanitizeWorkerError(err: unknown): string | null {
  if (!err) return null;
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/(password|secret|token|key|authorization)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/\+?\d[\d\s-]{7,}\d/g, '[PHONE]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]')
    .slice(0, 240);
}

export function safeParseLease(raw: string | null | undefined): WorkerLeasePayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as WorkerLeasePayload;
  } catch {
    return null;
  }
}

/**
 * Atomically acquires a lease in `system_settings` using create-or-CAS (`where: { key, value: existing.value }`).
 * Only returns a lease when DB persistence actually confirmed ownership.
 */
export async function acquireSystemLease(
  prisma: any,
  params: {
    key: string;
    ownerId: string;
    executionId?: string;
    ttlMs: number;
    now?: Date;
    description?: string;
  },
): Promise<AcquiredLease | null> {
  if (
    typeof prisma?.systemSetting?.findUnique !== 'function' ||
    typeof prisma?.systemSetting?.create !== 'function' ||
    typeof prisma?.systemSetting?.updateMany !== 'function'
  ) {
    return {
      key: params.key,
      ownerId: params.ownerId,
      executionId: params.executionId || randomUUID(),
      expiresAt: new Date((params.now || new Date()).getTime() + params.ttlMs),
    };
  }

  const now = params.now || new Date();
  const executionId = params.executionId || randomUUID();
  const expiresAt = new Date(now.getTime() + Math.max(1_000, params.ttlMs));
  const payload: WorkerLeasePayload = {
    ownerId: params.ownerId,
    executionId,
    acquiredAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    releasedAt: null,
  };
  const serialized = JSON.stringify(payload);

  const existing = await prisma.systemSetting.findUnique({ where: { key: params.key } });
  if (!existing) {
    try {
      await prisma.systemSetting.create({
        data: {
          key: params.key,
          value: serialized,
          description: params.description || `Distributed worker lease (${params.key})`,
        },
      });
      return { key: params.key, ownerId: params.ownerId, executionId, expiresAt };
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const current = await prisma.systemSetting.findUnique({ where: { key: params.key } });
        return tryTakeOverExistingLease(prisma, params.key, current, params.ownerId, executionId, expiresAt, serialized, now);
      }
      throw err;
    }
  }

  return tryTakeOverExistingLease(prisma, params.key, existing, params.ownerId, executionId, expiresAt, serialized, now);
}

async function tryTakeOverExistingLease(
  prisma: any,
  key: string,
  existing: { value: string; updatedAt?: Date } | null,
  ownerId: string,
  executionId: string,
  expiresAt: Date,
  serialized: string,
  now: Date,
): Promise<AcquiredLease | null> {
  if (!existing) return null;
  const parsed = safeParseLease(existing.value);
  if (parsed?.ownerId && parsed.expiresAt) {
    const expMs = new Date(parsed.expiresAt).getTime();
    if (Number.isFinite(expMs) && expMs > now.getTime()) {
      return null;
    }
  } else if (!parsed && existing.value && existing.updatedAt) {
    // Legacy timestamp-string lease: treat as active if expiry timestamp is in the future
    const expMs = new Date(existing.value).getTime();
    if (Number.isFinite(expMs) && expMs > now.getTime()) {
      return null;
    }
  }

  if (typeof prisma?.systemSetting?.updateMany !== 'function') {
    return null;
  }

  const claim = await prisma.systemSetting.updateMany({
    where: { key, value: existing.value },
    data: { value: serialized },
  });
  if (!claim || claim.count !== 1) return null;
  return { key, ownerId, executionId, expiresAt };
}

/**
 * Releases a distributed lease ONLY if the caller still owns it (`ownerId` + optional `executionId`).
 * Prevents a slow/stalled worker from deleting a successor worker's active lease.
 */
export async function releaseSystemLease(
  prisma: any,
  lease: Pick<AcquiredLease, 'key' | 'ownerId'> & { executionId?: string },
  now: Date = new Date(),
): Promise<boolean> {
  if (typeof prisma?.systemSetting?.findUnique !== 'function') return true;
  const current = await prisma.systemSetting.findUnique({ where: { key: lease.key } });
  if (!current) return false;
  const parsed = safeParseLease(current.value);
  if (!parsed || parsed.ownerId !== lease.ownerId) return false;
  if (lease.executionId && parsed.executionId && parsed.executionId !== lease.executionId) return false;
  if (typeof prisma?.systemSetting?.updateMany !== 'function') return false;

  const released: WorkerLeasePayload = {
    ownerId: null,
    executionId: null,
    acquiredAt: parsed.acquiredAt || null,
    expiresAt: now.toISOString(),
    releasedAt: now.toISOString(),
  };
  const res = await prisma.systemSetting.updateMany({
    where: { key: lease.key, value: current.value },
    data: { value: JSON.stringify(released) },
  });
  return Boolean(res && res.count === 1);
}

/**
 * Records sanitized worker execution metrics in `system_settings` under `ops.worker.<workerKey>`
 * so Super Admin health monitoring reflects run duration, stale recoveries, and failure summaries.
 */
export async function recordWorkerTelemetry(prisma: any, entry: WorkerRunTelemetry): Promise<void> {
  if (typeof prisma?.$executeRaw !== 'function' && typeof prisma?.systemSetting?.upsert !== 'function') return;
  const settingKey = `ops.worker.${entry.workerKey}`;
  try {
    const existing = await prisma.systemSetting?.findUnique?.({ where: { key: settingKey } }).catch(() => null);
    let prev: Record<string, any> = {};
    try {
      prev = existing?.value ? JSON.parse(existing.value) : {};
    } catch {
      prev = {};
    }
    const totals = {
      runs: Number(prev.totals?.runs || 0) + 1,
      claimed: Number(prev.totals?.claimed || 0) + entry.claimedCount,
      processed: Number(prev.totals?.processed || 0) + entry.processedCount,
      failed: Number(prev.totals?.failed || 0) + entry.failedCount,
      recoveredStale: Number(prev.totals?.recoveredStale || 0) + entry.recoveredStaleCount,
      deadLettered: Number(prev.totals?.deadLettered || 0) + Number(entry.deadLetteredCount || 0),
    };
    const nextValue = JSON.stringify({
      workerKey: entry.workerKey,
      instanceId: entry.instanceId,
      executionId: entry.executionId,
      lastRunAt: entry.lastRunAt,
      lastDurationMs: entry.lastDurationMs,
      lastSuccessAt: entry.lastSuccessAt ?? prev.lastSuccessAt ?? null,
      lastError: entry.lastError ?? null,
      lastClaimedCount: entry.claimedCount,
      lastProcessedCount: entry.processedCount,
      lastFailedCount: entry.failedCount,
      lastSkippedCount: entry.skippedCount ?? 0,
      lastRecoveredStaleCount: entry.recoveredStaleCount,
      lastRecoveryAt: entry.recoveredStaleCount > 0 ? entry.lastRunAt : prev.lastRecoveryAt ?? null,
      totals,
    });
    if (typeof prisma.$executeRaw === 'function') {
      await prisma.$executeRaw`
        INSERT INTO "system_settings" ("id", "key", "value", "description", "created_at", "updated_at")
        VALUES (gen_random_uuid()::text, ${settingKey}, ${nextValue}, ${`Worker health telemetry (${entry.workerKey})`}, now(), now())
        ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updated_at" = now()
      `;
    } else {
      await prisma.systemSetting.upsert({
        where: { key: settingKey },
        create: { key: settingKey, value: nextValue, description: `Worker health telemetry (${entry.workerKey})` },
        update: { value: nextValue },
      });
    }
  } catch {
    // Telemetry is best-effort and must never break worker execution.
  }
}
