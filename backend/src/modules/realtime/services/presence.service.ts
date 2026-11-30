import { Injectable, Logger } from '@nestjs/common';

export interface PresenceUser {
  id: string;
  displayName: string;
  avatarUrl?: string | null;
}

interface ViewerRecord {
  user: PresenceUser;
  expiresAt: number;
}

interface TypingRecord {
  user: PresenceUser;
  expiresAt: number;
}

@Injectable()
export class PresenceService {
  private readonly logger = new Logger(PresenceService.name);

  // Map of taskId -> Map of userId -> ViewerRecord
  private taskViewers = new Map<string, Map<string, ViewerRecord>>();

  // Map of taskId -> Map of userId -> TypingRecord
  private typingUsers = new Map<string, Map<string, TypingRecord>>();

  // Active online sockets count per userId
  private onlineUsers = new Map<string, number>();

  /**
   * User presence tracking
   */
  userConnected(userId: string) {
    const current = this.onlineUsers.get(userId) || 0;
    this.onlineUsers.set(userId, current + 1);
  }

  userDisconnected(userId: string) {
    const current = this.onlineUsers.get(userId) || 0;
    if (current <= 1) {
      this.onlineUsers.delete(userId);
    } else {
      this.onlineUsers.set(userId, current - 1);
    }
  }

  isUserOnline(userId: string): boolean {
    return (this.onlineUsers.get(userId) || 0) > 0;
  }

  /**
   * Task Viewing Indicators
   */
  setTaskViewer(taskId: string, user: PresenceUser, ttlMs = 30000): PresenceUser[] {
    let viewers = this.taskViewers.get(taskId);
    if (!viewers) {
      viewers = new Map();
      this.taskViewers.set(taskId, viewers);
    }
    viewers.set(user.id, {
      user,
      expiresAt: Date.now() + ttlMs,
    });
    return this.getTaskViewers(taskId);
  }

  removeTaskViewer(taskId: string, userId: string): PresenceUser[] {
    const viewers = this.taskViewers.get(taskId);
    if (viewers) {
      viewers.delete(userId);
      if (viewers.size === 0) {
        this.taskViewers.delete(taskId);
      }
    }
    return this.getTaskViewers(taskId);
  }

  getTaskViewers(taskId: string): PresenceUser[] {
    const viewers = this.taskViewers.get(taskId);
    if (!viewers) return [];

    const now = Date.now();
    const active: PresenceUser[] = [];

    for (const [userId, record] of Array.from(viewers.entries())) {
      if (record.expiresAt > now) {
        active.push(record.user);
      } else {
        viewers.delete(userId);
      }
    }

    if (viewers.size === 0) {
      this.taskViewers.delete(taskId);
    }

    return active;
  }

  /**
   * Typing Indicators (Auto-expire in 4 seconds)
   */
  setTyping(taskId: string, user: PresenceUser, ttlMs = 4000): PresenceUser[] {
    let typing = this.typingUsers.get(taskId);
    if (!typing) {
      typing = new Map();
      this.typingUsers.set(taskId, typing);
    }
    typing.set(user.id, {
      user,
      expiresAt: Date.now() + ttlMs,
    });
    return this.getTypingUsers(taskId);
  }

  clearTyping(taskId: string, userId: string): PresenceUser[] {
    const typing = this.typingUsers.get(taskId);
    if (typing) {
      typing.delete(userId);
      if (typing.size === 0) {
        this.typingUsers.delete(taskId);
      }
    }
    return this.getTypingUsers(taskId);
  }

  getTypingUsers(taskId: string): PresenceUser[] {
    const typing = this.typingUsers.get(taskId);
    if (!typing) return [];

    const now = Date.now();
    const active: PresenceUser[] = [];

    for (const [userId, record] of Array.from(typing.entries())) {
      if (record.expiresAt > now) {
        active.push(record.user);
      } else {
        typing.delete(userId);
      }
    }

    if (typing.size === 0) {
      this.typingUsers.delete(taskId);
    }

    return active;
  }
}
