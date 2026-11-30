import { Module, forwardRef } from '@nestjs/common';
import { InvitationsService } from './services/invitations.service';
import { EmailService } from './services/email.service';
import { InvitationsController } from './controllers/invitations.controller';
import { AuthModule } from '../auth/auth.module';
import { HrModule } from '../hr/hr.module';
import { ClientsModule } from '../clients/clients.module';

@Module({
  imports: [AuthModule, HrModule, forwardRef(() => ClientsModule)],
  controllers: [InvitationsController],
  providers: [InvitationsService, EmailService],
  exports: [InvitationsService, EmailService],
})
export class InvitationsModule {}
