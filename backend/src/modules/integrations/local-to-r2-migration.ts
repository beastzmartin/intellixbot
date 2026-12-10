import * as crypto from 'crypto';
import { StorageDriver } from './storage-driver.interface';

export const LOCAL_PROVIDER_ALIASES = ['LOCAL', 'LOCAL_STORAGE'];

export type MigrationOutcome =
  'MIGRATED' | 'WOULD_MIGRATE' | 'MISSING_ON_DISK' | 'CHECKSUM_MISMATCH' | 'FAILED';

export interface MigrationItemResult {
  table: 'stored_file_assets' | 'task_attachments' | 'project_attachments';
  id: string;
  storageKey: string;
  outcome: MigrationOutcome;
  targetKey?: string;
  error?: string;
}

export interface MigrationSummary {
  apply: boolean;
  migrated: number;
  wouldMigrate: number;
  missingOnDisk: number;
  checksumMismatch: number;
  failed: number;
  items: MigrationItemResult[];
}

interface LocalFileRow {
  id: string;
  storageKey: string;
  checksum: string | null;
  sizeBytes: number;
}

/** The subset of Prisma the migration needs; lets tests pass a small fake. */
export interface MigrationStore {
  storedFileAsset: {
    findMany(args: unknown): Promise<LocalFileRow[]>;
    update(args: unknown): Promise<unknown>;
  };
  taskAttachment: {
    findMany(args: unknown): Promise<LocalFileRow[]>;
    update(args: unknown): Promise<unknown>;
  };
  projectAttachment: {
    findMany(args: unknown): Promise<LocalFileRow[]>;
    update(args: unknown): Promise<unknown>;
  };
}

/**
 * Copies files stored on the server disk to Cloudflare R2 and repoints their rows.
 * - Dry run unless `apply` is true: nothing is uploaded or changed.
 * - Idempotent and resumable: the target key is derived from the old key, rows already on R2 are not selected,
 *   and an object already present on R2 with the same size is reused instead of uploaded again.
 * - Every upload is checked (SHA-256 of the local bytes against the stored checksum when one exists, and a HEAD
 *   on R2 for the size) before the row is changed. Local files are never deleted.
 */
export class LocalToR2Migrator {
  private readonly copied = new Map<string, { storageKey: string; bucketName: string | null }>();

  constructor(
    private readonly store: MigrationStore,
    private readonly source: StorageDriver,
    private readonly target: StorageDriver,
    private readonly opts: {
      apply: boolean;
      pathPrefix?: string;
      batchSize?: number;
      log?: (line: string) => void;
    },
  ) {}

  targetKeyFor(localKey: string): string {
    const cleaned = String(localKey || '')
      .replace(/^\/+/, '')
      .replace(/^uploads\//, '');
    const prefix = (this.opts.pathPrefix || '').replace(/^\/+|\/+$/g, '');
    return prefix ? `${prefix}/${cleaned}` : cleaned;
  }

  async run(): Promise<MigrationSummary> {
    const items: MigrationItemResult[] = [];
    const tables: Array<
      [MigrationItemResult['table'], MigrationStore[keyof MigrationStore], 'asset' | 'attachment']
    > = [
      ['stored_file_assets', this.store.storedFileAsset, 'asset'],
      ['task_attachments', this.store.taskAttachment, 'attachment'],
      ['project_attachments', this.store.projectAttachment, 'attachment'],
    ];
    for (const [table, delegate, kind] of tables) {
      const providerField = kind === 'asset' ? 'providerKey' : 'storageProvider';
      let cursor: string | undefined;
      for (;;) {
        const rows = await delegate.findMany({
          where: {
            deletedAt: null,
            [providerField]: { in: LOCAL_PROVIDER_ALIASES },
            ...(cursor ? { id: { gt: cursor } } : {}),
          },
          select: { id: true, storageKey: true, checksum: true, sizeBytes: true },
          orderBy: { id: 'asc' },
          take: this.opts.batchSize || 200,
        });
        if (rows.length === 0) break;
        for (const row of rows) {
          const result = await this.migrateRow(table, delegate, kind, row);
          items.push(result);
          this.opts.log?.(
            `${result.outcome.padEnd(17)} ${table} ${row.id} ${row.storageKey}${result.error ? ` — ${result.error}` : ''}`,
          );
        }
        cursor = rows[rows.length - 1].id;
      }
    }
    const count = (o: MigrationOutcome) => items.filter((i) => i.outcome === o).length;
    return {
      apply: this.opts.apply,
      migrated: count('MIGRATED'),
      wouldMigrate: count('WOULD_MIGRATE'),
      missingOnDisk: count('MISSING_ON_DISK'),
      checksumMismatch: count('CHECKSUM_MISMATCH'),
      failed: count('FAILED'),
      items,
    };
  }

  private async migrateRow(
    table: MigrationItemResult['table'],
    delegate: MigrationStore[keyof MigrationStore],
    kind: 'asset' | 'attachment',
    row: LocalFileRow,
  ): Promise<MigrationItemResult> {
    const base = { table, id: row.id, storageKey: row.storageKey };
    try {
      const head = await this.source.headObject(row.storageKey);
      if (!head.exists) return { ...base, outcome: 'MISSING_ON_DISK' };
      const targetKey = this.targetKeyFor(row.storageKey);
      if (!this.opts.apply) return { ...base, outcome: 'WOULD_MIGRATE', targetKey };

      let placed = this.copied.get(row.storageKey);
      if (!placed) {
        const buffer = await this.source.getObject(row.storageKey);
        const sha = crypto.createHash('sha256').update(buffer).digest('hex');
        if (row.checksum && row.checksum.toLowerCase() !== sha) {
          return {
            ...base,
            outcome: 'CHECKSUM_MISMATCH',
            targetKey,
            error: 'local file does not match the stored checksum',
          };
        }
        const existing = await this.target.headObject(targetKey);
        let bucketName: string | null = null;
        if (existing.exists && existing.sizeBytes === buffer.byteLength) {
          bucketName = null;
        } else {
          const put = await this.target.putObject({
            key: targetKey,
            buffer,
            contentType: 'application/octet-stream',
          });
          bucketName = put.bucketName;
          const check = await this.target.headObject(put.storageKey, put.bucketName);
          if (
            !check.exists ||
            (check.sizeBytes !== undefined && check.sizeBytes !== buffer.byteLength)
          ) {
            return {
              ...base,
              outcome: 'FAILED',
              targetKey,
              error: 'object not found on R2 after upload',
            };
          }
        }
        placed = { storageKey: targetKey, bucketName };
        this.copied.set(row.storageKey, placed);
      }

      const data =
        kind === 'asset'
          ? {
              providerKey: 'CLOUDFLARE_R2',
              storageKey: placed.storageKey,
              ...(placed.bucketName ? { bucketName: placed.bucketName } : {}),
            }
          : {
              storageProvider: 'CLOUDFLARE_R2',
              storageKey: placed.storageKey,
              ...(placed.bucketName ? { storageBucket: placed.bucketName } : {}),
            };
      await delegate.update({ where: { id: row.id }, data });
      return { ...base, outcome: 'MIGRATED', targetKey: placed.storageKey };
    } catch (err) {
      return {
        ...base,
        outcome: 'FAILED',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
