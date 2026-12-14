import {useCallback, useEffect, useRef, useState} from 'react';

import {useCapability} from '../../../access/usePermission';
import {useScopedPagedList, useScopedQuery} from '../../../api/scoped';
import {readScopedCache, writeScopedCache} from '../../../infrastructure/offline';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchApprovalDashboard, fetchApprovalDetails, fetchApprovalInbox} from '../api/approvalsApi';
import {useApprovalsChanged} from '../bus';
import {fromDate, type InboxFilters} from '../logic';
import type {ApprovalDetails, ApprovalInboxItem, ApprovalTab} from '../types';

const EVENTS = ['approval.'];
const PAGE = 25;

/** Server counts and view permissions; also drives the tab badge. */
export function useApprovalDashboard(scope: ConfirmedScope) {
  const enabled = useCapability('approvals.read', scope) === 'allowed';
  const query = useScopedQuery({
    scope,
    key: ['approvals', 'dashboard'],
    enabled,
    load: useCallback(signal => fetchApprovalDashboard(scope, signal), [scope]),
  });
  const {refresh} = query;
  useApprovalsChanged(refresh);
  useRealtimeEventSubscription(scope, EVENTS, refresh);
  return query;
}

export function useApprovalInbox(scope: ConfirmedScope, view: string, search: string, filters: InboxFilters) {
  const canRead = useCapability('approvals.read', scope) === 'allowed';
  const [cached, setCached] = useState<ReadonlyArray<ApprovalInboxItem> | null>(null);
  const dashboard = useApprovalDashboard(scope);
  const term = search.trim();
  const filterKey = JSON.stringify([filters.priority, filters.status, filters.projectId, filters.employeeId, filters.within, filters.sort]);
  const plain = term === '' && filterKey === JSON.stringify(['', '', '', '', '', '']);

  const list = useScopedPagedList<ApprovalInboxItem>({
    scope,
    key: ['approvals', 'inbox', view, term, filterKey],
    enabled: canRead,
    pageSize: PAGE,
    loadPage: async (pageIndex, signal) => {
      const res = await fetchApprovalInbox(
        scope,
        {
          tab: view as ApprovalTab,
          search: term || undefined,
          priority: filters.priority || undefined,
          status: filters.status || undefined,
          projectId: filters.projectId || undefined,
          employeeId: filters.employeeId || undefined,
          from: fromDate(filters.within),
          sort: filters.sort || undefined,
          page: pageIndex + 1,
          limit: PAGE,
        },
        signal,
      );
      if (res != null && res.ok) {
        if (pageIndex === 0 && plain) {
          void writeScopedCache(scope, `approvals:inbox:${view}`, res.data.items);
        }
        return {ok: true, status: res.status, data: {items: res.data.items, total: res.data.meta.total}};
      }
      return res;
    },
  });

  // Read-only snapshot for a cold start without a connection.
  useEffect(() => {
    setCached(null);
    if (list.status !== 'offline' || !plain) {
      return;
    }
    let live = true;
    void readScopedCache<ApprovalInboxItem[]>(scope, `approvals:inbox:${view}`).then(env => {
      if (live && env != null) {
        setCached(env.payload);
      }
    });
    return () => {
      live = false;
    };
  }, [scope, view, list.status, plain]);

  const {refresh} = list;
  useApprovalsChanged(refresh);
  useRealtimeEventSubscription(scope, EVENTS, refresh);

  return {canRead, dashboard, list, cached};
}

export function useApprovalDetail(scope: ConfirmedScope, approvalId: string, enabled = true) {
  const canRead = useCapability('approvals.read', scope) === 'allowed' && enabled;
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
    if (!canRead || query.status !== 'offline' || query.data != null) {
      if (query.status === 'denied' || !canRead) {
        setCached(null);
      }
      return;
    }
    let live = true;
    void readScopedCache<ApprovalDetails>(scope, `approval-detail:${approvalId}`).then(env => {
      if (live && env != null) {
        setCached(env.payload);
      }
    });
    return () => {
      live = false;
    };
  }, [scope, approvalId, canRead, query.status, query.data]);

  const {refresh} = query;
  useApprovalsChanged(refresh);
  const onEvent = useCallback(
    (event: {resourceId?: string | undefined}) => {
      if (event.resourceId == null || event.resourceId === approvalId) {
        refresh();
      }
    },
    [approvalId, refresh],
  );
  useRealtimeEventSubscription(scope, EVENTS, onEvent);

  // A failed reload must not blank the screen (and drop a half-written reason).
  // Lost access is different: then nothing stays.
  const last = useRef<ApprovalDetails | null>(null);
  if (query.data != null) {
    last.current = query.data;
  } else if (query.status === 'denied') {
    last.current = null;
  }

  return {
    canRead,
    query,
    detail: canRead && query.status !== 'denied' ? query.data ?? last.current ?? cached : null,
    isFromCache: canRead && query.status !== 'denied' && query.data == null && last.current == null && cached != null,
  };
}
