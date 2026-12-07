/**
 * Provider capability descriptors (Part 5A §6). One entry per sender the notification engine can use, stating what
 * it really supports. Clients use these flags instead of assuming every provider can do everything, and nothing here
 * claims a capability that has not been built and checked. Static data only: no credentials, no workspace state.
 * Live connection health stays in the provider and integration endpoints.
 */

export type ProviderOwnerScope = 'PLATFORM' | 'WORKSPACE' | 'USER';
export type ProviderChannel = 'IN_APP' | 'EMAIL' | 'WHATSAPP' | 'WEB_PUSH' | 'MOBILE_PUSH';
/** Who pays the external cost of a message. `NONE`: no external cost (in-app). */
export type BillingOwner = 'NONE' | 'PLATFORM' | 'WORKSPACE_PROVIDER' | 'USER_PROVIDER';
/**
 * OPERATIONAL: built, and works once credentials are saved and a connection test passes.
 * PARTIAL: sending works; the capabilities listed in `blocked` do not.
 * BLOCKED: not usable until the dependency is supplied.
 */
export type ProviderReadiness = 'OPERATIONAL' | 'PARTIAL' | 'BLOCKED';
/** Delivery states a provider can actually report back (see NotificationDelivery.status). */
export type ReportedStatus =
  'ACCEPTED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | 'UNKNOWN_OUTCOME';

export interface ProviderCapabilityDescriptor {
  id: string;
  name: string;
  channels: ProviderChannel[];
  ownerScopes: ProviderOwnerScope[];
  /** Names of the secret fields; values are never returned by any API. */
  credentialFields: string[];
  configFields: string[];
  authMethods: string[];
  templates: { supported: boolean; approvedTemplatesRequired: boolean; discovery: boolean };
  reportedStatuses: ReportedStatus[];
  /** How a status beyond ACCEPTED becomes known. */
  statusSource: 'NONE' | 'WEBHOOK' | 'APP_RECEIPT' | 'INBOX';
  attachments: boolean;
  /** Seeded per-provider limit; null where the channel limit in the platform/workspace channel settings applies. */
  defaultRateLimitPerMinute: number | null;
  verification: string;
  healthCheck: string;
  webhooks: { supported: boolean; signed: boolean; replayProtected: boolean };
  billingOwner: BillingOwner;
  readiness: ProviderReadiness;
  blocked: Array<{ capability: string; dependency: string }>;
  notes?: string;
}

export const NOTIFICATION_PROVIDER_CAPABILITIES: readonly ProviderCapabilityDescriptor[] = [
  {
    id: 'IN_APP',
    name: 'In-app inbox',
    channels: ['IN_APP'],
    ownerScopes: ['PLATFORM'],
    credentialFields: [],
    configFields: [],
    authMethods: [],
    templates: { supported: true, approvedTemplatesRequired: false, discovery: false },
    reportedStatuses: ['DELIVERED', 'READ'],
    statusSource: 'INBOX',
    attachments: false,
    defaultRateLimitPerMinute: null,
    verification: 'None needed.',
    healthCheck: 'Delivery queue depth and realtime gateway.',
    webhooks: { supported: false, signed: false, replayProtected: false },
    billingOwner: 'NONE',
    readiness: 'OPERATIONAL',
    blocked: [],
  },
  {
    id: 'SMTP_PRIMARY',
    name: 'Platform SMTP (primary and fallback)',
    channels: ['EMAIL'],
    ownerScopes: ['PLATFORM'],
    credentialFields: ['password'],
    configFields: [
      'host',
      'port',
      'encryptionMode',
      'username',
      'senderEmail',
      'senderName',
      'replyToEmail',
    ],
    authMethods: ['AUTH PLAIN', 'AUTH LOGIN'],
    templates: { supported: true, approvedTemplatesRequired: false, discovery: false },
    reportedStatuses: ['ACCEPTED', 'FAILED', 'UNKNOWN_OUTCOME'],
    statusSource: 'NONE',
    attachments: false,
    defaultRateLimitPerMinute: 120,
    verification: 'Connect, TLS handshake, sign in and NOOP; test email to the calling admin.',
    healthCheck: 'Consecutive failures and last error per provider.',
    webhooks: { supported: false, signed: false, replayProtected: false },
    billingOwner: 'PLATFORM',
    readiness: 'OPERATIONAL',
    blocked: [],
    notes:
      'ACCEPTED means the mail server took the message, not that it reached the inbox. Bounces are not processed.',
  },
  {
    id: 'WORKSPACE_SMTP',
    name: "Workspace's own SMTP server",
    channels: ['EMAIL'],
    ownerScopes: ['WORKSPACE'],
    credentialFields: ['password'],
    configFields: [
      'host',
      'port',
      'encryption',
      'username',
      'senderName',
      'senderEmail',
      'replyTo',
      'fallbackToPlatform',
    ],
    authMethods: ['AUTH PLAIN', 'AUTH LOGIN'],
    templates: { supported: true, approvedTemplatesRequired: false, discovery: false },
    reportedStatuses: ['ACCEPTED', 'FAILED', 'UNKNOWN_OUTCOME'],
    statusSource: 'NONE',
    attachments: false,
    defaultRateLimitPerMinute: null,
    verification:
      'Public address check (private, loopback, link-local and metadata ranges refused; the checked IP is the one connected to), allowed ports 25/465/587/2525, TLS certificate verified, sign in, test email.',
    healthCheck: 'Connection status, last success, last error.',
    webhooks: { supported: false, signed: false, replayProtected: false },
    billingOwner: 'WORKSPACE_PROVIDER',
    readiness: 'OPERATIONAL',
    blocked: [
      {
        capability: 'OAuth sign-in (Gmail, Microsoft 365)',
        dependency: 'Not built: password or app password only.',
      },
    ],
    notes: 'Unencrypted SMTP is refused. Not checked against a real mailbox in automated tests.',
  },
  {
    id: 'WHATSAPP_INTELLIX',
    name: 'IntellixAPI WhatsApp (platform)',
    channels: ['WHATSAPP'],
    ownerScopes: ['PLATFORM'],
    credentialFields: ['accessToken'],
    configFields: ['apiBaseUrl', 'apiVersion', 'phoneNumberId'],
    authMethods: ['Bearer token'],
    templates: { supported: true, approvedTemplatesRequired: true, discovery: false },
    reportedStatuses: ['ACCEPTED', 'FAILED', 'UNKNOWN_OUTCOME'],
    statusSource: 'NONE',
    attachments: false,
    defaultRateLimitPerMinute: 60,
    verification: 'Template send documented in docs/security/OTP_INTEGRATION.md.',
    healthCheck: 'Consecutive failures and last error.',
    webhooks: { supported: false, signed: false, replayProtected: false },
    billingOwner: 'PLATFORM',
    readiness: 'PARTIAL',
    blocked: [
      {
        capability: 'Template discovery',
        dependency: 'IntellixAPI template-listing API documentation',
      },
      {
        capability: 'Delivery status (sent, delivered, read)',
        dependency: 'IntellixAPI status webhook / retrieval documentation',
      },
      { capability: 'Sender number listing', dependency: 'IntellixAPI account API documentation' },
    ],
    notes:
      'The Meta-format webhook route exists, but IntellixAPI has not documented that it forwards Meta status events, so statuses are not claimed.',
  },
  {
    id: 'WHATSAPP_CLOUD',
    name: "Workspace's own WhatsApp Business (Meta Cloud API)",
    channels: ['WHATSAPP'],
    ownerScopes: ['WORKSPACE'],
    credentialFields: ['accessToken', 'appSecret', 'webhookVerifyToken'],
    configFields: ['wabaId', 'phoneNumberId', 'apiVersion'],
    authMethods: ['System user access token'],
    templates: { supported: true, approvedTemplatesRequired: true, discovery: true },
    reportedStatuses: ['ACCEPTED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'UNKNOWN_OUTCOME'],
    statusSource: 'WEBHOOK',
    attachments: false,
    defaultRateLimitPerMinute: null,
    verification:
      'Reads the phone number (display name, quality rating); template sync; test message.',
    healthCheck: 'Connection status, last success, last error.',
    webhooks: { supported: true, signed: true, replayProtected: true },
    billingOwner: 'WORKSPACE_PROVIDER',
    readiness: 'OPERATIONAL',
    blocked: [],
    notes:
      'Verified against a local stand-in only; not yet run against a real Meta business account.',
  },
  {
    id: 'WEB_PUSH_VAPID',
    name: 'Browser push (VAPID)',
    channels: ['WEB_PUSH'],
    ownerScopes: ['PLATFORM'],
    credentialFields: ['vapidPrivateKey'],
    configFields: ['vapidPublicKey', 'subject'],
    authMethods: ['VAPID (RFC 8292)'],
    templates: { supported: true, approvedTemplatesRequired: false, discovery: false },
    reportedStatuses: ['ACCEPTED', 'DELIVERED', 'FAILED'],
    statusSource: 'APP_RECEIPT',
    attachments: false,
    defaultRateLimitPerMinute: 300,
    verification: 'Key pair check; test push to the calling admin.',
    healthCheck: 'Expired subscriptions are removed on 404/410.',
    webhooks: { supported: false, signed: false, replayProtected: false },
    billingOwner: 'PLATFORM',
    readiness: 'OPERATIONAL',
    blocked: [],
    notes: 'DELIVERED only when an open tab posts a receipt.',
  },
  {
    id: 'MOBILE_PUSH_FCM',
    name: 'Mobile push (Firebase Cloud Messaging)',
    channels: ['MOBILE_PUSH'],
    ownerScopes: ['PLATFORM'],
    credentialFields: ['privateKey'],
    configFields: [
      'projectId',
      'clientEmail',
      'credentialMode',
      'environment',
      'androidChannelId',
      'defaultTtlSeconds',
    ],
    authMethods: ['Service account (OAuth 2.0)', 'Application Default Credentials'],
    templates: { supported: true, approvedTemplatesRequired: false, discovery: false },
    reportedStatuses: ['ACCEPTED', 'DELIVERED', 'FAILED'],
    statusSource: 'APP_RECEIPT',
    attachments: false,
    defaultRateLimitPerMinute: 300,
    verification: 'Validate-only send; test push to the calling admin’s devices.',
    healthCheck: 'Invalid tokens expired on UNREGISTERED / SENDER_ID_MISMATCH.',
    webhooks: { supported: false, signed: false, replayProtected: false },
    billingOwner: 'PLATFORM',
    readiness: 'PARTIAL',
    blocked: [
      {
        capability: 'Delivery to real devices',
        dependency: 'Native Android/iOS projects and approved Firebase packages (MOB3-001)',
      },
    ],
  },
];

/**
 * Who bears the external cost of one delivery, from the provider key the engine recorded on it. Customer-owned
 * senders are paid by the customer to their provider; Intellix.Bot does not charge for those messages (owner
 * decision 2026-12-06: usage is recorded, no wallet charges until a price policy is approved).
 */
export function billingOwnerForDelivery(
  channel: string,
  providerKey: string | null | undefined,
): BillingOwner {
  if (channel === 'IN_APP') return 'NONE';
  const key = String(providerKey || '');
  if (key.startsWith('WORKSPACE_SMTP:') || key.startsWith('WORKSPACE_WHATSAPP:'))
    return 'WORKSPACE_PROVIDER';
  if (key.startsWith('USER_SMTP:') || key.startsWith('USER_WHATSAPP:')) return 'USER_PROVIDER';
  return 'PLATFORM';
}
