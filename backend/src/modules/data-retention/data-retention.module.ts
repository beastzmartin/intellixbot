import { Module } from '@nestjs/common';
import { BackupsModule } from '../backups/backups.module';
import { DataRetentionController } from './data-retention.controller';
import { DataRetentionService } from './data-retention.service';

@Module({
  imports: [BackupsModule],
  controllers: [DataRetentionController],
  providers: [DataRetentionService],
  exports: [DataRetentionService],
})
export class DataRetentionModule {}
