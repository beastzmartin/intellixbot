/**
 * Bridge between the platform senders (NotificationProviderService, IntellixService) and workspace-owned
 * channels. The integrations hub registers the router at start-up; the senders only depend on this file,
 * which keeps the module graph free of cycles. When nothing is registered every message uses the platform.
 */
export interface RoutedEmail {
  to: string;
  subject: string;
  html?: string;
  text: string;
  headers?: Record<string, string>;
}

export interface RoutedWhatsApp {
  toPhone: string;
  eventKey: string | null;
  platformTemplateName: string;
  languageCode?: string;
  headerParameters?: Array<{ type: 'text'; text: string }>;
  bodyParameters?: Array<{ type: 'text'; text: string }>;
  buttonParameters?: Array<{ index?: string; subType?: 'url' | 'quick_reply'; parameters: Array<{ type: 'text'; text: string }> }>;
}

export interface RouteMeta {
  workspaceId: string;
  source: 'NOTIFICATION' | 'INVITATION' | 'REMINDER' | 'REPORT' | 'PROJECT_UPDATE' | 'TEST' | 'OTHER';
  deliveryId?: string | null;
}

export interface RoutedResult {
  success: boolean;
  status: 'ACCEPTED' | 'FAILED' | 'TIMEOUT' | 'CONFIGURATION_ERROR';
  providerKey: string;
  providerId?: string;
  providerMessageId?: string;
  smtpResponseCode?: string;
  errorCategory?: 'CONFIG' | 'AUTH' | 'NETWORK' | 'TIMEOUT' | 'PROVIDER_REJECTED';
  errorCode?: string;
  errorMessage?: string;
}

/**
 * handled=false: the workspace has no active own channel; use the platform.
 * handled=true and allowFallback=true after a failure: the platform may try as well.
 */
export interface RouteDecision {
  handled: boolean;
  result?: RoutedResult;
  allowFallback: boolean;
  /** The platform channel must not be used for this workspace (credential requirement). */
  platformBlocked?: string;
  /** The block is temporary (routing could not be decided); the caller may retry later. */
  retryable?: boolean;
}

export const SENDER_MODES = ['INTELLIX_OFFICIAL', 'WORKSPACE_OWN', 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK'] as const;
export type SenderMode = (typeof SENDER_MODES)[number];

/**
 * The routing decision for one workspace and channel, made before anything is sent (DEC-353). Billing reads it to
 * decide what to authorize; the router reads the same plan to send. Nothing here grants spending authority by
 * itself: an official send still needs a wallet authorization from the delivery service.
 */
export interface RoutePlan {
  channel: 'EMAIL' | 'WHATSAPP';
  /** The mode in force. */
  mode: SenderMode;
  /** EXPLICIT: an admin chose it. DERIVED: legacy row, read from the workspace's connection. */
  modeSource: 'EXPLICIT' | 'DERIVED';
  /** The workspace has an enabled, usable (CONNECTED or ERROR) own connection the platform lets it use. */
  hasWorkspaceConnection: boolean;
  connectionId: string | null;
  connectionStatus: string | null;
  /** The platform lets this workspace use the official sender (it does not require own credentials). */
  officialPermitted: boolean;
  /** Who should carry the message first. NONE: nobody may; the reason is in `blockedReason`. */
  primary: 'WORKSPACE' | 'OFFICIAL' | 'NONE';
  /** After the workspace channel fails, the official sender may carry it (if the wallet authorizes it). */
  fallbackPermitted: boolean;
  blockedReason?: string;
}

export interface WorkspaceChannelRouter {
  hasActiveWorkspaceConnection?(workspaceId: string, channel: 'EMAIL' | 'WHATSAPP'): Promise<boolean>;
  resolveRoute?(workspaceId: string, channel: 'EMAIL' | 'WHATSAPP'): Promise<RoutePlan>;
  sendEmail(meta: RouteMeta, mail: RoutedEmail): Promise<RouteDecision>;
  sendWhatsApp(meta: RouteMeta, msg: RoutedWhatsApp): Promise<RouteDecision>;
  /** Records that the platform sender carried a message after the workspace channel failed or was absent. */
  recordPlatformFallback(meta: RouteMeta, channel: 'EMAIL' | 'WHATSAPP', recipient: string, ok: boolean, info: { subject?: string; template?: string; error?: string; providerMessageId?: string }): Promise<void>;
}

class Registry {
  router: WorkspaceChannelRouter | null = null;
}

export const channelRouterRegistry = new Registry();
