import { io, Socket } from 'socket.io-client';
import { getAccessToken } from '@/lib/api/client';

let socketInstance: Socket | null = null;

export function getSocketUrl(): string {
  if (process.env.NEXT_PUBLIC_WS_URL) {
    return process.env.NEXT_PUBLIC_WS_URL;
  }
  if (typeof window !== 'undefined') {
    const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000/api/v1';
    try {
      const url = new URL(apiBase);
      return `${url.protocol}//${url.host}/realtime`;
    } catch {
      return 'http://localhost:4000/realtime';
    }
  }
  return 'http://localhost:4000/realtime';
}

export function createRealtimeSocket(): Socket | null {
  if (typeof window === 'undefined') return null;

  const token = getAccessToken();
  if (!token) return null;

  const wsUrl = getSocketUrl();

  const socket = io(wsUrl, {
    transports: ['websocket', 'polling'],
    // Read at every (re)connect so a refreshed access token is used
    auth: (cb) => cb({ token: getAccessToken() }),
    autoConnect: true,
    reconnection: true,
    reconnectionAttempts: 15,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
    timeout: 20000,
  });

  return socket;
}

export function getRealtimeSocket(): Socket | null {
  if (!socketInstance) {
    socketInstance = createRealtimeSocket();
  }
  return socketInstance;
}

export function disconnectRealtimeSocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}
