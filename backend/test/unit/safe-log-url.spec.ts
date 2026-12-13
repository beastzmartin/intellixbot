import { Logger } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { LoggingInterceptor } from '../../src/common/interceptors/logging.interceptor';
import { safeLogUrl } from '../../src/common/utils/safe-log-url.util';

const KEY = 'a1'.repeat(20);
const URL_ = `/api/v1/integrations/webhooks/whatsapp/platform/${KEY}`;

describe('safeLogUrl', () => {
  it('masks the webhook key and nothing else', () => {
    expect(safeLogUrl(`${URL_}?echo=true&challange=X`)).toBe(
      '/api/v1/integrations/webhooks/whatsapp/platform/[key]?echo=true&challange=X',
    );
    const workspace = '/api/v1/integrations/webhooks/whatsapp/0b0e6c1e-0000-4000-8000-000000000000';
    expect(safeLogUrl(workspace)).toBe(workspace);
    expect(safeLogUrl(undefined)).toBe('');
  });

  it('the request log never contains the key, on success or failure', async () => {
    const lines: string[] = [];
    const spies = (['log', 'warn'] as const).map((m) =>
      jest
        .spyOn(Logger.prototype, m)
        .mockImplementation((...args: unknown[]) => void lines.push(String(args[0]))),
    );
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ method: 'POST', url: URL_, headers: {} }),
        getResponse: () => ({ statusCode: 200 }),
      }),
    } as never;
    const i = new LoggingInterceptor();
    await lastValueFrom(i.intercept(context, { handle: () => of(1) }));
    await lastValueFrom(
      i.intercept(context, { handle: () => throwError(() => new Error('no')) }),
    ).catch(() => undefined);
    spies.forEach((s) => s.mockRestore());
    expect(lines).toHaveLength(2);
    expect(lines.join()).toContain('/platform/[key]');
    expect(lines.join()).not.toContain(KEY);
  });
});
