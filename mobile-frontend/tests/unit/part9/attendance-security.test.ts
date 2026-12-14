import {wallTimeToUtcIso} from '../../../src/components/dates';
import {toApiPlatform} from '../../../src/features/attendance/attendanceOfflineService';
import {computeLiveWorkTimers} from '../../../src/features/attendance/timer';
import type {AttendanceRecord} from '../../../src/features/attendance/api';

describe('attendance times, platforms and missing punches (DEC-364)', () => {
  it('reads a typed time in the workspace timezone', () => {
    expect(wallTimeToUtcIso('2026-12-10', '18:15', 'Asia/Kolkata')).toBe('2026-12-10T12:45:00.000Z');
    expect(wallTimeToUtcIso('2026-03-08', '09:00', 'America/New_York')).toBe('2026-03-08T13:00:00.000Z');
    expect(wallTimeToUtcIso('2026-12-10', '06:00', 'Asia/Kolkata', '2026-12-10T16:30:00.000Z')).toBe('2026-12-11T00:30:00.000Z');
  });

  it('guesses nothing without a time or a timezone', () => {
    expect(wallTimeToUtcIso('2026-12-10', '', 'Asia/Kolkata')).toBeUndefined();
    expect(wallTimeToUtcIso('2026-12-10', '18:15', null)).toBeUndefined();
    expect(wallTimeToUtcIso('2026-02-30', '18:15', 'UTC')).toBeUndefined();
  });

  it('sends the platform names the API knows, also for punches queued by older versions', () => {
    expect(['ios', 'android', 'IOS', undefined, 'macos'].map(toApiPlatform)).toEqual(['IOS', 'ANDROID', 'IOS', undefined, undefined]);
  });

  it('stops the clock on a forgotten check-out', () => {
    const startedAt = '2026-12-10T04:00:00.000Z';
    const record = {
      id: 'r',
      date: '2026-12-10T00:00:00.000Z',
      status: 'PRESENT',
      checkInAt: startedAt,
      checkOutAt: null,
      liveState: 'MISSING_PUNCH',
      sessions: [{id: 's', sessionType: 'WORK', startedAt, endedAt: null}],
    } as unknown as AttendanceRecord;
    const timers = computeLiveWorkTimers({record, nowMs: Date.parse('2026-12-12T04:00:00.000Z')});
    expect(timers.liveState).toBe('MISSING_PUNCH');
    expect(timers.currentSessionElapsedMs).toBe(0);
  });
});
