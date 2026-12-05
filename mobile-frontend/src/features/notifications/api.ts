/**
 * Repo unit 13 — notification, push and announcement bindings (verified in
 * openapi.json). Every route is the signed-in account's own data; a
 * workspace filter travels as `workspaceId` (query) where the contract has it.
 *
 * Native push: POST /notifications/devices (RegisterDeviceTokenDto with
 * providerType FCM/APNS) is the route that accepts a native device token.
 * /push/subscriptions takes browser Web Push keys (endpoint, auth, p256dh);
 * it is bound in the contract test and listed for cleanup only — the app
 * never registers a web subscription.
 */

import type {ApiResult} from '../../api/client';
import type {Schemas} from '../../api/generated';
import {parseResult} from '../../api/parse';
import {API_PATHS, apiPaths} from '../../config/api';
import {sessionManager} from '../../session';

import {
  AckSchema,
  AnnouncementPrefsSchema,
  AnnouncementsSchema,
  ConsentsSchema,
  DeviceSchema,
  DevicesSchema,
  MuteSchema,
  MutesSchema,
  NotificationOpenSchema,
  NotificationPageSchema,
  PushReceiptSchema,
  NotificationSchema,
  PreferencesSchema,
  PushStatusSchema,
  QuietHoursSchema,
  ReadAllSchema,
  UnreadByWorkspaceSchema,
  UnreadCountSchema,
  type AnnouncementPrefs,
  type Device,
  type Mute,
  type NotificationOpenResult,
  type NotificationPage,
  type Preferences,
  type PushStatus,
  type QuietHours,
  type UnreadByWorkspace,
} from './schemas';

type Q = Record<string, string | number | boolean | undefined>;

function withQuery(path: string, q?: Q): string {
  if (q == null) {
    return path;
  }
  const qs = Object.entries(q)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return qs ? `${path}?${qs}` : path;
}

const req = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown, signal?: AbortSignal): Promise<ApiResult<unknown>> =>
  sessionManager.performProtectedRequest<unknown>(path, {method, ...(body !== undefined ? {body} : {}), ...(signal != null ? {signal} : {})});

// ------------------------------------------------------------ inbox

/** Server filters (NotificationQueryDto); the inbox tabs map onto these. */
export type InboxView = 'all' | 'unread' | 'mentions' | 'important' | 'needs_ack';

export interface InboxQuery {
  /** Server-side views (Engine V2); `all` is sent as no view. */
  view?: InboxView;
  unreadOnly?: boolean;
  isArchived?: boolean;
  category?: string;
  workspaceId?: string;
  search?: string;
  limit: number;
  offset: number;
}

export async function loadInbox(q: InboxQuery, signal?: AbortSignal): Promise<ApiResult<NotificationPage>> {
  return parseResult(
    await req(
      'GET',
      withQuery(API_PATHS.NOTIFICATIONS, {
        ...q,
        view: q.view != null && q.view !== 'all' ? q.view : undefined,
        unreadOnly: q.unreadOnly === true ? true : undefined,
        isArchived: q.isArchived === true ? true : undefined,
      }),
      undefined,
      signal,
    ),
    NotificationPageSchema,
  );
}

export async function loadUnreadCount(workspaceId?: string, signal?: AbortSignal): Promise<ApiResult<number>> {
  const r = parseResult(await req('GET', withQuery(API_PATHS.NOTIFICATIONS_UNREAD_COUNT, {workspaceId}), undefined, signal), UnreadCountSchema);
  return r.ok ? {ok: true, status: r.status, data: r.data.unreadCount} : r;
}

export async function loadUnreadByWorkspace(signal?: AbortSignal): Promise<ApiResult<UnreadByWorkspace>> {
  return parseResult(await req('GET', API_PATHS.NOTIFICATIONS_UNREAD_BY_WORKSPACE, undefined, signal), UnreadByWorkspaceSchema);
}

export type NotificationAction = 'read' | 'unread' | 'archive' | 'restore';

export async function actOnNotification(id: string, action: NotificationAction): Promise<ApiResult<unknown>> {
  return parseResult(await req('POST', apiPaths.notificationAction(id, action)), NotificationSchema);
}

export async function snoozeNotification(id: string, until: Date | null): Promise<ApiResult<unknown>> {
  if (until == null) {
    return parseResult(await req('DELETE', apiPaths.notificationAction(id, 'snooze')), NotificationSchema);
  }
  const body: Schemas['SnoozeNotificationDto'] = {snoozedUntil: until.toISOString()};
  return parseResult(await req('POST', apiPaths.notificationAction(id, 'snooze'), body), NotificationSchema);
}

export async function acknowledgeNotification(id: string): Promise<ApiResult<unknown>> {
  return parseResult(await req('POST', apiPaths.notificationAction(id, 'acknowledge')), NotificationSchema);
}

export async function openNotification(id: string): Promise<ApiResult<NotificationOpenResult>> {
  return parseResult(await req('POST', apiPaths.notificationAction(id, 'open')), NotificationOpenSchema);
}

export async function loadMutes(workspaceId?: string): Promise<ApiResult<Mute[]>> {
  return parseResult(await req('GET', withQuery(API_PATHS.NOTIFICATIONS_MUTES, {workspaceId})), MutesSchema);
}

export type MutableResourceType = Schemas['CreateNotificationMuteDto']['resourceType'];
export const MUTABLE_RESOURCE_TYPES: ReadonlyArray<MutableResourceType> = ['TASK', 'PROJECT', 'APPROVAL', 'IDEA', 'DEPARTMENT'];

export async function muteItem(input: {workspaceId: string; resourceType: MutableResourceType; resourceId: string}): Promise<ApiResult<Mute>> {
  const body: Schemas['CreateNotificationMuteDto'] = input;
  return parseResult(await req('POST', API_PATHS.NOTIFICATIONS_MUTES, body), MuteSchema);
}

export async function unmuteItem(muteId: string): Promise<ApiResult<unknown>> {
  return parseResult(await req('DELETE', apiPaths.notificationMute(muteId)), AckSchema);
}

/** App receipt: the only thing that marks a push as delivered on the server. */
export async function confirmPushReceipt(deliveryId: string): Promise<ApiResult<{confirmed: boolean; status: string}>> {
  const body: Schemas['PushReceiptDto'] = {deliveryId};
  return parseResult(await req('POST', API_PATHS.NOTIFICATIONS_PUSH_RECEIPTS, body), PushReceiptSchema);
}

export async function markAllRead(workspaceId?: string): Promise<ApiResult<{count: number}>> {
  const r = parseResult(await req('POST', withQuery(API_PATHS.NOTIFICATIONS_READ_ALL, {workspaceId})), ReadAllSchema);
  return r.ok ? {ok: true, status: r.status, data: {count: r.data.count}} : r;
}

// ------------------------------------------------------------ preferences

export async function loadPreferences(workspaceId?: string): Promise<ApiResult<Preferences>> {
  return parseResult(await req('GET', withQuery(API_PATHS.NOTIFICATIONS_PREFERENCES, {workspaceId})), PreferencesSchema);
}

export async function setPreference(item: {category: string; channel: 'IN_APP' | 'EMAIL' | 'WHATSAPP' | 'MOBILE_PUSH'; enabled: boolean; workspaceId?: string | null}): Promise<ApiResult<Preferences>> {
  const body = {category: item.category, channel: item.channel, enabled: item.enabled, eventKey: '*', ...(item.workspaceId != null ? {workspaceId: item.workspaceId} : {})} as unknown as Schemas['UpdateNotificationPreferencesDto'];
  return parseResult(await req('PATCH', API_PATHS.NOTIFICATIONS_PREFERENCES, body), PreferencesSchema);
}

export async function loadQuietHours(): Promise<ApiResult<QuietHours>> {
  return parseResult(await req('GET', API_PATHS.NOTIFICATIONS_QUIET_HOURS), QuietHoursSchema);
}

export async function saveQuietHours(q: {enabled: boolean; startTime: string; endTime: string; timezone: string}): Promise<ApiResult<QuietHours>> {
  const body: Schemas['UpdateQuietHoursDto'] = q;
  return parseResult(await req('PATCH', API_PATHS.NOTIFICATIONS_QUIET_HOURS, body), QuietHoursSchema);
}

export async function loadConsents(): Promise<ApiResult<ReadonlyArray<import('./schemas').Consent>>> {
  return parseResult(await req('GET', API_PATHS.NOTIFICATIONS_CONSENTS), ConsentsSchema);
}

export async function setConsent(channel: 'WHATSAPP' | 'EMAIL' | 'MOBILE_PUSH', optedIn: boolean): Promise<ApiResult<unknown>> {
  const body = {channel, status: optedIn ? 'OPTED_IN' : 'OPTED_OUT'} as Schemas['UpdateConsentDto'];
  return parseResult(await req('PUT', API_PATHS.NOTIFICATIONS_CONSENTS, body), AckSchema);
}

// ------------------------------------------------------------ push / devices

export async function loadPushStatus(): Promise<ApiResult<PushStatus>> {
  return parseResult(await req('GET', API_PATHS.NOTIFICATIONS_PUSH_STATUS), PushStatusSchema);
}

export async function loadDevices(): Promise<ApiResult<Device[]>> {
  return parseResult(await req('GET', API_PATHS.NOTIFICATIONS_DEVICES), DevicesSchema);
}

export async function registerDevice(input: {
  platform: 'IOS' | 'ANDROID';
  providerType: 'FCM' | 'APNS';
  token: string;
  deviceName?: string;
  osVersion?: string;
  appVersion?: string;
  installationId?: string;
  environment?: 'development' | 'staging' | 'production';
}): Promise<ApiResult<Device>> {
  const body: Schemas['RegisterDeviceTokenDto'] = input;
  return parseResult(await req('POST', API_PATHS.NOTIFICATIONS_DEVICES, body), DeviceSchema);
}

export async function unregisterDevice(id: string, signal?: AbortSignal): Promise<ApiResult<unknown>> {
  return parseResult(await req('DELETE', apiPaths.notificationDevice(id), undefined, signal), AckSchema);
}

// ------------------------------------------------------------ announcements

export async function loadAnnouncements(signal?: AbortSignal): Promise<ApiResult<ReadonlyArray<import('./schemas').Announcement>>> {
  return parseResult(await req('GET', API_PATHS.ME_ANNOUNCEMENTS, undefined, signal), AnnouncementsSchema);
}

export async function dismissAnnouncement(id: string): Promise<ApiResult<unknown>> {
  return parseResult(await req('POST', apiPaths.announcementDismiss(id)), AckSchema);
}

export async function loadAnnouncementPrefs(): Promise<ApiResult<AnnouncementPrefs>> {
  return parseResult(await req('GET', API_PATHS.ME_ANNOUNCEMENTS_PREFERENCES), AnnouncementPrefsSchema);
}

/** saas/customer ConsentDto {category, channel, state} — not described in the contract (empty schema). */
export async function setAnnouncementPref(category: 'PROMOTION' | 'ANNOUNCEMENT', channel: 'EMAIL' | 'WHATSAPP', on: boolean): Promise<ApiResult<AnnouncementPrefs>> {
  return parseResult(await req('POST', API_PATHS.ME_ANNOUNCEMENTS_PREFERENCES, {category, channel, state: on ? 'ON' : 'OFF'}), AnnouncementPrefsSchema);
}
