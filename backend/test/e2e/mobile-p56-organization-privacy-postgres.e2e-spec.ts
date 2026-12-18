/**
 * Mobile Parts 5 & 6: the organization profile (organization.read, readable by ordinary members) no longer
 * returns the owner's phone number; the members list stays behind organization.members.read.
 */
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(300000);

describe('Mobile P5/P6 — organization profile privacy (PG HTTP E2E)', () => {
  let fx: HierarchyRbacFixture;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
  });
  afterAll(async () => {
    await fx?.teardown();
  });

  it('never includes the owner phone number in GET /organizations/:id', async () => {
    const { actors, orgAId, call } = fx;
    for (const actor of [actors.orgAOwner, actors.level4Employee]) {
      const res = await call(actor.token, 'get', `/organizations/${orgAId}`);
      if (res.status !== 200) continue; // a member without organization.read is refused, which is fine
      expect(JSON.stringify(res.body)).not.toMatch(/phoneNumber/);
      expect(res.body.owner?.id ?? res.body.data?.owner?.id).toBeTruthy();
    }
    const owner = await call(actors.orgAOwner.token, 'get', `/organizations/${orgAId}`);
    expect(owner.status).toBe(200);
  });

  it('keeps organization isolation: another organization cannot read it', async () => {
    const { actors, orgAId, call } = fx;
    const res = await call(actors.orgBOwner.token, 'get', `/organizations/${orgAId}`);
    expect([403, 404]).toContain(res.status);
  });
});
