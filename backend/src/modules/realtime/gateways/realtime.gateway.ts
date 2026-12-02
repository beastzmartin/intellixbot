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
import { SubscriptionService } from '../services/subscription.service';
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
  };
}

@WebSocketGateway({
  cors: {
    origin: '*',
    credentials: true,
  },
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
    this.jwtSecret = this.configService.get<string>(
      'auth.jwtSecret',
      'dev_test_jwt_access_token_secret_strictly_32_chars',
    );

    // Subscribe to all domain events published via the transactional outbox
    this.outboxService.subscribe('*', async (event: DomainEvent) => {
      this.routeDomainEvent(event);
    });
  }

  async handleConnection(client: Socket) {
    try {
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

      // A valid signature is not enough: signed-out, expired, or suspended accounts must not connect
      if (
        !session ||
        session.revokedAt ||
        new Date() > session.expiresAt ||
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
      if (!session || session.revokedAt || new Date() > session.expiresAt) {
        client.disconnect(true);
        return { error: 'UNAUTHORIZED' };
      }
      await requestAuthContext.run({ user: session.user, session }, async () => {
        const [scope, id] = String(data.channel || '').split(':');
        if (scope === 'workspace' && id) await this.signInPolicy?.assertSatisfied(user.id, id);
        await this.subscriptionService.authorizeSubscription(user.id, data.channel);
      });
      client.join(data.channel);
      this.logger.debug(`User ${user.id} subscribed to ${data.channel}`);
      return { success: true, channel: data.channel };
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
    client.leave(data.channel);
    return { success: true, channel: data.channel };
  }

  @SubscribeMessage('viewing:start')
  handleViewingStart(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { taskId: string },
  ) {
    const user = client.data?.user;
    if (!user || !data.taskId || !client.rooms?.has(`task:${data.taskId}`)) return;

    const presenceUser: PresenceUser = {
      id: user.id,
      displayName: user.displayName || 'Collaborator',
      avatarUrl: user.avatarUrl,
    };

    const viewers = this.presenceService.setTaskViewer(data.taskId, presenceUser);
    this.server.to(`task:${data.taskId}`).emit('task.viewers.changed', {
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
    if (!user || !data.taskId || !client.rooms?.has(`task:${data.taskId}`)) return;

    const viewers = this.presenceService.removeTaskViewer(data.taskId, user.id);
    this.server.to(`task:${data.taskId}`).emit('task.viewers.changed', {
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
    if (!user || !data.taskId || !client.rooms?.has(`task:${data.taskId}`)) return;

    const presenceUser: PresenceUser = {
      id: user.id,
      displayName: user.displayName || 'Collaborator',
      avatarUrl: user.avatarUrl,
    };

    const typingUsers = this.presenceService.setTyping(data.taskId, presenceUser);
    this.server.to(`task:${data.taskId}`).emit('comment.typing.changed', {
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
    if (!user || !data.taskId || !client.rooms?.has(`task:${data.taskId}`)) return;

    const typingUsers = this.presenceService.clearTyping(data.taskId, user.id);
    this.server.to(`task:${data.taskId}`).emit('comment.typing.changed', {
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

    // 2. Resource-specific channels (pre-authorized via SubscriptionService)
    if (event.resourceType === 'task' && event.resourceId) {
      this.server.to(`task:${event.resourceId}`).emit(event.eventType, event);
    } else if (event.resourceType === 'project' && event.resourceId) {
      this.server.to(`project:${event.resourceId}`).emit(event.eventType, event);
    } else if (event.resourceType === 'department' && event.resourceId) {
      this.server.to(`department:${event.resourceId}`).emit(event.eventType, event);
    }

    // 3. Direct user notification / revocation channel
    const targetUserId = event.data?.recipientUserId || event.data?.affectedUserId;
    if (targetUserId) {
      this.server.to(`user:${targetUserId}`).emit(event.eventType, event);
    }

    // 4. Revoke active socket room subscriptions automatically when permissions/membership change or revoke
    if (
      event.eventType === 'permissions.changed' &&
      targetUserId &&
      event.workspaceId &&
      ['MEMBERSHIP_REVOKED', 'MEMBERSHIP_SUSPENDED', 'ROLE_REVOKED', 'GUEST_EXPIRED'].includes(
        String(event.data?.reason || ''),
      )
    ) {
      void this.revokeUserWorkspaceSubscriptions(
        targetUserId,
        event.workspaceId,
        String(event.data?.reason || 'MEMBERSHIP_REVOKED'),
      );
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

  async revokeUserWorkspaceSubscriptions(
    userId: string,
    workspaceId: string,
    reason = 'MEMBERSHIP_REVOKED',
  ) {
    if (!this.server) return;
    const sockets = await this.server.in(`user:${userId}`).fetchSockets().catch(() => []);
    for (const sock of sockets) {
      for (const room of Array.from(sock.rooms || [])) {
        if (
          room === `workspace:${workspaceId}` ||
          room.startsWith('project:') ||
          room.startsWith('task:') ||
          room.startsWith('department:')
        ) {
          sock.leave(room);
        }
      }
      sock.emit('permissions.revoked', {
        workspaceId,
        reason,
        revokedAt: new Date().toISOString(),
      });
    }
  }
}
