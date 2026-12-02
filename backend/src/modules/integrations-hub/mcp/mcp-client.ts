import { NetGuardError, guardedFetch, parseOutboundUrl } from '../core/net-guard';

/**
 * Model Context Protocol client for remote servers. Supports Streamable HTTP (2025-03-26 and later) and the
 * earlier HTTP + SSE transport (2024-11-05). Every request goes through the network guard.
 */
export const MCP_PROTOCOL_VERSION = '2025-06-18';
export const MCP_SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
export const CLIENT_INFO = { name: 'Intellix.Bot', version: '1.0.0' };

export type McpTransport = 'STREAMABLE_HTTP' | 'SSE';

export class McpError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number,
    readonly rpcCode?: number,
  ) {
    super(message);
  }
}

export interface SseEvent {
  event: string;
  data: string;
  id?: string;
}

/** Incremental server-sent events parser. Feed text chunks, receive complete events. */
export class SseParser {
  private buffer = '';
  feed(chunk: string): SseEvent[] {
    this.buffer += chunk.replace(/\r\n/g, '\n');
    const out: SseEvent[] = [];
    let idx: number;
    while ((idx = this.buffer.indexOf('\n\n')) >= 0) {
      const block = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 2);
      let event = 'message';
      let id: string | undefined;
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (!line || line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
        if (field === 'event') event = value;
        else if (field === 'data') data.push(value);
        else if (field === 'id') id = value;
      }
      if (data.length) out.push({ event, data: data.join('\n'), id });
    }
    if (this.buffer.length > 4 * 1024 * 1024) throw new McpError('RESPONSE_TOO_LARGE', 'The server sent too much data.');
    return out;
  }
}

export interface McpClientOptions {
  url: string;
  transport: McpTransport;
  headers: Record<string, string>;
  timeoutMs?: number;
}

export interface McpServerInfo {
  protocolVersion: string;
  serverInfo: { name?: string; version?: string; title?: string };
  capabilities: Record<string, any>;
  instructions?: string;
}

interface Pending {
  resolve: (v: any) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export class McpClient {
  private nextId = 1;
  private sessionId: string | null = null;
  private protocolVersion = MCP_PROTOCOL_VERSION;
  // Legacy SSE transport state
  private postUrl: string | null = null;
  private stream: { abort: () => void } | null = null;
  private pending = new Map<number, Pending>();
  private streamError: Error | null = null;
  info: McpServerInfo | null = null;

  constructor(private readonly opts: McpClientOptions) {}

  private get timeout() {
    return this.opts.timeoutMs ?? 20_000;
  }

  async connect(): Promise<McpServerInfo> {
    if (this.opts.transport === 'SSE') await this.openLegacyStream();
    const result = await this.request('initialize', {
      protocolVersion: this.opts.transport === 'SSE' ? '2024-11-05' : MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: CLIENT_INFO,
    });
    const version = String(result?.protocolVersion || '');
    if (!MCP_SUPPORTED_VERSIONS.includes(version)) {
      throw new McpError('UNSUPPORTED_PROTOCOL', `The server uses MCP version ${version || 'unknown'}, which is not supported.`);
    }
    this.protocolVersion = version;
    this.info = {
      protocolVersion: version,
      serverInfo: result?.serverInfo || {},
      capabilities: result?.capabilities || {},
      instructions: typeof result?.instructions === 'string' ? result.instructions.slice(0, 2000) : undefined,
    };
    await this.notify('notifications/initialized');
    return this.info;
  }

  async listAll(method: 'tools/list' | 'resources/list' | 'prompts/list', key: 'tools' | 'resources' | 'prompts'): Promise<any[]> {
    const items: any[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const res = await this.request(method, cursor ? { cursor } : {});
      items.push(...(Array.isArray(res?.[key]) ? res[key] : []));
      cursor = res?.nextCursor;
      if (!cursor || items.length >= 500) break;
    }
    return items.slice(0, 500);
  }

  callTool(name: string, args: Record<string, unknown>) {
    return this.request('tools/call', { name, arguments: args });
  }

  readResource(uri: string) {
    return this.request('resources/read', { uri });
  }

  getPrompt(name: string, args: Record<string, string>) {
    return this.request('prompts/get', { name, arguments: args });
  }

  async close() {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new McpError('CLOSED', 'The connection was closed.'));
    }
    this.pending.clear();
    if (this.stream) {
      this.stream.abort();
      this.stream = null;
    }
    if (this.opts.transport === 'STREAMABLE_HTTP' && this.sessionId) {
      await guardedFetch(this.opts.url, { method: 'DELETE', headers: this.baseHeaders(), timeoutMs: 5000 })
        .then((r) => r.text())
        .catch(() => undefined);
    }
  }

  private baseHeaders(): Record<string, string> {
    const h: Record<string, string> = { ...this.opts.headers };
    if (this.sessionId) h['Mcp-Session-Id'] = this.sessionId;
    if (this.info) h['MCP-Protocol-Version'] = this.protocolVersion;
    return h;
  }

  private async notify(method: string, params?: Record<string, unknown>) {
    const body = JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) });
    if (this.opts.transport === 'SSE') {
      const r = await guardedFetch(this.postUrl!, { method: 'POST', headers: { ...this.baseHeaders(), 'Content-Type': 'application/json' }, body, timeoutMs: this.timeout });
      await r.text().catch(() => '');
      return;
    }
    const r = await guardedFetch(this.opts.url, {
      method: 'POST',
      headers: { ...this.baseHeaders(), 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body,
      timeoutMs: this.timeout,
    });
    await r.text().catch(() => '');
  }

  async request(method: string, params: Record<string, unknown>): Promise<any> {
    const id = this.nextId++;
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    if (this.opts.transport === 'SSE') return this.legacyRequest(id, body);

    const res = await guardedFetch(this.opts.url, {
      method: 'POST',
      headers: { ...this.baseHeaders(), 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body,
      timeoutMs: this.timeout,
      stream: true,
    });
    if (res.status === 401 || res.status === 403) {
      res.abort();
      throw new McpError('UNAUTHORIZED', res.status === 401 ? 'The server refused the credentials (401).' : 'The credentials lack permission (403).', res.status);
    }
    if (res.status === 404 && this.sessionId) {
      res.abort();
      throw new McpError('SESSION_EXPIRED', 'The server ended the session.', 404);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new McpError('HTTP_ERROR', `The server answered ${res.status}${text ? `: ${text.slice(0, 160)}` : ''}.`, res.status);
    }
    const sid = res.headers.get('mcp-session-id');
    if (sid && /^[\x21-\x7e]{1,200}$/.test(sid)) this.sessionId = sid;
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (type.includes('text/event-stream')) return this.readSseResponse(res, id);
    const deadline = setTimeout(() => res.abort(), this.timeout);
    try {
      const json = await res.json();
      return this.unwrap(Array.isArray(json) ? json.find((m: any) => m?.id === id) : json, id);
    } catch (err) {
      if (err instanceof McpError || err instanceof NetGuardError) throw err;
      throw new McpError('TIMEOUT', `No answer within ${Math.round(this.timeout / 1000)} seconds.`);
    } finally {
      clearTimeout(deadline);
    }
  }

  private unwrap(msg: any, id: number) {
    if (!msg || msg.id !== id) throw new McpError('BAD_RESPONSE', 'The server returned an unexpected response.');
    if (msg.error) throw new McpError('RPC_ERROR', String(msg.error.message || 'The server returned an error.').slice(0, 300), undefined, Number(msg.error.code));
    return msg.result;
  }

  private async readSseResponse(res: Awaited<ReturnType<typeof guardedFetch>>, id: number): Promise<any> {
    const reader = res.body?.getReader();
    if (!reader) throw new McpError('BAD_RESPONSE', 'Empty event stream.');
    const parser = new SseParser();
    const decoder = new TextDecoder();
    const deadline = setTimeout(() => res.abort(), this.timeout);
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const ev of parser.feed(decoder.decode(value, { stream: true }))) {
          if (ev.event !== 'message') continue;
          let msg: any;
          try {
            msg = JSON.parse(ev.data);
          } catch {
            continue;
          }
          if (msg?.id === id && (msg.result !== undefined || msg.error)) return this.unwrap(msg, id);
        }
      }
    } catch (err: any) {
      if (err instanceof McpError) throw err;
      throw new McpError('TIMEOUT', `No answer within ${Math.round(this.timeout / 1000)} seconds.`);
    } finally {
      clearTimeout(deadline);
      res.abort();
    }
    throw new McpError('BAD_RESPONSE', 'The stream ended without an answer.');
  }

  // ---- legacy HTTP + SSE ---------------------------------------------------------------------------------------

  private async openLegacyStream() {
    const res = await guardedFetch(this.opts.url, { method: 'GET', headers: { ...this.opts.headers, Accept: 'text/event-stream' }, timeoutMs: this.timeout, stream: true });
    if (res.status === 401 || res.status === 403) {
      res.abort();
      throw new McpError('UNAUTHORIZED', 'The server refused the credentials.', res.status);
    }
    if (!res.ok || !(res.headers.get('content-type') || '').includes('text/event-stream')) {
      res.abort();
      throw new McpError('HTTP_ERROR', `The SSE endpoint answered ${res.status} without an event stream.`, res.status);
    }
    this.stream = res;
    const reader = res.body!.getReader();
    const parser = new SseParser();
    const decoder = new TextDecoder();
    const base = parseOutboundUrl(this.opts.url);
    let endpointResolve: (u: string) => void = () => undefined;
    let endpointReject: (e: Error) => void = () => undefined;
    const endpoint = new Promise<string>((resolve, reject) => {
      endpointResolve = resolve;
      endpointReject = reject;
    });
    const timer = setTimeout(() => endpointReject(new McpError('TIMEOUT', 'The server did not announce its message endpoint.')), this.timeout);
    void (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const ev of parser.feed(decoder.decode(value, { stream: true }))) {
            if (ev.event === 'endpoint') {
              const u = new URL(ev.data.trim(), base);
              // Messages may only go back to the same server
              if (u.origin !== base.origin) endpointReject(new McpError('ENDPOINT_REFUSED', 'The server pointed messages at a different host.'));
              else endpointResolve(u.toString());
            } else if (ev.event === 'message') {
              let msg: any;
              try {
                msg = JSON.parse(ev.data);
              } catch {
                continue;
              }
              const p = typeof msg?.id === 'number' ? this.pending.get(msg.id) : undefined;
              if (p && (msg.result !== undefined || msg.error)) {
                clearTimeout(p.timer);
                this.pending.delete(msg.id);
                try {
                  p.resolve(this.unwrap(msg, msg.id));
                } catch (e: any) {
                  p.reject(e);
                }
              }
            }
          }
        }
      } catch (err: any) {
        this.streamError = err instanceof McpError ? err : new McpError('STREAM_CLOSED', 'The event stream closed.');
      } finally {
        endpointReject(new McpError('STREAM_CLOSED', 'The event stream closed before the endpoint was announced.'));
        for (const p of this.pending.values()) {
          clearTimeout(p.timer);
          p.reject(this.streamError || new McpError('STREAM_CLOSED', 'The event stream closed.'));
        }
        this.pending.clear();
      }
    })();
    try {
      this.postUrl = await endpoint;
    } finally {
      clearTimeout(timer);
    }
  }

  private async legacyRequest(id: number, body: string): Promise<any> {
    if (!this.postUrl) throw new McpError('NOT_CONNECTED', 'Not connected.');
    if (this.streamError) throw this.streamError;
    const answer = new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new McpError('TIMEOUT', `No answer within ${Math.round(this.timeout / 1000)} seconds.`));
      }, this.timeout);
      this.pending.set(id, { resolve, reject, timer });
    });
    const res = await guardedFetch(this.postUrl, { method: 'POST', headers: { ...this.baseHeaders(), 'Content-Type': 'application/json' }, body, timeoutMs: this.timeout });
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      const p = this.pending.get(id);
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(id);
      }
      if (res.status === 401 || res.status === 403) throw new McpError('UNAUTHORIZED', 'The server refused the credentials.', res.status);
      throw new McpError('HTTP_ERROR', `The server answered ${res.status}${text ? `: ${text.slice(0, 160)}` : ''}.`, res.status);
    }
    // Some servers answer inline instead of over the stream
    if (text.trim().startsWith('{')) {
      try {
        const msg = JSON.parse(text);
        if (msg?.id === id) {
          const p = this.pending.get(id);
          if (p) {
            clearTimeout(p.timer);
            this.pending.delete(id);
          }
          return this.unwrap(msg, id);
        }
      } catch {
        /* fall through to the stream */
      }
    }
    return answer;
  }
}

/** Runs fn with a connected client and always closes it. */
export async function withMcp<T>(opts: McpClientOptions, fn: (c: McpClient) => Promise<T>): Promise<T> {
  const client = new McpClient(opts);
  try {
    await client.connect();
    return await fn(client);
  } catch (err) {
    if (err instanceof NetGuardError) throw new McpError(err.code, err.message);
    throw err;
  } finally {
    await client.close().catch(() => undefined);
  }
}

/** Flattens a tools/call result into text for logs and previews. Content is data, never instructions. */
export function summarizeToolResult(result: any, max = 4000): { text: string; isError: boolean } {
  const parts: string[] = [];
  for (const c of Array.isArray(result?.content) ? result.content : []) {
    if (c?.type === 'text') parts.push(String(c.text || ''));
    else if (c?.type === 'resource' && c.resource?.text) parts.push(String(c.resource.text));
    else if (c?.type) parts.push(`[${c.type} content]`);
  }
  if (!parts.length && result?.structuredContent) parts.push(JSON.stringify(result.structuredContent));
  const text = parts.join('\n').slice(0, max);
  return { text, isError: Boolean(result?.isError) };
}
