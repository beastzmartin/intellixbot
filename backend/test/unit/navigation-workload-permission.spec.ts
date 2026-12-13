import { resolveAuthorizedNavigation } from '../../src/modules/user-context/constants/navigation-registry.constant';
import { ALL_WORKSPACE_MODULES } from '../../src/modules/rbac/constants/permissions.constant';

/**
 * DEC-336: the `workload` navigation item follows the key the workload endpoints assert
 * (workload.service.ts → workload.read), so the server never offers a page it then refuses.
 * Mobile `access/capabilities.ts` 'workload.read' mirrors the same key.
 */
describe('navigation registry: workload item uses workload.read', () => {
  const base = {
    workspaceType: 'ORGANIZATION',
    isOwner: false,
    memberType: 'MEMBER',
    enabledModules: [...ALL_WORKSPACE_MODULES],
  };
  const hasWorkload = (perms: string[]): boolean =>
    resolveAuthorizedNavigation({ ...base, effectivePermissions: perms }).items.some((i) => i.id === 'workload');

  it('shows Workload when workload.read is granted', () => {
    expect(hasWorkload(['workspace.read', 'workload.read'])).toBe(true);
  });

  it('hides Workload when only workload.view is granted (no endpoint accepts it)', () => {
    expect(hasWorkload(['workspace.read', 'workload.view'])).toBe(false);
  });

  it('hides Workload for guests and in personal workspaces', () => {
    expect(
      resolveAuthorizedNavigation({ ...base, memberType: 'GUEST', effectivePermissions: ['workload.read'] }).items.some(
        (i) => i.id === 'workload',
      ),
    ).toBe(false);
    expect(
      resolveAuthorizedNavigation({ ...base, workspaceType: 'PERSONAL', effectivePermissions: ['workload.read'] }).items.some(
        (i) => i.id === 'workload',
      ),
    ).toBe(false);
  });
});
