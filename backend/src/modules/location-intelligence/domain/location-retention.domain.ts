export const LOCATION_RETENTION_DEFAULTS = {
  batchSize: 1000,
  maxBatchSize: 5000,
  minDays: 1,
  maxDays: 3650,
  staleVisitHours: 12,
  geocodeCacheDays: 90,
  workspaceUsageDays: 90,
  discoveryPageSize: 2000,
  leaseTtlMs: 10 * 60_000,
} as const;

export const OPEN_ATTENDANCE_REVIEW_STATUSES = [
  'PENDING',
  'MORE_EVIDENCE_REQUESTED',
  'APPEALED',
] as const;

export const OPEN_ATTENDANCE_WORKFORCE_REQUEST_STATUSES = [
  'PENDING',
  'IN_REVIEW',
  'CHANGES_REQUESTED',
] as const;

export type WorkspacePolicySource =
  | 'WORKSPACE_CONFIG'
  | 'PLATFORM_MAX_FALLBACK';

export type WorkspacePolicySkipReason =
  | 'UNRESOLVED_WORKSPACE'
  | 'LEGAL_HOLD'
  | 'INVALID_PLATFORM_POLICY'
  | 'INVALID_WORKSPACE_POLICY';

export type WorkspaceRetentionResolution =
  | {
      eligible: true;
      effectiveDays: number;
      punchRetentionDays: number;
      policySource: WorkspacePolicySource;
      platformMaxDays: number;
      workspaceRetentionDays: number | null;
    }
  | {
      eligible: false;
      reason: WorkspacePolicySkipReason;
    };

function isValidDays(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= LOCATION_RETENTION_DEFAULTS.minDays &&
    value <= LOCATION_RETENTION_DEFAULTS.maxDays
  );
}

/**
 * Resolves authoritative workspace retention settings under strict fail-closed validation:
 * - Unresolved workspaces (missing `workspaces` row) are never inferred or cleaned.
 * - Active legal holds halt all destructive cleanup for the workspace.
 * - Corrupt/non-positive configured retention values never fall back to shorter deletion.
 * - Missing `LocationWorkspaceConfig` falls back conservatively to the finite platform maximum
 *   (never immediate `0`-day deletion and never unbounded infinite retention).
 */
export function resolveWorkspaceRetentionPolicy(params: {
  workspaceExists: boolean;
  legalHold: boolean;
  platformMaxRetentionDays: unknown;
  workspaceConfig: { retentionDays: unknown } | null;
  attendanceMaxRetentionDays?: unknown;
}): WorkspaceRetentionResolution {
  if (!params.workspaceExists) {
    return { eligible: false, reason: 'UNRESOLVED_WORKSPACE' };
  }
  if (params.legalHold) {
    return { eligible: false, reason: 'LEGAL_HOLD' };
  }
  const platformMax =
    params.platformMaxRetentionDays === null || params.platformMaxRetentionDays === undefined
      ? NaN
      : Number(params.platformMaxRetentionDays);
  if (!isValidDays(platformMax)) {
    return { eligible: false, reason: 'INVALID_PLATFORM_POLICY' };
  }

  let effectiveDays = platformMax;
  let policySource: WorkspacePolicySource = 'PLATFORM_MAX_FALLBACK';
  let workspaceRetentionDays: number | null = null;

  if (params.workspaceConfig !== null) {
    const wsDays =
      params.workspaceConfig.retentionDays === null || params.workspaceConfig.retentionDays === undefined
        ? NaN
        : Number(params.workspaceConfig.retentionDays);
    if (!isValidDays(wsDays)) {
      return { eligible: false, reason: 'INVALID_WORKSPACE_POLICY' };
    }
    effectiveDays = Math.min(wsDays, platformMax);
    policySource = 'WORKSPACE_CONFIG';
    workspaceRetentionDays = wsDays;
  }

  const rawAttMax =
    params.attendanceMaxRetentionDays === null || params.attendanceMaxRetentionDays === undefined
      ? platformMax
      : Number(params.attendanceMaxRetentionDays);
  const punchRetentionDays = isValidDays(rawAttMax)
    ? Math.min(effectiveDays, rawAttMax)
    : effectiveDays;

  return {
    eligible: true,
    effectiveDays,
    punchRetentionDays,
    policySource,
    platformMaxDays: platformMax,
    workspaceRetentionDays,
  };
}

/**
 * Exact cutoff instant preserving millisecond timestamp precision: records strictly older
 * (`timestamp < cutoff`) are expired; exact boundary timestamps (`=== cutoff`) survive.
 */
export function computeRetentionCutoff(referenceNow: Date, retentionDays: number): Date {
  if (!isValidDays(retentionDays)) {
    throw new Error(`Invalid retention days: ${String(retentionDays)}`);
  }
  return new Date(referenceNow.getTime() - retentionDays * 86_400_000);
}

export function clampRetentionBatchSize(batchSize?: number): number {
  if (batchSize === undefined || batchSize === null) {
    return LOCATION_RETENTION_DEFAULTS.batchSize;
  }
  const parsed = Math.trunc(Number(batchSize));
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 1;
  }
  return Math.min(parsed, LOCATION_RETENTION_DEFAULTS.maxBatchSize);
}
