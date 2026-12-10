import { Module } from '@nestjs/common';
import { BackupMonitorService } from './backup-monitor.service';

@Module({
  providers: [BackupMonitorService],
  exports: [BackupMonitorService],
})
export class BackupsModule {}
