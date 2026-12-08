import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'crypto';
import { DatabaseConnectionManager, compareSchema } from '../../src/modules/infrastructure/databases/database-connection-manager.service';
import { isPrivateAddress, validateDatabaseHost } from '../../src/modules/infrastructure/databases/database-host-guard';
import { DatabaseSecretVault } from '../../src/modules/infrastructure/databases/database-secret-vault.service';
import {
  buildPrismaUrl, ConnectionTarget, describeDbError, maskedUrl, parseConnectionUrl, sanitizeDbError,
} from '../../src/modules/infrastructure/databases/database-url.util';

const key = () => randomBytes(32).toString('base64');
const target = (over: Partial<ConnectionTarget> = {}): ConnectionTarget => ({
  host: 'db.example.com', port: 6543, databaseName: 'app', username: 'app_user', password: 'p@ss:w/rd',
  sslMode: 'REQUIRE', poolerMode: 'NONE', connectTimeoutMs: 10_000, connectionLimit: 1, ...over,
});

describe('Database registry: connection URLs', () => {
  it('parses a URL with encoded credentials and sslmode', () => {
    const p = parseConnectionUrl('postgresql://u%40x:p%3Aw@db-01.db.getvoroa.com:10535/27y37?sslmode=require');
    expect(p).toEqual({ host: 'db-01.db.getvoroa.com', port: 10535, databaseName: '27y37', username: 'u@x', password: 'p:w', sslMode: 'REQUIRE' });
  });

  it('rejects other schemes and incomplete URLs without echoing them', () => {
    expect(() => parseConnectionUrl('mysql://a:b@h/db')).toThrow(/postgresql/);
    try {
      parseConnectionUrl('postgresql://h:5432/');
    } catch (e) {
      expect(JSON.stringify((e as { response: unknown }).response)).not.toContain('h:5432');
    }
  });

  it('builds a Prisma URL that encodes secrets, pins TLS and marks transaction poolers', () => {
    const url = buildPrismaUrl(target({ poolerMode: 'TRANSACTION', sslMode: 'VERIFY_FULL' }));
    expect(url).toContain('app_user:p%40ss%3Aw%2Frd@db.example.com:6543/app?');
    expect(url).toContain('sslmode=require');
    expect(url).toContain('sslaccept=strict');
    expect(url).toContain('pgbouncer=true');
    expect(buildPrismaUrl(target(), '2001:4860::1')).toContain('@[2001:4860::1]:6543/');
  });

  it('masks the password and scrubs credentials out of driver errors', () => {
    expect(maskedUrl({ host: 'h.com', port: 5432, databaseName: 'd', username: 'u' })).toBe('postgresql://u:••••••@h.com:5432/d');
    const msg = sanitizeDbError('failed for postgresql://u:hunter22@h/d with hunter22', ['hunter22']);
    expect(msg).not.toContain('hunter22');
    expect(describeDbError({ errorCode: 'P1000', message: 'x' }).message).toMatch(/username or password/);
  });
});

describe('Database registry: SSRF host guard', () => {
  const opts = (over = {}) => ({ allowPrivate: false, allowedSuffixes: [], resolve: async () => ['93.184.216.34'], ...over });

  it.each(['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1'])(
    'treats %s as private', (ip) => expect(isPrivateAddress(ip)).toBe(true),
  );
  it('treats public addresses as public', () => {
    expect(isPrivateAddress('93.184.216.34')).toBe(false);
    expect(isPrivateAddress('2606:4700::1111')).toBe(false);
  });

  it('refuses hosts that resolve to private addresses (DNS rebinding to the metadata service)', async () => {
    await expect(validateDatabaseHost('evil.example.com', 5432, opts({ resolve: async () => ['93.184.216.34', '169.254.169.254'] }))).rejects.toThrow(/never allowed/);
  });
  it('refuses low ports, bad names, localhost and IP literals in private ranges', async () => {
    await expect(validateDatabaseHost('db.example.com', 22, opts())).rejects.toThrow(/port/);
    await expect(validateDatabaseHost('bad_host!', 5432, opts())).rejects.toThrow(/not valid/);
    await expect(validateDatabaseHost('localhost', 5432, opts())).rejects.toThrow(/internal/);
    await expect(validateDatabaseHost('10.0.0.5', 5432, opts())).rejects.toThrow(/private/);
  });
  it('enforces the allow-list and returns the pinned address', async () => {
    await expect(validateDatabaseHost('db.other.com', 5432, opts({ allowedSuffixes: ['getvoroa.com'] }))).rejects.toThrow(/allowed/);
    const ok = await validateDatabaseHost('db-1.db.getvoroa.com', 20535, opts({ allowedSuffixes: ['getvoroa.com'] }));
    expect(ok.pinned).toBe('93.184.216.34');
  });
  it('pins an IPv4 address when the host has both families', async () => {
    const ok = await validateDatabaseHost('db.example.com', 5432, opts({ resolve: async () => ['2606:4700::1111', '93.184.216.34'] }));
    expect(ok.pinned).toBe('93.184.216.34');
  });
  it('allows private networks only when explicitly enabled', async () => {
    const ok = await validateDatabaseHost('10.0.0.5', 5432, opts({ allowPrivate: true }));
    expect(ok.pinned).toBe('10.0.0.5');
  });
  it('never allows the metadata/link-local range, even with private hosts enabled', async () => {
    await expect(validateDatabaseHost('169.254.169.254', 5432, opts({ allowPrivate: true }))).rejects.toThrow(/never allowed/);
    await expect(validateDatabaseHost('x.example.com', 5432, opts({ allowPrivate: true, resolve: async () => ['fe80::1'] }))).rejects.toThrow(/never allowed/);
  });
});

describe('Database registry: credential vault', () => {
  const withKeys = (keys: string) => {
    const prev = process.env.DB_REGISTRY_ENCRYPTION_KEYS;
    process.env.DB_REGISTRY_ENCRYPTION_KEYS = keys;
    try {
      return new DatabaseSecretVault();
    } finally {
      process.env.DB_REGISTRY_ENCRYPTION_KEYS = prev;
    }
  };

  it('round-trips with AES-256-GCM and binds the ciphertext to server and version', () => {
    const v = withKeys(`k1:${key()}`);
    const { sealed, keyId } = v.seal('s3cret', 'srv-1', 1);
    expect(sealed).not.toContain('s3cret');
    expect(v.open(sealed, keyId, 'srv-1', 1)).toBe('s3cret');
    expect(() => v.open(sealed, keyId, 'srv-2', 1)).toThrow();
    expect(() => v.open(sealed, keyId, 'srv-1', 2)).toThrow();
  });

  it('detects tampering', () => {
    const v = withKeys(`k1:${key()}`);
    const { sealed, keyId } = v.seal('s3cret', 'srv', 1);
    const parts = sealed.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => v.open(parts.join('.'), keyId, 'srv', 1)).toThrow();
  });

  it('rotates keys: new seals use the first key, old seals still open', () => {
    const k1 = key();
    const old = withKeys(`k1:${k1}`).seal('pw', 'srv', 1);
    const v = withKeys(`k2:${key()},k1:${k1}`);
    expect(v.activeKeyId).toBe('k2');
    expect(v.open(old.sealed, 'k1', 'srv', 1)).toBe('pw');
    expect(v.seal('pw', 'srv', 1).keyId).toBe('k2');
  });

  it('fails closed without a key and reports malformed keys without crashing', () => {
    expect(() => withKeys('').seal('x', 's', 1)).toThrow(/not configured/);
    const bad = withKeys('k1:short');
    expect(bad.configured).toBe(false);
    expect(() => bad.assertConfigured()).toThrow(/misconfigured/);
  });
});

describe('Database registry: schema comparison', () => {
  const want = ['001_a', '002_b', '003_c'];
  it.each([
    [want, true, 10, 'MATCHING'],
    [['001_a', '002_b'], true, 10, 'BEHIND'],
    [[...want, '004_x'], true, 10, 'AHEAD'],
    [['001_a', '009_x'], true, 10, 'DIVERGED'],
    [[], false, 0, 'EMPTY'],
    [[], false, 5, 'UNMANAGED'],
  ])('applied %j (managed %s, %s tables) is %s', (applied, managed, tables, status) => {
    expect(compareSchema(applied as string[], want, managed as boolean, tables as number).status).toBe(status);
  });
});

describe('Database registry: connection manager', () => {
  const fakeClient = (impl: () => Promise<unknown>) =>
    ({ $disconnect: jest.fn().mockResolvedValue(undefined), $queryRaw: jest.fn(impl) }) as unknown as PrismaClient;

  it('reuses one cached client per server and endpoint', async () => {
    const m = new DatabaseConnectionManager();
    const create = jest.fn(() => fakeClient(async () => 1));
    m.createClient = create;
    for (let i = 0; i < 3; i++) await m.runReadOnly('s1', 'direct', target(), 'h', async () => 'ok');
    expect(create).toHaveBeenCalledTimes(1);
    expect(m.stats().cachedClients).toBe(1);
    await m.onModuleDestroy();
    expect(m.stats().cachedClients).toBe(0);
  });

  it('closes throwaway clients used for unsaved configurations', async () => {
    const m = new DatabaseConnectionManager();
    const client = fakeClient(async () => 1);
    m.createClient = () => client;
    await m.runReadOnly(null, 'direct', target(), 'h', async () => 'ok');
    expect(client.$disconnect).toHaveBeenCalled();
    expect(m.stats().cachedClients).toBe(0);
  });

  it('never retries authentication errors, retries unreachable ones, then opens the breaker', async () => {
    const m = new DatabaseConnectionManager();
    m.createClient = () => fakeClient(async () => 1);
    const auth = jest.fn().mockRejectedValue(Object.assign(new Error('bad'), { errorCode: 'P1000' }));
    await expect(m.runReadOnly('s1', 'direct', target(), 'h', auth)).rejects.toThrow('bad');
    expect(auth).toHaveBeenCalledTimes(1);

    const down = jest.fn().mockRejectedValue(Object.assign(new Error('down'), { errorCode: 'P1001' }));
    await expect(m.runReadOnly('s2', 'direct', target(), 'h', down, { attempts: 2 })).rejects.toThrow('down');
    expect(down).toHaveBeenCalledTimes(2);
    for (let i = 0; i < m.breakerThreshold; i++) await m.runReadOnly('s3', 'direct', target(), 'h', down, { attempts: 1 }).catch(() => undefined);
    expect(m.breakerState('s3').open).toBe(true);
    await expect(m.runReadOnly('s3', 'direct', target(), 'h', async () => 'ok')).rejects.toThrow(/paused/);
    m.resetBreaker('s3');
    await expect(m.runReadOnly('s3', 'direct', target(), 'h', async () => 'ok')).resolves.toBe('ok');
    await m.onModuleDestroy();
  });

  it('applies backpressure when a client has too many requests in flight', async () => {
    const m = new DatabaseConnectionManager();
    m.createClient = () => fakeClient(async () => 1);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const busy = Array.from({ length: m.maxInFlight }, () => m.runReadOnly('s1', 'direct', target(), 'h', () => gate));
    await new Promise((r) => setImmediate(r));
    await expect(m.runReadOnly('s1', 'direct', target(), 'h', async () => 'x')).rejects.toThrow(/too many/);
    release();
    await Promise.all(busy);
    await m.onModuleDestroy();
  });

  it('evicts the least recently used idle client when the cache is full', async () => {
    const m = new DatabaseConnectionManager();
    const made: PrismaClient[] = [];
    m.createClient = () => {
      const c = fakeClient(async () => 1);
      made.push(c);
      return c;
    };
    for (let i = 0; i <= m.maxClients; i++) await m.runReadOnly(`s${i}`, 'direct', target(), 'h', async () => 'ok');
    expect(m.stats().cachedClients).toBe(m.maxClients);
    expect(made[0].$disconnect).toHaveBeenCalled();
    await m.onModuleDestroy();
  });
});
