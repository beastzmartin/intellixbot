/**
 * Groq integration, Part 03 (structured intelligence, tools, vision): output-strategy selection and provider schema
 * limits, malformed and truncated answers, tool definitions and argument validation, timeouts and bounded results,
 * image validation (type, spoofing, size, decompression bombs, metadata), SSRF-safe image transport, provider
 * request and response mapping for tools and images, receipt arithmetic, invented figures in ideas and invented
 * or foreign references in task drafts. A local HTTP stand-in speaks Groq's chat protocol; no real key is used.
 */
import * as http from 'http';
import { AddressInfo } from 'net';
import { AiException } from '../../src/modules/ai/core/ai-errors';
import {
  AGENT_LIMITS,
  boundResult,
  checkToolDefinition,
  parseToolArgs,
  toolAllowedFor,
  ToolTimeoutError,
  withToolTimeout,
} from '../../src/modules/ai/core/ai-tools';
import { featureKind } from '../../src/modules/ai/core/ai.constants';
import {
  imageDataUrl,
  imageDimensions,
  isAllowedImageMime,
  sniffImage,
  validateImage,
} from '../../src/modules/ai/core/image';
import { checkSchemaDefinition, extractJson, JsonSchema, validateJson } from '../../src/modules/ai/core/json-schema';
import {
  chooseOutputStrategy,
  isTruncated,
  outputSupport,
  providerSchema,
  serverOnlyKeywords,
} from '../../src/modules/ai/core/structured-output';
import { GroqClient, parseGroqChat } from '../../src/modules/ai/groq/groq.client';
import { groqDocumentedCapabilities } from '../../src/modules/ai/groq/groq-models';
import { OpenRouterTransport, parseToolCalls } from '../../src/modules/ai/openrouter/openrouter.client';
import { checkReceipt } from '../../src/modules/hrms/domain/receipt-check';
import { figuresNotInSource, resolveStructuredIdea, withFigureReview } from '../../src/modules/ideas/ai/idea-ai';
import { DraftCatalog, resolveModelOutput } from '../../src/modules/tasks/ai/ai-task-drafting';
import { jpeg, png, webp } from '../fixtures/images';

const SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    code: { type: 'string', pattern: '^[A-Z]{3}$' },
    when: { type: 'string', format: 'date' },
    count: { type: 'integer', minimum: 0, maximum: 10 },
    note: { type: 'string', maxLength: 20 },
  },
  required: ['code', 'count'],
  additionalProperties: false,
};

const groqCaps = (id: string) => groqDocumentedCapabilities(id);

describe('structured output strategy (capability-aware)', () => {
  it('uses strict json_schema only where the model is verified for it', () => {
    expect(chooseOutputStrategy(SCHEMA, outputSupport('GROQ', groqCaps('openai/gpt-oss-20b'), null), false)).toBe(
      'JSON_SCHEMA',
    );
    // llama-3.1-8b-instant: JSON object mode only (Groq documents strict mode for a few models)
    expect(
      chooseOutputStrategy(SCHEMA, outputSupport('GROQ', groqCaps('llama-3.1-8b-instant'), null), false),
    ).toBe('JSON_OBJECT');
  });

  it('falls back to prompt-only text extraction only when the caller permits it', () => {
    const none = outputSupport('OPENROUTER', null, []);
    expect(chooseOutputStrategy(SCHEMA, none, true)).toBe('TEXT');
    expect(chooseOutputStrategy(SCHEMA, none, false)).toBeNull();
    // JSON object mode cannot return an array at the root
    const list: JsonSchema = { type: 'array', items: { type: 'string' } };
    expect(chooseOutputStrategy(list, outputSupport('GROQ', groqCaps('llama-3.1-8b-instant'), null), false)).toBeNull();
    // OpenRouter rows without catalog data keep their previous behaviour (json_schema)
    expect(chooseOutputStrategy(SCHEMA, outputSupport('OPENROUTER', null, null), false)).toBe('JSON_SCHEMA');
  });

  it('sends Groq a strict schema without undocumented keywords, but the server still enforces them', () => {
    const sent = providerSchema(SCHEMA, 'GROQ') as any;
    expect(sent.additionalProperties).toBe(false);
    expect(sent.required).toEqual(['code', 'when', 'count', 'note']);
    expect(sent.properties.code.pattern).toBeUndefined();
    expect(sent.properties.when.format).toBeUndefined();
    expect(sent.properties.count.minimum).toBeUndefined();
    expect(serverOnlyKeywords(SCHEMA, 'GROQ')).toEqual(['format', 'maxLength', 'maximum', 'minimum', 'pattern']);
    // OpenRouter keeps the full strict schema (unchanged behaviour)
    expect((providerSchema(SCHEMA, 'OPENROUTER') as any).properties.code.pattern).toBe('^[A-Z]{3}$');
    // The business schema is not weakened: a value the provider copy would accept is still refused here
    expect(validateJson({ code: 'abcd', count: 11 }, SCHEMA)).toEqual([
      '$.code: does not match the expected pattern',
      '$.count: above 10',
    ]);
  });

  it('refuses unsupported schema keywords before any model call', () => {
    expect(
      checkSchemaDefinition({ type: 'object', properties: { a: { $ref: '#/x' } } } as any),
    ).toEqual(expect.arrayContaining(['$.a: unsupported keyword "$ref"']));
    expect(checkSchemaDefinition({ oneOf: [{ type: 'string' }] } as any)).toEqual(
      expect.arrayContaining(['$: unsupported keyword "oneOf"']),
    );
  });

  it('rejects malformed and truncated answers', () => {
    expect(() => extractJson('{"code": "ABC", "count": ')).toThrow('not valid JSON');
    expect(() => extractJson('Sure! Here it is: code=ABC')).toThrow();
    expect(isTruncated('length')).toBe(true);
    expect(isTruncated('stop')).toBe(false);
  });
});

describe('tool definitions and arguments', () => {
  const tool = (over: Record<string, unknown> = {}) =>
    ({
      name: 'list_my_tasks',
      description: 'x',
      parameters: {
        type: 'object',
        properties: { filter: { type: 'string', enum: ['OPEN', 'TODAY'] } },
        required: ['filter'],
        additionalProperties: false,
      },
      features: ['assistant.ask'],
      sensitivity: 'PERSONAL',
      timeoutMs: 1000,
      maxResultChars: 500,
      authorize: async () => null,
      execute: async () => null,
      ...over,
    }) as any;

  it('refuses tools that are open, unbounded or could let the model choose an identity', () => {
    expect(checkToolDefinition(tool())).toEqual([]);
    expect(
      checkToolDefinition(
        tool({
          parameters: {
            type: 'object',
            properties: { workspaceId: { type: 'string' } },
            additionalProperties: false,
          },
        }),
      ),
    ).toEqual([expect.stringContaining('would let the model pick an identity')]);
    expect(
      checkToolDefinition(tool({ parameters: { type: 'object', properties: {} } })),
    ).toEqual([expect.stringContaining('closed object')]);
    expect(checkToolDefinition(tool({ timeoutMs: 60_000 }))).toEqual([expect.stringContaining('timeout')]);
    expect(checkToolDefinition(tool({ name: 'Run SQL' }))).toEqual([expect.stringContaining('invalid name')]);
    expect(toolAllowedFor(tool(), 'assistant.ask')).toBe(true);
    expect(toolAllowedFor(tool(), 'reports.ai_analysis')).toBe(false);
  });

  it('validates model-proposed arguments against the closed schema', () => {
    const schema = tool().parameters;
    expect(parseToolArgs('{"filter":"TODAY"}', schema)).toEqual({ ok: true, args: { filter: 'TODAY' } });
    expect(parseToolArgs('{"filter":"TODAY","workspace_id":"other"}', schema)).toEqual({
      ok: false,
      error: '$.workspace_id: is not allowed',
    });
    expect(parseToolArgs('{"filter":"DROP TABLE"}', schema).ok).toBe(false);
    expect(parseToolArgs('not json', schema)).toEqual({ ok: false, error: 'arguments are not valid JSON' });
    expect(parseToolArgs('[1]', schema).ok).toBe(false);
  });

  it('times tools out and bounds their results', async () => {
    const ctl = new AbortController();
    await expect(
      withToolTimeout('slow', 30, ctl.signal, () => new Promise((r) => setTimeout(r, 500))),
    ).rejects.toBeInstanceOf(ToolTimeoutError);
    const aborted = new AbortController();
    aborted.abort();
    await expect(withToolTimeout('x', 1000, aborted.signal, async () => 1)).rejects.toBeInstanceOf(
      ToolTimeoutError,
    );
    const big = boundResult({ rows: 'x'.repeat(5000) }, 300);
    expect(big.truncated).toBe(true);
    expect(big.text.length).toBeLessThanOrEqual(300);
    expect(JSON.parse(big.text).truncated).toBe(true);
    expect(AGENT_LIMITS.maxHops).toBe(3);
  });
});

describe('image validation', () => {
  it('accepts JPEG, PNG and WebP by their bytes and reads dimensions from the header', () => {
    expect(sniffImage(png())).toBe('png');
    expect(sniffImage(jpeg())).toBe('jpeg');
    expect(sniffImage(webp())).toBe('webp');
    expect(imageDimensions(jpeg(640, 480), 'jpeg')).toEqual({ width: 640, height: 480 });
    expect(imageDimensions(webp(40, 30), 'webp')).toEqual({ width: 40, height: 30 });
    const v = validateImage(png(32, 20), 'image/png');
    expect(v).toMatchObject({ format: 'png', mimeType: 'image/png', width: 32, height: 20 });
    expect(v.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses other types, spoofed MIME types, oversized files and decompression bombs', () => {
    const invalid = (fn: () => unknown, msg: RegExp) => {
      try {
        fn();
        throw new Error('accepted');
      } catch (e) {
        expect(e).toBeInstanceOf(AiException);
        expect((e as AiException).message).toMatch(msg);
      }
    };
    invalid(() => validateImage(Buffer.from('GIF89a........'), 'image/gif'), /Only JPEG, PNG and WebP/);
    invalid(() => validateImage(Buffer.from('<svg onload="x"/>'), 'image/svg+xml'), /Only JPEG, PNG and WebP/);
    invalid(() => validateImage(png(), 'image/jpeg'), /does not match/);
    invalid(() => validateImage(jpeg(), 'image/png'), /does not match/);
    invalid(() => validateImage(png(), 'text/html'), /does not match/);
    invalid(() => validateImage(png(64, 64), 'image/png', 20), /larger than/);
    // 30,000 × 30,000 described in a header of a few dozen bytes: refused without decoding anything
    invalid(() => validateImage(png(30_000, 30_000, { pixels: false }), 'image/png'), /too large/);
    invalid(() => validateImage(jpeg(8000, 8000), 'image/jpeg'), /too large/);
    invalid(() => validateImage(png(4, 4), 'image/png'), /too small/);
    expect(isAllowedImageMime('image/heic')).toBe(false);
  });

  it('strips EXIF, XMP and text metadata from the provider copy, never from the original', () => {
    const original = jpeg(100, 80, 'GPS 12.97N 77.59E owner phone');
    const v = validateImage(original, 'image/jpeg');
    expect(v.metadataRemoved).toBe(true);
    expect(v.bytes.toString('latin1')).not.toContain('GPS 12.97N');
    expect(original.toString('latin1')).toContain('GPS 12.97N');
    expect(imageDimensions(v.bytes, 'jpeg')).toEqual({ width: 100, height: 80 });
    const p = validateImage(png(32, 32, { text: 'Author: someone@example.com' }), 'image/png');
    expect(p.bytes.toString('latin1')).not.toContain('someone@example.com');
    const w = validateImage(webp(40, 30, 'serial 123'), 'image/webp');
    expect(w.bytes.toString('latin1')).not.toContain('serial 123');
    expect(w.bytes.readUInt32LE(4)).toBe(w.bytes.length - 8);
    expect(w.bytes[20] & 0x08).toBe(0);
  });

  it('sends images only as data URLs built from validated bytes (no remote URL reaches a provider)', () => {
    const url = imageDataUrl(validateImage(png(), 'image/png'));
    expect(url).toMatch(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/);
    // A "URL" is not an image: it is refused by signature before anything could fetch it
    expect(() => validateImage(Buffer.from('http://169.254.169.254/latest/meta-data'), null)).toThrow(
      AiException,
    );
  });

  it('marks only documented Groq vision models as vision-capable, with their image limits', () => {
    expect(groqCaps('qwen/qwen3.8-27b')).toMatchObject({ vision: true, maxImages: 3, tools: true });
    expect(groqCaps('meta-models/muse-spark-open')).toMatchObject({ vision: true, maxImages: 5 });
    expect(groqCaps('openai/gpt-oss-20b').vision).toBe(false);
    expect(groqCaps('llama-3.3-70b-versatile').vision).toBe(false);
    expect(featureKind('tasks.ai_proof_summary')).toBe('TEXT');
    expect(featureKind('hrms.ai_expense_extract')).toBe('TEXT');
  });
});

describe('provider mapping for tools and images', () => {
  const KEY = 'gsk_intel_unit_key_0123456789';
  const bodies: any[] = [];
  let reply: any = null;
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      bodies.push(JSON.parse(Buffer.concat(chunks).toString() || '{}'));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply));
    });
  });
  let client: GroqClient;
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    client = new GroqClient({
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/openai/v1`,
      nodeEnv: 'test',
    });
  });
  afterAll(() => new Promise((r) => server.close(r)));

  it('maps tools, tool results and image parts to Groq, and parses tool calls without text', async () => {
    reply = {
      id: 'chatcmpl-1',
      model: 'qwen/qwen3.8-27b',
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            content: null,
            tool_calls: [
              { id: 'call_1', type: 'function', function: { name: 'list_my_tasks', arguments: '{"filter":"TODAY"}' } },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
      x_groq: { id: 'req_1' },
    };
    const caps = groqCaps('qwen/qwen3.8-27b');
    const r = await client.chat(
      KEY,
      {
        model: 'qwen/qwen3.8-27b',
        messages: [
          { role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] },
          { role: 'assistant', content: '', tool_calls: [{ id: 'c0', type: 'function', function: { name: 'x', arguments: '{}' } }] },
          { role: 'tool', tool_call_id: 'c0', name: 'x', content: '{"ok":true}' },
        ],
        tools: [{ type: 'function', function: { name: 'list_my_tasks', description: 'd', parameters: { type: 'object' } } }],
        toolChoice: 'auto',
        responseFormat: { type: 'json_object' },
        capabilities: caps,
      },
      5_000,
    );
    const sent = bodies.at(-1);
    expect(sent.tools).toHaveLength(1);
    expect(sent.tool_choice).toBe('auto');
    // Groq documents no structured output together with tools
    expect(sent.response_format).toBeUndefined();
    expect(sent.messages[0].content[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } });
    expect(sent.messages[1].tool_calls[0].id).toBe('c0');
    expect(sent.messages[2]).toEqual({ role: 'tool', content: '{"ok":true}', tool_call_id: 'c0', name: 'x' });
    expect(r.toolCalls).toEqual([
      { id: 'call_1', type: 'function', function: { name: 'list_my_tasks', arguments: '{"filter":"TODAY"}' } },
    ]);
    expect(r.content).toBe('');
  });

  it('never offers tools to a model not documented for tool use', () => {
    const body = client.buildChatBody({
      model: 'whatever',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [{ type: 'function', function: { name: 't', description: 'd', parameters: {} } }],
      capabilities: groqCaps('unknown-model'),
    });
    expect(body.tools).toBeUndefined();
  });

  it('still refuses an answer with neither text nor tool calls', () => {
    expect(() =>
      parseGroqChat({ choices: [{ message: { content: '' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }, 'm'),
    ).toThrow('empty answer');
    expect(parseToolCalls([{ function: { arguments: '{}' } }, 'junk', { id: 'a', function: { name: 'n', arguments: { x: 1 } } }])).toEqual([
      { id: 'a', type: 'function', function: { name: 'n', arguments: '{"x":1}' } },
    ]);
    expect(
      OpenRouterTransport.toChatRequest({
        model: 'm',
        messages: [],
        tools: [{ type: 'function', function: { name: 't', description: 'd', parameters: {} } }],
        toolChoice: 'none',
        parallelToolCalls: false,
      }),
    ).toMatchObject({ tool_choice: 'none', parallel_tool_calls: false });
  });
});

describe('receipt arithmetic (deterministic decimals)', () => {
  const base = {
    merchant: 'Cafe',
    transactionDate: '2026-12-10',
    currency: 'INR',
    unreadableFields: [],
    discount: null,
  };
  it('confirms receipts whose figures add up to the paisa', () => {
    const r = checkReceipt({
      ...base,
      lineItems: [
        { description: 'Tea', amount: '0.10' },
        { description: 'Snack', amount: '0.20' },
      ],
      subtotal: '0.30',
      tax: '0.05',
      total: '0.35',
    });
    expect(r).toEqual({ consistent: true, issues: [], invalidAmounts: [], lineItemsSum: '0.30' });
  });

  it('flags inconsistent totals, unreadable and invalid amounts without repairing them', () => {
    const bad = checkReceipt({
      ...base,
      lineItems: [{ description: 'Room', amount: '1000.00' }],
      subtotal: '1000.00',
      tax: '180.00',
      total: '1250.00',
    });
    expect(bad.consistent).toBe(false);
    expect(bad.issues[0]).toMatch(/= 1180\.00, but the total reads 1250\.00/);
    const unreadable = checkReceipt({ ...base, lineItems: [], subtotal: null, tax: null, total: null });
    expect(unreadable.consistent).toBe(false);
    expect(unreadable.issues).toContain('The total could not be read; enter it from the receipt.');
    const invalid = checkReceipt({ ...base, lineItems: [], subtotal: null, tax: null, total: '1,250' });
    expect(invalid.invalidAmounts).toEqual(['total']);
    expect(checkReceipt({ ...base, lineItems: [], subtotal: null, tax: null, total: '12.00' }).consistent).toBeNull();
  });
});

describe('ideas and task drafts keep AI content apart from facts', () => {
  it('flags amounts and percentages the author never wrote', () => {
    expect(
      figuresNotInSource(['Saves ₹5 lakh a year and 30% of time', 'Costs $200'], 'Our team spends 200 hours on reports'),
    ).toEqual(['₹5 lakh', '30%']);
    const idea = withFigureReview(
      resolveStructuredIdea(
        { title: 'Voice reports', summary: 'Could cut costs by 40%', assumptions: ['Managers use WhatsApp daily'] },
        ['GENERAL'],
      ),
      'voice attendance reports for managers',
    );
    expect(idea.assumptions).toEqual(['Managers use WhatsApp daily']);
    expect(idea.reviewNotes).toEqual([expect.stringContaining('40%')]);
  });

  const ME = '11111111-1111-4111-8111-111111111111';
  const catalog: DraftCatalog = {
    selfId: ME,
    timezone: 'Asia/Kolkata',
    today: '2026-12-16',
    weekday: 'Wednesday',
    defaultDueTime: '19:00',
    members: [{ key: 'M1', id: ME, name: 'Ana Alpha', detail: null }],
    projects: [{ key: 'P1', id: 'p-1', name: 'Website' }],
    departments: [],
    labels: [],
    customFields: [],
    canAssign: true,
    canCreateLabels: false,
  } as DraftCatalog;

  it('never resolves an invented employee or another tenant’s project, and says so', () => {
    const { drafts } = resolveModelOutput(
      {
        tasks: [
          {
            ref: 'T1',
            title: 'Fix login',
            description: '',
            priority: 'HIGH',
            taskType: 'TASK',
            assignees: ['M9', '99999999-9999-4999-8999-999999999999'],
            project: 'P7',
          },
        ],
        unmatched: [],
      } as any,
      catalog,
    );
    expect(drafts[0].assigneeIds).toEqual([]);
    expect(drafts[0].projectId).toBeNull();
    const codes = drafts[0].warnings.map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(['UNKNOWN_ASSIGNEE', 'PROJECT_NOT_AVAILABLE']));
  });
});
