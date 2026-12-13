import * as crypto from 'crypto';
import { ForbiddenException } from '@nestjs/common';
import { parseWhatsAppWebhook, WhatsAppInboundService } from '../../src/modules/integrations-hub/messaging/whatsapp-inbound.service';

const payload = {
  entry: [
    {
      changes: [
        {
          value: {
            metadata: { phone_number_id: '111' },
            messages: [
              { id: 'wamid.A', from: '+91 98765-43210', type: 'text', timestamp: '1700000000', text: { body: 'create task: pay rent' } },
              { id: 'wamid.B', from: '919876543210', type: 'audio', audio: { id: 'media-1' } },
              { from: '1', type: 'text' },
            ],
            statuses: [{ id: 'wamid.C', status: 'delivered', recipient_id: '919876543210', timestamp: '1700000001' }, { id: 'x' }],
          },
        },
      ],
    },
  ],
};

describe('parseWhatsAppWebhook', () => {
  it('extracts messages and receipts and skips malformed items', () => {
    const e = parseWhatsAppWebhook(payload);
    expect(e.map((x) => x.providerEventId)).toEqual(['msg:wamid.A', 'msg:wamid.B', 'status:wamid.C:delivered']);
    expect(e[0]).toMatchObject({ fromPhone: '919876543210', text: 'create task: pay rent', phoneNumberId: '111' });
    expect(e[1]).toMatchObject({ messageType: 'audio', mediaId: 'media-1' });
  });
  it('never throws on junk', () => {
    expect(parseWhatsAppWebhook(null)).toEqual([]);
    expect(parseWhatsAppWebhook({ entry: [{ changes: [null, { value: 5 }] }] })).toEqual([]);
  });
});

describe('WhatsAppInboundService', () => {
  const create = jest.fn(async ({ data }: any) => ({ count: data.length }));
  const svc = new WhatsAppInboundService({ whatsAppInboundEvent: { createMany: create } } as any);
  const body = Buffer.from(JSON.stringify(payload));
  const sign = (secret: string) => 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');

  afterEach(() => {
    delete process.env.INTELLIX_WEBHOOK_SIGNING_SECRET;
    delete process.env.INTELLIX_WEBHOOK_VERIFY_TOKEN;
    delete process.env.INTELLIX_WEBHOOK_ALLOW_UNSIGNED;
    create.mockClear();
  });

  it('answers the handshake only with the right token', () => {
    process.env.INTELLIX_WEBHOOK_VERIFY_TOKEN = 'tok';
    expect(svc.verify('subscribe', 'tok', 'abc')).toBe('abc');
    expect(() => svc.verify('subscribe', 'bad', 'abc')).toThrow(ForbiddenException);
  });
  it('echoes the IntellixAPI URL-check code only when well formed', () => {
    expect(svc.echoChallenge('true', 'HUSC5B')).toBe('HUSC5B');
    expect(svc.echoChallenge('false', 'HUSC5B')).toBeNull();
    expect(svc.echoChallenge('true', '<script>')).toBeNull();
    expect(svc.echoChallenge('true', undefined)).toBeNull();
  });
  it('refuses the handshake when no token is configured', () => {
    expect(() => svc.verify('subscribe', '', 'abc')).toThrow(ForbiddenException);
  });
  it('fails closed without a signing secret', async () => {
    await expect(svc.receive(body, sign('s'), payload)).rejects.toBeInstanceOf(ForbiddenException);
    expect(create).not.toHaveBeenCalled();
  });
  it('rejects a bad signature and stores nothing', async () => {
    process.env.INTELLIX_WEBHOOK_SIGNING_SECRET = 's';
    await expect(svc.receive(body, sign('other'), payload)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.receive(body, undefined, payload)).rejects.toBeInstanceOf(ForbiddenException);
    expect(create).not.toHaveBeenCalled();
  });
  it('allows unsigned POSTs only when INTELLIX_WEBHOOK_ALLOW_UNSIGNED=true', async () => {
    process.env.INTELLIX_WEBHOOK_ALLOW_UNSIGNED = 'true';
    await expect(svc.receive(body, undefined, payload)).resolves.toEqual({ stored: 3, duplicates: 0 });
  });
  it('stores events for a valid signature, ignoring duplicates', async () => {
    process.env.INTELLIX_WEBHOOK_SIGNING_SECRET = 's';
    await expect(svc.receive(body, sign('s'), payload)).resolves.toEqual({ stored: 3, duplicates: 0 });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
  });
});
