import type {AttendanceRecord, AttendanceSession} from './api';

export interface ClockAnchor {
  readonly serverEpochMs: number;
  readonly anchorMonotonicMs: number;
  readonly clockSkewMs: number;
  readonly hasLargeSkew: boolean;
}

export interface LiveWorkTimerSnapshot {
  readonly liveState: 'NOT_CHECKED_IN' | 'WORKING' | 'ON_BREAK' | 'CHECKED_OUT' | 'MISSING_PUNCH';
  readonly workedMs: number;
  readonly workedMinutes: number;
  readonly breakMs: number;
  readonly breakMinutes: number;
  readonly currentSessionElapsedMs: number;
  readonly currentBreakElapsedMs: number;
  readonly targetMinutes: number;
  readonly remainingMs: number;
  readonly progressRatio: number;
  readonly rawOvertimeMs: number;
  readonly approvedOvertimeMinutes: number;
  readonly sessionCount: number;
  readonly breakCount: number;
  readonly activeSessionStartedAt: string | null;
  readonly activeBreakStartedAt: string | null;
}

function getMonotonicMs(): number {
  const perf = (globalThis as {performance?: {now?: () => number}}).performance;
  if (perf != null && typeof perf.now === 'function') {
    return perf.now();
  }
  return Date.now();
}

/**
 * Anchors client display time to an authoritative server timestamp + monotonic delta
 * so live work/break timers remain immune to backwards manual device clock tampering.
 */
export function createClockAnchor(
  serverTimestamp: string | null | undefined,
  clientEpochMs: number = Date.now(),
  monotonicNowMs: number = getMonotonicMs(),
): ClockAnchor | null {
  if (!serverTimestamp) {
    return null;
  }
  const serverEpochMs = Date.parse(serverTimestamp);
  if (!Number.isFinite(serverEpochMs)) {
    return null;
  }
  const clockSkewMs = serverEpochMs - clientEpochMs;
  return {
    serverEpochMs,
    anchorMonotonicMs: monotonicNowMs,
    clockSkewMs,
    hasLargeSkew: Math.abs(clockSkewMs) > 90_000,
  };
}

export function getAnchoredNowMs(
  anchor: ClockAnchor | null,
  fallbackEpochMs: number = Date.now(),
  monotonicNowMs: number = getMonotonicMs(),
): number {
  if (anchor == null) {
    return fallbackEpochMs;
  }
  const elapsed = Math.max(0, monotonicNowMs - anchor.anchorMonotonicMs);
  return anchor.serverEpochMs + elapsed;
}

function parseEpoch(iso: string | null | undefined): number | null {
  if (!iso) {
    return null;
  }
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function isBreakSession(s: AttendanceSession): boolean {
  return s.sessionType.toUpperCase() === 'BREAK';
}

/**
 * Computes accurate multi-session work and break elapsed timers without inflating across
 * inter-session gaps or breaks.
 */
export function computeLiveWorkTimers(input: {
  readonly record?: AttendanceRecord | null | undefined;
  readonly nowMs: number;
  readonly shiftExpectedMinutes?: number | null | undefined;
  readonly optimisticBreakStartedAt?: string | null | undefined;
  readonly forceBreakEnded?: boolean | undefined;
}): LiveWorkTimerSnapshot {
  const rec = input.record ?? null;
  const nowMs = input.nowMs;
  const targetMinutes = input.shiftExpectedMinutes && input.shiftExpectedMinutes > 0 ? input.shiftExpectedMinutes : 480;
  const approvedOvertimeMinutes = Math.max(0, Number(rec?.approvedOvertimeMinutes ?? 0));

  if (rec == null) {
    return {
      liveState: 'NOT_CHECKED_IN',
      workedMs: 0,
      workedMinutes: 0,
      breakMs: 0,
      breakMinutes: 0,
      currentSessionElapsedMs: 0,
      currentBreakElapsedMs: 0,
      targetMinutes,
      remainingMs: targetMinutes * 60_000,
      progressRatio: 0,
      rawOvertimeMs: 0,
      approvedOvertimeMinutes: 0,
      sessionCount: 0,
      breakCount: 0,
      activeSessionStartedAt: null,
      activeBreakStartedAt: null,
    };
  }

  // The server decides when a check-in is too old to count. Its clock must not keep running on a forgotten check-out.
  const missingPunch =
    rec.liveState === 'MISSING_PUNCH' || (rec.discrepancyCode === 'MISSING_PUNCH' && rec.discrepancyStatus === 'OPEN');

  const sessions = Array.isArray(rec.sessions) ? rec.sessions : [];
  let closedWorkMs = 0;
  let closedBreakMs = 0;
  let activeWorkSession: AttendanceSession | null = null;
  let activeBreakSession: AttendanceSession | null = null;
  let workSessionCount = 0;
  let breakSessionCount = 0;

  for (const session of sessions) {
    const startMs = parseEpoch(session.startedAt);
    const endMs = parseEpoch(session.endedAt);
    if (isBreakSession(session)) {
      breakSessionCount += 1;
      if (startMs != null && endMs != null) {
        closedBreakMs += Math.max(0, endMs - startMs);
      } else if (startMs != null && session.endedAt == null) {
        activeBreakSession = session;
      } else if (typeof session.durationMinutes === 'number') {
        closedBreakMs += Math.max(0, session.durationMinutes * 60_000);
      }
    } else {
      workSessionCount += 1;
      if (startMs != null && endMs != null) {
        closedWorkMs += Math.max(0, endMs - startMs);
      } else if (startMs != null && session.endedAt == null) {
        activeWorkSession = missingPunch ? null : session;
      } else if (typeof session.durationMinutes === 'number') {
        closedWorkMs += Math.max(0, session.durationMinutes * 60_000);
      }
    }
  }

  let currentBreakElapsedMs = 0;
  let activeBreakStartedAt: string | null = null;
  if (!missingPunch && !input.forceBreakEnded && (activeBreakSession != null || input.optimisticBreakStartedAt != null)) {
    const breakStartIso = activeBreakSession?.startedAt ?? input.optimisticBreakStartedAt ?? null;
    const bStartMs = parseEpoch(breakStartIso);
    if (bStartMs != null) {
      currentBreakElapsedMs = Math.max(0, nowMs - bStartMs);
      activeBreakStartedAt = breakStartIso;
      if (activeBreakSession == null) {
        breakSessionCount += 1;
      }
    }
  }

  let currentSessionElapsedMs = 0;
  let activeSessionStartedAt: string | null = null;

  if (sessions.length > 0) {
    if (activeWorkSession != null) {
      const startMs = parseEpoch(activeWorkSession.startedAt);
      if (startMs != null) {
        const rawActive = Math.max(0, nowMs - startMs);
        // If an edge-case work session stayed open while a break was started, pause work growth during break.
        currentSessionElapsedMs =
          activeBreakStartedAt != null && activeBreakSession == null ? Math.max(0, rawActive - currentBreakElapsedMs) : rawActive;
        activeSessionStartedAt = activeWorkSession.startedAt;
      }
    } else if (
      rec.checkOutAt == null &&
      !missingPunch &&
      activeBreakStartedAt == null &&
      rec.liveState === 'WORKING' &&
      rec.checkInAt != null
    ) {
      const startMs = parseEpoch(rec.checkInAt);
      if (startMs != null && closedWorkMs === 0) {
        currentSessionElapsedMs = Math.max(0, nowMs - startMs - closedBreakMs);
        activeSessionStartedAt = rec.checkInAt;
      }
    }
  } else {
    // Legacy/compact record without expanded sessions[]
    const checkInMs = parseEpoch(rec.checkInAt);
    const checkOutMs = parseEpoch(rec.checkOutAt);
    const recordedBreakMs =
      (Number(rec.paidBreakMinutes ?? 0) + Number(rec.unpaidBreakMinutes ?? 0)) * 60_000;
    closedBreakMs = Math.max(0, recordedBreakMs);

    if (checkInMs != null && checkOutMs != null) {
      closedWorkMs =
        typeof rec.workMinutes === 'number' && rec.workMinutes > 0
          ? rec.workMinutes * 60_000
          : Math.max(0, checkOutMs - checkInMs - closedBreakMs);
      workSessionCount = 1;
    } else if (checkInMs != null && !missingPunch) {
      if (activeBreakStartedAt != null) {
        const bStart = parseEpoch(activeBreakStartedAt);
        closedWorkMs = bStart != null ? Math.max(0, bStart - checkInMs - closedBreakMs) : 0;
      } else {
        currentSessionElapsedMs = Math.max(0, nowMs - checkInMs - closedBreakMs);
        activeSessionStartedAt = rec.checkInAt ?? null;
      }
      workSessionCount = 1;
    }
  }

  const workedMs = Math.max(0, closedWorkMs + currentSessionElapsedMs);
  const breakMs = Math.max(0, closedBreakMs + currentBreakElapsedMs);
  const workedMinutes = Math.floor(workedMs / 60_000);
  const breakMinutes = Math.floor(breakMs / 60_000);
  const targetMs = targetMinutes * 60_000;
  const remainingMs = Math.max(0, targetMs - workedMs);
  const progressRatio = targetMs > 0 ? Math.min(1, workedMs / targetMs) : 0;
  const rawOvertimeMs = Math.max(0, workedMs - targetMs);

  let liveState: LiveWorkTimerSnapshot['liveState'] = 'NOT_CHECKED_IN';
  if (missingPunch) {
    liveState = 'MISSING_PUNCH';
  } else if (activeBreakStartedAt != null) {
    liveState = 'ON_BREAK';
  } else if (activeWorkSession != null || (rec.checkInAt != null && rec.checkOutAt == null && rec.liveState !== 'CHECKED_OUT')) {
    liveState = 'WORKING';
  } else if (rec.checkOutAt != null) {
    liveState = 'CHECKED_OUT';
  }

  return {
    liveState,
    workedMs,
    workedMinutes,
    breakMs,
    breakMinutes,
    currentSessionElapsedMs,
    currentBreakElapsedMs,
    targetMinutes,
    remainingMs,
    progressRatio,
    rawOvertimeMs,
    approvedOvertimeMinutes,
    sessionCount: Math.max(workSessionCount, rec.sessionCount ?? 0),
    breakCount: breakSessionCount,
    activeSessionStartedAt,
    activeBreakStartedAt,
  };
}

export function formatTimerDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

export function formatHoursMinutes(totalMinutes: number): string {
  const clamped = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  if (h === 0) {
    return `${m}m`;
  }
  if (m === 0) {
    return `${h}h`;
  }
  return `${h}h ${m}m`;
}
