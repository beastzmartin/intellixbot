/**
 * Workspace context store — the single owner of "which tenant is on screen".
 *
 * Guarantees (Part 3 brief, step 2):
 *  - Tenant content renders only from a ConfirmedScope: account, workspace,
 *    organization and effective grants committed together after a server answer.
 *  - Selection is server-stored (POST /me/context/switch-workspace). Writes are
 *    serialized; a newer choice made while a write is in flight waits for that
 *    write's outcome, then the latest choice is activated.
 *  - A write whose response is lost is reconciled by a canonical read
 *    (GET /me/context) before any further write.
 *  - Every scope change bumps `epoch` and aborts the previous scope's requests,
 *    so late responses can be recognised and discarded.
 *  - A denial, revocation or loss of connectivity leaves a neutral surface. The
 *    previous workspace is offered again only through the normal confirmation.
 *  - Signing out (stop) aborts everything and forgets all account-bound state.
 */

import type {ApiError, ApiResult} from '../../api/client';
import type {MeContext, SwitchWorkspaceResponse} from '../../api/responses';
import {displayPrefsStore} from '../../i18n';

import type {WorkspaceHintStore} from './hint';
import {
  eligibleWorkspaces,
  type AppModule,
  type ConfirmedScope,
  type ContextSnapshot,
  type ScopeErrorKind,
  type ShellState,
} from './types';

export interface ContextStoreDeps {
  fetchContext(signal?: AbortSignal): Promise<ApiResult<MeContext>>;
  postSwitch(workspaceId: string, signal?: AbortSignal): Promise<ApiResult<SwitchWorkspaceResponse>>;
  fetchPermissions(workspaceId: string, signal?: AbortSignal): Promise<ApiResult<string[]>>;
  updateModulePreference?: (workspaceId: string, lastModule: AppModule) => Promise<void> | void;
  hints: WorkspaceHintStore;
  announce(message: string): void;
  onScopeRevokedOrChanged?: (prev: ConfirmedScope, reason: 'revoked' | 'grants_changed') => void;
}

type Listener = (state: ShellState) => void;

const DENIAL_MESSAGES: Readonly<Record<string, string>> = {
  WORKSPACE_ACCESS_DENIED: 'You no longer have access to this workspace.',
  GUEST_ACCESS_EXPIRED: 'Your guest access to this workspace has ended.',
  WORKSPACE_SUSPENDED: 'This workspace is suspended. Its data is kept.',
  WORKSPACE_NOT_FOUND: 'This workspace is no longer available.',
  PERSONAL_WORKSPACE_PRIVATE: 'Personal workspaces are private to their owner.',
};

export function isLostResponse(error: ApiError): boolean {
  return error.isNetworkError || (error.status === 0 && !error.isCancelled);
}

function normalizeModule(value: string | null | undefined): AppModule {
  if (value === 'attendance' || value === 'hrms' || value === 'tasks') {
    return value;
  }
  return 'tasks';
}

export function isModuleAvailableForScope(
  module: AppModule,
  scope: Pick<
    ConfirmedScope,
    | 'isPersonal'
    | 'isOwner'
    | 'memberType'
    | 'grants'
    | 'enabledModules'
    | 'memberModuleAccess'
    | 'navigationAttendanceAvailable'
    | 'navigationHrmsAvailable'
  >,
): boolean {
  if (module === 'tasks') {
    return true;
  }
  const mType = (scope.memberType ?? '').toUpperCase();
  if (scope.isPersonal || mType === 'GUEST' || mType === 'CLIENT') {
    return false;
  }
  const mods = scope.enabledModules;
  const access = scope.memberModuleAccess;

  if (module === 'attendance') {
    if (mods != null && !mods.includes('attendance') && !mods.includes('leave')) {
      return false;
    }
    if (!scope.isOwner && access != null) {
      const canAttendanceMod =
        (mods == null || mods.includes('attendance')) && access.attendance !== false;
      const canLeaveMod =
        (mods == null || mods.includes('leave')) && access.leave !== false;
      if (!canAttendanceMod && !canLeaveMod) {
        return false;
      }
    }
    if (scope.navigationAttendanceAvailable === false) {
      return false;
    }
    if (scope.navigationAttendanceAvailable === true) {
      return true;
    }
    return (
      scope.grants.has('attendance.view') ||
      scope.grants.has('attendance.approve') ||
      scope.grants.has('attendance.manage') ||
      scope.grants.has('leave.view')
    );
  }

  // hrms
  if (mods != null && !mods.includes('hrms')) {
    return false;
  }
  if (!scope.isOwner && access?.hrms === false) {
    return false;
  }
  if (scope.navigationHrmsAvailable === false) {
    return false;
  }
  if (scope.navigationHrmsAvailable === true) {
    return true;
  }
  for (const grant of scope.grants) {
    if (grant.startsWith('hrms.')) {
      return true;
    }
  }
  return false;
}

function extractNavigationItemIds(
  nav:
    | {
        items?: ReadonlyArray<{id: string}> | undefined;
        groups?: ReadonlyArray<{items: ReadonlyArray<{id: string}>}> | undefined;
      }
    | null
    | undefined,
): string[] | null {
  if (nav == null) {
    return null;
  }
  const out = new Set<string>();
  for (const item of nav.items ?? []) {
    out.add(item.id);
  }
  for (const group of nav.groups ?? []) {
    for (const item of group.items ?? []) {
      out.add(item.id);
    }
  }
  return out.size > 0 ? [...out].sort() : null;
}

function snapshotOf(ctx: MeContext, accountId: string): ContextSnapshot {
  displayPrefsStore.update({
    locale: ctx.user?.locale ?? undefined,
    timeFormat: ctx.user?.timeFormat ?? undefined,
  });
  return {
    accountId,
    displayName: ctx.user?.displayName ?? null,
    isExternalClientOnly: ctx.isExternalClientOnly === true,
    personalWorkspaceId: ctx.activeContext.personalWorkspaceId ?? null,
    lastActiveWorkspaceId: ctx.activeContext.activeWorkspaceId ?? null,
    lastActiveModule: normalizeModule(ctx.activeContext.lastActiveModule),
    permissionRevision: ctx.accessContract?.permissionRevision ?? ctx.activeContext.permissionRevision ?? null,
    accessContract: ctx.accessContract ?? null,
    navigationAttendanceAvailable: ctx.navigation?.attendanceAvailable ?? null,
    navigationHrmsAvailable: ctx.navigation?.hrmsAvailable ?? null,
    navigationWorkplaceAvailable:
      ctx.navigation?.workplaceAvailable ?? ctx.accessContract?.myWorkplace?.available ?? null,
    navigationWorkplaceFeatures:
      ctx.navigation?.workplaceFeatures ?? ctx.accessContract?.myWorkplace?.features ?? null,
    navigationItemIds: extractNavigationItemIds(ctx.navigation),
    workspaces: ctx.workspaces,
    organizations: ctx.organizations,
    pendingInvitations: ctx.pendingInvitations,
  };
}

function sameGrants(a: ReadonlySet<string>, b: ReadonlyArray<string>): boolean {
  if (a.size !== new Set(b).size) {
    return false;
  }
  return b.every(k => a.has(k));
}

function sameStringArray(
  a: ReadonlyArray<string> | null | undefined,
  b: ReadonlyArray<string> | null | undefined,
): boolean {
  if (a == null && b == null) {
    return true;
  }
  if (a == null || b == null || a.length !== b.length) {
    return false;
  }
  return a.every((v, i) => v === b[i]);
}

/**
 * Same keys with the same values. (Before 2026-12-17 the value was looked up by position, so any
 * non-empty map compared as changed: every revalidation recommitted a new epoch, remounting screens,
 * and an offline queue with pending entries re-triggered revalidation in a loop.)
 * @internal exported for tests
 */
export function sameModuleAccess(
  a: Readonly<Record<string, boolean>> | null | undefined,
  b: Readonly<Record<string, boolean>> | null | undefined,
): boolean {
  const recA = a ?? {};
  const recB = b ?? {};
  const keysA = Object.keys(recA).sort();
  const keysB = Object.keys(recB).sort();
  if (keysA.length !== keysB.length) {
    return false;
  }
  return keysA.every((k, i) => k === keysB[i] && recA[k] === recB[k]);
}

export class WorkspaceContextStore {
  private _state: ShellState = {phase: 'idle'};
  private readonly _listeners = new Set<Listener>();
  private readonly _scopeListeners = new Set<(epoch: number) => void>();
  private _epoch = 0;
  private _session: string | null = null;
  private _loadAttempt = 0;
  private _desired: string | null = null;
  private _writing = false;
  private _scopeController = new AbortController();
  private _lastConfirmed: ConfirmedScope | null = null;

  constructor(private readonly deps: ContextStoreDeps) {}

  // ------------------------------------------------------------ observation

  getState = (): ShellState => this._state;

  subscribe = (listener: Listener): (() => void) => {
    this._listeners.add(listener);
    return () => void this._listeners.delete(listener);
  };

  /** Called with the new epoch whenever the confirmed scope changes or is cleared. */
  onScopeChange(listener: (epoch: number) => void): () => void {
    this._scopeListeners.add(listener);
    return () => void this._scopeListeners.delete(listener);
  }

  get epoch(): number {
    return this._epoch;
  }

  /** True while `epoch` still identifies the committed scope on screen. */
  isCurrent(epoch: number): boolean {
    return this._state.phase === 'ready' && this._state.scope.epoch === epoch;
  }

  /** Aborted as soon as the scope it belongs to stops being current. */
  scopeSignal(): AbortSignal {
    return this._scopeController.signal;
  }

  currentScope(): ConfirmedScope | null {
    return this._state.phase === 'ready' ? this._state.scope : null;
  }

  // ------------------------------------------------------------ lifecycle

  /** Begin for a ready, onboarded session. `sessionKey` changes per sign-in. */
  start(sessionKey: string): void {
    if (this._session === sessionKey && this._state.phase !== 'idle') {
      return;
    }
    this._resetAll();
    this._session = sessionKey;
    void this.load();
  }

  /** Sign-out or session loss: abort everything and forget account-bound state. */
  stop(): void {
    this._resetAll();
    this._emit({phase: 'idle'});
  }

  // ------------------------------------------------------------ entry

  async load(options: {forceChoose?: boolean} = {}): Promise<void> {
    const session = this._session;
    if (session == null) {
      return;
    }
    const attempt = ++this._loadAttempt;
    this._invalidateScope();
    this._emit({phase: 'loading'});

    const res = await this.deps.fetchContext();
    if (session !== this._session || attempt !== this._loadAttempt) {
      return;
    }
    if (!res.ok) {
      this._fail(res, null, null);
      return;
    }
    const accountId = res.data.user?.id;
    if (accountId == null) {
      this._emit(this._error('failed', 'Your account could not be read. Try again.', null, null));
      return;
    }
    const snapshot = snapshotOf(res.data, accountId);
    const eligible = eligibleWorkspaces(snapshot);
    if (snapshot.isExternalClientOnly || eligible.length === 0) {
      this._emit({phase: 'no-workspace', snapshot});
      return;
    }

    if (options.forceChoose === true) {
      this._emit({phase: 'choose', snapshot, previous: this._lastConfirmed});
      return;
    }

    // 1. Honour a server-selected default.
    const serverActive = res.data.activeContext.activeWorkspaceId ?? null;
    const restored = res.data.activeContext.lastActiveRestored === true;
    const activeWs = eligible.find(w => w.id === serverActive);
    if (activeWs != null && (restored || eligible.length === 1)) {
      this._commit(snapshot, activeWs.id, res.data.activePermissions);
      return;
    }

    // 2. A remembered hint is validated through the normal switch.
    const hint = await this.deps.hints.read(accountId);
    if (session !== this._session || attempt !== this._loadAttempt) {
      return;
    }
    if (hint != null && eligible.some(w => w.id === hint)) {
      this._emit({phase: 'choose', snapshot, previous: null});
      this.switchTo(hint);
      return;
    }

    // 3. Ask.
    this._emit({phase: 'choose', snapshot, previous: null});
  }

  // ------------------------------------------------------------ switching

  /** One user-visible operation. Safe to call repeatedly; the latest choice wins. */
  switchTo(workspaceId: string): void {
    const snapshot = this._snapshot();
    const session = this._session;
    if (snapshot == null || session == null) {
      return;
    }
    const target = snapshot.workspaces.find(w => w.id === workspaceId);
    if (target == null) {
      return;
    }
    if (this._state.phase === 'ready' && this._state.scope.workspaceId === workspaceId && !this._writing) {
      return;
    }
    if (this._state.phase === 'ready') {
      this._lastConfirmed = this._state.scope;
    }
    this._desired = workspaceId;
    this._invalidateScope();
    this._emit({phase: 'switching', targetId: workspaceId, targetName: target.name, snapshot});
    if (!this._writing) {
      void this._runWrites(session);
    }
  }

  private async _runWrites(session: string): Promise<void> {
    this._writing = true;
    try {
      for (;;) {
        const target = this._desired;
        if (target == null) {
          return;
        }
        const res = await this.deps.postSwitch(target);
        if (session !== this._session) {
          return;
        }

        if (!res.ok && isLostResponse(res)) {
          // Dispatched, outcome unknown: read the canonical state before anything else.
          const canon = await this.deps.fetchContext();
          if (session !== this._session) {
            return;
          }
          if (this._desired !== target) {
            continue;
          }
          if (!canon.ok) {
            this._emit(
              this._error(
                isLostResponse(canon) ? 'offline' : 'uncertain',
                isLostResponse(canon)
                  ? 'You are offline. The workspace change could not be confirmed.'
                  : 'The workspace change could not be confirmed.',
                target,
                this._snapshot(),
              ),
            );
            return;
          }
          const accountId = canon.data.user?.id ?? this._snapshot()?.accountId ?? '';
          const snapshot = snapshotOf(canon.data, accountId);
          const applied =
            canon.data.activeContext.activeWorkspaceId === target &&
            eligibleWorkspaces(snapshot).some(w => w.id === target);
          if (applied) {
            this._commit(snapshot, target, canon.data.activePermissions);
          } else {
            this._emit(this._error('uncertain', 'The workspace change did not complete.', target, snapshot));
          }
          return;
        }

        if (this._desired !== target) {
          // A newer choice arrived; this outcome is known, so activate the latest next.
          continue;
        }
        if (res.ok) {
          const snapshot = this._snapshot();
          if (snapshot == null) {
            return;
          }
          this._commit(snapshot, res.data.activeWorkspaceId, res.data.effectivePermissions, res.data);
          return;
        }
        this._fail(res, target, this._snapshot());
        return;
      }
    } finally {
      this._writing = false;
    }
  }

  /** From an error surface. Reads canonical state first; never repeats a write blindly. */
  async retry(): Promise<void> {
    const state = this._state;
    const session = this._session;
    if (state.phase !== 'error' || session == null) {
      return;
    }
    const target = state.targetId;
    if (target == null) {
      await this.load();
      return;
    }
    this._emit({
      phase: 'switching',
      targetId: target,
      targetName: state.snapshot?.workspaces.find(w => w.id === target)?.name ?? 'workspace',
      snapshot: state.snapshot ?? {
        accountId: '',
        displayName: null,
        isExternalClientOnly: false,
        personalWorkspaceId: null,
        workspaces: [],
        organizations: [],
        pendingInvitations: [],
      },
    });
    const canon = await this.deps.fetchContext();
    if (session !== this._session) {
      return;
    }
    if (!canon.ok) {
      this._fail(canon, target, state.snapshot);
      return;
    }
    const accountId = canon.data.user?.id ?? '';
    const snapshot = snapshotOf(canon.data, accountId);
    const eligible = eligibleWorkspaces(snapshot);
    if (!eligible.some(w => w.id === target)) {
      this._emit({phase: 'choose', snapshot, previous: null});
      return;
    }
    if (canon.data.activeContext.activeWorkspaceId === target) {
      this._commit(snapshot, target, canon.data.activePermissions);
      return;
    }
    this._emit({phase: 'choose', snapshot, previous: null});
    this.switchTo(target);
  }

  /** Offer the choice list again (from an error or the no-workspace surface). */
  async chooseAgain(): Promise<void> {
    await this.load({forceChoose: true});
  }

  /** Previous workspace, offered only through confirmation. */
  restorePrevious(): void {
    const previous = this._state.phase === 'error' ? this._state.previous : null;
    if (previous != null) {
      this.switchTo(previous.workspaceId);
    }
  }

  // ------------------------------------------------------------ revalidation

  /**
   * Foreground, membership change, or an access denial that may mean stale
   * membership. Keeps the scope if nothing changed; recommits (new epoch) if
   * grants changed; leaves a neutral surface if access is gone.
   */
  async revalidate(): Promise<void> {
    const state = this._state;
    const session = this._session;
    if (state.phase !== 'ready' || session == null) {
      if (state.phase === 'no-workspace' || state.phase === 'choose') {
        await this.load();
      }
      return;
    }
    const scope = state.scope;
    const res = await this.deps.fetchContext();
    if (session !== this._session || !this.isCurrent(scope.epoch)) {
      return;
    }
    if (!res.ok) {
      // Offline or transient: keep the confirmed scope. A 401 is the session's concern.
      return;
    }
    const snapshot = snapshotOf(res.data, scope.accountId);
    const ws = eligibleWorkspaces(snapshot).find(w => w.id === scope.workspaceId);
    if (ws == null) {
      this._denyCurrent(snapshot, scope);
      return;
    }
    let grants: string[];
    if (res.data.activeContext.activeWorkspaceId === scope.workspaceId) {
      grants = res.data.activePermissions;
    } else {
      // Another device may have moved the stored selection; read this scope's grants without writing.
      const perms = await this.deps.fetchPermissions(scope.workspaceId);
      if (session !== this._session || !this.isCurrent(scope.epoch)) {
        return;
      }
      if (!perms.ok) {
        if (perms.status === 403 || perms.status === 404) {
          this._denyCurrent(snapshot, scope);
        }
        return;
      }
      grants = perms.data;
    }
    const wsEnabledModules = ws.enabledModules ?? null;
    const wsMemberModuleAccess = ws.memberModuleAccess ?? null;
    const isServerActive = res.data.activeContext.activeWorkspaceId === scope.workspaceId;
    const navAttendance = isServerActive ? snapshot.navigationAttendanceAvailable ?? null : null;
    const navHrms = isServerActive ? snapshot.navigationHrmsAvailable ?? null : null;
    const navWorkplaceAvailable = isServerActive ? snapshot.navigationWorkplaceAvailable ?? null : null;
    const navWorkplaceFeatures = isServerActive ? snapshot.navigationWorkplaceFeatures ?? null : null;
    const nextWorkplaceGrants = isServerActive
      ? snapshot.accessContract?.workplacePermissions ?? grants
      : grants;
    const navItems = isServerActive ? snapshot.navigationItemIds ?? null : null;
    const nextRev = isServerActive
      ? snapshot.accessContract?.permissionRevision ?? snapshot.permissionRevision ?? null
      : null;

    if (
      sameGrants(scope.grants, grants) &&
      sameGrants(scope.workplaceGrants ?? scope.grants, nextWorkplaceGrants) &&
      (scope.permissionRevision ?? null) === (nextRev ?? scope.permissionRevision ?? null) &&
      ws.name === scope.workspaceName &&
      (ws.memberType ?? null) === scope.memberType &&
      (ws.role?.name ?? null) === scope.roleName &&
      sameStringArray(scope.enabledModules ?? null, wsEnabledModules) &&
      sameModuleAccess(scope.memberModuleAccess ?? null, wsMemberModuleAccess) &&
      (scope.navigationAttendanceAvailable ?? null) === navAttendance &&
      (scope.navigationHrmsAvailable ?? null) === navHrms &&
      (scope.navigationWorkplaceAvailable ?? null) === navWorkplaceAvailable &&
      sameModuleAccess(scope.navigationWorkplaceFeatures ?? null, navWorkplaceFeatures) &&
      sameStringArray(scope.navigationItemIds != null ? [...scope.navigationItemIds].sort() : null, navItems)
    ) {
      this._emit({phase: 'ready', scope, snapshot});
      return;
    }
    this.deps.onScopeRevokedOrChanged?.(scope, 'grants_changed');
    this._commit(snapshot, scope.workspaceId, grants);
  }

  /** Switch the active module within the current confirmed workspace cleanly without aborting queries. */
  setActiveModule(module: AppModule): void {
    const state = this._state;
    if (state.phase !== 'ready') {
      return;
    }
    const target = isModuleAvailableForScope(module, state.scope) ? module : 'tasks';
    if (state.scope.activeModule === target) {
      return;
    }
    const updatedScope: ConfirmedScope = {
      ...state.scope,
      activeModule: target,
    };
    this._lastConfirmed = updatedScope;
    this._emit({phase: 'ready', scope: updatedScope, snapshot: state.snapshot});
    void this.deps.updateModulePreference?.(updatedScope.workspaceId, target);
  }

  // ------------------------------------------------------------ internals

  private _commit(
    snapshot: ContextSnapshot,
    workspaceId: string,
    grants: ReadonlyArray<string>,
    confirmed?: SwitchWorkspaceResponse,
  ): void {
    const previousReady = this._state.phase === 'ready' ? this._state.scope : null;
    const ws = snapshot.workspaces.find(w => w.id === workspaceId);
    const name = confirmed?.workspace.name ?? ws?.name ?? 'Workspace';
    const organization = confirmed?.workspace.organization ?? ws?.organization ?? null;
    const isServerActive = confirmed != null || snapshot.lastActiveWorkspaceId === workspaceId;
    const enabledModules = confirmed?.workspace.enabledModules ?? ws?.enabledModules ?? null;
    const memberModuleAccess = confirmed?.workspace.memberModuleAccess ?? ws?.memberModuleAccess ?? null;
    const navigationAttendanceAvailable =
      confirmed?.navigation?.attendanceAvailable ??
      (isServerActive ? snapshot.navigationAttendanceAvailable ?? null : null);
    const navigationHrmsAvailable =
      confirmed?.navigation?.hrmsAvailable ??
      (isServerActive ? snapshot.navigationHrmsAvailable ?? null : null);
    const navigationWorkplaceAvailable =
      confirmed?.navigation?.workplaceAvailable ??
      confirmed?.accessContract?.myWorkplace?.available ??
      (isServerActive ? snapshot.navigationWorkplaceAvailable ?? null : null);
    const navigationWorkplaceFeatures =
      confirmed?.navigation?.workplaceFeatures ??
      confirmed?.accessContract?.myWorkplace?.features ??
      (isServerActive ? snapshot.navigationWorkplaceFeatures ?? null : null);
    const extractedNavIds =
      confirmed?.navigation != null
        ? extractNavigationItemIds(confirmed.navigation)
        : isServerActive
          ? snapshot.navigationItemIds ?? null
          : null;
    const navigationItemIds = extractedNavIds != null ? new Set(extractedNavIds) : null;
    const isPersonal = confirmed?.workspace.isPersonal ?? ws?.isPersonal ?? false;
    const isOwner = confirmed?.workspace.isOwner ?? ws?.isOwner ?? false;
    const memberType = confirmed?.workspace.memberType ?? ws?.memberType ?? null;
    const grantSet = new Set(grants);
    const candidateModule = normalizeModule(
      confirmed?.activeModule ??
        (previousReady != null && previousReady.workspaceId === workspaceId
          ? previousReady.activeModule
          : isServerActive
            ? snapshot.lastActiveModule
            : undefined),
    );
    const activeModule = isModuleAvailableForScope(candidateModule, {
      isPersonal,
      isOwner,
      memberType,
      grants: grantSet,
      enabledModules,
      memberModuleAccess,
      navigationAttendanceAvailable,
      navigationHrmsAvailable,
    })
      ? candidateModule
      : 'tasks';

    this._desired = null;
    this._invalidateScope();
    const contract =
      confirmed?.accessContract ??
      (isServerActive ? snapshot.accessContract ?? null : null);
    const workplaceGrantSet = new Set(contract?.workplacePermissions ?? grants);
    const scope: ConfirmedScope = {
      epoch: this._epoch,
      accountId: snapshot.accountId,
      workspaceId,
      workspaceName: name,
      workspaceType: confirmed?.workspace.type ?? ws?.type ?? 'TEAM',
      isPersonal,
      isOwner,
      organizationId: organization?.id ?? null,
      organizationName: organization?.name ?? null,
      memberType,
      roleName: confirmed?.workspace.role?.name ?? ws?.role?.name ?? null,
      grants: grantSet,
      workplaceGrants: workplaceGrantSet,
      enabledModules,
      memberModuleAccess,
      permissionRevision:
        contract?.permissionRevision ??
        (isServerActive ? snapshot.permissionRevision ?? null : null),
      permissionScopes: contract?.permissionScopes ?? null,
      moduleAvailability: contract?.moduleAvailability ?? null,
      capabilityDenialReasons: contract?.capabilityDenialReasons ?? null,
      navigationAttendanceAvailable,
      navigationHrmsAvailable,
      navigationWorkplaceAvailable,
      navigationWorkplaceFeatures,
      navigationItemIds,
      activeModule,
      confirmedAt: Date.now(),
    };
    this._lastConfirmed = scope;
    displayPrefsStore.update({workspaceTimezone: ws?.timezone ?? null});
    void this.deps.hints.write(snapshot.accountId, workspaceId);
    this._emit({phase: 'ready', scope, snapshot});
    this.deps.announce(`Now in ${name}`);
  }

  private _denyCurrent(snapshot: ContextSnapshot, scope: ConfirmedScope): void {
    this.deps.onScopeRevokedOrChanged?.(scope, 'revoked');
    this._invalidateScope();
    this._lastConfirmed = null;
    this._emit({
      phase: 'error',
      kind: 'denied',
      message: `You no longer have access to ${scope.workspaceName}.`,
      targetId: null,
      snapshot,
      previous: null,
    });
  }

  private _fail(res: ApiError, targetId: string | null, snapshot: ContextSnapshot | null): void {
    if (isLostResponse(res)) {
      this._emit(this._error('offline', 'You are offline. Connect to choose a workspace.', targetId, snapshot));
      return;
    }
    if (res.status === 403 || res.status === 404) {
      const code = res.problem.code ?? '';
      const message = DENIAL_MESSAGES[code] ?? res.problem.detail ?? 'You do not have access to this workspace.';
      this._emit(this._error('denied', message, targetId, snapshot));
      return;
    }
    this._emit(this._error('failed', res.problem.detail ?? 'Something went wrong. Try again.', targetId, snapshot));
  }

  private _error(
    kind: ScopeErrorKind,
    message: string,
    targetId: string | null,
    snapshot: ContextSnapshot | null,
  ): ShellState {
    return {
      phase: 'error',
      kind,
      message,
      targetId,
      snapshot,
      previous: this._lastConfirmed != null && this._lastConfirmed.workspaceId !== targetId ? this._lastConfirmed : null,
    };
  }

  private _snapshot(): ContextSnapshot | null {
    const s = this._state;
    switch (s.phase) {
      case 'ready':
      case 'choose':
      case 'no-workspace':
      case 'switching':
        return s.snapshot;
      case 'error':
        return s.snapshot;
      default:
        return null;
    }
  }

  private _invalidateScope(): void {
    this._epoch += 1;
    this._scopeController.abort();
    this._scopeController = new AbortController();
    for (const l of this._scopeListeners) {
      l(this._epoch);
    }
  }

  private _resetAll(): void {
    this._session = null;
    this._loadAttempt += 1;
    this._desired = null;
    this._lastConfirmed = null;
    displayPrefsStore.update({workspaceTimezone: null});
    this._invalidateScope();
  }

  private _emit(state: ShellState): void {
    this._state = state;
    for (const l of this._listeners) {
      l(state);
    }
  }
}
