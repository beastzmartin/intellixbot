import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { CentralWalletService } from '../../saas/core/central-wallet.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import {
  AutomationFoundationService,
  definitionInvalid,
} from '../foundation/automation-foundation.service';
import { AutomationCapabilityRegistry } from '../foundation/capability-registry';
import { validateAgainstRegistry } from '../foundation/definition-validator';
import {
  fromLegacyConfig,
  legacyColumnsForStudioVersion,
  readLegacyColumns,
} from '../foundation/legacy-adapter';
import {
  DefinitionIssue,
  definitionHash,
  executionKey,
  JsonObject,
  JsonValue,
  parseDefinition,
  WorkflowDefinition,
} from '../foundation/workflow-definition';
import { AutomationRuntimeService } from './automation-runtime.service';
import {
  FLOW_SUBWORKFLOW,
  MANUAL_TRIGGER,
  SCHEDULE_TRIGGER,
  WEBHOOK_TRIGGER,
} from './runtime-capabilities';
import { AUTOMATION_CLOCK, Clock, RUNTIME_LIMITS } from './runtime.types';
import { nextFireAt, ScheduleSpec } from './schedule';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const isObj = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const err = (code: string, path: string, message: string): DefinitionIssue => ({
  severity: 'ERROR',
  code,
  path,
  message,
});
export const WEBHOOK_TOLERANCE_SECONDS = 300;
export const WEBHOOK_MAX_BYTES = 64 * 1024;

/** Authoring and starting Studio automations: drafts, publishing, cutover, webhooks and manual runs. */
@Injectable()
export class AutomationStudioService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly registry: AutomationCapabilityRegistry,
    private readonly foundation: AutomationFoundationService,
    private readonly runtime: AutomationRuntimeService,
    private readonly secrets: SecretBoxService,
    private readonly entitlements: EntitlementsService,
    @Inject(AUTOMATION_CLOCK) private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly wallet: CentralWalletService,
  ) {}

  private async ruleFor(
    userId: string,
    ruleId: string,
    permission = PermissionKey.AUTOMATION_MANAGE,
  ) {
    const rule = await this.prisma.automationRule.findUnique({ where: { id: ruleId } });
    if (!rule || rule.status === 'ARCHIVED')
      throw new NotFoundException({
        code: 'AUTOMATION_NOT_FOUND',
        message: 'Automation rule not found.',
      });
    await this.authz.assertPermission(userId, permission, { workspaceId: rule.workspaceId });
    return rule;
  }

  async createStudioRule(
    userId: string,
    workspaceId: string,
    dto: { name: string; description?: string; definition?: Record<string, unknown> },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_MANAGE, { workspaceId });
    await this.entitlements.assertCapacity(workspaceId, 'automations_max');
    let draft: WorkflowDefinition | null = null;
    if (dto.definition) {
      const v = await this.foundation.validateForWorkspace(
        userId,
        workspaceId,
        dto.definition,
        'CONFIGURE',
        'STUDIO_V1',
      );
      if (!v.valid) throw definitionInvalid(v.issues.filter((i) => i.severity === 'ERROR'));
      draft = parseDefinition(dto.definition).definition;
    }
    const rule = await this.prisma.automationRule.create({
      data: {
        workspaceId,
        name: dto.name.trim(),
        description: dto.description || null,
        status: 'DRAFT',
        engine: 'STUDIO_V1',
        activeVersion: 0,
        createdById: userId,
        scopeType: draft?.scope.type || 'WORKSPACE',
        scopeId: draft?.scope.id || null,
        draftDefinition: draft ? json(draft) : undefined,
        draftRevision: draft ? 1 : 0,
        draftUpdatedAt: draft ? this.clock.now() : null,
        draftUpdatedById: draft ? userId : null,
      },
    });
    return this.foundation.getRuleDefinition(userId, rule.id);
  }

  /** Saves a draft only if `expectedRevision` is the stored one, so two editors cannot overwrite each other. */
  async saveDraft(
    userId: string,
    ruleId: string,
    dto: {
      definition: Record<string, unknown>;
      expectedRevision: number;
      name?: string;
      description?: string;
    },
  ) {
    const rule = await this.ruleFor(userId, ruleId);
    if (rule.engine !== 'STUDIO_V1')
      throw new ConflictException({
        code: 'AUTOMATION_ENGINE_MISMATCH',
        message: 'Move this automation to Studio first.',
      });
    const v = await this.foundation.validateForWorkspace(
      userId,
      rule.workspaceId,
      dto.definition,
      'CONFIGURE',
      'STUDIO_V1',
    );
    const parsed = parseDefinition(dto.definition);
    if (!parsed.definition) throw definitionInvalid(v.issues.filter((i) => i.severity === 'ERROR'));
    const r = await this.prisma.automationRule.updateMany({
      where: { id: ruleId, draftRevision: dto.expectedRevision },
      data: {
        draftDefinition: json(parsed.definition),
        draftRevision: { increment: 1 },
        draftUpdatedAt: this.clock.now(),
        draftUpdatedById: userId,
        ...(dto.name?.trim() ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description || null } : {}),
      },
    });
    if (!r.count)
      throw new ConflictException({
        code: 'AUTOMATION_DRAFT_CONFLICT',
        message: 'Someone else saved this draft. Reload it first.',
      });
    return { ...(await this.foundation.getRuleDefinition(userId, ruleId)), issues: v.issues };
  }

  /** Checks the runtime cannot enforce later: fan-out, pinned sub-workflows. */
  private async runtimeIssues(
    workspaceId: string,
    ruleId: string,
    def: WorkflowDefinition,
  ): Promise<DefinitionIssue[]> {
    const out: DefinitionIssue[] = [];
    def.nodes.forEach((n, i) => {
      const fan = def.edges.filter((e) => e.from === n.id).length;
      if (fan > RUNTIME_LIMITS.maxFanOut)
        out.push(
          err(
            'FAN_OUT_TOO_WIDE',
            `nodes[${i}]`,
            `At most ${RUNTIME_LIMITS.maxFanOut} paths leave one step.`,
          ),
        );
    });
    for (const [i, n] of def.nodes.entries()) {
      if (n.capability.key !== FLOW_SUBWORKFLOW) continue;
      if (n.config.ruleId === ruleId) {
        out.push(
          err('SUBWORKFLOW_SELF', `nodes[${i}].config.ruleId`, 'An automation cannot run itself.'),
        );
        continue;
      }
      const v = await this.prisma.automationRuleVersion.findFirst({
        where: {
          ruleId: String(n.config.ruleId),
          version: Number(n.config.version),
          rule: { workspaceId, engine: 'STUDIO_V1' },
        },
      });
      if (!v?.definition)
        out.push(
          err(
            'SUBWORKFLOW_VERSION_MISSING',
            `nodes[${i}].config`,
            'Choose a published version of a Studio automation in this workspace.',
          ),
        );
      else {
        const child = parseDefinition(v.definition).definition;
        if (child?.nodes.find((x) => x.kind === 'TRIGGER')?.capability.key !== MANUAL_TRIGGER) {
          out.push(
            err(
              'SUBWORKFLOW_TRIGGER',
              `nodes[${i}].config`,
              'Only automations that run on demand can be called.',
            ),
          );
        }
      }
    }
    return out;
  }

  /** Publishes the draft as a new immutable version. In-flight runs stay on the version they started with. */
  async publish(userId: string, ruleId: string, dto: { expectedRevision: number }) {
    const rule = await this.ruleFor(userId, ruleId);
    if (rule.engine !== 'STUDIO_V1')
      throw new ConflictException({
        code: 'AUTOMATION_ENGINE_MISMATCH',
        message: 'Move this automation to Studio first.',
      });
    if (rule.draftRevision !== dto.expectedRevision || !rule.draftDefinition) {
      throw new ConflictException({
        code: 'AUTOMATION_DRAFT_CONFLICT',
        message: 'The draft changed or is empty. Reload it first.',
      });
    }
    // Plan and permission changes since the editor opened apply now: nothing cached is trusted here
    this.entitlements.invalidate(rule.workspaceId);
    const v = await this.foundation.validateForWorkspace(
      userId,
      rule.workspaceId,
      rule.draftDefinition,
      'PUBLISH',
      'STUDIO_V1',
    );
    const def = parseDefinition(rule.draftDefinition).definition as WorkflowDefinition;
    const issues = [
      ...v.issues.filter((i) => i.severity === 'ERROR'),
      ...(v.valid ? await this.runtimeIssues(rule.workspaceId, ruleId, def) : []),
      ...(v.valid ? await this.scheduleIssues(rule.workspaceId, def) : []),
    ];
    if (issues.length) {
      await this.audit.logEvent({
        userId,
        workspaceId: rule.workspaceId,
        action: 'automation.publish_rejected',
        resourceType: 'automation_rule',
        resourceId: ruleId,
        result: 'FAILURE',
        metadata: { codes: [...new Set(issues.map((i) => i.code))] },
      });
      throw definitionInvalid(issues);
    }
    if (rule.status !== 'ACTIVE')
      await this.foundation.assertActiveLimit(rule.workspaceId, rule.id);
    const warnings = await this.spendWarnings(rule.workspaceId, def);
    const out = await this.writeVersion(userId, rule.id, rule.activeVersion, def, {
      status: 'ACTIVE',
      expectEngine: 'STUDIO_V1',
    });
    await this.audit.logEvent({
      userId,
      workspaceId: rule.workspaceId,
      action: 'automation.published',
      resourceType: 'automation_rule',
      resourceId: ruleId,
      newValues: { version: out.version, definitionHash: out.definitionHash },
      metadata: { warnings: warnings.map((w) => w.code) },
    });
    return { ...out, warnings };
  }

  /** A schedule must still have a future run when it goes live. */
  private async scheduleIssues(
    workspaceId: string,
    def: WorkflowDefinition,
  ): Promise<DefinitionIssue[]> {
    const t = def.nodes.find((n) => n.kind === 'TRIGGER');
    if (t?.capability.key !== SCHEDULE_TRIGGER) return [];
    const next = nextFireAt(
      t.config.schedule as unknown as ScheduleSpec,
      String(t.config.timezone),
      this.clock.now(),
      await this.runtime.calendar(workspaceId),
    );
    return next
      ? []
      : [
          err(
            'SCHEDULE_HAS_NO_FUTURE_RUN',
            'nodes[0].config.schedule',
            'This schedule has no run in the future.',
          ),
        ];
  }

  /** Paid steps under a spending pause or a zero budget publish, but the publisher is told they will pause. */
  private async spendWarnings(
    workspaceId: string,
    def: WorkflowDefinition,
  ): Promise<Array<{ code: string; message: string }>> {
    const paid = def.nodes.some(
      (n) => this.registry.get(n.capability.key, n.capability.version)?.billing.mode === 'PER_USE',
    );
    if (!paid) return [];
    const c = await this.wallet.getControl(workspaceId, 'AUTOMATION');
    const out: Array<{ code: string; message: string }> = [];
    if (c.paused)
      out.push({
        code: 'SPEND_PAUSED',
        message: 'Automation spending is paused, so paid steps will wait until it resumes.',
      });
    if (c.monthlyBudgetMinor === 0)
      out.push({
        code: 'BUDGET_ZERO',
        message: 'The automation budget is zero, so paid steps will wait.',
      });
    return out;
  }

  /**
   * Activate, pause or archive, only if the status is still the one the editor saw (no silent overwrite of another
   * person's change). Activation re-runs publish checks and the active-rule limit.
   */
  async setStatus(
    userId: string,
    ruleId: string,
    dto: { status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED'; expectedStatus?: string },
  ) {
    const rule = await this.ruleFor(userId, ruleId);
    if (dto.status === 'ACTIVE') await this.foundation.assertActivatable(userId, ruleId);
    const r = await this.prisma.automationRule.updateMany({
      where: { id: ruleId, ...(dto.expectedStatus ? { status: dto.expectedStatus } : {}) },
      data: { status: dto.status, archivedAt: dto.status === 'ARCHIVED' ? this.clock.now() : null },
    });
    if (!r.count)
      throw new ConflictException({
        code: 'AUTOMATION_STATUS_CONFLICT',
        message: 'Someone else changed this automation. Reload it first.',
      });
    await this.audit.logEvent({
      userId,
      workspaceId: rule.workspaceId,
      action: `automation.${dto.status.toLowerCase()}`,
      resourceType: 'automation_rule',
      resourceId: ruleId,
      previousValues: { status: rule.status },
      newValues: { status: dto.status },
    });
    if (dto.status === 'ARCHIVED')
      await this.prisma.automationSchedule.updateMany({
        where: { ruleId },
        data: { status: 'PAUSED' },
      });
    if (dto.status === 'ACTIVE')
      await this.prisma.automationSchedule.updateMany({
        where: { ruleId, status: 'PAUSED' },
        data: { status: 'ACTIVE' },
      });
    return { id: ruleId, status: dto.status };
  }

  /**
   * Moves a classic rule to Studio (DEC-214): one transaction inserts the Studio version and switches `engine` only if
   * the rule is still LEGACY at the expected version. From then on the classic worker no longer selects it.
   */
  async cutover(userId: string, ruleId: string, dto: { expectedActiveVersion: number }) {
    const rule = await this.ruleFor(userId, ruleId);
    if (rule.engine !== 'LEGACY')
      throw new ConflictException({
        code: 'AUTOMATION_ALREADY_STUDIO',
        message: 'This automation already runs in Studio.',
      });
    const latest = await this.prisma.automationRuleVersion.findFirst({
      where: { ruleId },
      orderBy: { version: 'desc' },
    });
    if (!latest)
      throw new ConflictException({
        code: 'AUTOMATION_NO_VERSION',
        message: 'Nothing has been published yet.',
      });
    const legacy = readLegacyColumns(latest);
    if (!legacy.config)
      throw new BadRequestException({
        code: legacy.error,
        message: 'The classic rule cannot be read.',
      });
    const def = fromLegacyConfig(legacy.config, rule, this.registry);
    const check = validateAgainstRegistry(def, this.registry, {
      mode: 'PUBLISH',
      engine: 'STUDIO_V1',
      availability: await this.foundation.availabilityLookup(userId, rule.workspaceId),
    });
    const refs = await this.foundation.checkWorkspaceReferences(this.prisma, rule.workspaceId, def);
    const issues = [...check.issues.filter((i) => i.severity === 'ERROR'), ...refs];
    if (issues.length) throw definitionInvalid(issues);
    if (rule.activeVersion !== dto.expectedActiveVersion) {
      throw new ConflictException({
        code: 'AUTOMATION_VERSION_CONFLICT',
        message: 'The rule changed. Reload it first.',
      });
    }
    return this.writeVersion(userId, rule.id, dto.expectedActiveVersion, def, {
      status: rule.status,
      expectEngine: 'LEGACY',
      switchEngine: true,
    });
  }

  private async writeVersion(
    userId: string,
    ruleId: string,
    expectedActive: number,
    def: WorkflowDefinition,
    opts: { status: string; expectEngine: 'LEGACY' | 'STUDIO_V1'; switchEngine?: boolean },
  ) {
    const now = this.clock.now();
    const version = await this.prisma.$transaction(async (tx) => {
      const n = expectedActive + 1;
      const switched = await tx.automationRule.updateMany({
        where: { id: ruleId, engine: opts.expectEngine, activeVersion: expectedActive },
        data: {
          activeVersion: n,
          status: opts.status,
          engine: 'STUDIO_V1',
          scopeType: def.scope.type,
          scopeId: def.scope.id,
        },
      });
      if (!switched.count)
        throw new ConflictException({
          code: 'AUTOMATION_VERSION_CONFLICT',
          message: 'The automation changed meanwhile. Reload it first.',
        });
      const v = await tx.automationRuleVersion.create({
        data: {
          ruleId,
          version: n,
          ...legacyColumnsForStudioVersion(),
          createdById: userId,
          definition: json(def),
          schemaVersion: def.schemaVersion,
          definitionHash: definitionHash(def),
          publishedAt: now,
        },
      });
      // Schedules follow the newest version; runs already started keep theirs
      const trigger = def.nodes.find((x) => x.kind === 'TRIGGER');
      await tx.automationSchedule.deleteMany({
        where: { ruleId, NOT: { triggerNodeId: trigger?.id ?? '' } },
      });
      if (trigger?.capability.key === SCHEDULE_TRIGGER) {
        const rule = await tx.automationRule.findUniqueOrThrow({ where: { id: ruleId } });
        const spec = trigger.config.schedule as unknown as ScheduleSpec;
        const tz = String(trigger.config.timezone);
        const next = nextFireAt(spec, tz, now, await this.runtime.calendar(rule.workspaceId));
        await tx.automationSchedule.upsert({
          where: { ruleId_triggerNodeId: { ruleId, triggerNodeId: trigger.id } },
          create: {
            workspaceId: rule.workspaceId,
            ruleId,
            versionId: v.id,
            triggerNodeId: trigger.id,
            spec: json(spec),
            timezone: tz,
            nextFireAt: next,
            status: next ? 'ACTIVE' : 'DONE',
          },
          update: {
            versionId: v.id,
            spec: json(spec),
            timezone: tz,
            nextFireAt: next,
            status: next ? 'ACTIVE' : 'DONE',
            claimedBy: null,
            claimExpiresAt: null,
          },
        });
      } else {
        await tx.automationSchedule.deleteMany({ where: { ruleId } });
      }
      return v;
    });
    return {
      ruleId,
      versionId: version.id,
      version: version.version,
      definitionHash: version.definitionHash,
      engine: 'STUDIO_V1',
    };
  }

  // ---------------------------------------------------------------- manual runs

  async startManual(
    userId: string,
    ruleId: string,
    dto: { taskId?: string; idempotencyKey?: string; note?: string },
  ) {
    const rule = await this.ruleFor(userId, ruleId);
    if (rule.engine !== 'STUDIO_V1' || rule.status !== 'ACTIVE')
      throw new ConflictException({
        code: 'AUTOMATION_NOT_ACTIVE',
        message: 'Publish and activate this automation first.',
      });
    const version = await this.prisma.automationRuleVersion.findFirstOrThrow({
      where: { ruleId, version: rule.activeVersion },
    });
    const def = parseDefinition(version.definition).definition as WorkflowDefinition;
    const trigger = def.nodes.find((n) => n.kind === 'TRIGGER');
    if (trigger?.capability.key !== MANUAL_TRIGGER)
      throw new BadRequestException({
        code: 'AUTOMATION_NOT_MANUAL',
        message: 'This automation does not run on demand.',
      });
    let task = null;
    if (dto.taskId) {
      task = await this.prisma.task.findFirst({
        where: { id: dto.taskId, workspaceId: rule.workspaceId, deletedAt: null },
      });
      if (!task)
        throw new NotFoundException({
          code: 'TASK_NOT_FOUND',
          message: 'Task not found in this workspace.',
        });
      await this.authz.assertPermission(userId, PermissionKey.TASK_READ, {
        workspaceId: rule.workspaceId,
      });
    }
    const key = dto.idempotencyKey || randomBytes(12).toString('hex');
    const now = this.clock.now();
    const source = `manual:${ruleId}:${userId}:${key}`;
    const { run, created } = await this.runtime.startRun({
      workspaceId: rule.workspaceId,
      ruleId,
      versionId: version.id,
      triggerKind: 'MANUAL',
      executionKey: executionKey(version.id, source),
      // The person who starts a manual run is its actor
      principalId: userId,
      envelope: {
        ...this.runtime.syntheticEnvelope(
          rule.workspaceId,
          'automation.manual',
          source,
          task ? { type: 'task', id: task.id } : null,
          now,
        ),
        actorId: userId,
      },
      trigger: {
        ...this.runtime.taskVariables(task),
        'actor.id': userId,
        'input.note': dto.note ?? null,
      },
    });
    return { runId: run.id, created, status: run.status };
  }

  // ---------------------------------------------------------------- webhooks

  /** Creates or rotates the endpoint secret. The secret is shown once; only its sealed form is stored. */
  async issueWebhookEndpoint(userId: string, ruleId: string) {
    const rule = await this.ruleFor(userId, ruleId);
    const secret = randomBytes(32).toString('base64url');
    const existing = await this.prisma.automationWebhookEndpoint.findUnique({ where: { ruleId } });
    const id =
      existing?.id ??
      (
        await this.prisma.automationWebhookEndpoint.create({
          data: {
            workspaceId: rule.workspaceId,
            ruleId,
            secretSealed: 'pending',
            createdById: userId,
          },
        })
      ).id;
    await this.prisma.automationWebhookEndpoint.update({
      where: { id },
      data: {
        secretSealed: this.secrets.seal(secret, `automation-webhook:${id}`),
        status: 'ACTIVE',
        rotatedAt: existing ? this.clock.now() : null,
      },
    });
    return {
      endpointId: id,
      path: `/api/v1/automations/webhooks/${id}`,
      secret,
      signing:
        'x-intellix-signature: v1=<hex HMAC-SHA256(secret, `${x-intellix-timestamp}.${raw body}`)>; x-intellix-delivery: unique id',
    };
  }

  static sign(secret: string, timestamp: string, rawBody: string): string {
    return `v1=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`;
  }

  /** Verifies authenticity, freshness and replay, validates the payload, then starts one run per delivery. */
  async receiveWebhook(
    endpointId: string,
    headers: Record<string, string | undefined>,
    rawBody: string | null,
  ) {
    const deny = () =>
      new UnauthorizedException({
        code: 'WEBHOOK_SIGNATURE_INVALID',
        message: 'Signature check failed.',
      });
    if (rawBody === null || rawBody === undefined) throw deny();
    if (Buffer.byteLength(rawBody) > WEBHOOK_MAX_BYTES)
      throw new BadRequestException({ code: 'WEBHOOK_TOO_LARGE', message: 'Payload too large.' });
    const endpoint = await this.prisma.automationWebhookEndpoint.findUnique({
      where: { id: endpointId },
    });
    if (!endpoint || endpoint.status !== 'ACTIVE') throw deny();
    const ts = headers['x-intellix-timestamp'] || '';
    const sig = headers['x-intellix-signature'] || '';
    const delivery = (headers['x-intellix-delivery'] || '').slice(0, 128);
    const skew = Math.abs(this.clock.now().getTime() / 1000 - Number(ts));
    if (!/^\d{9,11}$/.test(ts) || !(skew <= WEBHOOK_TOLERANCE_SECONDS) || !delivery) throw deny();
    const secret = this.secrets.open(endpoint.secretSealed, `automation-webhook:${endpoint.id}`);
    const expected = Buffer.from(AutomationStudioService.sign(secret, ts, rawBody));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw deny();

    const rule = await this.prisma.automationRule.findUnique({ where: { id: endpoint.ruleId } });
    if (!rule || rule.status !== 'ACTIVE' || rule.engine !== 'STUDIO_V1')
      throw new ConflictException({
        code: 'AUTOMATION_NOT_ACTIVE',
        message: 'The automation is not active.',
      });
    const version = await this.prisma.automationRuleVersion.findFirstOrThrow({
      where: { ruleId: rule.id, version: rule.activeVersion },
    });
    const def = parseDefinition(version.definition).definition as WorkflowDefinition;
    const trigger = def.nodes.find((n) => n.kind === 'TRIGGER');
    if (trigger?.capability.key !== WEBHOOK_TRIGGER)
      throw new ConflictException({
        code: 'AUTOMATION_NOT_WEBHOOK',
        message: 'This automation does not take webhooks.',
      });

    let body: JsonValue;
    try {
      body = JSON.parse(rawBody) as JsonValue;
    } catch {
      throw new BadRequestException({
        code: 'WEBHOOK_PAYLOAD_INVALID',
        message: 'The body must be JSON.',
      });
    }
    if (!isObj(body))
      throw new BadRequestException({
        code: 'WEBHOOK_PAYLOAD_INVALID',
        message: 'The body must be a JSON object.',
      });
    const payload = this.validatePayload(trigger.config.payloadSchema, body);

    const seen = await this.prisma.automationWebhookDelivery.createMany({
      data: [{ endpointId, deliveryId: delivery }],
      skipDuplicates: true,
    });
    const source = `webhook:${endpointId}:${delivery}`;
    const { run, created } = await this.runtime.startRun({
      workspaceId: rule.workspaceId,
      ruleId: rule.id,
      versionId: version.id,
      triggerKind: 'WEBHOOK',
      executionKey: executionKey(version.id, source),
      principalId: version.createdById,
      envelope: this.runtime.syntheticEnvelope(
        rule.workspaceId,
        'automation.webhook',
        source,
        null,
        this.clock.now(),
      ),
      trigger: {
        'webhook.deliveryId': delivery,
        ...Object.fromEntries(Object.entries(payload).map(([k, v]) => [`payload.${k}`, v])),
      },
    });
    if (seen.count)
      await this.prisma.automationWebhookDelivery.updateMany({
        where: { endpointId, deliveryId: delivery },
        data: { runId: run.id },
      });
    return { accepted: true, duplicate: !created, runId: run.id };
  }

  private validatePayload(schema: JsonValue | undefined, body: JsonObject): JsonObject {
    const fields = Array.isArray(schema) ? schema.filter(isObj) : [];
    const out: JsonObject = {};
    const problems: Array<{ field: string; message: string; code: string }> = [];
    for (const f of fields) {
      const name = String(f.name);
      const v = body[name];
      if (v === undefined || v === null) {
        if (f.required)
          problems.push({ field: name, message: 'Required.', code: 'WEBHOOK_FIELD_REQUIRED' });
        continue;
      }
      const ok =
        f.type === 'string'
          ? typeof v === 'string' && v.length <= 2000
          : f.type === 'number'
            ? typeof v === 'number' && Number.isFinite(v)
            : f.type === 'integer'
              ? typeof v === 'number' && Number.isInteger(v)
              : f.type === 'boolean'
                ? typeof v === 'boolean'
                : f.type === 'datetime'
                  ? typeof v === 'string' && !Number.isNaN(Date.parse(v))
                  : f.type === 'uuid'
                    ? typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)
                    : false;
      if (!ok)
        problems.push({
          field: name,
          message: `Must be ${String(f.type)}.`,
          code: 'WEBHOOK_FIELD_TYPE',
        });
      else out[name] = v;
    }
    if (problems.length)
      throw new BadRequestException({
        code: 'WEBHOOK_PAYLOAD_INVALID',
        message: problems[0].message,
        fieldIssues: problems,
      });
    return out;
  }
}
