/**
 * Copies files that are still on the server disk to Cloudflare R2 and repoints their database rows.
 *   npm run storage:migrate-local-to-r2                 (dry run: lists what would move, changes nothing)
 *   npm run storage:migrate-local-to-r2 -- --apply      (uploads, verifies, updates rows)
 * In the production container (no ts-node):  node dist/scripts/migrate-local-storage-to-r2.js [--apply]
 * Options: --uploads-root <dir> (default ./uploads), --batch <n> (default 200).
 * Needs Cloudflare R2 enabled and fully configured in Super Admin → Integrations. Local files are never deleted;
 * remove them yourself after checking downloads work. Safe to run again: finished rows are skipped.
 */
import 'dotenv/config';
import * as path from 'path';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { authConfig } from '../config/auth.config';
import { validateEnvironment } from '../config/env.validation';
import { DatabaseModule } from '../core/database/database.module';
import { PrismaService } from '../core/database/prisma.service';
import { SecretBoxService } from '../modules/auth/services/secret-box.service';
import { PlatformAuditService } from '../modules/saas/core/platform-audit.service';
import { PlatformIntegrationsService } from '../modules/integrations/platform-integrations.service';
import { CloudflareR2Driver } from '../modules/integrations/cloudflare-r2.driver';
import { LocalStorageDriver } from '../modules/integrations/local-storage.driver';
import { LocalToR2Migrator, MigrationStore } from '../modules/integrations/local-to-r2-migration';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [authConfig],
      // PHX-018: an administrative process checks the same deployment settings as the API before it starts
      validate: validateEnvironment,
      envFilePath: ['.env', '.env.local'],
    }),
    DatabaseModule,
  ],
  providers: [SecretBoxService, PlatformAuditService, PlatformIntegrationsService],
})
class StorageMigrationModule {}

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const uploadsRoot = path.resolve(
    argValue('--uploads-root') || path.join(process.cwd(), 'uploads'),
  );
  const batchSize = Math.max(1, Math.min(1000, Number(argValue('--batch') || 200)));

  const app = await NestFactory.createApplicationContext(StorageMigrationModule, {
    logger: ['error', 'warn'],
  });
  try {
    const integrations = app.get(PlatformIntegrationsService);
    const prisma = app.get(PrismaService);
    const provider = await integrations.getInternalProvider('CLOUDFLARE_R2');
    if (!provider || !provider.isEnabled || !provider.isConfigured) {
      throw new Error(
        'Cloudflare R2 must be enabled and completely configured in Super Admin → Integrations first.',
      );
    }
    const r2Config = integrations.buildR2ConfigObject(provider.config, provider.credentials);
    const migrator = new LocalToR2Migrator(
      prisma as unknown as MigrationStore,
      new LocalStorageDriver(uploadsRoot),
      new CloudflareR2Driver(r2Config),
      { apply, pathPrefix: r2Config.pathPrefix, batchSize, log: (line) => console.log(line) },
    );
    console.log(
      `${apply ? 'APPLY' : 'DRY RUN'} — local files under ${uploadsRoot} → R2 bucket ${r2Config.bucket}`,
    );
    const s = await migrator.run();
    console.log('');
    console.log(
      apply
        ? `Migrated ${s.migrated}, missing on disk ${s.missingOnDisk}, checksum mismatch ${s.checksumMismatch}, failed ${s.failed}.`
        : `Would migrate ${s.wouldMigrate}, missing on disk ${s.missingOnDisk}. Run again with --apply to copy them.`,
    );
    if (s.failed > 0 || s.checksumMismatch > 0) process.exitCode = 1;
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
