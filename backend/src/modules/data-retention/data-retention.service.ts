import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { dec, roundDec } from '../../common/utils/decimal.util';
import { PrismaService } from '../../core/database/prisma.service';
import {
  AcquiredLease,
  acquireSystemLease,
  createWorkerInstanceId,
  recordWorkerTelemetry,
  releaseSystemLease,
  sanitizeWorkerError,
} from '../../core/database/worker-lease.util';
import { PlatformStorageService } from '../integrations/platform-storage.service';
import { EmailService } from '../invitations/services/email.service';
import { AuditService } from '../audit/audit.service';
import { BackupMonitorService } from '../backups/backup-monitor.service';
import { WhatsAppAssistantRetentionService } from '../integrations-hub/messaging/whatsapp-assistant-retention.service';
import { PlatformActor, PlatformAuditService } from '../saas/core/platform-audit.service';
import { CsvFileWriter } from './csv-file-writer';
import {
  blockedPayrollMonths,
  computeCutoffs,
  cycleKeyFor,
  effectiveMonths,
  isRunWindowOpen,
  monthKey,
  NOTICE_DAYS,
  NOTIFICATION_RETENTION_DAYS,
  ON_DEMAND_EXPORT_COOLDOWN_HOURS,
  ON_DEMAND_EXPORT_KEEP_DAYS,
  policyTable,
  resolveMode,
  RETENTION_EXPORT_KEEP_MONTHS,
  RetentionCutoffs,
  RetentionItem,
  RetentionMode,
} from './retention-policy';

const BATCH = 1000;
const HOUR = 3_600_000;
const MODE_SETTING_KEY = 'retention.mode';
const LEASE_SETTING_KEY = 'retention.lease';
const NOTIFICATION_CLEANUP_KEY = 'retention.notifications.lastRun';
const WHATSAPP_CLEANUP_KEY = 'retention.whatsapp.lastRun';
const FINISHED_DELIVERY_STATUSES = [
  'ACCEPTED',
  'SENT',
  'DELIVERED',
  'READ',
  'FAILED',
  'CANCELLED',
  'SUPPRESSED',
  'EXPIRED',
];

type Row = Record<string, unknown> & { id: string };

interface ExportFileEntry {
  file: string;
  rows?: number;
  bytes: number;
  sha256: string;
  assetId: string;
}

export interface AttendanceSummaryRow {
  employeeId: string;
  userId: string | null;
  month: string;
  recordCount: number;
  presentDays: number;
  lateDays: number;
  halfDays: number;
  absentDays: number;
  leaveDays: number;
  holidayDays: number;
  weeklyOffDays: number;
  remoteDays: number;
  workMinutes: number;
  overtimeMinutes: number;
  lateMinutes: number;
  payableUnits: number;
}

const STATUS_FIELD: Record<string, keyof AttendanceSummaryRow> = {
  PRESENT: 'presentDays',
  LATE: 'lateDays',
  HALF_DAY: 'halfDays',
  ABSENT: 'absentDays',
  ON_LEAVE: 'leaveDays',
  HOLIDAY: 'holidayDays',
  WEEKLY_OFF: 'weeklyOffDays',
  REMOTE: 'remoteDays',
};

/** Adds one daily attendance row to per-employee, per-month totals. */
export function addToAttendanceSummary(
  acc: Map<string, AttendanceSummaryRow>,
  r: {
    employeeId: string;
    userId?: string | null;
    date: Date;
    status: string;
    workMinutes?: number | null;
    overtimeMinutes?: number | null;
    lateMinutes?: number | null;
    payableUnits?: Prisma.Decimal.Value | number | null;
  },
) {
  const month = monthKey(r.date.getUTCFullYear(), r.date.getUTCMonth() + 1);
  const key = `${r.employeeId}|${month}`;
  let s = acc.get(key);
  if (!s) {
    s = {
      employeeId: r.employeeId,
      userId: r.userId ?? null,
      month,
      recordCount: 0,
      presentDays: 0,
      lateDays: 0,
      halfDays: 0,
      absentDays: 0,
      leaveDays: 0,
      holidayDays: 0,
      weeklyOffDays: 0,
      remoteDays: 0,
      workMinutes: 0,
      overtimeMinutes: 0,
      lateMinutes: 0,
      payableUnits: 0,
    };
    acc.set(key, s);
  }
  s.recordCount++;
  const field = STATUS_FIELD[r.status];
  if (field) (s[field] as number)++;
  s.workMinutes += r.workMinutes || 0;
  s.overtimeMinutes += r.overtimeMinutes || 0;
  s.lateMinutes += r.lateMinutes || 0;
  s.payableUnits = roundDec(dec(s.payableUnits).plus(dec(r.payableUnits ?? 0)), 4).toNumber();
}

/**
 * Data retention (DEC-344). Monthly per workspace: plan → (apply mode) export to R2 + verify + notice e-mail to
 * workspace admins → after NOTICE_DAYS delete what was exported (and archive completed tasks). Report-only unless
 * the mode is APPLY. A legal hold on a workspace stops everything for it. See docs/operations/DATA_RETENTION.md.
 */
@Injectable()
export class DataRetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DataRetentionService.name);
  private readonly instanceId = createWorkerInstanceId('data-retention');
  private activeLease: AcquiredLease | null = null;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PlatformStorageService,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly backupMonitor?: BackupMonitorService,
    @Optional() private readonly platformAudit?: PlatformAuditService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.DATA_RETENTION_ENABLED === 'false') return;
    this.timer = setInterval(() => {
      void this.tick().catch((e: Error) => this.logger.warn(`Retention tick failed: ${e.message}`));
    }, HOUR);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ------------------------------------------------------------------ settings

  async mode(): Promise<RetentionMode> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: MODE_SETTING_KEY } });
    return resolveMode(row?.value, process.env.DATA_RETENTION_MODE);
  }

  async workspaceSettings(workspaceId: string) {
    const row = await this.prisma.workspaceDataRetentionSetting.findUnique({
      where: { workspaceId },
    });
    return { row, months: effectiveMonths(row || {}) };
  }

  private email(): EmailService | null {
    try {
      return this.moduleRef?.get(EmailService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  private webBase() {
    return (process.env.APP_WEB_URL || 'http://localhost:3000').replace(/\/+$/, '');
  }

  // ------------------------------------------------------------------ access

  /** Workspace owner, or an ACTIVE member whose member type or role is OWNER/ADMIN. Managers are not admins here. */
  async isWorkspaceAdmin(userId: string, workspaceId: string, ownerOnly = false): Promise<boolean> {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { ownerId: true, deletedAt: true },
    });
    if (!ws || ws.deletedAt) return false;
    if (ws.ownerId === userId) return true;
    const keys = ownerOnly ? ['OWNER'] : ['OWNER', 'ADMIN'];
    const m = await this.prisma.workspaceMembership.findFirst({
      where: {
        workspaceId,
        userId,
        status: 'ACTIVE',
        OR: [{ memberType: { in: keys } }, { role: { key: { in: keys } } }],
      },
      select: { id: true },
    });
    return Boolean(m);
  }

  async assertWorkspaceAdmin(userId: string, workspaceId: string, ownerOnly = false) {
    if (!(await this.isWorkspaceAdmin(userId, workspaceId, ownerOnly))) {
      throw new ForbiddenException({
        code: ownerOnly ? 'WORKSPACE_OWNER_REQUIRED' : 'WORKSPACE_ADMIN_REQUIRED',
        message: ownerOnly
          ? 'Only the workspace owner can change this.'
          : 'Only workspace owners and admins can see data retention and exports.',
      });
    }
  }

  /** Owner/admin e-mail addresses, resolved on the server from memberships (never from client input). */
  async adminEmails(workspaceId: string): Promise<string[]> {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { owner: { select: { email: true, deletedAt: true } } },
    });
    const members = await this.prisma.workspaceMembership.findMany({
      where: {
        workspaceId,
        status: 'ACTIVE',
        OR: [
          { memberType: { in: ['OWNER', 'ADMIN'] } },
          { role: { key: { in: ['OWNER', 'ADMIN'] } } },
        ],
      },
      select: { user: { select: { email: true, deletedAt: true } } },
    });
    const emails = new Set<string>();
    if (ws?.owner?.email && !ws.owner.deletedAt) emails.add(ws.owner.email.toLowerCase());
    for (const m of members)
      if (m.user?.email && !m.user.deletedAt) emails.add(m.user.email.toLowerCase());
    return [...emails];
  }

  // ------------------------------------------------------------------ where clauses

  private monthRange(key: string): { gte: Date; lt: Date } {
    const [y, m] = key.split('-').map(Number);
    return { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) };
  }

  async attendanceBlockedMonths(workspaceId: string, cutoffs: RetentionCutoffs): Promise<string[]> {
    const cutoff = new Date(cutoffs.attendanceBefore);
    const runs = await this.prisma.hrmsPayrollRun.findMany({
      where: {
        workspaceId,
        periodKey: { lt: monthKey(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1) },
      },
      select: { periodKey: true, status: true },
    });
    return [...blockedPayrollMonths(runs)].sort();
  }

  attendanceWhere(
    workspaceId: string,
    cutoffs: RetentionCutoffs,
    blockedMonths: string[],
    unchangedSince?: Date,
  ): Prisma.AttendanceRecordWhereInput {
    return {
      workspaceId,
      date: { lt: new Date(cutoffs.attendanceBefore) },
      ...(blockedMonths.length
        ? { NOT: blockedMonths.map((k) => ({ date: this.monthRange(k) })) }
        : {}),
      ...(unchangedSince ? { updatedAt: { lte: unchangedSince } } : {}),
    };
  }

  taskTrashWhere(
    workspaceId: string,
    cutoffs: RetentionCutoffs,
    unchangedSince?: Date,
  ): Prisma.TaskWhereInput {
    const before = new Date(cutoffs.taskTrashBefore);
    return {
      workspaceId,
      deletedAt: { not: null, lt: before },
      // never cascade into a subtask that is live or trashed more recently
      subtasks: { none: { OR: [{ deletedAt: null }, { deletedAt: { gte: before } }] } },
      ...(unchangedSince ? { updatedAt: { lte: unchangedSince } } : {}),
    };
  }

  activityWhere(
    workspaceId: string,
    cutoffs: RetentionCutoffs,
    unchangedSince?: Date,
  ): Prisma.TaskActivityWhereInput {
    return {
      workspaceId,
      createdAt: {
        lt: new Date(cutoffs.activityBefore),
        ...(unchangedSince ? { lte: unchangedSince } : {}),
      },
    };
  }

  completedWhere(workspaceId: string, cutoffs: RetentionCutoffs): Prisma.TaskWhereInput {
    return {
      workspaceId,
      deletedAt: null,
      isArchived: false,
      completedAt: { not: null, lt: new Date(cutoffs.completedBefore) },
    };
  }

  /** Roots whose subtree contains a task that is not eligible (deeper than one level). */
  private async blockedTaskRoots(ids: string[], before: Date): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.prisma.$queryRaw<Array<{ root: string }>>`
      WITH RECURSIVE tree AS (
        SELECT id AS root, id FROM tasks WHERE id = ANY(${ids}::text[])
        UNION ALL
        SELECT tree.root, c.id FROM tasks c JOIN tree ON c.parent_task_id = tree.id
      )
      SELECT DISTINCT tree.root FROM tree JOIN tasks x ON x.id = tree.id
      WHERE x.deleted_at IS NULL
         OR x.deleted_at >= ${before.toISOString()}::timestamp
         OR EXISTS (SELECT 1 FROM time_entries te WHERE te.task_id = tree.id)
         OR EXISTS (SELECT 1 FROM material_requests mr WHERE mr.task_id = tree.id)`;
    return new Set(rows.map((r) => r.root));
  }

  // ------------------------------------------------------------------ planning

  async planCounts(workspaceId: string, cutoffs: RetentionCutoffs) {
    const blocked = await this.attendanceBlockedMonths(workspaceId, cutoffs);
    const [attendance, trash, activity, completed, skippedAttendance] = await Promise.all([
      this.prisma.attendanceRecord.count({
        where: this.attendanceWhere(workspaceId, cutoffs, blocked),
      }),
      this.prisma.task.count({ where: this.taskTrashWhere(workspaceId, cutoffs) }),
      this.prisma.taskActivity.count({ where: this.activityWhere(workspaceId, cutoffs) }),
      this.prisma.task.count({ where: this.completedWhere(workspaceId, cutoffs) }),
      blocked.length
        ? this.prisma.attendanceRecord.count({
            where: { workspaceId, OR: blocked.map((k) => ({ date: this.monthRange(k) })) },
          })
        : Promise.resolve(0),
    ]);
    const items: RetentionItem[] = [
      {
        category: 'ATTENDANCE',
        due: attendance,
        skipped: skippedAttendance,
        note: blocked.length ? `Payroll not settled for ${blocked.join(', ')}` : undefined,
      },
      { category: 'TASK_TRASH', due: trash },
      { category: 'TASK_ACTIVITY', due: activity },
      { category: 'COMPLETED_TASKS', due: completed },
    ];
    return { items, blocked };
  }

  // ------------------------------------------------------------------ export

  private async streamQuery<T extends Row>(
    fetch: (cursor: string | undefined) => Promise<T[]>,
    onRow: (row: T) => Promise<void>,
  ): Promise<number> {
    let cursor: string | undefined;
    let n = 0;
    for (;;) {
      const rows = await fetch(cursor);
      if (rows.length === 0) break;
      for (const r of rows) {
        await onRow(r);
        n++;
      }
      cursor = rows[rows.length - 1].id;
      if (rows.length < BATCH) break;
    }
    return n;
  }

  private page(cursor: string | undefined) {
    return {
      orderBy: { id: 'asc' as const },
      take: BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    };
  }

  /**
   * Builds an export package: CSV per dataset (+ copies of files that will be deleted, for retention exports),
   * each stored via PlatformStorageService (R2 when it is the default), read back and checked against the
   * SHA-256 written, then a manifest. Rows changed after `startedAt` are not deleted later.
   */
  async buildExport(params: {
    workspaceId: string;
    kind: 'RETENTION' | 'ON_DEMAND';
    runId?: string;
    cutoffs?: RetentionCutoffs;
    blockedMonths?: string[];
    requestedById?: string | null;
    ownerUserId: string;
    startedAt: Date;
    packageId?: string;
  }) {
    const { workspaceId, kind, cutoffs, startedAt } = params;
    const retention = kind === 'RETENTION';
    if (retention && !cutoffs) throw new Error('Retention export needs cutoffs.');
    const expiresAt = retention
      ? new Date(
          Date.UTC(
            startedAt.getUTCFullYear(),
            startedAt.getUTCMonth() + RETENTION_EXPORT_KEEP_MONTHS,
            startedAt.getUTCDate(),
          ),
        )
      : new Date(startedAt.getTime() + ON_DEMAND_EXPORT_KEEP_DAYS * 24 * HOUR);
    const pkg = params.packageId
      ? await this.prisma.dataExportPackage.findUniqueOrThrow({ where: { id: params.packageId } })
      : await this.prisma.dataExportPackage.create({
          data: {
            workspaceId,
            runId: params.runId || null,
            kind,
            status: 'BUILDING',
            rangeLabel: retention
              ? `Data older than the retention period (run ${cycleKeyFor(startedAt)})`
              : `Tasks & attendance CSV export ${startedAt.toISOString().slice(0, 10)}`,
            requestedById: params.requestedById || null,
            expiresAt,
          },
        });
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'intellix-export-'));
    const files: ExportFileEntry[] = [];
    const missingFiles: string[] = [];
    try {
      const store = async (writer: CsvFileWriter, name: string, expectedRows?: number) => {
        const written = await writer.close();
        if (expectedRows !== undefined && written.rows !== expectedRows) {
          throw new Error(`${name}: wrote ${written.rows} rows but ${expectedRows} are due.`);
        }
        const stored = await this.storage.storeGeneratedFile({
          workspaceId,
          ownerUserId: params.ownerUserId,
          entityType: 'DATA_EXPORT',
          entityId: pkg.id,
          filePath: writer.filePath,
          displayName: name,
          mimeType: 'text/csv',
          extension: 'csv',
        });
        const check = await this.storage.hashStoredObject(stored);
        if (!check || check.sha256 !== written.sha256 || check.sizeBytes !== written.bytes) {
          throw new Error(`${name}: the stored copy does not match what was written.`);
        }
        files.push({
          file: name,
          rows: written.rows,
          bytes: written.bytes,
          sha256: written.sha256,
          assetId: stored.assetId,
        });
      };
      const csv = (name: string, columns?: string[]) =>
        new CsvFileWriter(path.join(tmpDir, name), columns);
      const copyFile = async (
        source: { providerKey?: string | null; storageKey: string; bucketName?: string | null },
        fileName: string,
        mimeType: string,
      ) => {
        if (!retention) return;
        const copied = await this.storage.copyIntoExport({
          workspaceId,
          ownerUserId: params.ownerUserId,
          exportId: pkg.id,
          source,
          fileName,
          mimeType,
        });
        if (!copied) {
          missingFiles.push(fileName);
          return;
        }
        files.push({
          file: copied.originalFileName,
          bytes: copied.sizeBytes,
          sha256: copied.checksumSha256,
          assetId: copied.assetId,
        });
      };

      // Attendance + monthly totals
      const blocked = params.blockedMonths || [];
      const attWhere: Prisma.AttendanceRecordWhereInput = retention
        ? this.attendanceWhere(workspaceId, cutoffs!, blocked, startedAt)
        : { workspaceId };
      const attWriter = csv('attendance_records.csv');
      const summaries = new Map<string, AttendanceSummaryRow>();
      const selfieIds: string[] = [];
      await this.streamQuery(
        (c) =>
          this.prisma.attendanceRecord.findMany({
            where: attWhere,
            ...this.page(c),
          }) as unknown as Promise<Row[]>,
        async (r) => {
          await attWriter.writeRow(r);
          addToAttendanceSummary(summaries, r as never);
          if (r.selfieAssetId) selfieIds.push(String(r.selfieAssetId));
        },
      );
      const expectedAttendance = retention
        ? await this.prisma.attendanceRecord.count({ where: attWhere })
        : undefined;
      await store(attWriter, 'attendance_records.csv', expectedAttendance);
      const sumWriter = csv('attendance_monthly_totals.csv');
      for (const s of [...summaries.values()].sort((a, b) =>
        (a.month + a.employeeId).localeCompare(b.month + b.employeeId),
      )) {
        await sumWriter.writeRow(s as unknown as Row);
      }
      await store(sumWriter, 'attendance_monthly_totals.csv');
      for (let i = 0; i < selfieIds.length; i += 200) {
        const assets = await this.prisma.storedFileAsset.findMany({
          where: { id: { in: selfieIds.slice(i, i + 200) }, workspaceId, deletedAt: null },
        });
        for (const a of assets) {
          await copyFile(a, `attendance-selfies/${a.id}-${a.originalFileName}`, a.mimeType);
        }
      }

      // Tasks (trash for retention; all tasks for on-demand CSV export) with comments and attachment metadata
      const taskWhere: Prisma.TaskWhereInput = retention
        ? this.taskTrashWhere(workspaceId, cutoffs!, startedAt)
        : { workspaceId };
      const taskWriter = csv('tasks.csv');
      const commentWriter = csv('task_comments.csv');
      const attachmentWriter = csv('task_attachments.csv');
      let taskRows = 0;
      await this.streamQuery(
        (c) =>
          this.prisma.task.findMany({ where: taskWhere, ...this.page(c) }) as unknown as Promise<
            Row[]
          >,
        async (t) => {
          await taskWriter.writeRow(t);
          taskRows++;
        },
      );
      const taskIdsForChildren = retention
        ? (await this.prisma.task.findMany({ where: taskWhere, select: { id: true } })).map(
            (t) => t.id,
          )
        : null;
      const childWhere = taskIdsForChildren
        ? { taskId: { in: taskIdsForChildren } }
        : { workspaceId };
      if (!taskIdsForChildren || taskIdsForChildren.length) {
        await this.streamQuery(
          (c) =>
            this.prisma.taskComment.findMany({
              where: childWhere,
              ...this.page(c),
            }) as unknown as Promise<Row[]>,
          (r) => commentWriter.writeRow(r),
        );
        await this.streamQuery(
          (c) =>
            this.prisma.taskAttachment.findMany({
              where: childWhere,
              ...this.page(c),
            }) as unknown as Promise<Row[]>,
          async (a) => {
            await attachmentWriter.writeRow(a);
            if (!a.deletedAt) {
              await copyFile(
                {
                  providerKey: String(a.storageProvider || ''),
                  storageKey: String(a.storageKey),
                  bucketName: (a.storageBucket as string) || null,
                },
                `task-attachments/${a.taskId}/${a.id}-${a.originalFileName}`,
                String(a.mimeType || 'application/octet-stream'),
              );
            }
          },
        );
      }
      await store(
        taskWriter,
        'tasks.csv',
        retention ? await this.prisma.task.count({ where: taskWhere }) : undefined,
      );
      await store(commentWriter, 'task_comments.csv');
      await store(attachmentWriter, 'task_attachments.csv');

      // Task activity
      const actWhere: Prisma.TaskActivityWhereInput = retention
        ? this.activityWhere(workspaceId, cutoffs!, startedAt)
        : { workspaceId };
      const actWriter = csv('task_activity.csv');
      await this.streamQuery(
        (c) =>
          this.prisma.taskActivity.findMany({
            where: actWhere,
            ...this.page(c),
          }) as unknown as Promise<Row[]>,
        (r) => actWriter.writeRow(r),
      );
      await store(
        actWriter,
        'task_activity.csv',
        retention ? await this.prisma.taskActivity.count({ where: actWhere }) : undefined,
      );

      const manifest = {
        format: 'intellix-data-export/1',
        workspaceId,
        kind,
        scope: retention
          ? 'RETENTION_DUE_RECORDS_AND_FILES'
          : 'ATTENDANCE_AND_TASK_CORE_CSVS',
        includedDatasets: [
          'attendance_records.csv',
          'attendance_monthly_totals.csv',
          'tasks.csv',
          'task_comments.csv',
          'task_attachments.csv',
          'task_activity.csv',
          ...(retention ? ['attendance-selfies/*', 'task-attachments/*'] : []),
        ],
        startedAt: startedAt.toISOString(),
        cutoffs: cutoffs || null,
        payrollBlockedMonths: blocked,
        rowsChangedAfterStartAreKept: true,
        taskRows,
        files,
        missingFiles,
        note: retention
          ? 'CSV files are UTF-8 with a BOM. Cells starting with = + - @ are prefixed with an apostrophe.'
          : 'On-demand CSV export includes attendance records/monthly totals and tasks/comments/attachment metadata/activity CSVs (binary attachment files are omitted). Cells starting with = + - @ are prefixed with an apostrophe.',
      };
      const manifestWriter = path.join(tmpDir, 'manifest.json');
      await fs.promises.writeFile(manifestWriter, JSON.stringify(manifest, null, 2), {
        mode: 0o600,
      });
      const storedManifest = await this.storage.storeGeneratedFile({
        workspaceId,
        ownerUserId: params.ownerUserId,
        entityType: 'DATA_EXPORT',
        entityId: pkg.id,
        filePath: manifestWriter,
        displayName: 'manifest.json',
        mimeType: 'application/json',
        extension: 'json',
      });
      const totalBytes = files.reduce((n, f) => n + f.bytes, 0) + storedManifest.sizeBytes;
      return await this.prisma.dataExportPackage.update({
        where: { id: pkg.id },
        data: {
          status: 'READY',
          readyAt: new Date(),
          manifestJson: JSON.stringify(manifest),
          manifestSha256: storedManifest.checksumSha256,
          fileCount: files.length + 1,
          totalBytes: BigInt(totalBytes),
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.removeExportFiles(pkg.id).catch(() => undefined);
      await this.prisma.dataExportPackage
        .update({ where: { id: pkg.id }, data: { status: 'FAILED', error: message.slice(0, 500) } })
        .catch(() => undefined);
      throw err;
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async removeExportFiles(packageId: string) {
    const assets = await this.prisma.storedFileAsset.findMany({
      where: { entityType: 'DATA_EXPORT', entityId: packageId, deletedAt: null },
    });
    for (const a of assets) {
      await this.storage.deleteObject({
        providerKey: a.providerKey,
        storageKey: a.storageKey,
        bucketName: a.bucketName,
        assetId: a.id,
      });
    }
  }

  // ------------------------------------------------------------------ apply

  /** Deletes what the run exported (rows unchanged since the export started) and stores monthly attendance totals. */
  async applyRun(runId: string, now = new Date()) {
    const run = await this.prisma.dataRetentionRun.findUniqueOrThrow({ where: { id: runId } });
    const { workspaceId } = run;
    const cutoffs = JSON.parse(run.cutoffsJson) as RetentionCutoffs & { blockedMonths?: string[] };
    const since = run.exportedAt!;
    const items = JSON.parse(run.itemsJson) as RetentionItem[];
    const item = (c: RetentionItem['category']) => {
      let it = items.find((i) => i.category === c);
      if (!it) {
        it = { category: c, due: 0 };
        items.push(it);
      }
      return it;
    };

    // Attendance: totals first, then rows, then selfie files that are not purged yet
    const attWhere = this.attendanceWhere(workspaceId, cutoffs, cutoffs.blockedMonths || [], since);
    let attDeleted = 0;
    let summaryRows = 0;
    for (;;) {
      const rows = await this.prisma.attendanceRecord.findMany({
        where: attWhere,
        select: {
          id: true,
          employeeId: true,
          userId: true,
          date: true,
          status: true,
          workMinutes: true,
          overtimeMinutes: true,
          lateMinutes: true,
          payableUnits: true,
          selfieAssetId: true,
        },
        orderBy: { id: 'asc' },
        take: BATCH,
      });
      if (rows.length === 0) break;
      const acc = new Map<string, AttendanceSummaryRow>();
      rows.forEach((r) => addToAttendanceSummary(acc, r));
      await this.prisma.$transaction(async (tx) => {
        for (const s of acc.values()) {
          const { employeeId, month, userId, ...totals } = s;
          await tx.attendanceMonthlySummary.upsert({
            where: { workspaceId_employeeId_month: { workspaceId, employeeId, month } },
            create: { workspaceId, employeeId, userId, month, ...totals, payableUnits: roundDec(totals.payableUnits, 4) },
            update: Object.fromEntries(
              Object.entries(totals).map(([k, v]) => [
                k,
                { increment: k === 'payableUnits' ? roundDec(v as number, 4) : v },
              ]),
            ),
          });
        }
        const res = await tx.attendanceRecord.deleteMany({
          where: { id: { in: rows.map((r) => r.id) } },
        });
        if (res.count !== rows.length)
          throw new Error('Attendance rows changed during deletion; batch rolled back.');
      });
      summaryRows += acc.size;
      attDeleted += rows.length;
      const selfieIds = rows.map((r) => r.selfieAssetId).filter((x): x is string => Boolean(x));
      if (selfieIds.length) {
        const assets = await this.prisma.storedFileAsset.findMany({
          where: { id: { in: selfieIds }, workspaceId, deletedAt: null },
        });
        for (const a of assets) {
          await this.storage.deleteObject({
            providerKey: a.providerKey,
            storageKey: a.storageKey,
            bucketName: a.bucketName,
            assetId: a.id,
          });
        }
        item('ATTENDANCE_SELFIES').deleted =
          (item('ATTENDANCE_SELFIES').deleted || 0) + assets.length;
      }
    }
    item('ATTENDANCE').deleted = attDeleted;
    item('ATTENDANCE_SUMMARIES').due = summaryRows;

    // Trashed tasks (cascade removes comments, attachments rows, proofs …); then their stored files
    const before = new Date(cutoffs.taskTrashBefore);
    let tasksDeleted = 0;
    let tasksSkipped = 0;
    let cursor: string | undefined;
    for (;;) {
      const batch = await this.prisma.task.findMany({
        where: {
          ...this.taskTrashWhere(workspaceId, cutoffs, since),
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: 200,
      });
      if (batch.length === 0) break;
      cursor = batch[batch.length - 1].id;
      const blockedRoots = await this.blockedTaskRoots(
        batch.map((b) => b.id),
        before,
      );
      const ids = batch.map((b) => b.id).filter((id) => !blockedRoots.has(id));
      tasksSkipped += blockedRoots.size;
      if (ids.length === 0) continue;
      const attachments = await this.prisma.taskAttachment.findMany({
        where: { taskId: { in: ids } },
        select: { storageProvider: true, storageKey: true, storageBucket: true },
      });
      const assets = await this.prisma.storedFileAsset.findMany({
        where: {
          workspaceId,
          entityId: { in: ids },
          deletedAt: null,
          entityType: { in: ['TASK_ATTACHMENT', 'TASK_PROOF', 'COMMENT_ATTACHMENT'] },
        },
      });
      const res = await this.prisma.task.deleteMany({ where: { id: { in: ids }, workspaceId } });
      tasksDeleted += res.count;
      const assetKeys = new Set(assets.map((a) => a.storageKey));
      for (const a of assets) {
        await this.storage.deleteObject({
          providerKey: a.providerKey,
          storageKey: a.storageKey,
          bucketName: a.bucketName,
          assetId: a.id,
        });
      }
      for (const a of attachments) {
        if (assetKeys.has(a.storageKey)) continue;
        await this.storage.deleteObject({
          providerKey: a.storageProvider,
          storageKey: a.storageKey,
          bucketName: a.storageBucket,
        });
      }
    }
    item('TASK_TRASH').deleted = tasksDeleted;
    item('TASK_TRASH').skipped = tasksSkipped;

    // Task activity
    let actDeleted = 0;
    for (;;) {
      const rows = await this.prisma.taskActivity.findMany({
        where: this.activityWhere(workspaceId, cutoffs, since),
        select: { id: true },
        take: BATCH,
      });
      if (rows.length === 0) break;
      const res = await this.prisma.taskActivity.deleteMany({
        where: { id: { in: rows.map((r) => r.id) } },
      });
      actDeleted += res.count;
      if (res.count === 0) break;
    }
    item('TASK_ACTIVITY').deleted = actDeleted;

    const updated = await this.prisma.dataRetentionRun.update({
      where: { id: runId },
      data: { status: 'COMPLETED', completedAt: now, itemsJson: JSON.stringify(items) },
    });
    await this.audit
      ?.logEvent({
        workspaceId,
        action: 'data_retention.applied',
        resourceType: 'data_retention_run',
        resourceId: runId,
        newValues: { items },
        metadata: { exportId: run.exportId },
      })
      .catch(() => undefined);
    return updated;
  }

  async archiveCompletedTasks(
    workspaceId: string,
    cutoffs: RetentionCutoffs,
    now: Date,
  ): Promise<number> {
    const res = await this.prisma.task.updateMany({
      where: this.completedWhere(workspaceId, cutoffs),
      data: { isArchived: true, archivedAt: now },
    });
    return res.count;
  }

  // ------------------------------------------------------------------ monthly run

  /**
   * Advances retention for one workspace. Safe to call repeatedly:
   *  1. an exported run whose notice period is over is applied (or skipped under a legal hold);
   *  2. this month's run is created once the run window is open.
   */
  async processWorkspace(workspaceId: string, now: Date, mode: RetentionMode) {
    const { row: settings, months } = await this.workspaceSettings(workspaceId);

    const pending = await this.prisma.dataRetentionRun.findMany({
      where: { workspaceId, status: 'EXPORTED', mode: 'APPLY', deleteAfter: { lte: now } },
      orderBy: { createdAt: 'asc' },
    });
    for (const p of pending) {
      if (settings?.legalHold) {
        await this.prisma.dataRetentionRun.update({
          where: { id: p.id },
          data: { status: 'SKIPPED_LEGAL_HOLD', completedAt: now },
        });
      } else if (mode === 'APPLY') {
        await this.applyRun(p.id, now);
      } // switched back to report: keep waiting, delete nothing
    }

    const cycleKey = cycleKeyFor(now);
    const existing = await this.prisma.dataRetentionRun.findUnique({
      where: { workspaceId_cycleKey: { workspaceId, cycleKey } },
    });
    if (existing || !isRunWindowOpen(now)) return existing;

    const cutoffs = computeCutoffs(now, months);
    if (settings?.legalHold) {
      return this.prisma.dataRetentionRun.create({
        data: {
          workspaceId,
          cycleKey,
          mode,
          status: 'SKIPPED_LEGAL_HOLD',
          cutoffsJson: JSON.stringify(cutoffs),
          completedAt: now,
        },
      });
    }
    const { items, blocked } = await this.planCounts(workspaceId, cutoffs);
    const destructiveDue = items
      .filter((i) => i.category !== 'COMPLETED_TASKS')
      .reduce((n, i) => n + i.due, 0);
    const run = await this.prisma.dataRetentionRun.create({
      data: {
        workspaceId,
        cycleKey,
        mode,
        status: 'PLANNED',
        cutoffsJson: JSON.stringify({ ...cutoffs, blockedMonths: blocked }),
        itemsJson: JSON.stringify(items),
        plannedAt: now,
      },
    });
    if (mode === 'REPORT') return run;

    const completed = items.find((i) => i.category === 'COMPLETED_TASKS')!;
    if (completed.due > 0)
      completed.archived = await this.archiveCompletedTasks(workspaceId, cutoffs, now);
    if (destructiveDue === 0) {
      return this.prisma.dataRetentionRun.update({
        where: { id: run.id },
        data: { status: 'NOTHING_DUE', completedAt: now, itemsJson: JSON.stringify(items) },
      });
    }
    return this.exportAndNotify(run.id, now, items);
  }

  async exportAndNotify(runId: string, now: Date, items?: RetentionItem[]) {
    const run = await this.prisma.dataRetentionRun.findUniqueOrThrow({ where: { id: runId } });
    const cutoffs = JSON.parse(run.cutoffsJson) as RetentionCutoffs & { blockedMonths?: string[] };
    const ws = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: run.workspaceId },
      select: { ownerId: true, name: true },
    });
    const startedAt = new Date();
    try {
      const pkg = await this.buildExport({
        workspaceId: run.workspaceId,
        kind: 'RETENTION',
        runId,
        cutoffs,
        blockedMonths: cutoffs.blockedMonths || [],
        ownerUserId: ws.ownerId,
        startedAt,
      });
      const deleteAfter = new Date(now.getTime() + NOTICE_DAYS * 24 * HOUR);
      const finalItems = items || (JSON.parse(run.itemsJson) as RetentionItem[]);
      const exportedRun = await this.prisma.dataRetentionRun.update({
        where: { id: runId },
        data: {
          status: 'EXPORTED',
          exportId: pkg.id,
          exportedAt: startedAt,
          deleteAfter,
          itemsJson: JSON.stringify(finalItems),
          error: null,
        },
      });
      const sent = await this.sendNotice(run.workspaceId, ws.name, finalItems, deleteAfter, pkg.id);
      if (sent)
        await this.prisma.dataRetentionRun.update({
          where: { id: runId },
          data: { noticeSentAt: new Date() },
        });
      return exportedRun;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Retention export failed for workspace ${run.workspaceId}: ${message}`);
      await this.alertPlatform(
        `Data retention export failed for workspace "${ws.name}" (${run.workspaceId}): ${message}. Nothing was deleted.`,
      );
      return this.prisma.dataRetentionRun.update({
        where: { id: runId },
        data: { status: 'EXPORT_FAILED', error: message.slice(0, 500) },
      });
    }
  }

  private async sendNotice(
    workspaceId: string,
    workspaceName: string,
    items: RetentionItem[],
    deleteAfter: Date,
    exportId: string,
  ) {
    const email = this.email();
    const to = await this.adminEmails(workspaceId);
    if (!email || to.length === 0) return false;
    const label: Record<string, string> = {
      ATTENDANCE: 'daily attendance records',
      TASK_TRASH: 'tasks in the trash',
      TASK_ACTIVITY: 'task activity entries',
      COMPLETED_TASKS: 'completed tasks archived (not deleted)',
    };
    const lines = items
      .filter((i) => label[i.category] && (i.due || i.archived))
      .map(
        (i) =>
          `• ${i.category === 'COMPLETED_TASKS' ? (i.archived ?? i.due) : i.due} ${label[i.category]}`,
      );
    const when = deleteAfter.toISOString().slice(0, 10);
    for (const toEmail of to) {
      await email
        .sendTransactionalEmail({
          toEmail,
          subject: `${workspaceName}: data older than 12 months will be removed on ${when}`,
          title: 'Your data export is ready',
          bodyText:
            `Workspace "${workspaceName}" keeps detailed data for 12 months. Older data has been exported for you and will be removed from the app on ${when}:\n` +
            `${lines.join('\n')}\n\nMonthly attendance totals stay in the app. Download the export (CSV files) before then; it stays downloadable for ${RETENTION_EXPORT_KEEP_MONTHS} months. ` +
            'The workspace owner can pause this with a legal hold in Settings → Data & retention.',
          actionLabel: 'Open data & retention',
          actionUrl: `${this.webBase()}/settings/data-retention?workspace=${encodeURIComponent(workspaceId)}&export=${encodeURIComponent(exportId)}`,
          workspaceId: null,
          category: 'DATA_RETENTION',
        })
        .catch((e: Error) => this.logger.warn(`Retention notice e-mail failed: ${e.message}`));
    }
    return true;
  }

  private async alertPlatform(message: string) {
    const email = this.email();
    if (!email || !this.backupMonitor) return;
    for (const toEmail of await this.backupMonitor.recipients().catch(() => [] as string[])) {
      await email
        .sendTransactionalEmail({
          toEmail,
          subject: 'Intellix: data retention needs attention',
          title: 'Data retention needs attention',
          bodyText: message,
          actionLabel: 'Open Super Admin',
          actionUrl: `${this.webBase()}/super-admin`,
          workspaceId: null,
          category: 'DATA_RETENTION_ALERT',
        })
        .catch(() => undefined);
    }
  }

  /** Owner-validated distributed lease so a slow worker never releases another instance's active lease. */
  private async takeLease(now: Date, minutes = 55): Promise<boolean> {
    const acquired = await acquireSystemLease(this.prisma, {
      key: LEASE_SETTING_KEY,
      ownerId: this.instanceId,
      ttlMs: Math.max(1, minutes) * 60_000,
      now,
      description: 'Data retention job lease.',
    });
    if (!acquired) return false;
    this.activeLease = acquired;
    return true;
  }

  private async releaseLease() {
    if (!this.activeLease) return;
    const lease = this.activeLease;
    this.activeLease = null;
    await releaseSystemLease(this.prisma, lease).catch(() => undefined);
  }

  async tick(now = new Date()) {
    if (this.ticking) return;
    this.ticking = true;
    const tickStart = Date.now();
    const executionId = createWorkerInstanceId('retention-tick');
    let processedWorkspaces = 0;
    let failedCount = 0;
    let lastError: string | null = null;
    try {
      if (!(await this.takeLease(now))) return;
      const mode = await this.mode();
      const workspaces = await this.prisma.workspace.findMany({
        where: { deletedAt: null, status: { not: 'DELETED' } },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      });
      for (const ws of workspaces) {
        try {
          await this.processWorkspace(ws.id, now, mode);
          processedWorkspaces++;
        } catch (e: any) {
          failedCount++;
          lastError = sanitizeWorkerError(e);
          this.logger.warn(`Retention for workspace ${ws.id} failed: ${e.message}`);
        }
      }
      await this.cleanupNotifications(now, mode).catch((e: Error) => {
        failedCount++;
        lastError = sanitizeWorkerError(e);
        this.logger.warn(`Notification cleanup failed: ${e.message}`);
      });
      await this.cleanupWhatsAppAssistant(now, mode).catch((e: Error) => {
        failedCount++;
        lastError = sanitizeWorkerError(e);
        this.logger.warn(`WhatsApp assistant cleanup failed: ${e.message}`);
      });
      await this.expireExports(now).catch((e: Error) => {
        failedCount++;
        lastError = sanitizeWorkerError(e);
        this.logger.warn(`Export expiry failed: ${e.message}`);
      });
    } finally {
      if (this.activeLease) {
        await recordWorkerTelemetry(this.prisma, {
          workerKey: 'data_retention',
          instanceId: this.instanceId,
          executionId,
          lastRunAt: new Date().toISOString(),
          lastDurationMs: Date.now() - tickStart,
          lastSuccessAt: lastError ? null : new Date().toISOString(),
          lastError,
          claimedCount: processedWorkspaces,
          processedCount: processedWorkspaces,
          failedCount,
          recoveredStaleCount: 0,
        });
      }
      await this.releaseLease();
      this.ticking = false;
    }
  }

  /** Once a day: what people wrote to the WhatsApp assistant, after the workspace's own period (90 days at most). */
  async cleanupWhatsAppAssistant(now: Date, mode: RetentionMode) {
    const day = now.toISOString().slice(0, 10);
    const last = await this.prisma.systemSetting.findUnique({ where: { key: WHATSAPP_CLEANUP_KEY } });
    const prev = last ? (JSON.parse(last.value) as { day: string; mode: RetentionMode }) : null;
    if (prev?.day === day && (prev.mode === 'APPLY' || mode === 'REPORT')) return prev;
    const service = this.moduleRef?.get(WhatsAppAssistantRetentionService, { strict: false });
    if (!service) return null;
    const value = { day, mode, at: now.toISOString(), ...(await service.run(now, mode)) };
    await this.prisma.systemSetting.upsert({
      where: { key: WHATSAPP_CLEANUP_KEY },
      create: {
        key: WHATSAPP_CLEANUP_KEY,
        value: JSON.stringify(value),
        description: 'Last WhatsApp assistant cleanup.',
      },
      update: { value: JSON.stringify(value) },
    });
    return value;
  }

  /** Platform-wide: notifications, finished deliveries and published outbox events older than 90 days. Once per cycle. */
  async cleanupNotifications(now: Date, mode: RetentionMode) {
    if (!isRunWindowOpen(now)) return null;
    const cycle = cycleKeyFor(now);
    const last = await this.prisma.systemSetting.findUnique({
      where: { key: NOTIFICATION_CLEANUP_KEY },
    });
    const prev = last ? (JSON.parse(last.value) as { cycle: string; mode: RetentionMode }) : null;
    if (prev?.cycle === cycle && (prev.mode === 'APPLY' || mode === 'REPORT')) return prev;
    const before = new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * 24 * HOUR);
    const where = {
      notifications: { createdAt: { lt: before } },
      deliveries: { createdAt: { lt: before }, status: { in: FINISHED_DELIVERY_STATUSES } },
      outbox: { createdAt: { lt: before }, status: 'PUBLISHED' },
    };
    const counts = {
      notifications: await this.prisma.notification.count({ where: where.notifications }),
      deliveries: await this.prisma.notificationDelivery.count({ where: where.deliveries }),
      outbox: await this.prisma.outboxEvent.count({ where: where.outbox }),
    };
    const deleted = { notifications: 0, deliveries: 0, outbox: 0 };
    if (mode === 'APPLY') {
      const drain = async (
        find: () => Promise<Array<{ id: string }>>,
        del: (ids: string[]) => Promise<{ count: number }>,
      ) => {
        let n = 0;
        for (;;) {
          const rows = await find();
          if (rows.length === 0) return n;
          const removed = (await del(rows.map((r) => r.id))).count;
          if (removed === 0) return n;
          n += removed;
        }
      };
      deleted.notifications = await drain(
        () =>
          this.prisma.notification.findMany({
            where: where.notifications,
            select: { id: true },
            take: BATCH,
          }),
        (ids) => this.prisma.notification.deleteMany({ where: { id: { in: ids } } }),
      );
      deleted.deliveries = await drain(
        () =>
          this.prisma.notificationDelivery.findMany({
            where: where.deliveries,
            select: { id: true },
            take: BATCH,
          }),
        (ids) => this.prisma.notificationDelivery.deleteMany({ where: { id: { in: ids } } }),
      );
      deleted.outbox = await drain(
        () =>
          this.prisma.outboxEvent.findMany({
            where: where.outbox,
            select: { id: true },
            take: BATCH,
          }),
        (ids) => this.prisma.outboxEvent.deleteMany({ where: { id: { in: ids } } }),
      );
    }
    const value = {
      cycle,
      mode,
      at: now.toISOString(),
      before: before.toISOString(),
      due: counts,
      deleted,
    };
    await this.prisma.systemSetting.upsert({
      where: { key: NOTIFICATION_CLEANUP_KEY },
      create: {
        key: NOTIFICATION_CLEANUP_KEY,
        value: JSON.stringify(value),
        description: 'Last notification cleanup.',
      },
      update: { value: JSON.stringify(value) },
    });
    return value;
  }

  async expireExports(now: Date) {
    const due = await this.prisma.dataExportPackage.findMany({
      where: { status: { in: ['READY', 'FAILED'] }, expiresAt: { lt: now } },
      select: { id: true },
      take: 50,
    });
    for (const p of due) {
      await this.removeExportFiles(p.id);
      await this.prisma.dataExportPackage.update({
        where: { id: p.id },
        data: { status: 'EXPIRED' },
      });
    }
    return due.length;
  }

  // ------------------------------------------------------------------ workspace API

  async overview(userId: string, workspaceId: string) {
    await this.assertWorkspaceAdmin(userId, workspaceId);
    const { row, months } = await this.workspaceSettings(workspaceId);
    const now = new Date();
    const [runs, exports, mode, preview] = await Promise.all([
      this.prisma.dataRetentionRun.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        take: 12,
      }),
      this.prisma.dataExportPackage.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      this.mode(),
      this.planCounts(workspaceId, computeCutoffs(now, months)),
    ]);
    const isOwner = await this.isWorkspaceAdmin(userId, workspaceId, true);
    const { year, month } = { year: now.getUTCFullYear(), month: now.getUTCMonth() };
    return {
      mode,
      isOwner,
      policy: policyTable(months),
      overrides: {
        attendanceMonths: row?.attendanceMonths ?? null,
        taskTrashMonths: row?.taskTrashMonths ?? null,
        activityMonths: row?.activityMonths ?? null,
      },
      legalHold: {
        enabled: Boolean(row?.legalHold),
        reason: row?.legalHoldReason ?? null,
        setAt: row?.legalHoldSetAt ?? null,
      },
      nextRunAt: new Date(Date.UTC(year, month + 1, 1) - 330 * 60_000 + 3 * HOUR).toISOString(),
      dueNow: preview.items,
      runs: runs.map((r) => ({
        ...r,
        cutoffs: JSON.parse(r.cutoffsJson),
        items: JSON.parse(r.itemsJson),
        cutoffsJson: undefined,
        itemsJson: undefined,
      })),
      exports: exports.map((e) => this.exportView(e)),
    };
  }

  private exportView(e: {
    id: string;
    kind: string;
    status: string;
    rangeLabel: string;
    fileCount: number;
    totalBytes: bigint;
    expiresAt: Date;
    readyAt: Date | null;
    createdAt: Date;
    error: string | null;
  }) {
    return {
      id: e.id,
      kind: e.kind,
      status: e.status,
      rangeLabel: e.rangeLabel,
      fileCount: e.fileCount,
      totalBytes: Number(e.totalBytes),
      expiresAt: e.expiresAt,
      readyAt: e.readyAt,
      createdAt: e.createdAt,
      error: e.error,
    };
  }

  async setLegalHold(userId: string, workspaceId: string, enabled: boolean, reason?: string) {
    await this.assertWorkspaceAdmin(userId, workspaceId, true);
    const data = {
      legalHold: enabled,
      legalHoldReason: enabled ? (reason || '').slice(0, 500) || null : null,
      legalHoldSetById: userId,
      legalHoldSetAt: new Date(),
    };
    const saved =
      typeof (this.prisma as any).$transaction === 'function'
        ? await this.prisma.$transaction(async (tx) => {
            if (typeof (tx as any).$executeRaw === 'function') {
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('li:legalhold'), hashtext(${workspaceId}))`;
            }
            return tx.workspaceDataRetentionSetting.upsert({
              where: { workspaceId },
              create: { workspaceId, ...data },
              update: data,
            });
          })
        : await this.prisma.workspaceDataRetentionSetting.upsert({
            where: { workspaceId },
            create: { workspaceId, ...data },
            update: data,
          });
    await this.audit
      ?.logEvent({
        userId,
        workspaceId,
        action: enabled ? 'data_retention.legal_hold.on' : 'data_retention.legal_hold.off',
        resourceType: 'workspace',
        resourceId: workspaceId,
        newValues: { reason: data.legalHoldReason },
      })
      .catch(() => undefined);
    return { enabled: saved.legalHold, reason: saved.legalHoldReason, setAt: saved.legalHoldSetAt };
  }

  async updateOverrides(
    userId: string,
    workspaceId: string,
    input: {
      attendanceMonths?: number | null;
      taskTrashMonths?: number | null;
      activityMonths?: number | null;
    },
  ) {
    await this.assertWorkspaceAdmin(userId, workspaceId);
    const months = effectiveMonths(input);
    const data = {
      attendanceMonths: input.attendanceMonths == null ? null : months.attendanceMonths,
      taskTrashMonths: input.taskTrashMonths == null ? null : months.taskTrashMonths,
      activityMonths: input.activityMonths == null ? null : months.activityMonths,
    };
    await this.prisma.workspaceDataRetentionSetting.upsert({
      where: { workspaceId },
      create: { workspaceId, ...data },
      update: data,
    });
    await this.audit
      ?.logEvent({
        userId,
        workspaceId,
        action: 'data_retention.periods.updated',
        resourceType: 'workspace',
        resourceId: workspaceId,
        newValues: data,
      })
      .catch(() => undefined);
    return { overrides: data, policy: policyTable(effectiveMonths(data)) };
  }

  /** "Export now": attendance, tasks, comments, attachment metadata, and task activity CSVs built in the background. */
  async requestExport(userId: string, workspaceId: string) {
    await this.assertWorkspaceAdmin(userId, workspaceId);
    const since = new Date(Date.now() - ON_DEMAND_EXPORT_COOLDOWN_HOURS * HOUR);
    const recent = await this.prisma.dataExportPackage.findFirst({
      where: {
        workspaceId,
        kind: 'ON_DEMAND',
        createdAt: { gt: since },
        status: { in: ['BUILDING', 'READY'] },
      },
    });
    if (recent) {
      throw new HttpException(
        {
          code: 'EXPORT_RATE_LIMITED',
          message: `An on-demand CSV export was already requested in the last ${ON_DEMAND_EXPORT_COOLDOWN_HOURS} hours.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const startedAt = new Date();
    const pkg = await this.prisma.dataExportPackage.create({
      data: {
        workspaceId,
        kind: 'ON_DEMAND',
        status: 'BUILDING',
        rangeLabel: `Tasks & attendance CSV export ${startedAt.toISOString().slice(0, 10)}`,
        requestedById: userId,
        expiresAt: new Date(startedAt.getTime() + ON_DEMAND_EXPORT_KEEP_DAYS * 24 * HOUR),
      },
    });
    void this.finishOnDemand(pkg.id, workspaceId, userId, startedAt);
    return this.exportView(pkg);
  }

  private async finishOnDemand(
    packageId: string,
    workspaceId: string,
    userId: string,
    startedAt: Date,
  ) {
    const user = await this.prisma.user
      .findUnique({ where: { id: userId }, select: { email: true } })
      .catch(() => null);
    const ws = await this.prisma.workspace
      .findUnique({ where: { id: workspaceId }, select: { name: true } })
      .catch(() => null);
    let ok = true;
    try {
      await this.buildExport({
        workspaceId,
        kind: 'ON_DEMAND',
        packageId,
        ownerUserId: userId,
        requestedById: userId,
        startedAt,
      });
    } catch (e) {
      ok = false;
      this.logger.warn(`On-demand export ${packageId} failed: ${(e as Error).message}`);
    }
    const email = this.email();
    if (email && user?.email) {
      await email
        .sendTransactionalEmail({
          toEmail: user.email,
          subject: ok
            ? `${ws?.name || 'Workspace'}: your data export is ready`
            : `${ws?.name || 'Workspace'}: your data export failed`,
          title: ok ? 'Your data export is ready' : 'Your data export failed',
          bodyText: ok
            ? `The CSV export (attendance, monthly totals, tasks, comments, attachment metadata, and task activity) of "${ws?.name || 'your workspace'}" is ready. It stays downloadable for ${ON_DEMAND_EXPORT_KEEP_DAYS} days.`
            : 'The export could not be built. Please try again later or contact support.',
          actionLabel: 'Open data & retention',
          actionUrl: `${this.webBase()}/settings/data-retention?workspace=${encodeURIComponent(workspaceId)}&export=${encodeURIComponent(packageId)}`,
          workspaceId: null,
          category: 'DATA_EXPORT',
        })
        .catch(() => undefined);
    }
  }

  private async exportForAdmin(userId: string, workspaceId: string, exportId: string) {
    await this.assertWorkspaceAdmin(userId, workspaceId);
    const pkg = await this.prisma.dataExportPackage.findFirst({
      where: { id: exportId, workspaceId },
    });
    if (!pkg)
      throw new NotFoundException({ code: 'EXPORT_NOT_FOUND', message: 'Export not found.' });
    return pkg;
  }

  async listExportFiles(userId: string, workspaceId: string, exportId: string) {
    const pkg = await this.exportForAdmin(userId, workspaceId, exportId);
    const files =
      pkg.status === 'READY'
        ? await this.prisma.storedFileAsset.findMany({
            where: { workspaceId, entityType: 'DATA_EXPORT', entityId: pkg.id, deletedAt: null },
            select: { id: true, originalFileName: true, mimeType: true, sizeBytes: true },
            orderBy: { originalFileName: 'asc' },
          })
        : [];
    return { export: this.exportView(pkg), files };
  }

  async openExportFile(userId: string, workspaceId: string, exportId: string, assetId: string) {
    const pkg = await this.exportForAdmin(userId, workspaceId, exportId);
    if (pkg.status !== 'READY')
      throw new NotFoundException({
        code: 'EXPORT_NOT_READY',
        message: 'This export is not available.',
      });
    const asset = await this.prisma.storedFileAsset.findFirst({
      where: {
        id: assetId,
        workspaceId,
        entityType: 'DATA_EXPORT',
        entityId: pkg.id,
        deletedAt: null,
      },
    });
    if (!asset) throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found.' });
    const opened = await this.storage.openObject({
      providerKey: asset.providerKey,
      storageKey: asset.storageKey,
      bucketName: asset.bucketName,
    });
    if (!opened)
      throw new NotFoundException({
        code: 'FILE_NOT_FOUND',
        message: 'File not found in storage.',
      });
    await this.audit
      ?.logEvent({
        userId,
        workspaceId,
        action: 'data_export.downloaded',
        resourceType: 'data_export',
        resourceId: pkg.id,
        metadata: { file: asset.originalFileName },
      })
      .catch(() => undefined);
    return {
      stream: opened.stream,
      sizeBytes: opened.sizeBytes,
      fileName: asset.originalFileName,
      mimeType: asset.mimeType,
    };
  }

  // ------------------------------------------------------------------ platform API

  async platformOverview() {
    const [mode, runs, failedExports, cleanup] = await Promise.all([
      this.mode(),
      this.prisma.dataRetentionRun.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.dataExportPackage.count({ where: { status: 'FAILED' } }),
      this.prisma.systemSetting.findUnique({ where: { key: NOTIFICATION_CLEANUP_KEY } }),
    ]);
    const names = new Map(
      (
        await this.prisma.workspace.findMany({
          where: { id: { in: [...new Set(runs.map((r) => r.workspaceId))] } },
          select: { id: true, name: true },
        })
      ).map((w) => [w.id, w.name]),
    );
    return {
      mode,
      envMode: resolveMode(null, process.env.DATA_RETENTION_MODE),
      policy: policyTable(effectiveMonths({})),
      failedExports,
      notificationCleanup: cleanup ? JSON.parse(cleanup.value) : null,
      runs: runs.map((r) => ({
        id: r.id,
        workspaceId: r.workspaceId,
        workspaceName: names.get(r.workspaceId) || null,
        cycleKey: r.cycleKey,
        mode: r.mode,
        status: r.status,
        items: JSON.parse(r.itemsJson),
        deleteAfter: r.deleteAfter,
        completedAt: r.completedAt,
        error: r.error,
      })),
    };
  }

  async setPlatformMode(actor: PlatformActor, mode: RetentionMode, reason: string) {
    const previous = await this.mode();
    await this.prisma.systemSetting.upsert({
      where: { key: MODE_SETTING_KEY },
      create: {
        key: MODE_SETTING_KEY,
        value: mode.toLowerCase(),
        description: 'Data retention mode: report or apply.',
      },
      update: { value: mode.toLowerCase() },
    });
    await this.platformAudit
      ?.log(actor, {
        action: 'data_retention.mode.changed',
        targetType: 'system_setting',
        targetId: MODE_SETTING_KEY,
        previous: { mode: previous },
        updated: { mode },
        reason,
      })
      .catch(() => undefined);
    return { mode };
  }

  async retryExport(runId: string) {
    const run = await this.prisma.dataRetentionRun.findUnique({ where: { id: runId } });
    if (!run)
      throw new NotFoundException({ code: 'RUN_NOT_FOUND', message: 'Retention run not found.' });
    if (run.status !== 'EXPORT_FAILED') {
      throw new HttpException(
        { code: 'RUN_NOT_RETRYABLE', message: 'Only a failed export can be retried.' },
        HttpStatus.CONFLICT,
      );
    }
    return this.exportAndNotify(run.id, new Date());
  }
}
