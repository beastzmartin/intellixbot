export const PLATFORM_PERMISSIONS = {
  'analytics.read': 'View dashboard and analytics',
  'health.read': 'View system health',
  'users.read': 'View users',
  'users.manage': 'Create, suspend, and reactivate users',
  'users.security': 'Revoke sessions and view security events',
  'workspaces.read': 'View workspaces',
  'workspaces.manage': 'Create, suspend, archive, and configure workspaces',
  'customers.read': 'View the customer directory',
  'customers.manage': 'Edit customers and internal notes',
  'plans.read': 'View plans',
  'plans.manage': 'Create, edit, publish, and archive plans',
  'subscriptions.read': 'View subscriptions',
  'subscriptions.manage': 'Change subscriptions, trials, and limits',
  'payments.read': 'View payments and invoices',
  'payments.manage': 'Record offline payments and reconcile',
  'payments.refund': 'Refund payments',
  'coupons.read': 'View coupons',
  'coupons.manage': 'Create and edit coupons',
  'wallets.read': 'View wallets and ledger',
  'wallets.adjust': 'Adjust credits and usage rates',
  'usage.read': 'View usage and limits',
  'affiliates.read': 'View affiliates',
  'affiliates.manage': 'Approve affiliates, commissions, and payouts',
  'flags.read': 'View modules and feature flags',
  'flags.manage': 'Change modules and feature flags',
  'integrations.read': 'View integrations, WhatsApp, email, storage, and maps status',
  'integrations.manage': 'Configure API credentials, storage providers, and connection tests',
  'ai.read': 'View AI Engine usage, cost, models, prompts and request logs',
  'ai.manage': 'Configure the AI Engine: OpenRouter key, models, routing, budgets, limits and prompt versions',
  'announcements.read': 'View announcements',
  'announcements.manage': 'Create and send announcements',
  'support.read': 'View support tickets',
  'support.manage': 'Respond to and manage support tickets',
  'support.access': 'Request customer-approved support access',
  'admins.read': 'View the admin team and roles',
  'admins.manage': 'Manage administrators and roles',
  'audit.read': 'View platform audit logs',
  'jobs.read': 'View background jobs',
  'jobs.manage': 'Retry eligible failed jobs',
  'settings.read': 'View platform settings',
  'settings.manage': 'Change platform settings, branding, and billing configuration',
  'maintenance.manage': 'Control maintenance, registration, and workspace creation',
  'security.read': 'View the platform security overview',
  'notifications.read': 'View platform notification analytics, providers, templates, queue, and delivery logs',
  'notifications.manage': 'Manage global notification channels, emergency kill switches, workspace policies, and limits',
  'notifications.providers.manage': 'Configure SMTP, WhatsApp IntellixAPI, and Push provider credentials and connection tests',
  'notifications.templates.manage': 'Create, edit, lock, and version global notification templates',
  'notifications.retry': 'Retry, bulk-retry, and cancel queued or failed notification deliveries',
  'automations.read': 'View automation controls, queues, usage and global templates across workspaces',
  'automations.manage': 'Change automation availability, limits, retention, global templates and emergency pauses',
  'databases.read': 'View registered PostgreSQL databases, their health and audit history',
  'databases.manage': 'Register databases, change their settings, rotate credentials and set maintenance or disabled',
  'automations.finance': 'View automation customer charges, provider cost, margin and reconciliation',
} as const;
export type PlatformPermission = keyof typeof PLATFORM_PERMISSIONS;
export const ALL_PLATFORM_PERMISSIONS = Object.keys(PLATFORM_PERMISSIONS) as PlatformPermission[];
const reads = ALL_PLATFORM_PERMISSIONS.filter((p) => p.endsWith('.read'));

export const PLATFORM_OWNER_ROLE = 'PLATFORM_OWNER';

export const SYSTEM_PLATFORM_ROLES: Array<{
  key: string;
  name: string;
  description: string;
  permissions: PlatformPermission[];
}> = [
  {
    key: PLATFORM_OWNER_ROLE,
    name: 'Platform Owner',
    description: 'Full control. Provisioned only from the server.',
    permissions: ALL_PLATFORM_PERMISSIONS,
  },
  {
    key: 'SUPER_ADMIN',
    name: 'Super Admin',
    description: 'Full administration except managing administrators.',
    permissions: ALL_PLATFORM_PERMISSIONS.filter((p) => p !== 'admins.manage'),
  },
  {
    key: 'SUPPORT_ADMIN',
    name: 'Support Administrator',
    description: 'Tickets, customer lookup, and customer-approved access.',
    permissions: [
      'users.read', 'users.security', 'workspaces.read', 'customers.read', 'customers.manage',
      'subscriptions.read', 'usage.read', 'support.read', 'support.manage', 'support.access',
      'announcements.read', 'integrations.read', 'analytics.read', 'notifications.read',
    ],
  },
  {
    key: 'BILLING_ADMIN',
    name: 'Billing Administrator',
    description: 'Plans, subscriptions, payments, wallets, and coupons.',
    permissions: [
      'analytics.read', 'customers.read', 'customers.manage', 'workspaces.read', 'plans.read',
      'plans.manage', 'subscriptions.read', 'subscriptions.manage', 'payments.read',
      'payments.manage', 'payments.refund', 'coupons.read', 'coupons.manage', 'wallets.read',
      'wallets.adjust', 'usage.read', 'affiliates.read', 'affiliates.manage', 'support.read',
      'automations.read', 'automations.finance',
    ],
  },
  {
    key: 'TECH_ADMIN',
    name: 'Technical Administrator',
    description: 'Health, jobs, feature flags, integrations, and maintenance.',
    permissions: [
      'health.read', 'jobs.read', 'jobs.manage', 'flags.read', 'flags.manage', 'integrations.read',
      'integrations.manage', 'usage.read', 'workspaces.read', 'settings.read', 'maintenance.manage', 'security.read',
      'ai.read', 'ai.manage',
      'notifications.read', 'notifications.manage', 'notifications.providers.manage', 'notifications.templates.manage', 'notifications.retry',
      'automations.read', 'automations.manage',
      'support.read', 'support.access',
      'databases.read',
    ],
  },
  {
    key: 'SALES_ADMIN',
    name: 'Sales Administrator',
    description: 'Customers, trials, coupons, and affiliates.',
    permissions: [
      'analytics.read', 'customers.read', 'customers.manage', 'users.read', 'workspaces.read',
      'plans.read', 'subscriptions.read', 'subscriptions.manage', 'coupons.read', 'coupons.manage',
      'affiliates.read', 'announcements.read',
    ],
  },
  {
    key: 'AUDITOR',
    name: 'Read-Only Auditor',
    description: 'Can view everything and change nothing.',
    permissions: reads,
  },
];
