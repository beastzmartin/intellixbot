import * as crypto from 'crypto';
import { InvitationsService } from '../../src/modules/invitations/services/invitations.service';
import { ProjectClientsService } from '../../src/modules/clients/services/project-clients.service';
import { PhoneService } from '../../src/modules/auth/services/phone.service';
import {
  matchesInvitationRecipient,
  verifiedIdentity,
} from '../../src/common/utils/invitation-recipient.util';
import { DEFAULT_POLICY } from '../../src/modules/auth/services/workspace-auth-policy.service';

const PHONE = '+14155550199';
const EMAIL = 'invitee@example.com';

function harness(
  inv: Record<string, unknown>,
  opts: { membership?: object | null; guestAccessDays?: number } = {},
) {
  const invitation = {
    id: 'inv',
    workspaceId: 'ws',
    organizationId: null,
    roleId: 'role_member',
    invitationType: 'EMPLOYEE',
    recipientPhoneNumber: null,
    recipientEmail: null,
    status: 'PENDING',
    tokenHash: crypto.createHash('sha256').update('secret-token').digest('hex'),
    invitedBy: 'admin',
    expiresAt: new Date(Date.now() + 86_400_000),
    workspace: { id: 'ws', type: 'TEAM', ownerId: 'owner' },
    ...inv,
  };
  const prisma: any = {
    invitation: {
      findUnique: jest.fn().mockResolvedValue(invitation),
      findFirst: jest.fn().mockResolvedValue(invitation),
      update: jest.fn().mockResolvedValue({ id: 'inv', status: 'ACCEPTED' }),
    },
    workspaceMembership: {
      findUnique: jest.fn().mockResolvedValue(opts.membership ?? null),
      upsert: jest.fn().mockResolvedValue({ id: 'mem' }),
      update: jest.fn().mockResolvedValue({}),
    },
    employee: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({ id: 'emp', employeeCode: 'EMP-1' }),
    },
    user: {
      findUnique: jest.fn().mockResolvedValue({ displayName: 'I', accountType: 'INTERNAL' }),
      update: jest.fn(),
    },
    departmentMember: { upsert: jest.fn() },
    projectMember: { upsert: jest.fn() },
    $transaction: jest.fn((cb: any) => cb(prisma)),
  };
  const policy = {
    get: jest
      .fn()
      .mockResolvedValue({ ...DEFAULT_POLICY, guestAccessDays: opts.guestAccessDays ?? null }),
  };
  const events = { record: jest.fn() };
  const svc = new InvitationsService(
    prisma,
    new PhoneService(),
    { invalidatePermissionCache: jest.fn() } as any,
    { logEvent: jest.fn() } as any,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    policy as any,
    events as any,
  );
  return { svc, prisma, events };
}
const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e: any) {
    return e.getResponse().code;
  }
};

describe('Invitation identity verification', () => {
  it('counts only verified contacts', () => {
    expect(
      verifiedIdentity({
        phoneNumber: PHONE,
        phoneVerifiedAt: null,
        email: EMAIL,
        emailVerifiedAt: null,
      }),
    ).toEqual({ phone: null, email: null });
    expect(matchesInvitationRecipient({ email: EMAIL }, { phone: null, email: null })).toBe(false);
    expect(
      matchesInvitationRecipient({ email: 'Invitee@Example.com' }, { phone: null, email: EMAIL }),
    ).toBe(true);
    expect(
      matchesInvitationRecipient({ phone: PHONE, email: EMAIL }, { phone: null, email: EMAIL }),
    ).toBe(true);
    expect(matchesInvitationRecipient({}, { phone: null, email: null })).toBe(true);
  });

  it('rejects an email invitation for an account without that verified email (regression: was accepted)', async () => {
    const { svc, prisma } = harness({ recipientEmail: EMAIL });
    expect(await codeOf(svc.acceptInvitation('u', PHONE, 'inv', 'secret-token'))).toBe(
      'INVITATION_RECIPIENT_MISMATCH',
    );
    expect(
      await codeOf(svc.acceptInvitation('u', PHONE, 'inv', 'secret-token', 'other@example.com')),
    ).toBe('INVITATION_RECIPIENT_MISMATCH');
    expect(prisma.workspaceMembership.upsert).not.toHaveBeenCalled();
  });

  it.each(['EMPLOYEE', 'MANAGER', 'ADMIN', 'DEPARTMENT_MEMBER'])(
    '%s invitation joins an existing email-only account with an employee profile',
    async (invitationType) => {
      const { svc, prisma, events } = harness({ recipientEmail: EMAIL, invitationType });
      expect(await codeOf(svc.acceptInvitation('u', null, 'inv', undefined, EMAIL))).toBe('OK');
      expect(prisma.employee.upsert).toHaveBeenCalledTimes(1);
      expect(events.record).toHaveBeenCalledWith('u', 'INVITATION_ACCEPTED', expect.anything());
    },
  );

  it.each(['GUEST', 'PROJECT_COLLABORATOR'])(
    '%s invitation stays project-scoped and creates no employee profile',
    async (invitationType) => {
      const { svc, prisma } = harness({
        recipientEmail: EMAIL,
        invitationType,
        projectIds: '["p1"]',
      });
      expect(await codeOf(svc.acceptInvitation('u', null, 'inv', undefined, EMAIL))).toBe('OK');
      expect(prisma.employee.upsert).not.toHaveBeenCalled();
      expect(prisma.workspaceMembership.upsert.mock.calls[0][0].create).toMatchObject({
        memberType: invitationType,
        scopedProjectIds: '["p1"]',
      });
    },
  );

  it('applies the workspace guest-access policy instead of the link expiry', async () => {
    const { svc, prisma } = harness(
      { recipientEmail: EMAIL, invitationType: 'GUEST' },
      { guestAccessDays: 30 },
    );
    await svc.acceptInvitation('u', null, 'inv', undefined, EMAIL);
    const days =
      (prisma.workspaceMembership.upsert.mock.calls[0][0].create.expiresAt.getTime() - Date.now()) /
      86_400_000;
    expect(Math.round(days)).toBe(30);
  });

  it('requires the secret token for open links, even when the invitation id is known', async () => {
    const { svc } = harness({});
    expect(await codeOf(svc.acceptInvitation('u', PHONE, 'inv'))).toBe('INVITATION_TOKEN_REQUIRED');
    expect(await codeOf(svc.acceptInvitation('u', PHONE, 'inv', 'guess'))).toBe(
      'INVITATION_TOKEN_REQUIRED',
    );
    expect(await codeOf(svc.acceptInvitation('u', PHONE, 'inv', 'secret-token'))).toBe('OK');
  });

  it('never reactivates a suspended member or re-roles the owner', async () => {
    const suspended = harness({ recipientEmail: EMAIL }, { membership: { status: 'SUSPENDED' } });
    expect(await codeOf(suspended.svc.acceptInvitation('u', null, 'inv', undefined, EMAIL))).toBe(
      'MEMBERSHIP_SUSPENDED',
    );
    const owner = harness({ recipientEmail: EMAIL });
    expect(await codeOf(owner.svc.acceptInvitation('owner', null, 'inv', undefined, EMAIL))).toBe(
      'ALREADY_WORKSPACE_OWNER',
    );
  });

  it('rejects expired and revoked invitations', async () => {
    const expired = harness({ recipientEmail: EMAIL, expiresAt: new Date(Date.now() - 1) });
    expect(await codeOf(expired.svc.acceptInvitation('u', null, 'inv', undefined, EMAIL))).toBe(
      'INVITATION_EXPIRED',
    );
    const revoked = harness({ recipientEmail: EMAIL, status: 'REVOKED' });
    expect(await codeOf(revoked.svc.acceptInvitation('u', null, 'inv', undefined, EMAIL))).toBe(
      'INVITATION_REVOKED',
    );
  });

  it('lets only the recipient decline, and never an open link', async () => {
    const a = harness({ recipientEmail: EMAIL });
    expect(await codeOf(a.svc.declineInvitation('u', PHONE, 'inv'))).toBe(
      'INVITATION_RECIPIENT_MISMATCH',
    );
    expect(await codeOf(harness({}).svc.declineInvitation('u', PHONE, 'inv'))).toBe(
      'INVITATION_NOT_DECLINABLE',
    );
    expect(await codeOf(a.svc.declineInvitation('u', null, 'inv', EMAIL))).toBe('OK');
  });
});

describe('Client invitation identity', () => {
  const make = (user: object) => {
    const tx: any = {
      clientInvitation: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ci',
          status: 'SENT',
          expiresAt: new Date(Date.now() + 1e6),
          phoneNumber: null,
          email: EMAIL,
          projectId: 'p',
          clientId: 'c',
          contactId: null,
          workspaceId: 'ws',
          projectRole: 'EXTERNAL_CLIENT',
          permissionsJson: '{}',
          fullName: 'C',
          project: { id: 'p', workspaceId: 'ws', name: 'P', ownerId: 'o' },
          client: { id: 'c', name: 'C' },
        }),
        update: jest.fn().mockResolvedValue({ id: 'ci', fullName: 'C' }),
      },
      workspaceMembership: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(),
        upsert: jest.fn(),
      },
      employee: { create: jest.fn(), upsert: jest.fn() },
      user: { update: jest.fn() },
      client: { update: jest.fn() },
      projectClient: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'pc', clientId: 'c' }),
      },
    };
    const prisma: any = {
      user: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'u', displayName: 'X', accountType: 'INTERNAL', ...user }),
      },
      $transaction: jest.fn((cb: any) => cb(tx)),
    };
    return {
      svc: new ProjectClientsService(prisma, { logEvent: jest.fn() } as any, {} as any),
      tx,
    };
  };

  it('requires the invited verified email and never creates an employee or membership', async () => {
    const noEmail = make({
      phoneNumber: PHONE,
      phoneVerifiedAt: new Date(),
      email: null,
      emailVerifiedAt: null,
    });
    expect(await codeOf(noEmail.svc.acceptClientInvitation('u', 't'))).toBe('IDENTITY_MISMATCH');
    const unverified = make({
      phoneNumber: null,
      phoneVerifiedAt: null,
      email: EMAIL,
      emailVerifiedAt: null,
    });
    expect(await codeOf(unverified.svc.acceptClientInvitation('u', 't'))).toBe('IDENTITY_MISMATCH');
    const ok = make({
      phoneNumber: null,
      phoneVerifiedAt: null,
      email: EMAIL,
      emailVerifiedAt: new Date(),
    });
    expect(await codeOf(ok.svc.acceptClientInvitation('u', 't'))).toBe('OK');
    expect(ok.tx.employee.create).not.toHaveBeenCalled();
    expect(ok.tx.workspaceMembership.create).not.toHaveBeenCalled();
    expect(ok.tx.user.update.mock.calls[0][0].data).not.toHaveProperty('email');
  });
});
