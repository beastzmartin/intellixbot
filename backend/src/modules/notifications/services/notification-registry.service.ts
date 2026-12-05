import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import {
  CORE_NOTIFICATION_EVENTS,
  normalizeNotificationEventKey,
} from '../constants/notification-event-registry';
import { NotificationEventDescriptor } from '../constants/notification.types';

@Injectable()
export class NotificationRegistryService implements OnModuleInit {
  private readonly logger = new Logger(NotificationRegistryService.name);
  private readonly registry = new Map<string, NotificationEventDescriptor>();

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {
    for (const def of CORE_NOTIFICATION_EVENTS) {
      this.registry.set(def.eventKey, def);
    }
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.syncEventsToDatabase();
    } catch (err) {
      this.logger.warn(`Notification event registry sync deferred: ${(err as Error).message}`);
    }
  }

  /**
   * Extensible hook allowing future modules (HRM, Attendance, Payroll, CRM, etc.)
   * to register notification events dynamically without modifying core delivery pipelines.
   */
  registerModuleEvents(events: NotificationEventDescriptor[]): void {
    for (const ev of events) {
      this.registry.set(ev.eventKey, ev);
    }
    this.syncEventsToDatabase().catch((err) =>
      this.logger.warn(`Async event sync error: ${(err as Error).message}`),
    );
  }

  getDescriptor(eventKey: string): NotificationEventDescriptor | undefined {
    const canonicalKey = normalizeNotificationEventKey(eventKey);
    return this.registry.get(canonicalKey) || this.registry.get(eventKey);
  }

  listDescriptors(includeInactive = false): NotificationEventDescriptor[] {
    return Array.from(this.registry.values()).filter(
      (ev) => includeInactive || ev.isImplemented !== false,
    );
  }

  async syncEventsToDatabase(): Promise<void> {
    if (this.devStore?.isDevModeActive()) return;
    let sort = 1;
    for (const ev of this.registry.values()) {
      await this.prisma.notificationEventDefinition.upsert({
        where: { eventKey: ev.eventKey },
        create: {
          eventKey: ev.eventKey,
          displayName: ev.displayName,
          description: ev.description,
          module: ev.module,
          category: ev.category,
          defaultPriority: ev.defaultPriority,
          availableChannels: JSON.stringify(ev.availableChannels),
          defaultChannels: JSON.stringify(ev.defaultChannels),
          defaultRecipients: JSON.stringify(ev.defaultRecipients),
          availableVariables: JSON.stringify(ev.availableVariables),
          classification: ev.classification,
          defaultEnabled: ev.defaultEnabled,
          supportedOptions: JSON.stringify(ev.supportedOptions || {}),
          isPlatformEnabled: true,
          isPlatformMandatory: Boolean(ev.isPlatformMandatory),
          isImplemented: ev.isImplemented !== false,
          isActive: ev.isImplemented !== false,
          sortOrder: sort++,
        },
        update: {
          displayName: ev.displayName,
          description: ev.description,
          module: ev.module,
          category: ev.category,
          availableChannels: JSON.stringify(ev.availableChannels),
          availableVariables: JSON.stringify(ev.availableVariables),
          supportedOptions: JSON.stringify(ev.supportedOptions || {}),
          isImplemented: ev.isImplemented !== false,
        },
      });
    }
  }

  async listEvents(filter?: { module?: string; search?: string; includeInactive?: boolean }) {
    try {
      const rows = await this.prisma.notificationEventDefinition.findMany({
        where: {
          ...(filter?.module ? { module: filter.module } : {}),
          ...(filter?.includeInactive ? {} : { isImplemented: true }),
          ...(filter?.search
            ? {
                OR: [
                  { eventKey: { contains: filter.search, mode: 'insensitive' } },
                  { displayName: { contains: filter.search, mode: 'insensitive' } },
                  { description: { contains: filter.search, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        orderBy: [{ sortOrder: 'asc' }, { eventKey: 'asc' }],
      });
      if (rows.length > 0) {
        return rows.map((r) => this.hydrateRow(r));
      }
    } catch {
      // Fallback to in-memory registry if DB unavailable
    }

    return this.listDescriptors(Boolean(filter?.includeInactive))
      .filter((ev) => !filter?.module || ev.module === filter.module)
      .filter(
        (ev) =>
          !filter?.search ||
          ev.eventKey.toLowerCase().includes(filter.search.toLowerCase()) ||
          ev.displayName.toLowerCase().includes(filter.search.toLowerCase()),
      )
      .map((ev, idx) => ({
        id: ev.eventKey,
        eventKey: ev.eventKey,
        displayName: ev.displayName,
        description: ev.description,
        module: ev.module,
        category: ev.category,
        defaultPriority: ev.defaultPriority,
        availableChannels: ev.availableChannels,
        defaultChannels: ev.defaultChannels,
        defaultRecipients: ev.defaultRecipients,
        availableVariables: ev.availableVariables,
        classification: ev.classification,
        defaultEnabled: ev.defaultEnabled,
        supportedOptions: ev.supportedOptions,
        isPlatformEnabled: true,
        isPlatformMandatory: Boolean(ev.isPlatformMandatory),
        isImplemented: ev.isImplemented !== false,
        isActive: ev.isImplemented !== false,
        sortOrder: idx + 1,
      }));
  }

  async getEvent(eventKey: string) {
    const canonicalKey = normalizeNotificationEventKey(eventKey) || eventKey;
    try {
      const row = await this.prisma.notificationEventDefinition.findUnique({
        where: { eventKey: canonicalKey },
      });
      if (row) return this.hydrateRow(row);
    } catch {
      // Fallback
    }
    const ev = this.registry.get(canonicalKey);
    if (!ev) return null;
    return {
      id: ev.eventKey,
      ...ev,
      isPlatformEnabled: true,
      isPlatformMandatory: Boolean(ev.isPlatformMandatory),
      isImplemented: ev.isImplemented !== false,
      isActive: ev.isImplemented !== false,
      sortOrder: 0,
    };
  }

  async updatePlatformEvent(
    eventKey: string,
    patch: {
      isPlatformEnabled?: boolean;
      isPlatformMandatory?: boolean;
      classification?: 'MANDATORY' | 'OPTIONAL';
      defaultEnabled?: boolean;
      defaultPriority?: string;
      defaultChannels?: string[];
      availableChannels?: string[];
    },
  ) {
    const canonicalKey = normalizeNotificationEventKey(eventKey) || eventKey;
    const existing = await this.prisma.notificationEventDefinition.findUnique({
      where: { eventKey: canonicalKey },
    });
    if (!existing) return null;

    const updated = await this.prisma.notificationEventDefinition.update({
      where: { eventKey: canonicalKey },
      data: {
        ...(patch.isPlatformEnabled !== undefined ? { isPlatformEnabled: patch.isPlatformEnabled } : {}),
        ...(patch.isPlatformMandatory !== undefined
          ? {
              isPlatformMandatory: patch.isPlatformMandatory,
              classification: patch.isPlatformMandatory ? 'MANDATORY' : patch.classification || existing.classification,
            }
          : {}),
        ...(patch.classification !== undefined && patch.isPlatformMandatory === undefined
          ? { classification: patch.classification }
          : {}),
        ...(patch.defaultEnabled !== undefined ? { defaultEnabled: patch.defaultEnabled } : {}),
        ...(patch.defaultPriority !== undefined ? { defaultPriority: patch.defaultPriority } : {}),
        ...(patch.defaultChannels !== undefined
          ? { defaultChannels: JSON.stringify(patch.defaultChannels) }
          : {}),
        ...(patch.availableChannels !== undefined
          ? { availableChannels: JSON.stringify(patch.availableChannels) }
          : {}),
      },
    });
    return this.hydrateRow(updated);
  }

  private safeJson<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private hydrateRow(row: any) {
    const desc = this.getDescriptor(row.eventKey);
    return {
      id: row.id,
      eventKey: row.eventKey,
      displayName: row.displayName,
      description: row.description,
      module: row.module,
      category: row.category,
      defaultPriority: row.defaultPriority,
      availableChannels: this.safeJson<string[]>(row.availableChannels, ['IN_APP']),
      defaultChannels: this.safeJson<string[]>(row.defaultChannels, ['IN_APP']),
      defaultRecipients: this.safeJson<string[]>(row.defaultRecipients, []),
      availableVariables: this.safeJson<string[]>(row.availableVariables, []),
      classification: row.classification,
      defaultEnabled: row.defaultEnabled,
      supportedOptions: this.safeJson<Record<string, any>>(row.supportedOptions, {}),
      isPlatformEnabled: row.isPlatformEnabled,
      isPlatformMandatory: row.isPlatformMandatory,
      isImplemented: row.isImplemented,
      isActive: row.isActive,
      sortOrder: row.sortOrder,
      defaultTitleTemplate: desc?.defaultTitleTemplate || row.displayName,
      defaultBodyTemplate: desc?.defaultBodyTemplate || row.description,
      defaultEmailSubject: desc?.defaultEmailSubject || row.displayName,
      defaultDeepLink: desc?.defaultDeepLink || '/notifications',
    };
  }
}
