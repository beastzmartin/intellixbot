/**
 * Repo unit 13 — authoritative unread counts and live inbox refresh.
 *
 * Counts always come from the server (GET /notifications/unread-by-workspace);
 * a socket event only triggers a re-read, never a local +1. Notification
 * events arrive on the person's own room (`user:{id}`, joined by the server
 * on connect), so badges update in every workspace. Duplicate events (same
 * eventId) cause one refresh; bursts are coalesced.
 */

import {realtimeClient, type RealtimeDomainEvent} from '../../infrastructure/realtime/realtimeClient';
import {sessionManager} from '../../session';

import {loadUnreadByWorkspace} from './api';
import {isNotificationEvent, SeenEvents} from './logic';

export interface UnreadState {
  total: number;
  byWorkspace: Readonly<Record<string, number>>;
  /** Wall-clock ms of the last server answer; null before the first one. */
  at: number | null;
}

type Listener = (s: UnreadState) => void;
type InboxListener = (e: RealtimeDomainEvent) => void;

const EMPTY: UnreadState = {total: 0, byWorkspace: {}, at: null};

class NotificationCenterImpl {
  private state: UnreadState = EMPTY;
  private listeners = new Set<Listener>();
  private inboxListeners = new Set<InboxListener>();
  private seen = new SeenEvents();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopEvents: (() => void) | null = null;

  constructor() {
    sessionManager.subscribeToSessionChanges(s => {
      if (s.status === 'signed-out' || s.status === 'locked') {
        this.stop();
        this.emit(EMPTY);
      }
    });
  }

  getState = (): UnreadState => this.state;

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }

  /** Open inbox screens refetch on these. */
  subscribeInbox(l: InboxListener): () => void {
    this.inboxListeners.add(l);
    return () => void this.inboxListeners.delete(l);
  }

  start(): void {
    if (this.stopEvents == null) {
      this.stopEvents = realtimeClient.subscribeEvents(e => this.onEvent(e));
    }
    void this.refresh();
  }

  stop(): void {
    this.stopEvents?.();
    this.stopEvents = null;
    if (this.timer != null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** For tests and the event path: is this event one we act on (and not a repeat)? */
  accepts(e: RealtimeDomainEvent): boolean {
    return isNotificationEvent(e.eventType) && this.seen.first(e.eventId);
  }

  onEvent(e: RealtimeDomainEvent): void {
    if (!this.accepts(e)) {
      return;
    }
    for (const l of this.inboxListeners) {
      l(e);
    }
    this.scheduleRefresh();
  }

  scheduleRefresh(delayMs = 300): void {
    if (this.timer != null) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.refresh();
    }, delayMs);
  }

  async refresh(): Promise<void> {
    const r = await loadUnreadByWorkspace();
    if (r.ok) {
      this.emit({total: r.data.total, byWorkspace: r.data.byWorkspace, at: Date.now()});
    }
  }

  private emit(s: UnreadState): void {
    this.state = s;
    for (const l of this.listeners) {
      l(s);
    }
  }
}

export const notificationCenter = new NotificationCenterImpl();
