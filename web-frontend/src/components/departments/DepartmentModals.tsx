'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { Department, DepartmentRole } from '@/types/department';
import type { WorkspaceMember } from '@/lib/api/workspaces.api';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';

const COLOR_OPTIONS = [
  '#4f46e5',
  '#2563eb',
  '#0891b2',
  '#059669',
  '#d97706',
  '#dc2626',
  '#7c3aed',
  '#db2777',
  '#475569',
];

const SELECT_CLS =
  'w-full h-9 px-3 text-[13px] bg-input text-foreground border border-input-border rounded-lg transition-[color,border-color] duration-150 ease-unslop focus:outline-none focus:ring-2 focus:ring-ring focus:border-primary';

const TEXTAREA_CLS =
  'w-full px-3 py-2 text-[13px] bg-input text-foreground border border-input-border rounded-lg transition-[color,border-color] duration-150 ease-unslop placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-primary';

export function CreateDepartmentModal({
  isOpen,
  onClose,
  onCreate,
  existingDepartments = [],
  members = [],
}: {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (payload: any) => Promise<void>;
  existingDepartments?: Department[];
  members?: WorkspaceMember[];
}) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState('building-2');
  const [color, setColor] = useState('#4f46e5');
  const [managerId, setManagerId] = useState('');
  const [selectedMembers] = useState<string[]>([]);
  const [parentDepartmentId, setParentDepartmentId] = useState('');
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setName('');
      setCode('');
      setDescription('');
      setIcon('building-2');
      setColor('#4f46e5');
      setManagerId('');
      setParentDepartmentId('');
      setStatus('ACTIVE');
      setError(null);
    }
  }, [isOpen]);

  const handleNameChange = (val: string) => {
    setName(val);
    if (!code || code === name.substring(0, 4).toUpperCase()) {
      setCode(val.replace(/[^a-zA-Z]/g, '').substring(0, 4).toUpperCase());
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Department name is required');
      return;
    }

    try {
      setLoading(true);
      setError(null);
      await onCreate({
        name: name.trim(),
        code: code.trim() || undefined,
        description: description.trim() || undefined,
        icon,
        color,
        managerId: managerId || undefined,
        memberIds: selectedMembers.length > 0 ? selectedMembers : undefined,
        parentDepartmentId: parentDepartmentId || undefined,
        status,
      });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to create department');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      title="Create department"
      description="Organize members, reporting hierarchy, and team responsibilities."
      className="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <Input
          id="dept-create-name"
          label="Department name *"
          value={name}
          onChange={(e) => handleNameChange(e.target.value)}
          placeholder="e.g. Engineering, Marketing, Product"
          required
          autoFocus
        />

        <div className="grid grid-cols-2 gap-3">
          <Input
            id="dept-create-code"
            label="Department code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="e.g. ENG"
            maxLength={10}
            className="font-mono uppercase tabular-nums"
          />
          <div className="space-y-1.5">
            <label htmlFor="dept-create-status" className="block text-xs font-medium text-foreground">
              Status
            </label>
            <select
              id="dept-create-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as 'ACTIVE' | 'INACTIVE')}
              className={SELECT_CLS}
            >
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="dept-create-description" className="block text-xs font-medium text-foreground">
            Description
          </label>
          <textarea
            id="dept-create-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            placeholder="What is this department responsible for?"
            className={TEXTAREA_CLS}
          />
        </div>

        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-foreground">Color marker</span>
          <div className="flex flex-wrap items-center gap-2">
            {COLOR_OPTIONS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                aria-label={`Select color ${c}`}
                aria-pressed={color === c}
                className="flex h-7 w-7 items-center justify-center rounded-full border border-border-strong transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                style={{ backgroundColor: c }}
              >
                {color === c && <Check className="h-3.5 w-3.5 text-white" aria-hidden="true" />}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="dept-create-manager" className="block text-xs font-medium text-foreground">
            Department head
          </label>
          <select
            id="dept-create-manager"
            value={managerId}
            onChange={(e) => setManagerId(e.target.value)}
            className={SELECT_CLS}
          >
            <option value="">Select department head...</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.user?.displayName || m.user?.phoneNumber || m.userId}
                {m.user?.email ? ` (${m.user.email})` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="dept-create-parent" className="block text-xs font-medium text-foreground">
            Parent department
          </label>
          <select
            id="dept-create-parent"
            value={parentDepartmentId}
            onChange={(e) => setParentDepartmentId(e.target.value)}
            className={SELECT_CLS}
          >
            <option value="">None (top-level department)</option>
            {existingDepartments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} [{d.code}]
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button type="submit" loading={loading}>
            Create department
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function EditDepartmentModal({
  isOpen,
  onClose,
  department,
  onUpdate,
  existingDepartments = [],
}: {
  isOpen: boolean;
  onClose: () => void;
  department: Department | null;
  onUpdate: (id: string, payload: any) => Promise<void>;
  existingDepartments?: Department[];
}) {
  const [name, setName] = useState(department?.name || '');
  const [code, setCode] = useState(department?.code || '');
  const [description, setDescription] = useState(department?.description || '');
  const [color, setColor] = useState(department?.color || '#4f46e5');
  const [parentDepartmentId, setParentDepartmentId] = useState(department?.parentDepartmentId || '');
  const [status, setStatus] = useState<any>(department?.status || 'ACTIVE');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && department) {
      setName(department.name || '');
      setCode(department.code || '');
      setDescription(department.description || '');
      setColor(department.color || '#4f46e5');
      setParentDepartmentId(department.parentDepartmentId || '');
      setStatus(department.status || 'ACTIVE');
      setError(null);
    }
  }, [isOpen, department]);

  if (!department) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setLoading(true);
      setError(null);
      await onUpdate(department.id, {
        name: name.trim(),
        code: code.trim() || undefined,
        description: description.trim() || undefined,
        color,
        parentDepartmentId: parentDepartmentId || null,
        status,
      });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to update department');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      title="Edit department"
      description="Update department metadata, color marker, or hierarchy."
      className="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <Input
          id="dept-edit-name"
          label="Department name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />

        <div className="grid grid-cols-2 gap-3">
          <Input
            id="dept-edit-code"
            label="Code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            className="font-mono uppercase tabular-nums"
          />
          <div className="space-y-1.5">
            <label htmlFor="dept-edit-status" className="block text-xs font-medium text-foreground">
              Status
            </label>
            <select
              id="dept-edit-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as any)}
              className={SELECT_CLS}
            >
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="dept-edit-parent" className="block text-xs font-medium text-foreground">
            Parent department
          </label>
          <select
            id="dept-edit-parent"
            value={parentDepartmentId}
            onChange={(e) => setParentDepartmentId(e.target.value)}
            className={SELECT_CLS}
          >
            <option value="">None (top-level department)</option>
            {existingDepartments
              .filter((d) => d.id !== department.id)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} [{d.code}]
                </option>
              ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-foreground">Color marker</span>
          <div className="flex flex-wrap items-center gap-2">
            {COLOR_OPTIONS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                aria-label={`Select color ${c}`}
                aria-pressed={color === c}
                className="flex h-7 w-7 items-center justify-center rounded-full border border-border-strong transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                style={{ backgroundColor: c }}
              >
                {color === c && <Check className="h-3.5 w-3.5 text-white" aria-hidden="true" />}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="dept-edit-description" className="block text-xs font-medium text-foreground">
            Description
          </label>
          <textarea
            id="dept-edit-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            className={TEXTAREA_CLS}
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button type="submit" loading={loading}>
            Save changes
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function DeleteDepartmentModal({
  isOpen,
  onClose,
  department,
  onConfirm,
}: {
  isOpen: boolean;
  onClose: () => void;
  department: Department | null;
  onConfirm: (id: string) => Promise<void>;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) setError(null);
  }, [isOpen, department]);

  if (!department) return null;

  const handleDelete = async () => {
    try {
      setLoading(true);
      setError(null);
      await onConfirm(department.id);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete department');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      title="Delete department"
      description="Remove this organizational grouping while preserving historical task records."
      className="max-w-md"
    >
      <div className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-start gap-3 rounded-lg border border-border bg-muted/50 p-3.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-destructive/25 bg-destructive/10 text-destructive">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="text-[13px] leading-relaxed">
            <p className="text-foreground">
              Delete <span className="font-semibold">{department.name}</span>?
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Historical tasks, comments, and employee records will remain intact.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" onClick={handleDelete} loading={loading}>
            Delete department
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function ChangeManagerModal({
  isOpen,
  onClose,
  department,
  onSave,
  members = [],
}: {
  isOpen: boolean;
  onClose: () => void;
  department: Department | null;
  onSave: (departmentId: string, managerId: string | null) => Promise<void>;
  members?: WorkspaceMember[];
}) {
  const [managerId, setManagerId] = useState(department?.managerId || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && department) {
      setManagerId(department.managerId || '');
      setError(null);
    }
  }, [isOpen, department]);

  if (!department) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setLoading(true);
      setError(null);
      await onSave(department.id, managerId || null);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to update department head');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      title="Change department head"
      description={`Select the workspace member leading ${department.name}.`}
      className="max-w-sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="dept-change-head" className="block text-xs font-medium text-foreground">
            Department head
          </label>
          <select
            id="dept-change-head"
            value={managerId}
            onChange={(e) => setManagerId(e.target.value)}
            className={SELECT_CLS}
          >
            <option value="">No department head</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.user?.displayName || m.user?.phoneNumber || m.userId}
                {m.user?.email ? ` (${m.user.email})` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button type="submit" loading={loading}>
            Update head
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function AddMemberModal({
  isOpen,
  onClose,
  department,
  onAdd,
  members = [],
}: {
  isOpen: boolean;
  onClose: () => void;
  department: Department | null;
  onAdd: (departmentId: string, payload: { userId: string; departmentRole?: string }) => Promise<void>;
  members?: WorkspaceMember[];
}) {
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<DepartmentRole>('MEMBER');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setUserId('');
      setRole('MEMBER');
      setError(null);
    }
  }, [isOpen, department]);

  if (!department) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) {
      setError('Please select an employee');
      return;
    }

    try {
      setLoading(true);
      setError(null);
      await onAdd(department.id, { userId, departmentRole: role });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to add member');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      title="Add member to department"
      description={`Assign a workspace member to ${department.name}.`}
      className="max-w-sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="dept-add-member" className="block text-xs font-medium text-foreground">
            Member
          </label>
          <select
            id="dept-add-member"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            className={SELECT_CLS}
            required
          >
            <option value="">Select member...</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.user?.displayName || m.user?.phoneNumber || m.userId}
                {m.user?.email ? ` (${m.user.email})` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="dept-add-role" className="block text-xs font-medium text-foreground">
            Department role
          </label>
          <select
            id="dept-add-role"
            value={role}
            onChange={(e) => setRole(e.target.value as DepartmentRole)}
            className={SELECT_CLS}
          >
            <option value="MEMBER">Member</option>
            <option value="MANAGER">Manager</option>
            <option value="HEAD">Head</option>
          </select>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button type="submit" loading={loading}>
            Add member
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
