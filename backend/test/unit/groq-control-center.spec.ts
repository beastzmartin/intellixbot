/**
 * Groq integration, Part 04 (Enterprise AI Control Center):
 * Unit verification of unit-safe selection strategies (COST_FIRST, LATENCY_FIRST sample gating,
 * PRIMARY_WITH_FALLBACK), speech synthesis limits, Groq/OpenRouter redaction & internal field stripping,
 * provider/scope circuit-breaker snapshots & selective resets, and unit-appropriate catalog view pricing.
 */
import type { AiModel } from '@prisma/client';
import { AiRouteHint } from '../../src/modules/ai/core/ai-hooks';
import { redactInternals } from '../../src/modules/ai/core/redact-internals.interceptor';
import { ProviderCircuitBreaker } from '../../src/modules/ai/core/voice-routing';
import {
  formatLimit,
  LIMIT_METRICS,
  limitInUnits,
  redact,
  SELECTION_STRATEGIES,
} from '../../src/modules/ai/management/control.core';
import { AiCatalogService } from '../../src/modules/ai/services/ai-catalog.service';
import { AiEngineService } from '../../src/modules/ai/services/ai-engine.service';
import {
  normalizePlatformConfig,
  normalizeWorkspaceConfig,
} from '../../src/modules/ai/services/ai-settings.service';

function makeModel(over: Partial<AiModel>): AiModel {
  return {
    id: over.id ?? 'openai/gpt-4o-mini',
    provider: over.provider ?? 'OPENROUTER',
    providerModelId: over.providerModelId ?? over.id ?? 'openai/gpt-4o-mini',
    kind: over.kind ?? 'TEXT',
    name: over.name ?? 'Test model',
    contextLength: 131072,
    maxCompletionTokens: 8192,
    promptPrice: over.promptPrice ?? '0.00000015',
    completionPrice: over.completionPrice ?? '0.0000006',
    requestPrice: over.requestPrice ?? '0',
    audioPrice: over.audioPrice ?? '0',
    pricingJson: over.pricingJson ?? '{}',
    priceStatus: over.priceStatus ?? 'PUBLISHED',
    priceSource: over.priceSource ?? 'https://openrouter.ai',
    priceVerifiedAt: over.priceVerifiedAt ?? new Date(),
    capabilitiesJson: over.capabilitiesJson ?? '{}',
    inputModalities: '["text"]',
    outputModalities: '["text"]',
    supportedParameters: '["response_format","structured_outputs"]',
    isAvailable: over.isAvailable ?? true,
    expirationDate: null,
    lastSeenAt: new Date(),
    ...over,
  } as AiModel;
}

describe('Groq Part 04: Control Center limits, selection strategies, redaction & circuit snapshot', () => {
  it('supports SPEECH_CHARS limits and formatting cleanly', () => {
    expect(LIMIT_METRICS).toContain('SPEECH_CHARS');
    expect(limitInUnits({ metric: 'SPEECH_CHARS', limitValue: 2500.9 })).toBe(2500);
    expect(formatLimit('SPEECH_CHARS', 1500)).toBe('1,500 speech characters');
    expect(SELECTION_STRATEGIES).toEqual([
      'PRIMARY_WITH_FALLBACK',
      'COST_FIRST',
      'LATENCY_FIRST',
    ]);
  });

  it('redacts Groq gsk_ keys, OpenRouter keys, secrets, emails and numbers in logs', () => {
    const out = redact(
      'Failed gsk_testGroqSecret123456 and sk-or-v1-secretkey999999 for admin@intellix.bot Bearer tok_abcdef123',
      500,
    );
    expect(out).not.toContain('gsk_testGroqSecret123456');
    expect(out).not.toContain('sk-or-v1-secretkey999999');
    expect(out).not.toContain('admin@intellix.bot');
    expect(out).not.toContain('tok_abcdef123');
    expect(out).toContain('[key]');
    expect(out).toContain('[email]');
    expect(out).toContain('[secret]');
  });

  it('strips Part 04 internal cost, pricing and key-hint fields while preserving workspace-visible charge fields', () => {
    const cleaned = redactInternals({
      chargedUsd: 0.012,
      credits: { remainingUsd: 4.5 },
      costUsd: 0.004,
      finalizedCostUsd: 0.004,
      uncertainCostUsd: 0.001,
      groqKeyHint: '…1234',
      openrouterKeyHint: '…9999',
      audioPerHourUsd: 0.04,
      perMillionCharactersUsd: 50,
      markupBps: 1500,
      data: { title: 'Review price sheet' },
    }) as any;
    expect(cleaned.chargedUsd).toBe(0.012);
    expect(cleaned.credits).toEqual({ remainingUsd: 4.5 });
    expect(cleaned.data.title).toBe('Review price sheet');
    expect(cleaned.costUsd).toBeUndefined();
    expect(cleaned.finalizedCostUsd).toBeUndefined();
    expect(cleaned.uncertainCostUsd).toBeUndefined();
    expect(cleaned.groqKeyHint).toBeUndefined();
    expect(cleaned.openrouterKeyHint).toBeUndefined();
    expect(cleaned.audioPerHourUsd).toBeUndefined();
    expect(cleaned.perMillionCharactersUsd).toBeUndefined();
    expect(cleaned.markupBps).toBeUndefined();
  });

  it('exposes scoped circuit breaker snapshots and resets selectively by provider or model', () => {
    const breaker = new ProviderCircuitBreaker();
    const now = 1_700_000_000_000;
    // Workspace B BYOK key fails 5 times: opens only ws:ws-b, not platform or ws:ws-a
    for (let i = 0; i < 5; i++) {
      breaker.failure('GROQ', 'groq:llama-3.1-8b-instant', 'ws:ws-b', 'AI_KEY_INVALID', now + i);
    }
    expect(breaker.isOpen('GROQ', 'groq:llama-3.1-8b-instant', 'ws:ws-b', now + 10)).toBe(true);
    expect(breaker.isOpen('GROQ', 'groq:llama-3.1-8b-instant', 'ws:ws-a', now + 10)).toBe(false);
    expect(breaker.isOpen('GROQ', 'groq:llama-3.1-8b-instant', 'platform', now + 10)).toBe(false);

    // OpenRouter platform circuit fails 5 times
    for (let i = 0; i < 5; i++) {
      breaker.failure('OPENROUTER', 'openai/gpt-4o-mini', 'platform', 'AI_PROVIDER_UNAVAILABLE', now + i);
    }
    expect(breaker.isOpen('OPENROUTER', 'openai/gpt-4o-mini', 'ws:ws-a', now + 10)).toBe(true);

    const snap = breaker.snapshot(now + 10);
    expect(snap).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider: 'GROQ',
          modelId: 'groq:llama-3.1-8b-instant',
          scope: 'ws:ws-b',
          state: 'OPEN',
        }),
        expect.objectContaining({
          provider: 'OPENROUTER',
          modelId: 'openai/gpt-4o-mini',
          scope: null,
          state: 'OPEN',
        }),
      ]),
    );

    const clearedGroq = breaker.reset({ provider: 'GROQ' });
    expect(clearedGroq).toBeGreaterThanOrEqual(1);
    expect(breaker.isOpen('GROQ', 'groq:llama-3.1-8b-instant', 'ws:ws-b', now + 20)).toBe(false);
    expect(breaker.isOpen('OPENROUTER', 'openai/gpt-4o-mini', 'ws:ws-a', now + 20)).toBe(true);
  });

  it('formats unit-appropriate CatalogView pricing and omits rates for UNKNOWN models', () => {
    const catalog = new AiCatalogService({} as any, {} as any, {} as any);
    const stt = catalog.view(
      makeModel({
        id: 'groq:whisper-large-v3-turbo',
        provider: 'GROQ',
        kind: 'TRANSCRIPTION',
        promptPrice: String(0.04 / 3600),
        priceStatus: 'ADMIN',
        priceSource: 'https://groq.com/pricing',
      }),
    );
    expect(stt.pricing.audioPerHourUsd).toBeCloseTo(0.04, 5);
    expect(stt.pricing.perMillionCharactersUsd).toBeNull();

    const tts = catalog.view(
      makeModel({
        id: 'groq:canopylabs/orpheus-v1-english',
        provider: 'GROQ',
        kind: 'SPEECH',
        promptPrice: '0.00005',
        priceStatus: 'ADMIN',
      }),
    );
    expect(tts.pricing.perMillionCharactersUsd).toBeCloseTo(50, 4);

    const unknown = catalog.view(
      makeModel({
        id: 'groq:llama-unknown',
        provider: 'GROQ',
        kind: 'TEXT',
        promptPrice: '0',
        completionPrice: '0',
        priceStatus: 'UNKNOWN',
      }),
    );
    expect(unknown.pricing.status).toBe('UNKNOWN');
  });

  it('orders COST_FIRST safely without equating UNKNOWN or mismatched units to $0, and gates LATENCY_FIRST at >= 5 samples', async () => {
    const models: AiModel[] = [
      makeModel({
        id: 'groq:unknown-model',
        provider: 'GROQ',
        kind: 'TEXT',
        promptPrice: '0',
        completionPrice: '0',
        priceStatus: 'UNKNOWN',
        capabilitiesJson: JSON.stringify({ pricingUnit: 'TOKEN' }),
      }),
      makeModel({
        id: 'openai/expensive-text',
        provider: 'OPENROUTER',
        kind: 'TEXT',
        promptPrice: '0.000005',
        completionPrice: '0.000015',
        priceStatus: 'PUBLISHED',
        capabilitiesJson: JSON.stringify({ pricingUnit: 'TOKEN' }),
      }),
      makeModel({
        id: 'groq:cheap-text',
        provider: 'GROQ',
        kind: 'TEXT',
        promptPrice: '0.00000005',
        completionPrice: '0.00000008',
        priceStatus: 'ADMIN',
        capabilitiesJson: JSON.stringify({ pricingUnit: 'TOKEN' }),
      }),
      makeModel({
        id: 'groq:audio-unit-mismatch',
        provider: 'GROQ',
        kind: 'TEXT',
        promptPrice: '0.00000001',
        completionPrice: '0.00000001',
        priceStatus: 'ADMIN',
        capabilitiesJson: JSON.stringify({ pricingUnit: 'AUDIO_SECOND' }),
      }),
    ];

    let activeRoute: AiRouteHint = {
      primaryModel: 'groq:unknown-model',
      fallbackModels: ['openai/expensive-text', 'groq:cheap-text', 'groq:audio-unit-mismatch'],
      sort: null,
      selectionStrategy: 'COST_FIRST',
      maxPromptPerMillion: null,
      maxOutputPerMillion: null,
      maxOutputTokens: 1000,
      providerOnly: [],
      providerIgnore: [],
      temperature: null,
      reasoningEffort: null,
      timeoutMs: null,
      maxRetries: null,
      routingStrategy: 'AUTO',
      crossProviderFallback: true,
      profileModels: [],
      latencyByModel: {},
    };

    const platform = normalizePlatformConfig({
      routingStrategy: 'AUTO',
      crossProviderFallback: true,
      providers: {
        OPENROUTER: { enabled: true },
        GROQ: { enabled: true },
      },
    });
    const workspace = normalizeWorkspaceConfig({});
    const engine = new AiEngineService(
      {} as any,
      {
        platformConfig: async () => platform,
        workspaceConfig: async () => workspace,
      } as any,
      {
        all: async () => models,
        isUsable: (m: AiModel | null, kind: string) => Boolean(m && m.isAvailable && m.kind === kind),
        isPriceUnknown: (m: AiModel | null) => !m || m.priceStatus === 'UNKNOWN',
        capabilities: (m: AiModel | null) =>
          m?.capabilitiesJson ? JSON.parse(m.capabilitiesJson) : null,
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { assertPermission: async () => true } as any,
      {} as any,
      {} as any,
      { supports: () => true } as any,
      {
        route: async () => activeRoute,
        disabledModels: async () => new Set<string>(),
      } as any,
    );

    const costOrdered = await engine.modelChain(
      { userId: 'u-1', workspaceId: 'ws-1' },
      'tasks.ai_draft',
      'TEXT',
    );
    // Cheap verified TOKEN model first; expensive verified TOKEN model second; UNKNOWN and unit-mismatched sort after verified models
    expect(costOrdered.map((c) => c.id)).toEqual([
      'groq:cheap-text',
      'openai/expensive-text',
      'groq:unknown-model',
      'groq:audio-unit-mismatch',
    ]);

    // LATENCY_FIRST with fewer than 5 samples on candidate models keeps explicit fallback order
    activeRoute = {
      ...activeRoute,
      primaryModel: 'openai/expensive-text',
      fallbackModels: ['groq:cheap-text'],
      selectionStrategy: 'LATENCY_FIRST',
      latencyByModel: {
        'openai/expensive-text': { medianMs: 800, p95Ms: 900, sampleCount: 4 },
        'groq:cheap-text': { medianMs: 90, p95Ms: 120, sampleCount: 3 },
      },
    };
    const insufficientSamples = await engine.modelChain(
      { userId: 'u-1', workspaceId: 'ws-1' },
      'tasks.ai_draft',
      'TEXT',
    );
    expect(insufficientSamples.map((c) => c.id)).toEqual([
      'openai/expensive-text',
      'groq:cheap-text',
    ]);

    // Once >= 2 candidates have >= 5 measured samples, lowest median wins
    activeRoute = {
      ...activeRoute,
      latencyByModel: {
        'openai/expensive-text': { medianMs: 820, p95Ms: 950, sampleCount: 8 },
        'groq:cheap-text': { medianMs: 95, p95Ms: 140, sampleCount: 6 },
      },
    };
    const sufficientSamples = await engine.modelChain(
      { userId: 'u-1', workspaceId: 'ws-1' },
      'tasks.ai_draft',
      'TEXT',
    );
    expect(sufficientSamples.map((c) => c.id)).toEqual([
      'groq:cheap-text',
      'openai/expensive-text',
    ]);
  });
});
