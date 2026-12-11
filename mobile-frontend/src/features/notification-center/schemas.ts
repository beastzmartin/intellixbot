/**
 * Notification Command Center responses (DEC-351). Shapes from
 * notifications/services/notification-command-center.service.ts and
 * saas/customer/wallet-alert.service.ts. Every section can be null: the
 * server leaves out what the person may not see. Money is integer minor units.
 */

import {z} from 'zod';

const nstr = z.string().nullable();
const nnum = z.number().nullable();

export const SENDER_MODES = ['INTELLIX_OFFICIAL', 'WORKSPACE_OWN', 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK'] as const;
export const SenderModeSchema = z.enum(SENDER_MODES);
export type SenderMode = z.infer<typeof SenderModeSchema>;

export const RoutePlanSchema = z.object({
  channel: z.enum(['EMAIL', 'WHATSAPP']),
  mode: SenderModeSchema,
  modeSource: z.enum(['EXPLICIT', 'DERIVED']),
  hasWorkspaceConnection: z.boolean(),
  connectionStatus: nstr,
  officialPermitted: z.boolean(),
  primary: z.enum(['WORKSPACE', 'OFFICIAL', 'NONE']),
  fallbackPermitted: z.boolean(),
  blockedReason: z.string().optional(),
});
export type RoutePlan = z.infer<typeof RoutePlanSchema>;

const AccessSchema = z.object({
  notifications: z.boolean(),
  notificationsManage: z.boolean(),
  logs: z.boolean(),
  retry: z.boolean(),
  billing: z.boolean(),
  billingManage: z.boolean(),
  integrations: z.boolean(),
  integrationsManage: z.boolean(),
});
export type CommandCenterAccess = z.infer<typeof AccessSchema>;

const FinancialSchema = z.object({
  currency: nstr,
  balances: z.object({cashMinor: z.number(), prepaidMinor: z.number(), promoMinor: z.number(), totalMinor: z.number()}),
  reservedMinor: z.number(),
  availableMinor: z.number(),
  notificationSpend: z
    .object({
      paused: z.boolean(),
      pausedReason: nstr,
      monthlyBudgetMinor: nnum,
      monthlyUsedMinor: z.number(),
      monthlyRemainingMinor: nnum,
    })
    .nullable(),
  lowBalanceAlert: z.object({enabled: z.boolean(), thresholdMinor: nnum, state: z.enum(['OFF', 'ARMED', 'TRIGGERED']), lastAlertAt: nstr}),
  runway: z.object({days: nnum, basis: z.string()}),
});
export type Financial = z.infer<typeof FinancialSchema>;

const DeliverySchema = z.object({
  windowDays: z.number(),
  generated: z.number(),
  confirmedDelivered: z.number(),
  providerAccepted: z.number(),
  failed: z.number(),
  suppressed: z.number(),
  unknownOutcome: z.number(),
  successRate: z.object({value: z.number(), numerator: z.number(), denominator: z.number()}).nullable(),
  externalTraffic: z.object({official: z.number(), workspaceOwned: z.number()}),
});

const OfficialSchema = z.object({enabled: z.boolean(), emergencyStopped: z.boolean(), configured: z.boolean()});
const ConnectionSchema = z.object({status: z.string(), lastError: nstr}).nullable();

const ChannelsSchema = z.object({
  whatsapp: z.object({
    route: RoutePlanSchema.nullable(),
    official: OfficialSchema,
    workspace: z
      .object({status: z.string(), lastError: nstr, webhook: z.object({state: z.string()}), templates: z.object({approved: z.number(), total: z.number()}), mappedEvents: z.number()})
      .nullable(),
  }),
  email: z.object({route: RoutePlanSchema.nullable(), official: OfficialSchema, workspace: ConnectionSchema}),
  webPush: z.object({enabled: z.boolean(), configured: z.boolean()}),
  mobilePush: z.object({enabled: z.boolean(), configured: z.boolean()}),
  inApp: z.object({enabled: z.boolean()}),
});
export type Channels = z.infer<typeof ChannelsSchema>;

export const ActionItemSchema = z.object({
  code: z.string(),
  severity: z.enum(['critical', 'warning', 'info']),
  title: z.string(),
  detail: z.string(),
  view: z.string(),
});
export type ActionItem = z.infer<typeof ActionItemSchema>;

export const OverviewSchema = z.object({
  generatedAt: z.string(),
  access: AccessSchema,
  financial: FinancialSchema.nullable(),
  delivery: DeliverySchema.nullable(),
  channels: ChannelsSchema.nullable(),
  actions: z.array(ActionItemSchema),
});
export type Overview = z.infer<typeof OverviewSchema>;

const ChannelModesSchema = z.object({
  route: RoutePlanSchema.nullable(),
  officialRate: z.object({amountMinor: z.number(), unitSize: z.number(), currency: z.string()}).nullable(),
  options: z.array(z.object({mode: SenderModeSchema, available: z.boolean(), reason: nstr})),
});
export type ChannelModes = z.infer<typeof ChannelModesSchema>;

export const SenderModesSchema = z.object({
  canManage: z.boolean(),
  canAuthorizeCharges: z.boolean(),
  whatsapp: ChannelModesSchema,
  email: ChannelModesSchema,
});
export type SenderModes = z.infer<typeof SenderModesSchema>;

export const WalletAlertSchema = z.object({
  enabled: z.boolean(),
  thresholdMinor: nnum,
  recipientMode: z.string(),
  channels: z.array(z.string()),
  state: z.enum(['OFF', 'ARMED', 'TRIGGERED']),
  lastAlertAt: nstr,
  currency: nstr,
  totalBalanceMinor: z.number(),
});
export type WalletAlert = z.infer<typeof WalletAlertSchema>;

const DeliveryRowSchema = z.object({
  id: z.string(),
  eventKey: z.string(),
  channel: z.string(),
  status: z.string(),
  recipientMasked: z.string(),
  errorCode: nstr.optional(),
  errorMessage: nstr.optional(),
  createdAt: z.string(),
});
export type DeliveryRow = z.infer<typeof DeliveryRowSchema>;

export const DeliveryPageSchema = z.object({total: z.number(), items: z.array(DeliveryRowSchema)});
export type DeliveryPage = z.infer<typeof DeliveryPageSchema>;
