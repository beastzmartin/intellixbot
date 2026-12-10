import {useCallback, useEffect, useState} from 'react';

import {getPersistentStorage} from '../../infrastructure/offline/storageAdapter';
import type {ConfirmedScope} from '../workspaces/types';

export type HomeSectionId = 'glance' | 'attendance' | 'needs_you' | 'insights';

export interface HomeSectionMeta {
  readonly id: HomeSectionId;
  readonly label: string;
  readonly description: string;
}

export const DEFAULT_HOME_SECTIONS: ReadonlyArray<HomeSectionMeta> = [
  {id: 'glance', label: 'Today at a glance', description: 'My tasks, completion rate and today’s tracking'},
  {id: 'attendance', label: 'Today’s attendance', description: 'Live shift status, timer and quick check-in'},
  {id: 'needs_you', label: 'Needs you & Quick access', description: 'Urgent approvals, announcements and module shortcuts'},
  {id: 'insights', label: 'More dashboard insights', description: 'Upcoming deadlines, workload, team attendance and activity'},
];

export interface HomeDashboardPrefs {
  readonly order: ReadonlyArray<HomeSectionId>;
  readonly hidden: ReadonlyArray<HomeSectionId>;
  readonly defaultInsightsExpanded: boolean;
}

export const DEFAULT_DASHBOARD_PREFS: HomeDashboardPrefs = {
  order: ['glance', 'attendance', 'needs_you', 'insights'],
  hidden: [],
  defaultInsightsExpanded: false,
};

function storageKey(scope: ConfirmedScope): string {
  return `atmp.home.dashboard-prefs.v1:${scope.accountId}:${scope.workspaceId}`;
}

export function normalizeDashboardPrefs(raw: unknown): HomeDashboardPrefs {
  if (typeof raw !== 'object' || raw === null) {
    return DEFAULT_DASHBOARD_PREFS;
  }
  const obj = raw as Record<string, unknown>;
  const validIds = new Set<HomeSectionId>(DEFAULT_DASHBOARD_PREFS.order);
  const rawOrder = Array.isArray(obj.order) ? obj.order.filter((id): id is HomeSectionId => typeof id === 'string' && validIds.has(id as HomeSectionId)) : [];
  const order: HomeSectionId[] = [];
  for (const id of rawOrder) {
    if (!order.includes(id)) {
      order.push(id);
    }
  }
  for (const id of DEFAULT_DASHBOARD_PREFS.order) {
    if (!order.includes(id)) {
      order.push(id);
    }
  }
  const rawHidden = Array.isArray(obj.hidden) ? obj.hidden.filter((id): id is HomeSectionId => typeof id === 'string' && validIds.has(id as HomeSectionId)) : [];
  const hidden = Array.from(new Set(rawHidden));
  return {
    order,
    hidden,
    defaultInsightsExpanded: obj.defaultInsightsExpanded === true,
  };
}

export function reorderHomeSection(
  order: ReadonlyArray<HomeSectionId>,
  id: HomeSectionId,
  delta: -1 | 1,
): HomeSectionId[] {
  const idx = order.indexOf(id);
  if (idx < 0) {
    return [...order];
  }
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= order.length) {
    return [...order];
  }
  const copy = [...order];
  const [moved] = copy.splice(idx, 1);
  if (moved != null) {
    copy.splice(nextIdx, 0, moved);
  }
  return copy;
}

export function useDashboardPrefs(scope: ConfirmedScope): {
  prefs: HomeDashboardPrefs;
  toggleVisible: (id: HomeSectionId) => void;
  moveSection: (id: HomeSectionId, delta: -1 | 1) => void;
  setDefaultInsightsExpanded: (expanded: boolean) => void;
  resetPrefs: () => void;
} {
  const [prefs, setPrefs] = useState<HomeDashboardPrefs>(DEFAULT_DASHBOARD_PREFS);
  const key = storageKey(scope);

  useEffect(() => {
    let cancelled = false;
    void getPersistentStorage()
      .getItem(key)
      .then(raw => {
        if (cancelled || raw == null) {
          return;
        }
        try {
          setPrefs(normalizeDashboardPrefs(JSON.parse(raw) as unknown));
        } catch {
          setPrefs(DEFAULT_DASHBOARD_PREFS);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [key]);

  const persist = useCallback(
    (updater: (prev: HomeDashboardPrefs) => HomeDashboardPrefs) => {
      setPrefs(prev => {
        const next = updater(prev);
        void getPersistentStorage().setItem(key, JSON.stringify(next)).catch(() => undefined);
        return next;
      });
    },
    [key],
  );

  const toggleVisible = useCallback(
    (id: HomeSectionId) => {
      persist(prev => ({
        ...prev,
        hidden: prev.hidden.includes(id) ? prev.hidden.filter(x => x !== id) : [...prev.hidden, id],
      }));
    },
    [persist],
  );

  const moveSection = useCallback(
    (id: HomeSectionId, delta: -1 | 1) => {
      persist(prev => ({
        ...prev,
        order: reorderHomeSection(prev.order, id, delta),
      }));
    },
    [persist],
  );

  const setDefaultInsightsExpanded = useCallback(
    (expanded: boolean) => {
      persist(prev => ({...prev, defaultInsightsExpanded: expanded}));
    },
    [persist],
  );

  const resetPrefs = useCallback(() => {
    setPrefs(DEFAULT_DASHBOARD_PREFS);
    void getPersistentStorage().removeItem(key).catch(() => undefined);
  }, [key]);

  return {prefs, toggleVisible, moveSection, setDefaultInsightsExpanded, resetPrefs};
}
