import { Global, Module } from '@nestjs/common';
import { AuthorizationService } from './services/authorization.service';
import { RbacSeedService } from './services/rbac-seed.service';
import { RolesService } from './services/roles.service';
import { TenantSecurityService } from './services/tenant-security.service';
import { RbacController } from './controllers/rbac.controller';
import { PermissionGuard } from './guards/permission.guard';

@Global()
@Module({
  controllers: [RbacController],
  providers: [AuthorizationService, RbacSeedService, RolesService, TenantSecurityService, PermissionGuard],
  exports: [AuthorizationService, RbacSeedService, RolesService, TenantSecurityService, PermissionGuard],
})
export class RbacModule {}
