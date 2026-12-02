'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ACTION_LABEL, BrandMark, InlineNotice, control, errorText, when } from '@/components/integrations/kit';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { integrationsApi, type ActivityItem, type Paged, type ProviderKey } from '@/lib/api/integrations.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

const PROVIDERS: Array<[string, string]> = [
  ['', 'All integrations'],
  ['GOOGLE_CALENDAR', 'Google Calendar'],
  ['WHATSAPP_CLOUD', 'WhatsApp Business'],
  ['SMTP', 'SMTP email'],
  ['MCP_CLIENT', 'MCP servers'],
  ['MCP_SERVER', 'Intellix.Bot MCP server'],
];
const KNOWN = new Set(['GOOGLE_CALENDAR', 'WHATSAPP_CLOUD', 'SMTP', 'MCP_CLIENT', 'MCP_SERVER']);

export default function IntegrationActivityPage() {
  const { activeWorkspaceId: ws } = useWorkspace();
  const [provider, setProvider] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paged<ActivityItem> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!ws) return;
    try {
      setData(await integrationsApi.activity(ws, { providerKey: provider || undefined, status: status || undefined, page }));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [ws, provider, status, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-medium tracking-tight text-foreground">Activity logs</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">Connections, tests, syncs, webhooks and tool runs. Secrets are never written here.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select aria-label="Integration" value={provider} onChange={(e) => { setPage(1); setProvider(e.target.value); }} className={cn(control, 'h-9 w-auto')}>
            {PROVIDERS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <select aria-label="Outcome" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }} className={cn(control, 'h-9 w-auto')}>
            <option value="">Any outcome</option>
            <option value="SUCCESS">Succeeded</option>
            <option value="FAILED">Failed</option>
            <option value="INFO">Information</option>
          </select>
        </div>
      </header>

      {error && <InlineNotice tone="error">{error}</InlineNotice>}
      {!data ? (
        !error && <Skeleton className="h-64 rounded-xl" />
      ) : data.items.length === 0 ? (
        <div className="rounded-xl border border-border px-6 py-12 text-center">
          <p className="text-sm text-foreground">No activity{provider || status ? ' for these filters' : ' yet'}</p>
          <p className="mt-1 text-[13px] text-muted-foreground">Everything that happens with a connection is recorded here.</p>
        </div>
      ) : (
        <ol className="divide-y divide-border rounded-xl border border-border bg-surface">
          {data.items.map((a) => (
            <li key={a.id} className="px-4 py-3">
              <div className="flex items-start gap-3">
                {KNOWN.has(a.providerKey) ? <BrandMark provider={a.providerKey as ProviderKey} size={28} /> : <span className="h-7 w-7" />}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-[13px] font-medium text-foreground">{ACTION_LABEL[a.action] || a.action.toLowerCase().replace(/_/g, ' ')}</span>
                    <span className={cn('text-xs', a.status === 'FAILED' ? 'text-destructive' : 'text-muted-foreground')}>
                      {a.status === 'FAILED' ? 'Failed' : a.status === 'INFO' ? 'Info' : 'Done'}
                    </span>
                  </div>
                  <p className="mt-0.5 break-words text-[13px] text-muted-foreground">{a.summary}</p>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {a.actorLabel || 'System'}
                    {a.durationMs !== null && <span className="font-mono"> · {a.durationMs} ms</span>}
                    {a.detail !== null && a.detail !== undefined && (
                      <button type="button" className="ml-2 underline" onClick={() => setOpenId(openId === a.id ? null : a.id)} aria-expanded={openId === a.id}>
                        {openId === a.id ? 'Hide details' : 'Details'}
                      </button>
                    )}
                  </div>
                  {openId === a.id && (
                    <pre className="mt-2 max-h-56 overflow-auto rounded-lg border border-border bg-background p-2 font-mono text-[11px] text-foreground">{JSON.stringify(a.detail, null, 2)}</pre>
                  )}
                </div>
                <time className="shrink-0 text-xs text-muted-foreground" dateTime={a.createdAt} title={new Date(a.createdAt).toLocaleString()}>
                  {when(a.createdAt)}
                </time>
              </div>
            </li>
          ))}
        </ol>
      )}

      {data && pages > 1 && (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span className="tabular-nums">
            Page {page} of {pages} · {data.total} entries
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
