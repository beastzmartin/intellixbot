/**
 * Location Intelligence bindings (backend location-intel.controller.ts).
 *
 * The server decides everything that matters: whether recording is allowed right now (module, policy,
 * consent, pause, schedule), which readings are kept, and who may see what. The app only records
 * while the server says it may, and shows the employee exactly what was recorded.
 */

import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

const nstr = z.string().nullable();
const nnum = z.number().nullable();

export const LIVE_STATUSES = ['MOVING', 'STATIONARY', 'OFFLINE', 'PAUSED', 'UNAVAILABLE', 'OUTSIDE_SCHEDULE'] as const;

const WindowSchema = z.object({day: z.number(), start: z.string(), end: z.string()});

export const DecisionSchema = z.object({
  moduleActive: z.boolean(),
  eligible: z.boolean(),
  policy: z
    .object({
      id: z.string(),
      name: z.string(),
      description: nstr,
      scheduleType: z.string(),
      schedule: z.object({timezone: z.string().nullable().optional(), windows: z.array(WindowSchema)}).nullable(),
      movingIntervalSeconds: z.number(),
      stationaryIntervalSeconds: z.number(),
      matchedBy: z.string(),
    })
    .nullable(),
  consent: z.object({status: z.string(), version: nnum, current: z.boolean(), decidedAt: nstr}),
  disclosure: z.object({version: z.number(), text: z.string()}),
  paused: z.boolean(),
  authorisedNow: z.boolean(),
  reason: nstr,
  timezone: z.string(),
});
export type TrackingDecision = z.infer<typeof DecisionSchema>;

export const MeSchema = z.object({
  tracking: DecisionSchema,
  liveStatus: z.string(),
  stale: z.boolean(),
  settings: z.object({
    movingIntervalSeconds: z.number(),
    stationaryIntervalSeconds: z.number(),
    maxAccuracyMeters: z.number(),
    retentionDays: z.number(),
    allowEmployeePause: z.boolean(),
    managerVisibility: z.string(),
  }),
  lastReading: z
    .object({recordedAt: z.string(), latitude: nnum, longitude: nnum, accuracyMeters: nnum, source: nstr})
    .nullable(),
  lastSyncAt: nstr,
  deviceStatus: nstr,
  pausedReason: nstr,
  readingsLast24h: z.number(),
  pendingGapReports: z.number(),
  serverTime: z.string(),
});
export type MeResponse = z.infer<typeof MeSchema>;

export const IngestResultSchema = z.object({
  received: z.number(),
  accepted: z.number(),
  duplicates: z.number(),
  rejected: z.record(z.number()),
  settledClientPointIds: z.array(z.string()),
  tracking: DecisionSchema,
  intervals: z.object({movingSeconds: z.number(), stationarySeconds: z.number()}).nullable(),
  serverTime: z.string(),
});
export type IngestResult = z.infer<typeof IngestResultSchema>;

const TimelineItemSchema = z
  .object({
    kind: z.enum(['STOP', 'JOURNEY', 'MISSING']),
    startedAt: z.string().optional(),
    endedAt: z.string().optional(),
    fromAt: z.string().optional(),
    toAt: z.string().optional(),
    durationSeconds: z.number(),
    distanceMeters: z.number().optional(),
    latitude: z.number().optional(),
    longitude: z.number().optional(),
    pointCount: z.number().optional(),
  })
  .passthrough();
export type TimelineItem = z.infer<typeof TimelineItemSchema>;

export const HistorySchema = z.object({
  range: z.object({from: z.string(), to: z.string()}),
  truncated: z.boolean(),
  points: z.array(z.object({id: z.string(), t: z.string(), lat: z.number(), lng: z.number(), acc: z.number(), flags: z.array(z.string())}).passthrough()),
  timeline: z.object({
    items: z.array(TimelineItemSchema),
    totals: z.object({
      distanceMeters: z.number(),
      journeys: z.number(),
      stops: z.number(),
      movingSeconds: z.number(),
      missingSeconds: z.number(),
      recordedPoints: z.number(),
      lowAccuracyPoints: z.number(),
      flaggedPoints: z.number(),
    }).passthrough(),
  }),
  visits: z.array(
    z.object({id: z.string(), placeName: z.string(), enteredAt: z.string(), exitedAt: nstr, durationSeconds: nnum, status: z.string()}).passthrough(),
  ),
  attendanceStamps: z.array(z.object({id: z.string(), phase: z.string(), recordedAt: z.string(), placeName: nstr, insidePlace: z.boolean().nullable()}).passthrough()),
}).passthrough();
export type HistoryResponse = z.infer<typeof HistorySchema>;

export const GapSchema = z.object({
  id: z.string(),
  fromAt: z.string(),
  toAt: z.string(),
  reason: z.string(),
  note: nstr,
  status: z.string(),
  reviewNote: nstr,
}).passthrough();
export type GapReport = z.infer<typeof GapSchema>;

export const LivePersonSchema = z.object({
  userId: z.string(),
  name: z.string(),
  departments: z.array(z.object({id: z.string(), name: z.string()})),
  status: z.string(),
  stale: z.boolean(),
  lowAccuracy: z.boolean(),
  location: z
    .object({latitude: z.number(), longitude: z.number(), accuracyMeters: z.number(), recordedAt: z.string(), speedMps: nnum})
    .passthrough()
    .nullable(),
  batteryPct: nnum,
  deviceStatus: nstr,
  policyName: nstr,
  pauseReason: nstr,
}).passthrough();
export type LivePerson = z.infer<typeof LivePersonSchema>;

export const LiveSchema = z.object({
  generatedAt: z.string(),
  staleAfterSeconds: z.number(),
  counts: z.record(z.number()),
  people: z.array(LivePersonSchema),
});
export type LiveResponse = z.infer<typeof LiveSchema>;

const path = (scope: ConfirmedScope, sub: string) => apiPaths.locationIntel(scope.workspaceId, sub);

export function fetchMe(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<MeResponse> | null> {
  return scopedRead(scope, path(scope, 'me'), MeSchema, {signal});
}

export function fetchMyHistory(scope: ConfirmedScope, from: string, to: string, signal?: AbortSignal): Promise<ApiResult<HistoryResponse> | null> {
  return scopedRead(scope, path(scope, 'me/history'), HistorySchema, {signal, query: {from, to}});
}

/**
 * GET people/{userId}/history — one person's journey in the manager's scope (location_intel.history_view).
 * The server checks scope for that person and writes an audit event for every view by someone else.
 */
export function fetchPersonHistory(scope: ConfirmedScope, userId: string, from: string, to: string, signal?: AbortSignal): Promise<ApiResult<HistoryResponse> | null> {
  return scopedRead(scope, path(scope, `people/${encodeURIComponent(userId)}/history`), HistorySchema, {signal, query: {from, to}});
}

export function fetchMyGaps(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<GapReport[]> | null> {
  return scopedRead(scope, path(scope, 'me/gaps'), z.array(GapSchema), {signal});
}

export function fetchLive(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<LiveResponse> | null> {
  return scopedRead(scope, path(scope, 'live'), LiveSchema, {signal});
}

export interface OutgoingPoint {
  clientPointId: string;
  recordedAt: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  source: 'GPS' | 'BROWSER';
  isMocked?: boolean;
}

export function uploadPoints(scope: ConfirmedScope, points: OutgoingPoint[], devicePlatform: string): Promise<ScopedWriteResult<IngestResult>> {
  return scopedWrite(scope, path(scope, 'me/points'), IngestResultSchema, {method: 'POST', body: {points, devicePlatform}, timeout: 30_000});
}

export function reportDeviceStatus(scope: ConfirmedScope, status: string, devicePlatform: string): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, path(scope, 'me/device-status'), z.unknown(), {method: 'POST', body: {status, devicePlatform}});
}

export function setConsent(scope: ConfirmedScope, granted: boolean, disclosureVersion: number, platform: string): Promise<ScopedWriteResult<TrackingDecision>> {
  return scopedWrite(scope, path(scope, 'me/consent'), DecisionSchema, {method: 'POST', body: {granted, disclosureVersion, platform}});
}

export function pauseTracking(scope: ConfirmedScope, reason?: string): Promise<ScopedWriteResult<TrackingDecision>> {
  return scopedWrite(scope, path(scope, 'me/pause'), DecisionSchema, {method: 'POST', body: reason ? {reason} : {}});
}

export function resumeTracking(scope: ConfirmedScope): Promise<ScopedWriteResult<TrackingDecision>> {
  return scopedWrite(scope, path(scope, 'me/resume'), DecisionSchema, {method: 'POST', body: {}});
}

export function reportGap(scope: ConfirmedScope, body: {fromAt: string; toAt: string; reason: string; note?: string}): Promise<ScopedWriteResult<GapReport>> {
  return scopedWrite(scope, path(scope, 'me/gaps'), GapSchema, {method: 'POST', body});
}

export const REASON_TEXT: Record<string, string> = {
  MODULE_OFF: 'Location Intelligence is off in this workspace',
  NOT_ELIGIBLE: 'Your role is not included in location tracking',
  NO_POLICY: 'No tracking policy applies to you',
  NO_CONSENT: 'Waiting for your agreement to the disclosure',
  PAUSED: 'You paused tracking',
  OUTSIDE_SCHEDULE: 'Outside your tracking schedule',
  NOT_CHECKED_IN: 'Starts when you check in for attendance',
  NO_ACTIVE_TASK: 'Starts when you check in to a location task',
};

export const STATUS_TEXT: Record<string, string> = {
  MOVING: 'Moving',
  STATIONARY: 'Stationary',
  OFFLINE: 'Offline',
  PAUSED: 'Paused',
  UNAVAILABLE: 'Unavailable',
  OUTSIDE_SCHEDULE: 'Off schedule',
};

export const SCHEDULE_TEXT: Record<string, string> = {
  WORKING_HOURS: 'Working hours',
  ATTENDANCE: 'While checked in',
  TASK: 'During location tasks',
  CUSTOM: 'Custom schedule',
};
