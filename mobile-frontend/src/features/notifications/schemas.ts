/**
 * Repo unit 13 — notification, push and announcement response schemas.
 * Confirmed against an isolated live API before writing
 * (notifications.service.ts, notification-preferences, device registry,
 * saas/platform/announcements.service.ts). Schemas drop the actor's phone
 * number, recipient ids, rule/escalation ids and deduplication keys.
 */

import {z} from 'zod';

const str = z.string();
const nstr = z.string().nullable().optional();

export const NotificationSchema = z.object({
  id: str,
  workspaceId: nstr,
  organizationId: nstr,
  eventKey: nstr,
  type: str,
  category: str,
  resourceType: nstr,
  resourceId: nstr,
  title: str,
  body: nstr,
  priority: nstr,
  isMandatory: z.boolean().optional(),
  requiresAck: z.boolean().optional(),
  acknowledgedAt: nstr,
  deepLink: nstr,
  readAt: nstr,
  archivedAt: nstr,
  snoozedUntil: nstr,
  createdAt: str,
  actorName: nstr,
  actor: z.object({id: str, displayName: nstr, avatarUrl: nstr}).nullable().optional(),
});
export type AppNotification = z.infer<typeof NotificationSchema>;

export const NotificationPageSchema = z.object({
  data: z.array(NotificationSchema),
  meta: z.object({total: z.number(), limit: z.number(), offset: z.number()}),
});
export type NotificationPage = z.infer<typeof NotificationPageSchema>;

export const UnreadCountSchema = z.object({unreadCount: z.number()});
export const UnreadByWorkspaceSchema = z.object({total: z.number(), byWorkspace: z.record(z.number())});
export type UnreadByWorkspace = z.infer<typeof UnreadByWorkspaceSchema>;
export const ReadAllSchema = z.object({success: z.boolean(), count: z.number()});

export const QuietHoursSchema = z.object({
  enabled: z.boolean(),
  startTime: str,
  endTime: str,
  daysOfWeek: nstr,
  timezone: str,
  dndUntil: nstr,
  weekendPreference: nstr,
  digestEnabled: z.boolean().optional(),
  digestFrequency: nstr,
  digestTime: nstr,
  soundEnabled: z.boolean().optional(),
});
export type QuietHours = z.infer<typeof QuietHoursSchema>;

export const PreferenceRowSchema = z.object({
  workspaceId: nstr,
  eventKey: str,
  category: str,
  channel: str,
  enabled: z.boolean(),
  deliveryFrequency: nstr,
});
export type PreferenceRow = z.infer<typeof PreferenceRowSchema>;

export const PreferencesSchema = z.object({
  workspaceId: nstr,
  quietHours: QuietHoursSchema.nullable().optional(),
  rawPreferences: z.array(PreferenceRowSchema),
});
export type Preferences = z.infer<typeof PreferencesSchema>;

export const ConsentSchema = z.object({workspaceId: nstr, channel: str, category: nstr, status: str});
export const ConsentsSchema = z.array(ConsentSchema);
export type Consent = z.infer<typeof ConsentSchema>;

export const PushStatusSchema = z.object({webPushEnabled: z.boolean(), mobilePushEnabled: z.boolean(), vapidPublicKey: z.string().nullable().optional()});
export type PushStatus = z.infer<typeof PushStatusSchema>;

export const DeviceSchema = z.object({
  id: str,
  platform: str,
  providerType: nstr,
  deviceName: nstr,
  deviceModel: nstr,
  osVersion: nstr,
  appVersion: nstr,
  environment: nstr,
  status: str,
  lastSeenAt: nstr,
  createdAt: str,
});
export const DevicesSchema = z.array(DeviceSchema);
export type Device = z.infer<typeof DeviceSchema>;

export const AnnouncementSchema = z.object({id: str, type: nstr, title: str, body: nstr, actionUrl: nstr});
export const AnnouncementsSchema = z.array(AnnouncementSchema);
export type Announcement = z.infer<typeof AnnouncementSchema>;

export const AnnouncementPrefsSchema = z.array(z.object({channel: str, category: str, enabled: z.boolean()}));
export type AnnouncementPrefs = z.infer<typeof AnnouncementPrefsSchema>;

export const AckSchema = z.unknown();

export const MuteSchema = z.object({
  id: str,
  workspaceId: str,
  resourceType: str,
  resourceId: str,
  mutedUntil: nstr,
  createdAt: str,
  label: nstr,
});
export const MutesSchema = z.array(MuteSchema);
export type Mute = z.infer<typeof MuteSchema>;

export const PushReceiptSchema = z.object({confirmed: z.boolean(), status: str});

export const NotificationOpenSchema = z.object({
  authorized: z.boolean().optional(),
  deepLink: nstr,
  workspaceId: nstr,
  resourceType: nstr,
  resourceId: nstr,
});
export type NotificationOpenResult = z.infer<typeof NotificationOpenSchema>;
