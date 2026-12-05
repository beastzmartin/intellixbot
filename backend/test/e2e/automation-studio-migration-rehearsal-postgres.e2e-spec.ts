import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { AutomationFoundationService } from '../../src/modules/automations/foundation/automation-foundation.service';
import { AutomationCapabilityRegistry } from '../../src/modules/automations/foundation/capability-registry';
import { CORE_AUTOMATION_CAPABILITIES } from '../../src/modules/automations/foundation/core-capabilities';
import {
  legacySemanticsEqual,
  readLegacyColumns,
  toLegacyConfig,
} from '../../src/modules/automations/foundation/legacy-adapter';
import {
  parseDefinition,
  WorkflowDefinition,
} from '../../src/modules/automations/foundation/workflow-definition';
import { AI_AUTOMATION_CAPABILITIES } from '../../src/modules/ai/automation/ai-automation-capabilities';

/**
 * Migration rehearsal for 20261226000000_automation_studio_foundation on representative legacy data:
 * deploy everything before it, write rules the way pre-Studio code did, upgrade, compare, backfill, compare,
 * roll back with prisma/rollbacks/*.down.sql, compare, and upgrade again.
 *
 * Needs its own database whose name ends in automation_rehearsal_test; the public schema is dropped and rebuilt.
 * REHEARSAL_DATABASE_URL=<.../task_management_automation_rehearsal_test> npx jest --config ./test/jest-e2e.json \
 *   test/e2e/automation-studio-migration-rehearsal-postgres.e2e-spec.ts
 */
jest.setTimeout(300000);

const MIGRATION = '20261226000000_automation_studio_foundation';
const ROOT = path.join(__dirname, '../..');
const dbUrl = process.env.REHEARSAL_DATABASE_URL || '';
const suite = /automation_rehearsal_test(\?|$)/.test(dbUrl) ? describe : describe.skip;

function deploy(prismaDir: string) {
  execFileSync(
    path.join(ROOT, 'node_modules/.bin/prisma'),
    ['migrate', 'deploy', '--schema', path.join(prismaDir, 'schema.prisma')],
    { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: 'pipe', cwd: ROOT },
  );
}

/** A copy of prisma/ holding only the migrations that sort before the one under test. */
function prismaDirBefore(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'automation-rehearsal-'));
  fs.copyFileSync(path.join(ROOT, 'prisma/schema.prisma'), path.join(dir, 'schema.prisma'));
  fs.mkdirSync(path.join(dir, 'migrations'));
  fs.copyFileSync(
    path.join(ROOT, 'prisma/migrations/migration_lock.toml'),
    path.join(dir, 'migrations/migration_lock.toml'),
  );
  for (const m of fs.readdirSync(path.join(ROOT, 'prisma/migrations'))) {
    if (m < MIGRATION && fs.statSync(path.join(ROOT, 'prisma/migrations', m)).isDirectory()) {
      fs.cpSync(path.join(ROOT, 'prisma/migrations', m), path.join(dir, 'migrations', m), {
        recursive: true,
      });
    }
  }
  return dir;
}

const LEGACY_SNAPSHOT_SQL = `
  SELECT r.id, r.workspace_id, r.status, r.scope_type, r.scope_id, r.execution_policy, r.active_version,
         r.created_by_id, r.archived_at,
         (SELECT json_agg(json_build_object('version', v.version, 'trigger', v.trigger_config, 'conditions', v.condition_config,
                 'actions', v.action_config, 'published_at', v.published_at) ORDER BY v.version)
            FROM automation_rule_versions v WHERE v.rule_id = r.id) AS versions,
         (SELECT json_agg(json_build_object('status', e.status, 'causation', e.causation_id, 'chain', e.chain_depth,
                 'completed', e.completed_at) ORDER BY e.id)
            FROM automation_executions e WHERE e.rule_id = r.id) AS executions
    FROM automation_rules r ORDER BY r.id`;

suite('Automation Studio migration rehearsal (PostgreSQL)', () => {
  let prisma: PrismaClient;
  const registry = new AutomationCapabilityRegistry();
  registry.registerMany(CORE_AUTOMATION_CAPABILITIES);
  registry.registerMany(AI_AUTOMATION_CAPABILITIES);
  const ids = {
    user: 'a0000000-0000-4000-8000-000000000001',
    ws: 'a0000000-0000-4000-8000-000000000002',
    dept: 'a0000000-0000-4000-8000-000000000003',
  };
  const fixtures: Array<{
    id: string;
    trigger: object;
    conditions: object | null;
    actions: object[];
    status: string;
    policy: string;
    scope: [string, string | null];
  }> = [
    {
      id: 'b0000000-0000-4000-8000-000000000001',
      trigger: { triggerType: 'TASK_CREATED' },
      conditions: null,
      actions: [{ actionType: 'UPDATE_TASK_PRIORITY', config: { priority: 'HIGH' } }],
      status: 'ACTIVE',
      policy: 'STOP_ON_FAILURE',
      scope: ['WORKSPACE', null],
    },
    {
      id: 'b0000000-0000-4000-8000-000000000002',
      trigger: { triggerType: 'TASK_STATUS_CHANGED', options: { toStatus: 'DONE' } },
      conditions: [{ field: 'priority', operator: 'EQUALS', value: 'URGENT' }],
      actions: [
        { actionType: 'ADD_COMMENT', config: { content: 'Closed' } },
        {
          actionType: 'ASSIGN_USER',
          config: { strategy: 'ROUND_ROBIN', departmentId: 'a0000000-0000-4000-8000-000000000003' },
        },
      ],
      status: 'PAUSED',
      policy: 'CONTINUE_INDEPENDENT',
      scope: ['DEPARTMENT', 'a0000000-0000-4000-8000-000000000003'],
    },
    {
      id: 'b0000000-0000-4000-8000-000000000003',
      trigger: { triggerType: 'COMMENT_CREATED' },
      conditions: {
        logicalOperator: 'OR',
        conditions: [{ field: 'title', operator: 'CONTAINS', value: 'bug' }],
      },
      actions: [
        {
          actionType: 'SEND_NOTIFICATION',
          config: { message: 'New bug comment', channels: ['IN_APP', 'WHATSAPP'] },
        },
      ],
      status: 'ACTIVE',
      policy: 'STOP_ON_FAILURE',
      scope: ['WORKSPACE', null],
    },
    {
      id: 'b0000000-0000-4000-8000-000000000004',
      trigger: { triggerType: 'TASK_ARCHIVED' },
      conditions: {},
      actions: [{ actionType: 'POST_TO_SLACK', config: { channel: '#ops' } }],
      status: 'ACTIVE',
      policy: 'STOP_ON_FAILURE',
      scope: ['WORKSPACE', null],
    },
    {
      id: 'b0000000-0000-4000-8000-000000000005',
      trigger: { triggerType: 'TASK_COMPLETED' },
      conditions: null,
      actions: [
        {
          actionType: 'UPDATE_TASK_STATUS',
          config: { statusId: 'c0000000-0000-4000-8000-000000000001' },
        },
      ],
      status: 'ARCHIVED',
      policy: 'STOP_ON_FAILURE',
      scope: ['WORKSPACE', null],
    },
  ];

  const snapshot = async () => JSON.stringify(await prisma.$queryRawUnsafe(LEGACY_SNAPSHOT_SQL));
  const pendingEvents = async () =>
    prisma.$queryRawUnsafe<Array<{ id: string; status: string; payload: string }>>(
      `SELECT id, status, payload FROM outbox_events ORDER BY id`,
    );

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    const [{ db }] = await prisma.$queryRawUnsafe<Array<{ db: string }>>(
      'SELECT current_database() AS db',
    );
    if (!/automation_rehearsal_test$/.test(db)) throw new Error(`Refusing to rebuild ${db}`);
    await prisma.$executeRawUnsafe('DROP SCHEMA public CASCADE');
    await prisma.$executeRawUnsafe('CREATE SCHEMA public');
    deploy(prismaDirBefore());

    const cols = await prisma.$queryRawUnsafe<Array<{ column_name: string }>>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'automation_rules' AND column_name = 'engine'`,
    );
    expect(cols).toHaveLength(0); // really the pre-Studio schema

    await prisma.$executeRawUnsafe(
      `INSERT INTO users (id, updated_at) VALUES ('${ids.user}', now())`,
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO workspaces (id, owner_id, name, slug, created_by, updated_at) VALUES ('${ids.ws}', '${ids.user}', 'Rehearsal', 'rehearsal-ws', '${ids.user}', now())`,
    );
    for (const [i, f] of fixtures.entries()) {
      await prisma.$executeRawUnsafe(
        `INSERT INTO automation_rules (id, workspace_id, name, status, execution_policy, scope_type, scope_id, active_version, created_by_id, updated_at, archived_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 2, $8, now(), $9)`,
        f.id,
        ids.ws,
        `Legacy rule ${i + 1}`,
        f.status,
        f.policy,
        f.scope[0],
        f.scope[1],
        ids.user,
        f.status === 'ARCHIVED' ? new Date() : null,
      );
      // Two versions each, as updateRule produced; only the latest runs
      for (const version of [1, 2]) {
        await prisma.$executeRawUnsafe(
          `INSERT INTO automation_rule_versions (id, rule_id, version, trigger_config, condition_config, action_config, created_by_id)
           VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5, $6)`,
          f.id,
          version,
          JSON.stringify(f.trigger),
          f.conditions === null ? null : JSON.stringify(f.conditions),
          JSON.stringify(version === 1 ? [] : f.actions),
          ids.user,
        );
      }
    }
    // In-flight and finished runs, and an undelivered event the legacy engine must still pick up after the upgrade
    const v2 = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT id FROM automation_rule_versions WHERE rule_id = '${fixtures[0].id}' AND version = 2`,
    );
    for (const [status, causation] of [
      ['SUCCEEDED', 'evt-done'],
      ['RUNNING', 'evt-running'],
      ['QUEUED', 'evt-queued'],
    ]) {
      await prisma.$executeRawUnsafe(
        `INSERT INTO automation_executions (id, rule_id, version_id, workspace_id, trigger_event, status, causation_id)
         VALUES (gen_random_uuid()::text, $1, $2, $3, 'task.created', $4, $5)`,
        fixtures[0].id,
        v2[0].id,
        ids.ws,
        status,
        causation,
      );
    }
    await prisma.$executeRawUnsafe(
      `INSERT INTO outbox_events (id, event_type, workspace_id, aggregate_type, aggregate_id, payload, status, updated_at)
       VALUES ('d0000000-0000-4000-8000-000000000001', 'task.created', '${ids.ws}', 'TASK', 'task-1', '{"eventType":"task.created"}', 'PENDING', now())`,
    );
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('upgrades without changing rule semantics, statuses, versions, runs or pending events', async () => {
    const before = await snapshot();
    const eventsBefore = await pendingEvents();
    deploy(path.join(ROOT, 'prisma'));
    expect(await snapshot()).toBe(before);
    expect(await pendingEvents()).toEqual(eventsBefore);

    const rules = await prisma.$queryRawUnsafe<
      Array<{ engine: string; draft_definition: unknown; draft_revision: number }>
    >(`SELECT engine, draft_definition, draft_revision FROM automation_rules`);
    expect(
      rules.every(
        (r) => r.engine === 'LEGACY' && r.draft_definition === null && r.draft_revision === 0,
      ),
    ).toBe(true);
    const runs = await prisma.$queryRawUnsafe<
      Array<{ engine: string; execution_key: string | null }>
    >(`SELECT engine, execution_key FROM automation_executions`);
    expect(runs.every((r) => r.engine === 'LEGACY' && r.execution_key === null)).toBe(true);

    // The legacy engine's own query still finds the same active rules (engine filter included)
    const active = await prisma.automationRule.findMany({
      where: { workspaceId: ids.ws, status: 'ACTIVE', engine: 'LEGACY' },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    expect(active.map((r) => r.id)).toEqual(
      fixtures.filter((f) => f.status === 'ACTIVE').map((f) => f.id),
    );
  });

  it('backfills definitions that reproduce each stored rule, leaving legacy state alone', async () => {
    const before = await snapshot();
    const service = new AutomationFoundationService(prisma as never, null as never, registry);
    const report = await service.backfillDefinitions();
    expect(report.scanned).toBe(fixtures.length * 2);
    expect(report.converted).toBe(fixtures.length * 2);
    expect(report.unreadable).toEqual([]);
    // Stored shapes the classic engine accepts but cannot run as configured are listed, not hidden
    const flagged = new Map(report.withIssues.map((w) => [`${w.ruleId}`, w.codes]));
    expect(flagged.get(fixtures[2].id)).toContain('BILLING_CONTRACT_MISSING');
    expect(flagged.get(fixtures[3].id)).toContain('CAPABILITY_NOT_IN_LEGACY_ENGINE');
    expect(await snapshot()).toBe(before);

    const versions = await prisma.automationRuleVersion.findMany();
    for (const v of versions) {
      const legacy = readLegacyColumns(v).config;
      const parsed = parseDefinition(v.definition);
      expect(parsed.definition).not.toBeNull();
      const back = toLegacyConfig(parsed.definition as WorkflowDefinition, registry);
      expect(back && legacy && legacySemanticsEqual(back, legacy)).toBe(true);
    }
    expect((await service.backfillDefinitions()).converted).toBe(0);
  });

  it('rolls back with the down script and upgrades again', async () => {
    const before = await snapshot();
    const down = fs.readFileSync(path.join(ROOT, `prisma/rollbacks/${MIGRATION}.down.sql`), 'utf8');
    for (const stmt of down
      .split(';')
      .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
      .filter(Boolean)) {
      await prisma.$executeRawUnsafe(stmt);
    }
    await prisma.$executeRawUnsafe(
      `DELETE FROM "_prisma_migrations" WHERE migration_name = '${MIGRATION}'`,
    );
    const gone = await prisma.$queryRawUnsafe<Array<{ column_name: string }>>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_name IN ('automation_rules','automation_rule_versions','automation_executions')
          AND column_name IN ('engine','draft_definition','definition','execution_key')`,
    );
    expect(gone).toEqual([]);
    expect(await snapshot()).toBe(before);

    deploy(path.join(ROOT, 'prisma'));
    expect(await snapshot()).toBe(before);
    const defs = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*) AS n FROM automation_rule_versions WHERE definition IS NOT NULL`,
    );
    expect(Number(defs[0].n)).toBe(0); // dropped with the columns; re-run the backfill after re-upgrading
  });
});
