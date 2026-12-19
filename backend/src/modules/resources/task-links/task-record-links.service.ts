import { ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { TaskReadPolicyDeps } from '../../tasks/services/task-read-policy.helper';
import { ResourceConfigService } from '../services/resource-config.service';
import { ResourceRecordsService } from '../services/resource-records.service';
import { assertTaskEditable, assertTaskVisible, canViewTask, loadTaskForPolicy, TASK_POLICY_SELECT } from './task-access.util';

export const TASK_LINKS_FEATURE = 'records_task_links';
const LINKABLE_STATUSES = ['ACTIVE', 'DRAFT', 'INACTIVE'];
const ADDRESS_HINT = /address|site|location/i;

interface LinkSnapshot {
  title: string;
  recordNumber: string;
  recordTypeId: string;
  recordTypeName: string;
  status: string;
  primaryPhone: string | null;
  primaryEmail: string | null;
  /** Address-like custom fields the linker could see, with their definition id for re-checking visibility. */
  addressFields: Array<{ fieldDefinitionId: string; label: string; value: string }>;
  capturedAt: string;
}

function parseSnapshot(raw: string): Partial<LinkSnapshot> {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}

/**
 * Task ↔ universal record links (Master Prompt 03, section 7).
 *
 * - Linking needs records.task_links.manage, the right to edit the task and read access to the record.
 * - A link keeps a snapshot of where the work happened; later record edits never rewrite it.
 * - Readers who cannot open the record see only its title, number and type from the snapshot.
 * - Archived or merged records accept no new links; existing links stay as history.
 * - Removing a link is soft (removed_at) so the task history is preserved.
 */
@Injectable()
export class TaskRecordLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly config: ResourceConfigService,
    private readonly records: ResourceRecordsService,
    private readonly projectAccess: ProjectAccessService,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  private get deps(): TaskReadPolicyDeps {
    return { prisma: this.prisma, authz: this.authz as any, projectAccess: this.projectAccess as any };
  }

  private async enabled(workspaceId: string) {
    await this.config.assertFeatureActive(workspaceId, 'records');
    await this.config.assertFeatureActive(workspaceId, 'records', TASK_LINKS_FEATURE);
  }

  /** Record ids the actor may open, out of the given ones (record read permission + scope). */
  private async readableRecordIds(actorId: string, workspaceId: string, ids: string[]): Promise<Set<string>> {
    const out = new Set<string>();
    if (ids.length === 0 || !(await this.authz.can(actorId, PermissionKey.RECORDS_READ, { workspaceId }))) return out;
    for (const id of Array.from(new Set(ids))) {
      const ok = await this.records.getRecord(actorId, workspaceId, id).then(() => true).catch(() => false);
      if (ok) out.add(id);
    }
    return out;
  }

  private async visibleFieldIds(actorId: string, workspaceId: string, fieldIds: string[]): Promise<Set<string>> {
    if (fieldIds.length === 0) return new Set();
    const ctx = await this.authz.getSecurityContext(actorId, workspaceId);
    const defs = await this.prisma.resourceFieldDefinition.findMany({ where: { workspaceId, id: { in: fieldIds } }, select: { id: true, viewRoleKeys: true } });
    const roleKey = (ctx as any)?.role?.key || null;
    return new Set(
      defs
        .filter((d) => {
          if ((ctx as any)?.isOwner) return true;
          let list: string[] | null = null;
          try {
            list = d.viewRoleKeys ? JSON.parse(d.viewRoleKeys) : null;
          } catch {
            list = null;
          }
          return !list || list.length === 0 || Boolean(roleKey && list.includes(roleKey));
        })
        .map((d) => d.id),
    );
  }

  private async present(actorId: string, workspaceId: string, links: Array<{ id: string; recordId: string; isPrimary: boolean; relationshipRole: string | null; snapshotJson: string; createdBy: string; createdAt: Date; removedAt: Date | null }>) {
    const readable = await this.readableRecordIds(actorId, workspaceId, links.map((l) => l.recordId));
    const live = await this.prisma.resourceRecord.findMany({
      where: { workspaceId, id: { in: Array.from(readable) } },
      select: { id: true, title: true, recordNumber: true, status: true, primaryPhone: true, primaryEmail: true },
    });
    const liveById = new Map(live.map((r) => [r.id, r]));
    const snaps = links.map((l) => parseSnapshot(l.snapshotJson));
    const fieldIds = snaps.flatMap((s) => (s.addressFields || []).map((f) => f.fieldDefinitionId));
    const visibleFields = await this.visibleFieldIds(actorId, workspaceId, fieldIds);
    return links.map((l, i) => {
      const s = snaps[i];
      const accessible = readable.has(l.recordId);
      return {
        id: l.id,
        recordId: l.recordId,
        isPrimary: l.isPrimary,
        relationshipRole: l.relationshipRole,
        linkedAt: l.createdAt,
        linkedBy: l.createdBy,
        removedAt: l.removedAt,
        recordAccessible: accessible,
        // Where the work happened, as captured at link time.
        snapshot: {
          title: s.title ?? null,
          recordNumber: s.recordNumber ?? null,
          recordTypeName: s.recordTypeName ?? null,
          capturedAt: s.capturedAt ?? null,
          ...(accessible
            ? {
                primaryPhone: s.primaryPhone ?? null,
                primaryEmail: s.primaryEmail ?? null,
                addressFields: (s.addressFields || []).filter((f) => visibleFields.has(f.fieldDefinitionId)),
              }
            : {}),
        },
        // Current record data, only for readers who may open the record.
        record: accessible ? liveById.get(l.recordId) ?? null : null,
      };
    });
  }

  async listForTask(actorId: string, workspaceId: string, taskId: string, includeRemoved = false) {
    await this.enabled(workspaceId);
    const task = await loadTaskForPolicy(this.deps, workspaceId, taskId);
    await assertTaskVisible(this.deps, actorId, task);
    const links = await this.prisma.taskRecordLink.findMany({
      where: { workspaceId, taskId, ...(includeRemoved ? {} : { removedAt: null }) },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
      take: 100,
    });
    return { taskId, links: await this.present(actorId, workspaceId, links) };
  }

  async link(actorId: string, workspaceId: string, taskId: string, dto: { recordId: string; isPrimary?: boolean; relationshipRole?: string }) {
    await this.enabled(workspaceId);
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_TASK_LINKS_MANAGE, { workspaceId });
    const task = await loadTaskForPolicy(this.deps, workspaceId, taskId);
    await assertTaskEditable(this.deps, actorId, task);
    // Read access to the record (permission, scope, field visibility) — throws 403/404 otherwise.
    const record: any = await this.records.getRecord(actorId, workspaceId, dto.recordId);
    if (!LINKABLE_STATUSES.includes(record.status)) {
      throw new ConflictException({
        code: 'RECORD_NOT_LINKABLE',
        message: record.status === 'MERGED' ? 'This record was merged into another record. Link that record instead.' : 'Archived records cannot be linked to tasks.',
        mergedIntoRecordId: record.mergedIntoRecordId ?? undefined,
      });
    }
    const snapshot: LinkSnapshot = {
      title: record.title,
      recordNumber: record.recordNumber,
      recordTypeId: record.recordTypeId,
      recordTypeName: record.recordType?.singularName || '',
      status: record.status,
      primaryPhone: record.primaryPhone ?? null,
      primaryEmail: record.primaryEmail ?? null,
      addressFields: (record.fieldValues || [])
        .filter((v: any) => v.rawValue !== null && (ADDRESS_HINT.test(String(v.key || '')) || ADDRESS_HINT.test(String(v.label || ''))))
        .slice(0, 5)
        .map((v: any) => ({ fieldDefinitionId: v.fieldDefinitionId, label: String(v.label || v.key), value: String(v.rawValue ?? v.value ?? '').slice(0, 500) })),
      capturedAt: new Date().toISOString(),
    };
    const role = dto.relationshipRole?.trim().slice(0, 80) || null;
    const id = randomUUID();
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`task-record-links:${taskId}`}))`;
        const [r] = await tx.$queryRaw<Array<{ status: string }>>`
          SELECT "status" FROM "resource_records" WHERE "workspace_id" = ${workspaceId} AND "id" = ${dto.recordId} FOR SHARE`;
        if (!r || !LINKABLE_STATUSES.includes(r.status)) throw new ConflictException({ code: 'RECORD_NOT_LINKABLE', message: 'This record can no longer be linked.' });
        if (dto.isPrimary) {
          await tx.$executeRaw`UPDATE "task_record_links" SET "is_primary" = false
            WHERE "task_id" = ${taskId} AND "removed_at" IS NULL AND "is_primary"`;
        }
        await tx.$executeRaw`
          INSERT INTO "task_record_links" ("id", "workspace_id", "task_id", "record_id", "is_primary", "relationship_role", "snapshot_json", "created_by")
          VALUES (${id}, ${workspaceId}, ${taskId}, ${dto.recordId}, ${Boolean(dto.isPrimary)}, ${role}, ${JSON.stringify(snapshot)}, ${actorId})`;
        await this.outbox?.recordEvent(
          { eventType: 'task.record_linked', workspaceId, actorId, resourceType: 'TASK', resourceId: taskId, data: { taskId, recordId: dto.recordId, linkId: id, isPrimary: Boolean(dto.isPrimary) } },
          tx,
        );
      });
    } catch (err) {
      if ((err as any)?.meta?.code === '23505' || /task_record_links_active_pair_key/.test(String((err as any)?.message))) {
        throw new ConflictException({ code: 'RECORD_ALREADY_LINKED', message: 'This record is already linked to the task.' });
      }
      throw err;
    }
    await this.audit?.logEvent({ userId: actorId, workspaceId, action: 'TASK_RECORD_LINKED', resourceType: 'TASK', resourceId: taskId, newValues: { recordId: dto.recordId, isPrimary: Boolean(dto.isPrimary), relationshipRole: role } }).catch(() => undefined);
    return this.listForTask(actorId, workspaceId, taskId);
  }

  async unlink(actorId: string, workspaceId: string, taskId: string, linkId: string) {
    await this.enabled(workspaceId);
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_TASK_LINKS_MANAGE, { workspaceId });
    const task = await loadTaskForPolicy(this.deps, workspaceId, taskId);
    await assertTaskEditable(this.deps, actorId, task);
    const n = await this.prisma.$executeRaw`
      UPDATE "task_record_links" SET "removed_at" = (now() AT TIME ZONE 'UTC'), "removed_by" = ${actorId}, "is_primary" = false
      WHERE "id" = ${linkId} AND "workspace_id" = ${workspaceId} AND "task_id" = ${taskId} AND "removed_at" IS NULL`;
    if (n === 0) throw new NotFoundException({ code: 'TASK_RECORD_LINK_NOT_FOUND', message: 'Link not found.' });
    await this.audit?.logEvent({ userId: actorId, workspaceId, action: 'TASK_RECORD_UNLINKED', resourceType: 'TASK', resourceId: taskId, newValues: { linkId } }).catch(() => undefined);
    return this.listForTask(actorId, workspaceId, taskId);
  }

  /**
   * Record activity timeline (section 7.5): tasks linked to the record that the reader may also open.
   * Both record access and task access are required; hidden tasks are not counted.
   */
  async recordTasks(actorId: string, workspaceId: string, recordId: string, opts: { limit?: number } = {}) {
    await this.enabled(workspaceId);
    await this.records.getRecord(actorId, workspaceId, recordId);
    const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 100);
    const links = await this.prisma.taskRecordLink.findMany({
      where: { workspaceId, recordId, removedAt: null },
      orderBy: { createdAt: 'desc' },
      take: limit * 2,
      select: { id: true, taskId: true, isPrimary: true, relationshipRole: true, createdAt: true },
    });
    const tasks = await this.prisma.task.findMany({ where: { workspaceId, id: { in: links.map((l) => l.taskId) }, deletedAt: null }, select: TASK_POLICY_SELECT });
    const byId = new Map(tasks.map((t: any) => [t.id, t]));
    const items: any[] = [];
    for (const l of links) {
      const t: any = byId.get(l.taskId);
      if (!t || !(await canViewTask(this.deps, actorId, t))) continue;
      items.push({
        linkId: l.id,
        taskId: t.id,
        taskKey: t.taskKey,
        title: t.title,
        projectId: t.projectId,
        status: t.status?.name ?? null,
        statusCategory: t.status?.category ?? null,
        dueDate: t.dueDate,
        completedAt: t.completedAt,
        isPrimary: l.isPrimary,
        relationshipRole: l.relationshipRole,
        linkedAt: l.createdAt,
      });
      if (items.length >= limit) break;
    }
    const done = (x: any) => x.statusCategory === 'DONE' || Boolean(x.completedAt);
    return {
      recordId,
      openTasks: items.filter((x) => !done(x)),
      completedTasks: items.filter(done),
      truncated: links.length >= limit * 2,
    };
  }
}

export type TaskRecordLinkView = Awaited<ReturnType<TaskRecordLinksService['listForTask']>>['links'][number];
