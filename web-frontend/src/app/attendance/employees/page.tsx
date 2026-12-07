'use client';

import React, { useEffect, useState, useMemo } from 'react';
import Link from 'next/link';
import {
  Users,
  Search,
  Building2,
  Fingerprint,
  Clock,
  ShieldCheck,
  UserPlus,
  Filter,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrApi, EmployeeProfile } from '@/lib/api/hr.api';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Avatar } from '@/components/ui/Avatar';
import { AddPersonModal } from '@/components/people/AddPersonModal';

export default function AttendanceEmployeesPage() {
  const { activeWorkspace, activeWorkspaceId, workspaceEpoch, hasPermission } = useWorkspace();
  const canAddPerson = hasPermission('invitation.create');
  const [employees, setEmployees] = useState<EmployeeProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (!activeWorkspaceId) {
      setEmployees([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    hrApi
      .listEmployees(activeWorkspaceId)
      .then((data) => {
        if (!cancelled) setEmployees(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!cancelled) setEmployees([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId, workspaceEpoch, reloadNonce]);

  // Extract unique departments for filter dropdown
  const departments = useMemo(() => {
    const map = new Map<string, string>();
    employees.forEach((e) => {
      if (e.department?.id && e.department?.name) {
        map.set(e.department.id, e.department.name);
      }
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [employees]);

  const filteredEmployees = useMemo(() => {
    return employees.filter((e) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = (e.fullName || '').toLowerCase().includes(q);
        const matchCode = (e.employeeCode || '').toLowerCase().includes(q);
        const matchDesig = (e.designation || '').toLowerCase().includes(q);
        if (!matchName && !matchCode && !matchDesig) return false;
      }
      if (departmentFilter && e.departmentId !== departmentFilter) {
        return false;
      }
      return true;
    });
  }, [employees, searchQuery, departmentFilter]);

  const enrolledCredentialsCount = useMemo(
    () => employees.filter((e) => (e.attendanceCredentials?.length || 0) > 0).length,
    [employees],
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center gap-2.5">
              <Users className="w-6 h-6 text-primary" />
              <span>Attendance Employee Roster</span>
            </h1>
            <Badge variant="outline" className="text-[10px] font-semibold text-primary border-primary/30 bg-primary/10">
              Shared Workspace Roster
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Manage attendance policies, assigned shifts, and biometric registration across all workspace members.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canAddPerson && (
            <Button
              size="sm"
              onClick={() => setInviteOpen(true)}
              className="gap-1.5 text-xs font-semibold"
            >
              <UserPlus className="w-4 h-4" />
              <span>Add Employee</span>
            </Button>
          )}
          <Link href="/people">
            <Button size="sm" variant="outline" className="gap-1.5 text-xs font-semibold">
              <span>Members Roster</span>
            </Button>
          </Link>
        </div>
      </div>

      {/* Overview Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 border-border/70 hover:border-primary/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Total Enrolled</span>
            <Users className="w-4 h-4 text-primary" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-foreground">{employees.length}</span>
            <span className="text-[11px] text-muted-foreground">employees</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-emerald-500/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Device Credentials</span>
            <Fingerprint className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
              {enrolledCredentialsCount}
            </span>
            <span className="text-[11px] text-muted-foreground">enrolled badges</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-primary/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Assigned Shifts</span>
            <Clock className="w-4 h-4 text-primary" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-foreground">
              {employees.filter((e) => (e.shiftAssignments?.length || 0) > 0).length}
            </span>
            <span className="text-[11px] text-muted-foreground">explicit schedules</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-purple-500/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Departments</span>
            <Building2 className="w-4 h-4 text-purple-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-purple-600 dark:text-purple-400">
              {departments.length || 1}
            </span>
            <span className="text-[11px] text-muted-foreground">operational units</span>
          </div>
        </Card>
      </div>

      {/* Main Employee Table */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <span>Employee Directory</span>
              <Badge variant="secondary" className="text-[10px]">
                {filteredEmployees.length} enrolled
              </Badge>
            </CardTitle>
            <CardDescription className="text-xs">
              Employees shared across Tasks and Attendance modules in this workspace.
            </CardDescription>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search by name, code..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-8 pl-8 pr-3 rounded-lg border border-border bg-input text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-1 focus:ring-primary w-40 sm:w-48"
              />
            </div>

            {departments.length > 0 && (
              <select
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
                className="h-8 rounded-lg border border-border bg-input px-2 text-xs text-foreground"
              >
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {loading ? (
            <div className="p-12 text-center text-xs text-muted-foreground">Loading employee roster...</div>
          ) : filteredEmployees.length === 0 ? (
            <div className="p-12 text-center text-xs text-muted-foreground">
              <Users className="w-8 h-8 text-muted-foreground mx-auto mb-2 opacity-40" />
              <p className="font-semibold text-foreground">No employees found in this workspace roster</p>
              <p className="mt-1">
                Employees added under Workspace Members & Roles automatically appear here for attendance tracking.
              </p>
              <div className="mt-4 flex items-center justify-center gap-2">
                {canAddPerson && (
                <Button size="sm" onClick={() => setInviteOpen(true)} className="text-xs gap-1.5">
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Add Employee</span>
                </Button>
                )}
                <Link href="/people">
                  <Button size="sm" variant="outline" className="text-xs gap-1.5">
                    <span>Go to Members & Roles</span>
                  </Button>
                </Link>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-muted-foreground">
                <thead className="bg-muted/40 text-foreground font-semibold border-b border-border uppercase text-[11px]">
                  <tr>
                    <th scope="col" className="px-4 py-3">Employee</th>
                    <th scope="col" className="px-4 py-3">Employee ID</th>
                    <th scope="col" className="px-4 py-3">Department</th>
                    <th scope="col" className="px-4 py-3">Designation</th>
                    <th scope="col" className="px-4 py-3">Assigned Shift</th>
                    <th scope="col" className="px-4 py-3">Device Credentials</th>
                    <th scope="col" className="px-4 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredEmployees.map((emp) => {
                    const activeShift = emp.shiftAssignments?.[0]?.shift;
                    const credCount = emp.attendanceCredentials?.length || 0;
                    return (
                    <tr key={emp.id} className="hover:bg-muted/40 transition-colors">
                      <td className="px-4 py-3 font-semibold text-foreground flex items-center gap-2.5">
                        <Avatar name={emp.fullName || 'User'} size="sm" />
                        <div>
                          <div className="font-bold text-foreground">{emp.fullName}</div>
                          <div className="text-[11px] text-muted-foreground">{emp.email || emp.phoneNumber || '—'}</div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono font-medium">{emp.employeeCode}</td>
                      <td className="px-4 py-3">
                        {emp.department ? (
                          <Badge variant="outline" className="text-[10px]">
                            {emp.department.name}
                          </Badge>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">General</span>
                        )}
                      </td>
                      <td className="px-4 py-3">{emp.designation || 'Staff'}</td>
                      <td className="px-4 py-3 font-mono text-[11px]">
                        {activeShift
                          ? `${activeShift.name} (${activeShift.startTime}–${activeShift.endTime})`
                          : 'Workspace Default'}
                      </td>
                      <td className="px-4 py-3">
                        {credCount > 0 ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                            <Fingerprint className="w-3.5 h-3.5" /> {credCount} Enrolled
                          </span>
                        ) : (
                          <Link
                            href="/attendance/devices"
                            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground underline"
                          >
                            Not enrolled
                          </Link>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Badge variant="default" className="text-[10px]">
                          {emp.status || 'ACTIVE'}
                        </Badge>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {activeWorkspaceId && (
        <AddPersonModal
          isOpen={inviteOpen}
          onClose={() => setInviteOpen(false)}
          workspaceId={activeWorkspaceId}
          defaultInvitationType="EMPLOYEE"
          onInvited={() => setReloadNonce((n) => n + 1)}
        />
      )}
    </div>
  );
}
