import { ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { assertNotRequestMaker, decideLinkedApproval } from '../../src/modules/approvals/services/linked-approval.helper';
import { OfflineAttendanceEventDto } from '../../src/modules/hr/dto/hr.dto';

const setup = (status: string, after?: string | Error) => {
  const update = jest.fn();
  const prisma: any = { approvalRequest: { findFirst: jest.fn(async () => ({ id: 'ar', status, requestedById: 'maker' })), update, updateMany: update } };
  const engine: any = {
    decide: jest.fn(async () => {
      if (after instanceof Error) throw after;
      return { id: 'ar', status: after };
    }),
  };
  const run = (decision: any = 'APPROVE') =>
    decideLinkedApproval({ prisma, engine }, { actorId: 'boss', workspaceId: 'ws', approvalRequestId: 'ar', decision, comment: 'ok' });
  return { prisma, engine, update, run };
};

describe('linked approvals', () => {
  it.each(['SELF_APPROVAL_DISALLOWED', 'APPROVER_NOT_ELIGIBLE', 'REVIEW_PROOF_REQUIRED', 'REJECTION_REASON_REQUIRED'])(
    'passes %s on and writes nothing',
    async (code) => {
      const t = setup('PENDING', new ForbiddenException({ code }));
      await expect(t.run()).rejects.toMatchObject({ response: { code } });
      expect(t.update).not.toHaveBeenCalled();
    },
  );
  it('reports an unfinished chain instead of a final approval', async () => {
    await expect(setup('PENDING', 'IN_REVIEW').run()).resolves.toMatchObject({ outcome: 'IN_REVIEW' });
  });
  it('lets an interrupted decision be completed, but only with the outcome that was decided', async () => {
    const t = setup('APPROVED');
    await expect(t.run()).resolves.toMatchObject({ outcome: 'APPROVED' });
    expect(t.engine.decide).not.toHaveBeenCalled();
    await expect(t.run('REJECT')).rejects.toMatchObject({ response: { code: 'APPROVAL_ALREADY_RESOLVED' } });
  });
  it('fails closed when the request or the engine is missing', async () => {
    const t = setup('PENDING');
    await expect(
      decideLinkedApproval({ prisma: t.prisma }, { actorId: 'b', workspaceId: 'ws', approvalRequestId: 'ar', decision: 'APPROVE' }),
    ).rejects.toMatchObject({ response: { code: 'APPROVAL_ENGINE_UNAVAILABLE' } });
    t.prisma.approvalRequest.findFirst.mockResolvedValue(null);
    await expect(t.run()).rejects.toMatchObject({ response: { code: 'APPROVAL_REQUEST_MISSING' } });
  });
  it('treats whoever submitted on someone’s behalf as the maker', async () => {
    const { prisma } = setup('PENDING');
    const about = { workspaceId: 'ws', userId: 'subject', payload: { submittedByUserId: 'clerk' }, approvalRequestId: 'ar' };
    for (const who of ['subject', 'clerk', 'maker']) {
      await expect(assertNotRequestMaker(prisma, who, about)).rejects.toMatchObject({ response: { code: 'SELF_APPROVAL_DISALLOWED' } });
    }
    await expect(assertNotRequestMaker(prisma, 'boss', about)).resolves.toBeUndefined();
  });
});

describe('offline event platform', () => {
  const read = (platform: unknown) =>
    plainToInstance(OfflineAttendanceEventDto, { eventType: 'BREAK_END', occurredAt: '2026-12-10T04:00:00.000Z', idempotencyKey: 'k', platform });
  it.each([['ios', 'IOS'], ['android', 'ANDROID'], ['WEB', 'WEB'], ['windows-phone', undefined]])('%s becomes %s and stays valid', (sent, stored) => {
    const dto = read(sent);
    expect(dto.platform).toBe(stored);
    expect(validateSync(dto)).toEqual([]);
  });
});
