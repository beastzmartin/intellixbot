/**
 * Connects RealtimeClient to the active session and confirmed workspace scope.
 *
 * Subscribes to `workspace:{workspaceId}`, forwards domain invalidation events
 * to listeners, and triggers workspaceContext.revalidate() on `permissions.changed`
 * or `permissions.revoked`. Falls back cleanly when disconnected.
 */

import {useEffect, useState} from 'react';

import {workspaceContext} from '../../features/workspaces';
import type {ConfirmedScope} from '../../features/workspaces/types';
import {refreshCoordinator, sessionManager} from '../../session';

import {
  realtimeClient,
  type RealtimeConnectionStatus,
  type RealtimeDomainEvent,
  type RealtimeEventListener,
} from './realtimeClient';

export function useRealtimeLifecycle(scope: ConfirmedScope | null): RealtimeConnectionStatus {
  const [status, setStatus] = useState<RealtimeConnectionStatus>(() => realtimeClient.getStatus());

  useEffect(() => {
    return realtimeClient.subscribeStatus(setStatus);
  }, []);

  useEffect(() => {
    const unsubSession = sessionManager.subscribeToSessionChanges(state => {
      if (state.status === 'ready') {
        realtimeClient.connect(() => refreshCoordinator.getAccessToken());
      } else {
        realtimeClient.disconnect();
      }
    });
    return () => {
      unsubSession();
      realtimeClient.disconnect();
    };
  }, []);

  useEffect(() => {
    if (scope == null) {
      return;
    }
    const channel = `workspace:${scope.workspaceId}`;
    realtimeClient.joinChannel(channel);
    const unsubEvents = realtimeClient.subscribeEvents(event => {
      if (event.eventType === 'permissions.changed' || event.eventType === 'permissions.revoked') {
        if (event.workspaceId == null || event.workspaceId === scope.workspaceId) {
          void workspaceContext.revalidate();
        }
      }
    });
    return () => {
      unsubEvents();
      realtimeClient.leaveChannel(channel);
    };
  }, [scope]);

  return status;
}

export function useRealtimeEventSubscription(
  scope: ConfirmedScope | null,
  prefixes: ReadonlyArray<string>,
  onEvent: RealtimeEventListener,
): void {
  useEffect(() => {
    if (scope == null) {
      return;
    }
    return realtimeClient.subscribeEvents((event: RealtimeDomainEvent) => {
      if (event.workspaceId != null && event.workspaceId !== scope.workspaceId) {
        return;
      }
      if (prefixes.some(prefix => event.eventType.startsWith(prefix))) {
        onEvent(event);
      }
    });
  }, [scope, prefixes, onEvent]);
}
