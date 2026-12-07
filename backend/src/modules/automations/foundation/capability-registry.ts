import { createHash } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { CAPABILITY_KEY_PATTERN, JsonObject, WorkflowNodeKind } from './workflow-definition';

/**
 * Registry of what Automation Studio can trigger on, test and do. Each module registers the capabilities it owns
 * (from its own provider's `onModuleInit`), so the builders, the validator and the worker all read one list.
 *
 * The registry is in-memory and rebuilt at boot from code: a capability exists exactly when the code that owns it is
 * deployed. Published workflows store `{ key, version }`; a version that is no longer registered after a rollback
 * is reported as `CAPABILITY_VERSION_UNKNOWN` and never executed.
 */
export const AUTOMATION_REGISTRY_CONTRACT_VERSION = 1 as const;

export const FIELD_TYPES = [
  'string',
  'text',
  'integer',
  'number',
  'boolean',
  'datetime',
  'uuid',
  'enum',
  'string[]',
  'uuid[]',
  'enum[]',
  'object',
  'object[]',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Entities a picker can offer for an id field. The server still checks every id against the workspace. */
export type FieldEntity =
  'user' | 'department' | 'project' | 'task_status' | 'notification_event' | 'task_list' | 'report';

export interface FieldSpec {
  name: string;
  type: FieldType;
  label: string;
  required?: boolean;
  enum?: readonly string[];
  entity?: FieldEntity;
  /** Whether `{{...}}` references may be used. Only string-like fields can hold them. */
  allowVariables?: boolean;
  maxLength?: number;
  description?: string;
}

export type CapabilityBilling =
  /** No charge and no usage counted for this step. */
  | { mode: 'NONE' }
  /** Counted only through the workflow-level `automation_runs` meter (plan limit), never charged per step. */
  | { mode: 'RUN_METER'; meterKey: 'automation_runs' }
  /** Each use is chargeable. Needs a registered, verified chargeability policy before it can run. */
  | { mode: 'PER_USE'; meterKey: string; chargeabilityPolicyRef: string | null }
  /** Charged by the owning service's own established ledger (e.g. AI credits), never by the wallet runtime. */
  | { mode: 'SERVICE_METERED'; meterKey: string; owner: string };

export type CapabilityImplementation =
  | { state: 'IMPLEMENTED'; executor: 'LEGACY_RULE_ENGINE' | 'STUDIO_WORKER' }
  | { state: 'NOT_IMPLEMENTED'; reason: string };

export interface CapabilityRequirements {
  /** The rule's principal must hold all of these; builders only show capabilities the viewer could use. */
  permissions: readonly string[];
  /** Entitlement module key (`saas/core/catalog.ts`). */
  module?: string;
  /** Entitlement feature keys. */
  features?: readonly string[];
  /** Integration key whose availability resolver must report connected. */
  integration?: string;
}

export interface CapabilityDescriptor {
  kind: WorkflowNodeKind;
  key: string;
  version: number;
  title: string;
  description: string;
  /** Module that owns the behaviour and answers for it. */
  ownerModule: string;
  inputs: readonly FieldSpec[];
  /** Triggers: variables they provide. Conditions/actions: outputs later nodes may reference. */
  outputs: readonly FieldSpec[];
  /** Domain event types a trigger listens to. */
  sourceEvents?: readonly string[];
  /** For actions that address people: the resolver that turns configuration into recipients. */
  recipients?: { resolverKey: string; description: string };
  requires: CapabilityRequirements;
  billing: CapabilityBilling;
  implementation: CapabilityImplementation;
  /** The type name the pre-Studio rule engine stores for the same behaviour. */
  legacyType?: string;
  /** Exits besides `next` (e.g. `timeout`, `fallback`, `approved`). Conditions always use true/false. */
  ports?: readonly string[];
  /** Output names that are only known per rule (e.g. webhook `payload.<field>`): any name with these prefixes. */
  dynamicOutputPrefixes?: readonly string[];
  /** Extra checks on configuration beyond field types. Never serialized to clients. */
  validateConfig?: (config: JsonObject) => Array<{ path: string; message: string; code?: string }>;
}

/** A billing contract that says who quotes, who commits a charge and what a receipt means for one meter. */
export interface ChargeabilityPolicy {
  ref: string;
  meterKey: string;
  /** Only a policy verified against the approved wallet contract can make a paid capability available. */
  verified: boolean;
  quoteOwner: string;
  chargeOwner: string;
  receiptMeaning: string;
}

export type IntegrationAvailabilityResolver = (workspaceId: string) => Promise<boolean>;

/** Reasons a capability cannot be used. Stable codes: clients translate them. */
export type UnavailableReason =
  | 'NOT_IMPLEMENTED'
  | 'BILLING_CONTRACT_MISSING'
  | 'INTEGRATION_RESOLVER_MISSING'
  | 'INTEGRATION_NOT_CONNECTED'
  | 'MODULE_NOT_ENTITLED'
  | 'FEATURE_NOT_ENTITLED'
  | 'WORKSPACE_READ_ONLY'
  | 'ENGINE_NOT_ACTIVE';

export type SerializableCapability = Omit<CapabilityDescriptor, 'validateConfig'>;

export const capabilityId = (key: string, version: number) => `${key}@${version}`;

@Injectable()
export class AutomationCapabilityRegistry {
  private readonly logger = new Logger(AutomationCapabilityRegistry.name);
  private readonly byId = new Map<string, CapabilityDescriptor>();
  private readonly policies = new Map<string, ChargeabilityPolicy>();
  private readonly integrations = new Map<string, IntegrationAvailabilityResolver>();
  private readonly policyRefs = new Set<string>();

  register(descriptor: CapabilityDescriptor): void {
    const problems = describeProblems(descriptor);
    if (problems.length) {
      throw new Error(
        `Invalid automation capability ${descriptor.key}@${descriptor.version}: ${problems.join('; ')}`,
      );
    }
    const id = capabilityId(descriptor.key, descriptor.version);
    const existing = this.byId.get(id);
    if (existing) {
      throw new Error(
        `Automation capability ${id} is already registered by ${existing.ownerModule}; register a new version instead.`,
      );
    }
    if (descriptor.legacyType) {
      const clash = this.list().find(
        (d) =>
          d.kind === descriptor.kind &&
          d.legacyType === descriptor.legacyType &&
          d.key !== descriptor.key,
      );
      if (clash)
        throw new Error(`Legacy type ${descriptor.legacyType} already maps to ${clash.key}.`);
    }
    this.byId.set(id, Object.freeze({ ...descriptor }));
  }

  registerMany(descriptors: readonly CapabilityDescriptor[]): void {
    for (const d of descriptors) this.register(d);
  }

  registerChargeabilityPolicy(policy: ChargeabilityPolicy): void {
    if (this.policies.has(policy.ref))
      throw new Error(`Chargeability policy ${policy.ref} is already registered.`);
    this.policies.set(policy.ref, Object.freeze({ ...policy }));
  }

  registerIntegrationResolver(
    integrationKey: string,
    resolver: IntegrationAvailabilityResolver,
  ): void {
    if (this.integrations.has(integrationKey)) {
      throw new Error(`Integration resolver ${integrationKey} is already registered.`);
    }
    this.integrations.set(integrationKey, resolver);
  }

  /** Named workflow policies (quiet hours, spend caps...) that definitions may reference. */
  registerPolicyRef(ref: string): void {
    if (!CAPABILITY_KEY_PATTERN.test(ref)) throw new Error(`Invalid policy reference ${ref}.`);
    this.policyRefs.add(ref);
  }

  hasPolicyRef(ref: string): boolean {
    return this.policyRefs.has(ref);
  }

  get(key: string, version: number): CapabilityDescriptor | undefined {
    return this.byId.get(capabilityId(key, version));
  }

  versions(key: string): number[] {
    return this.list()
      .filter((d) => d.key === key)
      .map((d) => d.version)
      .sort((a, b) => a - b);
  }

  latest(key: string): CapabilityDescriptor | undefined {
    const v = this.versions(key);
    return v.length ? this.get(key, v[v.length - 1]) : undefined;
  }

  byLegacyType(kind: WorkflowNodeKind, legacyType: string): CapabilityDescriptor | undefined {
    const matches = this.list().filter((d) => d.kind === kind && d.legacyType === legacyType);
    return matches.sort((a, b) => b.version - a.version)[0];
  }

  list(): CapabilityDescriptor[] {
    return [...this.byId.values()].sort((a, b) =>
      a.kind === b.kind
        ? a.key === b.key
          ? a.version - b.version
          : a.key.localeCompare(b.key)
        : a.kind.localeCompare(b.kind),
    );
  }

  /** Changes whenever a capability is added or removed: clients cache descriptors against it. */
  revision(): string {
    const ids = this.list().map(
      (d) => `${capabilityId(d.key, d.version)}:${d.implementation.state}`,
    );
    const pol = [...this.policies.values()].map((p) => `${p.ref}:${p.verified}`).sort();
    return createHash('sha256')
      .update([...ids, '|', ...pol].join('\n'))
      .digest('hex')
      .slice(0, 16);
  }

  /** Reasons that do not depend on the workspace or the person. */
  staticUnavailability(d: CapabilityDescriptor): UnavailableReason[] {
    const reasons: UnavailableReason[] = [];
    if (d.implementation.state !== 'IMPLEMENTED') reasons.push('NOT_IMPLEMENTED');
    if (d.billing.mode === 'PER_USE') {
      const policy = d.billing.chargeabilityPolicyRef
        ? this.policies.get(d.billing.chargeabilityPolicyRef)
        : undefined;
      if (!policy || !policy.verified || policy.meterKey !== d.billing.meterKey)
        reasons.push('BILLING_CONTRACT_MISSING');
    }
    if (d.requires.integration && !this.integrations.has(d.requires.integration)) {
      reasons.push('INTEGRATION_RESOLVER_MISSING');
    }
    return reasons;
  }

  async integrationConnected(integrationKey: string, workspaceId: string): Promise<boolean | null> {
    const resolver = this.integrations.get(integrationKey);
    if (!resolver) return null;
    try {
      return await resolver(workspaceId);
    } catch (err) {
      this.logger.warn(`Integration resolver ${integrationKey} failed: ${(err as Error).message}`);
      return false;
    }
  }
}

export function serializeCapability(d: CapabilityDescriptor): SerializableCapability {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { validateConfig: _omit, ...rest } = d;
  return rest;
}

function describeProblems(d: CapabilityDescriptor): string[] {
  const out: string[] = [];
  if (!CAPABILITY_KEY_PATTERN.test(d.key)) out.push('key must be a dotted lower-case name');
  if (!Number.isInteger(d.version) || d.version < 1)
    out.push('version must be a whole number from 1');
  if (!d.ownerModule) out.push('ownerModule is required');
  if (!d.title) out.push('title is required');
  if (!Array.isArray(d.requires?.permissions)) out.push('requires.permissions must be a list');
  if (d.kind === 'TRIGGER' && !d.sourceEvents?.length) out.push('triggers need sourceEvents');
  if (d.billing.mode === 'PER_USE' && !d.billing.meterKey)
    out.push('paid capabilities need a meterKey');
  const names = new Set<string>();
  for (const f of d.inputs) {
    if (names.has(f.name)) out.push(`input ${f.name} is declared twice`);
    names.add(f.name);
    if (!FIELD_TYPES.includes(f.type)) out.push(`input ${f.name} has unknown type ${f.type}`);
    if ((f.type === 'enum' || f.type === 'enum[]') && !f.enum?.length)
      out.push(`input ${f.name} needs enum values`);
    if (f.allowVariables && !['string', 'text'].includes(f.type))
      out.push(`input ${f.name} cannot hold variables`);
  }
  return out;
}
