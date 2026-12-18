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
const MAX_AUTH_RETRIES = 2;

export interface RealtimeConnectOptions {
  readonly onRefreshToken?: (() => Promise<string | null>) | undefined;
  readonly onAuthFailed?: (() => void) | undefined;
}

export function toSocketIoUrl(apiOrigin: string): string {
  const wsOrigin = apiOrigin.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:').replace(/\/+$/, '');
  return `${wsOrigin}/socket.io/?EIO=4&transport=websocket`;
}

export class RealtimeClient {
  private ws: WebSocketLike | null = null;
  private status: RealtimeConnectionStatus = 'disconnected';
  private namespaceReady = false;
  private getToken: (() => string | null) | null = null;
  private onRefreshToken: (() => Promise<string | null>) | null = null;
  private onAuthFailed: (() => void) | null = null;
  private pendingRefreshedToken: string | null = null;
  private activeChannels = new Set<string>();
  private readonly eventListeners = new Set<RealtimeEventListener>();
  private readonly statusListeners = new Set<RealtimeStatusListener>();
  private readonly seenEventIds: string[] = [];
  private readonly seenSet = new Set<string>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private authAttempt = 0;
  private connectionGeneration = 0;
  private authRefreshHandledForSocket = false;
  private shouldStayConnected = false;
  /** App in the background: socket closed on purpose, channels kept, no reconnect timer. */
  private suspended = false;
  /** A connection reached `connected` at least once since connect(); the next one is a recovery. */
  private hasConnectedOnce = false;
  private readonly resyncListeners = new Set<() => void>();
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

  /**
   * Called after a connection is re-established (network back, app foregrounded, token refreshed) so screens
   * can reload what they may have missed. Not called for the first connection.
   */
  subscribeResync(listener: () => void): () => void {
    this.resyncListeners.add(listener);
    return () => {
      this.resyncListeners.delete(listener);
    };
  }

  /** True while connect() is in force (connected, connecting, reconnecting or suspended). */
  isActive(): boolean {
    return this.shouldStayConnected;
  }

  /** App went to the background: close the socket (the OS would kill it), keep channels, stop retrying. */
  suspend(): void {
    if (!this.shouldStayConnected || this.suspended) {
      return;
    }
    this.suspended = true;
    this.connectionGeneration += 1;
    this.clearReconnectTimer();
    this.namespaceReady = false;
    if (this.ws != null) {
      const sock = this.ws;
      this.ws = null;
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try {
        sock.close(1000, 'app_background');
      } catch {
        // Ignore close failures on already-closed sockets
      }
    }
    this.setStatus('disconnected');
  }

  /**
   * App came back to the foreground, or the network returned: reconnect now instead of waiting out the
   * backoff. No-op when signed out or already connected.
   */
  resume(): void {
    if (!this.shouldStayConnected) {
      return;
    }
    const wasSuspended = this.suspended;
    this.suspended = false;
    if (!wasSuspended && (this.status === 'connected' || this.status === 'connecting')) {
      return;
    }
    this.connectionGeneration += 1;
    this.clearReconnectTimer();
    this.reconnectAttempt = 0;
    this.openSocket(true);
  }

  connect(getToken: () => string | null, options?: RealtimeConnectOptions): void {
    this.suspended = false;
    this.hasConnectedOnce = false;
    this.getToken = getToken;
    this.onRefreshToken = options?.onRefreshToken ?? null;
    this.onAuthFailed = options?.onAuthFailed ?? null;
    this.pendingRefreshedToken = null;
    this.reconnectAttempt = 0;
    this.authAttempt = 0;
    this.connectionGeneration += 1;
    this.shouldStayConnected = true;
    this.clearReconnectTimer();
    this.openSocket(false);
  }

  disconnect(): void {
    this.shouldStayConnected = false;
    this.suspended = false;
    this.hasConnectedOnce = false;
    this.connectionGeneration += 1;
    this.pendingRefreshedToken = null;
    this.authRefreshHandledForSocket = false;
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
    const token = this.pendingRefreshedToken ?? this.getToken?.() ?? null;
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
    this.authRefreshHandledForSocket = false;
    const generation = this.connectionGeneration;
    this.setStatus(isReconnect ? 'reconnecting' : 'connecting');

    const url = toSocketIoUrl(getEnvironment().apiOrigin);
    const socket = this.wsFactory(url);
    this.ws = socket;

    socket.onmessage = event => {
      if (this.ws !== socket || typeof event.data !== 'string') {
        return;
      }
      this.handlePacket(event.data, generation);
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
      if (this.authRefreshHandledForSocket || this.suspended) {
        return;
      }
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
    const baseDelay = Math.min(
      MAX_RECONNECT_MS,
      BASE_RECONNECT_MS * Math.pow(2, this.reconnectAttempt),
    );
    const jitter = 0.75 + Math.random() * 0.5;
    const delay = Math.round(baseDelay * jitter);
    this.reconnectAttempt += 1;
    const generation = this.connectionGeneration;
    this.reconnectTimer = setTimeout(() => {
      if (!this.shouldStayConnected || generation !== this.connectionGeneration) {
        return;
      }
      this.openSocket(true);
    }, delay);
  }

  private async handleAuthRejected(generation: number): Promise<void> {
    this.authRefreshHandledForSocket = true;
    this.namespaceReady = false;
    this.pendingRefreshedToken = null;
    const socket = this.ws;
    if (socket != null) {
      try {
        socket.close(4001, 'auth_rejected');
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }

    if (!this.shouldStayConnected || generation !== this.connectionGeneration) {
      return;
    }

    this.authAttempt += 1;
    if (this.authAttempt > MAX_AUTH_RETRIES || this.onRefreshToken == null) {
      this.disconnect();
      this.onAuthFailed?.();
      return;
    }

    this.setStatus('reconnecting');
    let nextToken: string | null = null;
    try {
      nextToken = await this.onRefreshToken();
    } catch {
      nextToken = null;
    }

    if (!this.shouldStayConnected || generation !== this.connectionGeneration) {
      return;
    }

    if (nextToken == null || !nextToken.trim()) {
      this.disconnect();
      this.onAuthFailed?.();
      return;
    }

    this.pendingRefreshedToken = nextToken;
    const delay = Math.round(
      Math.min(MAX_RECONNECT_MS, BASE_RECONNECT_MS * Math.pow(2, this.authAttempt - 1)) *
        (0.75 + Math.random() * 0.25),
    );
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      if (!this.shouldStayConnected || generation !== this.connectionGeneration) {
        return;
      }
      this.openSocket(true);
    }, delay);
  }

  private handlePacket(raw: string, generation: number): void {
    // Engine.IO OPEN ('0{...}')
    if (raw.startsWith('0')) {
      const token = this.pendingRefreshedToken ?? this.getToken?.() ?? null;
      this.pendingRefreshedToken = null;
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
      this.authAttempt = 0;
      this.setStatus('connected');
      for (const channel of this.activeChannels) {
        this.sendNamespaceEvent('subscribe', {channel});
      }
      if (this.hasConnectedOnce) {
        for (const listener of this.resyncListeners) {
          try {
            listener();
          } catch {
            // A failing screen must not break the others.
          }
        }
      }
      this.hasConnectedOnce = true;
      return;
    }

    // Socket.IO CONNECT ERROR ('44/realtime,...')
    if (raw.startsWith(`44${NAMESPACE}`)) {
      void this.handleAuthRejected(generation);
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
