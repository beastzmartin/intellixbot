import {z} from 'zod';

/**
 * Automation Studio capability contract (backend `GET /workspaces/:id/automations/capabilities`,
 * `AutomationFoundationService.describeCapabilities`). The server has already removed capabilities this person
 * may not use; UNAVAILABLE entries stay visible with stable reason codes.
 */
export const CapabilityUnavailableReasonEnum = z.enum([
  'NOT_IMPLEMENTED',
  'BILLING_CONTRACT_MISSING',
  'INTEGRATION_RESOLVER_MISSING',
  'INTEGRATION_NOT_CONNECTED',
  'MODULE_NOT_ENTITLED',
  'FEATURE_NOT_ENTITLED',
  'WORKSPACE_READ_ONLY',
  'ENGINE_NOT_ACTIVE',
]);
export type CapabilityUnavailableReason = z.infer<typeof CapabilityUnavailableReasonEnum>;

export const CapabilityFieldSchema = z.object({
  name: z.string(),
  type: z.string(),
  label: z.string(),
  required: z.boolean().optional(),
  enum: z.array(z.string()).optional(),
  entity: z.string().optional(),
  allowVariables: z.boolean().optional(),
  maxLength: z.number().optional(),
  description: z.string().optional(),
});
export type CapabilityField = z.infer<typeof CapabilityFieldSchema>;

export const CapabilitySchema = z.object({
  id: z.string(),
  kind: z.enum(['TRIGGER', 'CONDITION', 'ACTION']),
  key: z.string(),
  version: z.number().int().positive(),
  title: z.string(),
  description: z.string(),
  ownerModule: z.string(),
  inputs: z.array(CapabilityFieldSchema),
  outputs: z.array(CapabilityFieldSchema),
  sourceEvents: z.array(z.string()).optional(),
  recipients: z.object({resolverKey: z.string(), description: z.string()}).optional(),
  requires: z.object({
    permissions: z.array(z.string()),
    module: z.string().optional(),
    features: z.array(z.string()).optional(),
    integration: z.string().optional(),
  }),
  billing: z.object({
    mode: z.enum(['NONE', 'RUN_METER', 'PER_USE', 'SERVICE_METERED']),
    meterKey: z.string().optional(),
    chargeabilityPolicyRef: z.string().nullable().optional(),
    owner: z.string().optional(),
  }),
  implementation: z.object({state: z.enum(['IMPLEMENTED', 'NOT_IMPLEMENTED'])}).passthrough(),
  legacyType: z.string().optional(),
  availability: z.object({
    state: z.enum(['AVAILABLE', 'UNAVAILABLE']),
    // Unknown future codes are kept as text instead of failing the whole contract
    reasons: z.array(z.union([CapabilityUnavailableReasonEnum, z.string()])),
  }),
});
export type Capability = z.infer<typeof CapabilitySchema>;

export const CapabilityContractSchema = z.object({
  contractVersion: z.literal(1),
  schemaVersion: z.literal(1),
  registryRevision: z.string(),
  workspaceId: z.string(),
  capabilities: z.array(CapabilitySchema),
});
export type CapabilityContract = z.infer<typeof CapabilityContractSchema>;

/** Capabilities a builder may offer as selectable steps right now. */
export function selectableCapabilities(contract: CapabilityContract, kind: Capability['kind']): Capability[] {
  return contract.capabilities.filter((c) => c.kind === kind && c.availability.state === 'AVAILABLE');
}
