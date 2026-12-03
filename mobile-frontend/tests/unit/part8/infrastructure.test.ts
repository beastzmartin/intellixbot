import {NativeModules} from 'react-native';

import type {ConfirmedScope} from '../../../src/features/workspaces/types';
import {
  getAudioRecorder,
  validateAudioLimits,
} from '../../../src/infrastructure/audio';
import {
  isDeepLinkInScope,
  parseDeepLink,
} from '../../../src/infrastructure/deep-linking';
import {
  RealtimeClient,
  toSocketIoUrl,
  type WebSocketLike,
} from '../../../src/infrastructure/realtime';

const scope: ConfirmedScope = {
  epoch: 1,
  accountId: 'acct-1',
  workspaceId: 'ws-1',
  workspaceName: 'WS1',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Org',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set(),
  confirmedAt: Date.now(),
};

describe('Part 8 Infrastructure — Realtime, Deep Linking & Audio', () => {
  it('performs Engine.IO v4 /realtime handshake, heartbeat, subscribe framing, and eventId dedupe', () => {
    expect(toSocketIoUrl('https://api.atmp.io')).toBe('wss://api.atmp.io/socket.io/?EIO=4&transport=websocket');

    let createdSocket: WebSocketLike | null = null;
    const sent: string[] = [];

    const client = new RealtimeClient(() => {
      const sock: WebSocketLike = {
        readyState: 1,
        send: data => sent.push(data),
        close: jest.fn(),
        onopen: null,
        onmessage: null,
        onerror: null,
        onclose: null,
      };
      createdSocket = sock;
      return sock;
    });

    const events: string[] = [];
    client.subscribeEvents(ev => events.push(ev.eventType));
    client.joinChannel('workspace:ws-1');
    client.connect(() => 'jwt-token-123');

    const activeSocket = createdSocket as WebSocketLike | null;
    if (activeSocket == null) {
      throw new Error('Expected WebSocket instance');
    }

    // Simulate Engine.IO OPEN ('0{...}') -> client authenticates namespace '/realtime'
    activeSocket.onmessage?.({data: '0{"sid":"abc"}'});
    expect(sent).toContain('40/realtime,{"token":"jwt-token-123"}');

    // Simulate namespace CONNECT ack ('40/realtime,{"sid":"ns"}') -> flushes channel sub
    activeSocket.onmessage?.({data: '40/realtime,{"sid":"ns"}'});
    expect(sent).toContain('42/realtime,["subscribe",{"channel":"workspace:ws-1"}]');

    // Simulate ping -> pong
    activeSocket.onmessage?.({data: '2'});
    expect(sent).toContain('3');

    // Duplicate eventId delivered twice -> handled only once
    const payload = '42/realtime,["approval.decided",{"eventId":"ev-99","workspaceId":"ws-1"}]';
    activeSocket.onmessage?.({data: payload});
    activeSocket.onmessage?.({data: payload});
    expect(events).toEqual(['approval.decided']);

    client.disconnect();
  });

  it('parses valid atmp:// and https://app.atmp.io deep links and blocks untrusted/out-of-scope targets', () => {
    const a = parseDeepLink('atmp://workspaces/ws-1/approvals/apr-9');
    expect(a).toEqual({kind: 'approval', workspaceId: 'ws-1', approvalId: 'apr-9'});
    expect(a != null && isDeepLinkInScope(a, scope.workspaceId)).toBe(true);

    const auto = parseDeepLink('https://app.atmp.io/workspaces/ws-2/automations/auto-1/executions');
    expect(auto).toEqual({
      kind: 'automation',
      workspaceId: 'ws-2',
      automationId: 'auto-1',
      tab: 'executions',
    });
    expect(auto != null && isDeepLinkInScope(auto, scope.workspaceId)).toBe(false);

    expect(parseDeepLink('atmp://approvals')).toEqual({kind: 'approvals_home', workspaceId: undefined});
    expect(parseDeepLink('atmp://approvals/apr-5')).toEqual({
      kind: 'approval',
      workspaceId: undefined,
      approvalId: 'apr-5',
    });
    expect(parseDeepLink('atmp://automations')).toEqual({
      kind: 'automations_home',
      workspaceId: undefined,
    });
    expect(parseDeepLink('atmp://ideas/idea-7')).toEqual({
      kind: 'idea',
      workspaceId: undefined,
      ideaId: 'idea-7',
    });
    expect(parseDeepLink('atmp://ai')).toEqual({kind: 'ai_home', workspaceId: undefined});
    expect(parseDeepLink('atmp://ai/create-task')).toEqual({
      kind: 'ai_tasks',
      workspaceId: undefined,
    });

    expect(parseDeepLink('https://evil.example.com/workspaces/ws-1/approvals/apr-9')).toBeNull();
    expect(parseDeepLink('javascript:alert(1)')).toBeNull();
  });

  it('fails closed when native audio module is unlinked and validates server size/duration limits', async () => {
    delete (NativeModules as Record<string, unknown>).AtmpAudioRecorder;
    expect(getAudioRecorder().isAvailable()).toBe(false);
    await expect(getAudioRecorder().startRecording()).rejects.toThrow('AUDIO_RECORDER_UNAVAILABLE');

    expect(
      validateAudioLimits(
        {fileName: 'a.m4a', mimeType: 'audio/mp4', sizeBytes: 5 * 1024 * 1024, durationSeconds: 10},
        {maxAudioBytes: 2 * 1024 * 1024, maxAudioSeconds: 60},
      ),
    ).toContain('exceeds the 2 MB server limit');
    expect(
      validateAudioLimits(
        {fileName: 'a.m4a', mimeType: 'audio/mp4', sizeBytes: 100, durationSeconds: 120},
        {maxAudioBytes: 5000, maxAudioSeconds: 60},
      ),
    ).toContain('exceeds the 1-minute server limit');
    expect(
      validateAudioLimits(
        {fileName: 'a.m4a', mimeType: 'audio/mp4', sizeBytes: 100, durationSeconds: 30},
        {maxAudioBytes: 5000, maxAudioSeconds: 60},
      ),
    ).toBeNull();
  });
});
