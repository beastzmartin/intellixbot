import { Module } from '@nestjs/common';
import { UserContextService } from './services/user-context.service';
import { UserContextController } from './controllers/user-context.controller';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { InvitationsModule } from '../invitations/invitations.module';

@Module({
  imports: [WorkspacesModule, InvitationsModule],
  controllers: [UserContextController],
  providers: [UserContextService],
  exports: [UserContextService],
})
export class UserContextModule {}
