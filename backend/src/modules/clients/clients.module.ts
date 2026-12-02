import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { Module, forwardRef } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { InvitationsModule } from '../invitations/invitations.module';
import { TaskStatusesModule } from '../task-statuses/task-statuses.module';
import { ProjectsModule } from '../projects/projects.module';
import { ClientsController } from './controllers/clients.controller';
import { ClientsService } from './services/clients.service';
import { ProjectClientsService } from './services/project-clients.service';
import { ClientPortalService } from './services/client-portal.service';

@Module({
  imports: [
    forwardRef(() => CustomFieldsModule),
    AuthModule,
    forwardRef(() => InvitationsModule),
    TaskStatusesModule,
    forwardRef(() => ProjectsModule),
  ],
  controllers: [ClientsController],
  providers: [ClientsService, ProjectClientsService, ClientPortalService],
  exports: [ClientsService, ProjectClientsService, ClientPortalService],
})
export class ClientsModule {}
