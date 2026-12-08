/**
 * Fills the billing catalog with a complete, sellable starting set. Safe to run more than once: rows are
 * matched by code and updated, nothing is deleted, and existing subscribers keep the terms they agreed to.
 *
 * Everything goes through the same admin services the Super Admin console uses, so every change is
 * validated and written to the platform audit log as the platform owner.
 *
 *   node dist/scripts/seed-billing-catalog.js            # inside the backend container
 *   npx ts-node src/scripts/seed-billing-catalog.ts      # locally
 *
 * Seller details, payment methods (UPI / bank) and gateway keys are real-world facts this script cannot
 * know: it leaves them for the owner to fill in Super Admin → Billing.
 */
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { PrismaService } from '../core/database/prisma.service';
import { PlatformSettingsService } from '../modules/saas/core/platform-settings.service';
import { ModularAdminService } from '../modules/saas/modular/modular-admin.service';
import { CommerceService } from '../modules/saas/platform/commerce.service';
import { AdminContext, permissionsOf } from '../modules/saas/platform/platform-admin.guard';
import { CouponDto, UpdatePlanDto } from '../modules/saas/platform/platform.dto';

const REASON = 'Initial production billing catalog (seed-billing-catalog)';
const rupees = (n: number) => Math.round(n * 100);

/** Classic plans shown on the public pricing page. FREE, PERSONAL and GRANDFATHERED are left as they are. */
const PLANS: Array<{ code: string; name: string; description: string; monthly: number; seats: number; storageMb: number; support: string }> = [
  { code: 'STARTER', name: 'Starter', description: 'For small teams getting organised: tasks, projects, attendance and leave.', monthly: 999, seats: 25, storageMb: 5_120, support: 'EMAIL' },
  { code: 'PROFESSIONAL', name: 'Professional', description: 'For growing companies: approvals, automation, HRMS and advanced reports.', monthly: 2_999, seats: 100, storageMb: 51_200, support: 'PRIORITY' },
  { code: 'BUSINESS', name: 'Business', description: 'For multi-team organisations: payroll, field workforce and integrations at scale.', monthly: 6_999, seats: 250, storageMb: 204_800, support: 'PRIORITY' },
  { code: 'ENTERPRISE', name: 'Enterprise', description: 'For large organisations: highest limits, dedicated support and custom onboarding.', monthly: 14_999, seats: 1_000, storageMb: 1_048_576, support: 'DEDICATED' },
];

/** Modular pricing: a base fee per workspace plus a per-seat fee. Yearly = 10 months. */
const MODULES: Record<string, { base: number; seat: number; includedSeats: number; sortOrder: number; description: string }> = {
  TASK_MANAGEMENT: { base: 499, seat: 49, includedSeats: 5, sortOrder: 1, description: 'Tasks, projects, approvals, calendar, reports and automation.' },
  HRMS: { base: 999, seat: 79, includedSeats: 5, sortOrder: 2, description: 'Employees, leave, shifts, payroll, payslips, documents and self-service.' },
  ATTENDANCE_MANAGEMENT: { base: 499, seat: 39, includedSeats: 5, sortOrder: 3, description: 'Check-in/out, geofencing, selfie verification, field work and timesheets.' },
};

const BUNDLES = [
  { code: 'WORKFORCE_SUITE', name: 'Workforce Suite', description: 'HRMS + Attendance together.', moduleCodes: ['HRMS', 'ATTENDANCE_MANAGEMENT'], discountBps: 1_000, sortOrder: 1 },
  { code: 'COMPLETE_SUITE', name: 'Complete Suite', description: 'Every module: Tasks, HRMS and Attendance.', moduleCodes: ['TASK_MANAGEMENT', 'HRMS', 'ATTENDANCE_MANAGEMENT'], discountBps: 2_000, sortOrder: 2 },
];

const COUPONS: CouponDto[] = [
  { code: 'WELCOME20', description: '20% off the first purchase', type: 'PERCENT', value: 20, firstPurchaseOnly: true, perCustomerLimit: 1, maxRedemptions: 1_000, isActive: true },
  { code: 'ANNUAL10', description: '10% off any order of ₹10,000 or more', type: 'PERCENT', value: 10, minimumMinor: rupees(10_000), perCustomerLimit: 3, isActive: true },
  { code: 'TRY30', description: '30-day extended free trial', type: 'TRIAL_DAYS', value: 30, perCustomerLimit: 1, maxRedemptions: 500, isActive: true },
];

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const prisma = app.get(PrismaService);
    const settings = app.get(PlatformSettingsService);
    const modular = app.get(ModularAdminService);
    const commerce = app.get(CommerceService);

    const owner = await prisma.platformAdmin.findFirst({
      where: { status: 'ACTIVE', OR: [{ isPrimaryOwner: true }, { role: { key: 'PLATFORM_OWNER' } }] },
      include: { role: true, user: true },
    });
    if (!owner) throw new Error('No active platform owner found; run grant-platform-owner first.');
    const admin: AdminContext = {
      userId: owner.userId,
      adminId: owner.id,
      roleKey: owner.role.key,
      roleName: owner.role.name,
      isPrimaryOwner: owner.isPrimaryOwner,
      permissions: permissionsOf(owner),
      label: `${owner.user.displayName || owner.user.email || 'Owner'} (catalog script)`,
    };
    const log = (m: string) => console.log(`  ${m}`);

    console.log('Billing settings');
    await modular.saveSettings(
      admin,
      {
        trialEnabled: true,
        trialDays: 14,
        graceDays: 7,
        expiredAccess: 'READ_ONLY',
        renewalNoticeDays: 7,
        currencies: ['INR'],
        taxMode: 'GST',
        taxRateBps: 1_800,
        sacCode: '998314',
        sellerCountry: 'IN',
        invoicePrefix: 'INV',
        receiptPrefix: 'RCPT',
        orderValidityDays: 7,
      },
      REASON,
    );
    log('trial 14 days, grace 7 days, INR, GST 18% (SAC 998314), INV/RCPT numbering');

    console.log('Classic plans');
    const plans = await commerce.plans();
    for (const p of PLANS) {
      const row = plans.find((x) => x.code === p.code);
      const dto: UpdatePlanDto = {
        name: p.name,
        description: p.description,
        currency: 'INR',
        pricingModel: 'FIXED',
        monthlyMinor: rupees(p.monthly),
        quarterlyMinor: rupees(Math.round(p.monthly * 3 * 0.95)),
        annualMinor: rupees(p.monthly * 10),
        trialDays: 14,
        includedSeats: p.seats,
        minSeats: 1,
        maxSeats: p.seats,
        supportLevel: p.support,
        reason: REASON,
        existing: 'KEEP',
      };
      const saved = row
        ? await commerce.updatePlan(admin, row.id, dto)
        : await commerce.createPlan(admin, { ...dto, code: p.code });
      // Storage limits differ per tier; keep every other entitlement the plan already has.
      const ents = await prisma.planEntitlement.findMany({ where: { planId: saved.id } });
      if (ents.some((e) => e.key === 'storage_mb')) {
        await prisma.planEntitlement.updateMany({ where: { planId: saved.id, key: 'storage_mb' }, data: { limitValue: p.storageMb } });
      }
      if (saved.status !== 'PUBLISHED') await commerce.setPlanStatus(admin, saved.id, 'PUBLISHED', REASON);
      log(`${p.code}: ₹${p.monthly}/month, ₹${p.monthly * 10}/year, ${p.seats} seats — published`);
    }

    console.log('Modules');
    const modules = await modular.modules();
    for (const m of modules) {
      const price = MODULES[m.code];
      if (!price) continue;
      await modular.saveModule(
        admin,
        {
          name: m.name,
          description: price.description,
          entitlementKeys: m.entitlementKeys,
          currency: 'INR',
          baseMonthlyMinor: rupees(price.base),
          baseYearlyMinor: rupees(price.base * 10),
          seatMonthlyMinor: rupees(price.seat),
          seatYearlyMinor: rupees(price.seat * 10),
          discountBps: 0,
          minSeats: 1,
          includedSeats: price.includedSeats,
          maxSeats: null,
          trialEligible: true,
          sortOrder: price.sortOrder,
        },
        REASON,
        m.id,
      );
      if (m.status !== 'PUBLISHED') await modular.setModuleStatus(admin, m.id, 'PUBLISHED', REASON);
      log(`${m.code}: ₹${price.base}/month + ₹${price.seat}/seat (${price.includedSeats} seats included) — published`);
    }

    console.log('Bundles');
    const bundles = await modular.bundles();
    for (const b of BUNDLES) {
      const existing = (bundles as Array<{ id: string; code: string; status: string }>).find((x) => x.code === b.code);
      const saved = (await modular.saveBundle(admin, b, REASON, existing?.id)) as { id: string; status?: string };
      if ((existing?.status ?? saved.status) !== 'PUBLISHED') await modular.setBundleStatus(admin, saved.id, 'PUBLISHED', REASON);
      log(`${b.code}: ${b.discountBps / 100}% off — published`);
    }

    console.log('Coupons');
    for (const c of COUPONS) {
      const existing = await prisma.coupon.findUnique({ where: { code: c.code } });
      await commerce.saveCoupon(admin, c, existing?.id);
      log(`${c.code}: ${c.description}`);
    }

    const sellerName = await settings.get('billing.sellerName');
    const methods = await prisma.paymentMethodConfig.count({ where: { isActive: true } });
    console.log('\nStill needed from the owner (Super Admin → Billing):');
    if (!sellerName) console.log('  - Seller name, address and GSTIN for invoices');
    if (!methods) console.log('  - A payment method: UPI ID / bank account for manual payments, or Razorpay/Stripe keys');
    console.log('Done.');
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
