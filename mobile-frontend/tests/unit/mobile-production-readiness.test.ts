/**
 * Mobile Parts 1 & 2 — production readiness regressions:
 * QR scanning via expo-camera, audio file picking, Bengali voice fallback, FCM-only push tokens,
 * Firebase bootstrap without config, deep-link host tightening, realtime suspend/resume/resync,
 * honest feature registry, system fonts and the restored native project wiring.
 */

import fs from 'fs';
import path from 'path';

import {NativeModules} from 'react-native';

import {FEATURE_PARITY_REGISTRY} from '../../src/access/featureParityRegistry';
import {fontFamilies, typographyScale} from '../../src/design/typography';
import {FALLBACK_LANGUAGES} from '../../src/features/ai/voice/voiceCapabilities';
import {getAudioFilePicker, resetAudioAdapters} from '../../src/infrastructure/audio/audioRecorder';
import {getQrScannerCapability, scanOfficeQrCode} from '../../src/infrastructure/camera/attendanceCaptureAdapter';
import {qrScanBroker} from '../../src/infrastructure/camera/qrScanBroker';
import {parseDeepLink} from '../../src/infrastructure/deep-linking';
import {setFilePickerAdapter, type PickedFile} from '../../src/infrastructure/files/filePicker';
import {getPushAdapter, setPushAdapter} from '../../src/infrastructure/push/pushAdapter';
import {RealtimeClient, type WebSocketLike} from '../../src/infrastructure/realtime/realtimeClient';

jest.mock('../../src/infrastructure/camera/qrScanBroker', () => {
  const actual = jest.requireActual('../../src/infrastructure/camera/qrScanBroker');
  return {...actual, isCameraScannerLinked: jest.fn(() => true)};
});

const ROOT = path.resolve(__dirname, '../..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const mods = NativeModules as Record<string, unknown>;

afterEach(() => {
  delete mods.AtmpQrScanner;
  delete mods.AtmpPush;
  setFilePickerAdapter(null);
  resetAudioAdapters();
  setPushAdapter(null);
});

describe('A9 — attendance QR through the expo-camera scanner', () => {
  it('refuses a scan when no camera host is mounted', async () => {
    await expect(qrScanBroker.request('Scan')).resolves.toEqual({kind: 'unavailable', reason: expect.any(String)});
  });

  it('uses the camera scanner when the Android ML Kit SDK is missing, and returns the scanned token', async () => {
    mods.AtmpQrScanner = {
      scanQrCode: jest.fn(),
      getCapabilityStatus: jest.fn().mockResolvedValue({hasCameraHardware: true, hasProposedScannerSdk: false, supported: false}),
    };
    const detach = qrScanBroker.attachHost();
    try {
      expect((await getQrScannerCapability()).state).toBe('available');
      const pending = scanOfficeQrCode();
      await new Promise(r => setTimeout(r, 0));
      expect(qrScanBroker.current()).not.toBeNull();
      qrScanBroker.scanned('   '); // blank is not a code
      expect(qrScanBroker.current()).not.toBeNull();
      qrScanBroker.scanned('  kiosk-token-123  ');
      await expect(pending).resolves.toEqual({kind: 'scanned', token: 'kiosk-token-123'});
      expect((mods.AtmpQrScanner as {scanQrCode: jest.Mock}).scanQrCode).not.toHaveBeenCalled();
    } finally {
      detach();
    }
  });

  it('maps a permanently denied camera to a settings-recoverable denial and a closed sheet to cancel', async () => {
    const detach = qrScanBroker.attachHost();
    try {
      const denied = scanOfficeQrCode();
      await new Promise(r => setTimeout(r, 0));
      qrScanBroker.finish({kind: 'denied', permanent: true});
      await expect(denied).resolves.toMatchObject({kind: 'denied', failureKind: 'permission-denied-permanent'});

      const cancelled = scanOfficeQrCode();
      await new Promise(r => setTimeout(r, 0));
      expect(await qrScanBroker.request('second')).toEqual({kind: 'unavailable', reason: 'A QR scan is already open.'});
      qrScanBroker.finish({kind: 'cancelled'});
      await expect(cancelled).resolves.toMatchObject({kind: 'cancelled'});
    } finally {
      detach();
    }
  });

  it('cancels a pending scan when the host unmounts', async () => {
    const detach = qrScanBroker.attachHost();
    const pending = qrScanBroker.request('Scan');
    detach();
    await expect(pending).resolves.toEqual({kind: 'cancelled'});
  });
});

describe('A9 — audio file picking and voice languages', () => {
  const fakePicker = (file: PickedFile | null) => {
    const pickFile = jest.fn().mockResolvedValue(file);
    setFilePickerAdapter({isAvailable: () => true, pickFile});
    return pickFile;
  };

  it('picks audio through the document picker (no native module implements pickAudioFile)', async () => {
    const pickFile = fakePicker({uri: 'file:///tmp/note.m4a', name: 'note.m4a', mimeType: 'application/octet-stream', sizeBytes: 2048});
    const picker = getAudioFilePicker();
    expect(picker.isAvailable()).toBe(true);
    await expect(picker.pickAudioFile()).resolves.toEqual({
      uri: 'file:///tmp/note.m4a',
      fileName: 'note.m4a',
      mimeType: 'audio/mp4',
      sizeBytes: 2048,
      durationSeconds: 0,
    });
    expect(pickFile).toHaveBeenCalledWith({kind: 'audio'});
  });

  it('rejects a non-audio file and treats cancel as no file', async () => {
    fakePicker({uri: 'file:///tmp/a.pdf', name: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 10});
    await expect(getAudioFilePicker().pickAudioFile()).rejects.toThrow(/audio file/);
    fakePicker(null);
    await expect(getAudioFilePicker().pickAudioFile()).resolves.toBeNull();
  });

  it('offers Bengali alongside English, Hindi, Hinglish and Assamese when the server cannot be asked', () => {
    expect(FALLBACK_LANGUAGES.map(l => l.code)).toEqual(['auto', 'en', 'hi', 'hinglish', 'as', 'bn']);
  });
});

describe('A8 — push token contract (FCM only)', () => {
  it('never registers a raw APNs device token from the native fallback', async () => {
    mods.AtmpPush = {getToken: jest.fn().mockResolvedValue({provider: 'APNS', token: 'a'.repeat(64)}), requestPermission: jest.fn()};
    await expect(getPushAdapter().getToken()).resolves.toBeNull();
    mods.AtmpPush = {getToken: jest.fn().mockResolvedValue({provider: 'FCM', token: 'f'.repeat(140)}), requestPermission: jest.fn()};
    await expect(getPushAdapter().getToken()).resolves.toMatchObject({provider: 'FCM'});
  });

  it('leaves push off when the build has no Firebase config', () => {
    jest.isolateModules(() => {
      jest.doMock('@react-native-firebase/app', () => ({__esModule: true, default: {apps: []}}));
      jest.doMock('@react-native-firebase/messaging', () => {
        throw new Error('must not be loaded without a configured app');
      });
      const {installFirebasePush} = require('../../src/infrastructure/push/firebaseBootstrap');
      expect(installFirebasePush()).toBe(false);
    });
  });

  it('installs the FCM adapter when Firebase is configured', () => {
    jest.isolateModules(() => {
      const messaging = {
        hasPermission: jest.fn(),
        requestPermission: jest.fn(),
        getToken: jest.fn(),
        onTokenRefresh: jest.fn(),
        onNotificationOpenedApp: jest.fn(),
        getInitialNotification: jest.fn(),
        onMessage: jest.fn(),
        setBackgroundMessageHandler: jest.fn(),
      };
      jest.doMock('@react-native-firebase/app', () => ({__esModule: true, default: {apps: [{name: '[DEFAULT]'}]}}));
      jest.doMock('@react-native-firebase/messaging', () => ({__esModule: true, default: () => messaging}));
      const {installFirebasePush} = require('../../src/infrastructure/push/firebaseBootstrap');
      expect(installFirebasePush()).toBe(true);
      expect(messaging.setBackgroundMessageHandler).toHaveBeenCalled();
    });
  });
});

describe('B3 — deep links only from the app scheme or the https app-link host', () => {
  it.each([
    'http://tasks/t-1',
    'http://app.atmp.io/tasks/t-1',
    'https://app.atmp.io:8443/tasks/t-1',
    'https://user:pw@app.atmp.io/tasks/t-1',
    'https://approvals/apr-1',
  ])('refuses %s', url => {
    expect(parseDeepLink(url)).toBeNull();
  });

  it('still opens atmp:// and https://app.atmp.io links', () => {
    expect(parseDeepLink('https://app.atmp.io/tasks/t-1')).toMatchObject({kind: 'task', taskId: 't-1'});
    expect(parseDeepLink('atmp://tasks/t-1')).toMatchObject({kind: 'task', taskId: 't-1'});
  });
});

class FakeSocket implements WebSocketLike {
  readyState = 1;
  sent: string[] = [];
  closed = false;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: {data: unknown}) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
    this.onclose?.({});
  }
  emit(data: string): void {
    this.onmessage?.({data});
  }
}

describe('A7 — realtime background, foreground and recovery', () => {
  const setup = () => {
    const sockets: FakeSocket[] = [];
    const client = new RealtimeClient(() => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    });
    const at = (i: number): FakeSocket => {
      const s = sockets[i];
      if (s == null) {
        throw new Error(`socket ${i} not opened`);
      }
      return s;
    };
    const open = (i: number): void => {
      at(i).emit('0{"sid":"s"}');
      at(i).emit('40/realtime,{"sid":"n"}');
    };
    return {client, sockets, at, open};
  };

  afterEach(() => jest.useRealTimers());

  it('closes the socket in the background without retrying, then reconnects at once with the same channels', () => {
    jest.useFakeTimers();
    const {client, sockets, at, open} = setup();
    const resync = jest.fn();
    client.subscribeResync(resync);
    client.connect(() => 'jwt');
    client.joinChannel('workspace:ws-1');
    open(0);
    expect(client.getStatus()).toBe('connected');
    expect(resync).not.toHaveBeenCalled();

    client.suspend();
    expect(at(0).closed).toBe(true);
    expect(client.getStatus()).toBe('disconnected');
    jest.advanceTimersByTime(120_000);
    expect(sockets).toHaveLength(1);

    client.resume();
    expect(sockets).toHaveLength(2);
    open(1);
    expect(at(1).sent.some(m => m.includes('workspace:ws-1'))).toBe(true);
    expect(resync).toHaveBeenCalledTimes(1);
    client.disconnect();
  });

  it('does nothing on resume when signed out or already connected', () => {
    const {client, sockets, open} = setup();
    client.resume();
    expect(sockets).toHaveLength(0);
    client.connect(() => 'jwt');
    open(0);
    client.resume();
    expect(sockets).toHaveLength(1);
    client.disconnect();
  });
});

describe('A11 — feature registry only claims what exists', () => {
  it('advertises no Slack connector and no mobile calendar screen', () => {
    const text = JSON.stringify(FEATURE_PARITY_REGISTRY);
    expect(text).not.toMatch(/slack/i);
    const calendar = FEATURE_PARITY_REGISTRY.find(e => e.id === 'tasks.calendar');
    expect(calendar?.baselineStatus).toBe('Planned');
    expect(calendar?.mobileRoute).toBeUndefined();
  });

  it('marks push and https app links as partial until their prerequisites exist', () => {
    const status = (id: string) => FEATURE_PARITY_REGISTRY.find(e => e.id === id)?.baselineStatus;
    expect(status('native.push_notifications')).toBe('Partially supported');
    expect(status('native.deep_links')).toBe('Partially supported');
    expect(status('native.qr_scanner')).toBe('Supported');
  });
});

describe('A10 — fonts', () => {
  it('names no unbundled font file', () => {
    const families = Object.values(fontFamilies).join(' ');
    expect(families).not.toMatch(/IBMPlex|JetBrainsMono-/);
    expect(typographyScale.headingMd.fontWeight).toBe('600');
    expect(fs.readdirSync(path.join(ROOT, 'assets/fonts')).filter(f => f.endsWith('.ttf'))).toHaveLength(0);
  });
});

describe('A2/A3 — native project wiring', () => {
  it('applies the Google Services plugin only when google-services.json exists', () => {
    const gradle = read('android/app/build.gradle');
    expect(gradle).toMatch(/if \(file\('google-services\.json'\)\.exists\(\)\)\s*\{\s*apply plugin: 'com\.google\.gms\.google-services'/);
    expect(read('android/build.gradle')).toContain('com.google.gms:google-services');
  });

  it('registers the nonce-bound Google identity module on both platforms', () => {
    expect(read('android/app/src/main/java/com/intellixbot/mobile/nativeplugins/AtmpNativePackage.kt')).toContain('AtmpGoogleIdentityModule(reactContext)');
    expect(read('android/app/src/main/java/com/intellixbot/mobile/nativeplugins/AtmpGoogleIdentityModule.kt')).toContain('.setNonce(nonce)');
    expect(read('ios/AtmpNative/AtmpNativeBridge.m')).toContain('RCT_EXTERN_MODULE(AtmpGoogleIdentity, NSObject)');
    expect(read('ios/AtmpNative/AtmpGoogleIdentity.swift')).toContain('nonce: nonce');
  });

  it('has a restored iOS project that compiles every AtmpNative source, with static frameworks and Face ID text', () => {
    const pbx = read('ios/IntellixBot.xcodeproj/project.pbxproj');
    for (const file of fs.readdirSync(path.join(ROOT, 'ios/AtmpNative')).filter(f => /\.(swift|m)$/.test(f))) {
      expect(pbx).toContain(`path = "AtmpNative/${file}"`);
    }
    expect(JSON.parse(read('ios/Podfile.properties.json'))['ios.useFrameworks']).toBe('static');
    expect(read('ios/IntellixBot/Info.plist')).toContain('NSFaceIDUsageDescription');
    expect(read('ios/Podfile')).toContain('use_frameworks!');
  });

  it('does not emit raw APNs tokens from the iOS push module', () => {
    const swift = read('ios/AtmpNative/AtmpPlatformModules.swift');
    expect(swift).not.toMatch(/"provider":\s*"APNS"/);
  });
});
