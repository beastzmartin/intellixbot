import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  ConnectedSocket,
  MessageBody,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import {
  SubscriptionService,
  parseSocketChannel,
  toWorkspaceQualifiedRoom,
} from '../services/subscription.service';
import { PresenceService, PresenceUser } from '../services/presence.service';
import { OutboxService } from '../../events/services/outbox.service';
import { DomainEvent } from '../../events/interfaces/domain-event.interface';
import { isLocalDevEnvironment } from '../../auth/auth.constants';
import { requestAuthContext } from '../../auth/request-auth-context';
import { WorkspaceAuthPolicyService } from '../../auth/services/workspace-auth-policy.service';
import { SessionService } from '../../auth/services/session.service';
import { PrismaService } from '../../../core/database/prisma.service';

interface AuthenticatedSocket extends Socket {
  data: {
    user: {
      id: string;
      displayName?: string;
      avatarUrl?: string | null;
      sessionId: string;
    };
    channelRooms?: Record<string, string>;
  };
}

import { isOriginExplicitlyAllowed, parseCorsAllowedOrigins } from '../../../config/cors-policy.util';
import { resolveJwtAccessSecret } from '../../../config/jwt-secret.util';
import { isLocalRuntime } from '../../../config/runtime-mode';

function isRealtimeOriginPermitted(origin: string | undefined): boolean {
  if (!origin) return true;
  const raw =
    process.env.CORS_ALLOWED_ORIGINS !== undefined
      ? process.env.CORS_ALLOWED_ORIGINS
      : isLocalRuntime()
        ? 'http://localhost:3000'
        : '';
  const allowed = parseCorsAllowedOrigins(raw, { throwOnInvalid: false });
  return isOriginExplicitlyAllowed(origin, allowed);
}

function validateRealtimeOrigin(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
) {
  return callback(null, isRealtimeOriginPermitted(origin));
}

function validateRealtimeRequest(
  req: { headers?: Record<string, string | string[] | undefined> },
  callback: (err: string | null | undefined, success: boolean) => void,
) {
  const rawOrigin = req?.headers?.origin;
  const origin = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
  if (isRealtimeOriginPermitted(origin)) {
    return callback(null, true);
  }
  return callback('WebSocket origin not allowed by CORS policy.', false);
}

@WebSocketGateway({
  cors: {
    origin: validateRealtimeOrigin,
    credentials: true,
  },
  allowRequest: validateRealtimeRequest,
  namespace: '/realtime',
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly jwtSecret: string;

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly subscriptionService: SubscriptionService,
    private readonly presenceService: PresenceService,
    private readonly outboxService: OutboxService,
    private readonly prisma: PrismaService,
    @Optional() private readonly signInPolicy?: WorkspaceAuthPolicyService,
  ) {
    this.jwtSecret = resolveJwtAccessSecret(this.configService);

    // Subscribe to all domain events published via the transactional outbox
    this.outboxService.subscribe('*', async (event: DomainEvent) => {
      this.routeDomainEvent(event);
    });
  }

  async handleConnection(client: Socket) {
    try {
      const origin = client.handshake.headers?.origin;
      if (typeof origin === 'string' && origin.trim().length > 0) {
        const configuredAllowed = this.configService.get<string[]>('app.cors.allowedOrigins', []);
        const envRaw =
          process.env.CORS_ALLOWED_ORIGINS !== undefined
            ? process.env.CORS_ALLOWED_ORIGINS
            : isLocalRuntime()
              ? 'http://localhost:3000'
              : '';
        const allowed =
          configuredAllowed.length > 0
            ? configuredAllowed
            : parseCorsAllowedOrigins(envRaw, { throwOnInvalid: false });
        if (!isOriginExplicitlyAllowed(origin, allowed)) {
          this.logger.warn(`WebSocket connection rejected: Origin ${origin} not allowed [socket=${client.id}]`);
          client.disconnect(true);
          return;
        }
      }

      const token =
        client.handshake.auth?.token ||
        client.handshake.headers?.authorization?.replace(/^Bearer\s+/i, '');

      if (!token) {
        this.logger.warn(`Connection rejected: Missing token [socket=${client.id}]`);
        client.disconnect(true);
        return;
      }

      const payload = this.jwtService.verify(token, { secret: this.jwtSecret });
      let session = null;
      try {
        session = await this.prisma.session.findUnique({
          where: { id: payload.sessionId },
          include: { user: true },
        });
      } catch (err) {
        if (!isLocalDevEnvironment()) throw err;
      }
      if (!session && isLocalDevEnvironment()) {
        session = SessionService.getDevSession(payload.sessionId) || null;
      }

      // A valid signature is not enough: signed-out, expired, deleted, or suspended accounts must not connect
      if (
        !session ||
        session.revokedAt ||
        new Date() > session.expiresAt ||
        session.user.deletedAt ||
        session.user.status !== 'ACTIVE'
      ) {
        this.logger.warn(`Connection rejected: Inactive session [socket=${client.id}]`);
        client.disconnect(true);
        return;
      }

      const user = session.user;

      (client as AuthenticatedSocket).data = {
        user: {
          id: user.id,
          displayName: user.displayName || 'Collaborator',
          avatarUrl: user.avatarUrl || null,
          sessionId: payload.sessionId,
        },
      };

      // Auto-join personal user channel
      client.join(`user:${user.id}`);
      this.presenceService.userConnected(user.id);

      client.emit('connection.ready', {
        userId: user.id,
        sessionId: payload.sessionId,
        serverTime: new Date().toISOString(),
      });

      this.logger.log(`WebSocket client authenticated: ${user.id} [socket=${client.id}]`);
    } catch (err: any) {
      this.logger.warn(`Authentication failed [socket=${client.id}]: ${err.message}`);
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    const user = (client as AuthenticatedSocket).data?.user;
    if (user) {
      this.presenceService.userDisconnected(user.id);
      this.logger.log(`Client disconnected: ${user.id} [socket=${client.id}]`);
    }
  }

  @SubscribeMessage('subscribe')
  async handleSubscribe(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { channel: string },
  ) {
    const user = client.data?.user;
    if (!user) return { error: 'UNAUTHORIZED' };

    try {
      // Re-check the session so revocation and workspace sign-in policies also govern live updates
      const session =
        (await this.prisma.session
          .findUnique({ where: { id: user.sessionId }, include: { user: true } })
          .catch(() => null)) ||
        (isLocalDevEnvironment() ? SessionService.getDevSession(user.sessionId) : null);
      if (!session || session.revokedAt || new Date() > session.expiresAt || session.user.status !== 'ACTIVE') {
        client.disconnect(true);
        return { error: 'UNAUTHORIZED' };
      }
      const sub = await requestAuthContext.run({ user: session.user, session }, async () => {
        const result = await this.subscriptionService.authorizeSubscriptionDetailed(user.id, data.channel);
        if (result.workspaceId) await this.signInPolicy?.assertSatisfied(user.id, result.workspaceId);
        return result;
      });
      client.join(sub.roomName);
      client.data.channelRooms = client.data.channelRooms || {};
      client.data.channelRooms[data.channel] = sub.roomName;
      this.logger.debug(`User ${user.id} subscribed to ${sub.roomName} (requested=${data.channel})`);
      return { success: true, channel: data.channel, room: sub.roomName };
    } catch (err: any) {
      this.logger.warn(`User ${user.id} subscription denied to ${data.channel}: ${err.message}`);
      return { error: 'SUBSCRIPTION_DENIED', message: err.message };
    }
  }

  @SubscribeMessage('unsubscribe')
  handleUnsubscribe(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { channel: string },
  ) {
    const mapped = client.data?.channelRooms?.[data.channel];
    if (mapped) {
      client.leave(mapped);
      delete client.data.channelRooms![data.channel];
    }
    const parsed = parseSocketChannel(data.channel);
    if (parsed && ['project', 'task', 'department'].includes(parsed.scope)) {
      const suffix = `:${parsed.scope}:${parsed.id}`;
      for (const r of Array.from(client.rooms || [])) {
        if (r === data.channel || r.endsWith(suffix)) {
          client.leave(r);
        }
      }
    } else {
      client.leave(data.channel);
    }
    return { success: true, channel: data.channel };
  }

  private resolveSubscribedTaskRoom(client: AuthenticatedSocket, taskId: string): string | null {
    const mapped = client.data?.channelRooms?.[`task:${taskId}`];
    if (mapped && client.rooms?.has(mapped)) return mapped;
    for (const r of Array.from(client.rooms || [])) {
      if (r.startsWith('ws:') && r.endsWith(`:task:${taskId}`)) {
        return r;
      }
    }
    return null;
  }

  @SubscribeMessage('viewing:start')
  handleViewingStart(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { taskId: string },
  ) {
    const user = client.data?.user;
    if (!user || !data.taskId) return;
    const room = this.resolveSubscribedTaskRoom(client, data.taskId);
    if (!room) return;

    const presenceUser: PresenceUser = {
      id: user.id,
      displayName: user.displayName || 'Collaborator',
      avatarUrl: user.avatarUrl,
    };

    const viewers = this.presenceService.setTaskViewer(data.taskId, presenceUser);
    this.server.to(room).emit('task.viewers.changed', {
      taskId: data.taskId,
      viewers,
    });
  }

  @SubscribeMessage('viewing:stop')
  handleViewingStop(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { taskId: string },
  ) {
    const user = client.data?.user;
    if (!user || !data.taskId) return;
    const room = this.resolveSubscribedTaskRoom(client, data.taskId);
    if (!room) return;

    const viewers = this.presenceService.removeTaskViewer(data.taskId, user.id);
    this.server.to(room).emit('task.viewers.changed', {
      taskId: data.taskId,
      viewers,
    });
  }

  @SubscribeMessage('typing:start')
  handleTypingStart(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { taskId: string },
  ) {
    const user = client.data?.user;
    if (!user || !data.taskId) return;
    const room = this.resolveSubscribedTaskRoom(client, data.taskId);
    if (!room) return;

    const presenceUser: PresenceUser = {
      id: user.id,
      displayName: user.displayName || 'Collaborator',
      avatarUrl: user.avatarUrl,
    };

    const typingUsers = this.presenceService.setTyping(data.taskId, presenceUser);
    this.server.to(room).emit('comment.typing.changed', {
      taskId: data.taskId,
      typingUsers,
    });
  }

  @SubscribeMessage('typing:stop')
  handleTypingStop(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { taskId: string },
  ) {
    const user = client.data?.user;
    if (!user || !data.taskId) return;
    const room = this.resolveSubscribedTaskRoom(client, data.taskId);
    if (!room) return;

    const typingUsers = this.presenceService.clearTyping(data.taskId, user.id);
    this.server.to(room).emit('comment.typing.changed', {
      taskId: data.taskId,
      typingUsers,
    });
  }

  @SubscribeMessage('ping')
  handlePing() {
    return { pong: Date.now() };
  }

  /**
   * Intelligently broadcast a domain event to authorized client rooms without leaking confidential payloads.
   */
  private routeDomainEvent(event: DomainEvent) {
    if (!this.server) return;

    const visibility = event.data?.visibility || event.data?.projectVisibility;
    const isRestrictedScope =
      visibility === 'PRIVATE' || visibility === 'RESTRICTED' || visibility === 'INTERNAL_ONLY';

    // Targeted invalidation envelope minimizing confidential payload exposure across broad rooms
    const workspaceEnvelope: DomainEvent = {
      eventId: event.eventId,
      eventType: event.eventType,
      eventVersion: event.eventVersion,
      occurredAt: event.occurredAt,
      workspaceId: event.workspaceId,
      resourceType: event.resourceType,
      resourceId: event.resourceId,
      resourceVersion: event.resourceVersion,
      correlationId: event.correlationId,
      data: {
        workspaceId: event.workspaceId,
        resourceType: event.resourceType,
        resourceId: event.resourceId,
        projectId: event.data?.projectId || null,
        departmentId: event.data?.departmentId || null,
        branchId: event.data?.branchId || null,
        permissionRevision: event.data?.permissionRevision,
        invalidationOnly: true,
      },
    };

    // 1. Broadcast to workspace room only for non-private/non-restricted events
    // One person's permission change concerns only that person; broadcasting it made every open
    // client reload and cancel its own requests
    const isPersonalPermissionChange =
      event.eventType === 'permissions.changed' &&
      Boolean(event.data?.recipientUserId || event.data?.affectedUserId);
    const isPersonalNotificationEvent = event.eventType.startsWith('notification.');
    if (event.workspaceId && !isRestrictedScope && !isPersonalPermissionChange && !isPersonalNotificationEvent) {
      this.server.to(`workspace:${event.workspaceId}`).emit(event.eventType, workspaceEnvelope);
    }

    // 2. Resource-specific channels are strictly workspace-qualified (never bare legacy rooms)
    if (event.workspaceId && event.resourceId) {
      if (event.resourceType === 'task') {
        this.server
          .to(toWorkspaceQualifiedRoom(event.workspaceId, 'task', event.resourceId))
          .emit(event.eventType, event);
      } else if (event.resourceType === 'project') {
        this.server
          .to(toWorkspaceQualifiedRoom(event.workspaceId, 'project', event.resourceId))
          .emit(event.eventType, event);
      } else if (event.resourceType === 'department') {
        this.server
          .to(toWorkspaceQualifiedRoom(event.workspaceId, 'department', event.resourceId))
          .emit(event.eventType, event);
      }
    }

    // 3. Direct user notification / revocation channel
    const targetUserId = event.data?.recipientUserId || event.data?.affectedUserId;
    if (targetUserId) {
      this.server.to(`user:${targetUserId}`).emit(event.eventType, event);
    } else if (
      (event.eventType.startsWith('attendance.') || event.eventType.startsWith('leave.')) &&
      event.data?.userId
    ) {
      this.server.to(`user:${event.data.userId}`).emit(event.eventType, workspaceEnvelope);
    }

    // 4. Revoke or reauthorize active socket room subscriptions automatically on lifecycle/permission changes
    if (event.eventType === 'permissions.changed' && event.workspaceId) {
      const reason = String(event.data?.reason || 'PERMISSIONS_UPDATED');
      const fullRevoke = [
        'MEMBERSHIP_REVOKED',
        'MEMBERSHIP_SUSPENDED',
        'GUEST_EXPIRED',
        'ORG_SUSPENDED',
        'ORG_REMOVED',
      ].includes(reason);

      if (targetUserId && fullRevoke) {
        void this.revokeUserWorkspaceSubscriptions(targetUserId, event.workspaceId, reason);
      } else if (targetUserId) {
        void this.reauthorizeUserWorkspaceSubscriptions(targetUserId, event.workspaceId, reason);
      } else {
        void this.reauthorizeWorkspaceRoomSubscribers(event.workspaceId, reason);
      }
    } else if (
      ['project.member.removed', 'project.member.updated'].includes(event.eventType) &&
      event.workspaceId &&
      targetUserId
    ) {
      void this.reauthorizeUserWorkspaceSubscriptions(targetUserId, event.workspaceId, 'PROJECT_ACCESS_REVOKED');
    }
  }

  /**
   * Revoke subscriptions and force-eject affected sockets from workspace rooms on revocation.
   */
  async revokeUserSubscriptions(userId: string, reason = 'MEMBERSHIP_REVOKED') {
    if (!this.server) return;
    this.server.to(`user:${userId}`).emit('permissions.revoked', {
      reason,
      revokedAt: new Date().toISOString(),
    });
  }

  private clearSocketTaskPresence(userId: string, room: string) {
    const parsed = parseSocketChannel(room);
    if (parsed?.scope === 'task') {
      this.presenceService.removeTaskViewer(parsed.id, userId);
      this.presenceService.clearTyping(parsed.id, userId);
    }
  }

  async revokeUserWorkspaceSubscriptions(
    userId: string,
    workspaceId: string,
    reason = 'MEMBERSHIP_REVOKED',
  ) {
    if (!this.server) return;
    const sockets = await this.server.in(`user:${userId}`).fetchSockets().catch(() => []);
    const wsPrefix = `workspace:${workspaceId}`;
    const scopedPrefix = `ws:${workspaceId}:`;
    for (const sock of sockets) {
      const evicted: string[] = [];
      for (const room of Array.from(sock.rooms || [])) {
        if (room === wsPrefix || room.startsWith(scopedPrefix)) {
          sock.leave(room);
          evicted.push(room);
          this.clearSocketTaskPresence(userId, room);
        }
      }
      sock.emit('permissions.revoked', {
        workspaceId,
        reason,
        revokedRooms: evicted,
        revokedAt: new Date().toISOString(),
      });
    }
  }

  /**
   * Re-checks every subscribed room for this user inside `workspaceId` and evicts ONLY rooms
   * they are no longer authorized to access (leaving other rooms and other workspaces intact).
   */
  async reauthorizeUserWorkspaceSubscriptions(
    userId: string,
    workspaceId: string,
    reason = 'PERMISSIONS_UPDATED',
  ) {
    if (!this.server) return;
    const sockets = await this.server.in(`user:${userId}`).fetchSockets().catch(() => []);
    const wsPrefix = `workspace:${workspaceId}`;
    const scopedPrefix = `ws:${workspaceId}:`;
    for (const sock of sockets) {
      const evicted: string[] = [];
      for (const room of Array.from(sock.rooms || [])) {
        if (room !== wsPrefix && !room.startsWith(scopedPrefix)) continue;
        const stillOk = await this.subscriptionService
          .authorizeSubscriptionDetailed(userId, room)
          .then(() => true)
          .catch(() => false);
        if (!stillOk) {
          sock.leave(room);
          evicted.push(room);
          this.clearSocketTaskPresence(userId, room);
        }
      }
      if (evicted.length > 0) {
        sock.emit('permissions.revoked', {
          workspaceId,
          reason,
          revokedRooms: evicted,
          revokedAt: new Date().toISOString(),
        });
      }
    }
  }

  private async reauthorizeWorkspaceRoomSubscribers(workspaceId: string, reason = 'PERMISSIONS_UPDATED') {
    if (!this.server) return;
    const sockets = await this.server.in(`workspace:${workspaceId}`).fetchSockets().catch(() => []);
    const seenUsers = new Set<string>();
    for (const sock of sockets) {
      const uid = sock.data?.user?.id;
      if (uid && !seenUsers.has(uid)) {
        seenUsers.add(uid);
        await this.reauthorizeUserWorkspaceSubscriptions(uid, workspaceId, reason);
      }
    }
  }
}
