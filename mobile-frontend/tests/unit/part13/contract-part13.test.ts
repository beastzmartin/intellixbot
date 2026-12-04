/// <reference types="node" />
/**
 * Repo unit 13 contract verification: every bound route exists in
 * openapi.json, native push registers through /notifications/devices, and
 * the browser Web Push subscription route is never called by the app.
 */
import * as fs from 'fs';
import * as path from 'path';

import {assertRelativeApiPath} from '../../../src/api/client';
import {API_PATHS, API_PREFIX, apiPaths} from '../../../src/config/api';

const spec = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../contracts/api/openapi.json'), 'utf8')) as {paths: Record<string, Record<string, unknown>>};

export const PART13_BINDINGS: ReadonlyArray<[string, string]> = [
  ['get', API_PATHS.NOTIFICATIONS],
  ['get', API_PATHS.NOTIFICATIONS_UNREAD_COUNT],
  ['get', API_PATHS.NOTIFICATIONS_UNREAD_BY_WORKSPACE],
  ['post', apiPaths.notificationAction('{id}', 'read')],
  ['post', apiPaths.notificationAction('{id}', 'unread')],
  ['post', apiPaths.notificationAction('{id}', 'archive')],
  ['post', apiPaths.notificationAction('{id}', 'restore')],
  ['post', apiPaths.notificationAction('{id}', 'snooze')],
  ['delete', apiPaths.notificationAction('{id}', 'snooze')],
  ['post', API_PATHS.NOTIFICATIONS_READ_ALL],
  ['get', API_PATHS.NOTIFICATIONS_PREFERENCES],
  ['patch', API_PATHS.NOTIFICATIONS_PREFERENCES],
  ['get', API_PATHS.NOTIFICATIONS_QUIET_HOURS],
  ['patch', API_PATHS.NOTIFICATIONS_QUIET_HOURS],
  ['get', API_PATHS.NOTIFICATIONS_CONSENTS],
  ['put', API_PATHS.NOTIFICATIONS_CONSENTS],
  ['get', API_PATHS.NOTIFICATIONS_PUSH_STATUS],
  ['post', API_PATHS.NOTIFICATIONS_DEVICES],
  ['get', API_PATHS.NOTIFICATIONS_DEVICES],
  ['delete', apiPaths.notificationDevice('{id}')],
  ['post', API_PATHS.PUSH_SUBSCRIPTIONS],
  ['get', API_PATHS.PUSH_SUBSCRIPTIONS],
  ['delete', apiPaths.pushSubscription('{id}')],
  ['get', API_PATHS.ME_ANNOUNCEMENTS],
  ['get', API_PATHS.ME_ANNOUNCEMENTS_PREFERENCES],
  ['post', API_PATHS.ME_ANNOUNCEMENTS_PREFERENCES],
  ['post', apiPaths.announcementDismiss('{id}')],
];

describe('repo unit 13 contract bindings', () => {
  it.each(PART13_BINDINGS)('%s %s exists in openapi.json', (verb, relative) => {
    assertRelativeApiPath(relative);
    const full = `${API_PREFIX}${decodeURIComponent(relative)}`;
    expect(spec.paths[full]?.[verb]).toBeDefined();
  });

  it('binds each operation once', () => {
    const keys = PART13_BINDINGS.map(([v, p]) => `${v} ${p}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('registers native tokens through /notifications/devices with a native provider type', () => {
    const dto = (JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../contracts/api/openapi.json'), 'utf8')) as {components: {schemas: Record<string, {properties: Record<string, {enum?: string[]}>}>}}).components.schemas.RegisterDeviceTokenDto;
    expect(dto?.properties.providerType?.enum).toEqual(expect.arrayContaining(['FCM', 'APNS']));
    const src = fs.readFileSync(path.resolve(__dirname, '../../../src/features/notifications/pushRegistration.ts'), 'utf8');
    expect(src).toMatch(/registerDevice\(/);
    expect(src).not.toMatch(/PUSH_SUBSCRIPTIONS/);
  });

  it('never registers a browser Web Push subscription', () => {
    const files = ['features/notifications/api.ts', 'features/notifications/pushRegistration.ts', 'features/notifications/screens/NotificationSettingsScreen.tsx'];
    for (const f of files) {
      const src = fs.readFileSync(path.resolve(__dirname, '../../../src', f), 'utf8');
      expect(src).not.toMatch(/PUSH_SUBSCRIPTIONS,\s*\{?\s*method:\s*'POST'|req\('POST', API_PATHS\.PUSH_SUBSCRIPTIONS/);
    }
  });
});
