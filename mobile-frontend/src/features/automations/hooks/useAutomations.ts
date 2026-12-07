import {useCallback, useEffect, useState} from 'react';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {readScopedCache, writeScopedCache} from '../../../infrastructure/offline';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  fetchAutomationDefinition,
  fetchAutomationDetail,
  fetchAutomationExecutions,
  fetchAutomationModuleMatrix,
  fetchAutomations,
  fetchAutomationHistory,
  fetchStudioDashboard,
  fetchAutomationRun,
  fetchAutomationStepDeliveries,
} from '../api/automationsApi';
import type {AutomationDetail, AutomationExecution, AutomationListItem} from '../types';
import {isMessageStep, type StepDeliveries} from '../types/governance';
import type {AutomationRuleDefinitionView} from '../types/studioDefinition';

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
  const [cachedDefinition, setCachedDefinition] = useState<AutomationRuleDefinitionView | null>(null);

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

  const definitionQuery = useScopedQuery({
    scope,
    key: ['automations', 'definition', automationId],
    enabled: canRead,
    load: useCallback(
      async signal => {
        const res = await fetchAutomationDefinition(scope, automationId, signal);
        if (res != null && res.ok) {
          void writeScopedCache(scope, `automations:definition:${automationId}`, res.data);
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

  useEffect(() => {
    if (definitionQuery.status === 'offline' && definitionQuery.data == null) {
      void readScopedCache<AutomationRuleDefinitionView>(
        scope,
        `automations:definition:${automationId}`,
      ).then(env => {
        if (env != null) {
          setCachedDefinition(env.payload);
        }
      });
    } else if (definitionQuery.status === 'ready') {
      setCachedDefinition(null);
    }
  }, [scope, automationId, definitionQuery.status, definitionQuery.data]);

  return {
    canRead,
    query,
    definitionView: definitionQuery.data ?? cachedDefinition,
    refreshAll: useCallback(() => {
      query.refresh();
      definitionQuery.refresh();
    }, [query, definitionQuery]),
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

/** Module capability matrix (read-only, server-decided). Hidden when the person cannot read automations. */
export function useAutomationModuleMatrix(scope: ConfirmedScope) {
  const canRead = useCapability('automations.read', scope) === 'allowed';
  const query = useScopedQuery({
    scope,
    key: ['automations', 'module-matrix'],
    enabled: canRead,
    load: useCallback(signal => fetchAutomationModuleMatrix(scope, signal), [scope]),
  });
  return {canRead, query, matrix: query.data ?? null};
}

/** Recent Automation Studio runs (Part 7 history): who it ran as, status, duration; money only for billing access. */
export function useAutomationHistory(scope: ConfirmedScope) {
  const canRead = useCapability('automations.read', scope) === 'allowed';
  const query = useScopedQuery({
    scope,
    key: ['automations', 'history'],
    enabled: canRead,
    load: useCallback(signal => fetchAutomationHistory(scope, {limit: 10}, signal), [scope]),
  });
  return {canRead, query, page: query.data ?? null};
}

/** One run and, for each "Send a message" step, every recipient's delivery state (Part 6). */
export function useAutomationRun(scope: ConfirmedScope, runId: string | null) {
  const query = useScopedQuery({
    scope,
    key: ['automations', 'run', runId ?? ''],
    enabled: Boolean(runId),
    load: useCallback(
      signal => (runId ? fetchAutomationRun(scope, runId, signal) : Promise.resolve(null)),
      [scope, runId],
    ),
  });
  const [deliveries, setDeliveries] = useState<Record<string, StepDeliveries>>({});
  const run = query.data ?? null;
  useEffect(() => {
    if (!run || !runId) {
      return;
    }
    const ctrl = new AbortController();
    const steps = run.steps.filter(isMessageStep);
    void Promise.all(
      steps.map(async s => [s.id, await fetchAutomationStepDeliveries(scope, runId, s.id, ctrl.signal)] as const),
    ).then(rows => {
      if (ctrl.signal.aborted) {
        return;
      }
      const out: Record<string, StepDeliveries> = {};
      for (const [id, res] of rows) {
        if (res?.ok) {
          out[id] = res.data;
        }
      }
      setDeliveries(out);
    });
    return () => ctrl.abort();
  }, [run, runId, scope]);
  return {query, run, deliveries};
}

/** Part 8: Studio dashboard for the last 7 days (server-computed). */
export function useStudioDashboard(scope: ConfirmedScope) {
  const canRead = useCapability('automations.read', scope) === 'allowed';
  const query = useScopedQuery({
    scope,
    key: ['automations', 'dashboard'],
    enabled: canRead,
    load: useCallback(signal => fetchStudioDashboard(scope, signal), [scope]),
  });
  return {canRead, query, dashboard: query.data ?? null};
}
