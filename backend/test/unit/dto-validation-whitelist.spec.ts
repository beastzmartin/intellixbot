import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { SaveTaskDraftDto, BulkTaskOperationDto } from '../../src/modules/tasks/dto/task.dto';
import { UpdateWorkspaceSettingsDto } from '../../src/modules/workspaces/dto/workspace-management.dto';
import { UpsertScopedConfigOverrideDto, CreateTaskApprovalRuleDto } from '../../src/modules/task-settings/dto/task-settings.dto';
import { UpdateAttendanceSettingsDto } from '../../src/modules/hr/dto/hr.dto';
import { CreateApprovalWorkflowDto, UpdateApprovalWorkflowDto } from '../../src/modules/approvals/dto/approval.dto';
import { UpdateTeamDto } from '../../src/modules/teams/dto/team.dto';
import { UpdateMemberCustomPermissionsDto } from '../../src/modules/projects/dto/project.dto';
import { RunReportDto } from '../../src/modules/reports/dto/report.dto';
import { CreateWidgetDto } from '../../src/modules/dashboards/dto/dashboard.dto';
import { UpdateWorkspacePreferenceDto } from '../../src/modules/user-context/controllers/user-context.controller';

describe('Global ValidationPipe DTO whitelist compliance', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    transform: true,
    forbidNonWhitelisted: true,
  });

  const validate = <T extends object>(metatype: new () => T, payload: Record<string, unknown>) =>
    pipe.transform(payload, { type: 'body', metatype });

  it('accepts SaveTaskDraftDto payload shape sent by mobile/web task draft auto-save', async () => {
    const out = await validate(SaveTaskDraftDto, {
      contextKey: 'global',
      title: 'Prepare sprint notes',
      draftData: {
        title: 'Prepare sprint notes',
        priority: 'HIGH',
        dueDate: null,
      },
    });
    expect(out.contextKey).toBe('global');
    expect(out.title).toBe('Prepare sprint notes');
  });

  it('accepts UpsertScopedConfigOverrideDto settings object under forbidNonWhitelisted', async () => {
    const out = await validate(UpsertScopedConfigOverrideDto, {
      scopeType: 'PROJECT',
      scopeId: 'proj_dev_1',
      settings: { defaultPriority: 'HIGH', autoCloseSubtasks: true },
    });
    expect(out.settings).toEqual({ defaultPriority: 'HIGH', autoCloseSubtasks: true });
  });

  it('accepts UpdateWorkspaceSettingsDto structured settings maps', async () => {
    const out = await validate(UpdateWorkspaceSettingsDto, {
      customBranding: { accentColor: '#234AFF' },
      defaultTaskStatuses: [{ name: 'Open', category: 'ACTIVE' }],
      taskAssignmentRules: { allowMultiAssignee: true },
      attendanceRules: { graceMinutes: 10 },
      leavePolicies: { carryForward: true },
      employeeOnboardingPrefs: { autoProvision: false },
      accessPolicy: { requireOtp: false },
      authPreferences: { allowPin: true },
      integrationConfigs: { webhookEnabled: false },
    });
    expect(out.customBranding).toEqual({ accentColor: '#234AFF' });
  });

  it('accepts UpdateAttendanceSettingsDto lateDeduction object & CreateTaskApprovalRuleDto maps', async () => {
    const att = await validate(UpdateAttendanceSettingsDto, {
      lateDeduction: { enabled: true, thresholdMinutes: 15, latesPerHalfDay: 3 },
    });
    expect(att.lateDeduction?.enabled).toBe(true);

    const rule = await validate(CreateTaskApprovalRuleDto, {
      name: 'High Priority Review',
      matchConditions: { priority: 'URGENT' },
      approverConfig: { mode: 'MANAGER' },
    });
    expect(rule.matchConditions).toEqual({ priority: 'URGENT' });
  });

  it('accepts ApprovalWorkflowDtos, UpdateTeamDto empty optional IDs, CustomPermissions, Reports, Widgets & UserContext', async () => {
    const wfCreate = await validate(CreateApprovalWorkflowDto, {
      name: 'Expense Workflow',
      module: 'TASK',
      stages: [],
      scopeDepartmentIds: ['dept_1'],
      conditions: [{ field: 'priority', operator: 'EQUALS', value: 'HIGH' }],
    });
    expect(wfCreate.scopeDepartmentIds).toEqual(['dept_1']);

    const wfUpdate = await validate(UpdateApprovalWorkflowDto, {
      scopeProjectIds: ['proj_1'],
      conditions: [{ field: 'priority', operator: 'IN', value: ['HIGH', 'URGENT'] }],
    });
    expect(wfUpdate.conditions?.length).toBe(1);

    const team = await validate(UpdateTeamDto, {
      workspaceId: '',
      departmentId: 'dept_123',
    });
    expect(team.workspaceId).toBeUndefined();
    expect(team.departmentId).toBe('dept_123');

    const perms = await validate(UpdateMemberCustomPermissionsDto, {
      permissions: { 'task.create': true },
    });
    expect(perms.permissions['task.create']).toBe(true);

    const report = await validate(RunReportDto, { limit: '25', page: '1', pageSize: '50' });
    expect(report.limit).toBe(25);
    expect(report.pageSize).toBe(50);

    const widget = await validate(CreateWidgetDto, {
      title: 'Open Tasks',
      widgetType: 'KPI_COUNTER',
      queryConfig: { scope: 'WORKSPACE' },
      displayConfig: { tone: 'brand' },
      layoutConfig: { w: 4, h: 2 },
    });
    expect(widget.layoutConfig).toEqual({ w: 4, h: 2 });

    const pref = await validate(UpdateWorkspacePreferenceDto, {
      lastModule: 'tasks',
      navigationPrefs: { collapsed: false },
    });
    expect(pref.navigationPrefs).toEqual({ collapsed: false });

    const bulk = await validate(BulkTaskOperationDto, {
      taskIds: ['task_123'],
      dueDate: '2026-12-20T10:00:00.000Z',
    });
    expect(bulk.dueDate).toBe('2026-12-20T10:00:00.000Z');
  });
});
