export interface AdminNavItem {
  path: string;
  name: string;
  icon: string;
  permission: string;
}
export interface AdminNavGroup {
  name: string;
  items: AdminNavItem[];
}

const i = (path: string, name: string, icon: string, permission: string): AdminNavItem => ({ path, name, icon, permission });

/** Each entry is a working page. Entries the administrator's role cannot read are not shown. */
export const ADMIN_NAV: AdminNavGroup[] = [
  {
    name: 'Overview',
    items: [
      i('', 'Dashboard', 'LayoutDashboard', 'analytics.read'),
      i('analytics', 'Analytics', 'BarChart3', 'analytics.read'),
      i('health', 'System Health', 'Activity', 'health.read'),
    ],
  },
  {
    name: 'Customers',
    items: [
      i('users', 'All Users', 'Users', 'users.read'),
      i('workspaces', 'Workspaces', 'Building2', 'workspaces.read'),
      i('personal-workspaces', 'Personal Workspaces', 'Lock', 'workspaces.read'),
      i('customers', 'Customer Directory', 'Contact', 'customers.read'),
      i('invitations', 'Invitations', 'MailPlus', 'users.read'),
      i('suspended', 'Suspended Accounts', 'Ban', 'users.read'),
    ],
  },
  {
    // One Billing Console (Master Prompt 02 §18). Paths are unchanged, so bookmarked URLs keep working.
    name: 'Billing Console',
    items: [
      i('billing', 'Billing Overview', 'LayoutDashboard', 'analytics.read'),
      i('billing/revenue', 'Revenue', 'LineChart', 'analytics.read'),
      i('plans', 'Subscription Plans', 'Layers', 'plans.read'),
      i('billing/modules', 'Modules & Pricing', 'Package', 'plans.read'),
      i('subscriptions', 'Subscriptions', 'Repeat', 'subscriptions.read'),
      i('payments', 'Orders & Payments', 'CreditCard', 'payments.read'),
      i('invoices', 'Invoices', 'FileText', 'payments.read'),
      i('billing/verifications', 'Payment Verification', 'BadgeCheck', 'payments.read'),
      i('wallets', 'Wallets & Credits', 'Wallet', 'wallets.read'),
      i('usage', 'Usage & Limits', 'Gauge', 'usage.read'),
      i('ai/billing', 'AI Credits & Billing', 'Receipt', 'ai.read'),
      i('coupons', 'Coupons & Discounts', 'Ticket', 'coupons.read'),
      i('affiliates', 'Affiliates', 'Share2', 'affiliates.read'),
      i('billing/reconciliation', 'Reconciliation & Audit', 'Scale', 'payments.read'),
      i('billing/methods', 'Payment Methods', 'Landmark', 'payments.read'),
      i('billing/settings', 'Billing Settings', 'SlidersHorizontal', 'settings.read'),
    ],
  },
  {
    name: 'AI Control Center',
    items: [
      i('ai', 'AI Overview', 'Gauge', 'ai.read'),
      i('ai/connections', 'Providers & Health', 'KeyRound', 'ai.read'),
      i('ai/models', 'Models & Routing', 'Cpu', 'ai.read'),
      i('ai/features', 'Feature Controls', 'ToggleRight', 'ai.read'),
      i('ai/workspaces', 'Workspaces & BYOK', 'Building2', 'ai.read'),
      i('ai/usage', 'Usage & Costs', 'ChartLine', 'ai.read'),
      i('ai/limits', 'Limits & Policies', 'Scale', 'ai.read'),
      i('ai/prompts', 'Prompt Templates', 'FileCode', 'ai.read'),
      i('ai/logs', 'Logs & Security Audit', 'ListTree', 'ai.read'),
      i('ai/testing', 'Testing Playground', 'FlaskConical', 'ai.read'),
    ],
  },
  {
    name: 'Platform Management',
    items: [
      i('modules', 'Modules', 'Blocks', 'flags.read'),
      i('flags', 'Feature Flags', 'Flag', 'flags.read'),
      i('attendance', 'Attendance Governance', 'Clock', 'settings.read'),
      i('integrations', 'Integrations & API', 'Plug', 'integrations.read'),
      i('integrations-hub', 'Integrations Hub', 'Cable', 'integrations.read'),
      i('location-intelligence', 'Location Intelligence', 'MapPinned', 'flags.read'),
      i('whatsapp', 'WhatsApp Management', 'MessageCircle', 'integrations.read'),
      i('email', 'Email Management', 'Mail', 'integrations.read'),
      i('announcements', 'Announcements', 'Megaphone', 'announcements.read'),
      i('notification-management', 'Notification Management', 'BellRing', 'notifications.read'),
      i('automations', 'Automations', 'Workflow', 'automations.read'),
      i('notifications', 'Announcement Logs', 'Bell', 'announcements.read'),
      i('tickets', 'Support Tickets', 'LifeBuoy', 'support.read'),
    ],
  },
  {
    name: 'Infrastructure',
    items: [i('infrastructure/databases', 'Databases', 'Database', 'databases.read')],
  },
  {
    name: 'Administration',
    items: [
      i('team', 'Admin Team', 'ShieldCheck', 'admins.read'),
      i('roles', 'Roles & Permissions', 'KeyRound', 'admins.read'),
      i('audit', 'Audit Logs', 'ScrollText', 'audit.read'),
      i('jobs', 'Background Jobs', 'Cog', 'jobs.read'),
      i('configuration', 'System Configuration', 'SlidersHorizontal', 'settings.read'),
      i('authentication', 'Authentication & Auth', 'Lock', 'settings.read'),
      i('security', 'Security', 'Shield', 'security.read'),
      i('maintenance', 'Maintenance', 'Wrench', 'settings.read'),
      i('settings', 'Platform Settings', 'Settings', 'settings.read'),
    ],
  },
];

export function visibleNav(permissions: string[]): AdminNavGroup[] {
  return ADMIN_NAV.map((g) => ({ ...g, items: g.items.filter((x) => permissions.includes(x.permission)) })).filter((g) => g.items.length);
}

export const findNav = (path: string): AdminNavItem | undefined => {
  const normalized = path === 'settings/integrations' ? 'integrations' : path;
  return ADMIN_NAV.flatMap((g) => g.items).find((x) => x.path === normalized);
};
