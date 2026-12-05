'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Archive,
  Download,
  LayoutGrid,
  List,
  Search,
  Table2,
  Upload,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  hrmsApi,
  type HrmsEmployee,
  type HrmsOrgStructure,
  type HrmsSubscriptionState,
} from '@/lib/api/hrms.api';
import {
  EMPLOYMENT_TYPE_LABELS,
  EmployeeCodeTag,
  EmployeeStatusBadge,
  HrmsAccessBanner,
  HrmsPageHeader,
} from '@/components/hrms/HrmsShell';
import { cn } from '@/lib/utils';

type ViewMode = 'table' | 'grid' | 'list';

export default function HrmsDirectoryPage() {
  const searchParams = useSearchParams();
  const { activeWorkspaceId, hasPermission } = useWorkspace();

  const [subState, setSubState] = useState<HrmsSubscriptionState | null>(null);
  const [structure, setStructure] = useState<HrmsOrgStructure | null>(null);
  const [employees, setEmployees] = useState<HrmsEmployee[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState(searchParams?.get('status') || 'ALL');
  const [employmentType, setEmploymentType] = useState('ALL');
  const [departmentId, setDepartmentId] = useState('ALL');
  const [branchId, setBranchId] = useState('ALL');
  const [categoryId, setCategoryId] = useState('ALL');
  const [hasLoginAccount, setHasLoginAccount] = useState('ALL');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [sortBy, setSortBy] = useState('employeeCode');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Selection & bulk
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkDept, setBulkDept] = useState('');
  const [bulkBranch, setBulkBranch] = useState('');
  const [bulkStatus, setBulkStatus] = useState('');

  // Modals
  const [showAdd, setShowAdd] = useState(searchParams?.get('add') === '1');
  const [showImport, setShowImport] = useState(false);
  const [unlinked, setUnlinked] = useState<any[]>([]);
  const [formBusy, setFormBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [form, setForm] = useState({
    userId: '',
    fullName: '',
    employeeCode: '',
    workEmail: '',
    phoneNumber: '',
    employmentType: 'FULL_TIME',
    status: 'ACTIVE',
    departmentId: '',
    branchId: '',
    legalEntityId: '',
    designationId: '',
    designation: '',
    jobGradeId: '',
    teamId: '',
    categoryId: '',
    primaryManagerEmployeeId: '',
    joiningDate: new Date().toISOString().slice(0, 10),
    tags: '',
  });

  // Bulk import state
  const [csvText, setCsvText] = useState('fullName,workEmail,phoneNumber,designation,employmentType,status\n');
  const [importPreview, setImportPreview] = useState<any | null>(null);

  const canWrite = subState?.access === 'FULL';
  const canCreate = canWrite && hasPermission('hrms.employees.create');
  const canBulk = canWrite && hasPermission('hrms.employees.bulk');

  const loadDirectory = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const st = await hrmsApi.getStatus(activeWorkspaceId);
      setSubState(st);
      if (st.isPersonal || !st.available || st.access === 'BLOCKED') {
        setEmployees([]);
        return;
      }
      const [dir, org] = await Promise.all([
        hrmsApi.listEmployees(activeWorkspaceId, {
          search: search.trim() || undefined,
          status,
          employmentType,
          departmentId,
          branchId,
          categoryId,
          hasLoginAccount,
          includeArchived: includeArchived ? 'true' : undefined,
          sortBy,
          sortDir,
          page,
          pageSize: 25,
        }),
        hrmsApi.getStructure(activeWorkspaceId).catch(() => null),
      ]);
      setEmployees(dir.items);
      setTotal(dir.total);
      setTotalPages(dir.totalPages);
      if (org) setStructure(org);
    } catch (e: any) {
      setError(e?.message || 'Unable to load People Directory');
    } finally {
      setLoading(false);
    }
  }, [
    activeWorkspaceId,
    search,
    status,
    employmentType,
    departmentId,
    branchId,
    categoryId,
    hasLoginAccount,
    includeArchived,
    sortBy,
    sortDir,
    page,
  ]);

  useEffect(() => {
    const t = setTimeout(() => void loadDirectory(), 150);
    return () => clearTimeout(t);
  }, [loadDirectory]);

  useEffect(() => {
    if (showAdd && activeWorkspaceId && canCreate) {
      hrmsApi
        .listUnlinkedMembers(activeWorkspaceId)
        .then(setUnlinked)
        .catch(() => setUnlinked([]));
    }
  }, [showAdd, activeWorkspaceId, canCreate]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === employees.length) setSelectedIds([]);
    else setSelectedIds(employees.map((e) => e.id));
  };

  const toggleSort = (col: string) => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('asc');
    }
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    setFormBusy(true);
    setFormErr(null);
    try {
      await hrmsApi.createEmployee(activeWorkspaceId, {
        userId: form.userId || undefined,
        fullName: form.fullName.trim(),
        employeeCode: form.employeeCode.trim() || undefined,
        workEmail: form.workEmail.trim() || undefined,
        phoneNumber: form.phoneNumber.trim() || undefined,
        employmentType: form.employmentType,
        status: form.status,
        departmentId: form.departmentId || undefined,
        branchId: form.branchId || undefined,
        legalEntityId: form.legalEntityId || undefined,
        designationId: form.designationId || undefined,
        designation: form.designation.trim() || undefined,
        jobGradeId: form.jobGradeId || undefined,
        teamId: form.teamId || undefined,
        categoryId: form.categoryId || undefined,
        primaryManagerEmployeeId: form.primaryManagerEmployeeId || undefined,
        joiningDate: form.joiningDate || undefined,
        tags: form.tags
          ? form.tags
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
          : [],
      });
      setShowAdd(false);
      setForm({
        userId: '',
        fullName: '',
        employeeCode: '',
        workEmail: '',
        phoneNumber: '',
        employmentType: 'FULL_TIME',
        status: 'ACTIVE',
        departmentId: '',
        branchId: '',
        legalEntityId: '',
        designationId: '',
        designation: '',
        jobGradeId: '',
        teamId: '',
        categoryId: '',
        primaryManagerEmployeeId: '',
        joiningDate: new Date().toISOString().slice(0, 10),
        tags: '',
      });
      void loadDirectory();
    } catch (err: any) {
      setFormErr(err?.message || 'Unable to create employee');
    } finally {
      setFormBusy(false);
    }
  };

  const handleBulkRun = async (action: 'UPDATE' | 'TRANSFER' | 'ARCHIVE') => {
    if (!activeWorkspaceId || !selectedIds.length) return;
    setBulkBusy(true);
    setError(null);
    try {
      await hrmsApi.bulkAction(activeWorkspaceId, {
        employeeIds: selectedIds,
        action,
        ...(bulkDept ? { departmentId: bulkDept } : {}),
        ...(bulkBranch ? { branchId: bulkBranch } : {}),
        ...(bulkStatus ? { status: bulkStatus } : {}),
      });
      setSelectedIds([]);
      setBulkDept('');
      setBulkBranch('');
      setBulkStatus('');
      void loadDirectory();
    } catch (e: any) {
      setError(e?.message || 'Bulk operation failed');
    } finally {
      setBulkBusy(false);
    }
  };

  const parseCsvRows = (raw: string) => {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return [];
    const headers = lines[0].split(',').map((h) => h.trim());
    return lines.slice(1).map((line) => {
      const vals = line.split(',').map((v) => v.trim());
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => {
        if (vals[i]) obj[h] = vals[i];
      });
      return obj;
    });
  };

  const handleBulkImport = async (dryRun: boolean) => {
    if (!activeWorkspaceId) return;
    const rows = parseCsvRows(csvText);
    if (!rows.length) {
      setFormErr('Add at least one CSV data row below the header.');
      return;
    }
    setFormBusy(true);
    setFormErr(null);
    try {
      const res = await hrmsApi.bulkImport(activeWorkspaceId, { dryRun, rows });
      setImportPreview(res);
      if (!dryRun) {
        void loadDirectory();
      }
    } catch (e: any) {
      setFormErr(e?.message || 'Bulk import failed');
    } finally {
      setFormBusy(false);
    }
  };

  const allSelected = useMemo(
    () => employees.length > 0 && selectedIds.length === employees.length,
    [employees.length, selectedIds.length],
  );

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-6">
      <HrmsPageHeader
        title="People directory"
        subtitle={`${total} employee ${total === 1 ? 'record' : 'records'} across your organization`}
        actions={
          <>
            {hasPermission('hrms.employees.bulk') && subState?.available && subState.access !== 'BLOCKED' && (
              <button
                type="button"
                onClick={() => activeWorkspaceId && void hrmsApi.exportCsv(activeWorkspaceId, { status, departmentId, branchId, search })}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground transition-colors hover:bg-surface-hover"
              >
                <Download className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                <span>Export CSV</span>
              </button>
            )}
            {canBulk && (
              <button
                type="button"
                onClick={() => {
                  setImportPreview(null);
                  setFormErr(null);
                  setShowImport(true);
                }}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground transition-colors hover:bg-surface-hover"
              >
                <Upload className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                <span>Bulk import</span>
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={() => {
                  setFormErr(null);
                  setShowAdd(true);
                }}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
              >
                <UserPlus className="h-4 w-4" strokeWidth={1.5} />
                <span>Add employee</span>
              </button>
            )}
          </>
        }
      />

      <HrmsAccessBanner state={subState} />

      {subState?.available && subState.access !== 'BLOCKED' && (
        <>
          {/* Filter & View Bar */}
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="relative flex-1 max-w-md">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setPage(1);
                    setSearch(e.target.value);
                  }}
                  placeholder="Search by name, employee ID, email, or designation"
                  className="h-9 w-full rounded-lg border border-input-border bg-input pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter by status"
                  value={status}
                  onChange={(e) => {
                    setPage(1);
                    setStatus(e.target.value);
                  }}
                  className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground"
                >
                  <option value="ALL">All statuses</option>
                  <option value="ACTIVE">Active</option>
                  <option value="PROBATION">Probation</option>
                  <option value="INTERNSHIP">Internship</option>
                  <option value="CONTRACTUAL">Contractual</option>
                  <option value="ON_LEAVE">On leave</option>
                  <option value="SUSPENDED">Suspended</option>
                  <option value="RESIGNED">Resigned</option>
                  <option value="TERMINATED">Terminated</option>
                </select>

                <select
                  aria-label="Filter by department"
                  value={departmentId}
                  onChange={(e) => {
                    setPage(1);
                    setDepartmentId(e.target.value);
                  }}
                  className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground"
                >
                  <option value="ALL">All departments</option>
                  {(structure?.departments || []).map((d: any) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>

                <select
                  aria-label="Filter by branch"
                  value={branchId}
                  onChange={(e) => {
                    setPage(1);
                    setBranchId(e.target.value);
                  }}
                  className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground"
                >
                  <option value="ALL">All branches</option>
                  {(structure?.branches || []).map((b: any) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>

                <select
                  aria-label="Filter by login account"
                  value={hasLoginAccount}
                  onChange={(e) => {
                    setPage(1);
                    setHasLoginAccount(e.target.value);
                  }}
                  className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground"
                >
                  <option value="ALL">All accounts</option>
                  <option value="true">Linked login</option>
                  <option value="false">No login account</option>
                </select>

                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={includeArchived}
                    onChange={(e) => setIncludeArchived(e.target.checked)}
                    className="rounded border-border"
                  />
                  <span>Archived</span>
                </label>

                <div className="inline-flex rounded-lg border border-border bg-muted/60 p-0.5" role="group" aria-label="Directory view mode">
                  {([
                    { id: 'table', label: 'Table', Icon: Table2 },
                    { id: 'grid', label: 'Grid', Icon: LayoutGrid },
                    { id: 'list', label: 'List', Icon: List },
                  ] as const).map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setViewMode(id)}
                      aria-pressed={viewMode === id}
                      title={label}
                      className={cn(
                        'inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors',
                        viewMode === id
                          ? 'bg-surface text-foreground shadow-card'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span className="hidden sm:inline">{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Bulk Action Bar */}
          {selectedIds.length > 0 && canBulk && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-xs">
              <span className="font-medium text-foreground tabular-nums">
                {selectedIds.length} {selectedIds.length === 1 ? 'employee' : 'employees'} selected
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={bulkDept}
                  onChange={(e) => setBulkDept(e.target.value)}
                  className="h-8 rounded-md border border-input-border bg-surface px-2 text-xs"
                >
                  <option value="">Transfer department...</option>
                  {(structure?.departments || []).map((d: any) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
                <select
                  value={bulkBranch}
                  onChange={(e) => setBulkBranch(e.target.value)}
                  className="h-8 rounded-md border border-input-border bg-surface px-2 text-xs"
                >
                  <option value="">Transfer branch...</option>
                  {(structure?.branches || []).map((b: any) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
                <select
                  value={bulkStatus}
                  onChange={(e) => setBulkStatus(e.target.value)}
                  className="h-8 rounded-md border border-input-border bg-surface px-2 text-xs"
                >
                  <option value="">Set status...</option>
                  <option value="ACTIVE">Active</option>
                  <option value="PROBATION">Probation</option>
                  <option value="SUSPENDED">Suspended</option>
                </select>
                <button
                  type="button"
                  disabled={bulkBusy || (!bulkDept && !bulkBranch && !bulkStatus)}
                  onClick={() => void handleBulkRun(bulkDept || bulkBranch ? 'TRANSFER' : 'UPDATE')}
                  className="h-8 rounded-md bg-primary px-3 font-medium text-primary-foreground disabled:opacity-50"
                >
                  Apply
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => void handleBulkRun('ARCHIVE')}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-destructive/40 bg-surface px-3 font-medium text-destructive hover:bg-destructive/5"
                >
                  <Archive className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Archive</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="h-8 px-2 text-muted-foreground hover:text-foreground"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-destructive/30 bg-surface px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}

          {loading ? (
            <div className="space-y-2 rounded-xl border border-border bg-surface p-5">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-11 rounded-lg bg-muted/60" />
              ))}
            </div>
          ) : employees.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-surface p-12 text-center">
              <p className="text-sm font-medium text-foreground">No matching employees</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Adjust your filters or add an employee record to populate the directory.
              </p>
            </div>
          ) : viewMode === 'table' ? (
            <div
              tabIndex={0}
              role="region"
              aria-label="Employee directory table"
              className="overflow-x-auto rounded-xl border border-border bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <table className="w-full min-w-[920px] border-collapse text-left text-sm">
                <thead className="sticky top-0 z-10 border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                  <tr>
                    {canBulk && (
                      <th scope="col" className="w-10 px-4 py-3">
                        <input
                          type="checkbox"
                          aria-label="Select all employees"
                          checked={allSelected}
                          onChange={toggleSelectAll}
                        />
                      </th>
                    )}
                    <th scope="col" className="px-4 py-3">
                      <button type="button" onClick={() => toggleSort('employeeCode')} className="hover:text-foreground">
                        Employee ID {sortBy === 'employeeCode' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    <th scope="col" className="px-4 py-3">
                      <button type="button" onClick={() => toggleSort('fullName')} className="hover:text-foreground">
                        Employee {sortBy === 'fullName' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    <th scope="col" className="px-4 py-3">Department & branch</th>
                    <th scope="col" className="px-4 py-3">Reporting manager</th>
                    <th scope="col" className="px-4 py-3">Type</th>
                    <th scope="col" className="px-4 py-3">
                      <button type="button" onClick={() => toggleSort('status')} className="hover:text-foreground">
                        Status {sortBy === 'status' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    <th scope="col" className="px-4 py-3">Account</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {employees.map((emp) => {
                    const selected = selectedIds.includes(emp.id);
                    return (
                      <tr
                        key={emp.id}
                        className={cn(
                          'transition-colors hover:bg-surface-hover',
                          selected && 'bg-primary/5',
                        )}
                      >
                        {canBulk && (
                          <td className="px-4 py-3">
                            <input
                              type="checkbox"
                              aria-label={`Select ${emp.fullName}`}
                              checked={selected}
                              onChange={() => toggleSelect(emp.id)}
                            />
                          </td>
                        )}
                        <td className="px-4 py-3 whitespace-nowrap">
                          <EmployeeCodeTag code={emp.employeeCode} />
                        </td>
                        <th scope="row" className="px-4 py-3 font-normal">
                          <Link href={`/hrms/employees/${emp.id}`} className="group block">
                            <p className="font-medium text-foreground group-hover:text-primary-ink">
                              {emp.fullName}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {emp.designation || emp.designationRef?.name || 'No designation'}
                              {emp.workEmail || emp.email ? ` · ${emp.workEmail || emp.email}` : ''}
                            </p>
                          </Link>
                        </th>
                        <td className="px-4 py-3 text-xs">
                          <p className="text-foreground">{emp.department?.name || '—'}</p>
                          <p className="text-muted-foreground">{emp.branch?.name || emp.legalEntity?.name || 'No branch'}</p>
                        </td>
                        <td className="px-4 py-3 text-xs text-foreground">
                          {emp.primaryManagerEmployee ? (
                            <Link href={`/hrms/employees/${emp.primaryManagerEmployee.id}`} className="hover:underline">
                              {emp.primaryManagerEmployee.fullName}
                            </Link>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {EMPLOYMENT_TYPE_LABELS[emp.employmentType] || emp.employmentType}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <EmployeeStatusBadge status={emp.status} />
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-xs">
                          {emp.hasLoginAccount ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                              <UserCheck className="h-3.5 w-3.5" strokeWidth={1.5} />
                              <span>Linked</span>
                            </span>
                          ) : (
                            <span className="text-muted-foreground">Record only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {employees.map((emp) => (
                <Link
                  key={emp.id}
                  href={`/hrms/employees/${emp.id}`}
                  className="group rounded-xl border border-border bg-surface p-5 transition-colors hover:border-border-strong hover:bg-surface-hover/50"
                >
                  <div className="flex items-start justify-between gap-2">
                    <EmployeeCodeTag code={emp.employeeCode} />
                    <EmployeeStatusBadge status={emp.status} />
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-foreground group-hover:text-primary-ink">
                    {emp.fullName}
                  </h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {emp.designation || emp.designationRef?.name || 'No designation'}
                  </p>
                  <div className="mt-4 grid grid-cols-2 gap-2 border-t border-border pt-3 text-xs">
                    <div>
                      <p className="text-muted-foreground">Department</p>
                      <p className="truncate font-medium text-foreground">{emp.department?.name || '—'}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Branch</p>
                      <p className="truncate font-medium text-foreground">{emp.branch?.name || '—'}</p>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
              {employees.map((emp) => (
                <li key={emp.id}>
                  <Link
                    href={`/hrms/employees/${emp.id}`}
                    className="flex flex-col gap-2 px-5 py-3.5 transition-colors hover:bg-surface-hover sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <EmployeeCodeTag code={emp.employeeCode} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">{emp.fullName}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {emp.designation || 'No designation'} · {emp.department?.name || 'Unassigned'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-4 text-xs">
                      <span className="text-muted-foreground">{EMPLOYMENT_TYPE_LABELS[emp.employmentType] || emp.employmentType}</span>
                      <EmployeeStatusBadge status={emp.status} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="tabular-nums">
                Page {page} of {totalPages} ({total} total)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-8 rounded-lg border border-border bg-surface px-3 text-foreground disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="h-8 rounded-lg border border-border bg-surface px-3 text-foreground disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Add Employee Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Add employee">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-surface p-6 shadow-popover">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h2 className="text-base font-semibold text-foreground">Add employee record</h2>
                <p className="text-xs text-muted-foreground">
                  Create a standalone HR record or link an existing workspace member without duplication
                </p>
              </div>
              <button type="button" onClick={() => setShowAdd(false)} className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateEmployee} className="mt-4 space-y-4">
              {formErr && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">{formErr}</p>}

              <div>
                <label className="block text-xs font-medium text-foreground">Link existing workspace member (optional)</label>
                <select
                  value={form.userId}
                  onChange={(e) => {
                    const uid = e.target.value;
                    const match = unlinked.find((m) => m.userId === uid);
                    setForm((f) => ({
                      ...f,
                      userId: uid,
                      fullName: match && !f.fullName ? match.displayName : f.fullName,
                      workEmail: match?.email && !f.workEmail ? match.email : f.workEmail,
                      phoneNumber: match?.phoneNumber && !f.phoneNumber ? match.phoneNumber : f.phoneNumber,
                    }));
                  }}
                  className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                >
                  <option value="">No login account (HR record only)</option>
                  {unlinked.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.displayName} {m.email ? `(${m.email})` : m.phoneNumber ? `(${m.phoneNumber})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-foreground">Full name *</label>
                  <input
                    required
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground">Employee ID (auto if blank)</label>
                  <input
                    value={form.employeeCode}
                    onChange={(e) => setForm({ ...form, employeeCode: e.target.value })}
                    placeholder="EMP-0001"
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground">Work email</label>
                  <input
                    type="email"
                    value={form.workEmail}
                    onChange={(e) => setForm({ ...form, workEmail: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground">Phone</label>
                  <input
                    value={form.phoneNumber}
                    onChange={(e) => setForm({ ...form, phoneNumber: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground">Employment type</label>
                  <select
                    value={form.employmentType}
                    onChange={(e) => setForm({ ...form, employmentType: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  >
                    <option value="FULL_TIME">Full-time</option>
                    <option value="PART_TIME">Part-time</option>
                    <option value="CONTRACTUAL">Contractual</option>
                    <option value="INTERNSHIP">Internship</option>
                    <option value="FREELANCE">Freelance</option>
                    <option value="CONSULTANT">Consultant</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground">Status</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="PROBATION">Probation</option>
                    <option value="INTERNSHIP">Internship</option>
                    <option value="CONTRACTUAL">Contractual</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground">Department</label>
                  <select
                    value={form.departmentId}
                    onChange={(e) => setForm({ ...form, departmentId: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  >
                    <option value="">None</option>
                    {(structure?.departments || []).map((d: any) => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground">Branch</label>
                  <select
                    value={form.branchId}
                    onChange={(e) => setForm({ ...form, branchId: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  >
                    <option value="">None</option>
                    {(structure?.branches || []).map((b: any) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground">Designation</label>
                  <input
                    value={form.designation}
                    onChange={(e) => setForm({ ...form, designation: e.target.value })}
                    placeholder="e.g. Senior Engineer"
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground">Reporting manager</label>
                  <select
                    value={form.primaryManagerEmployeeId}
                    onChange={(e) => setForm({ ...form, primaryManagerEmployeeId: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  >
                    <option value="">None</option>
                    {employees.map((m) => (
                      <option key={m.id} value={m.id}>{m.fullName} ({m.employeeCode})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground">Joining date</label>
                  <input
                    type="date"
                    value={form.joiningDate}
                    onChange={(e) => setForm({ ...form, joiningDate: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground">Tags (comma-separated)</label>
                  <input
                    value={form.tags}
                    onChange={(e) => setForm({ ...form, tags: e.target.value })}
                    placeholder="engineering, remote"
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="h-9 rounded-lg border border-border px-4 text-sm text-foreground hover:bg-surface-hover"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formBusy}
                  className="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
                >
                  {formBusy ? 'Saving...' : 'Create employee'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Import Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Bulk import employees">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-surface p-6 shadow-popover">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h2 className="text-base font-semibold text-foreground">Bulk import employees</h2>
                <p className="text-xs text-muted-foreground">
                  Paste CSV rows below. Run a dry-run check first to verify duplicates and seat limits.
                </p>
              </div>
              <button type="button" onClick={() => setShowImport(false)} className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-4">
              {formErr && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">{formErr}</p>}
              <textarea
                rows={7}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                className="w-full rounded-lg border border-input-border bg-input p-3 font-mono text-xs text-foreground"
              />
              {importPreview && (
                <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs space-y-1">
                  <p className="font-medium text-foreground">
                    {importPreview.dryRun ? 'Dry-run validation' : 'Import complete'}:{' '}
                    {importPreview.dryRun
                      ? `${importPreview.validCount} valid, ${importPreview.invalidCount} invalid`
                      : `${importPreview.createdCount} created, ${importPreview.failedCount} failed`}
                  </p>
                  {importPreview.exceedsSeats && (
                    <p className="text-destructive">
                      Import exceeds available HRMS seats ({importPreview.seatsUsed}/{importPreview.seatLimit}).
                    </p>
                  )}
                </div>
              )}
              <div className="flex justify-end gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => setShowImport(false)}
                  className="h-9 rounded-lg border border-border px-4 text-sm"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={formBusy}
                  onClick={() => void handleBulkImport(true)}
                  className="h-9 rounded-lg border border-border bg-surface px-4 text-sm font-medium hover:bg-surface-hover"
                >
                  Validate (dry run)
                </button>
                <button
                  type="button"
                  disabled={formBusy}
                  onClick={() => void handleBulkImport(false)}
                  className="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
                >
                  Import rows
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
