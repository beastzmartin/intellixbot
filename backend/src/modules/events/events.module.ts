import { Module, Global } from '@nestjs/common';
import { OutboxService } from './services/outbox.service';

@Global()
@Module({
  providers: [OutboxService],
  exports: [OutboxService],
})
export class EventsModule {}
