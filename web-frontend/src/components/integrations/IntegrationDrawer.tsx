'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { Drawer } from '@/components/admin/kit';
import { Button } from '@/components/ui/Button';
import { integrationsApi, type CatalogItem, type Connection, type ProviderKey } from '@/lib/api/integrations.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { CalendarPanel } from './CalendarPanel';
import { IntellixMcpServerPanel, McpServerPanel } from './McpPanels';
import { SmtpPanel, WhatsAppPanel } from './MessagingPanels';
import { BrandMark, InlineNotice, StatusLamp, errorText, whenLower } from './kit';

/** Catalog and connections for the active workspace, shared by every hub page. */
export function useHub() {
  const { activeWorkspaceId } = useWorkspace();
  const [catalog, setCatalog] = useState<CatalogItem[] | null>(null);
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      const [c, l] = await Promise.all([integrationsApi.catalog(activeWorkspaceId), integrationsApi.connections(activeWorkspaceId)]);
      setCatalog(c);
      setConnections(l);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);
  useEffect(() => {
    setCatalog(null);
    setConnections(null);
    void reload();
  }, [reload]);
  return { ws: activeWorkspaceId, catalog, connections, error, loading, reload };
}

export interface DrawerTarget {
  provider: ProviderKey;
  connectionId?: string | null;
}

function McpServerList({ ws, connections, onOpen, canAdd }: { ws: string; connections: Connection[]; onOpen: (id: string | null) => void; canAdd: boolean }) {
  return (
    <div className="space-y-4">
      {connections.length === 0 ? (
        <InlineNotice>No MCP servers connected yet. Add one by its URL; every tool it offers starts switched off until you turn it on.</InlineNotice>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {connections.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onOpen(c.id)} className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors hover:bg-surface-hover">
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium text-foreground">{c.name}</div>
                  <div className="truncate font-mono text-xs text-muted-foreground">{c.config.url}</div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <StatusLamp health={c.health} />
                  <ChevronRight className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <Button variant="outline" onClick={() => onOpen(null)} disabled={!ws}>
          <Plus className="h-4 w-4" strokeWidth={1.5} />
          Add MCP server
        </Button>
      )}
    </div>
  );
}

export function IntegrationDrawer({
  target,
  catalog,
  connections,
  onClose,
  onChanged,
}: {
  target: DrawerTarget;
  catalog: CatalogItem[];
  connections: Connection[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const { activeWorkspaceId: ws } = useWorkspace();
  const def = catalog.find((c) => c.key === target.provider);
  const [mcpId, setMcpId] = useState<string | null | undefined>(target.provider === 'MCP_CLIENT' ? target.connectionId || undefined : undefined);
  const [local, setLocal] = useState<Connection | null>(null);
  if (!def || !ws) return null;

  const existing =
    local ||
    (target.provider === 'MCP_CLIENT'
      ? connections.find((c) => c.id === mcpId) || null
      : connections.find((c) => c.providerKey === target.provider && (target.connectionId ? c.id === target.connectionId : true)) || null);
  const changed = (c?: Connection) => {
    if (c) setLocal(c);
    onChanged();
  };
  const removed = () => {
    setLocal(null);
    onChanged();
    if (target.provider === 'MCP_CLIENT') setMcpId(undefined);
    else onClose();
  };

  const subtitle = (
    <>
      <span>{def.vendor}</span>
      {existing && <StatusLamp health={existing.health} />}
      {existing?.lastCheckedAt && <span>Checked {whenLower(existing.lastCheckedAt)}</span>}
    </>
  );

  let body: React.ReactNode;
  if (!def.availability.available) {
    body = <InlineNotice tone="warning">{def.availability.reason}</InlineNotice>;
  } else if (!def.canConfigure && def.scope === 'WORKSPACE' && target.provider !== 'MCP_SERVER') {
    body = <InlineNotice>Only people who manage integrations can change this. Ask a workspace owner or administrator.</InlineNotice>;
  } else if (target.provider === 'GOOGLE_CALENDAR') {
    body = <CalendarPanel onChanged={onChanged} />;
  } else if (target.provider === 'SMTP') {
    body = <SmtpPanel ws={ws} conn={existing} onChanged={changed} onRemoved={removed} />;
  } else if (target.provider === 'WHATSAPP_CLOUD') {
    body = <WhatsAppPanel ws={ws} conn={existing} onChanged={changed} onRemoved={removed} />;
  } else if (target.provider === 'MCP_SERVER') {
    body = <IntellixMcpServerPanel ws={ws} canManage={def.canConfigure} />;
  } else if (mcpId === undefined) {
    body = <McpServerList ws={ws} connections={connections.filter((c) => c.providerKey === 'MCP_CLIENT')} onOpen={(id) => { setLocal(null); setMcpId(id); }} canAdd={def.canConfigure} />;
  } else {
    body = (
      <div className="space-y-4">
        <button type="button" onClick={() => { setLocal(null); setMcpId(undefined); }} className="text-xs text-muted-foreground hover:text-foreground">
          All MCP servers
        </button>
        <McpServerPanel key={mcpId || 'new'} ws={ws} conn={existing} canManage={def.canConfigure} onChanged={(c) => { if (c) setMcpId(c.id); changed(c); }} onRemoved={removed} />
      </div>
    );
  }

  return (
    <Drawer
      title={target.provider === 'MCP_CLIENT' && existing ? existing.name : def.name}
      subtitle={subtitle}
      onClose={onClose}
    >
      <div className="flex items-start gap-3">
        <BrandMark provider={def.key} size={40} />
        <p className="text-[13px] text-muted-foreground">{def.summary}</p>
      </div>
      {existing?.lastError && existing.health !== 'HEALTHY' && target.provider !== 'GOOGLE_CALENDAR' && <InlineNotice tone="error">{existing.lastError}</InlineNotice>}
      {body}
    </Drawer>
  );
}
