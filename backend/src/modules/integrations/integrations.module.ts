import { Global, Module } from '@nestjs/common';
import { FilesController } from './files.controller';
import { GoogleMapsService } from './google-maps.service';
import { PlatformIntegrationsService } from './platform-integrations.service';
import { PlatformStorageService } from './platform-storage.service';

@Global()
@Module({
  controllers: [FilesController],
  providers: [
    PlatformIntegrationsService,
    PlatformStorageService,
    GoogleMapsService,
  ],
  exports: [
    PlatformIntegrationsService,
    PlatformStorageService,
    GoogleMapsService,
  ],
})
export class PlatformIntegrationsModule {}
