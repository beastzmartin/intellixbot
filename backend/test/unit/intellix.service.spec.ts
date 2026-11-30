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
});
