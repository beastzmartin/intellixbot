'use client';

import { useEffect, useRef } from 'react';
import { useRealtime } from './RealtimeProvider';
import { eventMatchesChannel } from './scope';

export type EventHandlerMap = Record<string, (payload: any) => void>;

/**
 * Automatically subscribes to a realtime channel and attaches event listeners.
 * Cleans up subscription and listeners when unmounting.
 */
export function useRealtimeChannel(
  channel: string | null | undefined,
  handlers: EventHandlerMap = {}
) {
  const { socket, subscribe, unsubscribe, status } = useRealtime();
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!socket || !channel) return;

    // Join room
    subscribe(channel);

    // Bounded LRU event deduplication & resource revision guard
    const seenEventIds = new Set<string>();
    const latestRevisions = new Map<string, number>();

    const registeredEvents: Array<{ event: string; fn: (data: any) => void }> = [];

    Object.keys(handlersRef.current).forEach((eventName) => {
      const handler = (data: any) => {
        // Another workspace's (or project's) event reaching this listener through a different room
        if (!eventMatchesChannel(channel, data)) return;
        const eventId = data?.eventId;
        if (eventId) {
          if (seenEventIds.has(eventId)) return;
          seenEventIds.add(eventId);
          if (seenEventIds.size > 300) {
            const first = seenEventIds.values().next().value;
            if (first) seenEventIds.delete(first);
          }
        }
        const rType = data?.resourceType;
        const rId = data?.resourceId;
        const rVer = Number(data?.resourceVersion || 0);
        if (rType && rId && rVer > 0) {
          const revKey = `${rType}:${rId}`;
          const prevVer = latestRevisions.get(revKey) || 0;
          if (rVer < prevVer) return;
          latestRevisions.set(revKey, rVer);
        }
        if (handlersRef.current[eventName]) {
          handlersRef.current[eventName](data);
        }
      };
      socket.on(eventName, handler);
      registeredEvents.push({ event: eventName, fn: handler });
    });

    return () => {
      registeredEvents.forEach(({ event, fn }) => {
        socket.off(event, fn);
      });
      unsubscribe(channel);
    };
  }, [socket, channel, subscribe, unsubscribe]);

  return { socket, status };
}

/**
 * Hook to listen to global or user-scoped events (e.g. notifications, unread count badge).
 */
export function useRealtimeUser(userId: string | null | undefined, handlers: EventHandlerMap = {}) {
  const channel = userId ? `user:${userId}` : null;
  return useRealtimeChannel(channel, handlers);
}
