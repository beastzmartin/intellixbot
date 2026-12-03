import {useCallback, useEffect, useState} from 'react';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {readScopedCache, writeScopedCache} from '../../../infrastructure/offline';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  fetchAutomationDetail,
  fetchAutomationExecutions,
  fetchAutomations,
} from '../api/automationsApi';
import type {AutomationDetail, AutomationExecution, AutomationListItem} from '../types';

export function useAutomationsList(scope: ConfirmedScope, statusFilter?: string) {
  const canRead = useCapability('automations.read', scope) === 'allowed';
  const [cached, setCached] = useState<AutomationListItem[] | null>(null);

  const query = useScopedQuery({
    scope,
    key: ['automations', 'list', statusFilter ?? 'ALL'],
    enabled: canRead,
    load: useCallback(
      async signal => {
        const res = await fetchAutomations(scope, statusFilter, signal);
        if (res != null && res.ok) {
          void writeScopedCache(scope, `automations:list:${statusFilter ?? 'ALL'}`, res.data);
        }
        return res;
      },
      [scope, statusFilter],
    ),
  });

  useEffect(() => {
    if (query.status === 'offline' && query.data == null) {
      void readScopedCache<AutomationListItem[]>(
        scope,
        `automations:list:${statusFilter ?? 'ALL'}`,
      ).then(env => {
        if (env != null) {
          setCached(env.payload);
        }
      });
    } else if (query.status === 'ready') {
      setCached(null);
    }
  }, [scope, statusFilter, query.status, query.data]);

  const onRealtime = useCallback(() => {
    invalidateScoped(['automations'], scope);
    query.refresh();
  }, [scope, query]);

  useRealtimeEventSubscription(scope, ['automation.'], onRealtime);

  return {
    canRead,
    query,
    items: query.data ?? cached ?? [],
    isFromCache: query.data == null && cached != null,
  };
}

export function useAutomationDetail(scope: ConfirmedScope, automationId: string) {
  const canRead = useCapability('automations.read', scope) === 'allowed';
  const [cached, setCached] = useState<AutomationDetail | null>(null);

  const query = useScopedQuery({
    scope,
    key: ['automations', 'detail', automationId],
    enabled: canRead,
    load: useCallback(
      async signal => {
        const res = await fetchAutomationDetail(scope, automationId, signal);
        if (res != null && res.ok) {
          void writeScopedCache(scope, `automations:detail:${automationId}`, res.data);
        }
        return res;
      },
      [scope, automationId],
    ),
  });

  useEffect(() => {
    if (query.status === 'offline' && query.data == null) {
      void readScopedCache<AutomationDetail>(scope, `automations:detail:${automationId}`).then(env => {
        if (env != null) {
          setCached(env.payload);
        }
      });
    } else if (query.status === 'ready') {
      setCached(null);
    }
  }, [scope, automationId, query.status, query.data]);

  return {
    canRead,
    query,
    detail: query.data ?? cached,
    isFromCache: query.data == null && cached != null,
  };
}

export function useAutomationExecutions(scope: ConfirmedScope, automationId: string) {
  const canRead = useCapability('automations.read', scope) === 'allowed';
  const [cached, setCached] = useState<AutomationExecution[] | null>(null);

  const query = useScopedQuery({
    scope,
    key: ['automations', 'executions', automationId],
    enabled: canRead,
    load: useCallback(
      async signal => {
        const res = await fetchAutomationExecutions(scope, automationId, signal);
        if (res != null && res.ok) {
          void writeScopedCache(scope, `automations:executions:${automationId}`, res.data);
        }
        return res;
      },
      [scope, automationId],
    ),
  });

  useEffect(() => {
    if (query.status === 'offline' && query.data == null) {
      void readScopedCache<AutomationExecution[]>(
        scope,
        `automations:executions:${automationId}`,
      ).then(env => {
        if (env != null) {
          setCached(env.payload);
        }
      });
    } else if (query.status === 'ready') {
      setCached(null);
    }
  }, [scope, automationId, query.status, query.data]);

  return {
    canRead,
    query,
    executions: query.data ?? cached ?? [],
    isFromCache: query.data == null && cached != null,
  };
}
