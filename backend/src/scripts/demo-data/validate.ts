import { PrismaClient } from '@prisma/client';
import { EXTERNAL_CHANNELS, MODULE_CODES } from './config';
import { readMarker } from './setup';

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

export interface WorkspaceValidation {
  workspaceId: string;
  name: string;
  industry: string;
  counts: Record<string, number>;
  checks: Check[];
}

const n = (rows: Array<{ n: bigint | number }>) => Number(rows[0]?.n ?? 0);

/** Read-only consistency checks for one demo workspace. */
export async function validateWorkspace(
  prisma: PrismaClient,
  workspaceId: string,
): Promise<WorkspaceValidation> {
  const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  const marker = readMarker(ws.settings);
  const w = { workspaceId };
  const [
    employees,
    activeEmployees,
    memberships,
    departments,
    projects,
    tasks,
    attendance,
    leaves,
    balances,
    expenses,
    tickets,
    assets,
    candidates,
    goals,
    notifications,
  ] = await Promise.all([
    prisma.employee.count({ where: w }),
    prisma.employee.count({ where: { ...w, status: { in: ['ACTIVE', 'PROBATION'] } } }),
    prisma.workspaceMembership.count({ where: w }),
    prisma.department.count({ where: w }),
    prisma.project.count({ where: w }),
    prisma.task.count({ where: w }),
    prisma.attendanceRecord.count({ where: w }),
    prisma.leaveRequest.count({ where: w }),
    prisma.hrmsLeaveBalance.count({ where: w }),
    prisma.hrmsExpenseClaim.count({ where: w }),
    prisma.hrmsHelpdeskTicket.count({ where: w }),
    prisma.hrmsAsset.count({ where: w }),
    prisma.hrmsCandidate.count({ where: w }),
    prisma.hrmsEmployeeGoal.count({ where: w }),
    prisma.notification.count({ where: w }),
  ]);
  const counts = {
    employees,
    activeEmployees,
    memberships,
    departments,
    projects,
    tasks,
    attendance,
    leaves,
    balances,
    expenses,
    tickets,
    assets,
    candidates,
    goals,
    notifications,
  };
  const checks: Check[] = [];
  const check = (name: string, bad: number, detail = '') =>
    checks.push({ name, ok: bad === 0, detail: bad ? `${bad} row(s) ${detail}`.trim() : 'ok' });

  check(
    'Check-out after check-in',
    n(
      await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM attendance_records WHERE workspace_id = ${workspaceId} AND check_out_at IS NOT NULL AND check_in_at IS NOT NULL AND check_out_at <= check_in_at`,
    ),
    'end before they start',
  );
  check(
    'Attendance only during employment',
    n(
      await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM attendance_records a JOIN employees e ON e.id = a.employee_id WHERE a.workspace_id = ${workspaceId} AND (a.date < date_trunc('day', e.joining_date) OR (e.exit_date IS NOT NULL AND a.date > e.exit_date))`,
    ),
    'outside the employment window',
  );
  check(
    'Leave days are not marked present',
    n(
      await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM attendance_records a JOIN leave_requests l ON l.employee_id = a.employee_id AND l.status = 'APPROVED' AND l.duration_mode = 'FULL_DAY' AND a.date BETWEEN l.start_date AND l.end_date WHERE a.workspace_id = ${workspaceId} AND a.status IN ('PRESENT', 'LATE') AND a.is_holiday = false AND a.is_weekly_off = false`,
    ),
    'present during an approved full-day leave',
  );
  check(
    'On-leave days have an approved leave',
    n(
      await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM attendance_records a WHERE a.workspace_id = ${workspaceId} AND a.status = 'ON_LEAVE' AND NOT EXISTS (SELECT 1 FROM leave_requests l WHERE l.employee_id = a.employee_id AND l.status = 'APPROVED' AND a.date BETWEEN l.start_date AND l.end_date)`,
    ),
    'on leave without an approved request',
  );
  check(
    'No attendance in the future',
    await prisma.attendanceRecord.count({ where: { ...w, checkInAt: { gt: new Date() } } }),
    'checked in after now',
  );
  check(
    'Done tasks have a completion time',
    n(
      await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM tasks t JOIN task_statuses s ON s.id = t.status_id WHERE t.workspace_id = ${workspaceId} AND s.category = 'DONE' AND (t.completed_at IS NULL OR t.completed_at > now())`,
    ),
    'done without a valid completion time',
  );
  check(
    'Assignees belong to the workspace',
    n(
      await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM task_assignments ta WHERE ta.workspace_id = ${workspaceId} AND NOT EXISTS (SELECT 1 FROM workspace_memberships m WHERE m.workspace_id = ta.workspace_id AND m.user_id = ta.user_id)`,
    ),
    'assigned to non-members',
  );
  check(
    'Leave balances never negative',
    n(
      await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM hrms_leave_balances b JOIN hrms_leave_types t ON t.id = b.leave_type_id WHERE b.workspace_id = ${workspaceId} AND t.code <> 'UNPAID' AND (b.allocated + b.accrued + b.carried_forward + b.adjusted) - (b.used + b.pending + b.encashed + b.expired) < -0.001`,
    ),
    'with a negative available balance',
  );
  const synthetic = await prisma.workspaceMembership.findMany({
    where: { ...w, userId: { not: ws.ownerId } },
    select: { user: { select: { email: true, phoneNumber: true } } },
  });
  check(
    'Synthetic people cannot sign in or be messaged',
    synthetic.filter((m) => m.user.email || m.user.phoneNumber).length,
    'have an e-mail or phone',
  );

  const configs = await prisma.notificationChannelConfig.findMany({
    where: { scopeKey: workspaceId, channel: { in: [...EXTERNAL_CHANNELS] } },
  });
  check(
    'External channels locked for the workspace',
    EXTERNAL_CHANNELS.filter(
      (c) => !configs.some((x) => x.channel === c && x.isForcedDisabled && !x.isEnabled),
    ).length,
    'channel(s) not locked',
  );
  const consents = await prisma.notificationConsent.findMany({
    where: { userId: ws.ownerId, scopeKey: workspaceId, status: 'OPTED_OUT' },
  });
  check(
    'Demo account opted out of external channels here',
    EXTERNAL_CHANNELS.filter((c) => !consents.some((x) => x.channel === c)).length,
    'channel(s) still opted in',
  );
  const pending = await prisma.notificationDelivery
    .count({
      where: {
        workspaceId,
        channel: { not: 'IN_APP' },
        status: { in: ['PENDING', 'QUEUED', 'SENDING', 'RETRYING'] },
      },
    })
    .catch(() => 0);
  check('No outbound deliveries queued', pending, 'external deliveries waiting');

  const sub = await prisma.workspaceSubscription.findUnique({ where: { workspaceId } });
  const items = await prisma.subscriptionItem.findMany({
    where: { workspaceId, status: 'ACTIVE' },
  });
  check(
    'Complimentary subscription with all modules',
    sub?.status === 'COMPLIMENTARY' &&
      MODULE_CODES.every((c) => items.some((i) => i.moduleCode === c))
      ? 0
      : 1,
    `status ${sub?.status ?? 'none'}`,
  );
  const payments = await prisma.payment.count({ where: { workspaceId } });
  check('No payments recorded', payments, 'payment(s)');
  for (const i of items) {
    const used = await prisma.moduleSeatAssignment.count({
      where: { workspaceId, moduleCode: i.moduleCode },
    });
    check(
      `Seats within purchase (${i.moduleCode})`,
      used > i.seats ? used - i.seats : 0,
      `over ${i.seats} seats`,
    );
  }

  return { workspaceId, name: ws.name, industry: marker?.industry || '?', counts, checks };
}
