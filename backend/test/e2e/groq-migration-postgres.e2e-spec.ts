/**
 * Groq integration, Part 01: the additive migration 20270127000000_groq_provider_foundation on a database that
 * already holds OpenRouter-era AI data. Runs only against a disposable *_test database (never development or
 * production): the database is migrated to the previous migration, filled with fixture rows, then migrated
 * forward, and every existing row must keep its meaning.
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';

const NEW = '20270127000000_groq_provider_foundation';
function testUrl(): string {
  if (process.env.TEST_MIGRATION_DATABASE_URL) return process.env.TEST_MIGRATION_DATABASE_URL;
  const m = fs
    .readFileSync(path.join(__dirname, '../../.env'), 'utf8')
    .match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '').replace('task_management_dev', 'task_management_groq_fixture_test');
}
const URL_ = testUrl();
if (!/_fixture_test(\?|$)/.test(URL_))
  throw new Error('Refusing to run against a non-fixture test database.');

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
const root = path.join(__dirname, '../..');
const deploy = (schema: string) =>
  execFileSync(
    path.join(root, 'node_modules/.bin/prisma'),
    ['migrate', 'deploy', '--schema', schema],
    {
      cwd: root,
      env: { ...process.env, DATABASE_URL: URL_ },
      stdio: 'pipe',
    },
  ).toString();

jest.setTimeout(300_000);

describe('Groq migration on existing data (PostgreSQL)', () => {
  let tmp: string;

  beforeAll(async () => {
    // Fresh schema in the disposable fixture database only
    await prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS public CASCADE');
    await prisma.$executeRawUnsafe('CREATE SCHEMA public');
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'groq-mig-'));
    fs.copyFileSync(path.join(root, 'prisma/schema.prisma'), path.join(tmp, 'schema.prisma'));
    fs.cpSync(path.join(root, 'prisma/migrations'), path.join(tmp, 'migrations'), {
      recursive: true,
      filter: (src) => {
        const base = path.basename(src);
        return !(/^\d{14}_/.test(base) && base >= NEW);
      },
    });
    deploy(path.join(tmp, 'schema.prisma'));
    // OpenRouter-era rows, written with the columns that existed before the migration
    await prisma.$executeRawUnsafe(`INSERT INTO ai_platform_settings (id, config_json, api_key_encrypted, api_key_hint, updated_at)
      VALUES ('platform', '{"defaultTextModel":"openai/gpt-oss-20b","maxRetries":1}', 'sealed-openrouter-key', 'sk-…abcd', now())
      ON CONFLICT (id) DO UPDATE SET config_json = EXCLUDED.config_json, api_key_encrypted = EXCLUDED.api_key_encrypted, api_key_hint = EXCLUDED.api_key_hint`);
    await prisma.$executeRawUnsafe(`INSERT INTO ai_models (id, kind, name, prompt_price, completion_price, updated_at)
      VALUES ('openai/gpt-oss-20b', 'TEXT', 'gpt-oss-20b', '0.00000017', '0.00000036', now()),
             ('openai/whisper-large-v3', 'TRANSCRIPTION', 'Whisper', '0.0000075', '0', now())`);
    await prisma.$executeRawUnsafe(`INSERT INTO ai_price_snapshots (id, model_id, prompt_price, completion_price, request_price, audio_price)
      VALUES ('snap-1', 'openai/gpt-oss-20b', '0.00000017', '0.00000036', '0', '0')`);
    await prisma.$executeRawUnsafe(`INSERT INTO ai_feature_routes (feature, primary_model, fallback_models, updated_at)
      VALUES ('text.generate', 'openai/gpt-oss-20b', '["google/gemini-2.5-flash-lite"]', now())`);
    await prisma.$executeRawUnsafe(`INSERT INTO ai_requests (id, feature, operation, status, model, provider, key_source, cost_nanos, cost_source, prompt_tokens, completion_tokens)
      VALUES ('req-1', 'text.generate', 'GENERATE', 'SUCCESS', 'openai/gpt-oss-20b', 'Groq', 'PLATFORM', 20000, 'GENERATION', 100, 20),
             ('req-2', 'text.generate', 'GENERATE', 'FAILED', 'openai/gpt-oss-20b', null, 'PLATFORM', 0, 'NONE', 0, 0)`);
    await prisma.$executeRawUnsafe(
      `INSERT INTO ai_test_runs (id, kind, status, results_json, cost_nanos) VALUES ('run-1', 'SMOKE', 'PASSED', '[]', 5)`,
    );
    // Now apply the real migration set (only the new migration is pending)
    const out = deploy(path.join(root, 'prisma/schema.prisma'));
    expect(out).toContain(NEW);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('keeps every existing row and its meaning', async () => {
    const models = await prisma.aiModel.findMany({ orderBy: { id: 'asc' } });
    expect(
      models.map((m) => [
        m.id,
        m.provider,
        m.providerModelId,
        m.priceStatus,
        m.promptPrice,
        m.capabilitiesJson,
      ]),
    ).toEqual([
      ['openai/gpt-oss-20b', 'OPENROUTER', 'openai/gpt-oss-20b', 'PUBLISHED', '0.00000017', '{}'],
      [
        'openai/whisper-large-v3',
        'OPENROUTER',
        'openai/whisper-large-v3',
        'PUBLISHED',
        '0.0000075',
        '{}',
      ],
    ]);
    const reqs = await prisma.aiRequest.findMany({ orderBy: { id: 'asc' } });
    expect(
      reqs.map((r) => [
        r.id,
        r.transportProvider,
        r.provider,
        r.costNanos,
        r.costSource,
        r.uncertainCostNanos,
        r.usageUncertain,
      ]),
    ).toEqual([
      ['req-1', 'OPENROUTER', 'Groq', 20000n, 'GENERATION', 0n, false],
      ['req-2', 'OPENROUTER', null, 0n, 'NONE', 0n, false],
    ]);
    const settings = await prisma.aiPlatformSettings.findUniqueOrThrow({
      where: { id: 'platform' },
    });
    expect(settings).toMatchObject({
      apiKeyEncrypted: 'sealed-openrouter-key',
      apiKeyHint: 'sk-…abcd',
      groqKeyEncrypted: null,
      groqKeyStatus: 'NONE',
      configJson: '{"defaultTextModel":"openai/gpt-oss-20b","maxRetries":1}',
    });
    expect(
      await prisma.aiPriceSnapshot.findUniqueOrThrow({ where: { id: 'snap-1' } }),
    ).toMatchObject({ provider: 'OPENROUTER', source: 'CATALOG' });
    expect(
      await prisma.aiFeatureRoute.findUniqueOrThrow({ where: { feature: 'text.generate' } }),
    ).toMatchObject({
      primaryModel: 'openai/gpt-oss-20b',
      routingStrategy: null,
      selectionStrategy: 'PRIMARY_WITH_FALLBACK',
      crossProviderFallback: null,
    });
    expect(reqs.every((r) => r.speechChars === 0 && r.queueMs === null && r.providerTotalMs === null)).toBe(true);
    expect(await prisma.aiTestRun.findUniqueOrThrow({ where: { id: 'run-1' } })).toMatchObject({
      provider: null,
      costNanos: 5n,
    });
    expect(await prisma.aiRequestAttempt.count()).toBe(0);
  });

  it('enforces provider-aware identity and the widened checks', async () => {
    // Same upstream id on Groq is a separate row; the same (provider, provider id) twice is refused
    await prisma.aiModel.create({
      data: {
        id: 'groq:openai/gpt-oss-20b',
        provider: 'GROQ',
        providerModelId: 'openai/gpt-oss-20b',
        kind: 'TEXT',
        name: 'x',
        priceStatus: 'UNKNOWN',
      },
    });
    await expect(
      prisma.aiModel.create({
        data: {
          id: 'groq:dup',
          provider: 'GROQ',
          providerModelId: 'openai/gpt-oss-20b',
          kind: 'TEXT',
          name: 'x',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await prisma.aiRequest.update({ where: { id: 'req-2' }, data: { costSource: 'UNKNOWN' } });
    await expect(
      prisma.aiRequest.update({ where: { id: 'req-2' }, data: { costSource: 'BOGUS' } }),
    ).rejects.toThrow();
    await expect(
      prisma.aiRequest.update({ where: { id: 'req-2' }, data: { transportProvider: 'OTHER' } }),
    ).rejects.toThrow();
    await expect(
      prisma.aiRequest.update({ where: { id: 'req-2' }, data: { uncertainCostNanos: -1n } }),
    ).rejects.toThrow();
    await prisma.aiRequestAttempt.create({
      data: {
        requestId: 'req-1',
        attemptNo: 1,
        feature: 'text.generate',
        transportProvider: 'OPENROUTER',
        model: 'openai/gpt-oss-20b',
        keySource: 'PLATFORM',
        status: 'SUCCESS',
      },
    });
    await expect(
      prisma.aiRequestAttempt.create({
        data: {
          requestId: 'req-1',
          attemptNo: 1,
          feature: 'x.y',
          transportProvider: 'GROQ',
          model: 'm',
          keySource: 'PLATFORM',
          status: 'SUCCESS',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await prisma.aiLimitPolicy.create({
      data: {
        ownerType: 'PLATFORM',
        name: 'Speech cap',
        scopeType: 'GLOBAL',
        metric: 'SPEECH_CHARS',
        period: 'DAY',
        limitValue: 5000,
      },
    });
    await expect(
      prisma.aiLimitPolicy.create({
        data: {
          ownerType: 'PLATFORM',
          name: 'Bogus cap',
          scopeType: 'GLOBAL',
          metric: 'BOGUS_METRIC',
          period: 'DAY',
          limitValue: 100,
        },
      }),
    ).rejects.toThrow();
  });

  it('is a no-op when deployed again', () => {
    expect(deploy(path.join(root, 'prisma/schema.prisma'))).toMatch(/No pending migrations/);
  });
});
