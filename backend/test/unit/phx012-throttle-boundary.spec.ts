/**
 * PHX-012: the exact one-minute boundary of the default request limit, on the real guard and the real in-memory
 * storage of the installed @nestjs/throttler (5.2.0), under a controlled clock.
 *
 * How the installed storage counts (read from node_modules/@nestjs/throttler/dist/throttler.service.js): every
 * request, refused ones included, adds one hit, and each hit is removed exactly `ttl` milliseconds after it was
 * made. A bucket therefore reopens when fewer than `limit` hits remain from the last 60 seconds.
 */
import { Reflector } from '@nestjs/core';
import { ThrottlerException, ThrottlerStorageService } from '@nestjs/throttler';
import { SessionThrottlerGuard } from '../../src/common/guards/session-throttler.guard';
import { appConfig } from '../../src/config/app.config';

class Probe {
  plain() {
    return 'ok';
  }
}

async function guardWith(limit: number) {
  delete process.env.THROTTLE_TTL;
  const ttl = appConfig().throttle.ttlMs;
  const guard = new SessionThrottlerGuard(
    [{ ttl, limit }],
    new ThrottlerStorageService(),
    new Reflector(),
    { get: () => undefined } as any,
  );
  await guard.onModuleInit();
  const hit = async (ip: string, handler: (...a: unknown[]) => unknown = Probe.prototype.plain) => {
    const req = { ip, headers: {} };
    const res = { header: () => undefined };
    const ctx: any = {
      getHandler: () => handler,
      getClass: () => Probe,
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
      getType: () => 'http',
    };
    try {
      return (await guard.canActivate(ctx)) ? 200 : 403;
    } catch (e) {
      if (e instanceof ThrottlerException) return 429;
      throw e;
    }
  };
  return { ttl, hit };
}

describe('PHX-012 one-minute window, boundary by boundary (limit 2)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-15T10:00:00.000Z'));
  });
  afterEach(() => jest.useRealTimers());

  const exhaust = async (hit: (ip: string) => Promise<number>, ip: string) => {
    expect(await hit(ip)).toBe(200);
    expect(await hit(ip)).toBe(200);
  };

  it('uses 60 000 ms when THROTTLE_TTL is not set', async () => {
    const { ttl } = await guardWith(2);
    expect(ttl).toBe(60_000);
  });

  it('first and second requests pass, the third in the same bucket is refused', async () => {
    const { hit } = await guardWith(2);
    await exhaust(hit, '10.0.0.1');
    expect(await hit('10.0.0.1')).toBe(429);
  });

  it.each([
    ['one second later', 1_000, 429],
    ['one millisecond before the window ends', 59_999, 429],
    ['exactly when the window ends', 60_000, 200],
  ])('%s', async (_name, after, expected) => {
    const { hit } = await guardWith(2);
    await exhaust(hit, '10.0.0.2');
    jest.advanceTimersByTime(after);
    expect(await hit('10.0.0.2')).toBe(expected);
  });

  it('another tracker has its own allowance', async () => {
    const { hit } = await guardWith(2);
    await exhaust(hit, '10.0.0.3');
    expect(await hit('10.0.0.3')).toBe(429);
    expect(await hit('10.0.0.4')).toBe(200);
  });

  it('a refused request also counts for its own 60 seconds', async () => {
    const { hit } = await guardWith(2);
    await exhaust(hit, '10.0.0.5');
    jest.advanceTimersByTime(59_999);
    expect(await hit('10.0.0.5')).toBe(429); // counted, expires at 119 999
    jest.advanceTimersByTime(1);
    expect(await hit('10.0.0.5')).toBe(200); // the first two expired; one refused hit remains
    expect(await hit('10.0.0.5')).toBe(429);
  });
});
