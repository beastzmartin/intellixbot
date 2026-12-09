/**
 * Multi-industry demo data generator for Intellix.Bot. Deterministic, idempotent and resumable.
 * Full guide and coverage: docs/operations/DEMO_DATA_GENERATOR.md
 *
 *   npx ts-node src/scripts/generate-demo-data.ts --dry-run [--size full]          # nothing written
 *   npx ts-node src/scripts/generate-demo-data.ts --size small --industry IT_SERVICES
 *   npx ts-node src/scripts/generate-demo-data.ts --size full                        # all 20 industries
 *   npx ts-node src/scripts/generate-demo-data.ts --validate
 *   npx ts-node src/scripts/generate-demo-data.ts --reset --industry RETAIL --confirm-reset
 *   node dist/scripts/generate-demo-data.js ... --confirm-production                 # inside the backend container
 *
 * Safety: demo workspaces are created by the demo account through the app's services, every external
 * notification channel is locked for them before anything else happens, synthetic people have no e-mail
 * or phone, billing is a complimentary grant (no payment, no wallet), and reset refuses any workspace the
 * generator did not create.
 */
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { writeFileSync } from 'fs';
import { AppModule } from '../app.module';
import { PrismaService } from '../core/database/prisma.service';
import { PhoneService } from '../modules/auth/services/phone.service';
import { resolveAttendancePolicy } from '../modules/hr/domain/attendance-calculator';
import { DEFAULT_LEAVE_TYPES } from '../modules/hrms/domain/workforce-calculator';
import {
  DEFAULT_BATCH_SIZE,
  DEFAULT_SEED,
  DEMO_ACCOUNT,
  DEMO_KEY_PREFIX,
  SIZES,
  SizeName,
} from './demo-data/config';
import { keyId, WorkspaceContext } from './demo-data/context';
import { INDUSTRIES } from './demo-data/industries';
import { IndustryDefinition } from './demo-data/industry-types';
import { buildWorkspacePlan } from './demo-data/plan';
import { resetWorkspace, resolveResetTarget } from './demo-data/reset';
import {
  creationKeyFor,
  ensureDemoAccount,
  ensureWorkspaceAllowance,
  platformActor,
  prepareWorkspace,
  readMarker,
  writeMarker,
} from './demo-data/setup';
import { validateWorkspace, WorkspaceValidation } from './demo-data/validate';
import { writePlan } from './demo-data/writer';
import { SYNTHETIC_EMAIL_DOMAIN } from './demo-data/names';

interface Args {
  dryRun: boolean;
  reset: boolean;
  validate: boolean;
  confirmReset: boolean;
  confirmProduction: boolean;
  adoptPhoneAccount: boolean;
  emailOnly: boolean;
  seed: string;
  size: SizeName;
  industries: IndustryDefinition[];
  batchSize: number;
  report: string | null;
  anchor: Date | null;
}

function parseArgs(argv: string[]): Args {
  const get = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const has = (name: string) => argv.includes(`--${name}`);
  const size = (get('size') || 'full') as SizeName;
  if (!SIZES[size]) throw new Error(`--size must be one of ${Object.keys(SIZES).join(', ')}`);
  const codes = (get('industry') || '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const industries = codes.length
    ? codes.map(
        (c) =>
          INDUSTRIES.find((i) => i.code === c) ||
          fail(`Unknown industry ${c}. Known: ${INDUSTRIES.map((i) => i.code).join(', ')}`),
      )
    : INDUSTRIES;
  const anchor = get('anchor') ? new Date(get('anchor')!) : null;
  if (anchor && Number.isNaN(anchor.getTime()))
    throw new Error('--anchor must be an ISO date-time');
  return {
    dryRun: has('dry-run'),
    reset: has('reset'),
    validate: has('validate'),
    confirmReset: has('confirm-reset'),
    confirmProduction: has('confirm-production'),
    adoptPhoneAccount: has('adopt-phone-account'),
    emailOnly: has('email-only'),
    seed: get('seed') || DEFAULT_SEED,
    size,
    industries,
    batchSize: Number(get('batch') || DEFAULT_BATCH_SIZE),
    report: get('report') || null,
    anchor,
  };
}

function fail(message: string): never {
  throw new Error(message);
}

function databaseLabel(): string {
  const url = process.env.DATABASE_URL || '';
  const m = url.match(/@([^/:]+)(?::\d+)?\/([^?]+)/);
  return m ? `${m[1]}/${m[2]}` : '(unknown)';
}

const log = (m: string) => console.log(m);

/** Plans with placeholder ids, to count and check everything without touching the database. */
function dryRunContext(def: IndustryDefinition, args: Args): WorkspaceContext {
  const ids = { seed: args.seed, industry: def };
  const id = (k: string) => keyId(ids, `dry:${k}`);
  return {
    seed: args.seed,
    industry: def,
    size: SIZES[args.size],
    anchorAt: args.anchor || new Date(),
    workspaceId: id('workspace'),
    ownerUserId: id('owner'),
    ownerEmployeeId: id('owner-employee'),
    roleIds: Object.fromEntries(
      ['OWNER', 'ADMIN', 'MANAGER', 'DEPARTMENT_HEAD', 'HR_MANAGER', 'HR_EXECUTIVE', 'MEMBER'].map(
        (k) => [k, id(`role:${k}`)],
      ),
    ),
    statusIds: {
      backlog: id('s1'),
      todo: id('s2'),
      doing: id('s3'),
      review: id('s4'),
      done: id('s5'),
      cancelled: id('s6'),
    },
    leaveTypes: DEFAULT_LEAVE_TYPES.map((l) => ({
      id: id(`lt:${l.code}`),
      code: l.code,
      name: l.name,
      isPaid: l.isPaid,
      annualQuota: l.defaultAnnualQuota,
      prorate: true,
      accrualFrequency: l.accrualFrequency,
    })),
    expenseCategories: ['TRAVEL', 'MEALS', 'ACCOMMODATION', 'INTERNET', 'MEDICAL'].map((c) => ({
      id: id(`ec:${c}`),
      code: c,
      name: c,
    })),
    policy: resolveAttendancePolicy({
      employee: { id: 'x' },
      policies: [],
      workspaceSettings: { workStartTime: def.shifts[0].start, workEndTime: def.shifts[0].end },
    }),
  };
}

async function dryRun(args: Args): Promise<void> {
  const prisma = new PrismaClient();
  try {
    log(
      `DRY RUN — nothing is written. Database: ${databaseLabel()}  NODE_ENV=${process.env.NODE_ENV || '(unset)'}`,
    );
    const phone = new PhoneService().normalizeToE164(DEMO_ACCOUNT.phone, '+91');
    const byEmail = await prisma.user.findFirst({
      where: { email: DEMO_ACCOUNT.email },
      select: { id: true, phoneNumber: true, emailVerifiedAt: true, status: true },
    });
    const byPhone = await prisma.user.findFirst({
      where: { phoneNumber: phone },
      select: { id: true, email: true },
    });
    log(
      `Demo account ${DEMO_ACCOUNT.email} / ${phone}: ${byEmail ? `exists (${byEmail.id}, ${byEmail.status})` : byPhone && !args.emailOnly ? `phone already used by account ${byPhone.id} — generation stops unless --adopt-phone-account or --email-only` : `will be created${args.emailOnly ? ' e-mail only' : ''} (no password; owner sets it via Forgot password)`}`,
    );
    if (byEmail && byPhone && byEmail.id !== byPhone.id)
      log('  !! e-mail and phone belong to different accounts — generation would stop.');
    const owner = await prisma.platformAdmin.findFirst({
      where: {
        status: 'ACTIVE',
        OR: [{ isPrimaryOwner: true }, { role: { key: 'PLATFORM_OWNER' } }],
      },
      select: { id: true },
    });
    log(
      `Platform owner for audited grants: ${owner ? 'found' : 'MISSING (run grant-platform-owner)'}`,
    );
    const modules = await prisma.billingModule.findMany({
      where: { code: { in: ['TASK_MANAGEMENT', 'HRMS', 'ATTENDANCE_MANAGEMENT'] } },
      select: { code: true },
    });
    log(
      `Billing modules available for complimentary grant: ${modules.map((m) => m.code).join(', ') || 'NONE (run seed-billing-catalog)'}`,
    );
    const demo = await prisma.workspace.findMany({
      where: { creationKey: { startsWith: DEMO_KEY_PREFIX } },
      select: { name: true, creationKey: true, settings: true },
    });
    const others = await prisma.workspace.count({
      where: {
        OR: [{ creationKey: null }, { NOT: { creationKey: { startsWith: DEMO_KEY_PREFIX } } }],
      },
    });
    log(`Existing demo workspaces: ${demo.length}; other workspaces (never touched): ${others}`);

    const totals: Record<string, number> = {};
    let people = 0;
    const issues: string[] = [];
    for (const def of args.industries) {
      const started = Date.now();
      const plan = buildWorkspacePlan(dryRunContext(def, args));
      const counts = plan.tables.counts();
      for (const [k, v] of Object.entries(counts)) totals[k] = (totals[k] || 0) + v;
      people += plan.org.employees.length;
      if (plan.tables.get('user').some((u) => u.email || u.phoneNumber))
        issues.push(`${def.code}: a synthetic user has contact details`);
      if (
        plan.tables
          .get('hrmsCandidate')
          .some((c) => !c.email.endsWith(`@${SYNTHETIC_EMAIL_DOMAIN}`))
      )
        issues.push(`${def.code}: a candidate e-mail is deliverable`);
      if (plan.tables.get('notification').some((n) => n.channel !== 'IN_APP'))
        issues.push(`${def.code}: a non in-app notification`);
      const existing = demo.find((d) => d.creationKey === creationKeyFor(args.seed, def.code));
      log(
        `  ${def.code.padEnd(18)} ${def.name.padEnd(36)} people ${String(plan.org.employees.length).padStart(4)}  projects ${String(plan.work.projects.length).padStart(3)}  tasks ${String(plan.work.tasks).padStart(5)}  attendance ${String(plan.time.attendanceDays).padStart(6)}  ${existing ? `[exists: ${readMarker(existing.settings)?.status}]` : '[new]'}  ${Date.now() - started} ms`,
      );
    }
    log(
      `\nTotals for ${args.industries.length} workspace(s), size ${args.size}, seed ${args.seed}: ${people} people`,
    );
    for (const [k, v] of Object.entries(totals)) log(`  ${k.padEnd(28)} ${v}`);
    log('\nSafety checks');
    log(
      `  ${issues.length ? 'FAIL' : 'ok  '} synthetic data has no deliverable contacts and only in-app notifications${issues.length ? `: ${issues.join('; ')}` : ''}`,
    );
    log(
      '  ok   no payments, wallet entries, automations, webhooks, integrations or AI requests are planned (not in the table list)',
    );
    log(
      '  ok   EMAIL, WHATSAPP, WEB_PUSH and MOBILE_PUSH are force-disabled per demo workspace and the demo account is opted out, before any other step',
    );
    log(
      '  ok   writes are insert-only with deterministic ids (skipDuplicates); existing rows are never updated except the demo workspace marker and team/branch leads',
    );
    log(
      `  ${process.env.NODE_ENV === 'production' ? 'note' : 'ok  '} NODE_ENV=${process.env.NODE_ENV || '(unset)'}${process.env.NODE_ENV === 'production' ? ' — real runs need --confirm-production' : ''}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

async function generate(args: Args): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const results: WorkspaceValidation[] = [];
  try {
    const prisma = app.get(PrismaService);
    log(
      `Generating demo data. Database: ${databaseLabel()}  seed ${args.seed}  size ${args.size}  ${args.industries.length} industr${args.industries.length === 1 ? 'y' : 'ies'}`,
    );
    const account = await ensureDemoAccount(app, {
      adoptPhoneAccount: args.adoptPhoneAccount,
      emailOnly: args.emailOnly,
    });
    log(
      `Demo account ${DEMO_ACCOUNT.email} (${account.phone ?? 'no phone'}): ${account.created ? 'created without a password' : 'found'} — ${account.userId}`,
    );
    const admin = await platformActor(prisma);
    const missing: string[] = [];
    for (const def of args.industries)
      if (
        !(await prisma.workspace.findUnique({
          where: { creationKey: creationKeyFor(args.seed, def.code) },
          select: { id: true },
        }))
      )
        missing.push(def.code);
    const granted = await ensureWorkspaceAllowance(app, admin, account.userId, missing.length);
    if (granted)
      log(
        `Granted ${granted} extra workspace slot(s) to the demo account (admin grant, no payment).`,
      );

    for (const def of args.industries) {
      const started = Date.now();
      log(`\n== ${def.code} — ${def.name}`);
      const prepared = await prepareWorkspace(app, {
        industry: def,
        seed: args.seed,
        size: SIZES[args.size],
        demoUserId: account.userId,
        admin,
        anchorAt: args.anchor || undefined,
      });
      if (prepared.marker.status === 'COMPLETE' && prepared.marker.size === args.size) {
        log('  already complete — validating only');
      } else {
        const plan = buildWorkspacePlan(prepared.ctx);
        log(
          `  planned ${plan.org.employees.length} people, ${plan.work.projects.length} projects, ${plan.work.tasks} tasks, ${plan.time.attendanceDays} attendance days (${Date.now() - started} ms)`,
        );
        const counts = plan.tables.counts();
        await writePlan(prisma, prepared.ctx.workspaceId, plan.tables, {
          batchSize: args.batchSize,
          completed: prepared.marker.completedModels,
          log: (m) => log(`  ${m}`),
        });
        await writeMarker(prisma, prepared.ctx.workspaceId, {
          status: 'COMPLETE',
          size: args.size,
          counts,
        });
      }
      const v = await validateWorkspace(prisma, prepared.ctx.workspaceId);
      results.push(v);
      const failed = v.checks.filter((c) => !c.ok);
      log(
        `  ${failed.length ? `${failed.length} CHECK(S) FAILED: ${failed.map((c) => `${c.name} (${c.detail})`).join('; ')}` : `all ${v.checks.length} checks passed`}  ${Math.round((Date.now() - started) / 1000)} s`,
      );
    }
  } finally {
    await app.close();
  }
  report(args, results);
}

async function validateAll(args: Args): Promise<void> {
  const prisma = new PrismaClient();
  const results: WorkspaceValidation[] = [];
  try {
    for (const def of args.industries) {
      const ws = await prisma.workspace.findUnique({
        where: { creationKey: creationKeyFor(args.seed, def.code) },
        select: { id: true },
      });
      if (!ws) {
        log(`${def.code}: not generated`);
        continue;
      }
      const v = await validateWorkspace(prisma, ws.id);
      results.push(v);
      log(
        `${def.code.padEnd(18)} ${v.checks.filter((c) => c.ok).length}/${v.checks.length} checks ok  ${JSON.stringify(v.counts)}`,
      );
      for (const c of v.checks.filter((x) => !x.ok)) log(`   FAIL ${c.name}: ${c.detail}`);
    }
  } finally {
    await prisma.$disconnect();
  }
  report(args, results);
}

async function reset(args: Args): Promise<void> {
  if (!args.confirmReset)
    throw new Error(
      'Reset deletes demo workspaces. Add --confirm-reset (and --industry to limit it).',
    );
  const prisma = new PrismaClient();
  try {
    const demoUser = await prisma.user.findFirst({
      where: { email: DEMO_ACCOUNT.email },
      select: { id: true },
    });
    if (!demoUser) throw new Error('Demo account not found; nothing to reset.');
    for (const def of args.industries) {
      const ws = await prisma.workspace.findUnique({
        where: { creationKey: creationKeyFor(args.seed, def.code) },
        select: { id: true },
      });
      if (!ws) continue;
      const target = await resolveResetTarget(prisma, ws.id, demoUser.id);
      log(
        `Resetting ${def.code} — ${target.name} (${target.syntheticUserIds.length} synthetic people)`,
      );
      await resetWorkspace(prisma, target, log);
    }
  } finally {
    await prisma.$disconnect();
  }
}

function report(args: Args, results: WorkspaceValidation[]): void {
  const totals: Record<string, number> = {};
  for (const r of results)
    for (const [k, v] of Object.entries(r.counts)) totals[k] = (totals[k] || 0) + v;
  const failed = results.flatMap((r) =>
    r.checks.filter((c) => !c.ok).map((c) => `${r.industry}: ${c.name} — ${c.detail}`),
  );
  log(`\nTotals across ${results.length} demo workspace(s): ${JSON.stringify(totals)}`);
  log(failed.length ? `FAILED CHECKS:\n  ${failed.join('\n  ')}` : 'All validation checks passed.');
  if (args.report) {
    writeFileSync(
      args.report,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          database: databaseLabel(),
          seed: args.seed,
          size: args.size,
          totals,
          workspaces: results,
        },
        null,
        2,
      ),
    );
    log(`Report written to ${args.report}`);
  }
  if (failed.length) process.exitCode = 2;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const writes = !args.dryRun && !args.validate;
  if (writes && process.env.NODE_ENV === 'production' && !args.confirmProduction) {
    throw new Error(
      'This database is production (NODE_ENV=production). Re-run with --confirm-production once the owner has approved it.',
    );
  }
  if (args.dryRun) return dryRun(args);
  if (args.validate) return validateAll(args);
  if (args.reset) return reset(args);
  return generate(args);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
