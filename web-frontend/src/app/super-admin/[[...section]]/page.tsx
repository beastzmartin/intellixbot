'use client';

import React from 'react';
import { useParams } from 'next/navigation';
import { useAdminAccess } from '@/components/admin/AdminShell';
import { PageHeader } from '@/components/admin/kit';
import { Notice } from '@/components/auth/AuthShell';
import { findNav } from '@/lib/admin/navigation';
import { CustomersPage, InvitationsPage, UsersPage, WorkspacesPage } from '@/components/admin/pages/accounts';
import { AffiliatesPage, CouponsPage, InvoicesPage, PaymentsPage, PlansPage, SubscriptionsPage, UsagePage, WalletsPage } from '@/components/admin/pages/commerce';
import { AnnouncementsPage, AuditPage, ConfigurationPage, FlagsPage, JobsPage, MaintenancePage, MessagingPage, NotificationsPage, PlatformSettingsPage, RolesPage, SecurityPage, TeamPage, TicketsPage } from '@/components/admin/pages/operations';
import { NotificationManagementPage } from '@/components/admin/pages/notification-management';
import { IntegrationsPage } from '@/components/admin/pages/integrations';
import { IntegrationsHubPage } from '@/components/admin/pages/integrations-hub';
import { AuthenticationPage } from '@/components/admin/pages/authentication';
import { AnalyticsPage, DashboardPage, HealthPage } from '@/components/admin/pages/overview';
import { BillingModulesPage, BillingSettingsPage, PaymentMethodsPage, RevenuePage, VerificationsPage } from '@/components/admin/pages/billing';

const PAGES: Record<string, React.ReactNode> = {
  '': <DashboardPage />,
  analytics: <AnalyticsPage />,
  health: <HealthPage />,
  users: <UsersPage />,
  suspended: <UsersPage suspended />,
  workspaces: <WorkspacesPage />,
  'personal-workspaces': <WorkspacesPage personal />,
  customers: <CustomersPage />,
  invitations: <InvitationsPage />,
  'billing/verifications': <VerificationsPage />,
  'billing/revenue': <RevenuePage />,
  'billing/modules': <BillingModulesPage />,
  'billing/methods': <PaymentMethodsPage />,
  'billing/settings': <BillingSettingsPage />,
  plans: <PlansPage />,
  subscriptions: <SubscriptionsPage />,
  payments: <PaymentsPage />,
  invoices: <InvoicesPage />,
  coupons: <CouponsPage />,
  wallets: <WalletsPage />,
  usage: <UsagePage />,
  affiliates: <AffiliatesPage />,
  modules: <FlagsPage modules />,
  flags: <FlagsPage />,
  integrations: <IntegrationsPage />,
  'settings/integrations': <IntegrationsPage />,
  'integrations-hub': <IntegrationsHubPage />,
  whatsapp: <MessagingPage channel="whatsapp" />,
  email: <MessagingPage channel="email" />,
  announcements: <AnnouncementsPage />,
  'notification-management': <NotificationManagementPage />,
  notifications: <NotificationsPage />,
  tickets: <TicketsPage />,
  team: <TeamPage />,
  roles: <RolesPage />,
  audit: <AuditPage />,
  jobs: <JobsPage />,
  configuration: <ConfigurationPage />,
  authentication: <AuthenticationPage />,
  security: <SecurityPage />,
  maintenance: <MaintenancePage />,
  settings: <PlatformSettingsPage />,
};

export default function SuperAdminPage() {
  const params = useParams<{ section?: string[] }>();
  const { can } = useAdminAccess();
  const path = (params?.section || []).join('/');
  const nav = findNav(path);
  if (!nav || !PAGES[path]) return <PageHeader title="Page not found" hint="Choose a page from the menu." />;
  if (!can(nav.permission)) {
    return (
      <>
        <PageHeader title={nav.name} />
        <Notice tone="info">Your administrator role does not include this page.</Notice>
      </>
    );
  }
  return <React.Fragment key={path}>{PAGES[path]}</React.Fragment>;
}
