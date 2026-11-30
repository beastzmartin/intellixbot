'use client';

import React, { useState } from 'react';
import { X, AlertTriangle, Check, Loader2, Sparkles } from 'lucide-react';
import { Department, DepartmentRole } from '@/types/department';
import type { WorkspaceMember } from '@/lib/api/workspaces.api';

const ICON_OPTIONS = [
  'building-2',
  'users',
  'briefcase',
  'code',
  'sparkles',
  'cpu',
  'megaphone',
  'shield',
  'heart-pulse',
  'boxes',
];

const COLOR_OPTIONS = [
  '#4f46e5', // Indigo
  '#2563eb', // Blue
  '#0891b2', // Cyan
  '#059669', // Emerald
  '#d97706', // Amber
  '#dc2626', // Red
  '#7c3aed', // Purple
  '#db2777', // Pink
  '#475569', // Slate
];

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
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [parentDepartmentId, setParentDepartmentId] = useState('');
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
      <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto border border-slate-200">
        <div className="flex items-center justify-between p-6 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Create New Department</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Organize members, hierarchy, and responsibilities.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center space-x-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Department Name <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder="e.g. Engineering, Marketing, Product"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-hidden focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Department Code
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="e.g. ENG"
                maxLength={10}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm uppercase font-mono focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as any)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
              >
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              placeholder="What is this department responsible for?"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {/* Color & Icon Picker */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Color Tag</label>
            <div className="flex items-center space-x-2">
              {COLOR_OPTIONS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className="w-7 h-7 rounded-full flex items-center justify-center transition-transform hover:scale-110 relative"
                  style={{ backgroundColor: c }}
                >
                  {color === c && <Check className="w-4 h-4 text-white" />}
                </button>
              ))}
            </div>
          </div>

          {/* Department Head */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Department Head / Manager
            </label>
            <select
              value={managerId}
              onChange={(e) => setManagerId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
            >
              <option value="">Select Department Manager...</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.user?.displayName || m.user?.phoneNumber || m.userId}
                  {m.user?.email ? ` (${m.user.email})` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Parent Department */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Parent Department (Optional)
            </label>
            <select
              value={parentDepartmentId}
              onChange={(e) => setParentDepartmentId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
            >
              <option value="">None (Top-Level Department)</option>
              {existingDepartments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} [{d.code}]
                </option>
              ))}
            </select>
          </div>

          {/* Modal Actions */}
          <div className="flex items-center justify-end space-x-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-4 py-2 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold shadow-xs flex items-center space-x-2 transition-colors disabled:opacity-50"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              <span>Create department</span>
            </button>
          </div>
        </form>
      </div>
    </div>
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

  if (!isOpen || !department) return null;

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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
      <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto border border-slate-200">
        <div className="flex items-center justify-between p-6 border-b border-slate-100">
          <h2 className="text-lg font-bold text-slate-900">Edit Department</h2>
          <button onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:text-slate-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Department Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Code</label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm uppercase font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as any)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
              >
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
                <option value="ARCHIVED">Archived</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
            />
          </div>

          <div className="flex items-center justify-end space-x-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-slate-200 rounded-lg text-sm text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold"
            >
              {loading ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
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

  if (!isOpen || !department) return null;

  const handleDelete = async () => {
    try {
      setLoading(true);
      await onConfirm(department.id);
      onClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
      <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 border border-slate-200 text-center">
        <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto mb-4">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <h3 className="text-lg font-bold text-slate-900">Delete Department</h3>
        <p className="text-sm text-slate-500 mt-2">
          Are you sure you want to delete <span className="font-semibold text-slate-900">{department.name}</span>?
        </p>
        <p className="text-xs text-slate-400 mt-1">
          Historical tasks, comments, and employee records will remain safe and intact.
        </p>

        <div className="flex items-center justify-center space-x-3 mt-6">
          <button
            onClick={onClose}
            disabled={loading}
            className="px-4 py-2 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            onClick={handleDelete}
            disabled={loading}
            className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-sm font-semibold flex items-center space-x-2"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            <span>Delete Department</span>
          </button>
        </div>
      </div>
    </div>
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

  if (!isOpen || !department) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setLoading(true);
      await onSave(department.id, managerId || null);
      onClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
      <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6 border border-slate-200">
        <h3 className="text-lg font-bold text-slate-900 mb-1">Change Department Head</h3>
        <p className="text-xs text-slate-500 mb-4">
          Select the employee who will lead {department.name}.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <select
            value={managerId}
            onChange={(e) => setManagerId(e.target.value)}
            className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500"
          >
            <option value="">No Department Head</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.user?.displayName || m.user?.phoneNumber || m.userId}
                {m.user?.email ? ` (${m.user.email})` : ''}
              </option>
            ))}
          </select>

          <div className="flex items-center justify-end space-x-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-slate-200 rounded-lg text-sm text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold"
            >
              {loading ? 'Saving...' : 'Update Head'}
            </button>
          </div>
        </form>
      </div>
    </div>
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

  if (!isOpen || !department) return null;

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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
      <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6 border border-slate-200">
        <h3 className="text-lg font-bold text-slate-900 mb-1">Add Member to Department</h3>
        <p className="text-xs text-slate-500 mb-4">
          Assign an employee to {department.name}.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Select Employee</label>
            <select
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500"
              required
            >
              <option value="">Select Employee...</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.user?.displayName || m.user?.phoneNumber || m.userId}
                  {m.user?.email ? ` (${m.user.email})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Department Role</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as any)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500"
            >
              <option value="MEMBER">Member</option>
              <option value="MANAGER">Manager</option>
              <option value="HEAD">Head</option>
            </select>
          </div>

          <div className="flex items-center justify-end space-x-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-slate-200 rounded-lg text-sm text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold"
            >
              {loading ? 'Adding...' : 'Add Member'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
