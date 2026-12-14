import { Controller, Get, INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Throttle, ThrottlerModule } from '@nestjs/throttler';
import * as request from 'supertest';
import { SessionThrottlerGuard } from '../../src/common/guards/session-throttler.guard';
import { appConfig } from '../../src/config/app.config';
import { validateEnvironment } from '../../src/config/env.validation';
import { isLocalRuntime } from '../../src/config/runtime-mode';
import { isLocalDevEnvironment } from '../../src/modules/auth/auth.constants';
import { SecretBoxService } from '../../src/modules/auth/services/secret-box.service';
import { privateNetworkAllowed } from '../../src/modules/integrations-hub/core/net-guard';

const SECRET = 'unit-test-secret-unit-test-secret-32';
const env = { ...process.env };
afterEach(() => {
  process.env = { ...env };
});

@Controller()
class ProbeController {
  @Get('plain')
  plain() {
    return 'ok';
  }

  @Throttle({ default: { limit: 1, ttl: 60_000 } })
  @Get('strict')
  strict() {
    return 'ok';
  }
}

describe('PHX-012 request limit', () => {
  let app: INestApplication;

  beforeEach(async () => {
    process.env.THROTTLE_LIMIT = '3';
    delete process.env.THROTTLE_TTL;
    const cfg = appConfig();
    const mod = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: cfg.throttle.ttlMs, limit: cfg.throttle.limit }])],
      controllers: [ProbeController],
      providers: [
        { provide: APP_GUARD, useClass: SessionThrottlerGuard },
        {
          provide: ConfigService,
          useValue: { get: (k: string) => (k === 'auth.jwtSecret' ? SECRET : undefined) },
        },
      ],
    }).compile();
    app = mod.createNestApplication();
    await app.init();
  });
  afterEach(() => app.close());

  const hit = async (path = '/plain', token?: string) => {
    const r = request(app.getHttpServer()).get(path);
    return (await (token ? r.set('Authorization', `Bearer ${token}`) : r)).status;
  };
  const session = (sessionId: string, secret = SECRET) =>
    new JwtService({}).sign({ sub: 'u', sessionId }, { secret, expiresIn: 60 });

  it('defaults to one minute: the count is still there after the old 60 ms window', async () => {
    expect(appConfig().throttle.ttlMs).toBe(60_000);
    for (let i = 0; i < 3; i++) expect(await hit()).toBe(200);
    expect(await hit()).toBe(429);
    await new Promise((r) => setTimeout(r, 150));
    expect(await hit()).toBe(429);
  });

  it('keeps route overrides', async () => {
    expect(await hit('/strict')).toBe(200);
    expect(await hit('/strict')).toBe(429);
  });

  it('counts signed-in people separately behind one address, but not made-up tokens', async () => {
    const [a, b] = [session('a'), session('b')];
    for (let i = 0; i < 3; i++) expect(await hit('/plain', a)).toBe(200);
    expect(await hit('/plain', a)).toBe(429);
    expect(await hit('/plain', b)).toBe(200);
    const forged = await Promise.all(
      ['x1', 'x2', 'x3', 'x4'].map((id) =>
        hit('/plain', session(id, 'not-the-server-secret-not-the-server')),
      ),
    );
    expect(forged.filter((s) => s === 429)).toHaveLength(1);
  });
});

describe('PHX-018 validated runtime mode', () => {
  const base = {
    DATABASE_URL: 'postgresql://x',
    REDIS_HOST: 'h',
    OTP_HASH_SECRET: 'x'.repeat(40),
    AUTH_ACCESS_TOKEN_SECRET: 'y'.repeat(40),
    AUTH_ENCRYPTION_KEY: 'z'.repeat(40),
  };

  it('refuses to start without a known mode', () => {
    for (const NODE_ENV of [undefined, '', 'prod', 'Production']) {
      expect(() => validateEnvironment({ ...base, NODE_ENV })).toThrow(/NODE_ENV must be set/);
    }
    for (const NODE_ENV of ['development', 'test', 'staging', 'production']) {
      expect(() => validateEnvironment({ ...base, NODE_ENV })).not.toThrow();
    }
  });

  it('asks staging for the same strong secrets as production', () => {
    for (const NODE_ENV of ['staging', 'production']) {
      expect(() => validateEnvironment({ ...base, NODE_ENV, OTP_HASH_SECRET: undefined })).toThrow(
        /OTP_HASH_SECRET/,
      );
      expect(() =>
        validateEnvironment({ ...base, NODE_ENV, AUTH_ACCESS_TOKEN_SECRET: 'short' }),
      ).toThrow(/AUTH_ACCESS_TOKEN_SECRET/);
    }
  });

  it('rejects a throttle window given in milliseconds', () => {
    expect(() => validateEnvironment({ ...base, NODE_ENV: 'test', THROTTLE_TTL: 60_000 })).toThrow(
      /THROTTLE_TTL/,
    );
  });

  it('switches development behaviour on only for an explicit local mode', () => {
    process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK = 'true';
    const box = () => new SecretBoxService({ get: (_k: string, d: string) => d } as any);
    for (const mode of ['development', 'test']) {
      process.env.NODE_ENV = mode;
      expect([isLocalRuntime(), isLocalDevEnvironment(), privateNetworkAllowed()]).toEqual([
        true,
        true,
        true,
      ]);
      expect(box).not.toThrow();
    }
    for (const mode of ['staging', 'production', 'prod', undefined]) {
      if (mode) process.env.NODE_ENV = mode;
      else delete process.env.NODE_ENV;
      expect([isLocalRuntime(), isLocalDevEnvironment(), privateNetworkAllowed()]).toEqual([
        false,
        false,
        false,
      ]);
      expect(box).toThrow(/AUTH_ENCRYPTION_KEY/);
    }
  });
});
