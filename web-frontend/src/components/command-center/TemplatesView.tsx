'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { WhatsAppPanel } from '@/components/integrations/MessagingPanels';
import { WorkspaceNotificationSettings } from '@/components/settings/WorkspaceNotificationSettings';
import { integrationsApi, type Connection } from '@/lib/api/integrations.api';
import type { Overview } from '@/lib/api/command-center.api';
import { Empty, ErrorState, LoadingBlock, Panel, errorMessage } from './primitives';

/**
 * Template Studio: the workspace's email / in-app / push templates (shared editor) and, when the workspace has its own
 * WhatsApp number, which approved Meta template each registered notification uses. Previews are labelled previews;
 * nothing here is shown as a delivered message.
 */
export function TemplatesView({ ws, overview }: { ws: string; overview: Overview }) {
  const [conn, setConn] = useState<Connection | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!overview.access.integrations) {
      setConn(null);
      return;
    }
    try {
      const all = await integrationsApi.connections(ws);
      setConn(all.find((c) => c.providerKey === 'WHATSAPP_CLOUD' && c.status !== 'DISCONNECTED') || null);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [ws, overview.access.integrations]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      {overview.access.notifications && (
        <Panel title="Email, in-app and push templates" hint="Workspace versions of the notification text. Variables in double braces are filled when the notification is sent.">
          <WorkspaceNotificationSettings workspaceId={ws} tabs={['templates']} initialTab="templates" />
        </Panel>
      )}
      <Panel
        title="WhatsApp templates on your number"
        hint="WhatsApp only sends templates Meta approved. Pick one per notification; each mapping is checked for approval, language and the number of values when you save."
      >
        {error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : conn === undefined ? (
          <LoadingBlock rows={3} />
        ) : !overview.access.integrations ? (
          <p className="text-xs text-muted-foreground">Viewing WhatsApp mappings needs integration rights.</p>
        ) : !conn ? (
          <Empty title="No WhatsApp number connected" detail="Official WhatsApp messages use Intellix.Bot's approved templates. Connect your own number under Messaging Channels to send with your templates." />
        ) : overview.access.integrationsManage ? (
          <WhatsAppPanel ws={ws} conn={conn} initialTab="templates" onChanged={() => void load()} onRemoved={() => void load()} />
        ) : (
          <p className="text-xs text-muted-foreground">Changing mappings needs integration management rights.</p>
        )}
      </Panel>
    </div>
  );
}
