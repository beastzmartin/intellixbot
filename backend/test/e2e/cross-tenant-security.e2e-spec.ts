import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(180000);

/**
 * Cross-tenant negatives against the full AppModule and PostgreSQL 16 (TEST_DATABASE_URL, a *_test
 * database). Replaces the earlier version that mocked Prisma and assembled its own module list.
 *
 * Every request crosses an organization or workspace boundary and must be refused (403, or 404
 * where the API hides that the record exists). Each test also checks the data did not change.
 */
describe('Cross-Tenant Security Negative Tests (PostgreSQL, AppModule)', () => {
  let fx: HierarchyRbacFixture;
  const REFUSED = [403, 404];

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  describe('1. Organization isolation: Org A owner vs Organization B', () => {
    it('cannot view Organization B', async () => {
      const res = await fx.call(fx.actors.orgAOwner.token, 'get', `/organizations/${fx.orgBId}`);
      expect(REFUSED).toContain(res.status);
    });

    it('cannot rename Organization B', async () => {
      const before = await fx.prisma.organization.findUnique({ where: { id: fx.orgBId }, select: { name: true } });
      const res = await fx.call(fx.actors.orgAOwner.token, 'patch', `/organizations/${fx.orgBId}`, { name: 'Hacked Org Name' });
      expect(REFUSED).toContain(res.status);
      const after = await fx.prisma.organization.findUnique({ where: { id: fx.orgBId }, select: { name: true } });
      expect(after?.name).toBe(before?.name);
    });

    it('cannot archive Organization B', async () => {
      const res = await fx.call(fx.actors.orgAOwner.token, 'post', `/organizations/${fx.orgBId}/archive`);
      expect(REFUSED).toContain(res.status);
      const org = await fx.prisma.organization.findUnique({ where: { id: fx.orgBId }, select: { status: true, deletedAt: true } });
      expect(org?.status).toBe('ACTIVE');
      expect(org?.deletedAt).toBeNull();
    });

    it('cannot list members of Organization B', async () => {
      const res = await fx.call(fx.actors.orgAOwner.token, 'get', `/organizations/${fx.orgBId}/members`);
      expect(REFUSED).toContain(res.status);
    });
  });

  describe('2. Workspace isolation: Org A owner vs Workspace B', () => {
    it('cannot read Workspace B', async () => {
      const res = await fx.call(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsB1Id}`);
      expect(REFUSED).toContain(res.status);
    });

    it('cannot rename Workspace B', async () => {
      const before = await fx.prisma.workspace.findUnique({ where: { id: fx.wsB1Id }, select: { name: true } });
      const res = await fx.call(fx.actors.orgAOwner.token, 'patch', `/workspaces/${fx.wsB1Id}`, { name: 'Hacked Workspace' });
      expect(REFUSED).toContain(res.status);
      const after = await fx.prisma.workspace.findUnique({ where: { id: fx.wsB1Id }, select: { name: true } });
      expect(after?.name).toBe(before?.name);
    });

    it('cannot archive Workspace B', async () => {
      const res = await fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsB1Id}/archive`);
      expect(REFUSED).toContain(res.status);
      const ws = await fx.prisma.workspace.findUnique({ where: { id: fx.wsB1Id }, select: { status: true, deletedAt: true } });
      expect(ws?.status).toBe('ACTIVE');
      expect(ws?.deletedAt).toBeNull();
    });

    it('cannot read Workspace B notifications audience or tasks', async () => {
      const audience = await fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsB1Id}/notifications/audience/preview`, {
        recipientTypes: ['ALL_WORKSPACE_MEMBERS'],
      });
      expect(REFUSED).toContain(audience.status);
      const tasks = await fx.call(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsB1Id}/tasks`);
      expect(REFUSED).toContain(tasks.status);
    });
  });

  describe('3. Invitation isolation', () => {
    const invitationCount = (where: object) => fx.prisma.invitation.count({ where });

    it('a Workspace A member cannot invite people into Organization B', async () => {
      const before = await invitationCount({ organizationId: fx.orgBId });
      const res = await fx.call(fx.actors.level4Employee.token, 'post', `/organizations/${fx.orgBId}/invitations`, {
        recipientPhoneNumber: '+14155580901',
        allowLinkOnly: true,
      });
      expect(REFUSED).toContain(res.status);
      expect(await invitationCount({ organizationId: fx.orgBId })).toBe(before);
    });

    it('a Workspace A member cannot invite people into Workspace B', async () => {
      const before = await invitationCount({ workspaceId: fx.wsB1Id });
      const res = await fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsB1Id}/invitations`, {
        invitationType: 'EMPLOYEE',
        recipientPhoneNumber: '+14155580902',
        allowLinkOnly: true,
      });
      expect(REFUSED).toContain(res.status);
      expect(await invitationCount({ workspaceId: fx.wsB1Id })).toBe(before);
    });
  });

  describe('4. Delegation ceiling', () => {
    it('an employee cannot invite someone as workspace owner', async () => {
      const ownerRole = await fx.prisma.role.findFirst({
        where: { key: 'OWNER', OR: [{ workspaceId: fx.wsA1Id }, { workspaceId: null }] },
        select: { id: true },
      });
      expect(ownerRole).toBeTruthy();
      const res = await fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/invitations`, {
        invitationType: 'EMPLOYEE',
        recipientPhoneNumber: '+14155580903',
        roleId: ownerRole!.id,
        allowLinkOnly: true,
      });
      expect([400, 403]).toContain(res.status);
      expect(await fx.prisma.invitation.count({ where: { workspaceId: fx.wsA1Id, roleId: ownerRole!.id } })).toBe(0);
    });
  });

  describe('5. Invitation recipient identity', () => {
    it('a user cannot accept an invitation issued to another phone number', async () => {
      const issued = await fx.ok(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsB1Id}/invitations`, {
        invitationType: 'EMPLOYEE',
        recipientPhoneNumber: '+14155580904',
        allowLinkOnly: true,
      });
      const invitationId = issued.invitation.id as string;
      const token = decodeURIComponent(String(issued.inviteUrl || '').split('token=')[1] || '');
      const res = await fx.call(fx.actors.level4Employee.token, 'post', `/invitations/${invitationId}/accept`, { token });
      expect([400, 403, 404]).toContain(res.status);
      const joined = await fx.prisma.workspaceMembership.findFirst({
        where: { workspaceId: fx.wsB1Id, userId: fx.actors.level4Employee.id },
      });
      expect(joined).toBeNull();
    });
  });
});
