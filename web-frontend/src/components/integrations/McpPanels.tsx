'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Play, Search } from 'lucide-react';
import { Tabs } from '@/components/admin/kit';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { API_CONFIG } from '@/lib/api/config';
import { fieldErrors, integrationsApi, type Connection, type McpCapability, type McpExecution, type McpToken } from '@/lib/api/integrations.api';
import { cn } from '@/lib/utils';
import { HubField, HubSelect, InlineNotice, Section, SecretHint, Toggle, control, errorText, when, whenLower } from './kit';

type Notice = { tone: 'success' | 'error'; text: string } | null;

const ROLE_OPTIONS = ['OWNER', 'ADMIN', 'MANAGER', 'DEPARTMENT_HEAD', 'PROJECT_MANAGER', 'MEMBER'];

function statusBadge(s: string) {
  const v = s === 'SUCCEEDED' ? 'success' : s === 'FAILED' || s === 'BLOCKED' || s === 'REJECTED' ? 'destructive' : s === 'PENDING_APPROVAL' ? 'warning' : 'secondary';
  const text = s === 'PENDING_APPROVAL' ? 'Waiting for approval' : s.charAt(0) + s.slice(1).toLowerCase();
  return <Badge variant={v as any}>{text}</Badge>;
}

export function ExecutionList({ ws, connectionId, direction, canDecide }: { ws: string; connectionId?: string; direction?: 'INBOUND' | 'OUTBOUND'; canDecide: boolean }) {
  const [rows, setRows] = useState<McpExecution[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setRows((await integrationsApi.executions(ws, { connectionId, direction })).items);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [ws, connectionId, direction]);
  useEffect(() => {
    void load();
  }, [load]);
  const decide = async (id: string, approve: boolean) => {
    setBusy(id);
    try {
      await integrationsApi.decide(ws, id, approve);
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  if (!rows) return error ? <InlineNotice tone="error">{error}</InlineNotice> : <p className="text-xs text-muted-foreground">Loading runs…</p>;
  return (
    <div className="space-y-2">
      {error && <InlineNotice tone="error">{error}</InlineNotice>}
      {rows.length === 0 ? (
        <p className="rounded-xl border border-border px-3 py-6 text-center text-xs text-muted-foreground">No tool calls yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {rows.map((r) => (
            <li key={r.id} className="px-3 py-2 text-xs">
              <div className="flex items-start justify-between gap-3">
                <button type="button" className="min-w-0 text-left" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
                  <span className="font-mono text-foreground">{r.toolName}</span>
                  <span className="ml-2 text-muted-foreground">
                    {r.requestedVia === 'AI' ? 'requested by AI for ' : r.requestedVia === 'MCP_CLIENT' ? 'from an MCP client as ' : 'by '}
                    {r.requestedByName || 'a member'}
                    {r.durationMs !== null && ` · ${r.durationMs} ms`}
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-2">
                  {r.status === 'PENDING_APPROVAL' && canDecide ? (
                    <>
                      <Button size="sm" variant="ghost" loading={busy === r.id} onClick={() => decide(r.id, false)}>
                        Reject
                      </Button>
                      <Button size="sm" loading={busy === r.id} onClick={() => decide(r.id, true)}>
                        Approve and run
                      </Button>
                    </>
                  ) : (
                    statusBadge(r.status)
                  )}
                  <span className="w-16 text-right text-muted-foreground">{when(r.createdAt)}</span>
                </div>
              </div>
              {open === r.id && (
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div>
                    <div className="mb-1 text-muted-foreground">Arguments</div>
                    <pre className="max-h-48 overflow-auto rounded-lg border border-border bg-surface p-2 font-mono text-[11px] text-foreground">{JSON.stringify(r.arguments, null, 2)}</pre>
                  </div>
                  <div>
                    <div className="mb-1 text-muted-foreground">{r.errorMessage ? 'Error' : 'Result (shown as data, never acted on)'}</div>
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-surface p-2 font-mono text-[11px] text-foreground">{r.errorMessage || r.result?.text || '—'}</pre>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CapabilityRow({ ws, connId, cap, canManage, onSaved }: { ws: string; connId: string; cap: McpCapability; canManage: boolean; onSaved: (c: McpCapability) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [args, setArgs] = useState('{}');
  const [run, setRun] = useState<McpExecution | null>(null);
  const update = async (body: Partial<McpCapability>) => {
    setBusy(true);
    setErr(null);
    try {
      onSaved(await integrationsApi.updateCapability(ws, connId, cap.id, body));
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const props = Object.keys(cap.schema?.inputSchema?.properties || {});
  return (
    <li className={cn('px-3 py-2.5', !cap.isPresent && 'opacity-60')}>
      <div className="flex items-start justify-between gap-3">
        <button type="button" className="min-w-0 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[13px] text-foreground">{cap.name}</span>
            {cap.kind === 'TOOL' && <span className="text-[11px] text-muted-foreground">{cap.accessLevel === 'READ' ? 'read' : 'write'}</span>}
            {cap.requiresApproval && cap.kind === 'TOOL' && <span className="text-[11px] text-muted-foreground">· approval</span>}
            {cap.allowAi && <span className="text-[11px] text-muted-foreground">· AI</span>}
            {!cap.isPresent && <span className="text-[11px] text-muted-foreground">· no longer offered</span>}
          </div>
          {cap.description && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{cap.description}</p>}
        </button>
        <Toggle label={cap.isEnabled ? 'On' : 'Off'} checked={cap.isEnabled} onChange={(v) => update({ isEnabled: v })} disabled={!canManage || busy || !cap.isPresent} />
      </div>
      {err && <p className="mt-1 text-xs text-destructive">{err}</p>}
      {open && cap.kind === 'TOOL' && (
        <div className="mt-3 space-y-3 rounded-lg border border-border bg-surface p-3">
          {canManage && (
            <div className="grid gap-3 sm:grid-cols-2">
              <HubSelect label="Access" value={cap.accessLevel} onChange={(v) => update({ accessLevel: v as 'READ' | 'WRITE' })} options={[['READ', 'Read only'], ['WRITE', 'Changes data']]} hint="Write tools without a role list are for integration managers" />
              <div>
                <label className="mb-1 block text-[13px] font-medium text-foreground" htmlFor={`rate-${cap.id}`}>
                  Calls per minute
                </label>
                <input
                  id={`rate-${cap.id}`}
                  type="number"
                  min={1}
                  max={600}
                  defaultValue={cap.rateLimitPerMinute}
                  onBlur={(e) => {
                    const n = Math.round(Number(e.target.value));
                    if (n > 0 && n !== cap.rateLimitPerMinute) void update({ rateLimitPerMinute: Math.min(600, n) });
                  }}
                  className={cn(control, 'h-9')}
                />
                <p className="mt-1 text-xs text-muted-foreground">Saved when you leave the field</p>
              </div>
              <div className="sm:col-span-2">
                <Toggle label="Require approval for each call" checked={cap.requiresApproval} onChange={(v) => update({ requiresApproval: v })} hint={cap.allowAi && cap.accessLevel === 'WRITE' ? 'Always on for write tools AI may call' : undefined} disabled={cap.allowAi && cap.accessLevel === 'WRITE'} />
                <Toggle label="Allow AI features to call it" checked={cap.allowAi} onChange={(v) => update({ allowAi: v })} hint="AI never runs a write tool without a person approving" />
              </div>
              <div className="sm:col-span-2">
                <div className="mb-1 text-[13px] font-medium text-foreground">Roles that may run it</div>
                <div className="flex flex-wrap gap-1.5">
                  {ROLE_OPTIONS.map((r) => {
                    const on = cap.allowedRoleKeys.includes(r);
                    return (
                      <button key={r} type="button" aria-pressed={on} onClick={() => update({ allowedRoleKeys: on ? cap.allowedRoleKeys.filter((x) => x !== r) : [...cap.allowedRoleKeys, r] })} className={cn('h-7 rounded-md border px-2.5 text-xs transition-colors', on ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-surface-hover')}>
                        {r.charAt(0) + r.slice(1).toLowerCase().replace(/_/g, ' ')}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">None selected: anyone who can view integrations, for read tools</p>
              </div>
            </div>
          )}
          {cap.isEnabled && (
            <form
              className="space-y-2"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setErr(null);
                try {
                  const parsed = JSON.parse(args || '{}');
                  setRun(await integrationsApi.execute(ws, connId, cap.name, parsed));
                } catch (er) {
                  setErr(er instanceof SyntaxError ? 'Arguments must be valid JSON.' : errorText(er));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label className="block text-[13px] font-medium text-foreground" htmlFor={`args-${cap.id}`}>
                Run with arguments {props.length > 0 && <span className="font-normal text-muted-foreground">({props.join(', ')})</span>}
              </label>
              <textarea id={`args-${cap.id}`} rows={3} value={args} onChange={(e) => setArgs(e.target.value)} spellCheck={false} className={cn(control, 'py-2 font-mono text-xs')} />
              <div className="flex justify-end">
                <Button type="submit" size="sm" variant="outline" loading={busy}>
                  <Play className="h-3.5 w-3.5" strokeWidth={1.5} />
                  Run
                </Button>
              </div>
              {run && (
                <div className="text-xs">
                  <div className="mb-1 flex items-center gap-2">{statusBadge(run.status)}</div>
                  {(run.result?.text || run.errorMessage) && <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-background p-2 font-mono text-[11px] text-foreground">{run.errorMessage || run.result?.text}</pre>}
                </div>
              )}
            </form>
          )}
        </div>
      )}
    </li>
  );
}

export function McpServerPanel({ ws, conn, canManage, onChanged, onRemoved }: { ws: string; conn: Connection | null; canManage: boolean; onChanged: (c?: Connection) => void; onRemoved: () => void }) {
  const cfg = conn?.config || {};
  const [tab, setTab] = useState<'setup' | 'tools' | 'runs'>(conn ? 'tools' : 'setup');
  const [f, setF] = useState({ name: conn?.name || '', url: cfg.url || '', transport: cfg.transport || 'STREAMABLE_HTTP', authType: cfg.authType || 'NONE', headerName: cfg.headerName || '', secret: '', oauthClientId: cfg.oauthClientId || '', oauthClientSecret: '', oauthAuthorizationUrl: cfg.oauthAuthorizationUrl || '', oauthTokenUrl: cfg.oauthTokenUrl || '', oauthScopes: cfg.oauthScopes || '' });
  const [caps, setCaps] = useState<McpCapability[] | null>(null);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const set = (k: string) => (v: any) => setF((x) => ({ ...x, [k]: v }));

  const loadCaps = useCallback(async () => {
    if (conn) setCaps(await integrationsApi.capabilities(ws, conn.id));
  }, [ws, conn]);
  useEffect(() => {
    if (tab === 'tools') void loadCaps().catch((e) => setNotice({ tone: 'error', text: errorText(e) }));
  }, [tab, loadCaps]);

  const run = async (what: string, fn: () => Promise<string | void>) => {
    setBusy(what);
    setNotice(null);
    setFields({});
    try {
      const msg = await fn();
      if (msg) setNotice({ tone: 'success', text: msg });
    } catch (e) {
      setFields(fieldErrors(e));
      setNotice({ tone: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const shown = (caps || []).filter((c) => !filter || c.name.toLowerCase().includes(filter.toLowerCase()) || (c.description || '').toLowerCase().includes(filter.toLowerCase()));
  const enabledCount = (caps || []).filter((c) => c.isEnabled).length;

  return (
    <div className="space-y-5">
      {conn && <Tabs tabs={[['tools', 'Tools and resources'], ['runs', 'Runs and approvals'], ['setup', 'Connection']]} value={tab} onChange={setTab} />}
      {notice && <InlineNotice tone={notice.tone}>{notice.text}</InlineNotice>}

      {tab === 'tools' && conn && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              {caps ? `${enabledCount} of ${caps.length} switched on` : 'Loading…'}
              {cfg.lastDiscoveryAt && ` · discovered ${when(cfg.lastDiscoveryAt)}`}
            </p>
            {canManage && (
              <Button size="sm" variant="outline" loading={busy === 'discover'} onClick={() => run('discover', async () => {
                const r = await integrationsApi.discover(ws, conn.id);
                await loadCaps();
                onChanged();
                return `Found ${r.tools} tools, ${r.resources} resources and ${r.prompts} prompts. New ones start switched off.`;
              })}>
                Discover again
              </Button>
            )}
          </div>
          {caps && caps.length > 6 && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
              <input aria-label="Filter tools" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter" className={cn(control, 'h-9 pl-9')} />
            </div>
          )}
          {caps && caps.length === 0 ? (
            <p className="rounded-xl border border-border px-3 py-6 text-center text-xs text-muted-foreground">Nothing discovered yet. Run discovery to list what this server offers.</p>
          ) : (
            (['TOOL', 'RESOURCE', 'PROMPT'] as const).map((kind) => {
              const list = shown.filter((c) => c.kind === kind);
              if (!list.length) return null;
              return (
                <Section key={kind} title={kind === 'TOOL' ? 'Tools' : kind === 'RESOURCE' ? 'Resources' : 'Prompts'}>
                  <ul className="divide-y divide-border rounded-xl border border-border">
                    {list.map((c) => (
                      <CapabilityRow key={c.id} ws={ws} connId={conn.id} cap={c} canManage={canManage} onSaved={(n) => setCaps((all) => (all || []).map((x) => (x.id === n.id ? n : x)))} />
                    ))}
                  </ul>
                </Section>
              );
            })
          )}
        </>
      )}

      {tab === 'runs' && conn && <ExecutionList ws={ws} connectionId={conn.id} direction="OUTBOUND" canDecide={canManage} />}

      {tab === 'setup' && (
        <>
          <Section title="Server">
            <HubField label="Name" value={f.name} onChange={set('name')} placeholder="For example GitHub" />
            <HubField label="Server URL" value={f.url} onChange={set('url')} placeholder="https://mcp.example.com/mcp" error={fields.url} required mono />
            <HubSelect label="Transport" value={f.transport} onChange={set('transport')} options={[['STREAMABLE_HTTP', 'Streamable HTTP'], ['SSE', 'HTTP with SSE (older servers)']]} />
            <InlineNotice>Only public https addresses are allowed. Private, local and cloud metadata addresses are refused, and redirects are not followed.</InlineNotice>
          </Section>
          <Section title="Authentication">
            <HubSelect label="Method" value={f.authType} onChange={set('authType')} options={[['NONE', 'None'], ['BEARER', 'Bearer token'], ['HEADER', 'Custom header'], ['OAUTH', 'OAuth']]} />
            {f.authType === 'HEADER' && <HubField label="Header name" value={f.headerName} onChange={set('headerName')} placeholder="X-API-Key" error={fields.headerName} mono />}
            {(f.authType === 'BEARER' || f.authType === 'HEADER') && (
              <HubField label={conn?.credentialHints.secret ? 'Replace token' : f.authType === 'BEARER' ? 'Token' : 'Header value'} type="password" value={f.secret} onChange={set('secret')} error={fields.secret} autoComplete="new-password" hint={conn?.credentialHints.secret ? <SecretHint hint={conn.credentialHints.secret} /> : undefined} />
            )}
            {f.authType === 'OAUTH' && (
              <>
                <p className="text-xs text-muted-foreground">Leave the endpoints empty to discover them from the server. Without a client ID, Intellix.Bot registers itself when the server allows it.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <HubField label="Client ID" value={f.oauthClientId} onChange={set('oauthClientId')} mono />
                  <HubField label={conn?.credentialHints.oauthClientSecret ? 'Replace client secret' : 'Client secret'} type="password" value={f.oauthClientSecret} onChange={set('oauthClientSecret')} autoComplete="new-password" />
                  <HubField label="Authorization URL" value={f.oauthAuthorizationUrl} onChange={set('oauthAuthorizationUrl')} mono />
                  <HubField label="Token URL" value={f.oauthTokenUrl} onChange={set('oauthTokenUrl')} mono />
                </div>
                <HubField label="Scopes" value={f.oauthScopes} onChange={set('oauthScopes')} placeholder="Space separated" mono />
              </>
            )}
          </Section>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            {conn ? (
              <div className="flex flex-wrap gap-2">
                {cfg.authType === 'OAUTH' && (
                  <Button variant="outline" loading={busy === 'oauth'} onClick={() => run('oauth', async () => {
                    const { authorizeUrl } = await integrationsApi.mcpOAuthStart(ws, conn.id);
                    window.location.assign(authorizeUrl);
                  })}>
                    {cfg.oauthAuthorized ? 'Authorize again' : 'Authorize'}
                  </Button>
                )}
                <Button variant="ghost" loading={busy === 'pause'} onClick={() => run('pause', async () => {
                  onChanged(await integrationsApi.setEnabled(ws, conn.id, !conn.isEnabled));
                })}>
                  {conn.isEnabled ? 'Pause' : 'Resume'}
                </Button>
                <Button variant="ghost" className="text-destructive hover:text-destructive" loading={busy === 'remove'} onClick={() => {
                  if (!window.confirm(`Remove ${conn.name}? Its tools stop working and stored credentials are erased.`)) return;
                  void run('remove', async () => {
                    await integrationsApi.disconnect(ws, conn.id);
                    onRemoved();
                  });
                }}>
                  Remove
                </Button>
              </div>
            ) : (
              <span />
            )}
            <Button
              loading={busy === 'save'}
              onClick={() =>
                run('save', async () => {
                  const body: Record<string, unknown> = { name: f.name.trim() || undefined, url: f.url.trim(), transport: f.transport, authType: f.authType, headerName: f.headerName.trim() };
                  if (f.secret) body.secret = f.secret;
                  if (f.authType === 'OAUTH') {
                    Object.assign(body, { oauthClientId: f.oauthClientId.trim() || null, oauthAuthorizationUrl: f.oauthAuthorizationUrl.trim() || null, oauthTokenUrl: f.oauthTokenUrl.trim() || null, oauthScopes: f.oauthScopes.trim() || null });
                    if (f.oauthClientSecret) body.oauthClientSecret = f.oauthClientSecret;
                  }
                  const saved = await integrationsApi.saveMcp(ws, body, conn?.id);
                  setF((x) => ({ ...x, secret: '', oauthClientSecret: '' }));
                  if (saved.status === 'NEEDS_REAUTH') {
                    onChanged(saved);
                    return 'Saved. Authorize access to finish connecting.';
                  }
                  const test = await integrationsApi.test(ws, saved.id);
                  if (!test.ok) {
                    onChanged(test.connection || saved);
                    throw new Error(`Saved, but the server did not answer: ${test.message}`);
                  }
                  const found = await integrationsApi.discover(ws, saved.id);
                  onChanged(test.connection || saved);
                  setTab('tools');
                  return `${test.message} Found ${found.tools} tools; switch on the ones you want to use.`;
                })
              }
            >
              {conn ? 'Save and test' : 'Connect and discover'}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

export function IntellixMcpServerPanel({ ws, canManage }: { ws: string; canManage: boolean }) {
  const [data, setData] = useState<{ tools: Array<{ name: string; title: string; description: string; access: 'READ' | 'WRITE' }>; tokens: McpToken[] } | null>(null);
  const [tab, setTab] = useState<'tokens' | 'calls'>('tokens');
  const [name, setName] = useState('');
  const [access, setAccess] = useState<'READ' | 'READ_WRITE'>('READ');
  const [days, setDays] = useState('90');
  const [created, setCreated] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const endpoint = `${API_CONFIG.baseUrl.replace(/\/+$/, '')}/mcp`;
  const load = useCallback(async () => {
    try {
      setData(await integrationsApi.tokens(ws));
    } catch (e) {
      setNotice({ tone: 'error', text: errorText(e) });
    }
  }, [ws]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      <Tabs tabs={[['tokens', 'Access tokens'], ['calls', 'Calls']]} value={tab} onChange={setTab} />
      {notice && <InlineNotice tone={notice.tone}>{notice.text}</InlineNotice>}
      {tab === 'calls' && <ExecutionList ws={ws} direction="INBOUND" canDecide={false} />}
      {tab === 'tokens' && (
        <>
          <Section title="Endpoint" hint="Streamable HTTP. Send the token as Authorization: Bearer">
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-surface px-3 py-2 font-mono text-xs text-foreground">{endpoint}</code>
              <Button size="icon" variant="ghost" aria-label="Copy endpoint" onClick={() => void navigator.clipboard.writeText(endpoint).catch(() => undefined)}>
                <Copy className="h-4 w-4" strokeWidth={1.5} />
              </Button>
            </div>
          </Section>
          {created && (
            <InlineNotice tone="success">
              <div className="space-y-2">
                <div>Copy this token now. It is not shown again.</div>
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 break-all rounded-md border border-border bg-background px-2 py-1.5 font-mono text-xs text-foreground">{created}</code>
                  <Button size="icon" variant="ghost" aria-label="Copy token" onClick={() => void navigator.clipboard.writeText(created).catch(() => undefined)}>
                    <Copy className="h-4 w-4" strokeWidth={1.5} />
                  </Button>
                </div>
              </div>
            </InlineNotice>
          )}
          <Section title="New token" hint="The token acts with your permissions in this workspace and nothing more">
            <form
              className="grid gap-3 sm:grid-cols-[1fr_160px_120px_auto] sm:items-end"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy('create');
                setNotice(null);
                try {
                  const r = await integrationsApi.createToken(ws, { name: name.trim(), accessLevel: access, expiresInDays: Number(days) });
                  setCreated(r.token);
                  setName('');
                  await load();
                } catch (er) {
                  setNotice({ tone: 'error', text: errorText(er) });
                } finally {
                  setBusy(null);
                }
              }}
            >
              <HubField label="Name" value={name} onChange={setName} placeholder="For example Claude on my laptop" />
              <HubSelect label="Access" value={access} onChange={(v) => setAccess(v as 'READ' | 'READ_WRITE')} options={canManage ? [['READ', 'Read only'], ['READ_WRITE', 'Read and write']] : [['READ', 'Read only']]} />
              <HubSelect label="Expires" value={days} onChange={setDays} options={[['30', '30 days'], ['90', '90 days'], ['365', '1 year'], ['0', 'Never']]} />
              <Button type="submit" loading={busy === 'create'} disabled={!name.trim()}>
                Create token
              </Button>
            </form>
          </Section>
          <Section title="Tokens">
            {!data ? (
              <p className="text-xs text-muted-foreground">Loading…</p>
            ) : data.tokens.length === 0 ? (
              <p className="rounded-xl border border-border px-3 py-6 text-center text-xs text-muted-foreground">No tokens yet.</p>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {data.tokens.map((t) => {
                  const dead = Boolean(t.revokedAt) || (t.expiresAt && new Date(t.expiresAt) < new Date());
                  return (
                    <li key={t.id} className={cn('flex items-center justify-between gap-3 px-3 py-2 text-xs', dead && 'opacity-60')}>
                      <div className="min-w-0">
                        <div className="text-[13px] text-foreground">{t.name}</div>
                        <div className="text-muted-foreground">
                          <span className="font-mono">{t.tokenPrefix}…</span> · {t.accessLevel === 'READ' ? 'read only' : 'read and write'}
                          {!t.mine && t.ownerName && ` · ${t.ownerName}`} · last used {whenLower(t.lastUsedAt)}
                          {t.revokedAt ? ' · revoked' : t.expiresAt ? ` · expires ${new Date(t.expiresAt).toLocaleDateString()}` : ' · no expiry'}
                        </div>
                      </div>
                      {!t.revokedAt && (
                        <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" loading={busy === t.id} onClick={async () => {
                          if (!window.confirm(`Revoke ${t.name}? Assistants using it stop working immediately.`)) return;
                          setBusy(t.id);
                          try {
                            await integrationsApi.revokeToken(ws, t.id);
                            await load();
                          } catch (er) {
                            setNotice({ tone: 'error', text: errorText(er) });
                          } finally {
                            setBusy(null);
                          }
                        }}>
                          Revoke
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
          {data && (
            <Section title="What assistants can do">
              <ul className="grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
                {data.tools.map((t) => (
                  <li key={t.name} className="flex gap-2">
                    <span className="w-10 shrink-0 text-muted-foreground">{t.access === 'READ' ? 'read' : 'write'}</span>
                    <span className="text-foreground">{t.title}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
    </div>
  );
}
