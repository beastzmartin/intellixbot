import { hostname } from 'os';

const int = (key: string, fallback: number, min: number, max: number): number => {
  const v = Number.parseInt(process.env[key] || '', 10);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
};

/** Read at use, so tests and deployments can set them without code changes. */
export const limits = {
  maxRows: () => int('REPORT_MAX_ROWS', 50_000, 1, 1_000_000),
  /** Tasks one live page or summary may read */
  insightTasks: () => int('REPORT_INSIGHT_MAX_TASKS', 50_000, 1, 500_000),
  pdfRows: () => int('REPORT_PDF_MAX_ROWS', 5_000, 1, 50_000),
  batchSize: () => int('REPORT_BATCH_SIZE', 500, 10, 2_000),
  previewRows: () => 10,
  activePerUser: () => int('REPORT_MAX_ACTIVE_PER_USER', 5, 1, 100),
  activePerWorkspace: () => int('REPORT_MAX_ACTIVE_PER_WORKSPACE', 20, 1, 500),
  runningPerWorkspace: () => int('REPORT_MAX_RUNNING_PER_WORKSPACE', 2, 1, 50),
  concurrency: () => int('REPORT_WORKER_CONCURRENCY', 2, 1, 20),
  pollMs: () => int('REPORT_WORKER_POLL_MS', 2_000, 250, 60_000),
  leaseMs: () => int('REPORT_JOB_LEASE_MS', 60_000, 5_000, 600_000),
  timeoutMs: () => int('REPORT_JOB_TIMEOUT_MS', 600_000, 1_000, 3_600_000),
  queryTimeoutMs: () => int('REPORT_QUERY_TIMEOUT_MS', 60_000, 1_000, 600_000),
  maxAttempts: () => int('REPORT_JOB_MAX_ATTEMPTS', 3, 1, 10),
  backoffMs: () => int('REPORT_JOB_BACKOFF_MS', 5_000, 10, 600_000),
  downloadTtlMs: () => int('REPORT_DOWNLOAD_LINK_TTL_SECONDS', 300, 1, 3_600) * 1000,
  workerEnabled: () =>
    process.env.REPORT_WORKER_ENABLED
      ? process.env.REPORT_WORKER_ENABLED === 'true'
      : process.env.NODE_ENV !== 'test' && !process.env.JEST_WORKER_ID,
  workerName: () => `${hostname()}:${process.pid}`,
};
