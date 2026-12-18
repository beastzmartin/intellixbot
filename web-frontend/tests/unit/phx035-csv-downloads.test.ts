import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { afterEach, describe, it } from 'node:test';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '../../src');
const req = createRequire(import.meta.url);

function loadWebClientModule(mockFetch: typeof fetch) {
  const cache = new Map<string, any>();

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
        const target = path.resolve(path.dirname(resolved), specifier);
        return loadTs(target);
      }
      return req(specifier);
    };

    const windowMock: any = {
      location: { pathname: '/attendance/operations', hostname: 'localhost', protocol: 'http:' },
      localStorage: {
        getItem: () => {
          throw new Error('localStorage must not be read for bearer tokens');
        },
      },
      dispatchEvent: () => true,
      CustomEvent: class CustomEventMock {
        type: string;
        constructor(type: string) {
          this.type = type;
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
      atob,
      btoa,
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

  return loadTs(path.join(ROOT, 'lib/api/client.ts'));
}

describe('PHX-035 — Authenticated HR CSV/XLSX Download Client & UI Regression', () => {
  afterEach(() => {
    // Cleanup handled per isolated VM context
  });

  it('sends in-memory accessToken + credentials without touching localStorage, and retries once after 401 refresh', async () => {
    const calls: Array<{ url: string; auth: string | null; credentials: RequestCredentials | undefined; method: string }> = [];
    let attempt = 0;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers as HeadersInit);
      calls.push({
        url,
        auth: headers.get('Authorization'),
        credentials: init?.credentials,
        method: init?.method || 'GET',
      });

      if (url.endsWith('/auth/refresh')) {
        return new Response(
          JSON.stringify({ data: { tokens: { accessToken: 'fresh-mem-jwt', expiresInSeconds: 3600 } } }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        );
      }

      attempt += 1;
      if (attempt === 1) {
        return new Response(JSON.stringify({ title: 'Unauthorized', status: 401 }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }

      return new Response('entryId,employeeCode,dateKey\ne1,EMP-001,2026-01-31\n', {
        status: 200,
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': 'attachment; filename="attendance-adjustments-2026-01-31.csv"',
        },
      });
    };

    const client = loadWebClientModule(fakeFetch);
    // Expired header payload (exp in past or regular active token) -> simulate stale in-memory token rejected 401 then refreshed
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    client.setAccessToken(`hdr.${payload}.sig`);

    const dl = await client.apiDownloadBlob('/workspaces/ws-1/attendance/adjustments/export?source=MANUAL');
    const text = await dl.blob.text();

    assert.equal(calls.length, 3);
    assert.equal(calls[0].auth, `Bearer hdr.${payload}.sig`);
    assert.equal(calls[0].credentials, 'include');
    assert.equal(calls[1].url.endsWith('/auth/refresh'), true);
    assert.equal(calls[2].auth, 'Bearer fresh-mem-jwt');
    assert.equal(dl.filename, 'attendance-adjustments-2026-01-31.csv');
    assert.match(text, /EMP-001,2026-01-31/);
  });

  it('AdjustmentLedgerPanel, ImportWizardPanel, and hrApi route all CSV/XLSX downloads through apiDownloadBlob without localStorage token', () => {
    const ledgerSrc = fs.readFileSync(path.join(ROOT, 'components/attendance/operations/AdjustmentLedgerPanel.tsx'), 'utf8');
    const importSrc = fs.readFileSync(path.join(ROOT, 'components/attendance/operations/ImportWizardPanel.tsx'), 'utf8');
    const hrApiSrc = fs.readFileSync(path.join(ROOT, 'lib/api/hr.api.ts'), 'utf8');

    assert.doesNotMatch(ledgerSrc, /localStorage\.getItem\(['"]token['"]\)/);
    assert.doesNotMatch(importSrc, /localStorage\.getItem\(['"]token['"]\)/);
    assert.match(ledgerSrc, /hrApi\.exportAdjustmentLedgerCsv\(/);
    assert.match(ledgerSrc, /triggerBrowserBlobDownload\(/);
    assert.match(importSrc, /hrApi\.downloadAttendanceImportTemplate\(/);
    assert.match(importSrc, /hrApi\.downloadImportBatchErrors\(/);
    assert.match(importSrc, /triggerBrowserBlobDownload\(/);
    assert.match(hrApiSrc, /exportAdjustmentLedgerCsv[\s\S]*apiDownloadBlob\(/);
    assert.match(hrApiSrc, /downloadAttendanceImportTemplate[\s\S]*apiDownloadBlob\(/);
    assert.match(hrApiSrc, /downloadImportBatchErrors[\s\S]*apiDownloadBlob\(/);
  });

  it('rejects HTML or JSON error payloads returned with HTTP 200 and sanitizes path traversal filenames', async () => {
    const htmlFetch: typeof fetch = async () =>
      new Response('<!DOCTYPE html><html><body>Login required</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    const c1 = loadWebClientModule(htmlFetch);
    await assert.rejects(
      () => c1.apiDownloadBlob('/workspaces/ws-1/attendance/adjustments/export'),
      (err: any) => err?.code === 'INVALID_BINARY_RESPONSE',
    );

    const sneakyJsonInCsvFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ code: 'SESSION_EXPIRED', message: 'Reauth required' }), {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      });
    const c2 = loadWebClientModule(sneakyJsonInCsvFetch);
    await assert.rejects(
      () => c2.apiDownloadBlob('/workspaces/ws-1/attendance/adjustments/export'),
      (err: any) => err?.code === 'SESSION_EXPIRED',
    );

    const traversalFetch: typeof fetch = async () =>
      new Response('entryId\ne1\n', {
        status: 200,
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': 'attachment; filename="../../etc/../../ledger<bad>.csv"',
        },
      });
    const c3 = loadWebClientModule(traversalFetch);
    const res = await c3.apiDownloadBlob('/workspaces/ws-1/attendance/adjustments/export');
    assert.equal(res.filename, 'ledger_bad_.csv');
  });

  it('discards stale workspace downloads when workspace epoch changes mid-flight (BROWSER-09)', async () => {
    const client = loadWebClientModule(async () => {
      client.setClientWorkspaceEpoch(2);
      return new Response('entryId\nstale\n', {
        status: 200,
        headers: { 'content-type': 'text/csv' },
      });
    });
    client.setClientWorkspaceEpoch(1);
    await assert.rejects(
      () => client.apiDownloadBlob('/workspaces/ws-a/attendance/adjustments/export'),
      (err: any) => client.isRequestAborted(err),
    );
  });
});
