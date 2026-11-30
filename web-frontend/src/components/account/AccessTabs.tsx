'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { METHOD_LABELS, Modal } from '@/components/auth/AuthDialogs';
import { Notice } from '@/components/auth/AuthShell';
import { accountApi, SecurityEventItem } from '@/lib/api/account.api';
import { ActiveSession, authApi } from '@/lib/api/auth.api';
import { invitationsApi } from '@/lib/api/invitations.api';
import { setAccessToken } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { resolveWorkspaceTypeLabel } from '@/lib/workspace/module-visibility';
import { errorText, Row, Section, when } from './shared';

export function SessionsTab() {
  const { logout } = useAuth();
  const [sessions, setSessions] = useState<ActiveSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);

  const load = useCallback(async () => {
    try {
      setSessions(await authApi.getSessions());
    } catch (err) {
      setError(errorText(err));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const others = (sessions || []).filter((s) => !s.isCurrent).length;
  return (
    <div className="space-y-4">
      {error && <Notice>{error}</Notice>}
      <Section title="Active sessions" description="Devices signed in to your account. Sign out anything you do not recognize.">
        <div className="divide-y divide-border">
          {sessions?.map((s) => (
            <Row
              key={s.id}
              title={`${s.deviceName}, ${s.browser} on ${s.os}`}
              badge={
                <>
                  {s.isCurrent && <Badge variant="success">This device</Badge>}
                  {s.mfaVerified && <Badge variant="secondary">Two-factor</Badge>}
                </>
              }
              detail={
                <>
                  Signed in {when(s.createdAt)}
                  {s.authMethods[0] && ` with ${METHOD_LABELS[s.authMethods[0]].toLowerCase()}`}. Last active{' '}
                  {when(s.lastActivityAt)}
                  {s.ipAddress && `, IP ${s.ipAddress}`}.
                </>
              }
            >
              <Button
                size="sm"
                variant="outline"
                loading={busy === s.id}
                onClick={() => (s.isCurrent ? void logout() : void act(s.id, () => authApi.revokeSession(s.id)))}
              >
                Sign out
              </Button>
            </Row>
          ))}
        </div>
        <div className="mt-6 flex flex-wrap gap-2 border-t border-border pt-5">
          <Button variant="outline" disabled={others === 0} loading={busy === 'others'} onClick={() => void act('others', authApi.revokeOtherSessions)}>
            Sign out all other devices
          </Button>
          <Button variant="destructive" onClick={() => setConfirmAll(true)}>
            Sign out everywhere
          </Button>
        </div>
      </Section>
      {confirmAll && (
        <Modal title="Sign out everywhere?" description="You will be signed out on this device too." onClose={() => setConfirmAll(false)}>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmAll(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                try {
                  await authApi.logoutAll();
                  setAccessToken(null);
                  window.location.assign('/login');
                } catch (err) {
                  setConfirmAll(false);
                  setError(errorText(err));
                }
              }}
            >
              Sign out everywhere
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function ActivityTab() {
  const [items, setItems] = useState<SecurityEventItem[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    accountApi
      .securityEvents(page)
      .then((r) => {
        if (!live) return;
        setItems((prev) => (page === 1 ? r.items : [...prev, ...r.items]));
        setMore(r.hasMore);
        setLoaded(true);
      })
      .catch((err) => live && setError(errorText(err)));
    return () => {
      live = false;
    };
  }, [page]);

  return (
    <Section title="Security activity" description="Only you can see this history. Workspace administrators cannot.">
      {error && <Notice>{error}</Notice>}
      {loaded && items.length === 0 && <p className="text-sm text-muted-foreground">No activity recorded yet.</p>}
      <div className="divide-y divide-border">
        {items.map((e) => (
          <Row
            key={e.id}
            title={e.label}
            badge={e.result === 'FAILURE' && <Badge variant="destructive">Blocked</Badge>}
            detail={`${when(e.createdAt)}, ${e.browser} on ${e.os}${e.ipAddress ? `, IP ${e.ipAddress}` : ''}`}
          />
        ))}
      </div>
      {more && (
        <Button className="mt-5" variant="outline" size="sm" onClick={() => setPage((p) => p + 1)}>
          Show more
        </Button>
      )}
    </Section>
  );
}

export function WorkspacesTab() {
  const router = useRouter();
  const { workspaces, activeWorkspaceId, switchWorkspace, clientPortalAccess } = useWorkspace();
  return (
    <Section title="My workspaces" description="Your role can differ in each workspace. Switching never requires signing in again.">
      <div className="divide-y divide-border">
        {workspaces.map((w) => (
          <Row
            key={w.id}
            title={w.name}
            badge={
              <>
                {w.id === activeWorkspaceId && <Badge variant="success">Current</Badge>}
                {Boolean(w.signInRequirements?.length) && <Badge variant="warning">Verification needed</Badge>}
              </>
            }
            detail={`${resolveWorkspaceTypeLabel(w.type)}, ${
              w.type === 'PERSONAL' ? 'private' : w.isOwner ? 'Owner' : typeof w.role === 'string' ? w.role : w.role?.name || 'Member'
            }`}
          >
            {w.id !== activeWorkspaceId && (
              <Button size="sm" variant="outline" onClick={() => void switchWorkspace(w.id, { redirectTo: '/dashboard' })}>
                Open
              </Button>
            )}
          </Row>
        ))}
        {clientPortalAccess.length > 0 && (
          <Row title="Client portal" detail={`${clientPortalAccess.length} shared project(s)`}>
            <Button size="sm" variant="outline" onClick={() => router.push('/client-portal')}>
              Open
            </Button>
          </Row>
        )}
      </div>
    </Section>
  );
}

export function InvitationsTab() {
  const { pendingInvitations, refreshContext } = useWorkspace();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const act = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    setError(null);
    try {
      await fn();
      await refreshContext();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Section title="Pending invitations" description="Invitations sent to your verified email or mobile number.">
      {error && <Notice className="mb-4">{error}</Notice>}
      {pendingInvitations.length === 0 ? (
        <p className="text-sm text-muted-foreground">You have no pending invitations.</p>
      ) : (
        <div className="divide-y divide-border">
          {pendingInvitations.map((i: any) => (
            <Row
              key={i.id}
              title={i.workspace?.name || i.organization?.name || 'Workspace'}
              detail={`${i.role?.name || 'Member'}, invited by ${i.inviter?.displayName || 'an administrator'}. Expires ${when(i.expiresAt)}.`}
            >
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void act(i.id, () => invitationsApi.declineInvitation(i.id))}>
                Decline
              </Button>
              <Button size="sm" loading={busy === i.id} onClick={() => void act(i.id, () => invitationsApi.acceptInvitation(i.id))}>
                Accept
              </Button>
            </Row>
          ))}
        </div>
      )}
    </Section>
  );
}
