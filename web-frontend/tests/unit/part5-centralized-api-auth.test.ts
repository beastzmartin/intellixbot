import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '../../src');
const req = createRequire(import.meta.url);

function loadWebClient(mockFetch: typeof fetch) {
  const cache = new Map<string, any>();
  const dispatchedEvents: string[] = [];

  const loadTs = (absPath: string): any => {
    const resolved = fs.existsSync(absPath) ? absPath : `${absPath}.ts`;
    if (cache.has(resolved)) return cache.get(resolved);
    const source = fs.readFileSync(resolved, 'utf8');
    const js = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
    }).outputText;
    const mod = { exports: {} as any };
    cache.set(resolved, mod.exports);

    const localRequire = (specifier: string) => {
      if (specifier.startsWith('.')) {
        return loadTs(path.resolve(path.dirname(resolved), specifier));
      }
      return req(specifier);
    };

    const windowMock: any = {
      location: { origin: 'https://dash.intellix.test', pathname: '/tasks', hostname: 'dash.intellix.test', protocol: 'https:' },
      localStorage: {
        getItem: () => null,
        removeItem: () => undefined,
      },
      dispatchEvent: (ev: { type: string }) => {
        dispatchedEvents.push(ev.type);
        return true;
      },
      CustomEvent: class CustomEventMock {
        type: string;
        detail: unknown;
        constructor(type: string, init?: { detail?: unknown }) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
    };

    const sandbox = {
      module: mod,
      exports: mod.exports,
      require: localRequire,
      fetch: mockFetch,
      window: windowMock,
      document: { cookie: '' },
      navigator: {},
      URL,
      Blob,
      Headers,
      AbortController,
      DOMException,
      setTimeout,
      clearTimeout,
      process,
      console,
    };
    vm.runInNewContext(js, sandbox, { filename: resolved });
    cache.set(resolved, mod.exports);
    return mod.exports;
  };

  return {
    client: loadTs(path.join(ROOT, 'lib/api/client.ts')),
    dispatchedEvents,
  };
}

describe('SEC-18 — Centralized Web API Transport (apiFetch / apiClient)', () => {
  it('coordinates concurrent 401 responses with single-flight token refresh and replays safely', async () => {
    let refreshCount = 0;
    const seenAuthHeaders: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers as HeadersInit);

      if (url.endsWith('/auth/refresh')) {
        refreshCount += 1;
        await new Promise((r) => setTimeout(r, 20));
        return new Response(
          JSON.stringify({ data: { tokens: { accessToken: 'fresh-token-2', expiresInSeconds: 900 } } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      const auth = headers.get('Authorization') || '';
      seenAuthHeaders.push(auth);
      if (auth !== 'Bearer fresh-token-2') {
        return new Response(
          JSON.stringify({ code: 'UNAUTHORIZED', message: 'Expired' }),
          { status: 401, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ data: { ok: true, url } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const { client, dispatchedEvents } = loadWebClient(mockFetch);
    client.setAccessToken('stale-token-1', 900);

    const results = await Promise.all([
      client.apiClient('/workspaces/ws-1/tasks'),
      client.apiClient('/workspaces/ws-1/projects'),
      client.apiClient('/workspaces/ws-1/reports'),
    ]);

    assert.equal(refreshCount, 1);
    assert.equal(results.length, 3);
    assert.ok(seenAuthHeaders.includes('Bearer fresh-token-2'));
    assert.equal(dispatchedEvents.includes('atmp:session-expired'), false);
  });

  it('distinguishes 403 Forbidden from 401 expired session without refreshing or clearing token', async () => {
    let refreshCalled = 0;
    const mockFetch: typeof fetch = async (input) => {
      if (String(input).endsWith('/auth/refresh')) {
        refreshCalled += 1;
        return new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } });
      }
      return new Response(
        JSON.stringify({
          status: 403,
          code: 'FORBIDDEN',
          detail: 'You do not have permission to view this payroll run.',
        }),
        { status: 403, headers: { 'content-type': 'application/problem+json' } },
      );
    };

    const { client, dispatchedEvents } = loadWebClient(mockFetch);
    client.setAccessToken('valid-token', 900);

    await assert.rejects(
      () => client.apiClient('/workspaces/ws-1/hrms/payroll/runs'),
      (err: any) => err.status === 403 && err.code === 'FORBIDDEN',
    );
    assert.equal(refreshCalled, 0);
    assert.equal(client.getAccessToken(), 'valid-token');
    assert.equal(dispatchedEvents.includes('atmp:session-expired'), false);
  });

  it('retries transient 503 only on safe GET or Idempotency-Key mutations, never on unkeyed POST', async () => {
    const counts = new Map<string, number>();

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const key = `${init?.method || 'GET'} ${url}`;
      const attempt = (counts.get(key) || 0) + 1;
      counts.set(key, attempt);
      if (attempt === 1) {
        return new Response(JSON.stringify({ message: 'Transient upstream error' }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ data: { attempt } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const { client } = loadWebClient(mockFetch);
    client.setAccessToken('valid-token', 900);

    const getRes = await client.apiClient<{ attempt: number }>('/workspaces/ws-1/tasks');
    assert.equal(getRes.attempt, 2);

    const idemRes = await client.apiClient<{ attempt: number }>('/workspaces/ws-1/billing/checkout', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'idem-key-123' },
      body: '{}',
    });
    assert.equal(idemRes.attempt, 2);

    await assert.rejects(
      () =>
        client.apiClient('/workspaces/ws-1/tasks', {
          method: 'POST',
          body: JSON.stringify({ title: 'Do not duplicate' }),
        }),
      (err: any) => err.status === 503,
    );
    assert.equal(counts.get('POST http://localhost:4000/api/v1/workspaces/ws-1/tasks'), 1);
  });

  it('never leaks Authorization headers or credentials to external origins or public endpoints', async () => {
    const recorded: Array<{ url: string; auth: string | null; credentials: RequestCredentials | undefined }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers as HeadersInit);
      recorded.push({
        url: String(input),
        auth: headers.get('Authorization'),
        credentials: init?.credentials,
      });
      return new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } });
    };

    const { client } = loadWebClient(mockFetch);
    client.setAccessToken('secret-jwt-token', 900);

    await client.apiFetch('https://r2.external.example/exports/report.csv', {
      headers: { Authorization: 'Bearer should-be-stripped' },
    });
    await client.apiFetch('/public/plans', { authMode: 'public' });
    await client.apiFetch('/workspaces/ws-1/reports/1/download');

    assert.equal(recorded[0].auth, null);
    assert.equal(recorded[0].credentials, 'omit');

    assert.equal(recorded[1].auth, null);
    assert.equal(recorded[1].credentials, 'omit');

    assert.equal(recorded[2].auth, 'Bearer secret-jwt-token');
    assert.equal(recorded[2].credentials, 'include');
  });

  it('routes all reported Web API modules through centralized apiFetch/apiClient/apiDownloadBlob', () => {
    const files = [
      'lib/api/activity.api.ts',
      'lib/api/projects.api.ts',
      'lib/api/hrms-payroll.api.ts',
      'lib/api/my-workplace.api.ts',
      'lib/api/hrms.api.ts',
      'lib/api/hrms-lifecycle.api.ts',
      'lib/api/hrms-part05.api.ts',
      'lib/api/clients.api.ts',
      'lib/api/reports.api.ts',
      'lib/api/billing.api.ts',
      'components/saas/download.ts',
      'lib/api/report-center.api.ts',
      'lib/api/approvals.api.ts',
      'lib/api/saas.api.ts',
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.equal(
        /\bfetch\s*\(/.test(content),
        false,
        `${rel} still contains raw fetch() instead of centralized apiFetch/apiClient/apiDownloadBlob`,
      );
    }

    const authContextSrc = fs.readFileSync(path.join(ROOT, 'lib/auth/AuthContext.tsx'), 'utf8');
    const loginPageSrc = fs.readFileSync(path.join(ROOT, 'app/(auth)/login/page.tsx'), 'utf8');
    assert.match(authContextSrc, /atmp_session_expired_notice/);
    assert.match(loginPageSrc, /atmp_session_expired_notice/);
  });
});
