import {useCallback, useEffect, useState} from 'react';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedPagedList, useScopedQuery} from '../../../api/scoped';
import {readScopedCache, writeScopedCache} from '../../../infrastructure/offline';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchIdeaComments, fetchIdeaDetail, fetchIdeasList, fetchIdeasMeta} from '../api/ideasApi';
import {loadIdeaDrafts, type OfflineIdeaDraft} from '../services/ideaDraftStore';
import type {IdeaItem, IdeaScopeFilter, IdeaSpaceFilter} from '../types';

export function useIdeasInbox(
  scope: ConfirmedScope,
  space: IdeaSpaceFilter,
  scopeFilter: IdeaScopeFilter,
  search: string,
  sort: string,
) {
  const canRead = useCapability('ideas.read', scope) === 'allowed';
  const [cached, setCached] = useState<ReadonlyArray<IdeaItem> | null>(null);
  const [drafts, setDrafts] = useState<OfflineIdeaDraft[]>([]);

  const reloadDrafts = useCallback(() => {
    void loadIdeaDrafts(scope).then(setDrafts);
  }, [scope]);

  useEffect(() => {
    reloadDrafts();
  }, [reloadDrafts]);

  const meta = useScopedQuery({
    scope,
    key: ['ideas', 'meta'],
    enabled: canRead,
    load: useCallback(signal => fetchIdeasMeta(scope, signal), [scope]),
  });

  const list = useScopedPagedList<IdeaItem>({
    scope,
    key: ['ideas', 'list', space, scopeFilter, search.trim(), sort],
    enabled: canRead,
    pageSize: 24,
    loadPage: useCallback(
      async (pageIndex, signal) => {
        const res = await fetchIdeasList(
          scope,
          {
            space,
            scope: scopeFilter,
            search: search.trim() || undefined,
            sort,
            page: pageIndex + 1,
            limit: 24,
          },
          signal,
        );
        if (res != null && res.ok) {
          if (pageIndex === 0) {
            void writeScopedCache(scope, `ideas:list:${space}:${scopeFilter}`, res.data.items);
          }
          return {ok: true, status: res.status, data: {items: res.data.items, total: res.data.meta.total}};
        }
        return res;
      },
      [scope, space, scopeFilter, search, sort],
    ),
  });

  useEffect(() => {
    if (list.status === 'offline' && list.items.length === 0) {
      void readScopedCache<IdeaItem[]>(scope, `ideas:list:${space}:${scopeFilter}`).then(env => {
        if (env != null) {
          setCached(env.payload);
        }
      });
    } else if (list.status === 'ready') {
      setCached(null);
    }
  }, [scope, space, scopeFilter, list.status, list.items.length]);

  const onRealtime = useCallback(() => {
    invalidateScoped(['ideas'], scope);
    list.refresh();
  }, [scope, list]);

  useRealtimeEventSubscription(scope, ['idea.'], onRealtime);

  return {
    canRead,
    meta,
    list,
    cached,
    drafts,
    reloadDrafts,
  };
}

export function useIdeaDetail(scope: ConfirmedScope, ideaId: string) {
  const canRead = useCapability('ideas.read', scope) === 'allowed';
  const [cached, setCached] = useState<IdeaItem | null>(null);

  const query = useScopedQuery({
    scope,
    key: ['ideas', 'detail', ideaId],
    enabled: canRead,
    load: useCallback(
      async signal => {
        const res = await fetchIdeaDetail(scope, ideaId, signal);
        if (res != null && res.ok) {
          void writeScopedCache(scope, `ideas:detail:${ideaId}`, res.data);
        }
        return res;
      },
      [scope, ideaId],
    ),
  });

  const comments = useScopedQuery({
    scope,
    key: ['ideas', 'comments', ideaId],
    enabled: canRead,
    load: useCallback(signal => fetchIdeaComments(scope, ideaId, signal), [scope, ideaId]),
  });

  useEffect(() => {
    if (query.status === 'offline' && query.data == null) {
      void readScopedCache<IdeaItem>(scope, `ideas:detail:${ideaId}`).then(env => {
        if (env != null) {
          setCached(env.payload);
        }
      });
    } else if (query.status === 'ready') {
      setCached(null);
    }
  }, [scope, ideaId, query.status, query.data]);

  const onRealtime = useCallback(
    (event: {resourceId?: string | undefined}) => {
      if (event.resourceId == null || event.resourceId === ideaId) {
        invalidateScoped(['ideas', 'detail', ideaId], scope);
        invalidateScoped(['ideas', 'comments', ideaId], scope);
        query.refresh();
        comments.refresh();
      }
    },
    [scope, ideaId, query, comments],
  );

  useRealtimeEventSubscription(scope, ['idea.'], onRealtime);

  return {
    canRead,
    query,
    comments,
    idea: query.data ?? cached,
    isFromCache: query.data == null && cached != null,
  };
}
