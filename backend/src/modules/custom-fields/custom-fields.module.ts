import { Module, forwardRef } from '@nestjs/common';
import { CustomFieldsController } from './controllers/custom-fields.controller';
import { CustomFieldsService } from './services/custom-fields.service';
import { ProjectsModule } from '../projects/projects.module';

@Module({
  imports: [forwardRef(() => ProjectsModule)],
  controllers: [CustomFieldsController],
  providers: [CustomFieldsService],
  exports: [CustomFieldsService],
})
export class CustomFieldsModule {}
