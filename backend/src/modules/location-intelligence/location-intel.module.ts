import { Module, OnModuleInit, Optional, forwardRef } from '@nestjs/common';
import { HrModule } from '../hr/hr.module';
import { PlatformIntegrationsModule } from '../integrations/integrations.module';
import { NotificationRegistryService } from '../notifications/services/notification-registry.service';
import { TasksModule } from '../tasks/tasks.module';
import { LOCATION_NOTIFICATION_EVENTS } from './location-intel.notifications';
import {
  LocationIntelController,
  PlatformLocationIntelController,
  TaskLocationIntelController,
} from './location-intel.controller';
import { GeofenceService } from './services/geofence.service';
import { LocationAccessService } from './services/location-access.service';
import { LocationAdminService } from './services/location-admin.service';
import { LocationGeocodingService } from './services/location-geocoding.service';
import { LocationQuotaService } from './services/location-quota.service';
import { LocationGoogleService } from './services/location-google.service';
import { LocationIngestService } from './services/location-ingest.service';
import { LocationInsightsService } from './services/location-insights.service';
import { LocationOperationsService } from './services/location-operations.service';
import { LocationPlatformService } from './services/location-platform.service';
import { LocationRetentionService } from './services/location-retention.service';
import { TrackingPolicyService } from './services/tracking-policy.service';

/**
 * Location Intelligence & Workforce Tracking. A separate module: its own availability switch
 * (platform → workspace), permissions (location_intel.*), API, dashboards and settings.
 * See docs/product/LOCATION_INTELLIGENCE_REPORT.md.
 */
@Module({
  imports: [forwardRef(() => HrModule), TasksModule, PlatformIntegrationsModule],
  controllers: [LocationIntelController, TaskLocationIntelController, PlatformLocationIntelController],
  providers: [
    LocationAccessService,
    TrackingPolicyService,
    GeofenceService,
    LocationIngestService,
    LocationAdminService,
    LocationInsightsService,
    LocationOperationsService,
    LocationGeocodingService,
    LocationQuotaService,
    LocationGoogleService,
    LocationPlatformService,
    LocationRetentionService,
  ],
  exports: [
    LocationAccessService,
    TrackingPolicyService,
    LocationAdminService,
    LocationInsightsService,
    LocationOperationsService,
  ],
})
export class LocationIntelligenceModule implements OnModuleInit {
  constructor(@Optional() private readonly registry?: NotificationRegistryService) {}

  onModuleInit() {
    this.registry?.registerModuleEvents(LOCATION_NOTIFICATION_EVENTS);
  }
}
