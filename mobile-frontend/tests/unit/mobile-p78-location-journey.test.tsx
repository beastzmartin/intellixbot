/**
 * Mobile Parts 7 & 8: shared journey history (own + manager view).
 * Distance is shown as an estimate, no-data periods are never bridged, truncation is stated,
 * and the manager view loads only with history permission from the audited per-person endpoint.
 */
import {render} from '@testing-library/react-native';
import React from 'react';

import {HistorySchema} from '../../src/features/location-intel/api';
import {JourneyHistory, itemSubtitle, itemTitle} from '../../src/features/location-intel/components/JourneyHistory';

const mockScopedRead = jest.fn();
jest.mock('../../src/api/scoped', () => {
  const actual = jest.requireActual('../../src/api/scoped');
  return {...actual, scopedRead: (...a: unknown[]) => mockScopedRead(...a)};
});

const HISTORY = HistorySchema.parse({
  range: {from: '2026-12-18T00:00:00Z', to: '2026-12-18T12:00:00Z'},
  truncated: true,
  points: [],
  timeline: {
    items: [
      {kind: 'STOP', startedAt: '2026-12-18T03:00:00Z', endedAt: '2026-12-18T04:00:00Z', durationSeconds: 3600},
      {kind: 'JOURNEY', startedAt: '2026-12-18T04:00:00Z', endedAt: '2026-12-18T04:30:00Z', durationSeconds: 1800, distanceMeters: 4200, pointCount: 31},
      {kind: 'MISSING', fromAt: '2026-12-18T04:30:00Z', toAt: '2026-12-18T05:30:00Z', durationSeconds: 3600},
    ],
    totals: {distanceMeters: 4200, journeys: 1, stops: 1, movingSeconds: 1800, missingSeconds: 3600, recordedPoints: 40, lowAccuracyPoints: 3, flaggedPoints: 1},
  },
  visits: [],
  attendanceStamps: [],
});

describe('Journey history presentation (B10/B11)', () => {
  it('labels distance as an estimate and never invents a position for missing time', () => {
    const [stop, journey, missing] = HISTORY.timeline.items;
    expect(stop && itemTitle(stop)).toBe('Stop · 1 h 0 min');
    expect(journey && itemTitle(journey)).toBe('Journey · about 4.2 km');
    expect(journey && itemSubtitle(journey)).toMatch(/31 readings$/);
    expect(missing && itemTitle(missing)).toBe('No data · 1 h 0 min');
    expect(missing && itemSubtitle(missing)).toMatch(/position unknown$/);
  });

  it('shows estimated distance, excluded readings and the truncation notice', () => {
    const screen = render(<JourneyHistory data={HISTORY} />);
    expect(screen.getByText('Estimated distance')).toBeTruthy();
    expect(screen.getByText(/not verified mileage; 3 low-accuracy and 1 flagged readings were left out/)).toBeTruthy();
    expect(screen.getByText(/more readings than one request returns/)).toBeTruthy();
  });
});

describe('Manager person history (B9)', () => {
  beforeEach(() => mockScopedRead.mockReset());

  it('reads the per-person history endpoint with the chosen range', async () => {
    mockScopedRead.mockResolvedValue({ok: true, status: 200, data: HISTORY});
    const {fetchPersonHistory} = jest.requireActual('../../src/features/location-intel/api') as typeof import('../../src/features/location-intel/api');
    const scope = {workspaceId: 'ws_1', accountId: 'acc', epoch: 1} as never;
    await fetchPersonHistory(scope, 'user/1', '2026-12-18T00:00:00Z', '2026-12-18T12:00:00Z');
    const [, path, , opts] = mockScopedRead.mock.calls[0] as [unknown, string, unknown, {query: Record<string, string>}];
    expect(path).toMatch(/\/location-intel\/people\/user%2F1\/history$|people\/user%2F1\/history/);
    expect(opts.query).toEqual({from: '2026-12-18T00:00:00Z', to: '2026-12-18T12:00:00Z'});
  });

  it('is gated by location_intel.history_view, separately from live view', () => {
    const {CAPABILITIES} = jest.requireActual('../../src/access/capabilities') as {CAPABILITIES: Record<string, {all?: ReadonlyArray<string>}>};
    expect(CAPABILITIES['locationIntel.history']?.all).toEqual(['location_intel.history_view']);
    expect(CAPABILITIES['locationIntel.live']?.all).toEqual(['location_intel.live_view']);
  });
});
