import type { createHierarchyRbacFixture } from './hierarchy-rbac.fixture';

type Fixture = Awaited<ReturnType<typeof createHierarchyRbacFixture>>;

/** Every level is decided by the person it is assigned to; nobody can stand in without the audited override. */
export async function decideAsAssignedApprovers(
  fx: Fixture,
  approvalRequestId: string,
  route: string,
  body: Record<string, unknown>,
): Promise<any> {
  let result: any;
  for (let level = 0; level < 5; level++) {
    const request = await fx.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalRequestId } });
    if (!['PENDING', 'IN_REVIEW'].includes(request.status)) return result;
    const seats = await fx.prisma.approvalStageApprover.findMany({
      where: { status: 'PENDING', stage: { requestId: approvalRequestId, status: 'ACTIVE' } },
    });
    const approver = Object.values(fx.actors).find((actor) => seats.some((seat) => seat.userId === actor.id));
    if (!approver) throw new Error('None of the people in this test holds the open approval level.');
    result = await fx.ok(approver.token, 'post', route, body);
  }
  throw new Error('The approval did not finish within five levels.');
}
