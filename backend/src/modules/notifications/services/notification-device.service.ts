import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';

@Injectable()
export class NotificationDeviceService {
  constructor(private readonly prisma: PrismaService) {}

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
    },
  ) {
    const providerType =
      dto.providerType || (dto.platform === 'WEB' ? 'WEB_PUSH' : dto.platform === 'IOS' ? 'APNS' : 'FCM');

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
        status: 'ACTIVE',
      },
    });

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
