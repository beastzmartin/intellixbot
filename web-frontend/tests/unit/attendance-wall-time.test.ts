import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wallTimeOf, wallTimeToUtcIso } from '../../src/lib/attendance/wallTime.ts';

test('a typed time is workspace time, not browser time and not UTC', () => {
  assert.equal(wallTimeToUtcIso('2026-12-10', '18:15', 'Asia/Kolkata'), '2026-12-10T12:45:00.000Z');
  assert.equal(wallTimeToUtcIso('2026-12-10', '00:30', 'Asia/Kolkata'), '2026-12-09T19:00:00.000Z');
  assert.equal(wallTimeToUtcIso('2026-07-01', '09:00', 'America/New_York'), '2026-07-01T13:00:00.000Z');
});
test('daylight-saving days use the offset of that moment', () => {
  assert.equal(wallTimeToUtcIso('2026-03-08', '09:00', 'America/New_York'), '2026-03-08T13:00:00.000Z');
  assert.equal(wallTimeToUtcIso('2026-03-07', '09:00', 'America/New_York'), '2026-03-07T14:00:00.000Z');
});
test('a check-out before the check-in belongs to the next day', () => {
  const checkIn = wallTimeToUtcIso('2026-12-10', '22:00', 'Asia/Kolkata');
  assert.equal(wallTimeToUtcIso('2026-12-10', '06:00', 'Asia/Kolkata', checkIn), '2026-12-11T00:30:00.000Z');
});
test('nothing is guessed without a usable time or timezone', () => {
  for (const [time, zone] of [['', 'UTC'], ['9:00', 'UTC'], ['25:00', 'UTC'], ['09:00', null], ['09:00', 'Nowhere/City']] as const) {
    assert.equal(wallTimeToUtcIso('2026-12-10', time, zone), undefined);
  }
});
test('a stored moment is shown in the workspace timezone', () => {
  assert.equal(wallTimeOf('2026-12-10T12:45:00.000Z', 'Asia/Kolkata'), '18:15');
  assert.equal(wallTimeOf(null, 'Asia/Kolkata'), '');
});
