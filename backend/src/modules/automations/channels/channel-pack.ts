import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { CapabilityDescriptor, FieldSpec } from '../foundation/capability-registry';
import { JsonObject } from '../foundation/workflow-definition';

/**
 * Automation Studio Part 6: notification channels, Calendar and AI actions on their existing services.
 *
 * Money rule (owner decision 2026-12-06, DEC-215 kept): automations never cause a platform charge. In-app is free;
 * email and WhatsApp go only through the workspace's own connected SMTP / WhatsApp Cloud account (the customer pays
 * that provider directly: externally billed); push only while the platform push meter is free. Platform-provided
 * paid sends stay unavailable until the Central Wallet contract is approved. AI is metered by the AI credit ledger
 * that already owns AI billing (`SERVICE_METERED`), not by the wallet.
 */
export const CHANNEL_PACK_VERSION = 1 as const;

export const SEND_MESSAGE_ACTION = 'notifications.action.send_message';
export const CALENDAR_SYNC_ACTION = 'integrations.action.sync_task_calendar';
export const AUTOMATION_MESSAGE_EVENT = 'automation.message';

export const AUTOMATION_CHANNELS = [
  'IN_APP',
  'EMAIL',
  'WHATSAPP',
  'MOBILE_PUSH',
  'WEB_PUSH',
] as const;
export type AutomationChannel = (typeof AUTOMATION_CHANNELS)[number];

/** Recipient groups, each resolved by the notification engine's recipient resolver at send time. */
export const RECIPIENT_GROUPS = [
  'TASK_CREATOR',
  'TASK_ASSIGNEE',
  'TASK_OWNER',
  'REPORTING_MANAGER',
  'DEPARTMENT_MANAGER',
  'DEPARTMENT_HEADS',
  'PROJECT_OWNER',
  'PROJECT_MANAGER',
  'WORKSPACE_ADMINS',
  'HR_MANAGERS',
] as const;
export type RecipientGroup = (typeof RECIPIENT_GROUPS)[number];

/** "HR manager" = anyone who may edit employee records in HRMS (a permission group, not a fixed role). */
export const HR_MANAGER_PERMISSION = PermissionKey.HRMS_EMPLOYEES_EDIT;

export interface RecipientPlan {
  recipientTypes: string[];
  specificUserIds: string[];
  specificRoleKeys: string[];
  audience: { teamIds?: string[]; permissionKeys?: string[] } | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ids = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : [])
    .map((x) => (typeof x === 'string' ? x.trim() : ''))
    .filter((x) => UUID.test(x));

/** Maps the step configuration to the engine's recipient plan. Pure; the engine dedupes and access-checks. */
export function recipientPlan(input: JsonObject): RecipientPlan {
  const groups = (Array.isArray(input.groups) ? input.groups : []).map(String) as RecipientGroup[];
  const types = new Set<string>();
  const permissionKeys: string[] = [];
  for (const g of groups) {
    if (!RECIPIENT_GROUPS.includes(g)) continue;
    if (g === 'HR_MANAGERS') {
      types.add('PERMISSION_GROUP');
      permissionKeys.push(HR_MANAGER_PERMISSION);
    } else types.add(g);
  }
  const named = [...new Set([...ids(input.memberIds), ...ids(input.memberFromTrigger)])];
  if (named.length) types.add('SELECTED_EMPLOYEES');
  const roleKeys = (Array.isArray(input.roleKeys) ? input.roleKeys : [])
    .map((r) => String(r).trim())
    .filter((r) => /^[A-Za-z0-9_.-]{1,64}$/.test(r));
  if (roleKeys.length) types.add('SPECIFIC_ROLES');
  const teamIds = ids(input.teamIds);
  if (teamIds.length) types.add('SELECTED_TEAMS');
  return {
    recipientTypes: [...types].sort(),
    specificUserIds: named,
    specificRoleKeys: roleKeys,
    audience:
      teamIds.length || permissionKeys.length
        ? {
            ...(teamIds.length ? { teamIds } : {}),
            ...(permissionKeys.length ? { permissionKeys } : {}),
          }
        : null,
  };
}

export type ChannelVerdict =
  | { channel: AutomationChannel; allowed: true; billing: 'FREE' | 'EXTERNAL' }
  | { channel: AutomationChannel; allowed: false; reason: string };

/**
 * Whether one channel may be used by an automation now. `ownConnection` = the workspace's own SMTP/WhatsApp Cloud
 * connection is active; `pushQuote` = the platform push meter's quote kind (FREE when no active rate or plan limit).
 */
export function channelVerdict(
  channel: AutomationChannel,
  ctx: { ownConnection: boolean; pushQuote: string | null; whatsappTemplate: string | null },
): ChannelVerdict {
  if (channel === 'IN_APP') return { channel, allowed: true, billing: 'FREE' };
  if (channel === 'EMAIL' || channel === 'WHATSAPP') {
    if (!ctx.ownConnection)
      return { channel, allowed: false, reason: 'PLATFORM_CHARGE_NOT_AUTHORIZED' };
    if (channel === 'WHATSAPP' && !ctx.whatsappTemplate)
      return { channel, allowed: false, reason: 'WHATSAPP_TEMPLATE_REQUIRED' };
    return { channel, allowed: true, billing: 'EXTERNAL' };
  }
  return ctx.pushQuote === 'FREE'
    ? { channel, allowed: true, billing: 'FREE' }
    : { channel, allowed: false, reason: 'PLATFORM_CHARGE_NOT_AUTHORIZED' };
}

const STUDIO = { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' } as const;
const RUN_METER = { mode: 'RUN_METER', meterKey: 'automation_runs' } as const;

const templateName = (v: unknown) =>
  v === undefined ||
  v === null ||
  v === '' ||
  (typeof v === 'string' && /^[a-z0-9_]{1,512}$/.test(v));

export function channelDescriptors(available: {
  notifications: boolean;
  calendar: boolean;
}): CapabilityDescriptor[] {
  const sendInputs: FieldSpec[] = [
    {
      name: 'channels',
      type: 'enum[]',
      label: 'Channels',
      enum: AUTOMATION_CHANNELS,
      required: true,
    },
    { name: 'groups', type: 'enum[]', label: 'People (by relationship)', enum: RECIPIENT_GROUPS },
    { name: 'memberIds', type: 'uuid[]', label: 'Named members', entity: 'user' },
    {
      name: 'memberFromTrigger',
      type: 'string',
      label: 'Also send to (variable)',
      allowVariables: true,
      maxLength: 200,
    },
    { name: 'roleKeys', type: 'string[]', label: 'Workspace roles (role keys)' },
    { name: 'teamIds', type: 'uuid[]', label: 'Teams' },
    {
      name: 'title',
      type: 'string',
      label: 'Title',
      required: true,
      allowVariables: true,
      maxLength: 200,
    },
    {
      name: 'message',
      type: 'text',
      label: 'Message',
      required: true,
      allowVariables: true,
      maxLength: 2000,
    },
    {
      name: 'whatsappTemplate',
      type: 'string',
      label: 'Approved WhatsApp template name',
      maxLength: 512,
      description:
        'WhatsApp business messages must use a template approved on your WhatsApp Business account.',
    },
    {
      name: 'fallbackChannel',
      type: 'enum',
      label: 'If a channel fails, also try',
      enum: AUTOMATION_CHANNELS,
    },
  ];
  return [
    {
      kind: 'ACTION',
      key: SEND_MESSAGE_ACTION,
      version: 1,
      title: 'Send a message',
      description:
        "In-app, email, WhatsApp or push to people resolved when the step runs (current members who can see the record, their channel preferences and quiet hours). Email and WhatsApp use your workspace's own connected accounts.",
      ownerModule: 'notifications',
      inputs: sendInputs,
      outputs: [
        { name: 'dispatched', type: 'integer', label: 'Messages queued' },
        { name: 'deferred', type: 'integer', label: 'Held for quiet hours' },
        { name: 'suppressed', type: 'integer', label: 'Not sent (preference, access or policy)' },
        { name: 'deliveryIds', type: 'uuid[]', label: 'Deliveries' },
      ],
      recipients: {
        resolverKey: 'notifications.recipients.engine',
        description:
          'Notification engine resolver: relationship groups, roles, teams and named members; deduplicated; access re-checked per recipient.',
      },
      requires: { permissions: [PermissionKey.AUTOMATION_MANAGE], module: 'automation' },
      billing: RUN_METER,
      implementation: available.notifications
        ? STUDIO
        : { state: 'NOT_IMPLEMENTED', reason: 'Notification engine not deployed' },
      validateConfig: (c) => {
        const out: Array<{ path: string; message: string; code: string }> = [];
        const channels = Array.isArray(c.channels) ? c.channels : [];
        if (!channels.length)
          out.push({
            path: 'channels',
            code: 'CHANNELS_REQUIRED',
            message: 'Choose at least one channel.',
          });
        const plan = recipientPlan(c);
        if (
          !plan.recipientTypes.length &&
          !(typeof c.memberFromTrigger === 'string' && c.memberFromTrigger.includes('{{'))
        )
          out.push({
            path: 'groups',
            code: 'RECIPIENTS_REQUIRED',
            message: 'Choose who receives the message.',
          });
        if (channels.includes('WHATSAPP') && !c.whatsappTemplate)
          out.push({
            path: 'whatsappTemplate',
            code: 'WHATSAPP_TEMPLATE_REQUIRED',
            message: 'WhatsApp needs an approved template name.',
          });
        if (!templateName(c.whatsappTemplate))
          out.push({
            path: 'whatsappTemplate',
            code: 'WHATSAPP_TEMPLATE_INVALID',
            message: 'Template names use lower-case letters, digits and _.',
          });
        if (c.fallbackChannel && channels.includes(c.fallbackChannel as string))
          out.push({
            path: 'fallbackChannel',
            code: 'FALLBACK_SAME_CHANNEL',
            message: 'The fallback must be a different channel.',
          });
        return out;
      },
    },
    {
      kind: 'ACTION',
      key: CALENDAR_SYNC_ACTION,
      version: 1,
      title: 'Put the task on Google Calendar',
      description:
        'Queues the task for the Google Calendars its assignees connected themselves (their own sync settings apply). Nothing is sent for people without a connection.',
      ownerModule: 'integrations',
      inputs: [],
      outputs: [{ name: 'queuedConnections', type: 'integer', label: 'Calendars queued' }],
      requires: {
        permissions: [PermissionKey.AUTOMATION_MANAGE, PermissionKey.TASK_READ],
        module: 'automation',
        integration: 'google_calendar',
      },
      billing: RUN_METER,
      implementation: available.calendar
        ? STUDIO
        : { state: 'NOT_IMPLEMENTED', reason: 'Google Calendar integration not deployed' },
    },
  ];
}

// ---------------------------------------------------------------- adapter matrix (Part 6 → Part 7)

export interface AdapterRow {
  adapter: string;
  capabilityKey: string | null;
  service: string;
  billingAuthority: string;
  pricingUnit: string;
  usageSource: string;
  idempotency: string;
  lookup: string;
  preDispatch: string;
  acceptanceSignal: string;
  finalUsageSignal: string;
  retryFallback: string;
  reconciliation: string;
  /** EXTERNAL = the customer pays their own provider; FREE; SERVICE_METERED = owning service's ledger; BLOCKED. */
  classification: 'FREE' | 'EXTERNAL' | 'SERVICE_METERED' | 'WALLET_METERED_BLOCKED' | 'DEFERRED';
  deferred?: string;
}

export const ADAPTER_MATRIX: readonly AdapterRow[] = [
  {
    adapter: 'In-app',
    capabilityKey: SEND_MESSAGE_ACTION,
    service: 'NotificationEngineService.dispatch → NotificationDeliveryService (PLATFORM_IN_APP)',
    billingAuthority: 'None (free)',
    pricingUnit: '—',
    usageSource: 'notification_usage outcome counters',
    idempotency:
      'occurrenceKey auto:<operationKey> → delivery idempotencyKey per recipient+channel; notification deduplicationKey',
    lookup: 'notification_deliveries by idempotency key',
    preDispatch: 'membership, resource access, preferences, quiet hours (engine)',
    acceptanceSignal: 'notification row written (DELIVERED)',
    finalUsageSignal: 'same',
    retryFallback: 'worker retry with backoff; no fallback needed',
    reconciliation: 'not metered',
    classification: 'FREE',
  },
  {
    adapter: 'Email — workspace SMTP',
    capabilityKey: SEND_MESSAGE_ACTION,
    service: 'NotificationDeliveryService → ChannelRouterService.sendEmail → WorkspaceSmtpService',
    billingAuthority: "Customer's own mail provider (externally billed)",
    pricingUnit: 'provider-defined',
    usageSource: 'integration_messages / notification_delivery_attempts',
    idempotency: 'delivery idempotencyKey; Message-ID per attempt',
    lookup: 'none (SMTP has no lookup)',
    preDispatch:
      'own connection active; platform fallback refused for automations (platformChargeAllowed=false)',
    acceptanceSignal: 'SMTP 250 → ACCEPTED (not inbox delivery)',
    finalUsageSignal: 'email provider webhook DELIVERED/BOUNCED when configured',
    retryFallback:
      'retry on definite transient errors; TIMEOUT → UNKNOWN_OUTCOME, no retry, no fallback until resolved',
    reconciliation: 'admin resolve (SENT / NOT_SENT) on UNKNOWN_OUTCOME',
    classification: 'EXTERNAL',
  },
  {
    adapter: 'WhatsApp — workspace WhatsApp Cloud',
    capabilityKey: SEND_MESSAGE_ACTION,
    service:
      'NotificationDeliveryService → ChannelRouterService.sendWhatsApp → WhatsappCloudService (approved template)',
    billingAuthority: "Customer's own Meta account (externally billed)",
    pricingUnit: 'Meta conversation/message pricing',
    usageSource: 'Meta status webhooks (wamid)',
    idempotency: 'delivery idempotencyKey; wamid per accepted send',
    lookup: 'status callbacks by wamid',
    preDispatch:
      'own connection active, approved template, opt-out respected; platform fallback refused for automations',
    acceptanceSignal: 'Graph API 200 with wamid → ACCEPTED',
    finalUsageSignal: 'webhook SENT/DELIVERED/READ/FAILED (signed, deduplicated, monotonic)',
    retryFallback:
      'TIMEOUT → UNKNOWN_OUTCOME, no retry/fallback until resolved; explicit fallback channel is its own delivery and own check',
    reconciliation: 'callbacks; admin resolve for UNKNOWN_OUTCOME',
    classification: 'EXTERNAL',
  },
  {
    adapter: 'Platform WhatsApp / platform email (Intellix sender)',
    capabilityKey: null,
    service:
      'NotificationDeliveryService.prepareChannelBilling → CentralWalletService quote/reserve/commit',
    billingAuthority: 'CentralWalletService (PROPOSED, not approved)',
    pricingUnit: 'usage_rates whatsapp_messages / platform_email_messages',
    usageSource: 'wallet_holds + usage_records',
    idempotency: 'hold reference notif:<deliveryId>:a<n>',
    lookup: 'wallet hold by reference',
    preDispatch: 'quote, included allowance, hold',
    acceptanceSignal: 'provider ACCEPTED → commit',
    finalUsageSignal: 'commit at acceptance (a bounced or undelivered message stays billed)',
    retryFallback: 'TIMEOUT keeps the hold under UNKNOWN_OUTCOME',
    reconciliation: 'CentralWalletService.reconcile',
    classification: 'WALLET_METERED_BLOCKED',
    deferred:
      'Unavailable to automations until the owner approves the Central Wallet contract (DEC-215, AUTO-BLK-001)',
  },
  {
    adapter: 'Push (FCM / Web Push)',
    capabilityKey: SEND_MESSAGE_ACTION,
    service: 'NotificationDeliveryService → PushTransportService',
    billingAuthority:
      'None while platform_push_messages has no active rate or plan limit; otherwise wallet (blocked)',
    pricingUnit: 'platform_push_messages',
    usageSource: 'notification_usage',
    idempotency: 'delivery idempotencyKey',
    lookup: 'none',
    preDispatch: 'device tokens, preferences, quiet hours; quote must be FREE',
    acceptanceSignal: 'FCM/Web Push 2xx',
    finalUsageSignal: 'same',
    retryFallback: 'expired tokens retired; retry on transient errors',
    reconciliation: 'not metered while free',
    classification: 'FREE',
  },
  {
    adapter: 'Google Calendar',
    capabilityKey: CALENDAR_SYNC_ACTION,
    service: 'GoogleCalendarService.onTaskChanged → hub jobs → syncOne (per-user OAuth connection)',
    billingAuthority: 'None (user-owned Google account)',
    pricingUnit: '—',
    usageSource: 'integration_jobs / calendar_event_links',
    idempotency: 'one calendar_event_link per task+connection; job per connection+task',
    lookup: 'calendar_event_links',
    preDispatch:
      'platform availability, personal connection CONNECTED and enabled, user sync settings',
    acceptanceSignal: 'job queued',
    finalUsageSignal: 'event link stored after Google 2xx',
    retryFallback: 'hub job retries; no fallback',
    reconciliation: 'GoogleCalendarService.sweep',
    classification: 'FREE',
  },
  {
    adapter: 'Intellix AI Engine (OpenRouter)',
    capabilityKey: 'ai.action.classify',
    service: 'AiTextService / AiEngineService.structured → OpenRouterClient',
    billingAuthority:
      'AI credit ledger (AiLedgerService / AiCreditsService): budget reservation, actual cost',
    pricingUnit: 'tokens → USD nanos → credits (managed rates)',
    usageSource: 'ai_requests (prompt/completion tokens, costNanos, chargedNanos)',
    idempotency:
      'none at the provider; step keeps requestId; an interrupted call is held for review, never re-run',
    lookup: 'ai_requests by id (recorded on the step attempt)',
    preDispatch: 'platform/workspace switch, plan, ai.use, rate limits, budget reservation',
    acceptanceSignal: 'validated structured output',
    finalUsageSignal: 'ledger completion with actual cost (invalid output is still charged)',
    retryFallback:
      'engine retries and model fallback inside one request; step not retried after a definite answer',
    reconciliation: 'AI billing invoices / ledger',
    classification: 'SERVICE_METERED',
  },
  {
    adapter: 'Outbound webhook / MCP tools',
    capabilityKey: null,
    service: 'guardedFetch (net-guard) / McpConnectionsService',
    billingAuthority: '—',
    pricingUnit: '—',
    usageSource: '—',
    idempotency: '—',
    lookup: '—',
    preDispatch: '—',
    acceptanceSignal: '—',
    finalUsageSignal: '—',
    retryFallback: '—',
    reconciliation: '—',
    classification: 'DEFERRED',
    deferred:
      'No store of authorized outbound destinations or signing secrets exists, and no owner decision on which MCP tools automations may call; the shared guardedFetch client (public hosts only, no redirects, size/time bounds) is ready for it',
  },
];
