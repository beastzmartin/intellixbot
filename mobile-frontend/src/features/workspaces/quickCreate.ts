/**
 * Universal Quick Create model (Mobile Part 2, B7).
 *
 * Pure, like `moreHub.ts`: each action is shown only when its capability from access/capabilities.ts is
 * allowed (permission + enabled module + member module access + workspace type), never by role name.
 * Every action opens an existing creation form; nothing here creates records or duplicates a service.
 * AI task drafting and voice live inside the New task sheet, so they keep their limits and billing.
 */

import type {CapabilityId, CapabilityState} from '../../access/capabilities';
import type {IconName} from '../../design/components/Icon';

import type {MoreDestination} from './moreHub';

export type QuickCreateDestination =
  | MoreDestination
  | {readonly kind: 'projects'; readonly screen: 'ProjectsHome'; readonly params: {compose: true}};

export interface QuickCreateAction {
  readonly key: string;
  readonly title: string;
  readonly subtitle: string;
  readonly icon: IconName;
  readonly capability: CapabilityId;
  readonly destination: QuickCreateDestination;
}

const ACTIONS: ReadonlyArray<QuickCreateAction> = [
  {
    key: 'task',
    title: 'Task',
    subtitle: 'Type, dictate or draft with AI',
    icon: 'check-circle',
    capability: 'tasks.create',
    destination: {kind: 'tasks', screen: 'TasksHome', params: {compose: true}},
  },
  {
    key: 'project',
    title: 'Project',
    subtitle: 'Start a project for a team or client',
    icon: 'folder',
    capability: 'projects.create',
    destination: {kind: 'projects', screen: 'ProjectsHome', params: {compose: true}},
  },
  {
    key: 'idea',
    title: 'Idea',
    subtitle: 'Capture it now, shape it later',
    icon: 'sparkles',
    capability: 'ideas.create',
    destination: {kind: 'more', screen: 'IdeasHome', params: {compose: true}},
  },
  {
    key: 'leave',
    title: 'Leave request',
    subtitle: 'Apply for time off',
    icon: 'calendar',
    capability: 'leave.create',
    destination: {kind: 'more', screen: 'LeaveApply'},
  },
  {
    key: 'expense',
    title: 'Expense claim',
    subtitle: 'Opens Expenses, where you submit claims',
    icon: 'file-text',
    capability: 'hrms.expensesApply',
    destination: {kind: 'more', screen: 'HrmsExpenses'},
  },
  {
    key: 'material',
    title: 'Material request',
    subtitle: 'Ask for stock or equipment',
    icon: 'layers',
    capability: 'inventory.materials',
    destination: {kind: 'more', screen: 'InventoryNewRequest'},
  },
  {
    key: 'invite',
    title: 'Invite people',
    subtitle: 'Add someone to this workspace',
    icon: 'users',
    capability: 'invitations.create',
    destination: {kind: 'more', screen: 'InviteCreate'},
  },
];

export function buildQuickCreateActions(can: (id: CapabilityId) => CapabilityState): QuickCreateAction[] {
  return ACTIONS.filter(a => can(a.capability) === 'allowed');
}
