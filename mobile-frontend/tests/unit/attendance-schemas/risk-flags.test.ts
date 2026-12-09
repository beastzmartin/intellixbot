/**
 * MOB-ATT-001: records without a punch (absent, weekly off, leave) keep
 * riskFlags = null on the server; the app must read them, not reject them.
 */

import {
  AttendanceListSchema,
  AttendanceRecordSchema,
  VerificationTimelineSchema,
} from '../../../src/features/attendance/api';

const RECORD = {id: 'r1', userId: 'u1', date: '2026-12-09', status: 'ABSENT', checkInAt: null, checkOutAt: null};

describe('attendance riskFlags', () => {
  it('reads riskFlags = null as no flags', () => {
    expect(AttendanceRecordSchema.parse({...RECORD, riskFlags: null}).riskFlags).toEqual([]);
  });

  it('reads a missing riskFlags as no flags', () => {
    expect(AttendanceRecordSchema.parse(RECORD).riskFlags).toEqual([]);
  });

  it('keeps flags the server sends', () => {
    expect(AttendanceRecordSchema.parse({...RECORD, status: 'PRESENT', riskFlags: ['MOCK_LOCATION']}).riskFlags).toEqual([
      'MOCK_LOCATION',
    ]);
  });

  it('still rejects a malformed value', () => {
    expect(AttendanceRecordSchema.safeParse({...RECORD, riskFlags: 'MOCK_LOCATION'}).success).toBe(false);
  });

  it('parses a list mixing punched and unpunched days', () => {
    const list = AttendanceListSchema.parse([
      {...RECORD, riskFlags: null},
      {...RECORD, id: 'r2', status: 'PRESENT', riskFlags: []},
    ]);
    expect(list.map(r => r.riskFlags)).toEqual([[], []]);
  });

  it('verification timeline accepts riskFlags = null', () => {
    expect(VerificationTimelineSchema.shape.riskFlags.parse(null)).toEqual([]);
  });
});
