/**
 * Connects RealtimeClient to the active session and confirmed workspace scope.
 *
 * Subscribes to `workspace:{workspaceId}`, forwards domain invalidation events
 * to listeners, and triggers workspaceContext.revalidate() on `permissions.changed`
 * or `permissions.revoked`. Falls back cleanly when disconnected.
 */

import {addEventListener as addNetInfoListener} from '@react-native-community/netinfo';
import {useEffect, useState} from 'react';
import {AppState, type AppStateStatus} from 'react-native';

import {workspaceContext} from '../../features/workspaces';
import type {ConfirmedScope} from '../../features/workspaces/types';
import {refreshCoordinator, sessionManager} from '../../session';
import {isNetStateOnline} from '../offline/connectivityState';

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
    // Connect once per signed-in identity. A repeated `ready` (token refresh, biometric unlock of the same
    // person) must not tear down a healthy socket: that caused reconnect churn and duplicate subscriptions.
    let connectedUserId: string | null = null;
    const unsubSession = sessionManager.subscribeToSessionChanges(state => {
      if (state.status === 'ready') {
        const userId = state.identity.userId;
        if (connectedUserId === userId && realtimeClient.isActive()) {
          return;
        }
        connectedUserId = userId;
        realtimeClient.connect(() => refreshCoordinator.getAccessToken(), {
          onRefreshToken: () => refreshCoordinator.handleExpiredToken(new AbortController().signal),
        });
      } else {
        connectedUserId = null;
        realtimeClient.disconnect();
      }
    });

    // Background: the OS suspends sockets anyway, so close it cleanly and stop retrying (push covers this
    // time). Foreground or network back: reconnect at once instead of waiting out the backoff.
    let appState: AppStateStatus = AppState.currentState;
    const appSub = AppState.addEventListener('change', next => {
      if (next === 'background') {
        realtimeClient.suspend();
      } else if (next === 'active' && appState !== 'active') {
        realtimeClient.resume();
      }
      appState = next;
    });
    let wasOnline = true;
    const unsubNet = addNetInfoListener(net => {
      const online = isNetStateOnline(net);
      if (online && !wasOnline && AppState.currentState === 'active') {
        realtimeClient.resume();
      }
      wasOnline = online;
    });

    return () => {
      unsubSession();
      appSub.remove();
      unsubNet();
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
    const unsubEvents = realtimeClient.subscribeEvents((event: RealtimeDomainEvent) => {
      if (event.workspaceId != null && event.workspaceId !== scope.workspaceId) {
        return;
      }
      if (prefixes.some(prefix => event.eventType.startsWith(prefix))) {
        onEvent(event);
      }
    });
    // After a reconnect, events sent while offline or in the background were missed: tell the screen with
    // a synthetic `<prefix>resynced` event. Screens that reload on any event refresh; screens that route by
    // event type ignore it.
    const unsubResync = realtimeClient.subscribeResync(() => {
      const first = prefixes[0];
      if (first != null) {
        onEvent({eventType: `${first}resynced`, workspaceId: scope.workspaceId});
      }
    });
    return () => {
      unsubEvents();
      unsubResync();
    };
  }, [scope, prefixes, onEvent]);
}
