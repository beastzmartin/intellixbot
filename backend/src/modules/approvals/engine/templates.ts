import { ApproverRef, ApproverType, Level, RuleDefinition, normalizeDefinition } from './definition';

const a = (type: ApproverType, extra: Partial<ApproverRef> = {}): ApproverRef => ({ type, ...extra });
const SAFE: ApproverRef[] = [a('REPORTING_MANAGER'), a('DEPARTMENT_HEAD'), a('WORKSPACE_ADMIN'), a('WORKSPACE_OWNER')];
const level = (id: string, name: string, approvers: ApproverRef[], extra: Partial<Level> = {}): Level => ({ id, name, approvers, mode: 'ANY_ONE', fallback: SAFE, deadlineMinutes: 2880, remindBefore: [240], ...extra });
const rule = (d: any): RuleDefinition => normalizeDefinition({ trigger: { type: 'COMPLETION' }, ...d });

export interface RuleTemplate {
  key: string;
  name: string;
  description: string;
  /** What the administrator still has to choose before publishing */
  needs?: string;
  definition: RuleDefinition;
}
export const TEMPLATES: RuleTemplate[] = [
  { key: 'creator', name: 'Task creator approval', description: 'Whoever created the task approves the result.', definition: rule({ levels: [level('l1', 'Task creator', [a('TASK_CREATOR')])] }) },
  { key: 'reporting-manager', name: 'Reporting manager approval', description: "The assignee's reporting manager approves.", definition: rule({ levels: [level('l1', 'Reporting manager', [a('REPORTING_MANAGER')], { fallback: SAFE.slice(1) })] }) },
  { key: 'department-manager', name: 'Department manager approval', description: 'A manager of the task department approves.', definition: rule({ levels: [level('l1', 'Department manager', [a('DEPARTMENT_MANAGER')])] }) },
  { key: 'department-head', name: 'Department head approval', description: 'The head of the task department approves.', definition: rule({ levels: [level('l1', 'Department head', [a('DEPARTMENT_HEAD')], { fallback: [a('DEPARTMENT_MANAGER'), a('WORKSPACE_ADMIN'), a('WORKSPACE_OWNER')] })] }) },
  { key: 'manager-head', name: 'Manager and department head', description: 'Department manager first, then the department head.', definition: rule({ levels: [level('l1', 'Department manager', [a('DEPARTMENT_MANAGER')]), level('l2', 'Department head', [a('DEPARTMENT_HEAD')], { independent: true })] }) },
  { key: 'head-owner', name: 'Department head and workspace owner', description: 'Department head first, then the workspace owner.', definition: rule({ levels: [level('l1', 'Department head', [a('DEPARTMENT_HEAD')]), level('l2', 'Workspace owner', [a('WORKSPACE_OWNER')], { fallback: [a('WORKSPACE_ADMIN')] })] }) },
  { key: 'project-manager', name: 'Project manager approval', description: 'A project manager approves.', definition: rule({ levels: [level('l1', 'Project manager', [a('PROJECT_MANAGER')], { fallback: [a('PROJECT_OWNER'), a('WORKSPACE_ADMIN'), a('WORKSPACE_OWNER')] })] }) },
  { key: 'quality-project', name: 'Quality reviewer and project manager', description: 'Quality review with a checklist, then the project manager.', definition: rule({ levels: [level('l1', 'Quality review', [a('QUALITY_REVIEWER')], { reviewChecklist: [{ id: 'req', label: 'Meets the requirements', required: true }, { id: 'qa', label: 'Checked for defects', required: true }] }), level('l2', 'Project manager', [a('PROJECT_MANAGER')], { fallback: [a('PROJECT_OWNER'), a('WORKSPACE_OWNER')] })] }) },
  { key: 'finance', name: 'Finance department approval', description: 'The finance department head and the workspace owner approve.', needs: 'Choose the finance department.', definition: rule({ levels: [level('l1', 'Finance head', [a('DEPARTMENT_HEAD', { departmentSource: 'SELECTED', departmentIds: [] })]), level('l2', 'Workspace owner', [a('WORKSPACE_OWNER')], { fallback: [a('WORKSPACE_ADMIN')] })] }) },
  { key: 'high-priority', name: 'High priority task approval', description: 'High and urgent tasks need the department head.', definition: rule({ conditions: { op: 'AND', items: [{ field: 'priority', operator: 'any_of', value: ['HIGH', 'URGENT'] }] }, levels: [level('l1', 'Department head', [a('DEPARTMENT_HEAD')], { deadlineMinutes: 480 })] }) },
  { key: 'parallel-team', name: 'Parallel team approval', description: 'Team lead and quality reviewer review at the same time; everyone must approve.', definition: rule({ chain: 'PARALLEL', levels: [level('l1', 'Team lead', [a('TEAM_LEAD')], { mode: 'EVERYONE' }), level('l2', 'Quality reviewer', [a('QUALITY_REVIEWER')], { mode: 'EVERYONE' })] }) },
  { key: 'two-of-three', name: 'Two out of three approvers', description: 'Two approvals of three named reviewers are enough.', needs: 'Choose the three reviewers.', definition: rule({ levels: [level('l1', 'Review board', [a('MEMBER', { userIds: [] })], { mode: 'MIN_COUNT', minApprovals: 2, rejectionPolicy: 'TOLERATE' })] }) },
  { key: 'client', name: 'Client deliverable approval', description: 'The project manager approves, then the client in the client portal.', needs: 'Turn on client approval in the settings.', definition: rule({ levels: [level('l1', 'Project manager', [a('PROJECT_MANAGER')], { fallback: [a('PROJECT_OWNER')] }), level('l2', 'Client', [a('EXTERNAL_CLIENT')], { fallback: [a('PROJECT_OWNER')], allowDelegation: false, onReject: 'CHANGES' })] }) },
  { key: 'custom-field', name: 'Conditional approval by custom field', description: 'Approval depends on a custom field, for example an amount.', needs: 'Choose the custom field and its value.', definition: rule({ conditions: { op: 'AND', items: [{ field: '', operator: 'gt', value: '' }] }, levels: [level('l1', 'Department head', [a('DEPARTMENT_HEAD')])] }) },
  { key: 'none', name: 'No approval required', description: 'Exempts the tasks it covers from other approval rules.', needs: 'Choose which tasks are exempt.', definition: rule({ method: 'NONE', levels: [] }) },
];

/** Used when a task asks for approval but no rule says who decides. */
export const BUILT_IN: RuleDefinition = rule({
  levels: [level('l1', 'Manager approval', [a('REPORTING_MANAGER')], { fallback: [a('DEPARTMENT_HEAD'), a('TASK_CREATOR'), a('WORKSPACE_OWNER'), a('WORKSPACE_ADMIN')] })],
});
