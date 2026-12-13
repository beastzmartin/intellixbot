import { ConfigService } from '@nestjs/config';
import { IntellixService } from '../../src/modules/auth/providers/intellix/intellix.service';

describe('IntellixService Unit Tests', () => {
  let service: IntellixService;

  beforeEach(() => {
    const mockConfig = {
      get: jest.fn((key: string, defaultValue: unknown) => {
        if (key === 'intellix.apiUrl') return 'https://crmapi.intellixapi.com/api/meta';
        if (key === 'intellix.apiVersion') return 'v19.0';
        if (key === 'intellix.phoneNumberId') return '1394502523753822';
        if (key === 'intellix.accessToken') return 'test_bearer_token';
        if (key === 'intellix.authTemplate') return 'authentication_template';
        if (key === 'intellix.templateLanguage') return 'en';
        if (key === 'intellix.requestTimeoutMs') return 10000;
        return defaultValue;
      }),
    } as unknown as ConfigService;

    service = new IntellixService(mockConfig);
  });

  it('should construct the exact endpoint matching IntellixAPI specification', () => {
    const url = service.getEndpointUrl();
    expect(url).toBe('https://crmapi.intellixapi.com/api/meta/v19.0/1394502523753822/messages');
  });

  it('should build exact WhatsApp template payload with identical OTP in body and button', () => {
    const recipient = '919876543210';
    const otp = '582910';

    const payload = service.buildTemplatePayload(recipient, otp);

    expect(payload.messaging_product).toBe('whatsapp');
    expect(payload.recipient_type).toBe('individual');
    expect(payload.to).toBe(recipient);
    expect(payload.type).toBe('template');
    expect(payload.template.name).toBe('authentication_template');
    expect(payload.template.language.code).toBe('en');

    // Body parameter
    expect(payload.template.components[0].type).toBe('body');
    expect(payload.template.components[0].parameters[0].text).toBe(otp);

    // Button parameter (url, index 0)
    expect(payload.template.components[1].type).toBe('button');
    expect(payload.template.components[1].sub_type).toBe('url');
    expect(payload.template.components[1].index).toBe('0');
    expect(payload.template.components[1].parameters[0].text).toBe(otp);
  });

  describe('sendTextMessage (Phase 1 free-form session reply)', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
      global.fetch = originalFetch;
      jest.restoreAllMocks();
    });

    it('builds Meta-compatible text payload with digits-only recipient', () => {
      const payload = service.buildTextPayload('+91 98765-43210', 'Draft ready', false);
      expect(payload).toEqual({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '919876543210',
        type: 'text',
        text: { preview_url: false, body: 'Draft ready' },
      });
    });

    it('sends Bearer auth text request and returns ACCEPTED with providerMessageId', async () => {
      const fetchMock = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ messages: [{ id: 'wamid.text.1' }] }),
      });
      global.fetch = fetchMock as any;

      const res = await service.sendTextMessage('+919876543210', 'Review task: Fix bug', {
        correlationId: 'corr-1',
      });

      expect(res).toEqual({
        success: true,
        status: 'ACCEPTED',
        providerMessageId: 'wamid.text.1',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://crmapi.intellixapi.com/api/meta/v19.0/1394502523753822/messages');
      expect(init.headers.Authorization).toBe('Bearer test_bearer_token');
      expect(JSON.parse(init.body)).toEqual({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '919876543210',
        type: 'text',
        text: { preview_url: false, body: 'Review task: Fix bug' },
      });
    });

    it('validates text content and phone numbers without network calls', async () => {
      const fetchMock = jest.fn();
      global.fetch = fetchMock as any;

      const emptyRes = await service.sendTextMessage('919876543210', '   ');
      expect(emptyRes).toMatchObject({ success: false, status: 'REJECTED', errorCode: 'EMPTY_TEXT' });

      const longRes = await service.sendTextMessage('919876543210', 'a'.repeat(4097));
      expect(longRes).toMatchObject({ success: false, status: 'REJECTED', errorCode: 'TEXT_TOO_LONG' });

      const badPhoneRes = await service.sendTextMessage('123', 'Hello');
      expect(badPhoneRes).toMatchObject({ success: false, status: 'REJECTED', errorCode: 'INVALID_PHONE' });

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('maps HTTP errors to REJECTED and AbortError timeout to UNKNOWN', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        json: async () => ({ error: { code: 131047, message: 'Re-engagement message' } }),
      }) as any;

      const rejected = await service.sendTextMessage('919876543210', 'Hello');
      expect(rejected).toMatchObject({
        success: false,
        status: 'REJECTED',
        errorCode: 'META_131047',
      });

      const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
      global.fetch = jest.fn().mockRejectedValue(abortErr) as any;

      const unknown = await service.sendTextMessage('919876543210', 'Hello');
      expect(unknown).toMatchObject({
        success: false,
        status: 'UNKNOWN',
        errorCode: 'PROVIDER_TIMEOUT',
      });
    });

    it('returns CONFIGURATION_ERROR when token is missing without touching OTP behavior', async () => {
      const noTokenConfig = {
        get: jest.fn((key: string, defaultValue: unknown) =>
          key === 'intellix.accessToken' ? '' : defaultValue,
        ),
      } as unknown as ConfigService;
      const svc = new IntellixService(noTokenConfig);
      const res = await svc.sendTextMessage('919876543210', 'Hello');
      expect(res).toMatchObject({
        success: false,
        status: 'CONFIGURATION_ERROR',
        errorCode: 'INTELLIX_ACCESS_TOKEN_MISSING',
      });
    });
  });
});
