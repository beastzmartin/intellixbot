/**
 * Completion integrity report (read-only, dry run). Lists the records that break the completion lifecycle
 * invariants, so they can be reviewed before anything is repaired. It never writes.
 *
 *   npx ts-node -r dotenv/config src/scripts/report-completion-integrity.ts [--json]
 *
 * Counts and task ids only: no proof notes, files, GPS or signatures are read or printed.
 */
import { PrismaClient } from '@prisma/client';

type Row = Record<string, unknown>;

const CHECKS: Array<{ key: string; meaning: string; repair: string; sql: string }> = [
  {
    key: 'done_without_completed_at',
    meaning: 'Task in a DONE status without a completion time',
    repair:
      'Set completed_at from the latest task.completed activity after review; never reopen automatically.',
    sql: `SELECT t.id, t.workspace_id FROM tasks t JOIN task_statuses s ON s.id = t.status_id
          WHERE s.category = 'DONE' AND t.completed_at IS NULL AND t.deleted_at IS NULL LIMIT 500`,
  },
  {
    key: 'open_with_completed_at',
    meaning: 'Task in an open status that still carries a completion time',
    repair: 'Clear completed_at after confirming the task was reopened (task.reopened activity).',
    sql: `SELECT t.id, t.workspace_id FROM tasks t JOIN task_statuses s ON s.id = t.status_id
          WHERE s.category IN ('NOT_STARTED','ACTIVE') AND t.completed_at IS NOT NULL AND t.deleted_at IS NULL LIMIT 500`,
  },
  {
    key: 'status_from_other_workspace',
    meaning: 'Task whose status belongs to another workspace',
    repair: 'Move to the matching status of its own workspace; needs a person to choose.',
    sql: `SELECT t.id, t.workspace_id, s.workspace_id AS status_workspace_id FROM tasks t
          JOIN task_statuses s ON s.id = t.status_id WHERE s.workspace_id <> t.workspace_id LIMIT 500`,
  },
  {
    key: 'several_open_proofs',
    meaning: 'More than one proof waiting for review on one task',
    repair: 'Mark all but the newest as SUPERSEDED.',
    sql: `SELECT task_id, COUNT(*)::int AS open_proofs FROM task_completion_proofs
          WHERE status IN ('SUBMITTED','PENDING_REVIEW') GROUP BY task_id HAVING COUNT(*) > 1 LIMIT 500`,
  },
  {
    key: 'proof_reused_after_reopen',
    meaning:
      'Reopened task whose only proof predates the reopen (cycle 1 history before the cycle migration)',
    repair:
      'Report only: earlier cycles cannot be reconstructed reliably. Readiness asks for fresh proof once the task is reopened again.',
    sql: `SELECT p.task_id, MAX(p.submitted_at) AS last_proof_at, MAX(a.created_at) AS last_reopen_at
          FROM task_completion_proofs p JOIN task_activities a ON a.task_id = p.task_id AND a.activity_type = 'task.reopened'
          JOIN tasks t ON t.id = p.task_id
          WHERE t.completion_cycle = 1
          GROUP BY p.task_id HAVING MAX(p.submitted_at) < MAX(a.created_at) LIMIT 500`,
  },
  {
    key: 'approved_completion_not_executed',
    meaning:
      'Approved completion whose COMPLETE_TASK action failed or is still waiting while the task is open',
    repair:
      'Fix what blocks the task, then retry the request’s actions (ApprovalActionsService.retry).',
    sql: `SELECT e.request_id, r.task_id, e.status, e.attempts FROM approval_action_executions e
          JOIN approval_requests r ON r.id = e.request_id JOIN tasks t ON t.id = r.task_id
          JOIN task_statuses s ON s.id = t.status_id
          WHERE e.type = 'COMPLETE_TASK' AND e.status IN ('FAILED','PENDING') AND r.status = 'APPROVED' AND s.category <> 'DONE' LIMIT 500`,
  },
  {
    key: 'approved_proof_on_new_cycle_task',
    meaning: 'Proof rows tagged with a cycle newer than their task (should be impossible)',
    repair: 'Investigate; indicates a write outside the completion engine.',
    sql: `SELECT p.id, p.task_id FROM task_completion_proofs p JOIN tasks t ON t.id = p.task_id
          WHERE p.completion_cycle > t.completion_cycle LIMIT 500`,
  },
];

async function main() {
  const asJson = process.argv.includes('--json');
  const prisma = new PrismaClient();
  const report: Array<{
    key: string;
    meaning: string;
    repair: string;
    count: number | null;
    error?: string;
    sample: Row[];
  }> = [];
  try {
    for (const c of CHECKS) {
      try {
        const rows = await prisma.$queryRawUnsafe<Row[]>(c.sql);
        report.push({
          key: c.key,
          meaning: c.meaning,
          repair: c.repair,
          count: rows.length,
          sample: rows.slice(0, 10),
        });
      } catch (e: any) {
        // e.g. the completion-cycle migration is not applied yet on this database
        report.push({
          key: c.key,
          meaning: c.meaning,
          repair: c.repair,
          count: null,
          error: String(e?.meta?.message || e?.message || e).slice(0, 160),
          sample: [],
        });
      }
    }
  } finally {
    await prisma.$disconnect();
  }
  if (asJson) {
    console.log(JSON.stringify(report, (_k, v) => (typeof v === 'bigint' ? Number(v) : v), 2));
    return;
  }
  for (const r of report) {
    if (r.count === null) {
      console.log(`SKIP ${r.key}: could not run (${r.error})`);
      continue;
    }
    console.log(
      `${r.count === 0 ? 'OK  ' : 'FIND'} ${r.key}: ${r.count}${r.count === 500 ? '+' : ''} — ${r.meaning}`,
    );
    if (r.count) console.log(`     repair: ${r.repair}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
