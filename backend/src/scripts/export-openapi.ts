import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as fs from 'fs';
import * as path from 'path';
import { AppModule } from '../app.module';
import { getReleaseMetadata } from '../config/release-metadata';

async function generateOpenApi() {
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1');

  const options = new DocumentBuilder()
    .setTitle('Advanced Task Management Platform (ATMP) API')
    .setDescription(
      'Authoritative Centralized Backend REST API specification for Web, Android, and iOS clients.',
    )
    .setVersion(getReleaseMetadata().version)
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Enter your session access token',
      },
      'JWT-Auth',
    )
    .addTag(
      'Authentication & Sessions',
      'WhatsApp OTP login, verification, token rotation, and multi-device sessions',
    )
    .addTag('User Profile & Onboarding', 'Authenticated user profile and onboarding setup')
    .addTag('Organizations', 'Enterprise organization lifecycle, settings, and memberships')
    .addTag('Workspaces', 'Personal, team, and organization workspace management')
    .addTag('Teams', 'Organizational functional teams and member groupings')
    .addTag('Invitations', 'Mobile number-based member invitations and acceptance')
    .addTag('Roles & Permissions (RBAC)', 'Permission catalog and custom role administration')
    .addTag(
      'User Context & Workspace Switching',
      'Current user tenant context and workspace switching',
    )
    .addTag('Projects', 'Project lifecycle, settings, and task statistics')
    .addTag('Folders', 'Folder hierarchy and organization (nested up to 5 levels)')
    .addTag('Task Lists', 'Task lists and personal quick capture Inbox')
    .addTag('Task Statuses', 'Custom workflow statuses with semantic categories')
    .addTag('Tasks', 'Core tasks, subtasks, assignments, bulk operations, and advanced querying')
    .addTag('Checklists', 'Task checklists, items, and progress roll-up')
    .addTag('Labels', 'Reusable workspace tags and labels')
    .addTag('Custom Fields', 'Typed custom field definitions and task values')
    .addTag('Task Dependencies & Relationships', 'Task dependency constraints and relationships')
    .addTag('Time Tracking', 'Server-authoritative timer tracking and manual logs')
    .addTag('Workload Management', 'Team workload balance, criteria thresholds, and capacity planning')
    .addTag('Task Settings', 'Centralized hierarchical workspace task configuration engine')
    .addTag('Productivity & Views', 'Personal task feeds, saved views, search and dashboard metrics')
    .addTag('Departments', 'Organizational departments, team hierarchy, and department tasks')
    .addTag('Health & Monitoring', 'Liveness, readiness, and dependency health checks')
    .addTag('System Information', 'Core service information and platform state')
    .build();

  const document = SwaggerModule.createDocument(app, options);
  const outputPath = path.resolve(__dirname, '../../../contracts/api/openapi.json');
  fs.writeFileSync(outputPath, JSON.stringify(document, null, 2));
  console.log(`OpenAPI schema successfully written to ${outputPath}`);
  await app.close();
  process.exit(0);
}

generateOpenApi().catch((err) => {
  console.error(err);
  process.exit(1);
});
