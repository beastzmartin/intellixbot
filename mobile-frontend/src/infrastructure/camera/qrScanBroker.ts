/**
 * Camera QR scanning through expo-camera (owner-approved, installed 2026-12-17 for the inventory scanner).
 *
 * expo-camera ships barcode scanning on both platforms (Google ML Kit on Android, AVFoundation on iOS), so
 * attendance QR no longer depends on the unlinked `com.google.mlkit:barcode-scanning` SDK the Android
 * `AtmpQrScanner` module looked for. This broker carries one scan request from plain TypeScript (the
 * attendance adapter) to `QrScanHost`, which is mounted once at the app root and owns the camera UI.
 * Nothing here imports the camera, so the adapter stays testable without native modules.
 */

export type QrBrokerResult =
  | {readonly kind: 'scanned'; readonly token: string}
  | {readonly kind: 'cancelled'}
  | {readonly kind: 'denied'; readonly permanent: boolean}
  | {readonly kind: 'unavailable'; readonly reason: string};

export interface QrScanRequest {
  readonly id: number;
  readonly title: string;
}

type Listener = (request: QrScanRequest | null) => void;

const MAX_TOKEN_LENGTH = 4096;

class QrScanBroker {
  private pending: {request: QrScanRequest; resolve: (r: QrBrokerResult) => void} | null = null;
  private readonly listeners = new Set<Listener>();
  private hostCount = 0;
  private seq = 0;

  /** Called by QrScanHost on mount; a request is only accepted while a host can show it. */
  attachHost(): () => void {
    this.hostCount += 1;
    return () => {
      this.hostCount = Math.max(0, this.hostCount - 1);
      if (this.hostCount === 0) {
        this.finish({kind: 'cancelled'});
      }
    };
  }

  hasHost(): boolean {
    return this.hostCount > 0;
  }

  current(): QrScanRequest | null {
    return this.pending?.request ?? null;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  request(title: string): Promise<QrBrokerResult> {
    if (!this.hasHost()) {
      return Promise.resolve({kind: 'unavailable', reason: 'The camera scanner is not available on this screen.'});
    }
    if (this.pending != null) {
      return Promise.resolve({kind: 'unavailable', reason: 'A QR scan is already open.'});
    }
    return new Promise(resolve => {
      this.seq += 1;
      const request = {id: this.seq, title};
      this.pending = {request, resolve};
      this.emit();
    });
  }

  /** The host reports a decoded code. Empty or oversized values are not codes. */
  scanned(raw: string): void {
    const token = typeof raw === 'string' ? raw.trim() : '';
    if (token === '' || token.length > MAX_TOKEN_LENGTH) {
      return;
    }
    this.finish({kind: 'scanned', token});
  }

  finish(result: QrBrokerResult): void {
    const p = this.pending;
    if (p == null) {
      return;
    }
    this.pending = null;
    this.emit();
    p.resolve(result);
  }

  private emit(): void {
    const req = this.current();
    for (const l of this.listeners) {
      l(req);
    }
  }
}

export const qrScanBroker = new QrScanBroker();

/** True when the expo-camera native module is linked in this build (not in Jest or an unlinked shell). */
export function isCameraScannerLinked(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require('expo-modules-core') as {requireOptionalNativeModule?: (name: string) => unknown};
    return typeof core.requireOptionalNativeModule === 'function' && core.requireOptionalNativeModule('ExpoCamera') != null;
  } catch {
    return false;
  }
}
