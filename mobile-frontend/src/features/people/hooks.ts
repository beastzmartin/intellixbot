/**
 * Repo unit 16 — capability bundle for the people admin screens, and the
 * refresh that follows every administrative change.
 */

import {useCapability} from '../../access/usePermission';
import {invalidateScoped} from '../../api/scoped';
import {workspaceContext, type ConfirmedScope} from '../workspaces';

import type {AdminGrants} from './logic';

export function useAdminGrants(scope: ConfirmedScope): AdminGrants {
  const edit = useCapability('people.edit', scope) === 'allowed';
  const departments = useCapability('people.departments', scope) === 'allowed';
  const role = useCapability('people.role', scope) === 'allowed';
  const suspend = useCapability('people.suspend', scope) === 'allowed';
  const deactivate = useCapability('people.deactivate', scope) === 'allowed';
  const remove = useCapability('people.remove', scope) === 'allowed';
  const impact = useCapability('people.impact', scope) === 'allowed';
  const moduleAccess = useCapability('people.moduleAccess', scope) === 'allowed';
  const resendActivation = useCapability('people.resendActivation', scope) === 'allowed';
  const editPending = useCapability('people.editPending', scope) === 'allowed';
  const hierarchy = useCapability('hierarchy.manage', scope) === 'allowed';
  return {edit, departments, role, suspend, deactivate, remove, impact, moduleAccess, resendActivation, editPending, hierarchy};
}

/**
 * After any member change: drop cached people/department reads so lists and
 * the detail re-read the server; when the change touched the signed-in
 * account itself, revalidate the workspace scope (grants may have changed).
 */
export function afterMemberChange(scope: ConfirmedScope, touchedUserId: string | null | undefined): void {
  invalidateScoped(['person'], scope);
  invalidateScoped(['people'], scope);
  invalidateScoped(['department'], scope);
  invalidateScoped(['org-chart'], scope);
  if (touchedUserId != null && touchedUserId === scope.accountId) {
    void workspaceContext.revalidate();
  }
}
