'use client';

import React from 'react';
import { useParams } from 'next/navigation';
import { useAdminAccess } from '@/components/admin/AdminShell';
import { PageHeader } from '@/components/admin/kit';
import { Notice } from '@/components/auth/AuthShell';
import { findNav } from '@/lib/admin/navigation';
import dynamic from 'next/dynamic';
import { PageLoader } from '@/components/loading/PageLoader';

// Each admin page downloads only when opened (the menu has ~60 pages).
const CustomersPage = dynamic(() => import('@/components/admin/pages/accounts').then((m) => m.CustomersPage), { loading: () => <PageLoader variant="page" /> });
const InvitationsPage = dynamic(() => import('@/components/admin/pages/accounts').then((m) => m.InvitationsPage), { loading: () => <PageLoader variant="page" /> });
const UsersPage = dynamic(() => import('@/components/admin/pages/accounts').then((m) => m.UsersPage), { loading: () => <PageLoader variant="page" /> });
const WorkspacesPage = dynamic(() => import('@/components/admin/pages/accounts').then((m) => m.WorkspacesPage), { loading: () => <PageLoader variant="page" /> });
import { BILLING_CONSOLE_PATHS, BillingConsoleBar } from '@/components/admin/pages/billing-console';
const AffiliatesPage = dynamic(() => import('@/components/admin/pages/commerce').then((m) => m.AffiliatesPage), { loading: () => <PageLoader variant="page" /> });
const CouponsPage = dynamic(() => import('@/components/admin/pages/commerce').then((m) => m.CouponsPage), { loading: () => <PageLoader variant="page" /> });
const InvoicesPage = dynamic(() => import('@/components/admin/pages/commerce').then((m) => m.InvoicesPage), { loading: () => <PageLoader variant="page" /> });
const PaymentsPage = dynamic(() => import('@/components/admin/pages/commerce').then((m) => m.PaymentsPage), { loading: () => <PageLoader variant="page" /> });
const PlansPage = dynamic(() => import('@/components/admin/pages/commerce').then((m) => m.PlansPage), { loading: () => <PageLoader variant="page" /> });
const SubscriptionsPage = dynamic(() => import('@/components/admin/pages/commerce').then((m) => m.SubscriptionsPage), { loading: () => <PageLoader variant="page" /> });
const UsagePage = dynamic(() => import('@/components/admin/pages/commerce').then((m) => m.UsagePage), { loading: () => <PageLoader variant="page" /> });
const WalletsPage = dynamic(() => import('@/components/admin/pages/commerce').then((m) => m.WalletsPage), { loading: () => <PageLoader variant="page" /> });
const AnnouncementsPage = dynamic(() => import('@/components/admin/pages/operations').then((m) => m.AnnouncementsPage), { loading: () => <PageLoader variant="page" /> });
const AuditPage = dynamic(() => import('@/components/admin/pages/operations').then((m) => m.AuditPage), { loading: () => <PageLoader variant="page" /> });
const ConfigurationPage = dynamic(() => import('@/components/admin/pages/operations').then((m) => m.ConfigurationPage), { loading: () => <PageLoader variant="page" /> });
const FlagsPage = dynamic(() => import('@/components/admin/pages/operations').then((m) => m.FlagsPage), { loading: () => <PageLoader variant="page" /> });
const JobsPage = dynamic(() => import('@/components/admin/pages/operations').then((m) => m.JobsPage), { loading: () => <PageLoader variant="page" /> });
const MaintenancePage = dynamic(() => import('@/components/admin/pages/operations').then((m) => m.MaintenancePage), { loading: () => <PageLoader variant="page" /> });
const MessagingPage = dynamic(() => import('@/components/admin/pages/operations').then((m) => m.MessagingPage), { loading: () => <PageLoader variant="page" /> });
const AutomationsAdminPage = dynamic(() => import('@/components/admin/pages/automations').then((m) => m.AutomationsAdminPage), { loading: () => <PageLoader variant="page" /> });
const NotificationsPage = dynamic(() => import('@/components/admin/pages/operations').then((m) => m.NotificationsPage), { loading: () => <PageLoader variant="page" /> });
const PlatformSettingsPage = dynamic(() => import('@/components/admin/pages/operations').then((m) => m.PlatformSettingsPage), { loading: () => <PageLoader variant="page" /> });
const RolesPage = dynamic(() => import('@/components/admin/pages/operations').then((m) => m.RolesPage), { loading: () => <PageLoader variant="page" /> });
const SecurityPage = dynamic(() => import('@/components/admin/pages/operations').then((m) => m.SecurityPage), { loading: () => <PageLoader variant="page" /> });
const TeamPage = dynamic(() => import('@/components/admin/pages/operations').then((m) => m.TeamPage), { loading: () => <PageLoader variant="page" /> });
const TicketsPage = dynamic(() => import('@/components/admin/pages/operations').then((m) => m.TicketsPage), { loading: () => <PageLoader variant="page" /> });
const NotificationManagementPage = dynamic(() => import('@/components/admin/pages/notification-management').then((m) => m.NotificationManagementPage), { loading: () => <PageLoader variant="page" /> });
const IntegrationsPage = dynamic(() => import('@/components/admin/pages/integrations').then((m) => m.IntegrationsPage), { loading: () => <PageLoader variant="page" /> });
const IntegrationsHubPage = dynamic(() => import('@/components/admin/pages/integrations-hub').then((m) => m.IntegrationsHubPage), { loading: () => <PageLoader variant="page" /> });
const LocationIntelligenceAdminPage = dynamic(() => import('@/components/admin/pages/location-intelligence').then((m) => m.LocationIntelligenceAdminPage), { loading: () => <PageLoader variant="page" /> });
const AttendanceAdminPage = dynamic(() => import('@/components/admin/pages/attendance').then((m) => m.AttendanceAdminPage), { loading: () => <PageLoader variant="page" /> });
const AuthenticationPage = dynamic(() => import('@/components/admin/pages/authentication').then((m) => m.AuthenticationPage), { loading: () => <PageLoader variant="page" /> });
const AnalyticsPage = dynamic(() => import('@/components/admin/pages/overview').then((m) => m.AnalyticsPage), { loading: () => <PageLoader variant="page" /> });
const DashboardPage = dynamic(() => import('@/components/admin/pages/overview').then((m) => m.DashboardPage), { loading: () => <PageLoader variant="page" /> });
const HealthPage = dynamic(() => import('@/components/admin/pages/overview').then((m) => m.HealthPage), { loading: () => <PageLoader variant="page" /> });
const AiConnectionsPage = dynamic(() => import('@/components/admin/pages/ai-ops').then((m) => m.AiConnectionsPage), { loading: () => <PageLoader variant="page" /> });
const AiOverviewPage = dynamic(() => import('@/components/admin/pages/ai-ops').then((m) => m.AiOverviewPage), { loading: () => <PageLoader variant="page" /> });
const AiTestingPage = dynamic(() => import('@/components/admin/pages/ai-ops').then((m) => m.AiTestingPage), { loading: () => <PageLoader variant="page" /> });
const AiFeatureControlsPage = dynamic(() => import('@/components/admin/pages/ai-models').then((m) => m.AiFeatureControlsPage), { loading: () => <PageLoader variant="page" /> });
const AiModelsPage = dynamic(() => import('@/components/admin/pages/ai-models').then((m) => m.AiModelsPage), { loading: () => <PageLoader variant="page" /> });
const AiLogsPage = dynamic(() => import('@/components/admin/pages/ai-usage').then((m) => m.AiLogsPage), { loading: () => <PageLoader variant="page" /> });
const AiUsagePage = dynamic(() => import('@/components/admin/pages/ai-usage').then((m) => m.AiUsagePage), { loading: () => <PageLoader variant="page" /> });
const AiLimitsPage = dynamic(() => import('@/components/admin/pages/ai-limits').then((m) => m.AiLimitsPage), { loading: () => <PageLoader variant="page" /> });
const AiBillingPage = dynamic(() => import('@/components/admin/pages/ai-billing').then((m) => m.AiBillingPage), { loading: () => <PageLoader variant="page" /> });
const AiWorkspacesPage = dynamic(() => import('@/components/admin/pages/ai-workspaces').then((m) => m.AiWorkspacesPage), { loading: () => <PageLoader variant="page" /> });
const AiPromptsPage = dynamic(() => import('@/components/admin/pages/ai-prompts').then((m) => m.AiPromptsPage), { loading: () => <PageLoader variant="page" /> });
const DatabasesPage = dynamic(() => import('@/components/admin/pages/databases').then((m) => m.DatabasesPage), { loading: () => <PageLoader variant="page" /> });
const BillingModulesPage = dynamic(() => import('@/components/admin/pages/billing').then((m) => m.BillingModulesPage), { loading: () => <PageLoader variant="page" /> });
const BillingSettingsPage = dynamic(() => import('@/components/admin/pages/billing').then((m) => m.BillingSettingsPage), { loading: () => <PageLoader variant="page" /> });
const PaymentMethodsPage = dynamic(() => import('@/components/admin/pages/billing').then((m) => m.PaymentMethodsPage), { loading: () => <PageLoader variant="page" /> });
const RevenuePage = dynamic(() => import('@/components/admin/pages/billing').then((m) => m.RevenuePage), { loading: () => <PageLoader variant="page" /> });
const BillingOverviewPage = dynamic(() => import('@/components/admin/pages/billing-console').then((m) => m.BillingOverviewPage), { loading: () => <PageLoader variant="page" /> });
const ReconciliationPage = dynamic(() => import('@/components/admin/pages/billing-console').then((m) => m.ReconciliationPage), { loading: () => <PageLoader variant="page" /> });
const VerificationsPage = dynamic(() => import('@/components/admin/pages/billing').then((m) => m.VerificationsPage), { loading: () => <PageLoader variant="page" /> });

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
  billing: <BillingOverviewPage />,
  'billing/reconciliation': <ReconciliationPage />,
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
  'location-intelligence': <LocationIntelligenceAdminPage />,
  attendance: <AttendanceAdminPage />,
  whatsapp: <MessagingPage channel="whatsapp" />,
  email: <MessagingPage channel="email" />,
  announcements: <AnnouncementsPage />,
  'notification-management': <NotificationManagementPage />,
  notifications: <NotificationsPage />,
  automations: <AutomationsAdminPage />,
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
  ai: <AiOverviewPage />,
  'ai/connections': <AiConnectionsPage />,
  'ai/models': <AiModelsPage />,
  'ai/features': <AiFeatureControlsPage />,
  'ai/usage': <AiUsagePage />,
  'ai/limits': <AiLimitsPage />,
  'ai/billing': <AiBillingPage />,
  'ai/workspaces': <AiWorkspacesPage />,
  'ai/prompts': <AiPromptsPage />,
  'ai/logs': <AiLogsPage />,
  'ai/testing': <AiTestingPage />,
  'infrastructure/databases': <DatabasesPage />,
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
  return (
    <React.Fragment key={path}>
      {BILLING_CONSOLE_PATHS.has(path) && <BillingConsoleBar path={path} />}
      {PAGES[path]}
    </React.Fragment>
  );
}
