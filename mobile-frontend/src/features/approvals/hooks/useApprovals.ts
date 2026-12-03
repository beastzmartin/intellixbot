import {useCallback, useEffect, useState, useSyncExternalStore} from 'react';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedPagedList, useScopedQuery} from '../../../api/scoped';
import {
  offlineSyncEngine,
  outboxQueue,
  readScopedCache,
  writeScopedCache,
  type OutboxMutation,
} from '../../../infrastructure/offline';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchApprovalDashboard, fetchApprovalDetails, fetchApprovalInbox} from '../api/approvalsApi';
import type {ApprovalDetails, ApprovalInboxItem, ApprovalTab} from '../types';

export function useApprovalOutbox(scope: ConfirmedScope | null): ReadonlyArray<OutboxMutation> {
  const [items, setItems] = useState<ReadonlyArray<OutboxMutation>>([]);

  useEffect(() => {
    void outboxQueue.ensureLoaded();
    return outboxQueue.subscribe(all => {
      if (scope == null) {
        setItems([]);
      } else {
        setItems(
          all.filter(
            m =>
              m.accountId === scope.accountId &&
              m.workspaceId === scope.workspaceId &&
              m.organizationId === scope.organizationId,
          ),
        );
      }
    });
  }, [scope]);

  return items;
}

export function useApprovalSyncStatus(): {syncing: boolean; lastRunAt: number | null} {
  const [state, setState] = useState<{syncing: boolean; lastRunAt: number | null}>({
    syncing: false,
    lastRunAt: null,
  });
  useEffect(() => offlineSyncEngine.subscribe(setState), []);
  return state;
}

export function useApprovalInbox(
  scope: ConfirmedScope,
  tab: ApprovalTab,
  search: string,
  priority?: string,
  sort?: string,
) {
  const canRead = useCapability('approvals.read', scope) === 'allowed';
  const [cachedItems, setCachedItems] = useState<ReadonlyArray<ApprovalInboxItem> | null>(null);

  const dashboard = useScopedQuery({
    scope,
    key: ['approvals', 'dashboard'],
    enabled: canRead,
    load: useCallback(signal => fetchApprovalDashboard(scope, signal), [scope]),
  });

  const list = useScopedPagedList<ApprovalInboxItem>({
    scope,
    key: ['approvals', 'inbox', tab, search.trim(), priority ?? '', sort ?? ''],
    enabled: canRead,
    pageSize: 25,
    loadPage: useCallback(
      async (pageIndex, signal) => {
        const res = await fetchApprovalInbox(
          scope,
          {tab, search: search.trim() || undefined, priority, sort, page: pageIndex + 1, limit: 25},
          signal,
        );
        if (res != null && res.ok) {
          if (pageIndex === 0) {
            void writeScopedCache(scope, `approvals:inbox:${tab}`, res.data.items);
          }
          return {ok: true, status: res.status, data: {items: res.data.items, total: res.data.meta.total}};
        }
        return res;
      },
      [scope, tab, search, priority, sort],
    ),
  });

  // Load offline fallback snapshot when offline
  useEffect(() => {
    if (list.status === 'offline' && list.items.length === 0) {
      void readScopedCache<ApprovalInboxItem[]>(scope, `approvals:inbox:${tab}`).then(env => {
        if (env != null) {
          setCachedItems(env.payload);
        }
      });
    } else if (list.status === 'ready') {
      setCachedItems(null);
    }
  }, [scope, tab, list.status, list.items.length]);

  const handleRealtime = useCallback(() => {
    invalidateScoped(['approvals'], scope);
    dashboard.refresh();
    list.refresh();
  }, [scope, dashboard, list]);

  useRealtimeEventSubscription(scope, ['approval.'], handleRealtime);

  return {
    canRead,
    dashboard,
    list,
    cachedItems,
  };
}

export function useApprovalDetail(scope: ConfirmedScope, approvalId: string) {
  const canRead = useCapability('approvals.read', scope) === 'allowed';
  const [cached, setCached] = useState<ApprovalDetails | null>(null);

  const query = useScopedQuery({
    scope,
    key: ['approval-detail', approvalId],
    enabled: canRead,
    load: useCallback(
      async signal => {
        const res = await fetchApprovalDetails(scope, approvalId, signal);
        if (res != null && res.ok) {
          void writeScopedCache(scope, `approval-detail:${approvalId}`, res.data);
        }
        return res;
      },
      [scope, approvalId],
    ),
  });

  useEffect(() => {
    if (query.status === 'offline' && query.data == null) {
      void readScopedCache<ApprovalDetails>(scope, `approval-detail:${approvalId}`).then(env => {
        if (env != null) {
          setCached(env.payload);
        }
      });
    } else if (query.status === 'ready') {
      setCached(null);
    }
  }, [scope, approvalId, query.status, query.data]);

  const handleRealtime = useCallback(
    (event: {resourceId?: string | undefined}) => {
      if (event.resourceId == null || event.resourceId === approvalId) {
        invalidateScoped(['approval-detail', approvalId], scope);
        query.refresh();
      }
    },
    [scope, approvalId, query],
  );

  useRealtimeEventSubscription(scope, ['approval.'], handleRealtime);

  const syncStore = useSyncExternalStore(
    cb => outboxQueue.subscribe(() => cb()),
    () => outboxQueue.getForScope(scope).find(m => m.kind === 'approval.decision' && m.payload.approvalId === approvalId) ?? null,
  );

  return {
    canRead,
    query,
    detail: query.data ?? cached,
    isFromCache: query.data == null && cached != null,
    queuedMutation: syncStore,
  };
}
