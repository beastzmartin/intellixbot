import { Module } from '@nestjs/common';
import { SystemController } from './system.controller';
import { AdminSeedService } from './services/admin-seed.service';

@Module({
  controllers: [SystemController],
  providers: [AdminSeedService],
  exports: [AdminSeedService],
})
export class SystemModule {}
