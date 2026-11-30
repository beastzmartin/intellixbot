import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { parseJson } from './catalog';

/** Every platform setting with its safe default. Stored in the existing system_settings table. */
export const SETTING_DEFAULTS = {
  'saas.migratedAt': null as string | null,
  'saas.defaultPlanCode': 'FREE',
  'saas.graceDays': 7,
  'saas.trialEnabled': true,
  'saas.registrationEnabled': true,
  'saas.phoneOnlyRegistration': true,
  'saas.workspaceCreationEnabled': true,
  'saas.maxWorkspacesPerOwner': null as number | null,
  'saas.usageAlertPercents': [80, 100] as number[],
  'maintenance.mode': 'OFF' as 'OFF' | 'READ_ONLY' | 'FULL',
  'maintenance.message': '',
  'maintenance.scheduledStart': null as string | null,
  'maintenance.scheduledEnd': null as string | null,
  'security.adminSessionHours': 12,
  'billing.sellerName': '',
  'billing.sellerAddress': '',
  'billing.sellerTaxId': '',
  'billing.sellerStateCode': '',
  'billing.taxMode': 'NONE' as 'NONE' | 'GST' | 'FLAT',
  'billing.taxRateBps': 0,
  'billing.sacCode': '',
  'billing.invoicePrefix': 'INV',
  'billing.provider': null as string | null,
  'affiliate.enabled': false,
  'affiliate.defaultCommissionBps': 0,
  'affiliate.holdDays': 30,
  'affiliate.minimumPayoutMinor': 0,
  'branding.appName': 'TaskFlow',
  'branding.logoUrl': '',
  'branding.faviconUrl': '',
  'branding.primaryColor': '',
  'branding.loginHeadline': '',
  'branding.tagline': '',
  'branding.defaultLanguage': 'en',
  'branding.defaultTimezone': 'UTC',
  'branding.defaultCurrency': 'INR',
  'branding.supportEmail': '',
  'branding.contactPhone': '',
  'branding.contactAddress': '',
  'branding.aboutText': '',
  'branding.socialLinks': {} as Record<string, string>,
  'legal.privacyUrl': '',
  'legal.termsUrl': '',
  'retention.auditLogDays': null as number | null,
  'retention.messageLogDays': 180,
};
export type SettingKey = keyof typeof SETTING_DEFAULTS;
export type Settings = typeof SETTING_DEFAULTS;

@Injectable()
export class PlatformSettingsService {
  private cache: { at: number; values: Settings } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async all(): Promise<Settings> {
    if (this.cache && Date.now() - this.cache.at < 10_000) return this.cache.values;
    const rows = await this.prisma.systemSetting.findMany({
      where: { key: { in: Object.keys(SETTING_DEFAULTS) } },
    });
    const values = { ...SETTING_DEFAULTS } as Record<string, unknown>;
    for (const r of rows) {
      values[r.key] =
        r.key === 'saas.migratedAt' ? r.value : parseJson(r.value, values[r.key] as never);
    }
    this.cache = { at: Date.now(), values: values as Settings };
    return this.cache.values;
  }

  async get<K extends SettingKey>(key: K): Promise<Settings[K]> {
    return (await this.all())[key];
  }

  async set(
    values: Partial<Record<SettingKey, unknown>>,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    for (const [key, value] of Object.entries(values)) {
      const stored = key === 'saas.migratedAt' ? String(value) : JSON.stringify(value);
      await tx.systemSetting.upsert({
        where: { key },
        create: { key, value: stored },
        update: { value: stored },
      });
    }
    this.cache = null;
  }

  invalidate(): void {
    this.cache = null;
  }
}
