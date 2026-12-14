/**
 * Workspace context domain types.
 *
 * A ConfirmedScope is the only thing the shell renders tenant content from.
 * It is created once per server confirmation and is immutable; `epoch`
 * identifies it for navigation keys, query keys and late-response checks.
 */

import type {AccessContract, ContextOrganization, ContextWorkspace, MeContext, PendingInvitation} from '../../api/responses';

export type AppModule = 'tasks' | 'attendance' | 'hrms';

export interface ConfirmedScope {
  readonly epoch: number;
  readonly accountId: string;
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaceType: string;
  readonly isPersonal: boolean;
  readonly isOwner: boolean;
  readonly organizationId: string | null;
  readonly organizationName: string | null;
  readonly memberType: string | null;
  readonly roleName: string | null;
  /** Effective workspace grants, exactly as the server returned them. */
  readonly grants: ReadonlySet<string>;
  readonly workplaceGrants?: ReadonlySet<string> | null;
  readonly enabledModules?: ReadonlyArray<string> | null;
  readonly memberModuleAccess?: Readonly<Record<string, boolean>> | null;
  readonly permissionRevision?: number | null | undefined;
  readonly permissionScopes?: Readonly<Record<string, string>> | null | undefined;
  readonly moduleAvailability?: Readonly<Record<string, {available: boolean; reasonCode?: string | null | undefined}>> | null | undefined;
  readonly capabilityDenialReasons?: Readonly<Record<string, string>> | null | undefined;
  readonly navigationAttendanceAvailable?: boolean | null;
  readonly navigationHrmsAvailable?: boolean | null;
  readonly navigationWorkplaceAvailable?: boolean | null;
  readonly navigationWorkplaceFeatures?: Readonly<Record<string, boolean>> | null;
  readonly navigationItemIds?: ReadonlySet<string> | null;
  readonly activeModule?: AppModule;
  readonly confirmedAt: number;
}

/** Display-safe summary of what the account can choose from. */
export interface ContextSnapshot {
  readonly accountId: string;
  readonly displayName: string | null;
  readonly isExternalClientOnly: boolean;
  readonly personalWorkspaceId: string | null;
  readonly lastActiveWorkspaceId?: string | null;
  readonly lastActiveModule?: AppModule | null;
  readonly permissionRevision?: number | null | undefined;
  readonly accessContract?: AccessContract | null | undefined;
  readonly navigationAttendanceAvailable?: boolean | null;
  readonly navigationHrmsAvailable?: boolean | null;
  readonly navigationWorkplaceAvailable?: boolean | null;
  readonly navigationWorkplaceFeatures?: Readonly<Record<string, boolean>> | null;
  readonly navigationItemIds?: ReadonlyArray<string> | null;
  readonly workspaces: ReadonlyArray<ContextWorkspace>;
  readonly organizations: ReadonlyArray<ContextOrganization>;
  readonly pendingInvitations: ReadonlyArray<PendingInvitation>;
}

export type ScopeErrorKind = 'offline' | 'denied' | 'uncertain' | 'failed';

export type ShellState =
  | {readonly phase: 'idle'}
  | {readonly phase: 'loading'}
  | {readonly phase: 'ready'; readonly scope: ConfirmedScope; readonly snapshot: ContextSnapshot}
  | {readonly phase: 'choose'; readonly snapshot: ContextSnapshot; readonly previous: ConfirmedScope | null}
  | {readonly phase: 'no-workspace'; readonly snapshot: ContextSnapshot}
  | {
      readonly phase: 'switching';
      readonly targetId: string;
      readonly targetName: string;
      readonly snapshot: ContextSnapshot;
    }
  | {
      readonly phase: 'error';
      readonly kind: ScopeErrorKind;
      readonly message: string;
      readonly targetId: string | null;
      readonly snapshot: ContextSnapshot | null;
      /** Last confirmed scope; offered only after its access is confirmed again. */
      readonly previous: ConfirmedScope | null;
    };

export function eligibleWorkspaces(ctx: Pick<MeContext, 'workspaces'> | ContextSnapshot): ContextWorkspace[] {
  return ctx.workspaces.filter(
    w => w.status === 'ACTIVE' && (w.signInRequirements == null || w.signInRequirements.length === 0),
  );
}

export interface WorkspaceGroup {
  readonly key: string;
  readonly title: string;
  readonly kind: 'personal' | 'organization' | 'standalone';
  readonly workspaces: ReadonlyArray<ContextWorkspace>;
}

/** Groups choices by the actual Personal / Organization relationship returned by the server. */
export function groupWorkspaces(snapshot: ContextSnapshot): WorkspaceGroup[] {
  const groups: WorkspaceGroup[] = [];
  const personal = snapshot.workspaces.filter(w => w.isPersonal);
  if (personal.length > 0) {
    groups.push({key: 'personal', title: 'Personal', kind: 'personal', workspaces: personal});
  }
  const byOrg = new Map<string, {name: string; items: ContextWorkspace[]}>();
  const standalone: ContextWorkspace[] = [];
  for (const w of snapshot.workspaces) {
    if (w.isPersonal) {
      continue;
    }
    if (w.organization != null) {
      const entry = byOrg.get(w.organization.id) ?? {name: w.organization.name, items: []};
      entry.items.push(w);
      byOrg.set(w.organization.id, entry);
    } else {
      standalone.push(w);
    }
  }
  for (const [id, entry] of byOrg) {
    groups.push({key: `org:${id}`, title: entry.name, kind: 'organization', workspaces: entry.items});
  }
  if (standalone.length > 0) {
    groups.push({key: 'standalone', title: 'Workspaces', kind: 'standalone', workspaces: standalone});
  }
  return groups;
}
