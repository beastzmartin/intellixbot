'use client';

import React, { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import {
  organizationsApi,
  type OrganizationMemberRecord,
  type OrganizationRecord,
  type OrganizationWorkspaceSummary,
} from '@/lib/api/organizations.api';

function extractErr(e: unknown, fallback: string): string {
  const err = e as { detail?: string; message?: string; error?: string };
  return err?.detail || err?.message || err?.error || fallback;
}

export function CreateOrganizationDialog({
  isOpen,
  onClose,
  onCreated,
}: {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (org: OrganizationRecord) => void | Promise<void>;
}) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [locale, setLocale] = useState('en');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Organization name is required.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const created = await organizationsApi.create({
        name: name.trim(),
        ...(slug.trim() ? { slug: slug.trim() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        timezone: timezone.trim() || 'UTC',
        locale: locale.trim() || 'en',
      });
      await onCreated(created);
      setName('');
      setSlug('');
      setDescription('');
      onClose();
    } catch (err) {
      setError(extractErr(err, 'Failed to create organization.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Create organization"
      description="Group multiple workspaces, shared roles, and cross-functional teams under one organization."
    >
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        {error && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive-ink">
            {error}
          </p>
        )}
        <div className="space-y-1.5">
          <label htmlFor="org-create-name" className="text-xs font-medium text-foreground">
            Organization name <span className="text-destructive-ink">*</span>
          </label>
          <Input
            id="org-create-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Acme Holdings"
            maxLength={100}
            required
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="org-create-slug" className="text-xs font-medium text-foreground">
            URL slug (optional)
          </label>
          <Input
            id="org-create-slug"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="acme-holdings"
            maxLength={80}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="org-create-desc" className="text-xs font-medium text-foreground">
            Description
          </label>
          <textarea
            id="org-create-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            maxLength={400}
            placeholder="Multi-workspace division or company umbrella"
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="org-create-tz" className="text-xs font-medium text-foreground">
              Timezone
            </label>
            <Input
              id="org-create-tz"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="UTC"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="org-create-locale" className="text-xs font-medium text-foreground">
              Locale
            </label>
            <Input
              id="org-create-locale"
              value={locale}
              onChange={(e) => setLocale(e.target.value)}
              placeholder="en"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? 'Creating…' : 'Create organization'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function CreateOrganizationWorkspaceDialog({
  organization,
  isOpen,
  onClose,
  onCreated,
}: {
  organization: OrganizationRecord | null;
  isOpen: boolean;
  onClose: () => void;
  onCreated: (ws: OrganizationWorkspaceSummary) => void | Promise<void>;
}) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<'ORGANIZATION' | 'TEAM' | 'BUSINESS'>('ORGANIZATION');
  const [visibility, setVisibility] = useState<'ORGANIZATION' | 'RESTRICTED' | 'PRIVATE'>('ORGANIZATION');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization) return;
    if (name.trim().length < 2) {
      setError('Workspace name must be at least 2 characters.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const ws = await organizationsApi.createWorkspace(organization.id, {
        name: name.trim(),
        ...(slug.trim() ? { slug: slug.trim() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        type,
        visibility,
        timezone: organization.timezone || 'UTC',
        language: organization.locale || 'en',
      });
      await onCreated(ws);
      setName('');
      setSlug('');
      setDescription('');
      onClose();
    } catch (err) {
      setError(extractErr(err, 'Unable to create workspace inside organization.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Create organization workspace"
      description={organization ? `Adds a governed workspace to ${organization.name}.` : undefined}
    >
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        {error && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive-ink">
            {error}
          </p>
        )}
        <div className="space-y-1.5">
          <label htmlFor="org-ws-name" className="text-xs font-medium text-foreground">
            Workspace name <span className="text-destructive-ink">*</span>
          </label>
          <Input
            id="org-ws-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Regional Operations"
            minLength={2}
            maxLength={64}
            required
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="org-ws-slug" className="text-xs font-medium text-foreground">
            Slug (optional)
          </label>
          <Input
            id="org-ws-slug"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="regional-operations"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="org-ws-type" className="text-xs font-medium text-foreground">
              Workspace type
            </label>
            <select
              id="org-ws-type"
              value={type}
              onChange={(e) => setType(e.target.value as 'ORGANIZATION' | 'TEAM' | 'BUSINESS')}
              className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm text-foreground"
            >
              <option value="ORGANIZATION">Organization</option>
              <option value="BUSINESS">Business</option>
              <option value="TEAM">Team</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="org-ws-vis" className="text-xs font-medium text-foreground">
              Visibility policy
            </label>
            <select
              id="org-ws-vis"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as 'ORGANIZATION' | 'RESTRICTED' | 'PRIVATE')}
              className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm text-foreground"
            >
              <option value="ORGANIZATION">Organization</option>
              <option value="RESTRICTED">Restricted</option>
              <option value="PRIVATE">Private (invite only)</option>
            </select>
          </div>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="org-ws-desc" className="text-xs font-medium text-foreground">
            Description
          </label>
          <textarea
            id="org-ws-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            maxLength={300}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? 'Creating…' : 'Create workspace'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function TransferOrgOwnershipDialog({
  organization,
  members,
  isOpen,
  onClose,
  onTransferred,
}: {
  organization: OrganizationRecord | null;
  members: OrganizationMemberRecord[];
  isOpen: boolean;
  onClose: () => void;
  onTransferred: () => void | Promise<void>;
}) {
  const candidates = members.filter(
    (m) => m.status === 'ACTIVE' && m.userId !== organization?.ownerId,
  );
  const [newOwnerId, setNewOwnerId] = useState(candidates[0]?.userId || '');
  const [confirmWord, setConfirmWord] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedId = newOwnerId && candidates.some((c) => c.userId === newOwnerId)
    ? newOwnerId
    : candidates[0]?.userId || '';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !selectedId) return;
    if (confirmWord.trim().toUpperCase() !== 'TRANSFER') {
      setError('Type TRANSFER to confirm permanent ownership transfer.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await organizationsApi.transferOwnership(organization.id, selectedId);
      await onTransferred();
      setConfirmWord('');
      onClose();
    } catch (err) {
      setError(
        extractErr(
          err,
          'Ownership transfer failed. You may need to re-authenticate recently in Account security settings.',
        ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Transfer organization ownership"
      description="Transfers supreme organization ownership to another active member. Requires a recent authenticated session."
    >
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        {error && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive-ink">
            {error}
          </p>
        )}
        {candidates.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No other active organization members are eligible to receive ownership.
          </p>
        ) : (
          <>
            <div className="space-y-1.5">
              <label htmlFor="transfer-owner-member" className="text-xs font-medium text-foreground">
                New organization owner
              </label>
              <select
                id="transfer-owner-member"
                value={selectedId}
                onChange={(e) => setNewOwnerId(e.target.value)}
                className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm text-foreground"
              >
                {candidates.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.user.displayName || m.user.email || m.userId} ({m.role?.name || 'Member'})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="transfer-owner-confirm" className="text-xs font-medium text-foreground">
                Type <code>TRANSFER</code> to confirm
              </label>
              <Input
                id="transfer-owner-confirm"
                value={confirmWord}
                onChange={(e) => setConfirmWord(e.target.value)}
                placeholder="TRANSFER"
              />
            </div>
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          {candidates.length > 0 && (
            <Button
              type="submit"
              variant="destructive"
              disabled={submitting || confirmWord.trim().toUpperCase() !== 'TRANSFER'}
            >
              {submitting ? 'Transferring…' : 'Transfer ownership'}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
