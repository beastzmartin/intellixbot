import { PhoneService } from '../../src/modules/auth/services/phone.service';
import { IntellixService } from '../../src/modules/auth/providers/intellix/intellix.service';
import { routeMessage } from '../../src/modules/integrations-hub/messaging/whatsapp-assistant-router';
import { WhatsAppAssistantPolicyService } from '../../src/modules/integrations-hub/messaging/whatsapp-assistant-policy.service';
import { WhatsAppAssistantReplyService } from '../../src/modules/integrations-hub/messaging/whatsapp-assistant-reply.service';
import { conversationId } from '../../src/modules/integrations-hub/messaging/whatsapp-conversation';
import { parseWhatsAppWebhook } from '../../src/modules/integrations-hub/messaging/whatsapp-inbound.service';
import {
  oggOpusDurationSeconds,
  WhatsAppMediaService,
} from '../../src/modules/integrations-hub/messaging/whatsapp-media.service';

const config = (over: Record<string, unknown> = {}) =>
  ({
    get: (key: string, fallback: unknown) =>
      ({
        'intellix.phoneNumberId': 'plat-1',
        'intellix.accessToken': 'plat-token',
        'intellix.apiUrl': 'https://93.184.216.34/api/meta',
        'intellix.apiVersion': 'v19.0',
        'intellix.assistant.enabled': true,
        'intellix.assistant.platformTextEnabled': true,
        'intellix.assistant.platformVoiceEnabled': true,
        ...over,
      })[key] ?? fallback,
  }) as any;

afterEach(() => jest.restoreAllMocks());

describe('routeMessage', () => {
  it.each([
    ['Hi!', { type: 'HELP' }],
    ['नमस्ते', { type: 'HELP' }],
    [' STOP ', { type: 'STOP' }],
    ['my  tasks', { type: 'MY_TASKS' }],
    ['2', { type: 'NUMBER', value: 2, code: null }],
    ['status k7p4', { type: 'STATUS', code: 'K7P4' }],
    ['Confirm K7P4.', { type: 'CONFIRM', code: 'K7P4' }],
    ['1 k7p4', { type: 'NUMBER', value: 1, code: 'K7P4' }],
    ['no', { type: 'CANCEL', code: null }],
    ['Ok 👍', { type: 'ACK' }],
    ['ok', { type: 'ACK' }],
    ['EDIT K7P4: due Friday', { type: 'EDIT', code: 'K7P4', text: 'due Friday' }],
    ['edit 10am to 11am', { type: 'EDIT', code: null, text: '10am to 11am' }],
    [
      'Ek idea hai, daily report',
      { type: 'CONTENT', intentHint: 'IDEA', text: 'Ek idea hai, daily report' },
    ],
    ['yes please call them', { type: 'CONTENT', intentHint: null, text: 'yes please call them' }],
    ['', { type: 'EMPTY' }],
    [
      'Task: Call Ravi, kal 4 baje!',
      { type: 'CONTENT', intentHint: 'TASK', text: 'Call Ravi, kal 4 baje!' },
    ],
    ['new idea - demo\nday', { type: 'CONTENT', intentHint: 'IDEA', text: 'demo\nday' }],
    ['task', { type: 'CONTENT', intentHint: 'TASK', text: '' }],
    // Sentences that only begin like a command stay content
    [
      'stop the printer order',
      { type: 'CONTENT', intentHint: null, text: 'stop the printer order' },
    ],
    ['Tasks are late', { type: 'CONTENT', intentHint: null, text: 'Tasks are late' }],
    ['200', { type: 'CONTENT', intentHint: null, text: '200' }],
  ])('%j', (input, expected) => expect(routeMessage(input)).toEqual(expected));
});

describe('webhook parsing for the worker', () => {
  const body = (messages: object[], id = 'waba-1') => ({
    entry: [{ id, changes: [{ value: { metadata: { phone_number_id: '1' }, messages } }] }],
  });
  it('keeps the id of a tapped button or list row, and never mistakes it for media', () => {
    const [a, b, c] = parseWhatsAppWebhook(
      body([
        {
          id: '1',
          from: '91',
          type: 'interactive',
          interactive: { type: 'button_reply', button_reply: { id: 'ws:x:1', title: 'Alpha' } },
        },
        {
          id: '2',
          from: '91',
          type: 'interactive',
          interactive: { type: 'list_reply', list_reply: { id: 'row', title: 'Beta' } },
        },
        { id: '3', from: '91', type: 'button', button: { payload: 'p', text: 'Yes' } },
      ]),
    );
    expect([a, b, c].map((e) => [e.replyId, e.text, e.mediaId])).toEqual([
      ['ws:x:1', 'Alpha', null],
      ['row', 'Beta', null],
      ['p', 'Yes', null],
    ]);
  });
  it('drops events of another business account when one is expected', () => {
    expect(parseWhatsAppWebhook(body([{ id: '1', from: '91' }]), { wabaId: 'other' })).toEqual([]);
    expect(
      parseWhatsAppWebhook(body([{ id: '1', from: '91' }]), { wabaId: 'waba-1' }),
    ).toHaveLength(1);
  });
});

it('conversation ids separate numbers and channels and reveal no phone number', () => {
  const k = { connectionId: null, phoneNumberId: '1', fromPhone: '919876543210' };
  const ids = [
    k,
    { ...k, connectionId: 'c' },
    { ...k, phoneNumberId: '2' },
    { ...k, fromPhone: '919876543211' },
  ].map(conversationId);
  expect(new Set(ids).size).toBe(4);
  expect(ids.join()).not.toContain('9876543210');
});

describe('replies go to the number that wrote (phase 1 regression)', () => {
  // With the real PhoneService a bare "919876543210" became "91919876543210" on its way to the provider
  it.each(['+919876543210', '919876543210', '+6591234567', '+14155550101'])('%s', async (phone) => {
    const phones = new PhoneService();
    const cfg = config();
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ messages: [{ id: 'm' }] }), { status: 200 }),
      );
    const intellix = new IntellixService(
      cfg,
      undefined as any,
      undefined as any,
      undefined as any,
      phones,
    );
    const prisma = {
      whatsAppInboundEvent: { findFirst: jest.fn(async () => null) },
      notificationConsent: { findFirst: jest.fn(async () => null) },
    };
    const svc = new WhatsAppAssistantReplyService(
      prisma as any,
      cfg,
      intellix,
      {} as any,
      new WhatsAppAssistantPolicyService(cfg),
      phones,
    );
    const out = await svc.sendReply({
      logicalReplyKey: phone,
      channel: { kind: 'PLATFORM', receiverPhoneId: 'plat-1' },
      toPhone: phone,
      purpose: 'HELP',
      text: 'hi',
      inboundTimestamp: new Date(),
    });
    const digits = phone.replace('+', '');
    expect(out.status).toBe('ACCEPTED');
    expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)).to).toBe(digits);
    expect((prisma.whatsAppInboundEvent.findFirst.mock.calls as any)[0][0].where).toMatchObject({
      fromPhone: digits,
      connectionId: null,
      authenticity: { in: ['SIGNED', 'URL_KEY'] },
    });
  });
});

describe('media downloads', () => {
  const cfg = config();
  const svc = (c = cfg) =>
    new WhatsAppMediaService({} as any, c, new WhatsAppAssistantPolicyService(c), {} as any);
  const channel = { kind: 'PLATFORM', receiverPhoneId: 'plat-1' } as const;
  let fetchMock: jest.SpyInstance;
  const lookup = (meta: object) =>
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(meta), { status: 200 }));
  beforeEach(() => {
    delete process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  it.each([
    ['another host', 'https://evil.example.com/a'],
    ['a look-alike host', 'https://lookaside.fbsbx.com.evil.example/a'],
    ['cloud metadata', 'https://169.254.169.254/latest'],
    ['loopback', 'https://127.0.0.1/a'],
  ])('never sends the token to %s', async (_n, url) => {
    lookup({ id: 'm1', mime_type: 'audio/ogg', url });
    await expect(svc().fetchVoice(channel, 'm1')).rejects.toMatchObject({ failure: 'REFUSED' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refuses an internal address even when its host was allow-listed, plain http, and redirects', async () => {
    lookup({ id: 'm1', url: 'https://10.0.0.5/a' });
    await expect(
      svc(config({ 'intellix.assistant.mediaHosts': ['10.0.0.5'] })).fetchVoice(channel, 'm1'),
    ).rejects.toMatchObject({ failure: 'REFUSED' });
    lookup({ id: 'm1', url: 'http://93.184.216.34/a' });
    await expect(svc().fetchVoice(channel, 'm1')).rejects.toMatchObject({ failure: 'REFUSED' });
    lookup({ id: 'm1', url: 'https://93.184.216.34/a' });
    fetchMock.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: 'https://127.0.0.1' } }),
    );
    await expect(svc().fetchVoice(channel, 'm1')).rejects.toMatchObject({
      failure: 'REFUSED',
      message: 'REDIRECT_REFUSED',
    });
  });

  it('stops an oversized body, whatever the metadata claimed, and refuses non-audio and odd ids', async () => {
    lookup({ id: 'm1', file_size: 10, url: 'https://93.184.216.34/a' });
    fetchMock.mockResolvedValueOnce(new Response(Buffer.alloc(70_000), { status: 200 }));
    await expect(
      svc(config({ 'intellix.assistant.maxAudioBytes': 65_536 })).fetchVoice(channel, 'm1'),
    ).rejects.toMatchObject({ failure: 'TOO_LARGE' });
    lookup({ id: 'm1', mime_type: 'image/png', url: 'https://93.184.216.34/a' });
    await expect(svc().fetchVoice(channel, 'm1')).rejects.toMatchObject({ failure: 'UNSUPPORTED' });
    await expect(svc().fetchVoice(channel, '../me')).rejects.toMatchObject({ failure: 'REFUSED' });
    await expect(
      svc(config({ 'intellix.assistant.platformVoiceEnabled': false })).fetchVoice(channel, 'm1'),
    ).rejects.toMatchObject({ failure: 'CONFIG' });
  });

  it('a workspace number never falls back to the platform token', async () => {
    const s = new WhatsAppMediaService(
      { integrationConnection: { findUnique: async () => null } } as any,
      config({ 'intellix.assistant.workspaceVoiceEnabled': true }),
      new WhatsAppAssistantPolicyService(
        config({ 'intellix.assistant.workspaceVoiceEnabled': true }),
      ),
      {} as any,
    );
    await expect(
      s.fetchVoice(
        { kind: 'WORKSPACE', receiverPhoneId: '1', connectionId: 'c', workspaceId: 'w' },
        'm1',
      ),
    ).rejects.toMatchObject({ failure: 'CONFIG' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads the length of an Ogg Opus recording', () => {
    const b = Buffer.alloc(80);
    b.write('OggS', 0, 'latin1');
    b.write('OpusHead', 28, 'latin1');
    b.write('OggS', 50, 'latin1');
    b.writeBigInt64LE(480_000n, 56);
    expect(oggOpusDurationSeconds(b)).toBe(10);
    expect(oggOpusDurationSeconds(Buffer.from('not audio at all'))).toBeNull();
  });
});

it('no workspace takes part unless it is listed, and nothing runs while the assistant is off', () => {
  const on = new WhatsAppAssistantPolicyService(
    config({ 'intellix.assistant.pilotWorkspaceIds': ['ws-1'] }),
  );
  expect([on.workspaceEnabled('WS-1'), on.workspaceEnabled('ws-2')]).toEqual([true, false]);
  expect(new WhatsAppAssistantPolicyService(config()).workspaceEnabled('ws-1')).toBe(false);
  const off = new WhatsAppAssistantPolicyService(
    config({
      'intellix.assistant.enabled': false,
      'intellix.assistant.pilotWorkspaceIds': ['ws-1'],
    }),
  );
  expect([off.workspaceEnabled('ws-1'), off.voiceEnabled('PLATFORM')]).toEqual([false, false]);
});
