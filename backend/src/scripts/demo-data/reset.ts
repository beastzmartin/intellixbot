import { PrismaClient } from '@prisma/client';
import { DEMO_KEY_PREFIX } from './config';
import { readMarker } from './setup';
import { ModelName, WRITE_ORDER } from './tables';

/** Tables the planner writes that have a `workspaceId` column (deleted explicitly, newest first). */
const WORKSPACE_SCOPED: ModelName[] = WRITE_ORDER.filter(
  (m) => !['user', 'departmentMember', 'taskLabel', 'checklistItem', 'dashboardWidget'].includes(m),
);

export interface ResetTarget {
  workspaceId: string;
  name: string;
  industry: string;
  syntheticUserIds: string[];
}

/**
 * Checks that a workspace is a generator-made demo workspace owned by the demo account, and finds the
 * synthetic people that belong only to it. Throws for anything else, so a typo can never reach real data.
 */
export async function resolveResetTarget(
  prisma: PrismaClient,
  workspaceId: string,
  demoUserId: string,
): Promise<ResetTarget> {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId } });
  if (!ws) throw new Error(`Workspace ${workspaceId} not found.`);
  const marker = readMarker(ws.settings);
  if (!ws.creationKey?.startsWith(DEMO_KEY_PREFIX) || !marker)
    throw new Error(`Refusing: ${ws.name} was not created by the demo generator.`);
  if (ws.ownerId !== demoUserId)
    throw new Error(`Refusing: ${ws.name} is not owned by the demo account.`);

  const members = await prisma.workspaceMembership.findMany({
    where: { workspaceId, userId: { not: demoUserId } },
    select: { userId: true },
  });
  const ids = members.map((m) => m.userId);
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      email: true,
      phoneNumber: true,
      passwordCredential: { select: { userId: true } },
      workspaceMemberships: { select: { workspaceId: true } },
    },
  });
  const synthetic: string[] = [];
  for (const u of users) {
    const elsewhere = u.workspaceMemberships.some((m) => m.workspaceId !== workspaceId);
    // Only people the generator made: no contact, no password, no membership anywhere else
    if (!u.email && !u.phoneNumber && !u.passwordCredential && !elsewhere) synthetic.push(u.id);
  }
  return { workspaceId, name: ws.name, industry: marker.industry, syntheticUserIds: synthetic };
}

/** Removes one demo workspace with everything in it, then its synthetic people. */
export async function resetWorkspace(
  prisma: PrismaClient,
  target: ResetTarget,
  log: (m: string) => void,
): Promise<void> {
  const { workspaceId } = target;
  for (const model of [...WORKSPACE_SCOPED].reverse()) {
    const delegate = (
      prisma as unknown as Record<string, { deleteMany(a: unknown): Promise<{ count: number }> }>
    )[model];
    const res = await delegate.deleteMany({ where: { workspaceId } });
    if (res.count) log(`  ${model.padEnd(28)} ${res.count} deleted`);
  }
  // Rows the app created for this workspace that do not cascade with it
  await prisma.notificationConsent.deleteMany({ where: { scopeKey: workspaceId } });
  await prisma.notificationChannelConfig.deleteMany({ where: { scopeKey: workspaceId } });
  await prisma.notificationUserPreference.deleteMany({ where: { workspaceId } });
  const [invoices, payments, payrollRuns] = await Promise.all([
    prisma.workspaceInvoice.count({ where: { workspaceId } }),
    prisma.payment.count({ where: { workspaceId } }),
    prisma.hrmsPayrollRun.count({ where: { workspaceId } }),
  ]);
  if (invoices === 0 && payments === 0 && payrollRuns === 0) {
    await prisma.workspaceSubscription.deleteMany({ where: { workspaceId } });
  }
  await prisma.workspace.delete({ where: { id: workspaceId } });
  log(`  workspace ${target.name} deleted`);
  for (let i = 0; i < target.syntheticUserIds.length; i += 500) {
    const res = await prisma.user.deleteMany({
      where: {
        id: { in: target.syntheticUserIds.slice(i, i + 500) },
        email: null,
        phoneNumber: null,
      },
    });
    log(`  synthetic users ${res.count} deleted`);
  }
}
