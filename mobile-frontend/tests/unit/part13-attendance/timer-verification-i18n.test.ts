import {formatTime, formatWorkspaceHeaderClock, dayKeyInTimeZone} from '../../../src/components/dates';
import type {AttendanceRecord} from '../../../src/features/attendance/api';
import {
  computeLiveWorkTimers,
  createClockAnchor,
  formatHoursMinutes,
  formatTimerDuration,
  getAnchoredNowMs,
} from '../../../src/features/attendance/timer';
import {evaluateVerificationRequirements} from '../../../src/features/attendance/verification';
import {displayPrefsStore, translate} from '../../../src/i18n';

describe('Attendance multi-session timer, verification combinations & i18n', () => {
  afterEach(() => {
    displayPrefsStore.resetAll();
  });

  it('computes accurate multi-session worked duration excluding inter-session gaps and breaks', () => {
    const rec: AttendanceRecord = {
      id: 'rec-1',
      date: '2026-12-08T00:00:00.000Z',
      status: 'PRESENT',
      workMode: 'ON_SITE',
      checkInAt: '2026-12-08T09:00:00.000Z',
      checkOutAt: null,
      liveState: 'WORKING',
      approvedOvertimeMinutes: 15,
      sessions: [
        {
          id: 's1',
          sessionType: 'WORK',
          startedAt: '2026-12-08T09:00:00.000Z',
          endedAt: '2026-12-08T12:00:00.000Z', // 3h closed work
        },
        {
          id: 'b1',
          sessionType: 'BREAK',
          breakCategory: 'LUNCH',
          startedAt: '2026-12-08T12:00:00.000Z',
          endedAt: '2026-12-08T13:00:00.000Z', // 1h closed break
        },
        // 13:00 -> 14:00 = 1h unpaid inter-session gap (must NOT count)
        {
          id: 's2',
          sessionType: 'WORK',
          startedAt: '2026-12-08T14:00:00.000Z',
          endedAt: null, // open session at 15:30 = 1h 30m
        },
      ],
    };

    const nowMs = Date.parse('2026-12-08T15:30:00.000Z');
    const snap = computeLiveWorkTimers({
      record: rec,
      nowMs,
      shiftExpectedMinutes: 480,
    });

    // Total worked = 3h + 1h 30m = 4h 30m (270m), NOT 6h 30m from firstCheckInAt!
    expect(snap.liveState).toBe('WORKING');
    expect(snap.workedMinutes).toBe(270);
    expect(formatTimerDuration(snap.workedMs)).toBe('04:30:00');
    expect(formatTimerDuration(snap.currentSessionElapsedMs)).toBe('01:30:00');
    expect(snap.breakMinutes).toBe(60);
    expect(snap.approvedOvertimeMinutes).toBe(15);
    expect(formatHoursMinutes(snap.workedMinutes)).toBe('4h 30m');
  });

  it('tracks live break timer separately and detects server clock skew', () => {
    const rec: AttendanceRecord = {
      id: 'rec-2',
      date: '2026-12-08T00:00:00.000Z',
      status: 'PRESENT',
      workMode: 'ON_SITE',
      checkInAt: '2026-12-08T09:00:00.000Z',
      checkOutAt: null,
      liveState: 'ON_BREAK',
      sessions: [
        {
          id: 's1',
          sessionType: 'WORK',
          startedAt: '2026-12-08T09:00:00.000Z',
          endedAt: '2026-12-08T13:00:00.000Z',
        },
        {
          id: 'b1',
          sessionType: 'BREAK',
          breakCategory: 'LUNCH',
          startedAt: '2026-12-08T13:00:00.000Z',
          endedAt: null,
        },
      ],
    };

    const anchor = createClockAnchor('2026-12-08T13:20:00.000Z', Date.parse('2026-12-08T13:10:00.000Z'), 1000);
    expect(anchor?.hasLargeSkew).toBe(true);
    const anchoredNow = getAnchoredNowMs(anchor, 0, 61_000); // +60s monotonic elapsed

    const snap = computeLiveWorkTimers({
      record: rec,
      nowMs: anchoredNow,
      shiftExpectedMinutes: 480,
    });
    expect(snap.liveState).toBe('ON_BREAK');
    expect(snap.workedMinutes).toBe(240);
    expect(formatTimerDuration(snap.currentBreakElapsedMs)).toBe('00:21:00');
  });

  it('evaluates AND/OR verification combinations and blocks denied permissions cleanly', () => {
    const combinations = {
      ON_SITE: [
        ['GPS', 'SELFIE'],
        ['QR'],
      ],
    };

    const blockedRes = evaluateVerificationRequirements({
      workMode: 'ON_SITE',
      action: 'CHECK_IN',
      online: true,
      verificationCombinations: combinations,
      gpsStatus: 'denied',
      selfieStatus: 'granted',
      qrScanned: false,
    });
    expect(blockedRes.canPunchNow).toBe(false);
    // QR branch is still unblocked so user can initiate punch via QR
    expect(blockedRes.canInitiatePunch).toBe(true);
    expect(blockedRes.combinations[0]?.blocked).toBe(true);
    expect(blockedRes.combinations[1]?.blocked).toBe(false);

    const qrRes = evaluateVerificationRequirements({
      workMode: 'ON_SITE',
      action: 'CHECK_IN',
      online: true,
      verificationCombinations: combinations,
      gpsStatus: 'denied',
      qrScanned: true,
    });
    expect(qrRes.canPunchNow).toBe(true);
    expect(qrRes.satisfiedCombinationIndex).toBe(1);

    const offlineDisallowed = evaluateVerificationRequirements({
      workMode: 'ON_SITE',
      action: 'CHECK_IN',
      online: false,
      allowOfflineCheckIn: false,
    });
    expect(offlineDisallowed.canPunchNow).toBe(false);
    expect(offlineDisallowed.canInitiatePunch).toBe(false);
  });

  it('switches locale en/hi and honors workspace timezone & 12H/24H format', () => {
    expect(translate('attendance.checkIn')).toBe('Check in');
    displayPrefsStore.update({locale: 'hi', timeFormat: '24H', workspaceTimezone: 'Asia/Tokyo'});
    expect(translate('attendance.checkIn')).toBe('चेक-इन करें');

    const iso = '2026-12-08T01:05:00.000Z';
    expect(dayKeyInTimeZone(new Date('2026-12-08T16:30:00.000Z'), 'Asia/Tokyo')).toBe('2026-12-09');
    expect(formatTime(iso, {timeZone: 'Asia/Tokyo', hour12: false})).toMatch(/10:05/);
    const header = formatWorkspaceHeaderClock(Date.parse(iso), 'Asia/Tokyo');
    expect(header.timeZoneLabel).toBe('Asia/Tokyo');
    expect(header.timeLabel).toMatch(/10:05/);
  });
});
