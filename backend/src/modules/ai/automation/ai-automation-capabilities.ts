import { Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  AutomationCapabilityRegistry,
  CapabilityDescriptor,
} from '../../automations/foundation/capability-registry';

/**
 * AI capabilities offered to Automation Studio. Owned by the AI module. AI usage is charged through the AI credit
 * ledger (`ai_credit_accounts` / `ai_credit_entries`), which has no approved contract with the central wallet yet,
 * so no chargeability policy is registered and the capability stays UNAVAILABLE (BILLING_CONTRACT_MISSING).
 */
export const AI_AUTOMATION_CAPABILITIES: readonly CapabilityDescriptor[] = [
  {
    kind: 'ACTION',
    key: 'ai.action.generate_text',
    version: 1,
    title: 'Write text with AI',
    description:
      'Generates text from a prompt through the Intellix AI engine for later steps to use.',
    ownerModule: 'ai',
    inputs: [
      {
        name: 'prompt',
        type: 'text',
        label: 'Prompt',
        required: true,
        allowVariables: true,
        maxLength: 4000,
      },
      { name: 'maxWords', type: 'integer', label: 'Maximum words' },
    ],
    outputs: [{ name: 'text', type: 'text', label: 'Generated text' }],
    requires: {
      permissions: [PermissionKey.AUTOMATION_MANAGE, PermissionKey.AI_USE],
      module: 'automation',
    },
    billing: { mode: 'PER_USE', meterKey: 'ai_credits', chargeabilityPolicyRef: null },
    implementation: {
      state: 'NOT_IMPLEMENTED',
      reason: 'Studio worker dispatch for AI steps is planned for a later part.',
    },
  },
];

@Injectable()
export class AiAutomationCapabilitiesRegistrar implements OnModuleInit {
  constructor(@Optional() private readonly registry?: AutomationCapabilityRegistry) {}

  onModuleInit() {
    this.registry?.registerMany(AI_AUTOMATION_CAPABILITIES);
  }
}
