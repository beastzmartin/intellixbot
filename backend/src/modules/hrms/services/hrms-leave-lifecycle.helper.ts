/**
 * Shared transactional helper invoked on employee archival and offboarding completion
 * so post-exit pending leave holds, future approved leaves, pending approvals, and active
 * trusted attendance devices are cleanly released without leaving orphaned balances.
 */
export async function releaseEmployeeExitLeavesInTx(
  tx: any,
  params: {
    workspaceId: string;
    employeeId: string;
    exitDate: Date;
    actorId: string;
    reason: string;
  },
): Promise<{ cancelledPendingCount: number; reversedApprovedCount: number }> {
  const { workspaceId, employeeId, exitDate, actorId, reason } = params;
  const now = new Date();
  let cancelledPendingCount = 0;
  let reversedApprovedCount = 0;

  const futureLeaves =
    typeof tx.leaveRequest?.findMany === 'function'
      ? await tx.leaveRequest.findMany({
          where: {
            workspaceId,
            employeeId,
            status: { in: ['PENDING', 'APPROVED'] },
            startDate: { gt: exitDate },
          },
        })
      : [];

  for (const lv of futureLeaves || []) {
    const days = Math.max(0, Number(lv.workingDaysCount ?? lv.totalDays ?? 0));
    const yr = lv.startDate ? new Date(lv.startDate).getUTCFullYear() : exitDate.getUTCFullYear();

    if (lv.status === 'PENDING') {
      cancelledPendingCount += 1;
      if (lv.leaveTypeId && days > 0 && typeof tx.hrmsLeaveBalance?.findUnique === 'function') {
        const bal = await tx.hrmsLeaveBalance.findUnique({
          where: {
            workspaceId_employeeId_leaveTypeId_year: {
              workspaceId,
              employeeId,
              leaveTypeId: lv.leaveTypeId,
              year: yr,
            },
          },
        });
        if (bal) {
          const nextPending = Math.max(0, Number((Number(bal.pending || 0) - days).toFixed(4)));
          await tx.hrmsLeaveBalance.update({
            where: { id: bal.id },
            data: { pending: nextPending },
          });
          const available =
            Number(bal.allocated || 0) +
            Number(bal.accrued || 0) +
            Number(bal.carriedForward || 0) +
            Number(bal.adjusted || 0) -
            Number(bal.used || 0) -
            Number(bal.encashed || 0) -
            Number(bal.expired || 0);
          const exitHoldKey = `exit-hold-release:${lv.id}`;
          const dupHold = await tx.hrmsLeaveLedger?.findFirst?.({
            where: { workspaceId, idempotencyKey: exitHoldKey },
            select: { id: true },
          });
          if (!dupHold) {
            await tx.hrmsLeaveLedger?.create?.({
              data: {
                workspaceId,
                employeeId,
                leaveTypeId: lv.leaveTypeId,
                year: yr,
                entryType: 'RELEASE_HOLD',
                deltaDays: days,
                balanceAfter: available,
                referenceType: 'LEAVE_REQUEST',
                referenceId: lv.id,
                idempotencyKey: exitHoldKey,
                actorId,
                note: reason,
              },
            });
          }
        }
      }

      if (lv.approvalRequestId && typeof tx.approvalRequest?.updateMany === 'function') {
        await tx.approvalRequest.updateMany({
          where: { id: lv.approvalRequestId, status: { in: ['PENDING', 'IN_REVIEW'] } },
          data: { status: 'CANCELLED', cancelledAt: now, resolvedAt: now },
        });
      }
    } else if (lv.status === 'APPROVED') {
      reversedApprovedCount += 1;
      if (lv.leaveTypeId && days > 0 && typeof tx.hrmsLeaveBalance?.findUnique === 'function') {
        const bal = await tx.hrmsLeaveBalance.findUnique({
          where: {
            workspaceId_employeeId_leaveTypeId_year: {
              workspaceId,
              employeeId,
              leaveTypeId: lv.leaveTypeId,
              year: yr,
            },
          },
        });
        if (bal) {
          const nextUsed = Math.max(0, Number((Number(bal.used || 0) - days).toFixed(4)));
          await tx.hrmsLeaveBalance.update({
            where: { id: bal.id },
            data: { used: nextUsed },
          });
          const available =
            Number(bal.allocated || 0) +
            Number(bal.accrued || 0) +
            Number(bal.carriedForward || 0) +
            Number(bal.adjusted || 0) -
            nextUsed -
            Number(bal.encashed || 0) -
            Number(bal.expired || 0);
          const exitRevKey = `exit-approved-reversal:${lv.id}`;
          const dupRev = await tx.hrmsLeaveLedger?.findFirst?.({
            where: { workspaceId, idempotencyKey: exitRevKey },
            select: { id: true },
          });
          if (!dupRev) {
            await tx.hrmsLeaveLedger?.create?.({
              data: {
                workspaceId,
                employeeId,
                leaveTypeId: lv.leaveTypeId,
                year: yr,
                entryType: 'REVERSAL',
                deltaDays: days,
                balanceAfter: available,
                referenceType: 'LEAVE_REQUEST',
                referenceId: lv.id,
                idempotencyKey: exitRevKey,
                actorId,
                note: reason,
              },
            });
          }
        }
      }
    }

    await tx.leaveRequest.update({
      where: { id: lv.id },
      data: {
        status: 'CANCELLED',
        cancelledById: actorId,
        cancelledAt: now,
        cancellationReason: reason,
      },
    });
  }

  // Clear future LEAVE/SCHEDULED roster entries beyond exit date
  await tx.hrmsShiftRosterEntry?.updateMany?.({
    where: {
      workspaceId,
      employeeId,
      date: { gt: exitDate },
      status: { in: ['SCHEDULED', 'REMOTE', 'LEAVE'] },
    },
    data: { status: 'OFF', notes: reason, updatedById: actorId },
  });

  // Revoke active trusted attendance devices upon exit completion (Part 04 + Part 10 lifecycle hygiene)
  await tx.attendanceTrustedDevice?.updateMany?.({
    where: {
      workspaceId,
      employeeId,
      status: { in: ['TRUSTED', 'PENDING_APPROVAL'] },
    },
    data: {
      status: 'REVOKED',
      revokedAt: now,
      revokedById: actorId,
      revocationReason: reason,
    },
  }).catch(() => null);

  return { cancelledPendingCount, reversedApprovedCount };
}
