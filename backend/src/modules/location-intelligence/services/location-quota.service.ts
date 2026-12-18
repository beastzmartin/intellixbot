import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';

/** Without a limit set by platform staff, one workspace may use this share of a week of the platform's capacity. */
export const DEFAULT_WORKSPACE_SHARE = 0.25;

/**
 * A workspace's own weekly allowance: the configured one, or its share of seven platform days. Never more than a week
 * of the platform. The platform's daily limit still applies on top of it, so no workspace can take a whole day alone
 * unless staff set it that high.
 */
export function workspaceAllowance(platformDailyLimit: number, configured?: number | null): number {
  if (platformDailyLimit <= 0) return 0;
  if (configured != null && configured < 0) return 0;
  const week = platformDailyLimit * 7;
  return Math.max(0, Math.min(week, configured ?? Math.max(1, Math.ceil(week * DEFAULT_WORKSPACE_SHARE))));
}

export type ReservationResult = 'OK' | 'WORKSPACE_LIMIT' | 'PLATFORM_LIMIT';

class LimitReached extends Error {
  constructor(readonly result: Exclude<ReservationResult, 'OK'>) {
    super(result);
  }
}

export const usageDay = (at = new Date()): string => at.toISOString().slice(0, 10);

/** The Monday (UTC) a week of workspace usage starts on, as YYYY-MM-DD. */
export const usageWeek = (at = new Date()): string => {
  const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};

/**
 * PHX-011: allowances for billable map and address calls: per workspace and week, and for the platform per day. A call
 * is reserved in both counters before it is made, in one transaction with conditional writes, so parallel requests
 * cannot pass either limit. A reserved call counts whether or not the provider answered, since it may be billed. A
 * new week starts on Monday 00:00 UTC for a workspace, a new day at 00:00 UTC for the platform. When the counters cannot be written the reservation throws, and no call is made.
 */
@Injectable()
export class LocationQuotaService {
  constructor(private readonly prisma: PrismaService) {}

  async reserve(
    /** From the authenticated route, after membership was checked */
    workspaceId: string,
    provider: string,
    kind: string,
    limits: { platform: number; workspace?: number | null },
    opts?: { sharedKinds?: string[]; units?: number },
  ): Promise<ReservationResult> {
    const day = usageDay();
    const week = usageWeek();
    const units = opts?.units ?? 1;
    if (!Number.isInteger(units) || units < 1 || units > 10_000) {
      throw new Error('INVALID_QUOTA_UNITS');
    }
    const own = workspaceAllowance(limits.platform, limits.workspace);
    if (limits.platform <= 0) return 'PLATFORM_LIMIT';
    if (own <= 0) return 'WORKSPACE_LIMIT';
    const poolKinds = opts?.sharedKinds?.length ? Array.from(new Set([kind, ...opts.sharedKinds])).sort() : [kind];
    const poolKey = poolKinds.join(',');
    try {
      await this.prisma.$transaction(async (tx) => {
        // Always lock the workspace pool before the platform pool so concurrent multi-tenant calls never deadlock.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('lq:ws'), hashtext(${`${workspaceId}:${week}:${provider}:${poolKey}`}))`;
        const wsUsedRows = await tx.$queryRaw<Array<{ total: number }>>`
          SELECT COALESCE(SUM(calls), 0)::int AS total
          FROM location_workspace_provider_usage
          WHERE workspace_id = ${workspaceId}
            AND period = ${week}
            AND provider = ${provider}
            AND kind = ANY(${poolKinds}::text[])`;
        const wsUsed = Number(wsUsedRows[0]?.total ?? 0);
        if (wsUsed + units > own) throw new LimitReached('WORKSPACE_LIMIT');

        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('lq:pf'), hashtext(${`${day}:${provider}:${poolKey}`}))`;
        const pfUsedRows = await tx.$queryRaw<Array<{ total: number }>>`
          SELECT COALESCE(SUM(calls), 0)::int AS total
          FROM location_provider_usage
          WHERE day = ${day}
            AND provider = ${provider}
            AND kind = ANY(${poolKinds}::text[])`;
        const pfUsed = Number(pfUsedRows[0]?.total ?? 0);
        if (pfUsed + units > limits.platform) throw new LimitReached('PLATFORM_LIMIT');

        await tx.$executeRaw`
          INSERT INTO location_workspace_provider_usage AS u (workspace_id, period, provider, kind, calls, failures, updated_at)
          VALUES (${workspaceId}, ${week}, ${provider}, ${kind}, ${units}, 0, NOW())
          ON CONFLICT (workspace_id, period, provider, kind)
          DO UPDATE SET calls = u.calls + ${units}, updated_at = NOW()`;
        await tx.$executeRaw`
          INSERT INTO location_provider_usage AS u (day, provider, kind, calls, failures, updated_at)
          VALUES (${day}, ${provider}, ${kind}, ${units}, 0, NOW())
          ON CONFLICT (day, provider, kind)
          DO UPDATE SET calls = u.calls + ${units}, updated_at = NOW()`;
      });
      return 'OK';
    } catch (err) {
      if (err instanceof LimitReached) return err.result;
      throw err;
    }
  }

  /** The reserved call got no usable answer. Statistics only: the call stays counted. */
  async failed(workspaceId: string, provider: string, kind: string): Promise<void> {
    const data = { failures: { increment: 1 } };
    await Promise.all([
      this.prisma.locationWorkspaceProviderUsage.updateMany({ where: { workspaceId, period: usageWeek(), provider, kind }, data }),
      this.prisma.locationProviderUsage.updateMany({ where: { day: usageDay(), provider, kind }, data }),
    ]).catch(() => undefined);
  }

  /** Calls that are only counted, never limited (maps shown in the browser, tests by platform staff). */
  async record(provider: string, kind: string, failed: boolean, workspaceId?: string): Promise<void> {
    const key = { day: usageDay(), provider, kind };
    const create = { ...key, calls: 1, failures: failed ? 1 : 0 };
    const update = { calls: { increment: 1 }, ...(failed ? { failures: { increment: 1 } } : {}) };
    await Promise.all([
      this.prisma.locationProviderUsage.upsert({ where: { day_provider_kind: key }, create, update }),
      workspaceId
        ? this.prisma.locationWorkspaceProviderUsage.upsert({
            where: { workspaceId_period_provider_kind: { workspaceId, period: usageWeek(), provider, kind } },
            create: { workspaceId, period: usageWeek(), provider, kind, calls: create.calls, failures: create.failures },
            update,
          })
        : null,
    ]).catch(() => undefined);
  }
}
