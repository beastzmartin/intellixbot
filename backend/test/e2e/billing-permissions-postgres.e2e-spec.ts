import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PersonalWorkspaceService } from '../../src/modules/workspaces/services/personal-workspace.service';

jest.setTimeout(120000);

/**
 * Unified billing (PostgreSQL, TEST_DATABASE_URL *_test): granular billing
 * permissions, billing.view never allowing a financial change, personal
 * workspaces staying free, and cross-workspace isolation.
 */
describe('Billing permissions and personal workspaces (PostgreSQL)', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;

  const setRole = async (roleId: string) => {
    await fx.prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id } },
      data: { roleId },
    });
    authz.invalidatePermissionCache(fx.wsA1Id);
  };
  const role = (name: string, keys: string[]) =>
    fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/roles`, {
      name,
      description: name,
      permissionConfigs: ['workspace.read', ...keys].map((key) => ({ key, granted: true, scope: 'ALL' })),
    });

  beforeAll(async () => {
    try {
      fx = await createHierarchyRbacFixture();
    } catch (e) {
      // Surface setup failures (jest prints non-Error rejections as blank).
      // eslint-disable-next-line no-console
      console.error('fixture setup failed:', e instanceof Error ? e.stack : JSON.stringify(e));
      throw e;
    }
    authz = fx.app.get(AuthorizationService);
  });
  afterAll(async () => {
    await fx?.teardown();
  });

  it('the owner gets every billing right', async () => {
    const b = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/billing`);
    expect(b.permissions).toEqual({ view: true, manage: true, subscription: true, seats: true, payments: true, invoices: true, details: true, ai: true });
  });

  it('billing.view alone reads billing but cannot change anything', async () => {
    const viewer = await role('Billing viewer', ['billing.view']);
    await setRole(viewer.id);
    const token = fx.actors.level4Employee.token;
    const b = await fx.ok(token, 'get', `/workspaces/${fx.wsA1Id}/billing`);
    expect(b.permissions).toMatchObject({ view: true, manage: false, subscription: false, seats: false, payments: false, invoices: false, details: false, ai: false });

    const details = await fx.call(token, 'patch', `/workspaces/${fx.wsA1Id}/billing/details`, { companyName: 'Should not save' });
    expect(details.status).toBe(403);
    expect(details.body.error?.code || details.body.code).toBe('BILLING_ACTION_FORBIDDEN');
    expect((await fx.call(token, 'post', `/workspaces/${fx.wsA1Id}/billing/cancel`, { reason: 'x' })).status).toBe(403);
    expect((await fx.call(token, 'post', `/workspaces/${fx.wsA1Id}/billing/wallet/checkout`, { amountMinor: 10000 })).status).toBe(403);
    expect((await fx.call(token, 'post', `/workspaces/${fx.wsA1Id}/billing/modular/seats`, { module: 'TASK_MANAGEMENT', userIds: [fx.actors.level4Employee.id], assign: true })).status).toBe(403);
    expect((await fx.call(token, 'get', `/workspaces/${fx.wsA1Id}/billing/invoices/00000000-0000-0000-0000-000000000000/pdf`)).status).toBe(403);
    expect((await fx.call(token, 'post', `/workspaces/${fx.wsA1Id}/ai/billing/requests`, { kind: 'CREDITS', message: 'more please', creditsUsd: 5 })).status).toBe(403);
  });

  it('a granular permission allows exactly its action', async () => {
    const editor = await role('Billing details editor', ['billing.view', 'billing.details.update']);
    await setRole(editor.id);
    const token = fx.actors.level4Employee.token;
    const b = await fx.ok(token, 'get', `/workspaces/${fx.wsA1Id}/billing`);
    expect(b.permissions).toMatchObject({ details: true, subscription: false, payments: false });

    const saved = await fx.call(token, 'patch', `/workspaces/${fx.wsA1Id}/billing/details`, { companyName: 'Acme Billing Pvt Ltd' });
    expect(saved.status).toBeLessThan(300);
    expect((await fx.call(token, 'post', `/workspaces/${fx.wsA1Id}/billing/cancel`, { reason: 'x' })).status).toBe(403);
  });

  it('billing rights never cross into another workspace', async () => {
    const res = await fx.call(fx.actors.level4Employee.token, 'get', `/workspaces/${fx.wsB1Id}/billing`);
    expect(res.status).toBeGreaterThanOrEqual(403);
  });

  it('personal workspaces are free: overview works, purchases are refused', async () => {
    const personal = await fx.app.get(PersonalWorkspaceService).getOrCreatePersonalWorkspace(fx.actors.level4Employee.id);
    const token = fx.actors.level4Employee.token;
    const b = await fx.ok(token, 'get', `/workspaces/${personal.id}/billing`);
    expect(b.personal).toBe(true);
    expect(b.subscription).toBeFalsy();

    const quote = await fx.call(token, 'post', `/workspaces/${personal.id}/billing/modular/quote`, { cycle: 'MONTHLY', modules: [{ code: 'TASK_MANAGEMENT', seats: 1 }] });
    expect(quote.status).toBe(400);
    expect(JSON.stringify(quote.body)).toContain('NO_SUBSCRIPTION');
    const trial = await fx.call(token, 'post', `/workspaces/${personal.id}/billing/modular/trial`, {});
    expect(trial.status).toBe(400);
    const sub = await fx.prisma.workspaceSubscription.findUnique({ where: { workspaceId: personal.id } });
    expect(sub).toBeNull();
  });

  it('no server errors or invalid queries were recorded', () => {
    expect(fx.serverErrors).toEqual([]);
    expect(fx.badQueries).toEqual([]);
  });
});
