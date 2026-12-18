import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { NotificationUsageService } from './notification-usage.service';
import { assertPublicDestination, NetGuardError } from '../../integrations-hub/core/net-guard';

export const MAX_ACTIVE_DEVICES = 20;

@Injectable()
export class NotificationDeviceService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly usage?: NotificationUsageService,
  ) {}

  async registerDevice(
    userId: string,
    dto: {
      platform: 'WEB' | 'ANDROID' | 'IOS';
      providerType?: 'WEB_PUSH' | 'FCM' | 'APNS';
      token: string;
      endpoint?: string;
      p256dh?: string;
      authSecret?: string;
      deviceName?: string;
      deviceModel?: string;
      osVersion?: string;
      appVersion?: string;
      sessionId?: string;
      installationId?: string;
      environment?: string;
    },
  ) {
    // Android and iOS app instances register FCM tokens (the Firebase SDK
    // returns one on both). APNS is only kept for older clients that say so.
    const providerType = dto.providerType || (dto.platform === 'WEB' ? 'WEB_PUSH' : 'FCM');
    if (dto.platform === 'WEB' && providerType !== 'WEB_PUSH') {
      throw new BadRequestException({ code: 'INVALID_PROVIDER', message: 'Browser registrations must use Web Push.' });
    }
    if (dto.platform !== 'WEB' && providerType === 'WEB_PUSH') {
      throw new BadRequestException({ code: 'INVALID_PROVIDER', message: 'App registrations must use FCM.' });
    }
    if (dto.platform === 'WEB') {
      if (!dto.endpoint || !dto.p256dh || !dto.authSecret) {
        throw new BadRequestException({ code: 'INVALID_SUBSCRIPTION', message: 'A browser subscription needs its endpoint and keys.' });
      }
      try {
        await assertPublicDestination(dto.endpoint);
      } catch (err) {
        throw new BadRequestException({
          code: err instanceof NetGuardError ? err.code : 'INVALID_SUBSCRIPTION',
          message:
            err instanceof Error
              ? err.message
              : 'The push endpoint must be a valid public HTTPS URL.',
        });
      }
    }
    const installationId = dto.installationId?.trim() || null;
    const environment = ['development', 'staging', 'production'].includes(String(dto.environment)) ? String(dto.environment) : 'production';

    const device = await this.prisma.notificationDeviceToken.upsert({
      where: { token: dto.token },
      update: {
        userId,
        sessionId: dto.sessionId || null,
        platform: dto.platform,
        providerType,
        endpoint: dto.endpoint || null,
        p256dh: dto.p256dh || null,
        authSecret: dto.authSecret || null,
        deviceName: dto.deviceName || null,
        deviceModel: dto.deviceModel || null,
        osVersion: dto.osVersion || null,
        appVersion: dto.appVersion || null,
        installationId,
        environment,
        status: 'ACTIVE',
        lastSeenAt: new Date(),
      },
      create: {
        userId,
        sessionId: dto.sessionId || null,
        platform: dto.platform,
        providerType,
        token: dto.token,
        endpoint: dto.endpoint || null,
        p256dh: dto.p256dh || null,
        authSecret: dto.authSecret || null,
        deviceName: dto.deviceName || null,
        deviceModel: dto.deviceModel || null,
        osVersion: dto.osVersion || null,
        appVersion: dto.appVersion || null,
        installationId,
        environment,
        status: 'ACTIVE',
      },
    });

    // One app instance keeps one active registration: when the token rotates,
    // the previous token of the same installation stops being targeted.
    if (installationId) {
      await this.prisma.notificationDeviceToken.updateMany({
        where: { installationId, platform: dto.platform, status: 'ACTIVE', id: { not: device.id } },
        data: { status: 'REVOKED' },
      });
    }
    await this.enforceDeviceCap(userId);

    if (dto.platform === 'WEB' && dto.endpoint && dto.p256dh && dto.authSecret) {
      await this.prisma.pushSubscription.upsert({
        where: { endpoint: dto.endpoint },
        update: {
          userId,
          sessionId: dto.sessionId || null,
          platform: 'WEB',
          p256dh: dto.p256dh,
          auth: dto.authSecret,
          status: 'ACTIVE',
        },
        create: {
          userId,
          sessionId: dto.sessionId || null,
          platform: 'WEB',
          endpoint: dto.endpoint,
          p256dh: dto.p256dh,
          auth: dto.authSecret,
          status: 'ACTIVE',
        },
      });
    }

    return {
      id: device.id,
      platform: device.platform,
      providerType: device.providerType,
      deviceName: device.deviceName,
      deviceModel: device.deviceModel,
      osVersion: device.osVersion,
      appVersion: device.appVersion,
      status: device.status,
      lastSeenAt: device.lastSeenAt,
      createdAt: device.createdAt,
    };
  }

  /** Keeps the newest MAX_ACTIVE_DEVICES active registrations per person. */
  private async enforceDeviceCap(userId: string) {
    const active = await this.prisma.notificationDeviceToken.findMany({
      where: { userId, status: 'ACTIVE' },
      orderBy: { lastSeenAt: 'desc' },
      select: { id: true },
    });
    const overflow = active.slice(MAX_ACTIVE_DEVICES).map((d) => d.id);
    if (overflow.length) {
      await this.prisma.notificationDeviceToken.updateMany({ where: { id: { in: overflow } }, data: { status: 'EXPIRED' } });
    }
  }

  /**
   * App receipt: the app reports that a push reached it. This is the only
   * thing that moves a push delivery to DELIVERED, and only for the
   * recipient's own deliveries.
   */
  async confirmPushReceipt(userId: string, deliveryId: string) {
    const delivery = await this.prisma.notificationDelivery.findFirst({
      where: { id: deliveryId, userId, channel: { in: ['MOBILE_PUSH', 'WEB_PUSH'] } },
      select: { id: true, status: true, workspaceId: true, channel: true },
    });
    if (!delivery) {
      throw new NotFoundException({ code: 'DELIVERY_NOT_FOUND', message: 'Delivery not found.' });
    }
    if (!['ACCEPTED', 'SENT'].includes(delivery.status)) {
      return { confirmed: delivery.status === 'DELIVERED' || delivery.status === 'READ', status: delivery.status };
    }
    const updated = await this.prisma.notificationDelivery.updateMany({
      where: { id: delivery.id, status: { in: ['ACCEPTED', 'SENT'] } },
      data: { status: 'DELIVERED', deliveredAt: new Date() },
    });
    if (updated.count > 0) {
      await this.usage?.recordOutcomeCounter(delivery.workspaceId, delivery.channel, 'DELIVERED').catch(() => null);
    }
    return { confirmed: true, status: 'DELIVERED' };
  }

  async listUserDevices(userId: string) {
    return this.prisma.notificationDeviceToken.findMany({
      where: { userId, status: { not: 'REVOKED' } },
      orderBy: { lastSeenAt: 'desc' },
      select: {
        id: true,
        platform: true,
        providerType: true,
        deviceName: true,
        deviceModel: true,
        osVersion: true,
        appVersion: true,
        environment: true,
        status: true,
        lastSeenAt: true,
        createdAt: true,
      },
    });
  }

  async removeUserDevice(userId: string, idOrToken: string) {
    const existing = await this.prisma.notificationDeviceToken.findFirst({
      where: { userId, OR: [{ id: idOrToken }, { token: idOrToken }] },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'DEVICE_NOT_FOUND', message: 'Device registration not found.' });
    }
    await this.prisma.notificationDeviceToken.update({
      where: { id: existing.id },
      data: { status: 'REVOKED' },
    });
    if (existing.endpoint) {
      await this.prisma.pushSubscription.updateMany({
        where: { userId, endpoint: existing.endpoint },
        data: { status: 'REVOKED' },
      });
    }
    return { removed: true };
  }

  async revokeSessionDevices(userId: string, sessionId: string) {
    await Promise.all([
      this.prisma.notificationDeviceToken.updateMany({
        where: { userId, sessionId, status: 'ACTIVE' },
        data: { status: 'REVOKED' },
      }),
      this.prisma.pushSubscription.updateMany({
        where: { userId, sessionId, status: 'ACTIVE' },
        data: { status: 'REVOKED' },
      }),
    ]);
  }
}
