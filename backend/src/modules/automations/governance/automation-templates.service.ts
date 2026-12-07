import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AutomationTemplate, Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { PlatformActor, PlatformAuditService } from '../../saas/core/platform-audit.service';
import { AutomationFoundationService } from '../foundation/automation-foundation.service';
import { AutomationCapabilityRegistry } from '../foundation/capability-registry';
import { JsonValue, parseDefinition, WorkflowDefinition } from '../foundation/workflow-definition';
import { AutomationStudioService } from '../runtime/automation-studio.service';
import { AutomationGovernanceService } from './automation-governance.service';
import { capabilityRefusal } from './controls';
import {
  BUILT_IN_TEMPLATES,
  instantiateTemplate,
  TemplatePlaceholder,
  templateFromDefinition,
} from './templates';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const KEY_RE = /^[a-z][a-z0-9_.-]{1,79}$/;
const CATEGORY_RE = /^[a-z][a-z0-9_]{1,39}$/;

/** Automation templates (Part 7, DEC-251): discovery, saving a workflow as a template, cloning to a private draft. */
@Injectable()
export class AutomationTemplatesService {
  private builtInsReady = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly registry: AutomationCapabilityRegistry,
    private readonly foundation: AutomationFoundationService,
    private readonly studio: AutomationStudioService,
    private readonly governance: AutomationGovernanceService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  /** Built-in templates exist once per database. A Super Admin's later edit or archive is never overwritten. */
  async ensureBuiltIns(): Promise<void> {
    if (this.builtInsReady) return;
    await this.prisma.automationTemplate.createMany({
      data: BUILT_IN_TEMPLATES.map((t) => ({
        scope: 'GLOBAL',
        key: t.key,
        name: t.name,
        description: t.description,
        category: t.category,
        definition: json(t.definition),
        placeholders: json([]),
        requiredModules: t.requiredModules,
        builtIn: true,
      })),
      skipDuplicates: true,
    });
    this.builtInsReady = true;
  }

  /** Lets tests that empty the table restore the built-ins. */
  resetBuiltInCache() {
    this.builtInsReady = false;
  }

  // ---------------------------------------------------------------- workspace

  async list(userId: string, workspaceId: string, q: { category?: string; search?: string } = {}) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, { workspaceId });
    await this.ensureBuiltIns();
    const eff = await this.governance.effective(workspaceId);
    const rows = await this.prisma.automationTemplate.findMany({
      where: {
        status: 'PUBLISHED',
        OR: [
          ...(eff.templatesEnabled ? [{ scope: 'GLOBAL' }] : []),
          { scope: 'WORKSPACE', workspaceId },
        ],
        ...(q.category ? { category: q.category } : {}),
        ...(q.search
          ? {
              OR: [
                { name: { contains: q.search, mode: 'insensitive' as const } },
                { description: { contains: q.search, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      },
      orderBy: [{ scope: 'asc' }, { category: 'asc' }, { name: 'asc' }],
      take: 200,
    });
    const ent = await this.entitlements.forWorkspace(workspaceId);
    const out = rows.map((t) => this.summary(t, this.availability(t, eff, ent)));
    return {
      templates: out,
      categories: [...new Set(out.map((t) => t.category))].sort(),
      globalTemplatesEnabled: eff.templatesEnabled,
    };
  }

  async get(userId: string, workspaceId: string, templateId: string) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, { workspaceId });
    const t = await this.visible(workspaceId, templateId);
    const [eff, ent] = await Promise.all([
      this.governance.effective(workspaceId),
      this.entitlements.forWorkspace(workspaceId),
    ]);
    return { ...this.summary(t, this.availability(t, eff, ent)), definition: t.definition };
  }

  private async visible(workspaceId: string, templateId: string) {
    await this.ensureBuiltIns();
    const t = await this.prisma.automationTemplate.findUnique({ where: { id: templateId } });
    const eff = await this.governance.effective(workspaceId);
    const ok =
      t &&
      t.status === 'PUBLISHED' &&
      ((t.scope === 'GLOBAL' && eff.templatesEnabled) ||
        (t.scope === 'WORKSPACE' && t.workspaceId === workspaceId));
    if (!ok)
      throw new NotFoundException({
        code: 'AUTOMATION_TEMPLATE_NOT_FOUND',
        message: 'Template not found.',
      });
    return t as AutomationTemplate;
  }

  private summary(t: AutomationTemplate, availability: { available: boolean; reasons: string[] }) {
    const def = parseDefinition(t.definition).definition;
    return {
      id: t.id,
      key: t.key,
      scope: t.scope,
      name: t.name,
      description: t.description,
      category: t.category,
      version: t.version,
      builtIn: t.builtIn,
      placeholders: t.placeholders as unknown as TemplatePlaceholder[],
      requiredModules: t.requiredModules,
      steps: def?.nodes.length ?? 0,
      capabilities: def ? [...new Set(def.nodes.map((n) => n.capability.key))] : [],
      updatedAt: t.updatedAt,
      ...availability,
    };
  }

  /** Whether the destination could use every step now (registry, plan, policy). Rechecked on clone and publish. */
  private availability(
    t: AutomationTemplate,
    eff: Awaited<ReturnType<AutomationGovernanceService['effective']>>,
    ent: Awaited<ReturnType<EntitlementsService['forWorkspace']>> | null,
  ) {
    const reasons = new Set<string>();
    const def = parseDefinition(t.definition).definition;
    if (!def) reasons.add('DEFINITION_UNREADABLE');
    const has = (m: string) => !ent || ent.modules.has(m) || ent.modules.has(m.toLowerCase());
    for (const m of t.requiredModules) if (!has(m)) reasons.add('MODULE_NOT_ENTITLED');
    for (const n of def?.nodes ?? []) {
      const d = this.registry.get(n.capability.key, n.capability.version);
      if (!d) {
        reasons.add('CAPABILITY_VERSION_UNKNOWN');
        continue;
      }
      for (const r of this.registry.staticUnavailability(d)) reasons.add(r);
      if (d.requires.module && !has(d.requires.module)) reasons.add('MODULE_NOT_ENTITLED');
      const refusal = capabilityRefusal(eff, { key: d.key });
      if (refusal) reasons.add(refusal);
    }
    return { available: reasons.size === 0, reasons: [...reasons].sort() };
  }

  /**
   * Clones a template into a private draft of this workspace. Placeholders are filled from `values`; every id is
   * checked against this workspace before anything is created. Unfilled optional placeholders stay empty; the draft's
   * own validation lists what is still missing, and publish validates again.
   */
  async clone(
    userId: string,
    workspaceId: string,
    templateId: string,
    dto: { name?: string; values?: Record<string, JsonValue> },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_MANAGE, { workspaceId });
    await this.governance.assertCanBuild(userId, workspaceId);
    const t = await this.visible(workspaceId, templateId);
    const shape = {
      definition: parseDefinition(t.definition).definition as WorkflowDefinition,
      placeholders: t.placeholders as unknown as TemplatePlaceholder[],
    };
    if (!shape.definition)
      throw new ConflictException({
        code: 'DEFINITION_UNREADABLE',
        message: 'This template cannot be read.',
      });
    const filled = instantiateTemplate(shape, dto.values ?? {});
    if (filled.invalid.length)
      throw new BadRequestException({
        code: 'TEMPLATE_VALUES_INVALID',
        message: 'Some template values are not valid.',
        fields: filled.invalid,
      });
    const v = await this.foundation.validateForWorkspace(
      userId,
      workspaceId,
      filled.definition,
      'CONFIGURE',
      'STUDIO_V1',
    );
    const foreign = v.issues.filter((i) => i.code === 'REFERENCE_NOT_IN_WORKSPACE');
    if (foreign.length)
      throw new BadRequestException({
        code: 'REFERENCE_NOT_IN_WORKSPACE',
        message: 'Template values must name things in this workspace.',
        issues: foreign,
      });
    const unknown = v.issues.filter((i) =>
      ['CAPABILITY_UNKNOWN', 'CAPABILITY_VERSION_UNKNOWN'].includes(i.code),
    );
    if (unknown.length)
      throw new ConflictException({
        code: 'TEMPLATE_CAPABILITY_UNAVAILABLE',
        message: 'This template uses steps this server does not offer.',
        issues: unknown,
      });
    const name = (dto.name?.trim() || t.name).slice(0, 200);
    const created = await this.studio.createStudioRule(userId, workspaceId, {
      name,
      description: t.description ?? undefined,
    });
    const saved = await this.studio.saveDraft(userId, created.ruleId, {
      definition: filled.definition as unknown as Record<string, unknown>,
      expectedRevision: created.draft?.revision ?? 0,
    });
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.template_cloned',
      resourceType: 'automation_rule',
      resourceId: created.ruleId,
      metadata: {
        templateId: t.id,
        templateKey: t.key,
        templateVersion: t.version,
        scope: t.scope,
        unresolved: filled.unresolved,
      },
    });
    return { ruleId: created.ruleId, unresolved: filled.unresolved, issues: saved.issues };
  }

  /** Saves a workflow of this workspace as a workspace template (ids become placeholders; secrets are dropped). */
  async saveFromRule(
    userId: string,
    ruleId: string,
    dto: { name: string; description?: string; category: string; key?: string },
  ) {
    const rule = await this.prisma.automationRule.findUnique({ where: { id: ruleId } });
    if (!rule || rule.status === 'ARCHIVED')
      throw new NotFoundException({
        code: 'AUTOMATION_NOT_FOUND',
        message: 'Automation rule not found.',
      });
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_MANAGE, {
      workspaceId: rule.workspaceId,
    });
    if (!CATEGORY_RE.test(dto.category))
      throw new BadRequestException({
        code: 'TEMPLATE_CATEGORY_INVALID',
        message: 'Use a short lowercase category.',
      });
    const version = rule.activeVersion
      ? await this.prisma.automationRuleVersion.findFirst({
          where: { ruleId, version: rule.activeVersion },
        })
      : null;
    const def = parseDefinition(version?.definition ?? rule.draftDefinition).definition;
    if (!def)
      throw new ConflictException({
        code: 'DEFINITION_UNREADABLE',
        message: 'This automation has no readable workflow.',
      });
    const shape = templateFromDefinition(def, (n) =>
      this.registry.get(n.capability.key, n.capability.version),
    );
    const key = dto.key ?? `ws.${ruleId.slice(0, 8)}.${Date.now().toString(36)}`;
    if (!KEY_RE.test(key))
      throw new BadRequestException({
        code: 'TEMPLATE_KEY_INVALID',
        message: 'Use a short lowercase key.',
      });
    try {
      const t = await this.prisma.automationTemplate.create({
        data: {
          scope: 'WORKSPACE',
          workspaceId: rule.workspaceId,
          key,
          name: dto.name.trim().slice(0, 200),
          description: dto.description ?? null,
          category: dto.category,
          definition: json(shape.definition),
          placeholders: json(shape.placeholders),
          requiredModules: [],
          sourceRuleId: ruleId,
          createdById: userId,
        },
      });
      await this.audit.logEvent({
        userId,
        workspaceId: rule.workspaceId,
        action: 'automation.template_saved',
        resourceType: 'automation_template',
        resourceId: t.id,
        metadata: { ruleId, placeholders: shape.placeholders.length, stripped: shape.stripped },
      });
      return { ...this.summary(t, { available: true, reasons: [] }), stripped: shape.stripped };
    } catch (e) {
      if ((e as Prisma.PrismaClientKnownRequestError).code === 'P2002')
        throw new ConflictException({
          code: 'TEMPLATE_KEY_TAKEN',
          message: 'A template with this key exists.',
        });
      throw e;
    }
  }

  async archiveWorkspaceTemplate(userId: string, workspaceId: string, templateId: string) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_MANAGE, { workspaceId });
    const t = await this.prisma.automationTemplate.findUnique({ where: { id: templateId } });
    if (!t || t.scope !== 'WORKSPACE' || t.workspaceId !== workspaceId)
      throw new NotFoundException({
        code: 'AUTOMATION_TEMPLATE_NOT_FOUND',
        message: 'Template not found.',
      });
    await this.prisma.automationTemplate.update({
      where: { id: t.id },
      data: { status: 'ARCHIVED' },
    });
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'automation.template_archived',
      resourceType: 'automation_template',
      resourceId: t.id,
      previousValues: { status: t.status },
      newValues: { status: 'ARCHIVED' },
    });
    return { id: t.id, status: 'ARCHIVED' };
  }

  // ---------------------------------------------------------------- platform (global templates)

  async listGlobal() {
    await this.ensureBuiltIns();
    const rows = await this.prisma.automationTemplate.findMany({
      where: { scope: 'GLOBAL' },
      orderBy: [{ status: 'asc' }, { category: 'asc' }, { name: 'asc' }],
    });
    return rows.map((t) => ({
      ...this.summary(t, { available: true, reasons: [] }),
      status: t.status,
      definition: t.definition,
    }));
  }

  async upsertGlobal(
    actor: PlatformActor & { userId: string },
    templateId: string | null,
    dto: {
      key?: string;
      name: string;
      description?: string;
      category: string;
      definition: Record<string, unknown>;
      requiredModules?: string[];
      status?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
      expectedVersion?: number;
    },
  ) {
    if (!CATEGORY_RE.test(dto.category))
      throw new BadRequestException({
        code: 'TEMPLATE_CATEGORY_INVALID',
        message: 'Use a short lowercase category.',
      });
    const parsed = parseDefinition(dto.definition);
    if (!parsed.definition)
      throw new BadRequestException({
        code: 'DEFINITION_INVALID',
        message: 'The workflow is not valid.',
        issues: parsed.issues,
      });
    for (const n of parsed.definition.nodes)
      if (!this.registry.get(n.capability.key, n.capability.version))
        throw new BadRequestException({
          code: 'CAPABILITY_VERSION_UNKNOWN',
          message: `${n.capability.key}@${n.capability.version} is not registered.`,
        });
    // Global templates are sanitized like workspace ones: no ids from any one workspace
    const shape = templateFromDefinition(parsed.definition, (n) =>
      this.registry.get(n.capability.key, n.capability.version),
    );
    const data = {
      name: dto.name.trim().slice(0, 200),
      description: dto.description ?? null,
      category: dto.category,
      definition: json(shape.definition),
      placeholders: json(shape.placeholders),
      requiredModules: dto.requiredModules ?? [],
      status: dto.status ?? 'PUBLISHED',
    };
    let before: AutomationTemplate | null = null;
    let after: AutomationTemplate;
    if (templateId) {
      before = await this.prisma.automationTemplate.findUnique({ where: { id: templateId } });
      if (!before || before.scope !== 'GLOBAL')
        throw new NotFoundException({
          code: 'AUTOMATION_TEMPLATE_NOT_FOUND',
          message: 'Template not found.',
        });
      const r = await this.prisma.automationTemplate.updateMany({
        where: { id: templateId, version: dto.expectedVersion ?? before.version },
        data: { ...data, version: { increment: 1 } },
      });
      if (!r.count)
        throw new ConflictException({
          code: 'TEMPLATE_CONFLICT',
          message: 'Someone else changed this template. Reload it.',
        });
      after = await this.prisma.automationTemplate.findUniqueOrThrow({ where: { id: templateId } });
    } else {
      const key = dto.key ?? '';
      if (!KEY_RE.test(key) || key.startsWith('builtin.'))
        throw new BadRequestException({
          code: 'TEMPLATE_KEY_INVALID',
          message: 'Use a short lowercase key (not builtin.*).',
        });
      try {
        after = await this.prisma.automationTemplate.create({
          data: { ...data, scope: 'GLOBAL', key, createdById: actor.userId },
        });
      } catch (e) {
        if ((e as Prisma.PrismaClientKnownRequestError).code === 'P2002')
          throw new ConflictException({
            code: 'TEMPLATE_KEY_TAKEN',
            message: 'A template with this key exists.',
          });
        throw e;
      }
    }
    await this.platformAudit.log(actor, {
      action: templateId
        ? 'automation.global_template_updated'
        : 'automation.global_template_created',
      targetType: 'automation_template',
      targetId: after.id,
      previous: before
        ? { name: before.name, status: before.status, version: before.version }
        : null,
      updated: {
        name: after.name,
        status: after.status,
        version: after.version,
        stripped: shape.stripped,
      },
    });
    return {
      ...this.summary(after, { available: true, reasons: [] }),
      status: after.status,
      stripped: shape.stripped,
    };
  }
}
