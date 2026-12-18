import { HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import { ConsumeMaterialDto, CreateMaterialRequestDto, MaterialLinesCommandDto, SimpleMaterialCommandDto } from '../dto/materials.dto';
import { MaterialRequestsService } from '../materials/material-requests.service';
import { payloadFingerprint } from '../stock/stock-math';
import {
  CLOCK_SKEW_FUTURE_MINUTES,
  classifyError,
  OBSERVATION_MAX_AGE_DAYS,
  OFFLINE_ACCESS_MAX_HOURS,
  OFFLINE_OPERATIONS,
  SYNC_COMMAND_TYPES,
  SYNC_MAX_BATCH,
  SYNC_POLICY_VERSION,
  SYNC_SUPPORTED_SCHEMA_VERSIONS,
  SyncCommandType,
  SyncReturnState,
} from './sync-commands';
import { SyncBatchDto, SyncCommandDto } from './sync.dto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCAL_REF = /^local:([0-9a-f-]{36})$/i;

export interface SyncResult {
  clientCommandId: string;
  commandType: string;
  state: SyncReturnState;
  outcomeCode: string | null;
  message: string | null;
  /** True when this response repeats an earlier outcome (lost response, second device). */
  replay: boolean;
  retryable: boolean;
  result: { type: string; id: string; reference?: string | null; status?: string | null; approvalState?: string | null } | null;
  /** Safe conflict detail (only fields the actor may see, e.g. their own custody quantity). */
  detail?: Record<string, unknown>;
}

class PayloadError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

/**
 * Master Prompt 05 — offline sync gateway (allowlisted command replay).
 *
 * It accepts only the typed commands in SYNC_COMMAND_TYPES and runs each through the same service
 * method the online screen uses (MaterialRequestsService → canonical posting engine and approval
 * engine). Authorization, features, stock and approval rules are evaluated now, not as they were
 * when the device captured the command. Each command gets the idempotency key
 * `sync:<actor>:<clientCommandId>`, so a retry, a lost response or a second device can never
 * produce a second business effect.
 */
@Injectable()
export class SyncGatewayService {
  private readonly logger = new Logger(SyncGatewayService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly config: ResourceConfigService,
    private readonly materials: MaterialRequestsService,
  ) {}

  /** Server-driven capability registry for this actor and workspace. */
  async capabilities(actorId: string, workspaceId: string) {
    await this.authz.getSecurityContext(actorId, workspaceId);
    const operations = [];
    for (const op of OFFLINE_OPERATIONS) {
      let allowed = op.implemented;
      if (allowed && op.permission) allowed = await this.authz.can(actorId, op.permission, { workspaceId });
      if (allowed) allowed = await this.featureOn(workspaceId, op.feature);
      operations.push({ ...op, allowed });
    }
    return {
      policyVersion: SYNC_POLICY_VERSION,
      supportedSchemaVersions: SYNC_SUPPORTED_SCHEMA_VERSIONS,
      maxBatchSize: SYNC_MAX_BATCH,
      offlineAccessMaxHours: OFFLINE_ACCESS_MAX_HOURS,
      serverTime: new Date().toISOString(),
      operations,
    };
  }

  /** Outcome of one command, for a device that lost the response. Only the actor's own commands. */
  async status(actorId: string, workspaceId: string, clientCommandId: string) {
    await this.authz.getSecurityContext(actorId, workspaceId);
    if (!UUID.test(clientCommandId)) throw new NotFoundException({ code: 'SYNC_OPERATION_NOT_FOUND', message: 'No such command.' });
    const row = await this.prisma.syncOperation.findUnique({
      where: { workspaceId_actorId_clientCommandId: { workspaceId, actorId, clientCommandId } },
    });
    if (!row) {
      // Never recorded. Resubmitting the same command with the same id is safe: it cannot run twice.
      throw new NotFoundException({ code: 'SYNC_OPERATION_NOT_FOUND', message: 'The server has no outcome for this command. Send it again with the same id.' });
    }
    return this.fromRow(row, true);
  }

  async submit(actorId: string, workspaceId: string, dto: SyncBatchDto): Promise<{ results: SyncResult[]; summary: Record<string, number> }> {
    await this.authz.getSecurityContext(actorId, workspaceId);
    const ids = dto.commands.map((c) => c.clientCommandId.toLowerCase());
    if (new Set(ids).size !== ids.length) {
      throw new HttpException({ code: 'SYNC_DUPLICATE_COMMAND_ID', message: 'Each command in a batch needs its own clientCommandId.' }, 400);
    }
    const results: SyncResult[] = [];
    const accepted = new Map<string, string>(); // clientCommandId -> result id
    for (const cmd of dto.commands) {
      const r = await this.runOne(actorId, workspaceId, cmd, accepted, results);
      if (r.state === 'ACCEPTED' && r.result) accepted.set(cmd.clientCommandId.toLowerCase(), r.result.id);
      results.push(r);
    }
    const summary: Record<string, number> = {};
    for (const r of results) summary[r.state] = (summary[r.state] || 0) + 1;
    return { results, summary };
  }

  // ---------------------------------------------------------------------------

  private async runOne(actorId: string, workspaceId: string, cmd: SyncCommandDto, acceptedInBatch: Map<string, string>, earlier: SyncResult[]): Promise<SyncResult> {
    const id = cmd.clientCommandId.toLowerCase();
    const type = cmd.commandType as SyncCommandType;
    const base = { clientCommandId: id, commandType: type };
    if (!SYNC_COMMAND_TYPES.includes(type)) return { ...base, state: 'REJECTED', outcomeCode: 'UNSUPPORTED_COMMAND', message: 'This command cannot be sent from a device.', replay: false, retryable: false, result: null };
    if (!SYNC_SUPPORTED_SCHEMA_VERSIONS.includes(cmd.schemaVersion)) {
      return { ...base, state: 'REJECTED', outcomeCode: 'UNSUPPORTED_SCHEMA_VERSION', message: 'Update the app: this command was saved in a format the server no longer accepts.', replay: false, retryable: false, result: null };
    }
    const hash = payloadFingerprint({ commandType: type, schemaVersion: cmd.schemaVersion, payload: cmd.payload, dependsOn: cmd.dependsOn ?? [] });

    const prior = await this.prisma.syncOperation.findUnique({ where: { workspaceId_actorId_clientCommandId: { workspaceId, actorId, clientCommandId: id } } });
    if (prior && prior.payloadHash !== hash) {
      return { ...base, state: 'REJECTED', outcomeCode: 'PAYLOAD_MISMATCH', message: 'A different command was already sent with this id. Save changes as a new command.', replay: false, retryable: false, result: null };
    }
    if (prior && (prior.state === 'ACCEPTED' || prior.state === 'REJECTED')) {
      await this.prisma.syncOperation.update({ where: { id: prior.id }, data: { attempts: { increment: 1 }, lastReceivedAt: new Date() } });
      return this.fromRow(prior, true);
    }

    // Capture time is an observation, never a posting date. Refuse absurd device clocks.
    let capturedAt: Date | null = null;
    if (cmd.capturedAt) {
      capturedAt = new Date(cmd.capturedAt);
      const now = Date.now();
      if (capturedAt.getTime() > now + CLOCK_SKEW_FUTURE_MINUTES * 60_000) {
        return this.store(actorId, workspaceId, cmd, hash, capturedAt, { state: 'REJECTED', outcome: 'CLOCK_INVALID', message: "The device clock is ahead of the server. Fix the phone's date and time, then save the entry again." });
      }
      if (capturedAt.getTime() < now - OBSERVATION_MAX_AGE_DAYS * 86_400_000) {
        return this.store(actorId, workspaceId, cmd, hash, capturedAt, { state: 'REJECTED', outcome: 'OBSERVATION_TOO_OLD', message: `Entries older than ${OBSERVATION_MAX_AGE_DAYS} days are not accepted. Enter it again online.` });
      }
    }

    // Dependencies: each must already be accepted (earlier in this batch, or in an earlier sync).
    for (const dep of (cmd.dependsOn ?? []).map((d) => d.toLowerCase())) {
      if (acceptedInBatch.has(dep)) continue;
      const before = await this.prisma.syncOperation.findUnique({ where: { workspaceId_actorId_clientCommandId: { workspaceId, actorId, clientCommandId: dep } } });
      if (before?.state === 'ACCEPTED') continue;
      const inBatch = earlier.find((e) => e.clientCommandId === dep);
      return {
        ...base,
        state: 'BLOCKED',
        outcomeCode: 'DEPENDENCY_NOT_ACCEPTED',
        message: inBatch ? `Waits for ${dep}, which was not accepted (${inBatch.outcomeCode}).` : `Waits for ${dep}, which the server has not accepted yet.`,
        replay: false,
        retryable: !inBatch || inBatch.state === 'RETRY_LATER',
        result: null,
      };
    }

    const key = `sync:${actorId}:${id}`;
    let created: { type: string; id: string } | null = null;
    try {
      const out = await this.execute(actorId, workspaceId, type, cmd.payload, key, acceptedInBatch, (c) => (created = c));
      return this.store(actorId, workspaceId, cmd, hash, capturedAt, { state: 'ACCEPTED', outcome: null, message: null, result: out });
    } catch (err) {
      if (err instanceof PayloadError) {
        return this.store(actorId, workspaceId, cmd, hash, capturedAt, { state: 'REJECTED', outcome: err.code, message: err.message });
      }
      if (err instanceof HttpException) {
        const status = err.getStatus();
        const body = err.getResponse() as any;
        const code = typeof body === 'object' ? body?.code : undefined;
        const message = (typeof body === 'object' ? body?.message : String(body)) || 'Refused by the server.';
        const cls = classifyError(status, code);
        const detail = typeof body === 'object' && body?.stock && typeof body.stock === 'object' ? body.stock : undefined;
        if (cls.state === 'RETRY_LATER') return { ...base, state: 'RETRY_LATER', outcomeCode: cls.outcome, message: String(message), replay: false, retryable: true, result: null };
        const r = await this.store(actorId, workspaceId, cmd, hash, capturedAt, { state: cls.state, outcome: cls.outcome, message: Array.isArray(message) ? message.join('; ') : String(message), result: created });
        return detail ? { ...r, detail } : r;
      }
      this.logger.error(`sync command ${type} failed: ${(err as Error)?.message}`);
      return { ...base, state: 'RETRY_LATER', outcomeCode: 'SERVER_UNAVAILABLE', message: 'The server could not finish this command. It will be retried.', replay: false, retryable: true, result: null };
    }
  }

  /** Runs one allowlisted command through the canonical online service method. */
  private async execute(
    actorId: string,
    workspaceId: string,
    type: SyncCommandType,
    payload: Record<string, unknown>,
    key: string,
    acceptedInBatch: Map<string, string>,
    onCreated: (c: { type: string; id: string }) => void,
  ) {
    const p = { ...(payload || {}) } as Record<string, any>;
    switch (type) {
      case 'MATERIAL_REQUEST_CREATE': {
        const submit = p.submit === true;
        delete p.submit;
        const dto = await this.validated(CreateMaterialRequestDto, { ...p, idempotencyKey: key });
        const mr: any = await this.materials.create(actorId, workspaceId, dto);
        onCreated({ type: 'MATERIAL_REQUEST', id: mr.id });
        let final = mr;
        // A retry after a failed submit finds the request still in DRAFT and submits again (same key).
        if (submit && mr.status === 'DRAFT') {
          final = await this.materials.submit(actorId, workspaceId, mr.id, await this.validated(SimpleMaterialCommandDto, { idempotencyKey: `${key}:submit` }));
        }
        return this.mrResult(final);
      }
      case 'MATERIAL_HANDOVER_ACKNOWLEDGE': {
        const requestId = await this.resolveRef(actorId, workspaceId, p.requestId, acceptedInBatch);
        delete p.requestId;
        const out: any = await this.materials.acknowledge(actorId, workspaceId, requestId, await this.validated(MaterialLinesCommandDto, { ...p, idempotencyKey: key }));
        return this.mrResult(out);
      }
      case 'MATERIAL_CONSUME': {
        const requestId = await this.resolveRef(actorId, workspaceId, p.requestId, acceptedInBatch);
        delete p.requestId;
        const out: any = await this.materials.consume(actorId, workspaceId, requestId, await this.validated(ConsumeMaterialDto, { ...p, idempotencyKey: key }));
        return this.mrResult(out);
      }
    }
  }

  private mrResult(mr: any) {
    return { type: 'MATERIAL_REQUEST', id: mr.id, reference: mr.reference ?? null, status: mr.status ?? null, approvalState: mr.approvalState ?? null };
  }

  /** A payload may name a request created offline as `local:<clientCommandId>`; map it to the server id. */
  private async resolveRef(actorId: string, workspaceId: string, raw: unknown, acceptedInBatch: Map<string, string>): Promise<string> {
    const v = typeof raw === 'string' ? raw.trim() : '';
    const m = LOCAL_REF.exec(v);
    if (m) {
      const dep = m[1].toLowerCase();
      const inBatch = acceptedInBatch.get(dep);
      if (inBatch) return inBatch;
      const row = await this.prisma.syncOperation.findUnique({ where: { workspaceId_actorId_clientCommandId: { workspaceId, actorId, clientCommandId: dep } } });
      if (row?.state === 'ACCEPTED' && row.resultId) return row.resultId;
      throw new PayloadError('DEPENDENCY_NOT_ACCEPTED', 'This entry refers to a request the server has not accepted.');
    }
    if (!UUID.test(v)) throw new PayloadError('INVALID_PAYLOAD', 'requestId must be a request id or local:<clientCommandId>.');
    return v;
  }

  private async validated<T extends object>(cls: new () => T, plain: Record<string, unknown>): Promise<T> {
    const inst = plainToInstance(cls, plain);
    const errors = await validate(inst, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length) {
      const msg = errors.map((e) => `${e.property}: ${Object.values(e.constraints || { nested: 'invalid' }).join(', ')}`).join('; ');
      throw new PayloadError('INVALID_PAYLOAD', msg.slice(0, 500));
    }
    return inst;
  }

  private async featureOn(workspaceId: string, feature?: string) {
    try {
      await this.config.assertFeatureActive(workspaceId, 'inventory', feature);
      return true;
    } catch {
      return false;
    }
  }

  /** Records the outcome. An ACCEPTED row is final and never overwritten. */
  private async store(
    actorId: string,
    workspaceId: string,
    cmd: SyncCommandDto,
    hash: string,
    capturedAt: Date | null,
    o: { state: 'ACCEPTED' | 'CONFLICT' | 'REJECTED'; outcome: string | null; message: string | null; result?: { type: string; id: string; reference?: string | null; status?: string | null; approvalState?: string | null } | null },
  ): Promise<SyncResult> {
    const id = cmd.clientCommandId.toLowerCase();
    const completedAt = o.state === 'ACCEPTED' ? new Date() : null;
    await this.prisma.$executeRaw`
      INSERT INTO "sync_operations" ("id", "workspace_id", "actor_id", "client_command_id", "command_type", "schema_version", "payload_hash",
        "state", "outcome_code", "message", "result_type", "result_id", "captured_at", "completed_at")
      VALUES (${randomUUID()}, ${workspaceId}, ${actorId}, ${id}, ${cmd.commandType}, ${cmd.schemaVersion}, ${hash},
        ${o.state}, ${o.outcome}, ${o.message}, ${o.result?.type ?? null}, ${o.result?.id ?? null}, ${capturedAt}, ${completedAt})
      ON CONFLICT ("workspace_id", "actor_id", "client_command_id") DO UPDATE SET
        "state" = EXCLUDED."state", "outcome_code" = EXCLUDED."outcome_code", "message" = EXCLUDED."message",
        "result_type" = COALESCE(EXCLUDED."result_type", "sync_operations"."result_type"),
        "result_id" = COALESCE(EXCLUDED."result_id", "sync_operations"."result_id"),
        "attempts" = "sync_operations"."attempts" + 1, "last_received_at" = (now() AT TIME ZONE 'UTC'),
        "completed_at" = EXCLUDED."completed_at"
      WHERE "sync_operations"."state" <> 'ACCEPTED' AND "sync_operations"."payload_hash" = EXCLUDED."payload_hash"`;
    return {
      clientCommandId: id,
      commandType: cmd.commandType,
      state: o.state,
      outcomeCode: o.outcome,
      message: o.message,
      replay: false,
      retryable: o.state === 'CONFLICT',
      result: o.result ? { reference: null, status: null, approvalState: null, ...o.result } : null,
    };
  }

  private fromRow(row: { clientCommandId: string; commandType: string; state: string; outcomeCode: string | null; message: string | null; resultType: string | null; resultId: string | null }, replay: boolean): SyncResult {
    return {
      clientCommandId: row.clientCommandId,
      commandType: row.commandType,
      state: row.state as SyncReturnState,
      outcomeCode: row.outcomeCode,
      message: row.message,
      replay,
      retryable: row.state === 'CONFLICT',
      result: row.resultType && row.resultId ? { type: row.resultType, id: row.resultId } : null,
    };
  }
}
