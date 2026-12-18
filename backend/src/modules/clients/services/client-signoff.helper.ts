import { Prisma, PrismaClient } from '@prisma/client';

type Tx = Prisma.TransactionClient;

export interface SignOffTarget {
  projectId: string;
  entityType: string;
  entityId: string;
}

interface Answer {
  clientId: string | null;
  status: string;
  approvalStageId: string | null;
  reviewedByUserId: string | null;
  reviewedAt: Date | null;
  requestedAt: Date;
}

const AWAITING = 'AWAITING_CLIENT_APPROVAL';
const ANYBODY = '*';

/**
 * What several clients said together: everybody who was asked has to approve, and one "no" is a "no". `null` when
 * nobody who could still answer was asked.
 *
 * Per client an open question counts before anything they answered earlier, and of their answers the latest. A step of
 * an approval workflow decides itself how many reviewers it needs, so its unanswered questions are not waited for here.
 */
export function combineAnswers(
  answers: Answer[],
  o: { mayAnswer: (clientId: string) => boolean; clientOfUser: (userId: string) => string | null },
): string | null {
  const at = (a: Answer) => (a.reviewedAt || a.requestedAt).getTime();
  const latestToAnybody = answers.filter((a) => !a.clientId).sort((a, b) => at(b) - at(a))[0];
  const perClient = new Map<string, Answer[]>();
  for (const a of answers) {
    if (a.status === 'NOT_REQUESTED' || (a.approvalStageId && a.status === AWAITING)) continue;
    if (!a.clientId && a !== latestToAnybody) continue;
    const key = a.clientId || (a.reviewedByUserId && o.clientOfUser(a.reviewedByUserId)) || ANYBODY;
    perClient.set(key, [...(perClient.get(key) || []), a]);
  }
  const said: string[] = [];
  for (const [client, list] of perClient) {
    const status = list.some((a) => a.status === AWAITING) ? AWAITING : list.sort((a, b) => at(b) - at(a))[0].status;
    // Somebody who is no longer on the project cannot hold the work up; what they approved stays approved
    if (status !== 'APPROVED' && client !== ANYBODY && !o.mayAnswer(client)) continue;
    said.push(status);
  }
  if (!said.length) return null;
  return ['REJECTED', 'CHANGES_REQUESTED', AWAITING].find((s) => said.includes(s)) || 'APPROVED';
}

/** Questions and answers about one deliverable follow each other: two clients answering at once both count. */
export async function lockSignOff(tx: Tx, t: SignOffTarget): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`client-approval:${t.projectId}:${t.entityType}:${t.entityId}`}, 0))`;
}

/**
 * PHX-022: the completion cycle a question about a task belongs to. `null` for anything that is not a task, which has
 * no cycles. Call it after `lockSignOff`, so that a reopen cannot start the next cycle in between.
 */
export async function currentCycle(tx: Tx, t: SignOffTarget): Promise<number | null> {
  if (t.entityType !== 'TASK') return null;
  const task = await tx.task.findFirst({
    where: { id: t.entityId, projectId: t.projectId },
    select: { completionCycle: true },
  });
  return task ? (task.completionCycle ?? 1) : null;
}

/** Rows that speak about `cycle`. Rows from before the column carry no cycle and count as cycle 1 only. */
export const inCycle = (cycle: number | null): Prisma.ClientApprovalWhereInput =>
  cycle === null
    ? {}
    : cycle === 1
      ? { OR: [{ completionCycle: 1 }, { completionCycle: null }] }
      : { completionCycle: cycle };

/** Whether one row speaks about `cycle`; the same rule as `inCycle`. */
export const isOfCycle = (
  row: { completionCycle?: number | null },
  cycle: number | null,
): boolean => cycle === null || (row.completionCycle ?? 1) === cycle;

/**
 * Writes what the clients said together onto the task or milestone. Call it in the same transaction, after `lockSignOff`.
 * For a task only the answers about its current completion cycle count: a reopened task is signed off again.
 */
export async function refreshSignOff(tx: Tx, t: SignOffTarget): Promise<string | null> {
  if (t.entityType !== 'TASK' && t.entityType !== 'MILESTONE') return null;
  const cycle = await currentCycle(tx, t);
  const all = await tx.clientApproval.findMany({
    where: {
      projectId: t.projectId,
      entityType: t.entityType,
      entityId: t.entityId,
      ...inCycle(cycle),
    },
    select: { clientId: true, status: true, approvalStageId: true, reviewedByUserId: true, reviewedAt: true, requestedAt: true },
    orderBy: { requestedAt: 'desc' },
  });
  // Of a workflow only the submission that is current: answers to an earlier one were about other work
  const newest = all.find((a) => a.approvalStageId);
  const stage = newest && (await tx.approvalRequestStage.findUnique({ where: { id: newest.approvalStageId! }, select: { requestId: true, submissionVersion: true } }));
  const current = stage
    ? new Set((await tx.approvalRequestStage.findMany({ where: { requestId: stage.requestId, submissionVersion: stage.submissionVersion }, select: { id: true } })).map((s) => s.id))
    : new Set<string>();
  const links = await tx.projectClient.findMany({
    where: { projectId: t.projectId },
    select: { clientId: true, userId: true, status: true, client: { select: { status: true } } },
  });
  const status =
    combineAnswers(
      all.filter((a) => !a.approvalStageId || current.has(a.approvalStageId)),
      {
        mayAnswer: (id) => links.some((l) => l.clientId === id && ['ACTIVE', 'INVITED'].includes(l.status) && l.client.status === 'ACTIVE'),
        clientOfUser: (id) => links.find((l) => l.userId === id)?.clientId || null,
      },
    ) || 'NOT_REQUESTED';
  const where = { id: t.entityId, projectId: t.projectId };
  if (t.entityType === 'TASK') await tx.task.updateMany({ where, data: { clientApprovalStatus: status } });
  else await tx.milestone.updateMany({ where, data: { clientApprovalStatus: status } });
  return status;
}

/** A client left a project, or came back: deliverables that waited for them are looked at again. */
export async function refreshSignOffsOfClient(prisma: PrismaClient, clientId: string, projectId?: string): Promise<void> {
  const asked = await prisma.clientApproval.findMany({
    where: { clientId, ...(projectId ? { projectId } : {}), entityType: { in: ['TASK', 'MILESTONE'] }, status: { notIn: ['NOT_REQUESTED', 'APPROVED'] } },
    distinct: ['projectId', 'entityType', 'entityId'],
    select: { projectId: true, entityType: true, entityId: true },
  });
  for (const t of asked)
    await prisma.$transaction(async (tx) => {
      await lockSignOff(tx, t);
      const where = { id: t.entityId, projectId: t.projectId };
      const now = t.entityType === 'TASK' ? await tx.task.findFirst({ where, select: { clientApprovalStatus: true } }) : await tx.milestone.findFirst({ where, select: { clientApprovalStatus: true } });
      // Reopened work starts without a sign-off: old answers alone must not bring one back
      const waiting = await tx.clientApproval.count({ where: { ...t, clientId, status: AWAITING } });
      if (!waiting && (!now || now.clientApprovalStatus === 'NOT_REQUESTED')) return;
      await refreshSignOff(tx, t);
    });
}
