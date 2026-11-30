import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { DevFallbackStore } from './dev-fallback.store';

@Global()
@Module({
  providers: [PrismaService, DevFallbackStore],
  exports: [PrismaService, DevFallbackStore],
})
export class DatabaseModule {}
