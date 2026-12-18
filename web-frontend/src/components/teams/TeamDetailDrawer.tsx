'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, Building2, Crown, Edit3, Layers, Lock, RotateCcw, Search, UserMinus, UserPlus, Users } from 'lucide-react';
import { StatusPill } from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import { peopleApi, type Person } from '@/lib/api/people.api';
import { workspacesApi, type WorkspaceMember } from '@/lib/api/workspaces.api';
import {
  organizationsApi,
  type OrganizationMemberRecord,
} from '@/lib/api/organizations.api';
import {
  teamsApi,
  type TeamMemberRecord,
  type TeamMemberRole,
  type TeamRecord,
} from '@/lib/api/teams.api';

function extractErr(e: unknown, fallback: string): string {
  const err = e as { detail?: string; message?: string; error?: string };
  return err?.detail || err?.message || err?.error || fallback;
}

interface SelectableCandidate {
  userId: string;
  label: string;
  subtitle?: string | null;
}

export function TeamDetailDrawer({
  teamId,
  activeWorkspaceId,
  organizationId,
  canUpdate,
  canArchive,
  canManageMembers,
  onClose,
  onEditTeam,
  onChanged,
}: {
  teamId: string;
  activeWorkspaceId: string | null;
  organizationId?: string | null;
  canUpdate: boolean;
  canArchive: boolean;
  canManageMembers: boolean;
  onClose: () => void;
  onEditTeam: (team: TeamRecord) => void;
  onChanged: () => void | Promise<void>;
}) {
  const [team, setTeam] = useState<TeamRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [candidates, setCandidates] = useState<SelectableCandidate[]>([]);
  const [searchCandidate, setSearchCandidate] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [addRole, setAddRole] = useState<TeamMemberRole>('MEMBER');

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await teamsApi.get(teamId);
      setTeam(data);

      const candidateWsId = data.workspaceId || activeWorkspaceId;
      const seen = new Map<string, SelectableCandidate>();

      if (candidateWsId) {
        const [assignable, peopleRes] = await Promise.all([
          workspacesApi.getMembersAssignable(candidateWsId).catch(() => [] as WorkspaceMember[]),
          peopleApi.list(candidateWsId, { tab: 'all', limit: 100 }).catch(() => null),
        ]);
        for (const m of Array.isArray(assignable) ? assignable : []) {
          seen.set(m.userId, {
            userId: m.userId,
            label: m.user?.displayName || m.userId,
            subtitle: m.designation || null,
          });
        }
        if (peopleRes && Array.isArray(peopleRes.items)) {
          for (const p of peopleRes.items as Person[]) {
            if (!p.userId) continue;
            seen.set(p.userId, {
              userId: p.userId,
              label: p.name || p.email || p.userId,
              subtitle: p.email || p.memberType || null,
            });
          }
        }
      } else if (organizationId || data.organizationId) {
        const orgId = data.organizationId || organizationId!;
        const orgMembers = await organizationsApi
          .listMembers(orgId)
          .catch(() => [] as OrganizationMemberRecord[]);
        for (const m of Array.isArray(orgMembers) ? orgMembers : []) {
          if (m.status !== 'ACTIVE') continue;
          seen.set(m.userId, {
            userId: m.userId,
            label: m.user?.displayName || m.user?.email || m.userId,
            subtitle: m.user?.email || m.role?.name || null,
          });
        }
      }

      setCandidates(Array.from(seen.values()));
    } catch (err) {
      setError(extractErr(err, 'Failed to load team details.'));
    } finally {
      setLoading(false);
    }
  }, [teamId, activeWorkspaceId, organizationId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const existingUserIds = useMemo(
    () => new Set((team?.members || []).map((m) => m.userId)),
    [team?.members],
  );

  const availableCandidates = useMemo(() => {
    const q = searchCandidate.trim().toLowerCase();
    return candidates
      .filter((c) => !existingUserIds.has(c.userId))
      .filter(
        (c) =>
          !q ||
          c.label.toLowerCase().includes(q) ||
          (c.subtitle || '').toLowerCase().includes(q),
      );
  }, [candidates, existingUserIds, searchCandidate]);

  useEffect(() => {
    if (!availableCandidates.some((c) => c.userId === selectedUserId)) {
      setSelectedUserId(availableCandidates[0]?.userId || '');
    }
  }, [availableCandidates, selectedUserId]);

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!team || !selectedUserId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await teamsApi.addMember(team.id, { userId: selectedUserId, role: addRole });
      setNotice('Member added to team.');
      await Promise.all([loadDetail(), onChanged()]);
    } catch (err) {
      setError(extractErr(err, 'Unable to add member to team.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRoleChange = async (member: TeamMemberRecord, nextRole: TeamMemberRole) => {
    if (!team || !canManageMembers) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await teamsApi.updateMemberRole(team.id, member.id, nextRole);
      setNotice(
        `Updated ${member.user.displayName || 'member'} role to ${nextRole === 'LEADER' ? 'Team Leader' : 'Member'}.`,
      );
      await Promise.all([loadDetail(), onChanged()]);
    } catch (err) {
      setError(extractErr(err, 'Cannot demote the last active team leader or update role.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (member: TeamMemberRecord) => {
    if (!team || !canManageMembers) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await teamsApi.removeMember(team.id, member.id);
      setNotice(`Removed ${member.user.displayName || 'member'} from team.`);
      await Promise.all([loadDetail(), onChanged()]);
    } catch (err) {
      setError(extractErr(err, 'Unable to remove member from team.'));
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveToggle = async () => {
    if (!team || !canArchive) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (team.status === 'ARCHIVED') {
        await teamsApi.restore(team.id);
        setNotice('Team restored.');
      } else {
        await teamsApi.archive(team.id);
        setNotice('Team archived.');
      }
      await Promise.all([loadDetail(), onChanged()]);
    } catch (err) {
      setError(extractErr(err, 'Failed to change team status.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      variant="side"
      title={team ? team.name : 'Team details'}
      description={
        team
          ? `${team.visibility} team · ${team.members?.length ?? 0} members`
          : undefined
      }
    >
      <div className="space-y-5 p-5">
        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-44 rounded-xl" />
          </div>
        ) : !team ? (
          <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-xs text-destructive-ink">
            {error || 'Team unavailable or private.'}
          </p>
        ) : (
          <>
            {error && (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive-ink">
                {error}
              </p>
            )}
            {notice && (
              <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs text-success-ink">
                {notice}
              </p>
            )}

            <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill tone={team.status === 'ARCHIVED' ? 'warning' : 'success'}>
                  {team.status}
                </StatusPill>
                <StatusPill tone={team.visibility === 'PRIVATE' ? 'info' : 'neutral'}>
                  {team.visibility === 'PRIVATE' && <Lock className="mr-1 inline h-3 w-3" aria-hidden />}
                  {team.visibility}
                </StatusPill>
                {team.workspace && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground">
                    <Layers className="h-3 w-3" aria-hidden /> {team.workspace.name}
                  </span>
                )}
                {team.department && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground">
                    <Building2 className="h-3 w-3" aria-hidden /> {team.department.name}
                  </span>
                )}
              </div>
              {team.description && (
                <p className="text-foreground">{team.description}</p>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                {canUpdate && team.status === 'ACTIVE' && (
                  <Button size="sm" variant="outline" onClick={() => onEditTeam(team)}>
                    <Edit3 className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Edit team
                  </Button>
                )}
                {canArchive && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void handleArchiveToggle()}>
                    {team.status === 'ARCHIVED' ? (
                      <>
                        <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Restore
                      </>
                    ) : (
                      <>
                        <Archive className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Archive
                      </>
                    )}
                  </Button>
                )}
              </div>
            </div>

            {canManageMembers && team.status === 'ACTIVE' && (
              <form onSubmit={handleAddMember} className="space-y-3 rounded-xl border border-border p-4">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <UserPlus className="h-3.5 w-3.5 text-primary" aria-hidden /> Add member
                </p>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                  <Input
                    value={searchCandidate}
                    onChange={(e) => setSearchCandidate(e.target.value)}
                    placeholder="Filter workspace people…"
                    className="h-8 pl-8 text-xs"
                  />
                </div>
                {availableCandidates.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No additional eligible members available to add.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <select
                      aria-label="Select member to add"
                      value={selectedUserId}
                      onChange={(e) => setSelectedUserId(e.target.value)}
                      className="h-9 flex-1 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                    >
                      {availableCandidates.map((c) => (
                        <option key={c.userId} value={c.userId}>
                          {c.label}{c.subtitle ? ` (${c.subtitle})` : ''}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Initial team role"
                      value={addRole}
                      onChange={(e) => setAddRole(e.target.value as TeamMemberRole)}
                      className="h-9 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                    >
                      <option value="MEMBER">Member</option>
                      <option value="LEADER">Leader</option>
                    </select>
                    <Button type="submit" size="sm" disabled={busy || !selectedUserId}>
                      Add
                    </Button>
                  </div>
                )}
              </form>
            )}

            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Users className="h-3.5 w-3.5" aria-hidden /> Team roster ({team.members?.length ?? 0})
              </h3>
              {(team.members || []).length === 0 ? (
                <p className="rounded-xl border border-border p-4 text-xs text-muted-foreground">
                  No members in this team yet.
                </p>
              ) : (
                <ul className="divide-y divide-border rounded-xl border border-border">
                  {(team.members || []).map((m) => (
                    <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 font-medium text-foreground">
                          {m.role === 'LEADER' && (
                            <Crown className="h-3.5 w-3.5 text-warning-ink" aria-hidden />
                          )}
                          <span className="truncate">
                            {m.user.displayName || m.user.email || m.userId}
                          </span>
                        </p>
                        {m.user.email && (
                          <p className="truncate text-[11px] text-muted-foreground">{m.user.email}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {canManageMembers && team.status === 'ACTIVE' ? (
                          <>
                            <select
                              aria-label={`Team role for ${m.user.displayName || m.userId}`}
                              value={m.role}
                              disabled={busy}
                              onChange={(e) =>
                                void handleRoleChange(m, e.target.value as TeamMemberRole)
                              }
                              className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                            >
                              <option value="LEADER">Leader</option>
                              <option value="MEMBER">Member</option>
                            </select>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => void handleRemoveMember(m)}
                              title="Remove from team"
                            >
                              <UserMinus className="h-3.5 w-3.5 text-destructive-ink" aria-hidden />
                            </Button>
                          </>
                        ) : (
                          <StatusPill tone={m.role === 'LEADER' ? 'warning' : 'neutral'}>
                            {m.role}
                          </StatusPill>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </Dialog>
  );
}
