import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { D } from '../domain/payroll-calculator';
import {
  UpdatePayrollSettingsDto,
  UpsertStatutoryRuleSetDto,
  VerifyStatutoryRuleSetDto,
} from '../dto/hrms-payroll.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';

export const INDIAN_STARTER_STATUTORY_TEMPLATES = [
  {
    jurisdiction: 'IN',
    ruleType: 'PF',
    code: 'IN_EPF_STANDARD',
    name: 'India Provident Fund (EPF / EPS) — Configurable Draft',
    config: {
      employeeRatePct: 12,
      employerEpfRatePct: 3.67,
      employerEpsRatePct: 8.33,
      edliRatePct: 0.5,
      adminChargeRatePct: 0.5,
      wageCeiling: 15000,
      restrictToCeilingDefault: true,
      roundingMode: 'NEAREST_UNIT',
    },
  },
  {
    jurisdiction: 'IN',
    ruleType: 'ESI',
    code: 'IN_ESI_STANDARD',
    name: 'India Employees State Insurance (ESI) — Configurable Draft',
    config: {
      grossCeiling: 21000,
      employeeRatePct: 0.75,
      employerRatePct: 3.25,
      roundingMode: 'CEIL_UNIT',
    },
  },
  {
    jurisdiction: 'IN',
    ruleType: 'PT',
    code: 'IN_PT_MULTI_STATE',
    name: 'India Professional Tax (State Slab Schedule) — Configurable Draft',
    config: {
      defaultState: 'KA',
      stateSlabs: {
        KA: [
          { minGross: 0, maxGross: 24999, taxAmount: 0 },
          { minGross: 25000, maxGross: null, taxAmount: 200 },
        ],
        MH: [
          { minGross: 0, maxGross: 7500, taxAmount: 0 },
          { minGross: 7501, maxGross: 10000, taxAmount: 175 },
          { minGross: 10001, maxGross: null, taxAmount: 200, monthOverrides: { '2': 300 } },
        ],
        TG: [
          { minGross: 0, maxGross: 15000, taxAmount: 0 },
          { minGross: 15001, maxGross: 20000, taxAmount: 150 },
          { minGross: 20001, maxGross: null, taxAmount: 200 },
        ],
        WB: [
          { minGross: 0, maxGross: 10000, taxAmount: 0 },
          { minGross: 10001, maxGross: 15000, taxAmount: 110 },
          { minGross: 15001, maxGross: 25000, taxAmount: 130 },
          { minGross: 25001, maxGross: 40000, taxAmount: 150 },
          { minGross: 40001, maxGross: null, taxAmount: 200 },
        ],
      },
    },
  },
  {
    jurisdiction: 'IN',
    ruleType: 'TDS',
    code: 'IN_TDS_INCOME_TAX',
    name: 'India Income Tax (TDS New & Old Regimes) — Configurable Draft',
    config: {
      fiscalYearStartMonth: 4,
      regimes: {
        NEW: {
          standardDeduction: 75000,
          slabs: [
            { upTo: 400000, ratePct: 0 },
            { upTo: 800000, ratePct: 5 },
            { upTo: 1200000, ratePct: 10 },
            { upTo: 1600000, ratePct: 15 },
            { upTo: 2000000, ratePct: 20 },
            { upTo: 2400000, ratePct: 25 },
            { upTo: null, ratePct: 30 },
          ],
          rebateMaxTaxableIncome: 1200000,
          rebateMaxAmount: 60000,
          cessRatePct: 4,
          allow80C: false,
          allowHraExemption: false,
        },
        OLD: {
          standardDeduction: 50000,
          slabs: [
            { upTo: 250000, ratePct: 0 },
            { upTo: 500000, ratePct: 5 },
            { upTo: 1000000, ratePct: 20 },
            { upTo: null, ratePct: 30 },
          ],
          rebateMaxTaxableIncome: 500000,
          rebateMaxAmount: 12500,
          cessRatePct: 4,
          allow80C: true,
          max80C: 150000,
          allowHraExemption: true,
        },
      },
    },
  },
] as const;

@Injectable()
export class HrmsStatutoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
  ) {}

  async ensureSettings(workspaceId: string) {
    const existing = await this.prisma.hrmsPayrollSettings.findUnique({ where: { workspaceId } });
    if (existing) return existing;
    return this.prisma.hrmsPayrollSettings.create({
      data: { workspaceId },
    });
  }

  async getSettings(actorId: string, workspaceId: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_PAYROLL_APPROVE,
        PermissionKey.HRMS_PAYROLL_SETTINGS_MANAGE,
      ],
      { feature: 'hrms_payroll' },
    );
    const [settings, rules] = await Promise.all([
      this.ensureSettings(workspaceId),
      this.prisma.hrmsStatutoryRuleSet.findMany({
        where: { workspaceId, status: { in: ['DRAFT', 'VERIFIED'] } },
        orderBy: [{ ruleType: 'asc' }, { version: 'desc' }],
      }),
    ]);
    const readiness = this.evaluateStatutoryReadiness(settings, rules, new Date());
    return { settings, statutoryReadiness: readiness };
  }

  async updateSettings(actorId: string, workspaceId: string, dto: UpdatePayrollSettingsDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_SETTINGS_MANAGE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );
    await this.ensureSettings(workspaceId);
    const updated = await this.prisma.hrmsPayrollSettings.update({
      where: { workspaceId },
      data: {
        ...(dto.currency !== undefined ? { currency: dto.currency.trim().toUpperCase() } : {}),
        ...(dto.cycleFrequency !== undefined ? { cycleFrequency: dto.cycleFrequency } : {}),
        ...(dto.payPeriodStartDay !== undefined ? { payPeriodStartDay: dto.payPeriodStartDay } : {}),
        ...(dto.attendanceCutoffDay !== undefined ? { attendanceCutoffDay: dto.attendanceCutoffDay } : {}),
        ...(dto.payDayOfMonth !== undefined ? { payDayOfMonth: dto.payDayOfMonth } : {}),
        ...(dto.lopDayBasis !== undefined ? { lopDayBasis: dto.lopDayBasis } : {}),
        ...(dto.standardWorkingDays !== undefined ? { standardWorkingDays: D(dto.standardWorkingDays) } : {}),
        ...(dto.standardDailyHours !== undefined ? { standardDailyHours: D(dto.standardDailyHours) } : {}),
        ...(dto.roundingMode !== undefined ? { roundingMode: dto.roundingMode } : {}),
        ...(dto.fiscalYearStartMonth !== undefined ? { fiscalYearStartMonth: dto.fiscalYearStartMonth } : {}),
        ...(dto.jurisdiction !== undefined ? { jurisdiction: dto.jurisdiction.trim().toUpperCase() } : {}),
        ...(dto.statutoryEnabled !== undefined ? { statutoryEnabled: dto.statutoryEnabled } : {}),
        ...(dto.requireStatutoryVerification !== undefined ? { requireStatutoryVerification: dto.requireStatutoryVerification } : {}),
        ...(dto.requireSeparateApprover !== undefined ? { requireSeparateApprover: dto.requireSeparateApprover } : {}),
        ...(dto.varianceAlertThresholdPct !== undefined ? { varianceAlertThresholdPct: D(dto.varianceAlertThresholdPct) } : {}),
        ...(dto.weekendOvertimeMultiplier !== undefined ? { weekendOvertimeMultiplier: D(dto.weekendOvertimeMultiplier) } : {}),
        ...(dto.holidayOvertimeMultiplier !== undefined ? { holidayOvertimeMultiplier: D(dto.holidayOvertimeMultiplier) } : {}),
        ...(dto.nightOvertimeMultiplier !== undefined ? { nightOvertimeMultiplier: D(dto.nightOvertimeMultiplier) } : {}),
        ...(dto.overtimePayWithCompOffAllowed !== undefined ? { overtimePayWithCompOffAllowed: dto.overtimePayWithCompOffAllowed } : {}),
        ...(dto.autoPublishPayslipsOnFinalize !== undefined ? { autoPublishPayslipsOnFinalize: dto.autoPublishPayslipsOnFinalize } : {}),
        ...(dto.bankExportFormat !== undefined ? { bankExportFormat: dto.bankExportFormat } : {}),
        ...(dto.approvalWorkflowId !== undefined ? { approvalWorkflowId: dto.approvalWorkflowId } : {}),
        ...(dto.approvalChainConfig !== undefined
          ? { approvalChainConfig: dto.approvalChainConfig as Prisma.InputJsonValue }
          : {}),
        updatedById: actorId,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'PAYROLL_SETTINGS_UPDATED',
      resourceType: 'HrmsPayrollSettings',
      resourceId: updated.id,
      summary: `Updated payroll settings (${updated.jurisdiction}, ${updated.cycleFrequency}, ${updated.currency})`,
    });

    return updated;
  }

  async listStatutoryRules(actorId: string, workspaceId: string, filters?: { jurisdiction?: string; ruleType?: string; includeSuperseded?: string }) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_PAYROLL_APPROVE,
        PermissionKey.HRMS_PAYROLL_SETTINGS_MANAGE,
      ],
      { feature: 'hrms_payroll' },
    );

    const rows = await this.prisma.hrmsStatutoryRuleSet.findMany({
      where: {
        workspaceId,
        ...(filters?.jurisdiction ? { jurisdiction: filters.jurisdiction.toUpperCase() } : {}),
        ...(filters?.ruleType ? { ruleType: filters.ruleType.toUpperCase() } : {}),
        ...(filters?.includeSuperseded === 'true' ? {} : { status: { in: ['DRAFT', 'VERIFIED'] } }),
      },
      orderBy: [{ jurisdiction: 'asc' }, { ruleType: 'asc' }, { version: 'desc' }],
    });

    const settings = await this.ensureSettings(workspaceId);
    const readiness = this.evaluateStatutoryReadiness(settings, rows, new Date());
    return { items: rows, readiness };
  }

  /**
   * Seeds configurable Indian statutory rule templates strictly in DRAFT (unverified) state.
   * Authorized verification is required before production payroll runs can proceed.
   */
  async seedIndianStarterRules(actorId: string, workspaceId: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_SETTINGS_MANAGE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );

    const created: any[] = [];
    const fyStart = new Date(Date.UTC(new Date().getUTCFullYear(), 3, 1)); // April 1

    for (const tpl of INDIAN_STARTER_STATUTORY_TEMPLATES) {
      const existing = await this.prisma.hrmsStatutoryRuleSet.findFirst({
        where: { workspaceId, code: tpl.code },
        orderBy: { version: 'desc' },
      });
      if (existing) continue;

      const row = await this.prisma.hrmsStatutoryRuleSet.create({
        data: {
          workspaceId,
          jurisdiction: tpl.jurisdiction,
          ruleType: tpl.ruleType,
          code: tpl.code,
          name: tpl.name,
          version: 1,
          effectiveFrom: fyStart,
          config: tpl.config as unknown as Prisma.InputJsonValue,
          status: 'DRAFT',
          createdById: actorId,
        },
      });
      created.push(row);
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'STATUTORY_TEMPLATES_SEEDED',
      resourceType: 'HrmsStatutoryRuleSet',
      summary: `Seeded ${created.length} configurable Indian statutory draft rule sets (verification required before production)`,
    });

    return {
      createdCount: created.length,
      items: created,
      notice: 'Draft templates created. Review rates, slabs, and state schedules and verify each rule set before production payroll processing.',
    };
  }

  async upsertStatutoryRule(actorId: string, workspaceId: string, dto: UpsertStatutoryRuleSetDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_SETTINGS_MANAGE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );

    const code = dto.code.trim().toUpperCase();
    const jurisdiction = dto.jurisdiction.trim().toUpperCase();

    if (dto.id) {
      const existing = await this.prisma.hrmsStatutoryRuleSet.findFirst({
        where: { id: dto.id, workspaceId },
      });
      if (!existing) {
        throw new NotFoundException({ code: 'STATUTORY_RULE_NOT_FOUND', message: 'Statutory rule set not found.' });
      }
      // Updating a VERIFIED rule always creates a new DRAFT version so historical finalized runs stay auditable
      if (existing.status === 'VERIFIED') {
        const created = await this.prisma.hrmsStatutoryRuleSet.create({
          data: {
            workspaceId,
            jurisdiction,
            ruleType: dto.ruleType,
            code: existing.code,
            name: dto.name.trim(),
            version: existing.version + 1,
            effectiveFrom: new Date(dto.effectiveFrom),
            effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
            config: dto.config as Prisma.InputJsonValue,
            status: 'DRAFT',
            createdById: actorId,
          },
        });
        await this.audit.log({
          workspaceId,
          actorId,
          category: 'PAYROLL',
          action: 'STATUTORY_RULE_VERSION_CREATED',
          resourceType: 'HrmsStatutoryRuleSet',
          resourceId: created.id,
          summary: `Created DRAFT v${created.version} of statutory rule ${created.code} (requires re-verification)`,
        });
        return created;
      }

      const updated = await this.prisma.hrmsStatutoryRuleSet.update({
        where: { id: existing.id },
        data: {
          jurisdiction,
          ruleType: dto.ruleType,
          name: dto.name.trim(),
          effectiveFrom: new Date(dto.effectiveFrom),
          effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
          config: dto.config as Prisma.InputJsonValue,
          status: 'DRAFT',
          verifiedById: null,
          verifiedAt: null,
          verificationNotes: null,
        },
      });
      return updated;
    }

    const latest = await this.prisma.hrmsStatutoryRuleSet.findFirst({
      where: { workspaceId, code },
      orderBy: { version: 'desc' },
    });

    const created = await this.prisma.hrmsStatutoryRuleSet.create({
      data: {
        workspaceId,
        jurisdiction,
        ruleType: dto.ruleType,
        code,
        name: dto.name.trim(),
        version: (latest?.version || 0) + 1,
        effectiveFrom: new Date(dto.effectiveFrom),
        effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
        config: dto.config as Prisma.InputJsonValue,
        status: 'DRAFT',
        createdById: actorId,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'STATUTORY_RULE_CREATED',
      resourceType: 'HrmsStatutoryRuleSet',
      resourceId: created.id,
      summary: `Created statutory rule ${created.code} v${created.version} (${created.jurisdiction}/${created.ruleType}) in DRAFT`,
    });

    return created;
  }

  /**
   * Authorized verification gate required before production payroll processing.
   * Requires HRMS_PAYROLL_APPROVE (or workspace owner).
   */
  async verifyStatutoryRule(actorId: string, workspaceId: string, ruleId: string, dto: VerifyStatutoryRuleSetDto) {
    const { isOwner } = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );

    const rule = await this.prisma.hrmsStatutoryRuleSet.findFirst({
      where: { id: ruleId, workspaceId },
    });
    if (!rule) {
      throw new NotFoundException({ code: 'STATUTORY_RULE_NOT_FOUND', message: 'Statutory rule set not found.' });
    }
    if (rule.status === 'ARCHIVED') {
      throw new ForbiddenException({ code: 'STATUTORY_RULE_ARCHIVED', message: 'Archived statutory rules cannot be verified.' });
    }

    const verified = await this.prisma.$transaction(async (tx) => {
      // Supersede older verified versions of the same code
      await tx.hrmsStatutoryRuleSet.updateMany({
        where: {
          workspaceId,
          code: rule.code,
          status: 'VERIFIED',
          id: { not: rule.id },
        },
        data: { status: 'SUPERSEDED' },
      });

      return tx.hrmsStatutoryRuleSet.update({
        where: { id: rule.id },
        data: {
          status: 'VERIFIED',
          verifiedById: actorId,
          verifiedAt: new Date(),
          verificationNotes: dto.verificationNotes.trim(),
        },
      });
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'STATUTORY_RULE_VERIFIED',
      resourceType: 'HrmsStatutoryRuleSet',
      resourceId: verified.id,
      summary: `Verified statutory rule ${verified.code} v${verified.version} for production payroll${isOwner ? ' (Owner)' : ''}`,
      metadata: { notes: dto.verificationNotes },
    });

    return verified;
  }

  evaluateStatutoryReadiness(
    settings: { statutoryEnabled: boolean; requireStatutoryVerification: boolean; jurisdiction: string },
    rules: Array<{ id: string; code: string; ruleType: string; jurisdiction: string; status: string; effectiveFrom: Date; effectiveTo: Date | null; verifiedAt: Date | null; version: number }>,
    asOfDate: Date,
  ) {
    if (!settings.statutoryEnabled) {
      return { ready: true, unverifiedRules: [], verifiedRuleTypes: [], message: 'Statutory deductions are disabled for this workspace.' };
    }
    const jur = (settings.jurisdiction || 'IN').toUpperCase();
    const relevant = rules.filter(
      (r) =>
        r.jurisdiction.toUpperCase() === jur &&
        r.effectiveFrom <= asOfDate &&
        (!r.effectiveTo || r.effectiveTo >= asOfDate) &&
        (r.status === 'DRAFT' || r.status === 'VERIFIED'),
    );

    const verifiedRuleTypes = Array.from(
      new Set(relevant.filter((r) => r.status === 'VERIFIED' && r.verifiedAt).map((r) => r.ruleType)),
    );
    const unverifiedRules = relevant
      .filter((r) => r.status === 'DRAFT' || !r.verifiedAt)
      .filter((r) => !verifiedRuleTypes.includes(r.ruleType))
      .map((r) => ({ id: r.id, code: r.code, ruleType: r.ruleType, version: r.version }));

    if (!settings.requireStatutoryVerification) {
      return {
        ready: true,
        unverifiedRules,
        verifiedRuleTypes,
        message: 'Statutory verification gate is disabled in payroll settings.',
      };
    }

    if (relevant.length === 0) {
      return {
        ready: false,
        unverifiedRules: [],
        verifiedRuleTypes: [],
        message: `No active statutory rule sets found for jurisdiction ${jur}. Configure and verify statutory rules before production payroll processing.`,
      };
    }

    if (unverifiedRules.length > 0) {
      return {
        ready: false,
        unverifiedRules,
        verifiedRuleTypes,
        message: `${unverifiedRules.length} statutory rule set(s) require authorized verification before production payroll processing.`,
      };
    }

    return {
      ready: true,
      unverifiedRules: [],
      verifiedRuleTypes,
      message: `All active statutory rules (${verifiedRuleTypes.join(', ')}) are verified for ${jur}.`,
    };
  }

  /**
   * Resolves effective verified statutory rules for a pay period and enforces the verification gate when required.
   */
  async resolveEffectiveStatutoryRules(workspaceId: string, asOfDate: Date, enforceVerifiedForProduction: boolean) {
    const [settings, rules] = await Promise.all([
      this.ensureSettings(workspaceId),
      this.prisma.hrmsStatutoryRuleSet.findMany({
        where: {
          workspaceId,
          status: { in: ['DRAFT', 'VERIFIED'] },
        },
        orderBy: [{ version: 'desc' }, { effectiveFrom: 'desc' }],
      }),
    ]);

    const readiness = this.evaluateStatutoryReadiness(settings, rules, asOfDate);
    if (enforceVerifiedForProduction && settings.statutoryEnabled && settings.requireStatutoryVerification && !readiness.ready) {
      throw new ConflictException({
        code: 'STATUTORY_CONFIG_UNVERIFIED',
        message: readiness.message,
        unverifiedRules: readiness.unverifiedRules,
      });
    }

    const jur = (settings.jurisdiction || 'IN').toUpperCase();
    const pick = (ruleType: string) => {
      const candidates = rules.filter(
        (r) =>
          r.jurisdiction.toUpperCase() === jur &&
          r.ruleType === ruleType &&
          r.effectiveFrom <= asOfDate &&
          (!r.effectiveTo || r.effectiveTo >= asOfDate),
      );
      return candidates.find((c) => c.status === 'VERIFIED') || candidates[0] || null;
    };

    const pf = pick('PF');
    const esi = pick('ESI');
    const pt = pick('PT');
    const tds = pick('TDS');

    return {
      settings,
      readiness,
      rules: { pf, esi, pt, tds },
      snapshot: {
        jurisdiction: jur,
        asOfDate: asOfDate.toISOString(),
        verified: readiness.ready,
        appliedRules: [pf, esi, pt, tds]
          .filter((r): r is NonNullable<typeof r> => Boolean(r))
          .map((r) => ({
            id: r.id,
            code: r.code,
            ruleType: r.ruleType,
            version: r.version,
            status: r.status,
            verifiedById: r.verifiedById,
            verifiedAt: r.verifiedAt,
          })),
      },
    };
  }
}
