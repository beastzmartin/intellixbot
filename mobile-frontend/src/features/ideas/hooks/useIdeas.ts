import {useCallback, useEffect, useState} from 'react';

import {useCapability} from '../../../access/usePermission';
import {useScopedPagedList, useScopedQuery} from '../../../api/scoped';
import {readScopedCache, writeScopedCache} from '../../../infrastructure/offline';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchIdeaComments, fetchIdeaDetail, fetchIdeasList, fetchIdeasMeta} from '../api/ideasApi';
import {useIdeasChanged} from '../bus';
import {ideaFilterCount, ideaQuery, type IdeaFilters} from '../logic';
import {loadIdeaDrafts, type OfflineIdeaDraft} from '../services/ideaDraftStore';
import type {IdeaItem} from '../types';

const EVENTS = ['idea.'];

export function useIdeasInbox(scope: ConfirmedScope, view: string, search: string, filters: IdeaFilters) {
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

  const term = search.trim();
  const query = ideaQuery(view, filters);
  const key = JSON.stringify(query);
  const plain = term === '' && ideaFilterCount(filters) === 0;

  const list = useScopedPagedList<IdeaItem>({
    scope,
    key: ['ideas', 'list', term, key],
    enabled: canRead,
    pageSize: 24,
    loadPage: async (pageIndex, signal) => {
      const res = await fetchIdeasList(scope, {...query, search: term || undefined, page: pageIndex + 1, limit: 24}, signal);
      if (res != null && res.ok) {
        if (pageIndex === 0 && plain) {
          void writeScopedCache(scope, `ideas:list:${view}`, res.data.items);
        }
        return {ok: true, status: res.status, data: {items: res.data.items, total: res.data.meta.total}};
      }
      return res;
    },
  });

  useEffect(() => {
    setCached(null);
    if (list.status !== 'offline' || !plain) {
      return;
    }
    let live = true;
    void readScopedCache<IdeaItem[]>(scope, `ideas:list:${view}`).then(env => {
      if (live && env != null) {
        setCached(env.payload);
      }
    });
    return () => {
      live = false;
    };
  }, [scope, view, list.status, plain]);

  const {refresh} = list;
  useIdeasChanged(refresh);
  useRealtimeEventSubscription(scope, EVENTS, refresh);

  return {canRead, meta, list, cached, drafts, reloadDrafts};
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

  const refreshDetail = query.refresh;
  const refreshComments = comments.refresh;
  const onRealtime = useCallback(
    (event: {resourceId?: string | undefined}) => {
      if (event.resourceId == null || event.resourceId === ideaId) {
        refreshDetail();
        refreshComments();
      }
    },
    [ideaId, refreshDetail, refreshComments],
  );

  useRealtimeEventSubscription(scope, EVENTS, onRealtime);

  return {
    canRead,
    query,
    comments,
    idea: query.data ?? cached,
    isFromCache: query.data == null && cached != null,
  };
}
