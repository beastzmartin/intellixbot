/**
 * Location-aware tasks on mobile: capture normalisation, request bodies,
 * failure explanations, directions and the offline replay handler.
 */
import {submitLocationReading} from '../../../src/features/tasks/api/unit11';
import {LocationStateSchema, LocationVerificationSchema} from '../../../src/features/tasks/api/unit11Schemas';
import {locationStatusLabel} from '../../../src/features/tasks/collab/completionRules';
import {captureProblem, directionsUrl} from '../../../src/features/tasks/detail/LocationPanel';
import {replayLocationReading} from '../../../src/features/tasks/location/locationOfflineService';
import {getLocationAdapter, newClientEventId, normaliseReading, setLocationAdapter, verifyBodyFor} from '../../../src/infrastructure/location/locationAdapter';

jest.mock('../../../src/features/tasks/api/unit11', () => ({
  submitLocationReading: jest.fn(),
}));

const scope = {accountId: 'a', workspaceId: 'w', organizationId: null, epoch: 1} as never;

describe('location capture', () => {
  afterEach(() => setLocationAdapter(null));

  it('passes OS mock flags on as a risk signal and keeps the source', () => {
    const now = new Date('2026-12-04T10:00:00Z');
    const mocked = normaliseReading({latitude: 1, longitude: 2, accuracy: 5, timestamp: now.getTime(), isFromMockProvider: true}, now);
    expect(verifyBodyFor(mocked)).toEqual({latitude: 1, longitude: 2, accuracyMeters: 5, capturedAt: now.toISOString(), deviceSource: 'MOBILE', isMocked: true});
    const sim = normaliseReading({latitude: 1, longitude: 2, accuracy: 5, isSimulatedBySoftware: true}, now);
    expect(sim.kind === 'reading' && sim.isMocked).toBe(true);
    const browser = normaliseReading({latitude: 1, longitude: 2, accuracy: 30}, now, 'BROWSER');
    expect(verifyBodyFor(browser).deviceSource).toBe('BROWSER');
  });

  it('never invents coordinates when there is no reading', () => {
    for (const c of [{kind: 'denied'} as const, {kind: 'services_off'} as const, {kind: 'unavailable', reason: 'no module'} as const, {kind: 'failed', reason: 'timeout'} as const]) {
      const body = verifyBodyFor(c) as Record<string, unknown>;
      expect(body.latitude).toBeUndefined();
      expect(body.longitude).toBeUndefined();
    }
    expect(verifyBodyFor({kind: 'services_off'})).toEqual({deviceSource: 'MOBILE', failureReason: 'Location services are turned off on the device.'});
  });

  it('fails closed without a native module outside the web preview', async () => {
    // The jest environment is react-native (not web) and has no AtmpLocation module.
    const a = getLocationAdapter();
    expect(a.isAvailable()).toBe(false);
    expect(a.source()).toBe('MOBILE');
    expect((await a.captureOnce(10)).kind).toBe('unavailable');
  });

  it('explains each failure and offers settings only where they help', () => {
    expect(captureProblem({kind: 'denied'})).toEqual({text: expect.stringMatching(/Settings/), settings: true});
    expect(captureProblem({kind: 'services_off'})?.settings).toBe(true);
    expect(captureProblem({kind: 'failed', reason: 'timeout'})).toEqual({text: 'timeout', settings: false});
    expect(captureProblem({kind: 'reading', latitude: 1, longitude: 1, accuracyMeters: 5, capturedAt: 'x'})).toBeNull();
  });

  it('makes valid client event ids', () => {
    const id = newClientEventId();
    expect(id).toMatch(/^mob_[A-Za-z0-9_-]{8,76}$/);
    expect(newClientEventId()).not.toBe(id);
  });

  it('opens the platform maps app for directions', () => {
    expect(directionsUrl(25.2, 55.27, 'ios')).toBe('maps://?daddr=25.2,55.27');
    expect(directionsUrl(25.2, 55.27, 'android')).toBe('geo:25.2,55.27?q=25.2,55.27');
    expect(directionsUrl(25.2, 55.27, 'web')).toBe('https://www.google.com/maps/dir/?api=1&destination=25.2%2C55.27');
  });
});

describe('location schemas and labels', () => {
  it('drops exact coordinates and keeps phase, source and flags', () => {
    const v = LocationVerificationSchema.parse({id: 'v', userId: 'u', status: 'UNCERTAIN', phase: 'CHECK_IN', deviceSource: 'BROWSER', riskFlags: ['ZERO_ACCURACY'], capturedLatitude: 1, capturedLongitude: 2, createdAt: 'x'});
    expect(v.phase).toBe('CHECK_IN');
    expect(JSON.stringify(v)).not.toMatch(/capturedLatitude|capturedLongitude/);
  });

  it('parses the server state', () => {
    const s = LocationStateSchema.parse({
      taskId: 't',
      policy: {mode: 'START_AND_COMPLETION', site: {id: 'site', name: 'Depot', address: null, latitude: 1, longitude: 2, radiusMeters: 100}, checkpoints: [], maxAccuracyMeters: 50, maxReadingAgeSeconds: 120, requireMobileDevice: true, allowOfflinePending: false, instructions: null},
      progress: {checkedIn: false, checkedOut: false, checkpointsDone: [], checkpointsMissing: [], startSatisfied: false, completionSatisfied: false, pendingException: false, checkedInCount: 0},
      me: {userId: 'u', checkedIn: false, checkedOut: false, checkpointsDone: [], pendingException: false, isAssignee: true, canVerify: true, canReview: false, nextAction: 'CHECK_IN'},
    });
    expect(s.me.nextAction).toBe('CHECK_IN');
  });

  it('labels the new server outcomes', () => {
    expect(locationStatusLabel('UNCERTAIN').label).toMatch(/edge/);
    expect(locationStatusLabel('PENDING_REVIEW').tone).toBe('info');
    expect(locationStatusLabel('RISK_FLAGGED').tone).toBe('danger');
  });
});

describe('offline location replay', () => {
  const mutation = {
    kind: 'location.reading',
    localMutationId: 'm',
    accountId: 'a',
    workspaceId: 'w',
    organizationId: null,
    payload: {taskId: 't1', phase: 'CHECK_IN', clientEventId: 'mob_abcdefgh', latitude: 1, longitude: 2, accuracyMeters: 5, capturedAt: '2026-12-04T09:00:00Z', deviceSource: 'MOBILE'},
  } as never;

  it('refuses replay when queued item belongs to another workspace or account without hitting the API', async () => {
    (submitLocationReading as jest.Mock).mockClear();
    const foreign = {...(mutation as object), workspaceId: 'other_ws'} as never;
    const res = await replayLocationReading(scope, foreign);
    expect(res.outcome).toBe('retry_later');
    expect(submitLocationReading).not.toHaveBeenCalled();
  });

  it('sends once as queuedOffline with the original event id', async () => {
    (submitLocationReading as jest.Mock).mockResolvedValue({stillCurrent: true, result: {ok: true, data: {status: 'PENDING_REVIEW'}}});
    expect(await replayLocationReading(scope, mutation)).toEqual({outcome: 'succeeded'});
    expect(submitLocationReading).toHaveBeenCalledWith(scope, 't1', 'CHECK_IN', expect.objectContaining({queuedOffline: true, clientEventId: 'mob_abcdefgh'}), undefined);
  });

  it('retries on network errors and stops on conflicts', async () => {
    (submitLocationReading as jest.Mock).mockResolvedValue({stillCurrent: true, result: {ok: false, status: 0, isNetworkError: true, isCancelled: false, problem: {}}});
    expect((await replayLocationReading(scope, mutation)).outcome).toBe('retry_later');
    (submitLocationReading as jest.Mock).mockResolvedValue({stillCurrent: true, result: {ok: false, status: 409, isNetworkError: false, isCancelled: false, problem: {code: 'LOCATION_ALREADY_CHECKED_IN', detail: 'already'}}});
    expect(await replayLocationReading(scope, mutation)).toEqual({outcome: 'conflict', code: 'LOCATION_ALREADY_CHECKED_IN', message: 'already'});
  });
});
