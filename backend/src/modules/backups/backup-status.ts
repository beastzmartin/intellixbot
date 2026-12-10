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
  lastSuccess?: BackupRunRecord;
  lastRun?: BackupRunRecord;
  lastRestoreDrill?: RestoreDrillRecord;
  lastAlertAt?: string;
  recentRuns: BackupRunRecord[];
}

/** Minimal Prisma surface used here, so scripts and tests can pass their own. */
export interface SettingsStore {
  systemSetting: {
    findUnique(args: { where: { key: string } }): Promise<{ value: string } | null>;
    upsert(args: {
      where: { key: string };
      create: { key: string; value: string; description?: string };
      update: { value: string };
    }): Promise<unknown>;
  };
}

export async function readBackupStatus(store: SettingsStore): Promise<BackupStatus> {
  const row = await store.systemSetting.findUnique({ where: { key: BACKUP_STATUS_KEY } });
  if (!row) return { recentRuns: [] };
  try {
    const parsed = JSON.parse(row.value) as BackupStatus;
    return { ...parsed, recentRuns: Array.isArray(parsed.recentRuns) ? parsed.recentRuns : [] };
  } catch {
    return { recentRuns: [] };
  }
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
  const status = await readBackupStatus(store);
  status.lastRun = run;
  status.recentRuns = [run, ...status.recentRuns].slice(0, MAX_RECENT_RUNS);
  const isDatabase = run.kind === 'db' || run.kind === 'pre-deploy';
  if (run.status === 'SUCCESS' && isDatabase) {
    status.lastSuccess = run;
    await store.systemSetting.upsert({
      where: { key: LAST_BACKUP_AT_KEY },
      create: {
        key: LAST_BACKUP_AT_KEY,
        value: run.finishedAt,
        description: 'Last successful offsite database backup.',
      },
      update: { value: run.finishedAt },
    });
  }
  await writeStatus(store, status);
  return status;
}

export async function recordRestoreDrill(
  store: SettingsStore,
  drill: RestoreDrillRecord,
): Promise<void> {
  const status = await readBackupStatus(store);
  status.lastRestoreDrill = drill;
  await writeStatus(store, status);
}

export async function recordAlertSent(store: SettingsStore, at: Date): Promise<void> {
  const status = await readBackupStatus(store);
  status.lastAlertAt = at.toISOString();
  await writeStatus(store, status);
}

/** Hours after which a missing database backup is a problem: one day plus a two-hour grace. */
export const BACKUP_STALE_HOURS = 26;
/** A restore drill runs monthly; older than this means it stopped. */
export const RESTORE_DRILL_STALE_DAYS = 35;

export interface BackupHealth {
  state: 'OK' | 'STALE' | 'FAILED' | 'NEVER';
  problems: string[];
}

/** Decides whether the platform admins should be told something is wrong with backups. */
export function assessBackupHealth(status: BackupStatus, now: Date): BackupHealth {
  const problems: string[] = [];
  let state: BackupHealth['state'] = 'OK';
  const last = status.lastSuccess?.finishedAt ? new Date(status.lastSuccess.finishedAt) : null;
  if (!last) {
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
    problems.push(
      `The latest restore drill failed at ${status.lastRestoreDrill.at}: ${status.lastRestoreDrill.detail || 'see server logs'}.`,
    );
  } else if (
    last &&
    status.lastRestoreDrill?.at &&
    now.getTime() - new Date(status.lastRestoreDrill.at).getTime() >
      RESTORE_DRILL_STALE_DAYS * 86400 * 1000
  ) {
    problems.push(`No restore drill has run since ${status.lastRestoreDrill.at}.`);
  }
  return { state, problems };
}
