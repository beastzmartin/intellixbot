'use client';

import React, { useState, useEffect } from 'react';
import { SlidersHorizontal, RotateCcw, Play, Save, Plus, Trash2 } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  ReportDatePreset,
  ReportDefinition,
  ReportFilterParams,
  ReportGroupBy,
  ReportType,
} from '@/lib/api/reports.api';

interface ReportBuilderModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialReport?: ReportDefinition | null;
  initialFilters?: ReportFilterParams;
  metadata: {
    employees: Array<{ id: string; displayName: string; roleKey: string }>;
    departments: Array<{ id: string; name: string }>;
    projects: Array<{ id: string; name: string }>;
    statuses: Array<{ id: string; name: string; category: string }>;
    tags: Array<{ id: string; name: string }>;
    customFields: Array<{ id: string; name: string; fieldType: string }>;
  } | null;
  canSaveWorkspace?: boolean;
  onGenerateReport: (config: {
    name: string;
    reportType: ReportType;
    filters: ReportFilterParams;
  }) => Promise<void>;
  onSaveReport: (payload: {
    id?: string;
    name: string;
    description?: string;
    reportType: ReportType;
    category: string;
    visibility: 'PRIVATE' | 'WORKSPACE' | 'SHARED';
    queryConfig: ReportFilterParams;
  }) => Promise<void>;
}

const DATE_PRESETS: Array<{ id: ReportDatePreset; label: string }> = [
  { id: 'TODAY', label: 'Today' },
  { id: 'YESTERDAY', label: 'Yesterday' },
  { id: 'LAST_7_DAYS', label: 'Last 7 Days' },
  { id: 'LAST_14_DAYS', label: 'Last 14 Days' },
  { id: 'LAST_30_DAYS', label: 'Last 30 Days' },
  { id: 'THIS_WEEK', label: 'This Week' },
  { id: 'LAST_WEEK', label: 'Last Week' },
  { id: 'THIS_MONTH', label: 'This Month' },
  { id: 'LAST_MONTH', label: 'Last Month' },
  { id: 'THIS_QUARTER', label: 'This Quarter' },
  { id: 'LAST_QUARTER', label: 'Last Quarter' },
  { id: 'THIS_YEAR', label: 'This Year' },
  { id: 'LAST_YEAR', label: 'Last Year' },
  { id: 'CUSTOM', label: 'Custom Range' },
  { id: 'ALL_TIME', label: 'All Time' },
];

const REPORT_TYPES: Array<{ id: ReportType; label: string }> = [
  { id: 'TASK', label: 'Task Reports' },
  { id: 'EMPLOYEE', label: 'Employee Performance' },
  { id: 'DEPARTMENT', label: 'Department Reports' },
  { id: 'PROJECT', label: 'Project Reports' },
  { id: 'TIME_LOG', label: 'Time Log Reports' },
  { id: 'APPROVAL', label: 'Approval Reports' },
  { id: 'OVERVIEW', label: 'Executive Overview' },
];

const PRIORITIES = ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'];
const APPROVAL_STATUSES = ['NONE', 'PENDING', 'IN_REVIEW', 'APPROVED', 'CHANGES_REQUESTED', 'REJECTED'];

export function ReportBuilderModal({
  isOpen,
  onClose,
  initialReport,
  initialFilters,
  metadata,
  canSaveWorkspace = true,
  onGenerateReport,
  onSaveReport,
}: ReportBuilderModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [reportType, setReportType] = useState<ReportType>('TASK');
  const [visibility, setVisibility] = useState<'PRIVATE' | 'WORKSPACE' | 'SHARED'>('WORKSPACE');
  const [datePreset, setDatePreset] = useState<ReportDatePreset>('THIS_MONTH');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [groupBy, setGroupBy] = useState<ReportGroupBy>('none');

  const [employeeIds, setEmployeeIds] = useState<string[]>([]);
  const [departmentIds, setDepartmentIds] = useState<string[]>([]);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [statusIds, setStatusIds] = useState<string[]>([]);
  const [priorities, setPriorities] = useState<string[]>([]);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [approvalStatuses, setApprovalStatuses] = useState<string[]>([]);
  const [customFieldFilters, setCustomFieldFilters] = useState<
    Array<{ fieldId: string; operator: 'EQUALS' | 'CONTAINS' | 'NOT_EMPTY' | 'GT' | 'LT'; value?: string }>
  >([]);
  const [submitting, setSubmitting] = useState(false);
  const [nameError, setNameError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    if (initialReport) {
      const cfg = initialReport.queryConfig || {};
      setName(initialReport.name || '');
      setDescription(initialReport.description || '');
      setReportType(((initialReport.reportType || initialReport.category || 'TASK') as ReportType));
      setVisibility((initialReport.visibility as any) || 'WORKSPACE');
      setDatePreset((cfg.datePreset as ReportDatePreset) || 'THIS_MONTH');
      setStartDate(cfg.startDate || '');
      setEndDate(cfg.endDate || '');
      setGroupBy((cfg.groupBy as ReportGroupBy) || 'none');
      setEmployeeIds(cfg.employeeIds || []);
      setDepartmentIds(cfg.departmentIds || []);
      setProjectIds(cfg.projectIds || []);
      setStatusIds(cfg.statusIds || []);
      setPriorities(cfg.priorities || []);
      setTagIds(cfg.tagIds || []);
      setApprovalStatuses(cfg.approvalStatuses || []);
      setCustomFieldFilters(cfg.customFieldFilters || []);
    } else {
      const cfg = initialFilters || {};
      setName('');
      setDescription('');
      setReportType(((cfg.reportType as ReportType) || 'TASK'));
      setVisibility(canSaveWorkspace ? 'WORKSPACE' : 'PRIVATE');
      setDatePreset((cfg.datePreset as ReportDatePreset) || 'THIS_MONTH');
      setStartDate(cfg.startDate || '');
      setEndDate(cfg.endDate || '');
      setGroupBy((cfg.groupBy as ReportGroupBy) || 'none');
      setEmployeeIds(cfg.employeeIds || []);
      setDepartmentIds(cfg.departmentIds || []);
      setProjectIds(cfg.projectIds || []);
      setStatusIds(cfg.statusIds || []);
      setPriorities(cfg.priorities || []);
      setTagIds(cfg.tagIds || []);
      setApprovalStatuses(cfg.approvalStatuses || []);
      setCustomFieldFilters(cfg.customFieldFilters || []);
    }
  }, [isOpen, initialReport, initialFilters, canSaveWorkspace]);

  const toggleItem = (list: string[], setList: (next: string[]) => void, id: string) => {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const buildFilterObject = (): ReportFilterParams => ({
    reportType,
    datePreset,
    ...(datePreset === 'CUSTOM' && startDate ? { startDate } : {}),
    ...(datePreset === 'CUSTOM' && endDate ? { endDate } : {}),
    groupBy,
    ...(employeeIds.length ? { employeeIds } : {}),
    ...(departmentIds.length ? { departmentIds } : {}),
    ...(projectIds.length ? { projectIds } : {}),
    ...(statusIds.length ? { statusIds } : {}),
    ...(priorities.length ? { priorities } : {}),
    ...(tagIds.length ? { tagIds } : {}),
    ...(approvalStatuses.length ? { approvalStatuses } : {}),
    ...(customFieldFilters.length ? { customFieldFilters } : {}),
  });

  const handleResetFilters = () => {
    setDatePreset('THIS_MONTH');
    setStartDate('');
    setEndDate('');
    setGroupBy('none');
    setEmployeeIds([]);
    setDepartmentIds([]);
    setProjectIds([]);
    setStatusIds([]);
    setPriorities([]);
    setTagIds([]);
    setApprovalStatuses([]);
    setCustomFieldFilters([]);
  };

  const handleGenerate = async () => {
    try {
      setSubmitting(true);
      await onGenerateReport({
        name: name.trim() || `${reportType} Custom Report`,
        reportType,
        filters: buildFilterObject(),
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleSave = async () => {
    if (!name.trim()) {
      setNameError('Please enter a report name before saving.');
      return;
    }
    setNameError('');
    try {
      setSubmitting(true);
      const category =
        reportType === 'TIME_LOG' ? 'TIME_TRACKING' : reportType === 'EMPLOYEE' ? 'DEPARTMENT' : reportType;
      await onSaveReport({
        id: initialReport?.id,
        name: name.trim(),
        description: description.trim() || undefined,
        reportType,
        category: ['TASK', 'PROJECT', 'DEPARTMENT', 'TIME_TRACKING', 'APPROVAL', 'CUSTOM'].includes(category)
          ? category
          : 'CUSTOM',
        visibility,
        queryConfig: buildFilterObject(),
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={initialReport ? 'Edit Report Configuration' : 'Create Custom Report'}
      description="Filter workspace tasks, projects, employees, departments, custom fields, and approvals."
      className="max-w-3xl"
    >
      <div className="p-6 space-y-5 text-xs max-h-[78vh] overflow-y-auto overscroll-contain">
        {/* Identity & Report Type */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="legacy-report-name" className="font-semibold text-foreground block mb-1">Report Name</label>
            <input
              id="legacy-report-name"
              type="text"
              value={name}
              aria-invalid={nameError ? 'true' : undefined}
              aria-describedby={nameError ? 'legacy-report-name-error' : undefined}
              onChange={(e) => {
                setName(e.target.value);
                if (nameError) setNameError('');
              }}
              placeholder="e.g. Monthly Engineering Delivery Report"
              className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
            />
            {nameError && (
              <p id="legacy-report-name-error" role="alert" className="mt-1 text-[11px] text-destructive">
                {nameError}
              </p>
            )}
          </div>
          <div>
            <label className="font-semibold text-foreground block mb-1">Report Type</label>
            <select
              value={reportType}
              onChange={(e) => setReportType(e.target.value as ReportType)}
              className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
            >
              {REPORT_TYPES.map((rt) => (
                <option key={rt.id} value={rt.id}>
                  {rt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="font-semibold text-foreground block mb-1">Group Results By</label>
            <select
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as ReportGroupBy)}
              className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
            >
              <option value="none">No Grouping (Flat Table)</option>
              <option value="employee">Employee</option>
              <option value="department">Department</option>
              <option value="project">Project</option>
              <option value="status">Task Status</option>
              <option value="priority">Priority</option>
            </select>
          </div>
          <div>
            <label className="font-semibold text-foreground block mb-1">Visibility</label>
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as any)}
              className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
            >
              {canSaveWorkspace && <option value="WORKSPACE">Workspace (All Authorized Members)</option>}
              <option value="SHARED">Shared with Selected Members</option>
              <option value="PRIVATE">Private (Only Me)</option>
            </select>
          </div>
        </div>

        {/* Date Presets */}
        <div className="space-y-2 pt-2 border-t border-border">
          <span className="font-semibold text-foreground block">Date Range Preset</span>
          <div className="flex flex-wrap gap-1.5">
            {DATE_PRESETS.map((dp) => (
              <button
                key={dp.id}
                type="button"
                onClick={() => setDatePreset(dp.id)}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                  datePreset === dp.id
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card border-border text-muted-foreground hover:text-foreground'
                }`}
              >
                {dp.label}
              </button>
            ))}
          </div>
          {datePreset === 'CUSTOM' && (
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className="text-[11px] text-muted-foreground block mb-1">Start Date</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full h-8 rounded-lg border border-border bg-input px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-muted-foreground block mb-1">End Date</label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full h-8 rounded-lg border border-border bg-input px-2.5 text-xs"
                />
              </div>
            </div>
          )}
        </div>

        {/* Multi-Filter Selectors */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-border">
          {/* Employees */}
          <div className="space-y-1.5">
            <span className="font-semibold text-foreground">
              Employees ({employeeIds.length || 'All'})
            </span>
            <div className="max-h-28 overflow-y-auto p-2 rounded-lg border border-border bg-muted/15 space-y-1">
              {(metadata?.employees || []).map((emp) => (
                <label key={emp.id} className="flex items-center gap-2 cursor-pointer text-[11px]">
                  <input
                    type="checkbox"
                    checked={employeeIds.includes(emp.id)}
                    onChange={() => toggleItem(employeeIds, setEmployeeIds, emp.id)}
                  />
                  <span className="truncate">{emp.displayName}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Departments */}
          <div className="space-y-1.5">
            <span className="font-semibold text-foreground">
              Departments ({departmentIds.length || 'All'})
            </span>
            <div className="max-h-28 overflow-y-auto p-2 rounded-lg border border-border bg-muted/15 space-y-1">
              {(metadata?.departments || []).length === 0 ? (
                <span className="text-[11px] text-muted-foreground">No departments created yet</span>
              ) : (
                metadata?.departments.map((dept) => (
                  <label key={dept.id} className="flex items-center gap-2 cursor-pointer text-[11px]">
                    <input
                      type="checkbox"
                      checked={departmentIds.includes(dept.id)}
                      onChange={() => toggleItem(departmentIds, setDepartmentIds, dept.id)}
                    />
                    <span className="truncate">{dept.name}</span>
                  </label>
                ))
              )}
            </div>
          </div>

          {/* Projects */}
          <div className="space-y-1.5">
            <span className="font-semibold text-foreground">
              Projects ({projectIds.length || 'All'})
            </span>
            <div className="max-h-28 overflow-y-auto p-2 rounded-lg border border-border bg-muted/15 space-y-1">
              {(metadata?.projects || []).map((proj) => (
                <label key={proj.id} className="flex items-center gap-2 cursor-pointer text-[11px]">
                  <input
                    type="checkbox"
                    checked={projectIds.includes(proj.id)}
                    onChange={() => toggleItem(projectIds, setProjectIds, proj.id)}
                  />
                  <span className="truncate">{proj.name}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Task Statuses */}
          <div className="space-y-1.5">
            <span className="font-semibold text-foreground">
              Task Status ({statusIds.length || 'All'})
            </span>
            <div className="max-h-28 overflow-y-auto p-2 rounded-lg border border-border bg-muted/15 space-y-1">
              {(metadata?.statuses || []).map((st) => (
                <label key={st.id} className="flex items-center gap-2 cursor-pointer text-[11px]">
                  <input
                    type="checkbox"
                    checked={statusIds.includes(st.id)}
                    onChange={() => toggleItem(statusIds, setStatusIds, st.id)}
                  />
                  <span className="truncate">{st.name}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        {/* Priority, Tags, Approval Status Chips */}
        <div className="space-y-3 pt-2 border-t border-border">
          <div>
            <span className="font-semibold text-foreground block mb-1">Priority</span>
            <div className="flex flex-wrap gap-1.5">
              {PRIORITIES.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => toggleItem(priorities, setPriorities, p)}
                  className={`px-2 py-0.5 rounded-md border text-[11px] font-medium cursor-pointer ${
                    priorities.includes(p)
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-card border-border text-muted-foreground'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          {(metadata?.tags || []).length > 0 && (
            <div>
              <span className="font-semibold text-foreground block mb-1">Tags / Labels</span>
              <div className="flex flex-wrap gap-1.5">
                {metadata?.tags.map((tag) => (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => toggleItem(tagIds, setTagIds, tag.id)}
                    className={`px-2 py-0.5 rounded-md border text-[11px] font-medium cursor-pointer ${
                      tagIds.includes(tag.id)
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-card border-border text-muted-foreground'
                    }`}
                  >
                    #{tag.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <span className="font-semibold text-foreground block mb-1">Approval Status</span>
            <div className="flex flex-wrap gap-1.5">
              {APPROVAL_STATUSES.map((ap) => (
                <button
                  key={ap}
                  type="button"
                  onClick={() => toggleItem(approvalStatuses, setApprovalStatuses, ap)}
                  className={`px-2 py-0.5 rounded-md border text-[11px] font-medium cursor-pointer ${
                    approvalStatuses.includes(ap)
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-card border-border text-muted-foreground'
                  }`}
                >
                  {ap.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Custom Field Filters */}
        {(metadata?.customFields || []).length > 0 && (
          <div className="space-y-2 pt-2 border-t border-border">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-foreground flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-primary" />
                Custom Field Filters
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-[11px] gap-1"
                onClick={() =>
                  setCustomFieldFilters([
                    ...customFieldFilters,
                    {
                      fieldId: metadata!.customFields[0].id,
                      operator: 'EQUALS',
                      value: '',
                    },
                  ])
                }
              >
                <Plus className="w-3 h-3" /> Add Condition
              </Button>
            </div>
            {customFieldFilters.map((cf, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  value={cf.fieldId}
                  onChange={(e) => {
                    const next = [...customFieldFilters];
                    next[idx].fieldId = e.target.value;
                    setCustomFieldFilters(next);
                  }}
                  className="col-span-4 h-8 rounded border border-border bg-input px-2 text-[11px]"
                >
                  {metadata?.customFields.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <select
                  value={cf.operator}
                  onChange={(e) => {
                    const next = [...customFieldFilters];
                    next[idx].operator = e.target.value as any;
                    setCustomFieldFilters(next);
                  }}
                  className="col-span-3 h-8 rounded border border-border bg-input px-2 text-[11px]"
                >
                  <option value="EQUALS">Equals</option>
                  <option value="CONTAINS">Contains</option>
                  <option value="NOT_EMPTY">Is Set</option>
                  <option value="GT">&gt; Greater</option>
                  <option value="LT">&lt; Less</option>
                </select>
                <input
                  type="text"
                  disabled={cf.operator === 'NOT_EMPTY'}
                  value={cf.value || ''}
                  onChange={(e) => {
                    const next = [...customFieldFilters];
                    next[idx].value = e.target.value;
                    setCustomFieldFilters(next);
                  }}
                  placeholder="Value..."
                  className="col-span-4 h-8 rounded border border-border bg-input px-2 text-[11px]"
                />
                <button
                  type="button"
                  aria-label="Remove custom field filter"
                  onClick={() =>
                    setCustomFieldFilters(customFieldFilters.filter((_, i) => i !== idx))
                  }
                  className="col-span-1 p-1 text-destructive hover:bg-destructive/10 rounded"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-border">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleResetFilters}
            className="gap-1.5 text-xs"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset Filters
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              isLoading={submitting}
              onClick={handleGenerate}
              className="gap-1.5"
            >
              <Play className="w-3.5 h-3.5" /> Generate Report
            </Button>
            <Button
              type="button"
              size="sm"
              isLoading={submitting}
              onClick={handleSave}
              className="gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> Save Report
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
