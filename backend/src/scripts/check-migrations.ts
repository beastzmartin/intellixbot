/**
 * Validates Prisma migration history, naming, ordering, non-destructive forward safety,
 * and (with --verify-db) clean/representative database deployment + schema drift checking.
 *
 * Usage:
 *   npm run db:check-migrations
 *   DATABASE_URL="postgresql://..." npm run db:check-migrations -- --verify-db
 */
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync, spawnSync } from 'child_process';

const FROZEN_DUPLICATE_TIMESTAMPS: Record<string, string[]> = {
  '20261130180000': [
    '20261130180000_admin_api_integrations_r2_gmaps',
    '20261130180000_saas_platform',
  ],
  '20261224000000': [
    '20261224000000_hrms_workforce_management',
    '20261224000000_team_workspace_unification',
  ],
  '20261230000000': [
    '20261230000000_automation_runtime_wallet_holds',
    '20261230000000_platform_allowances',
  ],
  '20261231000000': [
    '20261231000000_automation_version_lineage',
    '20261231000000_hrms_part05_self_service_admin_analytics',
  ],
  '20270101000000': [
    '20270101000000_automation_studio_governance',
    '20270101000000_calendar_google_import',
  ],
  '20270110000000': [
    '20270110000000_hrms_attendance_payroll_deep_integration',
    '20270110000000_remove_automations',
  ],
  '20270119000000': [
    '20270119000000_notification_command_center',
    '20270119000000_whatsapp_inbound_events',
  ],
};

const POLICY_FREEZE_TIMESTAMP = '20270205000000';
const DESTRUCTIVE_SQL_REGEX =
  /\bDROP\s+(?:TABLE|COLUMN|SCHEMA|VIEW|DATABASE)\b|\bTRUNCATE\b|\bALTER\s+TABLE\s+[^\n;]+\s+ALTER\s+COLUMN\s+[^\n;]+\s+TYPE\b/i;

// Known intentional PostgreSQL-only DDL managed via raw SQL in existing migrations
// (composite tenant FKs, BRIN/GIN/partial indexes, updated_at defaults, TIMESTAMPTZ parity).
const KNOWN_RAW_SQL_DIFF_LINE_PATTERNS: RegExp[] = [
  /^--/,
  /^$/,
  /^ALTER TABLE "(?:departments|employee_reporting_relationships|employees|inventory_\w+|material_\w+|sync_operations|teams|template_\w+|workspace_memberships)" DROP CONSTRAINT "(?:fk_|inventory_|material_|sync_operations_|template_)/,
  /^ALTER TABLE "teams" ADD CONSTRAINT "teams_(?:workspace|department)_id_fkey"/,
  /^DROP INDEX "(?:attendance_verification_reviews_workspace_id_date_key_status_id|idx_department_members_user_dept|departments_workspace_id_id_key|employees_workspace_id_id_key|generated_report_rows_task|location_points_recorded_at_brin_idx|idx_project_members_user_project|task_custom_field_values_option_keys_idx|time_entries_task_id_user_id_ended_at_idx|time_entries_workspace_id_approval_status_idx|workspaces_organization_id_id_key|notification_deliveries_active_queue_idx|outbox_events_active_pending_idx)";$/,
  /^CREATE (?:UNIQUE )?INDEX "(?:departments_workspace_id_id_key|employees_workspace_id_id_key|workspaces_organization_id_id_key)"/,
  /^ALTER INDEX "/,
  /^ALTER TABLE "[^"]+" (?:ALTER COLUMN "[^"]+" (?:DROP DEFAULT|SET DEFAULT CURRENT_TIMESTAMP|SET DATA TYPE TIMESTAMP\(3\)),?)+;?$/,
  /^ALTER COLUMN "[^"]+" (?:DROP DEFAULT|SET DEFAULT CURRENT_TIMESTAMP|SET DATA TYPE TIMESTAMP\(3\))[,;]?$/,
];

export interface MigrationCheckReport {
  migrationCount: number;
  frozenDuplicateTimestamps: string[];
  newDuplicateTimestamps: string[];
  invalidNames: string[];
  missingSqlFiles: string[];
  unguardedDestructiveNewMigrations: string[];
  driftStatements: string[];
  errors: string[];
}

function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n');
}

export function validateMigrationsOnDisk(migrationsDir: string): MigrationCheckReport {
  const report: MigrationCheckReport = {
    migrationCount: 0,
    frozenDuplicateTimestamps: [],
    newDuplicateTimestamps: [],
    invalidNames: [],
    missingSqlFiles: [],
    unguardedDestructiveNewMigrations: [],
    driftStatements: [],
    errors: [],
  };

  if (!fs.existsSync(migrationsDir)) {
    report.errors.push(`Migrations directory not found: ${migrationsDir}`);
    return report;
  }

  const dirs = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  report.migrationCount = dirs.length;
  const byTimestamp = new Map<string, string[]>();

  for (const name of dirs) {
    const match = /^(\d{14})_[a-z0-9_]+$/.exec(name);
    if (!match) {
      report.invalidNames.push(name);
      continue;
    }
    const ts = match[1];
    const list = byTimestamp.get(ts) || [];
    list.push(name);
    byTimestamp.set(ts, list);

    const sqlPath = path.join(migrationsDir, name, 'migration.sql');
    if (!fs.existsSync(sqlPath)) {
      report.missingSqlFiles.push(name);
      continue;
    }
    const rawSql = fs.readFileSync(sqlPath, 'utf8');
    if (ts >= POLICY_FREEZE_TIMESTAMP) {
      const stripped = stripSqlComments(rawSql);
      if (DESTRUCTIVE_SQL_REGEX.test(stripped) && !/--\s*@allow-destructive:/i.test(rawSql)) {
        report.unguardedDestructiveNewMigrations.push(name);
      }
    }
  }

  for (const [ts, list] of byTimestamp.entries()) {
    if (list.length <= 1) continue;
    const allowed = FROZEN_DUPLICATE_TIMESTAMPS[ts];
    if (allowed && JSON.stringify([...list].sort()) === JSON.stringify([...allowed].sort())) {
      report.frozenDuplicateTimestamps.push(ts);
    } else {
      report.newDuplicateTimestamps.push(`${ts}: ${list.join(', ')}`);
    }
  }

  for (const frozenTs of Object.keys(FROZEN_DUPLICATE_TIMESTAMPS)) {
    if (!byTimestamp.has(frozenTs)) {
      report.errors.push(`Historical migration prefix removed/renamed unexpectedly: ${frozenTs}`);
    }
  }

  if (report.invalidNames.length) {
    report.errors.push(`Invalid migration directory names: ${report.invalidNames.join(', ')}`);
  }
  if (report.missingSqlFiles.length) {
    report.errors.push(`Missing migration.sql in: ${report.missingSqlFiles.join(', ')}`);
  }
  if (report.newDuplicateTimestamps.length) {
    report.errors.push(
      `New duplicate migration timestamp prefixes disallowed: ${report.newDuplicateTimestamps.join('; ')}`,
    );
  }
  if (report.unguardedDestructiveNewMigrations.length) {
    report.errors.push(
      `New migration contains destructive SQL without '-- @allow-destructive: <reason>': ${report.unguardedDestructiveNewMigrations.join(', ')}`,
    );
  }

  return report;
}

export function filterUnexpectedSchemaDrift(diffScript: string): string[] {
  const unexpected: string[] = [];
  for (const rawLine of diffScript.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (KNOWN_RAW_SQL_DIFF_LINE_PATTERNS.some((p) => p.test(line))) continue;
    unexpected.push(line);
  }
  return unexpected;
}

function runPrisma(backendDir: string, args: string[], env: NodeJS.ProcessEnv): string {
  return execFileSync('npx', ['prisma', ...args], {
    cwd: backendDir,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function main() {
  const backendDir = path.resolve(__dirname, '../..');
  const migrationsDir = path.join(backendDir, 'prisma', 'migrations');
  const verifyDb = process.argv.includes('--verify-db');
  const urlIdx = process.argv.indexOf('--url');
  const targetUrl =
    (urlIdx >= 0 ? process.argv[urlIdx + 1] : undefined) || process.env.DATABASE_URL;

  const report = validateMigrationsOnDisk(migrationsDir);

  const val = spawnSync('npx', ['prisma', 'validate'], {
    cwd: backendDir,
    env: process.env,
    encoding: 'utf8',
  });
  if (val.status !== 0) {
    report.errors.push(`prisma validate failed:\n${val.stderr || val.stdout}`);
  }

  if (verifyDb) {
    if (!targetUrl) {
      report.errors.push('--verify-db requires DATABASE_URL or --url <postgresql://...>.');
    } else {
      const env = { ...process.env, DATABASE_URL: targetUrl };
      runPrisma(backendDir, ['migrate', 'deploy'], env);
      const statusOut = runPrisma(backendDir, ['migrate', 'status'], env);
      if (!/Database schema is up to date!/i.test(statusOut)) {
        report.errors.push(`prisma migrate status not up to date:\n${statusOut}`);
      }
      const diffOut = runPrisma(
        backendDir,
        ['migrate', 'diff', '--from-url', targetUrl, '--to-schema-datamodel', 'prisma/schema.prisma', '--script'],
        env,
      );
      report.driftStatements = filterUnexpectedSchemaDrift(diffOut);
      if (report.driftStatements.length) {
        report.errors.push(
          `Unexpected schema drift detected (${report.driftStatements.length} statement lines):\n` +
            report.driftStatements.slice(0, 40).join('\n'),
        );
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        migrationCount: report.migrationCount,
        frozenDuplicateTimestamps: report.frozenDuplicateTimestamps.length,
        unexpectedDriftLines: report.driftStatements.length,
        status: report.errors.length === 0 ? 'OK' : 'FAILED',
        errors: report.errors,
      },
      null,
      2,
    ),
  );

  if (report.errors.length > 0) {
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}
