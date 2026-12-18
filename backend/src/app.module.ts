import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { SessionThrottlerGuard } from './common/guards/session-throttler.guard';
import { APP_GUARD } from '@nestjs/core';

import { appConfig } from './config/app.config';
import { databaseConfig } from './config/database.config';
import { redisConfig } from './config/redis.config';
import { authConfig } from './config/auth.config';
import { intellixConfig } from './config/intellix.config';
import { validateEnvironment } from './config/env.validation';

import { AuthRequestMiddleware } from './modules/auth/middleware';
import { RequestIdMiddleware } from './common/middleware/request-id.middleware';
import { DatabaseModule } from './core/database/database.module';
import { CacheModule } from './core/cache/cache.module';
import { RedisThrottlerStorage } from './core/cache/redis-throttler.storage';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { HealthModule } from './modules/health/health.module';
import { SystemModule } from './modules/system/system.module';
import { RbacModule } from './modules/rbac/rbac.module';
import { WorkspacesModule } from './modules/workspaces/workspaces.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { TeamsModule } from './modules/teams/teams.module';
import { InvitationsModule } from './modules/invitations/invitations.module';
import { UserContextModule } from './modules/user-context/user-context.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { FoldersModule } from './modules/folders/folders.module';
import { TaskListsModule } from './modules/task-lists/task-lists.module';
import { TaskStatusesModule } from './modules/task-statuses/task-statuses.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { ChecklistsModule } from './modules/checklists/checklists.module';
import { LabelsModule } from './modules/labels/labels.module';
import { CustomFieldsModule } from './modules/custom-fields/custom-fields.module';
import { TaskRelationsModule } from './modules/task-relations/task-relations.module';
import { TimeTrackingModule } from './modules/time-tracking/time-tracking.module';
import { ProductivityViewsModule } from './modules/productivity-views/productivity-views.module';
import { DepartmentsModule } from './modules/departments/departments.module';
import { EventsModule } from './modules/events/events.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ClientsModule } from './modules/clients/clients.module';
import { AutomationsModule } from './modules/automations/automations.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { WorkloadModule } from './modules/workload/workload.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { DashboardsModule } from './modules/dashboards/dashboards.module';
import { ReportsModule } from './modules/reports/reports.module';
import { TaskSettingsModule } from './modules/task-settings/task-settings.module';
import { HrModule } from './modules/hr/hr.module';
import { HrmsModule } from './modules/hrms/hrms.module';
import { PeopleModule } from './modules/people/people.module';
import { SaasCoreModule } from './modules/saas/core/saas-core.module';
import { SaasModule } from './modules/saas/saas.module';
import { ActivityModule } from './modules/activity/activity.module';
import { PlatformIntegrationsModule } from './modules/integrations/integrations.module';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { LocationIntelligenceModule } from './modules/location-intelligence/location-intel.module';
import { BackupsModule } from './modules/backups/backups.module';
import { DatabasesModule } from './modules/infrastructure/databases/databases.module';
import { IdeasModule } from './modules/ideas/ideas.module';
import { IntegrationsHubModule } from './modules/integrations-hub/integrations-hub.module';
import { AiModule } from './modules/ai/ai.module';
import { ResourcesModule } from './modules/resources/resources.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { TemplatesModule } from './modules/resources/templates/templates.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, databaseConfig, redisConfig, authConfig, intellixConfig],
      validate: validateEnvironment,
      envFilePath: ['.env', '.env.local'],
    }),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule, CacheModule],
      inject: [ConfigService, RedisThrottlerStorage],
      useFactory: (config: ConfigService, storage: RedisThrottlerStorage) => ({
        storage,
        throttlers: [
          {
            ttl: config.get<number>('app.throttle.ttlMs', 60_000),
            limit: config.get<number>('app.throttle.limit', 120),
          },
        ],
      }),
    }),
    DatabaseModule,
    CacheModule,
    AuditModule,
    SaasCoreModule,
    AuthModule,
    PlatformIntegrationsModule,
    UsersModule,
    HealthModule,
    SystemModule,
    RbacModule,
    WorkspacesModule,
    OrganizationsModule,
    TeamsModule,
    InvitationsModule,
    UserContextModule,
    ProjectsModule,
    FoldersModule,
    TaskListsModule,
    TaskStatusesModule,
    TasksModule,
    ChecklistsModule,
    LabelsModule,
    CustomFieldsModule,
    TaskRelationsModule,
    TimeTrackingModule,
    ProductivityViewsModule,
    DepartmentsModule,
    EventsModule,
    RealtimeModule,
    NotificationsModule,
    ClientsModule,
    AutomationsModule,
    ApprovalsModule,
    WorkloadModule,
    AnalyticsModule,
    DashboardsModule,
    ReportsModule,
    TaskSettingsModule,
    HrModule,
    HrmsModule,
    PeopleModule,
    ActivityModule,
    SaasModule,
    IdeasModule,
    IntegrationsHubModule,
    AiModule,
    OnboardingModule,
    LocationIntelligenceModule,
    BackupsModule,
    DatabasesModule,
    ResourcesModule,
    InventoryModule,
    TemplatesModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: SessionThrottlerGuard,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestIdMiddleware, AuthRequestMiddleware).forRoutes('*');
  }
}
