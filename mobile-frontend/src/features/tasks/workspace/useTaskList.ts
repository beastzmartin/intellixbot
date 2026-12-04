/**
 * One paged task query plus its live status counts. Re-reads when the screen
 * regains focus and when the server reports a task change in this workspace.
 */

import {useFocusEffect} from '@react-navigation/native';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';

import {useScopedPagedList} from '../../../api/scoped';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {ConfirmedScope} from '../../workspaces/types';
import type {TaskRow} from '../api/schemas';

import {queryTaskPage} from './api';
import {PAGE_SIZE, type TaskQueryBody} from './logic';

const EVENT_PREFIXES = ['task.'];
const EVENT_DEBOUNCE_MS = 800;

export function useTaskList(scope: ConfirmedScope, body: TaskQueryBody, enabled: boolean) {
  const [counts, setCounts] = useState<{key: string; value: Record<string, number>} | null>(null);
  const queryKey = JSON.stringify({...body, offset: 0});
  const keyRef = useRef(queryKey);
  keyRef.current = queryKey;

  const list = useScopedPagedList<TaskRow>({
    scope,
    key: ['tasks-query', queryKey],
    enabled,
    pageSize: PAGE_SIZE,
    loadPage: async pageIndex => {
      const requested = keyRef.current;
      const res = await queryTaskPage(scope, {...body, limit: PAGE_SIZE, offset: pageIndex * PAGE_SIZE});
      if (res == null || !res.ok) {
        return res;
      }
      const value = res.data.meta.statusCounts;
      if (value != null && requested === keyRef.current) {
        setCounts({key: requested, value});
      }
      return {...res, data: {items: res.data.data, total: res.data.meta.total}};
    },
  });

  const refreshRef = useRef(list.refresh);
  refreshRef.current = list.refresh;
  const refresh = useCallback(() => refreshRef.current(), []);

  const focusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedOnce.current) {
        refresh();
      }
      focusedOnce.current = true;
    }, [refresh]),
  );

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current != null) {
        clearTimeout(timer.current);
      }
    },
    [],
  );
  const onEvent = useCallback(() => {
    if (timer.current != null) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(refresh, EVENT_DEBOUNCE_MS);
  }, [refresh]);
  useRealtimeEventSubscription(scope, EVENT_PREFIXES, onEvent);

  // A page request can repeat a row when the data shifted between pages.
  const items = useMemo(() => [...new Map(list.items.map(t => [t.id, t])).values()], [list.items]);

  return {...list, items, refresh, counts: counts?.key === queryKey ? counts.value : undefined};
}
