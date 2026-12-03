/**
 * Authenticated Socket.IO (/realtime namespace) transport over React Native WebSocket.
 *
 * Implements Engine.IO v4 + Socket.IO v4 framing without external npm dependencies:
 *  - Connects to `${wsOrigin}/socket.io/?EIO=4&transport=websocket`
 *  - Joins namespace `/realtime` with `{ token: accessToken }`
 *  - Answers Engine.IO ping (`2`) with pong (`3`)
 *  - Emits `subscribe` / `unsubscribe` for `workspace:{id}`, `task:{id}`, `project:{id}`, `department:{id}`
 *  - Deduplicates inbound domain events by `eventId` (LRU 500)
 *  - Reconnects with capped exponential backoff and resubscribes active channels
 */

import {getEnvironment} from '../../config/environment';

export interface RealtimeDomainEvent {
  readonly eventId?: string | undefined;
  readonly eventType: string;
  readonly workspaceId?: string | undefined;
  readonly resourceType?: string | undefined;
  readonly resourceId?: string | undefined;
  readonly resourceVersion?: number | undefined;
  readonly occurredAt?: string | undefined;
  readonly data?: Record<string, unknown> | undefined;
}

export type RealtimeConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export type RealtimeEventListener = (event: RealtimeDomainEvent) => void;
export type RealtimeStatusListener = (status: RealtimeConnectionStatus) => void;

export interface WebSocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: {data: unknown}) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

const NAMESPACE = '/realtime';
const MAX_DEDUPE_IDS = 500;
const BASE_RECONNECT_MS = 1_000;
const MAX_RECONNECT_MS = 30_000;

export function toSocketIoUrl(apiOrigin: string): string {
  const wsOrigin = apiOrigin.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:').replace(/\/+$/, '');
  return `${wsOrigin}/socket.io/?EIO=4&transport=websocket`;
}

export class RealtimeClient {
  private ws: WebSocketLike | null = null;
  private status: RealtimeConnectionStatus = 'disconnected';
  private namespaceReady = false;
  private getToken: (() => string | null) | null = null;
  private activeChannels = new Set<string>();
  private readonly eventListeners = new Set<RealtimeEventListener>();
  private readonly statusListeners = new Set<RealtimeStatusListener>();
  private readonly seenEventIds: string[] = [];
  private readonly seenSet = new Set<string>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private shouldStayConnected = false;
  private readonly wsFactory: WebSocketFactory;

  constructor(wsFactory?: WebSocketFactory) {
    this.wsFactory = wsFactory ?? ((url: string) => new WebSocket(url) as unknown as WebSocketLike);
  }

  getStatus(): RealtimeConnectionStatus {
    return this.status;
  }

  subscribeStatus(listener: RealtimeStatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  subscribeEvents(listener: RealtimeEventListener): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  connect(getToken: () => string | null): void {
    this.getToken = getToken;
    this.shouldStayConnected = true;
    this.clearReconnectTimer();
    this.openSocket(false);
  }

  disconnect(): void {
    this.shouldStayConnected = false;
    this.clearReconnectTimer();
    this.namespaceReady = false;
    this.activeChannels.clear();
    if (this.ws != null) {
      const sock = this.ws;
      this.ws = null;
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try {
        sock.close(1000, 'client_disconnect');
      } catch {
        // Ignore close failures on already-closed sockets
      }
    }
    this.setStatus('disconnected');
  }

  joinChannel(channel: string): void {
    if (this.activeChannels.has(channel)) {
      return;
    }
    this.activeChannels.add(channel);
    if (this.namespaceReady && this.ws != null) {
      this.sendNamespaceEvent('subscribe', {channel});
    }
  }

  /**
   * Sends a client presence message the gateway accepts (repo unit 10:
   * `typing:start|stop`, `viewing:start|stop` with `{taskId}`). Allowlisted so a
   * caller cannot emit arbitrary socket events. Dropped while disconnected.
   */
  sendPresence(event: 'typing:start' | 'typing:stop' | 'viewing:start' | 'viewing:stop', taskId: string): void {
    if (this.namespaceReady) {
      this.sendNamespaceEvent(event, {taskId});
    }
  }

  leaveChannel(channel: string): void {
    if (!this.activeChannels.has(channel)) {
      return;
    }
    this.activeChannels.delete(channel);
    if (this.namespaceReady && this.ws != null) {
      this.sendNamespaceEvent('unsubscribe', {channel});
    }
  }

  private setStatus(next: RealtimeConnectionStatus): void {
    if (this.status === next) {
      return;
    }
    this.status = next;
    for (const listener of this.statusListeners) {
      listener(next);
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer != null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private openSocket(isReconnect: boolean): void {
    const token = this.getToken?.() ?? null;
    if (token == null || !this.shouldStayConnected) {
      this.setStatus('disconnected');
      return;
    }

    if (this.ws != null) {
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }

    this.namespaceReady = false;
    this.setStatus(isReconnect ? 'reconnecting' : 'connecting');

    const url = toSocketIoUrl(getEnvironment().apiOrigin);
    const socket = this.wsFactory(url);
    this.ws = socket;

    socket.onmessage = event => {
      if (this.ws !== socket || typeof event.data !== 'string') {
        return;
      }
      this.handlePacket(event.data);
    };

    socket.onerror = () => {
      // onclose handles reconnect
    };

    socket.onclose = () => {
      if (this.ws !== socket) {
        return;
      }
      this.ws = null;
      this.namespaceReady = false;
      if (this.shouldStayConnected) {
        this.scheduleReconnect();
      } else {
        this.setStatus('disconnected');
      }
    };
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    this.setStatus('reconnecting');
    const delay = Math.min(MAX_RECONNECT_MS, BASE_RECONNECT_MS * Math.pow(2, this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.openSocket(true);
    }, delay);
  }

  private handlePacket(raw: string): void {
    // Engine.IO OPEN ('0{...}')
    if (raw.startsWith('0')) {
      const token = this.getToken?.();
      if (token == null) {
        this.disconnect();
        return;
      }
      this.ws?.send(`40${NAMESPACE},${JSON.stringify({token})}`);
      return;
    }

    // Engine.IO PING ('2') -> PONG ('3')
    if (raw === '2') {
      this.ws?.send('3');
      return;
    }

    // Socket.IO CONNECT ACK ('40/realtime,...')
    if (raw.startsWith(`40${NAMESPACE}`)) {
      this.namespaceReady = true;
      this.reconnectAttempt = 0;
      this.setStatus('connected');
      for (const channel of this.activeChannels) {
        this.sendNamespaceEvent('subscribe', {channel});
      }
      return;
    }

    // Socket.IO CONNECT ERROR ('44/realtime,...')
    if (raw.startsWith(`44${NAMESPACE}`)) {
      this.namespaceReady = false;
      this.ws?.close(4001, 'auth_rejected');
      return;
    }

    // Socket.IO EVENT ('42/realtime,["eventName", payload]')
    const eventPrefix = `42${NAMESPACE},`;
    if (raw.startsWith(eventPrefix)) {
      const jsonPart = raw.slice(eventPrefix.length);
      this.dispatchSocketEvent(jsonPart);
    }
  }

  private sendNamespaceEvent(eventName: string, payload: Record<string, unknown>): void {
    try {
      this.ws?.send(`42${NAMESPACE},${JSON.stringify([eventName, payload])}`);
    } catch {
      // Ignore send errors; socket close triggers reconnect
    }
  }

  private dispatchSocketEvent(jsonPart: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonPart);
    } catch {
      return;
    }
    if (!Array.isArray(parsed) || typeof parsed[0] !== 'string') {
      return;
    }
    const eventName = parsed[0];
    const body = (typeof parsed[1] === 'object' && parsed[1] !== null
      ? parsed[1]
      : {}) as Record<string, unknown>;

    const eventId = typeof body.eventId === 'string' ? body.eventId : undefined;
    if (eventId != null) {
      if (this.seenSet.has(eventId)) {
        return;
      }
      this.seenSet.add(eventId);
      this.seenEventIds.push(eventId);
      if (this.seenEventIds.length > MAX_DEDUPE_IDS) {
        const evicted = this.seenEventIds.shift();
        if (evicted != null) {
          this.seenSet.delete(evicted);
        }
      }
    }

    const domainEvent: RealtimeDomainEvent = {
      eventId,
      eventType: typeof body.eventType === 'string' ? body.eventType : eventName,
      workspaceId: typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      resourceType: typeof body.resourceType === 'string' ? body.resourceType : undefined,
      resourceId: typeof body.resourceId === 'string' ? body.resourceId : undefined,
      resourceVersion: typeof body.resourceVersion === 'number' ? body.resourceVersion : undefined,
      occurredAt: typeof body.occurredAt === 'string' ? body.occurredAt : undefined,
      data: typeof body.data === 'object' && body.data !== null ? (body.data as Record<string, unknown>) : body,
    };

    for (const listener of this.eventListeners) {
      listener(domainEvent);
    }
  }
}

export const realtimeClient = new RealtimeClient();
