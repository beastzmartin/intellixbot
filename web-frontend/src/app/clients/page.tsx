'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Briefcase,
  Plus,
  Search,
  Building2,
  User,
  Mail,
  Phone,
  Archive,
  FolderKanban,
  Users,
  Trash2,
  Check,
  AlertCircle,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { clientsApi, WorkspaceClient } from '@/lib/api/clients.api';
import { AdvancedAddTaskModal } from '@/components/tasks/AdvancedAddTaskModal';
import { AddPersonModal } from '@/components/people/AddPersonModal';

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
    loadClients();
  }, [loadClients]);

  const openClientDetail = async (clientId: string) => {
    if (!activeWorkspaceId) return;
    const full = await clientsApi.getClient(activeWorkspaceId, clientId);
    setSelectedClient(full);
    setDetailNotes(full.internalNotes || '');
    setDetailStatus(full.status);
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center gap-2.5">
            <Briefcase className="w-6 h-6 text-amber-500" />
            <span>Workspace Clients</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Manage external organizations, individual clients & contacts for {activeWorkspace?.name || 'this workspace'}. Clients stay strictly separate from internal employees.
          </p>
        </div>

        {canCreate && (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setInviteClientModalOpen(true)}
              className="gap-1.5"
            >
              <Mail className="w-4 h-4" />
              <span>Add Client</span>
            </Button>
            <Button size="sm" onClick={() => setCreateOpen(true)} className="gap-1.5 shadow-sm">
              <Plus className="w-4 h-4" />
              <span>New Client</span>
            </Button>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-xs text-destructive flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search client name, company, contact, phone, email..."
            className="w-full h-9 rounded-xl border border-border bg-input pl-8 pr-3 text-xs"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="h-9 rounded-xl border border-border bg-input px-3 text-xs"
        >
          <option value="ALL">All Types</option>
          <option value="COMPANY">Company Clients</option>
          <option value="INDIVIDUAL">Individual Clients</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 rounded-xl border border-border bg-input px-3 text-xs"
        >
          <option value="ACTIVE">Active Clients</option>
          <option value="INACTIVE">Inactive Clients</option>
          <option value="ARCHIVED">Archived Clients</option>
          <option value="ALL">All Statuses</option>
        </select>
      </div>

      {/* Clients Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-44 rounded-2xl bg-muted/40 animate-pulse" />
          ))}
        </div>
      ) : clients.length === 0 ? (
        <Card className="p-10 text-center space-y-3 border-dashed">
          <Briefcase className="w-10 h-10 text-muted-foreground mx-auto opacity-40" />
          <div>
            <p className="text-sm font-bold text-foreground">No clients found</p>
            <p className="text-xs text-muted-foreground mt-1">
              Create your first workspace client to attach across projects and manage portal permissions centrally.
            </p>
          </div>
          {canCreate && (
            <Button size="sm" onClick={() => setCreateOpen(true)} className="gap-1.5">
              <Plus className="w-4 h-4" /> Add Workspace Client
            </Button>
          )}
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {clients.map((client) => (
            <Card
              key={client.id}
              onClick={() => openClientDetail(client.id)}
              className="p-5 hover:border-primary/50 hover:shadow-md transition-all cursor-pointer space-y-3 flex flex-col justify-between"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-600 flex items-center justify-center shrink-0">
                      {client.clientType === 'COMPANY' ? (
                        <Building2 className="w-5 h-5" />
                      ) : (
                        <User className="w-5 h-5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-foreground truncate">{client.name}</h3>
                      {client.companyName && client.companyName !== client.name && (
                        <p className="text-[11px] text-muted-foreground truncate">{client.companyName}</p>
                      )}
                    </div>
                  </div>
                  <Badge
                    variant={client.status === 'ACTIVE' ? 'secondary' : 'outline'}
                    className="text-[10px] shrink-0"
                  >
                    {client.status}
                  </Badge>
                </div>

                <div className="space-y-1 text-xs text-muted-foreground">
                  {client.contactPerson && (
                    <p className="truncate">
                      Contact: <strong className="text-foreground">{client.contactPerson}</strong>
                      {client.designation ? ` · ${client.designation}` : ''}
                    </p>
                  )}
                  {client.email && (
                    <p className="flex items-center gap-1.5 truncate">
                      <Mail className="w-3 h-3 shrink-0" /> {client.email}
                    </p>
                  )}
                  {client.phoneNumber && (
                    <p className="flex items-center gap-1.5 truncate">
                      <Phone className="w-3 h-3 shrink-0" /> {client.phoneNumber}
                    </p>
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-border flex items-center justify-between text-[11px] text-muted-foreground">
                <span className="flex items-center gap-1">
                  <FolderKanban className="w-3.5 h-3.5" />
                  {client._count?.projects ?? client.projects?.length ?? 0} connected project(s)
                </span>
                <span className="flex items-center gap-1">
                  <Users className="w-3.5 h-3.5" />
                  {client._count?.contacts ?? client.contacts?.length ?? 0} contact(s)
                </span>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Create Client Modal */}
      <Dialog open={createOpen} onOpenChange={(o) => !o && setCreateOpen(false)} className="max-w-lg">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">Add Workspace Client</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateClient} className="space-y-3 mt-3 text-xs">
            <div className="flex gap-2">
              {(['COMPANY', 'INDIVIDUAL'] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setClientType(tp)}
                  className={`px-3 py-1.5 rounded-lg border font-semibold ${
                    clientType === tp ? 'border-primary bg-primary/10 text-primary' : 'border-border'
                  }`}
                >
                  {tp === 'COMPANY' ? 'Company / Account' : 'Individual Client'}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold block mb-1">Client Name *</label>
                <Input value={name} onChange={(e) => setName(e.target.value)} required placeholder="e.g., Horizon Digital" />
              </div>
              {clientType === 'COMPANY' && (
                <div>
                  <label className="font-semibold block mb-1">Legal / Company Name</label>
                  <Input value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="Horizon Digital LLC" />
                </div>
              )}
              <div>
                <label className="font-semibold block mb-1">Primary Contact Person</label>
                <Input value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} placeholder="Ayesha Khan" />
              </div>
              <div>
                <label className="font-semibold block mb-1">Designation</label>
                <Input value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="VP Marketing" />
              </div>
              <div>
                <label className="font-semibold block mb-1">Email Address</label>
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ayesha@horizon.io" />
              </div>
              <div>
                <label className="font-semibold block mb-1">WhatsApp / Phone Number</label>
                <Input value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} placeholder="+923001234567" />
              </div>
            </div>

            <div>
              <label className="font-semibold block mb-1">Internal Team Notes (Private — never visible in Client Portal)</label>
              <textarea
                rows={2}
                value={internalNotes}
                onChange={(e) => setInternalNotes(e.target.value)}
                placeholder="Billing cycle, SLA preferences, account manager notes..."
                className="w-full rounded-xl border border-border bg-input p-2.5 text-xs"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" isLoading={saving}>
                Create Client
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Client Detail Modal */}
      <Dialog open={Boolean(selectedClient)} onOpenChange={(o) => !o && setSelectedClient(null)} className="max-w-2xl">
        <DialogContent className="max-h-[90vh] overflow-y-auto space-y-5 text-xs">
          {selectedClient && (
            <>
              <DialogHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <DialogTitle className="text-base">{selectedClient.name}</DialogTitle>
                    <p className="text-xs text-muted-foreground">
                      {selectedClient.companyName || selectedClient.clientType} · {selectedClient.email || selectedClient.phoneNumber || 'No direct contact'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setCreateTaskClientId(selectedClient.id)}
                      className="text-xs gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> Create Client Task
                    </Button>
                    <Badge variant="outline">{selectedClient.status}</Badge>
                  </div>
                </div>
              </DialogHeader>

              {/* Status & Internal Notes */}
              <div className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold block mb-1">Client Status</label>
                    <select
                      value={detailStatus}
                      disabled={!canUpdate}
                      onChange={(e) => setDetailStatus(e.target.value as any)}
                      className="w-full h-9 rounded-xl border border-border bg-input px-3"
                    >
                      <option value="ACTIVE">Active (Portal Allowed)</option>
                      <option value="INACTIVE">Inactive (Portal Paused)</option>
                      <option value="ARCHIVED">Archived</option>
                    </select>
                  </div>
                  <div className="flex items-end gap-2">
                    {canUpdate && (
                      <Button size="sm" onClick={handleUpdateDetail} className="gap-1">
                        <Check className="w-3.5 h-3.5" /> Save Changes
                      </Button>
                    )}
                    {canArchive && selectedClient.status !== 'ARCHIVED' && (
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={async () => {
                          if (!activeWorkspaceId) return;
                          await clientsApi.archiveClient(activeWorkspaceId, selectedClient.id);
                          setSelectedClient(null);
                          loadClients();
                        }}
                        className="gap-1"
                      >
                        <Archive className="w-3.5 h-3.5" /> Archive
                      </Button>
                    )}
                  </div>
                </div>

                <div>
                  <label className="font-semibold block mb-1">Internal Notes (Private)</label>
                  <textarea
                    rows={2}
                    value={detailNotes}
                    disabled={!canUpdate}
                    onChange={(e) => setDetailNotes(e.target.value)}
                    className="w-full rounded-xl border border-border bg-input p-2.5 text-xs"
                  />
                </div>
              </div>

              {/* Contacts */}
              <div className="space-y-2 pt-3 border-t border-border">
                <h4 className="font-bold text-foreground">Contact Representatives ({selectedClient.contacts?.length || 0})</h4>
                <div className="divide-y divide-border rounded-xl border border-border bg-muted/20">
                  {(selectedClient.contacts || []).map((ct) => (
                    <div key={ct.id} className="p-2.5 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold">
                          {ct.fullName} {ct.isPrimary && <Badge variant="secondary" className="ml-1 text-[9px]">Primary</Badge>}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {ct.designation ? `${ct.designation} · ` : ''}
                          {ct.email || ''} {ct.phoneNumber ? `· ${ct.phoneNumber}` : ''}
                        </p>
                      </div>
                      {canUpdate && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!activeWorkspaceId) return;
                            await clientsApi.removeContact(activeWorkspaceId, selectedClient.id, ct.id);
                            openClientDetail(selectedClient.id);
                          }}
                          className="p-1 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {canUpdate && (
                  <form onSubmit={handleAddContact} className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-1">
                    <Input value={newContactName} onChange={(e) => setNewContactName(e.target.value)} placeholder="Contact name *" required className="h-8 text-xs" />
                    <Input value={newContactEmail} onChange={(e) => setNewContactEmail(e.target.value)} placeholder="Email" className="h-8 text-xs" />
                    <Input value={newContactPhone} onChange={(e) => setNewContactPhone(e.target.value)} placeholder="Phone" className="h-8 text-xs" />
                    <Input value={newContactRole} onChange={(e) => setNewContactRole(e.target.value)} placeholder="Title" className="h-8 text-xs" />
                    <Button type="submit" size="sm" variant="outline" className="h-8 text-xs">+ Add Contact</Button>
                  </form>
                )}
              </div>

              {/* Connected Projects */}
              <div className="space-y-2 pt-3 border-t border-border">
                <h4 className="font-bold text-foreground">Connected Projects ({selectedClient.projects?.length || 0})</h4>
                {(selectedClient.projects || []).length === 0 ? (
                  <p className="text-muted-foreground">Not connected to any project yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {selectedClient.projects!.map((pc) => (
                      <div
                        key={pc.id}
                        onClick={() => {
                          setSelectedClient(null);
                          router.push(`/projects/${pc.project.id}?view=people`);
                        }}
                        className="p-2.5 rounded-xl border border-border hover:border-primary/50 cursor-pointer flex items-center justify-between"
                      >
                        <div>
                          <span className="font-bold">{pc.project.name}</span>
                          <span className="text-muted-foreground ml-2">({pc.projectRole.replace(/_/g, ' ')})</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="text-[10px]">{pc.status}</Badge>
                          <span className="font-mono font-semibold">{Math.round(pc.project.progress || 0)}%</span>
                        </div>
                      </div>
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
        onTaskCreated={() => loadClients()}
      />

      {activeWorkspaceId && (
        <AddPersonModal
          isOpen={inviteClientModalOpen}
          onClose={() => setInviteClientModalOpen(false)}
          workspaceId={activeWorkspaceId}
          clients={clients}
          defaultInvitationType="EXTERNAL_CLIENT"
          onInvited={() => loadClients()}
        />
      )}
    </div>
  );
}
