/**
 * Repo unit 13 — keeps this device's push registration in step with the
 * signed-in account.
 *
 *  - Reconciles on sign-in and on every confirmed workspace switch: if the
 *    native adapter exists and permission is granted, the current token is
 *    registered (POST /notifications/devices upserts by token, so repeating
 *    it is safe and moves the token to the account now signed in).
 *  - Token rotation registers the new token, then removes the old record.
 *  - Never prompts by itself: the settings screen primes first and calls
 *    `requestPermission()` only when the person asks.
 *  - Sign-out: unregisters this device before local data is purged (a
 *    session sign-out task, 3 s max; a network failure still signs out).
 *  - The token is never stored or logged; only the server's record id is
 *    kept in memory for the unregister call.
 */

import {Platform} from 'react-native';

import {getPushAdapter, type OpenedPush, type PushPermission, type PushToken} from '../../infrastructure/push/pushAdapter';
import {sessionManager} from '../../session';

import {confirmPushReceipt, loadPushStatus, registerDevice, unregisterDevice} from './api';
import {notificationCenter} from './notificationCenter';

/** Remembers receipts already posted so a repeated event posts once. */
const RECEIPT_MEMORY = 200;

export type PushState =
  | {kind: 'unavailable'}
  | {kind: 'server-off'}
  | {kind: 'needs-permission'}
  | {kind: 'denied'; blocked: boolean}
  | {kind: 'registered'; deviceId: string}
  | {kind: 'error'; message: string};

type Listener = (s: PushState) => void;

class PushRegistrationImpl {
  private state: PushState = {kind: getPushAdapter().isAvailable() ? 'needs-permission' : 'unavailable'};
  private listeners = new Set<Listener>();
  private deviceId: string | null = null;
  private stopRefresh: (() => void) | null = null;
  private stopMessages: (() => void) | null = null;
  private readonly receipted: string[] = [];
  private running: Promise<void> | null = null;

  constructor() {
    sessionManager.registerSignOutTask(() => this.unregisterForSignOut());
  }

  getState = (): PushState => this.state;

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }

  /** Sign-in and workspace switch. Idempotent; concurrent calls share one run. */
  reconcile(): Promise<void> {
    if (this.running == null) {
      this.running = this.doReconcile().finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }

  /** Called from the settings screen after the person chose to turn push on. */
  async requestPermission(): Promise<PushPermission> {
    const adapter = getPushAdapter();
    if (!adapter.isAvailable()) {
      this.set({kind: 'unavailable'});
      return 'denied';
    }
    const p = await adapter.requestPermission();
    if (p === 'granted') {
      await this.reconcile();
    } else {
      this.set({kind: 'denied', blocked: p === 'blocked'});
    }
    return p;
  }

  private async doReconcile(): Promise<void> {
    const adapter = getPushAdapter();
    if (!adapter.isAvailable()) {
      this.set({kind: 'unavailable'});
      return;
    }
    const server = await loadPushStatus();
    if (server.ok && !server.data.mobilePushEnabled) {
      this.set({kind: 'server-off'});
      return;
    }
    const permission = await adapter.permissionStatus();
    if (permission !== 'granted') {
      this.set(permission === 'not-determined' ? {kind: 'needs-permission'} : {kind: 'denied', blocked: permission === 'blocked'});
      return;
    }
    const token = await adapter.getToken();
    if (token == null) {
      this.set({kind: 'error', message: 'This device did not return a push token.'});
      return;
    }
    await this.register(token);
    if (this.stopRefresh == null) {
      this.stopRefresh = adapter.onTokenRefresh(next => void this.rotate(next));
    }
    if (this.stopMessages == null) {
      const onArrived = (p: OpenedPush): void => {
        void this.receipt(p);
        notificationCenter.scheduleRefresh(0);
      };
      const stops = [adapter.onNotificationOpened(onArrived), adapter.onForegroundMessage?.(onArrived) ?? (() => undefined)];
      void adapter.getInitialNotification().then(p => p != null && void this.receipt(p));
      this.stopMessages = () => stops.forEach(stop => stop());
    }
  }

  /**
   * Confirms to the server that a push reached this device. This is the only
   * signal that marks a push "delivered"; Firebase acceptance alone never does.
   */
  async receipt(p: Pick<OpenedPush, 'deliveryId'>): Promise<void> {
    const id = p.deliveryId;
    if (id == null || this.receipted.includes(id)) {
      return;
    }
    this.receipted.push(id);
    if (this.receipted.length > RECEIPT_MEMORY) {
      this.receipted.shift();
    }
    await confirmPushReceipt(id).catch(() => undefined);
  }

  private async register(token: PushToken): Promise<void> {
    const r = await registerDevice({
      platform: Platform.OS === 'ios' ? 'IOS' : 'ANDROID',
      providerType: token.provider,
      token: token.token,
      deviceName: Platform.OS === 'ios' ? 'iPhone / iPad' : 'Android device',
      osVersion: String(Platform.Version),
      environment: typeof __DEV__ !== 'undefined' && __DEV__ ? 'development' : 'production',
      ...(token.installationId != null ? {installationId: token.installationId} : {}),
    });
    if (!r.ok) {
      this.set({kind: 'error', message: r.isNetworkError ? 'Offline: push will be registered when you’re back online.' : r.problem.detail ?? 'Registration failed.'});
      return;
    }
    this.deviceId = r.data.id;
    this.set({kind: 'registered', deviceId: r.data.id});
  }

  private async rotate(token: PushToken): Promise<void> {
    const old = this.deviceId;
    await this.register(token);
    if (old != null && this.deviceId != null && old !== this.deviceId) {
      await unregisterDevice(old).catch(() => undefined);
    }
  }

  private async unregisterForSignOut(): Promise<void> {
    const id = this.deviceId;
    this.deviceId = null;
    this.stopRefresh?.();
    this.stopRefresh = null;
    this.stopMessages?.();
    this.stopMessages = null;
    this.set({kind: getPushAdapter().isAvailable() ? 'needs-permission' : 'unavailable'});
    if (id != null) {
      await unregisterDevice(id).catch(() => undefined);
    }
  }

  private set(s: PushState): void {
    this.state = s;
    for (const l of this.listeners) {
      l(s);
    }
  }
}

export const pushRegistration = new PushRegistrationImpl();
export type {PushRegistrationImpl};
