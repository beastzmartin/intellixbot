import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { SYSTEM_PLATFORM_ROLES } from '../platform/platform-permissions';
import { ENTITLEMENT_CATALOG, GRANTABLE_KEYS } from './catalog';
import { PlatformSettingsService } from './platform-settings.service';
import { LEGACY_PLAN, PERSONAL_PLAN } from './subscriptions.service';

/**
 * Starting configuration, created once and never overwritten. Paid plans start as unpublished drafts
 * without prices: the platform owner sets prices and publishes them.
 */
@Injectable()
export class SaasSeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SaasSeedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.seed();
    } catch (err) {
      this.logger.warn(`SaaS defaults deferred: ${(err as Error).message}`);
    }
  }

  async seed(): Promise<void> {
    await this.seedModules();
    if (!(await this.prisma.systemSetting.findUnique({ where: { key: 'saas.migratedAt' } }))) {
      await this.settings.set({ 'saas.migratedAt': new Date().toISOString() });
    }
    const currency = await this.settings.get('branding.defaultCurrency');
    const plans: Array<{
      code: string;
      name: string;
      description: string;
      status: string;
      visibility?: string;
      isSystem?: boolean;
      isCustom?: boolean;
      free?: boolean;
      seats: number;
      limits: Record<string, number | null>;
    }> = [
      {
        code: 'FREE',
        name: 'Free',
        description: 'Core work management for small teams.',
        status: 'PUBLISHED',
        free: true,
        seats: 10,
        limits: {
          storage_mb: 1024,
          records_types_max: 3,
          records_max: 500,
          records_custom_fields_max: 15,
          inventory_items_max: 100,
          inventory_variants_max: 250,
          inventory_locations_max: 3,
          resource_import_rows_max: 250,
        },
      },
      {
        code: 'STARTER',
        name: 'Starter',
        description: 'For growing teams.',
        status: 'DRAFT',
        seats: 25,
        limits: {
          storage_mb: 5120,
          records_types_max: 10,
          records_max: 5000,
          records_custom_fields_max: 50,
          inventory_items_max: 1000,
          inventory_variants_max: 2500,
          inventory_locations_max: 15,
          resource_import_rows_max: 2500,
        },
      },
      {
        code: 'PROFESSIONAL',
        name: 'Professional',
        description: 'For established teams.',
        status: 'DRAFT',
        seats: 100,
        limits: {
          storage_mb: 51200,
          records_types_max: 50,
          records_max: 50000,
          records_custom_fields_max: 250,
          inventory_items_max: 15000,
          inventory_variants_max: 40000,
          inventory_locations_max: 100,
          resource_import_rows_max: 10000,
        },
      },
      {
        code: 'BUSINESS',
        name: 'Business',
        description: 'For larger organizations.',
        status: 'DRAFT',
        seats: 250,
        limits: {
          storage_mb: 102400,
          records_types_max: 200,
          records_max: 250000,
          records_custom_fields_max: 1000,
          inventory_items_max: 100000,
          inventory_variants_max: 250000,
          inventory_locations_max: 1000,
          resource_import_rows_max: 25000,
        },
      },
      {
        code: 'ENTERPRISE',
        name: 'Enterprise',
        description: 'Negotiated terms.',
        status: 'DRAFT',
        isCustom: true,
        seats: 1000,
        limits: {
          storage_mb: 512000,
          resource_import_rows_max: 50000,
        },
      },
      {
        code: PERSONAL_PLAN,
        name: 'Personal',
        description: 'Private personal workspaces.',
        status: 'PUBLISHED',
        visibility: 'HIDDEN',
        isSystem: true,
        free: true,
        seats: 1,
        limits: {
          records_types_max: 5,
          records_max: 500,
          records_custom_fields_max: 20,
          resource_import_rows_max: 250,
        },
      },
      { code: LEGACY_PLAN, name: 'Grandfathered', description: 'Workspaces created before plans existed.', status: 'PUBLISHED', visibility: 'HIDDEN', isSystem: true, free: true, seats: 1_000_000, limits: {} },
    ];
    for (const [i, p] of plans.entries()) {
      if (await this.prisma.subscriptionPlan.findUnique({ where: { code: p.code } })) continue;
      await this.prisma.subscriptionPlan
        .create({
          data: {
            code: p.code,
            name: p.name,
            description: p.description,
            status: p.status,
            visibility: p.visibility || 'PUBLIC',
            isSystem: p.isSystem || false,
            isCustom: p.isCustom || false,
            currency,
            monthlyMinor: p.free ? 0 : null,
            annualMinor: p.free ? 0 : null,
            includedSeats: p.seats,
            sortOrder: i,
            entitlements: {
              create: [
                ...GRANTABLE_KEYS.filter(
                  (key) =>
                    p.code !== PERSONAL_PLAN ||
                    (!key.startsWith('hrms') &&
                      !key.startsWith('attendance') &&
                      !key.startsWith('inventory') &&
                      ![
                        'employees',
                        'departments',
                        'clients',
                        'leave',
                        'approvals',
                        'automation',
                        'hr_reports',
                        'fingerprint_devices',
                      ].includes(key)),
                ).map((key) => ({ key, enabled: true })),
                ...Object.entries(p.limits).map(([key, limitValue]) => ({ key, limitValue })),
              ],
            },
          },
        })
        .catch(() => undefined); // Another instance created it
    }
    for (const r of SYSTEM_PLATFORM_ROLES) {
      await this.prisma.platformRole.upsert({
        where: { key: r.key },
        create: { key: r.key, name: r.name, description: r.description, isSystem: true, permissions: JSON.stringify(r.permissions) },
        update: { permissions: JSON.stringify(r.permissions), isSystem: true },
      });
    }
    for (const e of ENTITLEMENT_CATALOG) {
      if (e.kind === 'LIMIT' || !e.available) continue;
      await this.prisma.featureFlag.upsert({
        where: { key: e.key },
        create: { key: e.key, name: e.name, isModule: e.kind === 'MODULE', mode: 'ON' },
        update: {},
      });
    }
    for (const metric of [
      'whatsapp_messages',
      'platform_email_messages',
      'platform_push_messages',
    ]) {
      await this.prisma.usageRate.upsert({
        where: { metric },
        create: { metric, currency },
        update: {},
      });
    }
  }

  /**
   * The sellable modules, created once as unpublished drafts without prices. The platform owner sets
   * prices and publishes them from Billing > Modules; nothing is sold before that.
   */
  async seedModules(): Promise<void> {
    const currency = await this.settings.get('branding.defaultCurrency');
    const modules = [
      {
        code: 'TASK_MANAGEMENT',
        name: 'Task Management',
        description: 'Tasks, projects, ideas, templates, checklists, approvals, automations, time tracking, calendar and reports.',
        keys: ['tasks', 'projects', 'ideas', 'templates', 'checklists', 'approvals', 'automation', 'time_tracking', 'calendar', 'reports', 'custom_fields', 'location_verification', 'completion_proof', 'whatsapp_reminders', 'advanced_reports'],
        sortOrder: 10,
      },
      {
        code: 'ATTENDANCE_MANAGEMENT',
        name: 'Attendance Management',
        description: 'Attendance 3.0, policies, shifts, calendar, manual/bulk/import operations, field workforce, geofencing, QR/selfie verification, offline sync, overtime and attendance automations.',
        keys: [
          'attendance',
          'leave',
          'attendance_policies',
          'attendance_shifts',
          'attendance_calendar',
          'attendance_manual',
          'attendance_bulk_import',
          'attendance_field',
          'attendance_corrections',
          'attendance_geofencing',
          'attendance_qr',
          'attendance_selfie',
          'attendance_offline',
          'attendance_overtime',
          'attendance_automation',
          'hr_reports',
          'fingerprint_devices',
        ],
        sortOrder: 20,
      },
      {
        code: 'HRMS',
        name: 'HRMS',
        description: 'Centralized employee directory, organizational structure, leave & shift scheduling, workforce policies, payroll & compensation, expenses, payslips and audit trails.',
        keys: [
          'hrms',
          'hrms_directory',
          'hrms_org_structure',
          'hrms_documents',
          'hrms_custom_fields',
          'hrms_bulk_ops',
          'hrms_confidential',
          'hrms_audit',
          'hrms_leave',
          'hrms_shifts',
          'hrms_policies',
          'hrms_attendance_sync',
          'hrms_payroll',
          'hrms_expenses',
          'hrms_payslips',
          'hrms_recruitment',
          'hrms_onboarding',
          'hrms_performance',
          'hrms_learning',
          'hrms_assets',
          'hrms_helpdesk',
          'hrms_offboarding',
          'hrms_self_service',
          'hrms_analytics',
          'hrms_automation',
        ],
        sortOrder: 30,
      },
      {
        code: 'RECORDS_CORE',
        name: 'Universal Records Database',
        description: 'Configurable business record types, custom fields, typed relationships, deduplication and CSV/XLSX import.',
        keys: [
          'records',
          'records_types',
          'records_custom_fields',
          'records_relationships',
          'records_deduplication',
          'resource_bulk_import',
          'resource_bulk_export',
        ],
        sortOrder: 40,
      },
      {
        code: 'INVENTORY_MASTER',
        name: 'Inventory Master Data',
        description: 'Item catalog, nested categories, product variants, exact UOM conversions, SKU/barcode/QR identifiers and hierarchical locations.',
        keys: [
          'inventory',
          'inventory_catalog',
          'inventory_categories',
          'inventory_variants',
          'inventory_uoms',
          'inventory_identifiers',
          'inventory_locations',
          'resource_bulk_import',
          'resource_bulk_export',
        ],
        sortOrder: 50,
      },
    ];
    for (const m of modules) {
      const existing = await this.prisma.billingModule.findUnique({ where: { code: m.code } });
      if (existing) {
        if (
          m.code === 'HRMS' ||
          (m.code === 'ATTENDANCE_MANAGEMENT' &&
            (existing.status === 'DRAFT' || (existing.revision ?? 1) <= 1))
        ) {
          try {
            const currentKeys: string[] = JSON.parse(existing.entitlementKeys || '[]');
            const merged = Array.from(new Set([...currentKeys, ...m.keys]));
            if (merged.length > currentKeys.length) {
              await this.prisma.billingModule
                .update({ where: { id: existing.id }, data: { entitlementKeys: JSON.stringify(merged) } })
                .catch(() => undefined);
            }
          } catch {
            // Keep existing entitlementKeys if malformed
          }
        }
        continue;
      }
      await this.prisma.billingModule
        .create({ data: { code: m.code, name: m.name, description: m.description, entitlementKeys: JSON.stringify(m.keys), currency, status: 'DRAFT', minSeats: 1, includedSeats: 0, sortOrder: m.sortOrder } })
        .catch(() => undefined);
    }
  }
}
