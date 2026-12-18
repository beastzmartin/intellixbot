/**
 * Groq integration, Part 01: client, parameter mapping, model discovery, error classification, key redaction,
 * malformed responses, provider ids and the provider-aware circuit breaker. A local HTTP stand-in speaks Groq's
 * documented protocol; no real Groq key or network is used here.
 */
import * as http from 'http';
import { AddressInfo } from 'net';
import { MODEL_ID_PATTERN } from '../../src/modules/ai/core/ai.constants';
import { sanitizeProviderMessage } from '../../src/modules/ai/core/ai-errors';
import {
  groqCatalogId,
  parseCapabilities,
  providerModelId,
  providerOfModel,
} from '../../src/modules/ai/core/ai-provider';
import { ProviderCircuitBreaker, isFreeModel } from '../../src/modules/ai/core/voice-routing';
import {
  GroqClient,
  parseGroqChat,
  resolveGroqBase,
  stripThinking,
} from '../../src/modules/ai/groq/groq.client';
import { groqDocumentedCapabilities, groqModelKind } from '../../src/modules/ai/groq/groq-models';
import { OpenRouterTransport } from '../../src/modules/ai/openrouter/openrouter.client';

const KEY = 'gsk_unit_test_key_0123456789abcdef';
type Seen = { method: string; path: string; auth: string; body: any };
const seen: Seen[] = [];
let mode = 'ok';

const server = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const body = b ? JSON.parse(b) : null;
    seen.push({
      method: req.method!,
      path: req.url!,
      auth: String(req.headers.authorization),
      body,
    });
    const send = (code: number, payload: unknown, headers: Record<string, string> = {}) =>
      res
        .writeHead(code, { 'content-type': 'application/json', ...headers })
        .end(typeof payload === 'string' ? payload : JSON.stringify(payload));
    if (req.headers.authorization !== `Bearer ${KEY}`)
      return send(401, {
        error: {
          message: `Invalid API Key ${req.headers.authorization}`,
          type: 'invalid_request_error',
        },
      });
    if (req.url === '/openai/v1/models')
      return send(200, {
        object: 'list',
        data: [
          {
            id: 'openai/gpt-oss-20b',
            object: 'model',
            owned_by: 'OpenAI',
            active: true,
            context_window: 131072,
            max_completion_tokens: 65536,
          },
          {
            id: 'llama-3.1-8b-instant',
            object: 'model',
            owned_by: 'Meta',
            active: true,
            context_window: 131072,
          },
          { id: 'retired-model', object: 'model', active: false, context_window: 8192 },
          { id: 'bad id with spaces', object: 'model', active: true },
          { object: 'model' },
        ],
      });
    if (mode === 'rate')
      return send(429, { error: { message: 'Rate limit reached' } }, { 'retry-after': '7' });
    if (mode === 'flex') return send(498, { error: { message: 'flex capacity' } });
    if (mode === 'forbidden') return send(403, { error: { message: 'Organization restricted' } });
    if (mode === 'notjson') return send(200, '<html>oops</html>');
    if (mode === 'nochoices') return send(200, { id: 'x', choices: [] });
    if (mode === 'empty')
      return send(200, {
        choices: [{ message: { role: 'assistant', content: '   ' } }],
        usage: { prompt_tokens: 10, completion_tokens: 3 },
      });
    if (mode === 'nousage')
      return send(200, {
        id: 'c1',
        model: body.model,
        choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }],
      });
    if (mode === 'slow') return void setTimeout(() => send(200, {}), 1_500);
    return send(200, {
      id: 'chatcmpl-1',
      object: 'chat.completion',
      model: body.model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: '<think>secret</think>Answer' },
          finish_reason: 'stop',
        },
      ],
      usage: {
        queue_time: 0.01,
        prompt_tokens: 120,
        prompt_time: 0.02,
        completion_tokens: 30,
        completion_time: 0.05,
        total_tokens: 150,
        total_time: 0.07,
        prompt_tokens_details: { cached_tokens: 64 },
      },
      system_fingerprint: 'fp_1',
      x_groq: { id: 'req_01abc' },
    });
  });
});

let client: GroqClient;
const caps = (id: string) => groqDocumentedCapabilities(id);

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/openai/v1`;
  client = new GroqClient({ baseUrl: base, nodeEnv: 'test' });
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  seen.length = 0;
  mode = 'ok';
});

describe('Groq client: chat', () => {
  it('sends a documented request with Bearer auth and parses usage, cached tokens, timings and request id', async () => {
    const r = await client.chat(
      KEY,
      {
        model: 'openai/gpt-oss-20b',
        messages: [{ role: 'user', content: 'hello' }],
        temperature: 0.2,
        maxCompletionTokens: 500,
        user: 'pseudonymous-user',
        reasoning: 'LOW',
        capabilities: caps('openai/gpt-oss-20b'),
        // OpenRouter-only preferences must never reach Groq
        routing: { order: ['groq'], require_parameters: true },
      },
      5_000,
    );
    expect(r.content).toBe('Answer');
    expect(r.providerRequestId).toBe('req_01abc');
    expect(r.usage).toEqual({
      known: true,
      promptTokens: 120,
      completionTokens: 30,
      reasoningTokens: 0,
      cachedTokens: 64,
      costUsd: null,
    });
    expect(r.timings).toEqual({ queueMs: 10, promptMs: 20, completionMs: 50, totalMs: 70 });
    const sent = seen[0];
    expect(sent.path).toBe('/openai/v1/chat/completions');
    expect(sent.auth).toBe(`Bearer ${KEY}`);
    expect(sent.body).toEqual({
      model: 'openai/gpt-oss-20b',
      messages: [{ role: 'user', content: 'hello' }],
      temperature: 0.2,
      max_completion_tokens: 500,
      reasoning_effort: 'low',
      user: 'pseudonymous-user',
    });
    for (const k of ['provider', 'reasoning', 'usage', 'max_tokens', 'n', 'logprobs', 'logit_bias'])
      expect(sent.body).not.toHaveProperty(k);
  });

  it('reports a response without usage as unknown instead of inventing token counts', async () => {
    mode = 'nousage';
    const r = await client.chat(
      KEY,
      { model: 'llama-3.1-8b-instant', messages: [{ role: 'user', content: 'x' }] },
      5_000,
    );
    expect(r.usage.known).toBe(false);
    expect(r.usage.promptTokens).toBe(0);
    expect(r.usage.costUsd).toBeNull();
  });

  it('cancels a running request through an AbortSignal', async () => {
    mode = 'slow';
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 50);
    await expect(
      client.chat(
        KEY,
        { model: 'm', messages: [{ role: 'user', content: 'x' }] },
        5_000,
        ctl.signal,
      ),
    ).rejects.toMatchObject({
      code: 'AI_CANCELLED',
      opts: { retryable: false, fallbackable: false, ambiguous: true },
    });
  });

  it('treats a timeout as potentially billed (ambiguous) and retryable', async () => {
    mode = 'slow';
    await expect(
      client.chat(KEY, { model: 'm', messages: [{ role: 'user', content: 'x' }] }, 200),
    ).rejects.toMatchObject({ code: 'AI_TIMEOUT', opts: { retryable: true, ambiguous: true } });
  });
});

describe('Groq client: parameter mapping', () => {
  const base = { model: 'm', messages: [{ role: 'user' as const, content: 'x' }] };
  const schema = {
    type: 'json_schema' as const,
    json_schema: { name: 's', strict: true, schema: {} },
  };

  it('sends strict json_schema only to models documented for it, else JSON object mode', () => {
    expect(
      client.buildChatBody({
        ...base,
        responseFormat: schema,
        capabilities: caps('openai/gpt-oss-120b'),
      }).response_format,
    ).toEqual(schema);
    expect(
      client.buildChatBody({
        ...base,
        responseFormat: schema,
        capabilities: caps('llama-3.3-70b-versatile'),
      }).response_format,
    ).toEqual({ type: 'json_object' });
    // Unknown capabilities: no response_format at all (the prompt itself asks for JSON)
    expect(
      client.buildChatBody({ ...base, responseFormat: schema, capabilities: null }),
    ).not.toHaveProperty('response_format');
  });

  it('maps reasoning only to values the model documents, and hides reasoning text where documented', () => {
    expect(
      client.buildChatBody({
        ...base,
        reasoning: 'NONE',
        capabilities: caps('openai/gpt-oss-20b'),
      }),
    ).not.toHaveProperty('reasoning_effort');
    expect(
      client.buildChatBody({ ...base, reasoning: 'NONE', capabilities: caps('qwen/qwen3.8-27b') })
        .reasoning_effort,
    ).toBe('none');
    expect(
      client.buildChatBody({
        ...base,
        reasoning: 'HIGH',
        capabilities: caps('llama-3.1-8b-instant'),
      }),
    ).not.toHaveProperty('reasoning_effort');
    expect(
      client.buildChatBody({ ...base, capabilities: caps('qwen/qwen3.8-27b') }).include_reasoning,
    ).toBe(false);
    expect(
      client.buildChatBody({ ...base, capabilities: caps('openai/gpt-oss-20b') }),
    ).not.toHaveProperty('include_reasoning');
  });

  it('clamps temperature to Groq range and output tokens to a sane cap', () => {
    const b = client.buildChatBody({ ...base, temperature: 9, maxCompletionTokens: 10_000_000 });
    expect(b.temperature).toBe(2);
    expect(b.max_completion_tokens).toBe(131_072);
  });

  it('keeps the OpenRouter request body exactly as before the refactor', () => {
    expect(
      OpenRouterTransport.toChatRequest({
        model: 'openai/gpt-oss-20b',
        messages: [{ role: 'user', content: 'x' }],
        temperature: 0.3,
        maxCompletionTokens: 100,
        routing: { allow_fallbacks: true, data_collection: 'allow' },
        user: 'u',
        reasoning: 'NONE',
        responseFormat: { type: 'json_object' },
      }),
    ).toEqual({
      model: 'openai/gpt-oss-20b',
      messages: [{ role: 'user', content: 'x' }],
      temperature: 0.3,
      max_completion_tokens: 100,
      provider: { allow_fallbacks: true, data_collection: 'allow' },
      user: 'u',
      reasoning: { enabled: false },
      response_format: { type: 'json_object' },
    });
    expect(
      OpenRouterTransport.toChatRequest({ model: 'a/b', messages: [], reasoning: 'MEDIUM' })
        .reasoning,
    ).toEqual({ effort: 'medium' });
  });
});

describe('Groq client: model discovery', () => {
  it('lists active, well-formed models with limits', async () => {
    const models = await client.listModels(KEY);
    expect(models.map((m) => [m.providerModelId, m.active])).toEqual([
      ['openai/gpt-oss-20b', true],
      ['llama-3.1-8b-instant', true],
      ['retired-model', false],
    ]);
    expect(models[0]).toMatchObject({
      contextLength: 131072,
      maxCompletionTokens: 65536,
      ownedBy: 'OpenAI',
    });
    expect(models[1].maxCompletionTokens).toBeNull();
    expect((await client.verifyKey(KEY)).modelCount).toBe(3);
  });

  it('classifies documented model kinds and capabilities without asserting availability or prices', () => {
    expect(groqModelKind('whisper-large-v3-turbo')).toBe('TRANSCRIPTION');
    expect(groqModelKind('canopylabs/orpheus-v1-english')).toBe('SPEECH');
    expect(groqModelKind('meta-llama/llama-prompt-guard-2-22m')).toBe('MODERATION');
    expect(groqModelKind('openai/gpt-oss-safeguard-20b')).toBe('TEXT');
    expect(caps('openai/gpt-oss-20b')).toMatchObject({
      source: 'DOCS',
      structuredOutputs: true,
      jsonObject: true,
    });
    expect(caps('some/new-model')).toMatchObject({
      source: 'NONE',
      structuredOutputs: false,
      jsonObject: true,
    });
    expect(parseCapabilities('not json').source).toBe('NONE');
  });
});

describe('Groq client: errors, invalid keys and redaction', () => {
  it('classifies an invalid key without echoing it', async () => {
    const err: any = await client
      .chat('gsk_wrong_key_abcdefgh123', { model: 'm', messages: [] }, 5_000)
      .catch((e) => e);
    expect(err.code).toBe('AI_KEY_INVALID');
    expect(err.opts).toMatchObject({ retryable: false, fallbackable: false });
    expect(err.message).toBe('The Groq key was rejected.');
    expect(JSON.stringify(err)).not.toContain('gsk_wrong_key');
  });

  it('maps 429 with Retry-After, 498 flex capacity and 403 permission errors', async () => {
    mode = 'rate';
    await expect(client.chat(KEY, { model: 'm', messages: [] }, 5_000)).rejects.toMatchObject({
      code: 'AI_PROVIDER_RATE_LIMITED',
      opts: { retryable: true, retryAfterMs: 7000 },
    });
    mode = 'flex';
    await expect(client.chat(KEY, { model: 'm', messages: [] }, 5_000)).rejects.toMatchObject({
      code: 'AI_PROVIDER_RATE_LIMITED',
    });
    mode = 'forbidden';
    await expect(client.chat(KEY, { model: 'm', messages: [] }, 5_000)).rejects.toMatchObject({
      code: 'AI_KEY_INVALID',
      opts: { fallbackable: false },
    });
  });

  it('redacts Groq and OpenRouter keys and bearer tokens from provider messages', () => {
    const out = sanitizeProviderMessage(
      `bad gsk_ABCDEFGHijkl1234 and sk-or-v1-abcdefgh1234 Bearer gsk_zzzzzzzz9999`,
    );
    expect(out).not.toMatch(/gsk_|sk-or/);
  });

  it('refuses to send a key to an untrusted base URL', async () => {
    expect(resolveGroqBase('https://api.groq.com/openai/v1', 'production').ok).toBe(true);
    expect(resolveGroqBase('https://evil.example.com/openai/v1', 'production').ok).toBe(false);
    expect(resolveGroqBase('http://127.0.0.1:9/openai/v1', 'production').ok).toBe(false);
    expect(resolveGroqBase('http://api.groq.com/openai/v1', 'test').ok).toBe(false);
    expect(resolveGroqBase('https://user:pw@api.groq.com/openai/v1', 'test').ok).toBe(false);
    const fetchImpl = jest.fn();
    const evil = new GroqClient({
      baseUrl: 'https://evil.example.com/v1',
      nodeEnv: 'production',
      fetchImpl: fetchImpl as any,
    });
    expect(evil.configurationError).toMatch(/not a trusted Groq host/);
    await expect(evil.chat(KEY, { model: 'm', messages: [] }, 1_000)).rejects.toMatchObject({
      code: 'AI_NOT_CONFIGURED',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('Groq client: malformed responses', () => {
  it('rejects non-JSON and answers without a message as invalid output', async () => {
    mode = 'notjson';
    await expect(client.chat(KEY, { model: 'm', messages: [] }, 5_000)).rejects.toMatchObject({
      code: 'AI_INVALID_OUTPUT',
    });
    mode = 'nochoices';
    await expect(client.chat(KEY, { model: 'm', messages: [] }, 5_000)).rejects.toMatchObject({
      code: 'AI_INVALID_OUTPUT',
    });
  });

  it('carries the billed usage of an empty answer so the ledger can record it', async () => {
    mode = 'empty';
    const err: any = await client.chat(KEY, { model: 'm', messages: [] }, 5_000).catch((e) => e);
    expect(err.code).toBe('AI_INVALID_OUTPUT');
    expect(err.usage).toMatchObject({ known: true, promptTokens: 10, completionTokens: 3 });
  });

  it('ignores invalid usage values and strips reasoning blocks', () => {
    const r = parseGroqChat(
      {
        choices: [{ message: { content: 'ok' } }],
        usage: { prompt_tokens: -5, completion_tokens: 'x' },
      },
      'm',
    );
    expect(r.usage.known).toBe(false);
    expect(r.usage.promptTokens).toBe(0);
    expect(stripThinking('<think>a\nb</think> final')).toBe('final');
    expect(() => parseGroqChat({ error: { code: 400, message: 'bad' } }, 'm')).toThrow();
  });
});

describe('Provider ids and pricing safety', () => {
  it('namespaces Groq models so ids never collide with OpenRouter', () => {
    const g = groqCatalogId('openai/gpt-oss-20b');
    expect(g).toBe('groq:openai/gpt-oss-20b');
    expect(providerOfModel(g)).toBe('GROQ');
    expect(providerOfModel('openai/gpt-oss-20b')).toBe('OPENROUTER');
    expect(providerModelId(g)).toBe('openai/gpt-oss-20b');
    for (const id of [
      'groq:llama-3.3-70b-versatile',
      'groq:openai/gpt-oss-120b',
      'openai/gpt-oss-20b',
      'meta-llama/llama-3.1-8b-instruct:free',
    ])
      expect([id, MODEL_ID_PATTERN.test(id)]).toEqual([id, true]);
    for (const id of ['groq:', 'groq:a/b/c', 'llama-3.3-70b-versatile', 'groq:../x'])
      expect([id, MODEL_ID_PATTERN.test(id)]).toEqual([id, false]);
  });

  it('never treats a model with unknown price as free', () => {
    const zero = { promptPrice: '0', completionPrice: '0', requestPrice: '0', audioPrice: '0' };
    expect(isFreeModel({ id: 'groq:x', row: { ...zero, priceStatus: 'UNKNOWN' } as any })).toBe(
      false,
    );
    expect(isFreeModel({ id: 'groq:x', row: { ...zero, priceStatus: 'ADMIN' } as any })).toBe(true);
    expect(isFreeModel({ id: 'groq:x', row: null })).toBe(false);
  });
});

describe('Provider circuit breaker', () => {
  it('opens on provider failures, lets one probe through after the cooldown and closes on success', () => {
    const b = new ProviderCircuitBreaker({ threshold: 2, cooldownMs: 1_000 });
    const t = 10_000;
    b.failure('GROQ', 'groq:m', 'platform', 'AI_PROVIDER_UNAVAILABLE', t);
    expect(b.allow('GROQ', 'groq:m', 'platform', t)).toBe(true);
    b.failure('GROQ', 'groq:m', 'platform', 'AI_PROVIDER_UNAVAILABLE', t);
    expect(b.isOpen('GROQ', 'groq:m', 'platform', t + 10)).toBe(true);
    expect(b.allow('GROQ', 'groq:m', 'ws:a', t + 10)).toBe(false);
    // Half-open: exactly one probe
    expect(b.allow('GROQ', 'groq:m', 'platform', t + 1_500)).toBe(true);
    expect(b.allow('GROQ', 'groq:m', 'platform', t + 1_500)).toBe(false);
    b.success('GROQ', 'groq:m', 'platform');
    expect(b.allow('GROQ', 'groq:m', 'platform', t + 1_600)).toBe(true);
    // The same model id on another provider is a different circuit
    b.failure('GROQ', 'x', 'platform', 'AI_TIMEOUT', t);
    b.failure('GROQ', 'x', 'platform', 'AI_TIMEOUT', t);
    expect(b.allow('OPENROUTER', 'x', 'platform', t + 10)).toBe(true);
  });

  it("isolates one workspace key's rate limit from other workspaces", () => {
    const b = new ProviderCircuitBreaker({ threshold: 1, cooldownMs: 60_000 });
    b.failure('GROQ', 'groq:m', 'ws:a', 'AI_PROVIDER_RATE_LIMITED', 0);
    expect(b.allow('GROQ', 'groq:m', 'ws:a', 10)).toBe(false);
    expect(b.allow('GROQ', 'groq:m', 'ws:b', 10)).toBe(true);
    expect(b.allow('GROQ', 'groq:m', 'platform', 10)).toBe(true);
    // Input errors say nothing about health
    b.failure('GROQ', 'groq:n', 'platform', 'AI_PROVIDER_REJECTED', 0);
    expect(b.allow('GROQ', 'groq:n', 'platform', 10)).toBe(true);
  });
});
