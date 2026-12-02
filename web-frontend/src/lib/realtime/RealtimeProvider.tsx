'use client';

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { Socket } from 'socket.io-client';
import { createRealtimeSocket, disconnectRealtimeSocket } from './client';
import { useAuth } from '@/lib/auth/AuthContext';

export type ConnectionStatus = 'connected' | 'connecting' | 'disconnected';

interface RealtimeContextType {
  socket: Socket | null;
  status: ConnectionStatus;
  subscribe: (channel: string) => void;
  unsubscribe: (channel: string) => void;
  isSubscribed: (channel: string) => boolean;
}

const RealtimeContext = createContext<RealtimeContextType>({
  socket: null,
  status: 'disconnected',
  subscribe: () => {},
  unsubscribe: () => {},
  isSubscribed: () => false,
});

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, user } = useAuth();
  const [socket, setSocket] = useState<Socket | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('disconnected');
  const subscriptionsRef = useRef<Set<string>>(new Set());
  const wasConnectedBeforeRef = useRef(false);

  useEffect(() => {
    if (!isAuthenticated || !user) {
      if (socket) {
        disconnectRealtimeSocket();
        setSocket(null);
        setStatus('disconnected');
        subscriptionsRef.current.clear();
      }
      wasConnectedBeforeRef.current = false;
      return;
    }

    const s = createRealtimeSocket();
    if (!s) return;

    setStatus(s.connected ? 'connected' : 'connecting');

    const onConnect = () => {
      const isReconnect = wasConnectedBeforeRef.current;
      wasConnectedBeforeRef.current = true;
      setStatus('connected');
      // Resubscribe all active rooms on reconnect
      subscriptionsRef.current.forEach((ch) => {
        s.emit('subscribe', { channel: ch });
      });
      if (isReconnect) {
        window.dispatchEvent(new CustomEvent('atmp:realtime-reconnected'));
      }
    };

    const onDisconnect = () => {
      setStatus('disconnected');
    };

    const onConnectError = () => {
      setStatus('connecting');
    };

    const onPermissionsChanged = (payload: any) => {
      window.dispatchEvent(new CustomEvent('atmp:permissions-changed', { detail: payload || {} }));
    };

    const onPermissionsRevoked = (payload: any) => {
      if (payload?.workspaceId) {
        const prefix = `workspace:${payload.workspaceId}`;
        subscriptionsRef.current.delete(prefix);
        if (s.connected) {
          s.emit('unsubscribe', { channel: prefix });
        }
      }
      window.dispatchEvent(new CustomEvent('atmp:permissions-changed', { detail: { ...(payload || {}), revoked: true } }));
    };

    const onNotificationUnreadChanged = (payload: any) => {
      window.dispatchEvent(new CustomEvent('atmp:notifications-updated', { detail: payload || {} }));
    };

    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    s.on('connect_error', onConnectError);
    s.on('permissions.changed', onPermissionsChanged);
    s.on('permissions.revoked', onPermissionsRevoked);
    s.on('member.invitation.accepted', onPermissionsChanged);
    s.on('notification.unread_count.changed', onNotificationUnreadChanged);
    s.on('notification.created', onNotificationUnreadChanged);
    s.on('notification.read', onNotificationUnreadChanged);
    s.on('notification.updated', onNotificationUnreadChanged);

    const onWorkspaceSwitched = () => {
      const prevChannels = Array.from(subscriptionsRef.current);
      prevChannels.forEach((ch) => {
        if (!ch.startsWith('user:')) {
          subscriptionsRef.current.delete(ch);
          if (s.connected) {
            s.emit('unsubscribe', { channel: ch });
          }
        }
      });
    };
    window.addEventListener('atmp:workspace-switched', onWorkspaceSwitched);

    setSocket(s);

    return () => {
      window.removeEventListener('atmp:workspace-switched', onWorkspaceSwitched);
      s.off('permissions.changed', onPermissionsChanged);
      s.off('permissions.revoked', onPermissionsRevoked);
      s.off('member.invitation.accepted', onPermissionsChanged);
      s.off('notification.unread_count.changed', onNotificationUnreadChanged);
      s.off('notification.created', onNotificationUnreadChanged);
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
      s.off('connect_error', onConnectError);
      s.disconnect();
      setSocket(null);
      setStatus('disconnected');
      subscriptionsRef.current.clear();
    };
  }, [isAuthenticated, user?.id]);

  const subscribe = useCallback(
    (channel: string) => {
      if (!channel) return;
      subscriptionsRef.current.add(channel);
      if (socket && socket.connected) {
        socket.emit('subscribe', { channel });
      }
    },
    [socket]
  );

  const unsubscribe = useCallback(
    (channel: string) => {
      if (!channel) return;
      subscriptionsRef.current.delete(channel);
      if (socket && socket.connected) {
        socket.emit('unsubscribe', { channel });
      }
    },
    [socket]
  );

  const isSubscribed = useCallback((channel: string) => {
    return subscriptionsRef.current.has(channel);
  }, []);

  return (
    <RealtimeContext.Provider value={{ socket, status, subscribe, unsubscribe, isSubscribed }}>
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime() {
  return useContext(RealtimeContext);
}
