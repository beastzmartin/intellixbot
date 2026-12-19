/**
 * Unified commerce migration jobs (Master Prompt 01, Phases B-D). Server console only; no web route.
 *   npm run commerce:migrate -- backfill [--dry-run]
 *   npm run commerce:migrate -- validate [--workspace <id> ...]
 *   npm run commerce:migrate -- switch --workspace <id> [--workspace <id> ...] [--dry-run]
 *   npm run commerce:migrate -- switch --all [--dry-run]
 *   npm run commerce:migrate -- rollback --workspace <id> --reason "<why>"
 * Every run is recorded in commerce_migration_runs with its exceptions. Nothing is deleted or reset; take a
 * pg_dump first anyway (docs/billing/unified-commerce/05_MIGRATION_RUNBOOK.md).
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../core/database/prisma.service';
import {
  CommerceMigrationService,
  RunReport,
} from '../modules/saas/commerce/commerce-migration.service';
import { CentralWalletService } from '../modules/saas/core/central-wallet.service';
import { EntitlementsService } from '../modules/saas/core/entitlements.service';
import { PlatformSettingsService } from '../modules/saas/core/platform-settings.service';
import { SubscriptionsService } from '../modules/saas/core/subscriptions.service';
import { UnifiedEntitlementsService } from '../modules/saas/core/unified-entitlements.service';
import { WalletLedgerEngine } from '../modules/saas/core/wallet-ledger.engine';
import { WalletsService } from '../modules/saas/core/wallets.service';

function args() {
  const a = process.argv.slice(2);
  const job = a[0];
  const workspaces: string[] = [];
  let reason = '';
  for (let i = 1; i < a.length; i++) {
    if (a[i] === '--workspace') workspaces.push(a[++i]);
    if (a[i] === '--reason') reason = a[++i] || '';
  }
  return { job, workspaces, reason, dryRun: a.includes('--dry-run'), all: a.includes('--all') };
}

export function buildCommerceMigration(prisma: PrismaService): CommerceMigrationService {
  const settings = new PlatformSettingsService(prisma);
  const subscriptions = new SubscriptionsService(prisma, settings);
  const unified = new UnifiedEntitlementsService(prisma, settings, subscriptions);
  const entitlements = new EntitlementsService(prisma, subscriptions, settings, undefined, unified);
  const wallets = new WalletsService(prisma, settings);
  const central = new CentralWalletService(prisma, wallets, entitlements);
  const ledger = new WalletLedgerEngine(prisma, wallets, central);
  return new CommerceMigrationService(
    prisma,
    settings,
    subscriptions,
    unified,
    ledger,
    entitlements,
  );
}

function print(r: RunReport) {
  const { exceptions, ...head } = r;
  console.log(JSON.stringify(head, null, 2));
  for (const e of exceptions.slice(0, 200))
    console.log(`${e.severity}\t${e.kind}\t${e.workspaceId ?? '-'}\t${JSON.stringify(e.detail)}`);
  if (exceptions.length > 200)
    console.log(
      `… ${exceptions.length - 200} more in commerce_migration_exceptions (run ${r.runId})`,
    );
}

async function main(): Promise<void> {
  const { job, workspaces, reason, dryRun, all } = args();
  const client = new PrismaClient();
  const prisma = client as unknown as PrismaService;
  const svc = buildCommerceMigration(prisma);
  try {
    if (job === 'backfill') return print(await svc.backfill({ dryRun, startedBy: 'console' }));
    if (job === 'validate')
      return print(
        await svc.validate({
          workspaceIds: workspaces.length ? workspaces : undefined,
          startedBy: 'console',
        }),
      );
    if (job === 'switch') {
      if (!all && !workspaces.length)
        throw new Error('Name workspaces with --workspace <id>, or pass --all.');
      return print(
        await svc.switch({
          workspaceIds: all ? undefined : workspaces,
          dryRun,
          startedBy: 'console',
        }),
      );
    }
    if (job === 'rollback') {
      if (!workspaces.length || !reason.trim())
        throw new Error('rollback needs --workspace <id> and --reason "<why>".');
      return print(await svc.rollback({ workspaceIds: workspaces, reason, startedBy: 'console' }));
    }
    throw new Error(
      'Usage: commerce:migrate -- backfill|validate|switch|rollback (see the file header).',
    );
  } finally {
    await client.$disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
