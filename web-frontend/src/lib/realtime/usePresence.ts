'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRealtime } from './RealtimeProvider';

export interface PresenceUser {
  id: string;
  displayName: string;
  avatarUrl?: string | null;
}

/**
 * Manages active task viewers and typing indicators for collaborative task details.
 */
export function useTaskPresence(taskId: string | null | undefined) {
  const { socket } = useRealtime();
  const [viewers, setViewers] = useState<PresenceUser[]>([]);
  const [typingUsers, setTypingUsers] = useState<PresenceUser[]>([]);
  const isTypingRef = useRef(false);
  const typingTimerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    if (!socket || !taskId) {
      setViewers([]);
      setTypingUsers([]);
      return;
    }

    const channel = `task:${taskId}`;

    // Announce viewing start
    socket.emit('viewing:start', { taskId });

    const handleViewersChanged = (payload: { taskId: string; viewers: PresenceUser[] }) => {
      if (payload.taskId === taskId) {
        setViewers(payload.viewers || []);
      }
    };

    const handleTypingChanged = (payload: { taskId: string; typingUsers: PresenceUser[] }) => {
      if (payload.taskId === taskId) {
        setTypingUsers(payload.typingUsers || []);
      }
    };

    socket.on('task.viewers.changed', handleViewersChanged);
    socket.on('comment.typing.changed', handleTypingChanged);

    return () => {
      // Announce viewing stop
      socket.emit('viewing:stop', { taskId });
      if (isTypingRef.current) {
        socket.emit('typing:stop', { taskId });
        isTypingRef.current = false;
      }
      if (typingTimerRef.current) {
        clearTimeout(typingTimerRef.current);
      }
      socket.off('task.viewers.changed', handleViewersChanged);
      socket.off('comment.typing.changed', handleTypingChanged);
    };
  }, [socket, taskId]);

  const startTyping = useCallback(() => {
    if (!socket || !taskId) return;

    if (!isTypingRef.current) {
      isTypingRef.current = true;
      socket.emit('typing:start', { taskId });
    }

    // Reset auto-expiration timer (3s)
    if (typingTimerRef.current) {
      clearTimeout(typingTimerRef.current);
    }

    typingTimerRef.current = setTimeout(() => {
      if (isTypingRef.current) {
        socket.emit('typing:stop', { taskId });
        isTypingRef.current = false;
      }
    }, 3000);
  }, [socket, taskId]);

  const stopTyping = useCallback(() => {
    if (!socket || !taskId) return;
    if (typingTimerRef.current) {
      clearTimeout(typingTimerRef.current);
    }
    if (isTypingRef.current) {
      socket.emit('typing:stop', { taskId });
      isTypingRef.current = false;
    }
  }, [socket, taskId]);

  return {
    viewers,
    typingUsers,
    startTyping,
    stopTyping,
  };
}
