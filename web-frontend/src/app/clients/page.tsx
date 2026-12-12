'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Archive,
  Briefcase,
  Building2,
  Check,
  FolderKanban,
  Mail,
  Phone,
  Plus,
  Search,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import { Badge, type BadgeProps } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import { AddPersonModal } from '@/components/people/AddPersonModal';
import { clientsApi, WorkspaceClient } from '@/lib/api/clients.api';
import { humanize } from '@/lib/tasks/task-format';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import dynamic from 'next/dynamic';

// The task form is large; it loads the first time it is opened, not with this page
const AdvancedAddTaskModal = dynamic(() => import('@/components/tasks/AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });

const CLIENT_STATUS_BADGE: Record<string, BadgeProps['variant']> = {
  ACTIVE: 'success',
  INACTIVE: 'secondary',
  ARCHIVED: 'outline',
};

const SELECT_CLS =
  'h-9 w-full rounded-lg border border-input-border bg-input px-3 text-[13px] text-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-primary';

export default function WorkspaceClientsPage() {
  const router = useRouter();
  const { activeWorkspace, activeWorkspaceId, hasPermission, workspaceEpoch } = useWorkspace();

  const [clients, setClients] = useState<WorkspaceClient[]>([]);
  const [createTaskClientId, setCreateTaskClientId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ACTIVE');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [error, setError] = useState<string | null>(null);

  // Create Client Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [clientType, setClientType] = useState<'COMPANY' | 'INDIVIDUAL'>('COMPANY');
  const [name, setName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [designation, setDesignation] = useState('');
  const [email, setEmail] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [internalNotes, setInternalNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Client Detail / Manage Drawer Modal
  const [selectedClient, setSelectedClient] = useState<WorkspaceClient | null>(null);
  const [detailNotes, setDetailNotes] = useState('');
  const [detailStatus, setDetailStatus] = useState<'ACTIVE' | 'INACTIVE' | 'ARCHIVED'>('ACTIVE');
  const [inviteClientModalOpen, setInviteClientModalOpen] = useState(false);
  const [newContactName, setNewContactName] = useState('');
  const [newContactEmail, setNewContactEmail] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [newContactRole, setNewContactRole] = useState('');

  const canCreate = hasPermission('clients.create');
  const canUpdate = hasPermission('clients.update');
  const canArchive = hasPermission('clients.archive');

  const loadClients = useCallback(async () => {
    if (!activeWorkspaceId) {
      setClients([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const list = await clientsApi.listWorkspaceClients(activeWorkspaceId, {
        search: search || undefined,
        status: statusFilter,
        clientType: typeFilter,
      });
      setClients(list || []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load workspace clients');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, search, statusFilter, typeFilter, workspaceEpoch]);

  useEffect(() => {
    void loadClients();
  }, [loadClients]);

  const openClientDetail = async (clientId: string) => {
    if (!activeWorkspaceId) return;
    try {
      const full = await clientsApi.getClient(activeWorkspaceId, clientId);
      setSelectedClient(full);
      setDetailNotes(full.internalNotes || '');
      setDetailStatus(full.status);
    } catch (err: any) {
      setError(err?.message || 'Unable to open client details');
    }
  };

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !name.trim()) return;
    try {
      setSaving(true);
      await clientsApi.createClient(activeWorkspaceId, {
        clientType,
        name: name.trim(),
        companyName: companyName.trim() || undefined,
        contactPerson: contactPerson.trim() || undefined,
        designation: designation.trim() || undefined,
        email: email.trim() || undefined,
        phoneNumber: phoneNumber.trim() || undefined,
        internalNotes: internalNotes.trim() || undefined,
      });
      setCreateOpen(false);
      setName('');
      setCompanyName('');
      setContactPerson('');
      setDesignation('');
      setEmail('');
      setPhoneNumber('');
      setInternalNotes('');
      await loadClients();
    } catch (err: any) {
      setError(err?.message || 'Failed to create client');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateDetail = async () => {
    if (!activeWorkspaceId || !selectedClient) return;
    await clientsApi.updateClient(activeWorkspaceId, selectedClient.id, {
      internalNotes: detailNotes,
      status: detailStatus,
    });
    await openClientDetail(selectedClient.id);
    await loadClients();
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !selectedClient || !newContactName.trim()) return;
    await clientsApi.addContact(activeWorkspaceId, selectedClient.id, {
      fullName: newContactName.trim(),
      email: newContactEmail.trim() || undefined,
      phoneNumber: newContactPhone.trim() || undefined,
      designation: newContactRole.trim() || undefined,
    });
    setNewContactName('');
    setNewContactEmail('');
    setNewContactPhone('');
    setNewContactRole('');
    await openClientDetail(selectedClient.id);
    await loadClients();
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2.5">
            <Briefcase className="h-5 w-5 text-primary-ink" aria-hidden="true" />
            <h1 className="text-xl font-medium tracking-tight text-foreground">
              Workspace clients
            </h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage external accounts and contacts for {activeWorkspace?.name || 'this workspace'}. Client records remain isolated from internal employee directories.
          </p>
        </div>

        {canCreate && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setInviteClientModalOpen(true)}
            >
              <Mail className="h-3.5 w-3.5" aria-hidden="true" />
              Add client access
            </Button>
            <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New client
            </Button>
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadClients()}>
            Retry
          </Button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-3">
        <div className="relative min-w-[200px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search workspace clients"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search client name, company, contact, phone, or email..."
            className="h-8 w-full rounded-lg border border-input-border bg-input pl-9 pr-3 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-primary"
          />
        </div>
        <select
          aria-label="Filter by client type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="h-8 rounded-lg border border-input-border bg-input px-2.5 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <option value="ALL">All types</option>
          <option value="COMPANY">Company clients</option>
          <option value="INDIVIDUAL">Individual clients</option>
        </select>
        <select
          aria-label="Filter by client status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-8 rounded-lg border border-input-border bg-input px-2.5 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <option value="ACTIVE">Active clients</option>
          <option value="INACTIVE">Inactive clients</option>
          <option value="ARCHIVED">Archived clients</option>
          <option value="ALL">All statuses</option>
        </select>
      </div>

      {/* Clients Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          <Skeleton className="h-44 rounded-xl" />
          <Skeleton className="h-44 rounded-xl" />
          <Skeleton className="h-44 rounded-xl" />
        </div>
      ) : clients.length === 0 ? (
        <EmptyStatePanel
          variant="people"
          title="No clients found"
          description={
            search || typeFilter !== 'ALL' || statusFilter !== 'ACTIVE'
              ? 'No client records match your current search or filter settings.'
              : 'Create your first workspace client to link across projects and manage portal access centrally.'
          }
          action={
            canCreate ? (
              <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add workspace client
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {clients.map((client) => {
            const projectCount = client._count?.projects ?? client.projects?.length ?? 0;
            const contactCount = client._count?.contacts ?? client.contacts?.length ?? 0;

            return (
              <button
                key={client.id}
                type="button"
                onClick={() => void openClientDetail(client.id)}
                className="flex w-full flex-col justify-between gap-4 rounded-xl border border-border bg-surface p-5 text-left transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="w-full space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-foreground">
                        {client.clientType === 'COMPANY' ? (
                          <Building2 className="h-4 w-4 text-primary-ink" aria-hidden="true" />
                        ) : (
                          <User className="h-4 w-4 text-primary-ink" aria-hidden="true" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="truncate text-[14px] font-medium text-foreground">
                          {client.name}
                        </h3>
                        {client.companyName && client.companyName !== client.name && (
                          <p className="truncate text-xs text-muted-foreground">
                            {client.companyName}
                          </p>
                        )}
                      </div>
                    </div>
                    <Badge
                      variant={CLIENT_STATUS_BADGE[client.status] ?? 'outline'}
                      className="shrink-0"
                    >
                      {humanize(client.status)}
                    </Badge>
                  </div>

                  <div className="space-y-1 text-xs text-muted-foreground">
                    {client.contactPerson && (
                      <p className="truncate">
                        Contact:{' '}
                        <span className="font-medium text-foreground">{client.contactPerson}</span>
                        {client.designation ? ` · ${client.designation}` : ''}
                      </p>
                    )}
                    {client.email && (
                      <p className="flex items-center gap-1.5 truncate">
                        <Mail className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{client.email}</span>
                      </p>
                    )}
                    {client.phoneNumber && (
                      <p className="flex items-center gap-1.5 truncate tabular-nums">
                        <Phone className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{client.phoneNumber}</span>
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex w-full items-center justify-between border-t border-border-subtle pt-3 text-xs text-muted-foreground tabular-nums">
                  <span className="flex items-center gap-1.5">
                    <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
                    {projectCount} {projectCount === 1 ? 'project' : 'projects'}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    {contactCount} {contactCount === 1 ? 'contact' : 'contacts'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Create Client Modal */}
      <Dialog
        open={createOpen}
        onOpenChange={(o) => !o && setCreateOpen(false)}
        className="max-w-lg"
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base font-medium">Add workspace client</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateClient} className="mt-3 space-y-3 text-xs">
            <div className="flex gap-2">
              {(['COMPANY', 'INDIVIDUAL'] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setClientType(tp)}
                  aria-pressed={clientType === tp}
                  className={cn(
                    'rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                    clientType === tp
                      ? 'border-primary bg-primary/10 text-primary-ink'
                      : 'border-border bg-surface text-muted-foreground hover:text-foreground',
                  )}
                >
                  {tp === 'COMPANY' ? 'Company account' : 'Individual client'}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                id="client-create-name"
                label="Client name *"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="e.g., Horizon Digital"
              />
              {clientType === 'COMPANY' && (
                <Input
                  id="client-create-company"
                  label="Legal / company name"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Horizon Digital LLC"
                />
              )}
              <Input
                id="client-create-contact"
                label="Primary contact"
                value={contactPerson}
                onChange={(e) => setContactPerson(e.target.value)}
                placeholder="Ayesha Khan"
              />
              <Input
                id="client-create-role"
                label="Designation"
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                placeholder="VP Marketing"
              />
              <Input
                id="client-create-email"
                label="Email address"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ayesha@horizon.io"
              />
              <Input
                id="client-create-phone"
                label="WhatsApp / phone number"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="+923001234567"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="client-create-notes" className="block text-xs font-medium text-foreground">
                Internal team notes (private — never visible in Client Portal)
              </label>
              <textarea
                id="client-create-notes"
                rows={2}
                value={internalNotes}
                onChange={(e) => setInternalNotes(e.target.value)}
                placeholder="Billing cycle, SLA preferences, account manager notes..."
                className="w-full rounded-lg border border-input-border bg-input p-2.5 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-primary"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" isLoading={saving}>
                Create client
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Client Detail Modal */}
      <Dialog
        open={Boolean(selectedClient)}
        onOpenChange={(o) => !o && setSelectedClient(null)}
        className="max-w-2xl"
      >
        <DialogContent className="max-h-[90vh] space-y-5 overflow-y-auto text-xs">
          {selectedClient && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <DialogTitle className="text-base font-medium">{selectedClient.name}</DialogTitle>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {selectedClient.companyName || humanize(selectedClient.clientType)} ·{' '}
                      {selectedClient.email || selectedClient.phoneNumber || 'No direct contact'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setCreateTaskClientId(selectedClient.id)}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Create client task
                    </Button>
                    <Badge variant={CLIENT_STATUS_BADGE[selectedClient.status] ?? 'outline'}>
                      {humanize(selectedClient.status)}
                    </Badge>
                  </div>
                </div>
              </DialogHeader>

              {/* Status & Internal Notes */}
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label htmlFor="client-detail-status" className="block text-xs font-medium text-foreground">
                      Client status
                    </label>
                    <select
                      id="client-detail-status"
                      value={detailStatus}
                      disabled={!canUpdate}
                      onChange={(e) => setDetailStatus(e.target.value as any)}
                      className={SELECT_CLS}
                    >
                      <option value="ACTIVE">Active (portal allowed)</option>
                      <option value="INACTIVE">Inactive (portal paused)</option>
                      <option value="ARCHIVED">Archived</option>
                    </select>
                  </div>
                  <div className="flex items-end gap-2">
                    {canUpdate && (
                      <Button type="button" size="sm" onClick={() => void handleUpdateDetail()}>
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Save changes
                      </Button>
                    )}
                    {canArchive && selectedClient.status !== 'ARCHIVED' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        onClick={async () => {
                          if (!activeWorkspaceId) return;
                          await clientsApi.archiveClient(activeWorkspaceId, selectedClient.id);
                          setSelectedClient(null);
                          void loadClients();
                        }}
                      >
                        <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                        Archive
                      </Button>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="client-detail-notes" className="block text-xs font-medium text-foreground">
                    Internal notes (private)
                  </label>
                  <textarea
                    id="client-detail-notes"
                    rows={2}
                    value={detailNotes}
                    disabled={!canUpdate}
                    onChange={(e) => setDetailNotes(e.target.value)}
                    className="w-full rounded-lg border border-input-border bg-input p-2.5 text-[13px] text-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-primary"
                  />
                </div>
              </div>

              {/* Contacts */}
              <div className="space-y-2.5 border-t border-border pt-3">
                <h4 className="font-medium text-foreground tabular-nums">
                  Contact representatives ({selectedClient.contacts?.length || 0})
                </h4>
                <div className="divide-y divide-border-subtle rounded-lg border border-border bg-muted/30">
                  {(selectedClient.contacts || []).length === 0 ? (
                    <p className="p-3 text-xs text-muted-foreground">No additional representatives added yet.</p>
                  ) : (
                    (selectedClient.contacts || []).map((ct) => (
                      <div key={ct.id} className="flex items-center justify-between gap-2 p-2.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-medium text-foreground">
                            <span className="truncate">{ct.fullName}</span>
                            {ct.isPrimary && <Badge variant="secondary">Primary</Badge>}
                          </div>
                          <p className="text-[11px] text-muted-foreground tabular-nums">
                            {ct.designation ? `${ct.designation} · ` : ''}
                            {ct.email || ''}
                            {ct.phoneNumber ? ` · ${ct.phoneNumber}` : ''}
                          </p>
                        </div>
                        {canUpdate && (
                          <button
                            type="button"
                            aria-label={`Remove contact ${ct.fullName}`}
                            onClick={async () => {
                              if (!activeWorkspaceId) return;
                              await clientsApi.removeContact(activeWorkspaceId, selectedClient.id, ct.id);
                              void openClientDetail(selectedClient.id);
                            }}
                            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-surface-hover hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>

                {canUpdate && (
                  <form onSubmit={handleAddContact} className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-5">
                    <Input
                      value={newContactName}
                      onChange={(e) => setNewContactName(e.target.value)}
                      placeholder="Contact name *"
                      aria-label="New contact name"
                      required
                      className="h-8 text-xs"
                    />
                    <Input
                      value={newContactEmail}
                      onChange={(e) => setNewContactEmail(e.target.value)}
                      placeholder="Email"
                      aria-label="New contact email"
                      className="h-8 text-xs"
                    />
                    <Input
                      value={newContactPhone}
                      onChange={(e) => setNewContactPhone(e.target.value)}
                      placeholder="Phone"
                      aria-label="New contact phone"
                      className="h-8 text-xs"
                    />
                    <Input
                      value={newContactRole}
                      onChange={(e) => setNewContactRole(e.target.value)}
                      placeholder="Title"
                      aria-label="New contact title"
                      className="h-8 text-xs"
                    />
                    <Button type="submit" size="sm" variant="outline" className="h-8 text-xs">
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add contact
                    </Button>
                  </form>
                )}
              </div>

              {/* Connected Projects */}
              <div className="space-y-2.5 border-t border-border pt-3">
                <h4 className="font-medium text-foreground tabular-nums">
                  Connected projects ({selectedClient.projects?.length || 0})
                </h4>
                {(selectedClient.projects || []).length === 0 ? (
                  <p className="text-muted-foreground">Not linked to any project yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {selectedClient.projects!.map((pc) => (
                      <button
                        key={pc.id}
                        type="button"
                        onClick={() => {
                          setSelectedClient(null);
                          router.push(`/projects/${pc.project.id}?view=people`);
                        }}
                        className="flex w-full items-center justify-between rounded-lg border border-border bg-surface p-2.5 text-left transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-foreground">{pc.project.name}</span>
                          <span className="ml-2 text-muted-foreground">
                            ({humanize(pc.projectRole)})
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <Badge variant="outline">{humanize(pc.status)}</Badge>
                          <span className="font-mono font-medium text-foreground tabular-nums">
                            {Math.round(pc.project.progress || 0)}%
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <AdvancedAddTaskModal
        isOpen={Boolean(createTaskClientId)}
        onClose={() => setCreateTaskClientId(null)}
        workspaceId={activeWorkspaceId || undefined}
        defaultClientId={createTaskClientId}
        sourceModule="CLIENT"
        sourceRecordId={createTaskClientId || undefined}
        onTaskCreated={() => void loadClients()}
      />

      {activeWorkspaceId && (
        <AddPersonModal
          isOpen={inviteClientModalOpen}
          onClose={() => setInviteClientModalOpen(false)}
          workspaceId={activeWorkspaceId}
          clients={clients}
          defaultInvitationType="EXTERNAL_CLIENT"
          onInvited={() => void loadClients()}
        />
      )}
    </div>
  );
}
