'use client';

import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { workspacesApi, type Workspace } from '@/lib/api/workspaces.api';
import type { Department } from '@/types/department';
import {
  teamsApi,
  type TeamRecord,
  type TeamVisibility,
} from '@/lib/api/teams.api';

function extractErr(e: unknown, fallback: string): string {
  const err = e as { detail?: string; message?: string; error?: string };
  return err?.detail || err?.message || err?.error || fallback;
}

export function TeamFormDialog({
  isOpen,
  mode,
  team,
  activeWorkspaceId,
  organizationId,
  orgWorkspaces,
  onClose,
  onSaved,
}: {
  isOpen: boolean;
  mode: 'create' | 'edit';
  team?: TeamRecord | null;
  activeWorkspaceId: string | null;
  organizationId?: string | null;
  orgWorkspaces: Workspace[];
  onClose: () => void;
  onSaved: (saved: TeamRecord) => void | Promise<void>;
}) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<TeamVisibility>('WORKSPACE');
  const [workspaceId, setWorkspaceId] = useState<string>(activeWorkspaceId || '');
  const [departmentId, setDepartmentId] = useState<string>('');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loadingDepts, setLoadingDepts] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (mode === 'edit' && team) {
      setName(team.name || '');
      setSlug(team.slug || '');
      setDescription(team.description || '');
      setVisibility(team.visibility || 'WORKSPACE');
      setWorkspaceId(team.workspaceId || '');
      setDepartmentId(team.departmentId || '');
    } else {
      setName('');
      setSlug('');
      setDescription('');
      setVisibility('WORKSPACE');
      setWorkspaceId(activeWorkspaceId || '');
      setDepartmentId('');
    }
  }, [isOpen, mode, team, activeWorkspaceId]);

  useEffect(() => {
    if (!isOpen) return;
    if (!workspaceId) {
      setDepartments([]);
      setDepartmentId('');
      return;
    }
    setLoadingDepts(true);
    workspacesApi
      .getDepartments(workspaceId)
      .then((list) => {
        const safe = Array.isArray(list) ? list : [];
        setDepartments(safe);
        setDepartmentId((prev) => (safe.some((d) => d.id === prev) ? prev : ''));
      })
      .catch(() => setDepartments([]))
      .finally(() => setLoadingDepts(false));
  }, [isOpen, workspaceId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Team name is required.');
      return;
    }
    if (visibility !== 'ORGANIZATION' && !workspaceId) {
      setError('Workspace and Private teams must be linked to a workspace.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      let saved: TeamRecord;
      if (mode === 'edit' && team) {
        saved = await teamsApi.update(team.id, {
          name: name.trim(),
          description: description.trim() || null,
          visibility,
          workspaceId: workspaceId || null,
          departmentId: workspaceId && departmentId ? departmentId : null,
        });
      } else if (workspaceId) {
        saved = await teamsApi.createWorkspaceTeam(workspaceId, {
          name: name.trim(),
          ...(slug.trim() ? { slug: slug.trim() } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
          visibility,
          workspaceId,
          ...(departmentId ? { departmentId } : {}),
        });
      } else if (organizationId) {
        saved = await teamsApi.createOrganizationTeam(organizationId, {
          name: name.trim(),
          ...(slug.trim() ? { slug: slug.trim() } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
          visibility: 'ORGANIZATION',
          workspaceId: null,
        });
      } else {
        throw new Error('Select a workspace or organization context first.');
      }
      await onSaved(saved);
      onClose();
    } catch (err) {
      setError(extractErr(err, `Failed to ${mode === 'edit' ? 'update' : 'create'} team.`));
    } finally {
      setSubmitting(false);
    }
  };

  const canUnlinkWorkspace = Boolean(organizationId && visibility === 'ORGANIZATION');

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={mode === 'edit' ? `Edit team: ${team?.name || ''}` : 'Create cross-functional team'}
      description="Teams group collaborators across roles or departments without modifying department reporting trees or project permissions."
    >
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        {error && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive-ink">
            {error}
          </p>
        )}

        <div className="space-y-1.5">
          <label htmlFor="team-form-name" className="text-xs font-medium text-foreground">
            Team name <span className="text-destructive-ink">*</span>
          </label>
          <Input
            id="team-form-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Incident Response Squad"
            maxLength={100}
            required
          />
        </div>

        {mode === 'create' && (
          <div className="space-y-1.5">
            <label htmlFor="team-form-slug" className="text-xs font-medium text-foreground">
              Slug (optional)
            </label>
            <Input
              id="team-form-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="incident-response-squad"
              maxLength={80}
            />
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="team-form-desc" className="text-xs font-medium text-foreground">
            Description
          </label>
          <textarea
            id="team-form-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            maxLength={400}
            placeholder="Purpose, scope, and shared responsibilities"
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="team-form-visibility" className="text-xs font-medium text-foreground">
              Team visibility &amp; scope
            </label>
            <select
              id="team-form-visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as TeamVisibility)}
              className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm text-foreground"
            >
              <option value="WORKSPACE">Workspace (visible across linked workspace)</option>
              <option value="ORGANIZATION">Organization (shared across org directory)</option>
              <option value="PRIVATE">Private (visible only to team members)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="team-form-workspace" className="text-xs font-medium text-foreground">
              Linked workspace
            </label>
            <select
              id="team-form-workspace"
              value={workspaceId}
              onChange={(e) => setWorkspaceId(e.target.value)}
              className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm text-foreground"
            >
              {canUnlinkWorkspace && <option value="">Organization-wide (no workspace link)</option>}
              {orgWorkspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="team-form-department" className="text-xs font-medium text-foreground">
            Optional department relationship
          </label>
          <select
            id="team-form-department"
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            disabled={!workspaceId || loadingDepts}
            className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm text-foreground disabled:opacity-60"
          >
            <option value="">Cross-functional (no single department binding)</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <p className="text-[11px] text-muted-foreground">
            Linking a department only annotates relationship; team membership remains distinct from HR department reporting.
          </p>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? 'Saving…' : mode === 'edit' ? 'Save changes' : 'Create team'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
