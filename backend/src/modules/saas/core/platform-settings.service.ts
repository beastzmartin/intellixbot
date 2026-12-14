import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { isDatabaseConnectionError, isLocalDevEnvironment } from '../../auth/auth.constants';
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
  'auth.methods.googleEnabled': true,
  'auth.methods.passwordEnabled': true,
  'auth.methods.whatsappOtpEnabled': true,
  'auth.methods.emailOtpEnabled': true,
  'auth.security.requirePhoneVerification': true,
  'auth.security.requireEmailVerification': true,
  'auth.security.requireRecentAuthMinutes': 10,
  'auth.security.maxFailedAttempts': 5,
  'auth.security.lockoutMinutes': 15,
  'auth.password.minLength': 10,
  'auth.password.requireUppercase': false,
  'auth.password.requireNumber': false,
  'auth.password.requireSpecial': false,
  'auth.password.breachCheckEnabled': false,
  'auth.otp.expirySeconds': 300,
  'auth.otp.resendCooldownSeconds': 60,
  'auth.otp.maxAttempts': 5,
  'auth.session.accessTtlSeconds': 900,
  'auth.session.refreshTtlSeconds': 2592000,
  'auth.session.shortTtlSeconds': 43200,
  'auth.session.absoluteTtlSeconds': 7776000,
  'auth.session.maxConcurrentSessions': null as number | null,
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
  'billing.sellerCountry': 'IN',
  'billing.receiptPrefix': 'RCPT',
  'billing.currencies': ['INR'] as string[],
  /** Access once a subscription has expired: data stays either way. */
  'billing.expiredAccess': 'READ_ONLY' as 'READ_ONLY' | 'BLOCKED',
  /** HRMS-specific expired subscription policy (INHERIT uses billing.expiredAccess). */
  'billing.hrms.expiredPolicy': 'INHERIT' as 'INHERIT' | 'READ_ONLY' | 'RESTRICTED_SELF_SERVICE' | 'BLOCKED',
  /** Super Admin global controls for Attendance 2.0 availability, allowed capture methods, offline & privacy defaults. */
  'attendance.platform.enabled': true as boolean,
  'attendance.platform.allowedMethods': [
    'WEB',
    'MOBILE',
    'GPS',
    'QR',
    'SELFIE',
    'OFFLINE_SYNC',
    'MANUAL',
    'BIOMETRIC_WEBHOOK',
  ] as string[],
  'attendance.platform.defaultOfflineMaxHours': 72 as number,
  'attendance.platform.maxOfflineBatchSize': 200 as number,
  'attendance.platform.locationConsentRequired': true as boolean,
  'attendance.platform.maxLocationRetentionDays': 90 as number,
  'attendance.platform.maxSelfieRetentionDays': 90 as number,
  'attendance.platform.maxSelfieSizeKb': 2048 as number,
  'attendance.platform.maxTrustedDevicesPerEmployee': 5 as number,
  'attendance.platform.maxPoliciesPerWorkspace': 50 as number,
  'attendance.platform.maxShiftsPerWorkspace': 100 as number,
  'attendance.platform.maxLocationsPerWorkspace': 200 as number,
  'attendance.platform.maxBulkOperationRecords': 500 as number,
  'attendance.platform.maxImportRows': 2000 as number,
  'attendance.platform.enforceMockLocationBlock': false as boolean,
  'attendance.platform.minDeviceTrustMode': 'OFF' as 'OFF' | 'OPTIONAL_REGISTER' | 'REQUIRED_EXISTING' | 'REQUIRE_APPROVAL',
  'attendance.platform.requireSelfieChallenge': false as boolean,
  'attendance.platform.trustedProxyCidrs': ['127.0.0.1/32', '::1/128'] as string[],
  'attendance.platform.expiredAccess': 'INHERIT' as 'INHERIT' | 'READ_ONLY' | 'BLOCKED',
  'billing.trial.days': 14,
  'billing.trial.memberLimit': 5,
  /** Entitlement keys withheld while a modular trial runs. */
  'billing.trial.excludedFeatures': [] as string[],
  /** Granted to every modular workspace with at least one module; needs no seat. */
  'billing.modular.coreKeys': ['employees', 'departments', 'clients', 'integrations', 'advanced_security'] as string[],
  /** Business workspaces each owner may create free. Empty means no allowance rule (unlimited). */
  'billing.allowance.freeWorkspaces': 5 as number | null,
  /** One-time price of each workspace beyond the free ones, in minor units of the first billing currency. */
  'billing.allowance.workspacePriceMinor': 0,
  /** Members each business workspace may have free. Empty means no allowance rule. Plans with their own member limit keep it. */
  'billing.allowance.freeMembers': 3 as number | null,
  /** One-time price of each member slot beyond the free ones, in minor units. */
  'billing.allowance.memberPriceMinor': 0,
  'billing.manual.enabled': true,
  'billing.manual.orderValidityDays': 7,
  'billing.renewalNoticeDays': 7,
  /** Stops the WhatsApp assistant at once, without a restart. OTPs and notifications are not affected. */
  'whatsappAssistant.paused': false as boolean,
  'whatsappAssistant.pausedReason': '',
  /** The same for every workspace. Set in Super Admin, Integrations Hub; customers do not see them. */
  'whatsappAssistant.textPerUserPerDay': 100 as number,
  'whatsappAssistant.voicePerUserPerDay': 20 as number,
  'whatsappAssistant.requestsPerDay': 500 as number,
  'whatsappAssistant.repliesPerMonth': 1000 as number,
  'affiliate.enabled': false,
  'affiliate.defaultCommissionBps': 0,
  'affiliate.holdDays': 30,
  'affiliate.minimumPayoutMinor': 0,
  'branding.appName': 'IntellixBot',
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
  // Loading screen shown on every page while it loads (Super Admin → Platform Settings)
  'ui.loader.enabled': true,
  'ui.loader.style': 'BAR',
  'ui.loader.color': '',
  'ui.loader.text': '',
  'ui.loader.delayMs': 150,
  'ui.loader.showLogo': true,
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

  constructor(private readonly prisma: PrismaService) { }

  async all(): Promise<Settings> {
    if (this.cache && Date.now() - this.cache.at < 10_000) return this.cache.values;
    let rows: Array<{ key: string; value: string }>;
    try {
      rows = await this.prisma.systemSetting.findMany({
        where: { key: { in: Object.keys(SETTING_DEFAULTS) } },
      });
    } catch (err) {
      if (isLocalDevEnvironment() && isDatabaseConnectionError(err)) {
        return { ...SETTING_DEFAULTS } as Settings;
      }
      throw err;
    }
    const values = { ...SETTING_DEFAULTS } as Record<string, unknown>;
    for (const r of rows) {
      const parsed =
        r.key === 'saas.migratedAt' ? r.value : parseJson(r.value, values[r.key] as never);
      values[r.key] =
        r.key === 'branding.appName' && typeof parsed === 'string' && !parsed.trim()
          ? SETTING_DEFAULTS['branding.appName']
          : parsed;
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
