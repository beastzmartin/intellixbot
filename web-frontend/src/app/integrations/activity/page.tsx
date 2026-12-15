'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ACTION_LABEL, BrandMark, InlineNotice, control, errorText, when } from '@/components/integrations/kit';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { integrationsApi, type ActivityItem, type Paged, type ProviderKey } from '@/lib/api/integrations.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import { ChevronDown, CircleCheck, CircleX, History, Info, ScrollText } from 'lucide-react';
import { EmptyState, PageHero, PremiumPage, SegmentedTabs, premiumCard } from '@/components/premium/kit';

const OUTCOMES: Array<{ id: string; label: string }> = [
  { id: '', label: 'Any outcome' },
  { id: 'SUCCESS', label: 'Succeeded' },
  { id: 'FAILED', label: 'Failed' },
  { id: 'INFO', label: 'Information' },
];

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
    <PremiumPage width="max-w-5xl">
      <PageHero
        icon={ScrollText}
        tone="info"
        crumbs={[{ label: 'Integrations', href: '/integrations' }, { label: 'Activity logs' }]}
        title="Activity logs"
        description="Connections, tests, syncs, webhooks and tool runs. Secrets are never written here."
        meta={
          data ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
              <History className="h-3 w-3" strokeWidth={1.75} aria-hidden />
              {data.total} {data.total === 1 ? 'entry' : 'entries'}
            </span>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          label="Outcome"
          value={status}
          onChange={(v) => {
            setPage(1);
            setStatus(v);
          }}
          items={OUTCOMES}
        />
        <select aria-label="Integration" value={provider} onChange={(e) => { setPage(1); setProvider(e.target.value); }} className={cn(control, 'h-10 w-full bg-surface sm:w-56')}>
          {PROVIDERS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>

      {error && <InlineNotice tone="error">{error}</InlineNotice>}
      {!data ? (
        !error && <Skeleton className="h-64 rounded-2xl" />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={ScrollText}
          tone="info"
          title={`No activity${provider || status ? ' for these filters' : ' yet'}`}
          description="Everything that happens with a connection is recorded here."
          action={
            provider || status ? (
              <Button variant="outline" onClick={() => { setPage(1); setProvider(''); setStatus(''); }}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ol className={cn(premiumCard, 'divide-y divide-border/60 overflow-hidden')}>
          {data.items.map((a) => {
            const failed = a.status === 'FAILED';
            const info = a.status === 'INFO';
            const OutcomeIcon = failed ? CircleX : info ? Info : CircleCheck;
            return (
              <li key={a.id} className="px-5 py-3.5 transition-colors hover:bg-muted/30">
                <div className="flex items-start gap-3.5">
                  <span className="relative shrink-0">
                    {KNOWN.has(a.providerKey) ? <BrandMark provider={a.providerKey as ProviderKey} size={34} /> : <span className="block h-[34px] w-[34px] rounded-[10px] bg-muted" />}
                    <span
                      aria-hidden
                      className={cn(
                        'absolute -bottom-1 -right-1 inline-flex h-4 w-4 items-center justify-center rounded-full ring-2 ring-surface',
                        failed ? 'bg-destructive text-white' : info ? 'bg-info text-white' : 'bg-success text-white',
                      )}
                    >
                      <OutcomeIcon className="h-2.5 w-2.5" strokeWidth={2.5} />
                    </span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-[13px] font-semibold text-foreground">{ACTION_LABEL[a.action] || a.action.toLowerCase().replace(/_/g, ' ')}</span>
                      <span
                        className={cn(
                          'rounded-full px-2 py-px text-[11px] font-medium ring-1 ring-inset',
                          failed ? 'bg-destructive/10 text-destructive-ink ring-destructive/15' : info ? 'bg-info/10 text-info-ink ring-info/15' : 'bg-success/10 text-success-ink ring-success/15',
                        )}
                      >
                        {failed ? 'Failed' : info ? 'Info' : 'Done'}
                      </span>
                    </div>
                    <p className="mt-0.5 break-words text-[13px] text-muted-foreground">{a.summary}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <span>{a.actorLabel || 'System'}</span>
                      {a.durationMs !== null && <span className="rounded-md bg-muted px-1.5 font-mono tabular-nums">{a.durationMs} ms</span>}
                      {a.detail !== null && a.detail !== undefined && (
                        <button type="button" className="inline-flex items-center gap-0.5 font-medium text-primary-ink hover:underline" onClick={() => setOpenId(openId === a.id ? null : a.id)} aria-expanded={openId === a.id}>
                          {openId === a.id ? 'Hide details' : 'Details'}
                          <ChevronDown className={cn('h-3 w-3 transition-transform', openId === a.id && 'rotate-180')} strokeWidth={1.75} aria-hidden />
                        </button>
                      )}
                    </div>
                    {openId === a.id && (
                      <pre className="mt-2 max-h-56 overflow-auto rounded-xl border border-border/70 bg-muted/40 p-3 font-mono text-[11px] text-foreground">{JSON.stringify(a.detail, null, 2)}</pre>
                    )}
                  </div>
                  <time className="shrink-0 text-xs tabular-nums text-muted-foreground" dateTime={a.createdAt} title={new Date(a.createdAt).toLocaleString()}>
                    {when(a.createdAt)}
                  </time>
                </div>
              </li>
            );
          })}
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
    </PremiumPage>
  );
}
