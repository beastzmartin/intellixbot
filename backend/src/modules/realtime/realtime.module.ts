import { Module, forwardRef } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule } from '@nestjs/config';
import { EventsModule } from '../events/events.module';
import { ProjectsModule } from '../projects/projects.module';
import { SubscriptionService } from './services/subscription.service';
import { PresenceService } from './services/presence.service';
import { RealtimeGateway } from './gateways/realtime.gateway';

@Module({
  imports: [
    ConfigModule,
    EventsModule,
    forwardRef(() => ProjectsModule),
    JwtModule.register({}),
  ],
  providers: [SubscriptionService, PresenceService, RealtimeGateway],
  exports: [SubscriptionService, PresenceService, RealtimeGateway],
})
export class RealtimeModule {}
