import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { HrModule } from '../hr/hr.module';
import { InvitationsModule } from '../invitations/invitations.module';
import { ProjectsModule } from '../projects/projects.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ActivationController } from './controllers/activation.controller';
import { PeopleController } from './controllers/people.controller';
import { TeamAccessController } from './controllers/team-access.controller';
import { AccountActivationService } from './services/account-activation.service';
import { AccountProvisioningService } from './services/account-provisioning.service';
import { PeopleDirectoryService } from './services/people-directory.service';
import { TeamAccessService } from './services/team-access.service';

/** Coordinates the existing invitation, employee, client, and workspace services. Owns no copies. */
@Module({
  imports: [InvitationsModule, HrModule, ClientsModule, ProjectsModule, WorkspacesModule],
  controllers: [PeopleController, ActivationController, TeamAccessController],
  providers: [AccountProvisioningService, AccountActivationService, PeopleDirectoryService, TeamAccessService],
})
export class PeopleModule {}
