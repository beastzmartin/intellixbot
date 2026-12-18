import {evaluateCapability, type OrganizationAnswers} from '../../../src/access/capabilities';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';

const NO_ORG: OrganizationAnswers = new Map();

const scope = (over: Partial<ConfirmedScope> = {}): ConfirmedScope => ({
  epoch: 1,
  accountId: 'acc-1',
  workspaceId: 'ws-1',
  workspaceName: 'Ops Workspace',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Acme Org',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set(['workspace.read', 'task.read', 'project.read', 'workload.read']),
  enabledModules: ['tasks', 'projects', 'workload', 'attendance', 'hrms'],
  memberModuleAccess: null,
  navigationAttendanceAvailable: true,
  navigationHrmsAvailable: true,
  activeModule: 'tasks',
  confirmedAt: 0,
  ...over,
});

describe('Part 6 Mobile Collaborator & Workload Authorization Parity', () => {
  it('restricts PROJECT_COLLABORATOR symmetrically with GUEST on analytics, workload, attendance and hrms', () => {
    const collab = scope({memberType: 'PROJECT_COLLABORATOR', roleName: 'Project Collaborator'});
    expect(evaluateCapability('projects.read', collab, NO_ORG)).toBe('allowed');
    expect(evaluateCapability('tasks.read', collab, NO_ORG)).toBe('allowed');
    expect(evaluateCapability('analytics.personal', collab, NO_ORG)).toBe('denied');
    expect(evaluateCapability('workload.read', collab, NO_ORG)).toBe('denied');
    expect(evaluateCapability('attendance.view', collab, NO_ORG)).toBe('denied');
    expect(evaluateCapability('hrms.view', collab, NO_ORG)).toBe('denied');
  });

  it('requires the tasks module for workload.read', () => {
    const disabled = scope({enabledModules: ['projects']});
    expect(evaluateCapability('workload.read', disabled, NO_ORG)).toBe('denied');
    expect(evaluateCapability('workload.read', scope(), NO_ORG)).toBe('allowed');
  });
});
