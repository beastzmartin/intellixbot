/**
 * Backup state kept in system_settings (no schema change):
 *   ops.lastBackupAt  – ISO time of the last successful database backup (already shown in Super Admin health)
 *   ops.backup.status – JSON BackupStatus below
 */
export const LAST_BACKUP_AT_KEY = 'ops.lastBackupAt';
export const BACKUP_STATUS_KEY = 'ops.backup.status';
export const MAX_RECENT_RUNS = 20;

export interface BackupRunRecord {
  kind: string;
  status: 'SUCCESS' | 'FAILED';
  startedAt: string;
  finishedAt: string;
  objectKeys?: string[];
  sizeBytes?: number;
  sha256?: string;
  error?: string;
}

export interface RestoreDrillRecord {
  status: 'PASSED' | 'FAILED';
  at: string;
  objectKey?: string;
  detail?: string;
}

export interface BackupStatus {
  firstBackupAt?: string;
  lastSuccess?: BackupRunRecord;
  lastUploadsSuccess?: BackupRunRecord;
  lastConfigSuccess?: BackupRunRecord;
  lastRun?: BackupRunRecord;
  lastRestoreDrill?: RestoreDrillRecord;
  lastAlertAt?: string;
  recentRuns: BackupRunRecord[];
}

/** Minimal Prisma surface used here, so scripts and tests can pass their own. */
export interface SettingsStore {
  $transaction?: <T>(fn: (tx: any) => Promise<T>) => Promise<T>;
  systemSetting: {
    findUnique(args: { where: { key: string } }): Promise<{ value: string } | null>;
    updateMany?: (args: { where: { key: string; value?: string }; data: { value: string } }) => Promise<{ count: number }>;
    upsert(args: {
      where: { key: string };
      create: { key: string; value: string; description?: string };
      update: { value: string };
    }): Promise<unknown>;
  };
}

const storeMutexes = new WeakMap<object, Promise<void>>();

function runSerializedForStore<T>(store: SettingsStore, fn: () => Promise<T>): Promise<T> {
  const prev = storeMutexes.get(store) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  storeMutexes.set(
    store,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

function parseBackupStatusValue(raw: string | null | undefined): BackupStatus {
  if (!raw) return { recentRuns: [] };
  try {
    const parsed = JSON.parse(raw) as BackupStatus;
    return { ...parsed, recentRuns: Array.isArray(parsed.recentRuns) ? parsed.recentRuns : [] };
  } catch {
    return { recentRuns: [] };
  }
}

export async function readBackupStatus(store: SettingsStore): Promise<BackupStatus> {
  const row = await store.systemSetting.findUnique({ where: { key: BACKUP_STATUS_KEY } });
  return parseBackupStatusValue(row?.value);
}

async function mutateBackupStatus(
  store: SettingsStore,
  mutator: (current: BackupStatus, txStore: SettingsStore) => Promise<BackupStatus> | BackupStatus,
): Promise<BackupStatus> {
  return runSerializedForStore(store, async () => {
    if (typeof store.$transaction === 'function') {
      return store.$transaction(async (rawTx: any) => {
        if (typeof rawTx?.$executeRaw === 'function') {
          await rawTx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${BACKUP_STATUS_KEY}, 0))`;
        }
        const txStore: SettingsStore =
          rawTx?.systemSetting && typeof rawTx.systemSetting.findUnique === 'function' ? rawTx : store;
        const current = await readBackupStatus(txStore);
        const next = await mutator(current, txStore);
        await writeStatus(txStore, next);
        return next;
      });
    }

    if (typeof store.systemSetting.updateMany === 'function') {
      for (let attempt = 0; attempt < 5; attempt++) {
        const existing = await store.systemSetting.findUnique({ where: { key: BACKUP_STATUS_KEY } });
        const current = parseBackupStatusValue(existing?.value);
        const next = await mutator(current, store);
        const nextValue = JSON.stringify(next);
        if (!existing) {
          try {
            await store.systemSetting.upsert({
              where: { key: BACKUP_STATUS_KEY },
              create: {
                key: BACKUP_STATUS_KEY,
                value: nextValue,
                description: 'Offsite backup runs (written by the backup scripts).',
              },
              update: { value: nextValue },
            });
            return next;
          } catch {
            continue;
          }
        }
        const cas = await store.systemSetting.updateMany({
          where: { key: BACKUP_STATUS_KEY, value: existing.value },
          data: { value: nextValue },
        });
        if (cas.count === 1) return next;
      }
      throw new Error('Failed to update backup status cleanly due to concurrent writes.');
    }

    const current = await readBackupStatus(store);
    const next = await mutator(current, store);
    await writeStatus(store, next);
    return next;
  });
}

async function writeStatus(store: SettingsStore, status: BackupStatus) {
  const value = JSON.stringify(status);
  await store.systemSetting.upsert({
    where: { key: BACKUP_STATUS_KEY },
    create: {
      key: BACKUP_STATUS_KEY,
      value,
      description: 'Offsite backup runs (written by the backup scripts).',
    },
    update: { value },
  });
}

/** Records one backup run. Only successful database backups move ops.lastBackupAt. */
export async function recordBackupRun(
  store: SettingsStore,
  run: BackupRunRecord,
): Promise<BackupStatus> {
  return mutateBackupStatus(store, async (status, txStore) => {
    status.lastRun = run;
    status.recentRuns = [run, ...status.recentRuns].slice(0, MAX_RECENT_RUNS);
    const isDatabase = run.kind === 'db' || run.kind === 'pre-deploy';
    if (run.status === 'SUCCESS' && isDatabase) {
      if (!status.firstBackupAt) {
        status.firstBackupAt = run.finishedAt;
      }
      status.lastSuccess = run;
      await txStore.systemSetting.upsert({
        where: { key: LAST_BACKUP_AT_KEY },
        create: {
          key: LAST_BACKUP_AT_KEY,
          value: run.finishedAt,
          description: 'Last successful offsite database backup.',
        },
        update: { value: run.finishedAt },
      });
    } else if (run.status === 'SUCCESS' && run.kind === 'uploads') {
      status.lastUploadsSuccess = run;
    } else if (run.status === 'SUCCESS' && run.kind === 'config') {
      status.lastConfigSuccess = run;
    }
    return status;
  });
}

export async function recordRestoreDrill(
  store: SettingsStore,
  drill: RestoreDrillRecord,
): Promise<void> {
  await mutateBackupStatus(store, (status) => {
    status.lastRestoreDrill = drill;
    return status;
  });
}

export async function recordAlertSent(store: SettingsStore, at: Date): Promise<void> {
  await mutateBackupStatus(store, (status) => {
    status.lastAlertAt = at.toISOString();
    return status;
  });
}

/** Hours after which a missing database backup is a problem: one day plus a two-hour grace. */
export const BACKUP_STALE_HOURS = 26;
/** A restore drill runs monthly; older than this means it stopped. */
export const RESTORE_DRILL_STALE_DAYS = 35;

export type DrillFreshness = 'VERIFIED' | 'STALE' | 'FAILED' | 'NOT_RUN' | 'UNKNOWN';

export interface BackupHealth {
  state: 'OK' | 'STALE' | 'FAILED' | 'NEVER';
  verifiedRecoverable: boolean;
  drillFreshness: DrillFreshness;
  rpoTargetHours: number;
  rtoTargetMinutes: number;
  pitrSupported: boolean;
  problems: string[];
}

export const RPO_TARGET_HOURS = 24;
export const RTO_TARGET_MINUTES = 45;

/** Decides whether the platform admins should be told something is wrong with backups. */
export function assessBackupHealth(status: BackupStatus, now: Date): BackupHealth {
  const problems: string[] = [];
  let state: BackupHealth['state'] = 'OK';
  let drillFreshness: DrillFreshness = 'NOT_RUN';

  const last = status.lastSuccess?.finishedAt ? new Date(status.lastSuccess.finishedAt) : null;
  if (!last || Number.isNaN(last.getTime())) {
    state = 'NEVER';
    problems.push('No offsite database backup has succeeded yet.');
  } else if (now.getTime() - last.getTime() > BACKUP_STALE_HOURS * 3600 * 1000) {
    state = 'STALE';
    problems.push(
      `The last successful database backup was at ${last.toISOString()} (more than ${BACKUP_STALE_HOURS} hours ago).`,
    );
  }
  if (status.lastRun?.status === 'FAILED') {
    if (state === 'OK') state = 'FAILED';
    problems.push(
      `The latest ${status.lastRun.kind} backup failed at ${status.lastRun.finishedAt}: ${status.lastRun.error || 'unknown error'}.`,
    );
  }
  if (status.lastRestoreDrill?.status === 'FAILED') {
    drillFreshness = 'FAILED';
    problems.push(
      `The latest restore drill failed at ${status.lastRestoreDrill.at}: ${status.lastRestoreDrill.detail || 'see server logs'}.`,
    );
  } else if (status.lastRestoreDrill) {
    const drillAt = status.lastRestoreDrill.at ? new Date(status.lastRestoreDrill.at) : null;
    if (!drillAt || Number.isNaN(drillAt.getTime())) {
      drillFreshness = 'UNKNOWN';
      problems.push('The latest restore drill has no valid timestamp.');
    } else if (now.getTime() - drillAt.getTime() > RESTORE_DRILL_STALE_DAYS * 86400 * 1000) {
      drillFreshness = 'STALE';
      problems.push(`No restore drill has run since ${status.lastRestoreDrill.at}.`);
    } else {
      drillFreshness = 'VERIFIED';
    }
  } else if (last) {
    drillFreshness = 'NOT_RUN';
    const candidateDates = [
      status.firstBackupAt,
      ...(status.recentRuns || []).map((r) => r.finishedAt),
      status.lastSuccess?.finishedAt,
    ]
      .map((s) => (s ? new Date(s).getTime() : NaN))
      .filter((t) => Number.isFinite(t));
    const earliestMs = candidateDates.length ? Math.min(...candidateDates) : last.getTime();
    if (now.getTime() - earliestMs > RESTORE_DRILL_STALE_DAYS * 86400 * 1000) {
      problems.push(
        `No restore drill has ever been recorded since backups began at ${new Date(earliestMs).toISOString()}.`,
      );
    }
  }

  // Never claim a backup set is verified recoverable until a fresh, passing isolated restore drill exists.
  const verifiedRecoverable = state === 'OK' && drillFreshness === 'VERIFIED';

  return {
    state,
    verifiedRecoverable,
    drillFreshness,
    rpoTargetHours: RPO_TARGET_HOURS,
    rtoTargetMinutes: RTO_TARGET_MINUTES,
    pitrSupported: false,
    problems,
  };
}
