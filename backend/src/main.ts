import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import * as cookieParser from 'cookie-parser';
import * as express from 'express';
import type { Response } from 'express';
import { isOriginExplicitlyAllowed, parseCorsAllowedOrigins } from './config/cors-policy.util';
import { isLocalRuntime } from './config/runtime-mode';
import * as fs from 'fs';
import * as path from 'path';

import { AppModule } from './app.module';
import { getReleaseMetadata } from './config/release-metadata';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { TransformResponseInterceptor } from './common/interceptors/transform-response.interceptor';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';

async function bootstrap() {
  const logger = new Logger('Bootstrap');

  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
  });

  const configService = app.get(ConfigService);

  // Behind a reverse proxy, per-IP abuse limits need the real client address
  const trustProxy = process.env.TRUST_PROXY;
  if (trustProxy) {
    app
      .getHttpAdapter()
      .getInstance()
      .set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
  }

  // Support multi-file media/voice-note uploads up to 50MB base64 envelopes
  app.use(
    express.json({
      limit: '50mb',
      // Payment webhooks are verified against the exact bytes the provider signed
      verify: (req: express.Request & { rawBody?: Buffer }, _res, buf) => {
        if (req.originalUrl?.includes('/payments/webhooks/') || req.originalUrl?.includes('/webhooks/')) {
          req.rawBody = Buffer.from(buf);
        }
      },
    }),
  );
  app.use(express.urlencoded({ limit: '50mb', extended: true }));

  // Parse incoming cookies (for HttpOnly access_token and refresh_token)
  app.use(cookieParser());

  // Security Headers via Helmet
  const docsEnabled = configService.get<boolean>('app.swagger.enabled', true);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: [`'self'`],
          scriptSrc: [`'self'`],
          styleSrc: docsEnabled ? [`'self'`, `'unsafe-inline'`] : [`'self'`],
          imgSrc: docsEnabled ? [`'self'`, 'data:', 'validator.swagger.io'] : [`'self'`, 'data:'],
          connectSrc: [`'self'`],
          objectSrc: [`'none'`],
          baseUri: [`'self'`],
          frameAncestors: [`'none'`],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );

  // CORS Policy Configuration — reject wildcard origins with credentials and fail closed when unconfigured
  const configuredCorsOrigins = configService.get<string[]>('app.cors.allowedOrigins', []);
  const allowedOrigins = configuredCorsOrigins.filter((o) => o && o !== '*' && !o.includes('*'));
  if (!isLocalRuntime() && allowedOrigins.length === 0) {
    logger.warn('CORS_ALLOWED_ORIGINS is empty outside local development — all browser cross-origin requests will be rejected.');
  }
  const allowCredentials = configService.get<boolean>('app.cors.credentials', true);

  app.enableCors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like native mobile apps, curl, server-to-server)
      if (!origin) return callback(null, true);

      const effectiveAllowed =
        allowedOrigins.length > 0
          ? allowedOrigins
          : parseCorsAllowedOrigins(process.env.CORS_ALLOWED_ORIGINS, { throwOnInvalid: false });

      if (isOriginExplicitlyAllowed(origin, effectiveAllowed)) {
        callback(null, true);
      } else {
        logger.warn(`CORS rejected origin: ${origin}`);
        callback(null, false);
      }
    },
    credentials: allowCredentials,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Origin',
      'X-Requested-With',
      'Content-Type',
      'Accept',
      'Authorization',
      'x-request-id',
      'Idempotency-Key',
      'x-device-id',
    ],
    exposedHeaders: ['x-request-id', 'Content-Disposition'],
  });

  // Global Routing Prefix: /api/v1
  const apiPrefix = configService.get<string>('app.apiPrefix', 'api');
  const apiVersion = configService.get<string>('app.apiVersion', 'v1');
  const globalPrefix = `${apiPrefix}/${apiVersion}`;
  app.setGlobalPrefix(globalPrefix);

  // Global DTO Validation Pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  // Global Response Envelope & Exception Interceptors
  app.useGlobalInterceptors(new LoggingInterceptor(), new TransformResponseInterceptor());
  app.useGlobalFilters(new HttpExceptionFilter());

  // Graceful shutdown lifecycle hooks
  app.enableShutdownHooks();

  // OpenAPI (Swagger) Documentation Setup
  const swaggerEnabled = configService.get<boolean>('app.swagger.enabled', true);
  if (swaggerEnabled) {
    const swaggerPath = configService.get<string>('app.swagger.path', '/api/docs');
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
      .addTag(
        'Account Security',
        'Login methods, password, two-factor authentication, step-up, and security activity',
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
      .addTag('Productivity & Views', 'Personal task feeds, saved views, search and dashboard metrics')
      .addTag('Departments', 'Organizational departments, team hierarchy, and department tasks')
      .addTag('Health & Monitoring', 'Liveness, readiness, and dependency health checks')
      .addTag('System Information', 'Core service information and platform state')
      .build();

    const document = SwaggerModule.createDocument(app, options);
    SwaggerModule.setup(swaggerPath, app, document, {
      swaggerOptions: {
        persistAuthorization: true,
      },
    });

    // Export contract to contracts/api/openapi.json
    try {
      const contractsDir = path.resolve(__dirname, '../../contracts/api');
      if (fs.existsSync(contractsDir)) {
        fs.writeFileSync(
          path.join(contractsDir, 'openapi.json'),
          JSON.stringify(document, null, 2),
        );
        logger.log(`Exported OpenAPI specification to contracts/api/openapi.json`);
      }
    } catch (err) {
      logger.warn(`Could not export openapi.json to contracts/: ${(err as Error).message}`);
    }

    logger.log(`Swagger documentation running at: ${swaggerPath}`);
  }

  // Root redirect to interactive Swagger API documentation for localhost convenience
  const httpAdapter = app.getHttpAdapter();
  httpAdapter.get('/', (req: unknown, res: Response) => {
    res.redirect('/api/docs');
  });

  const port = configService.get<number>('app.port', 4000);
  const host = configService.get<string>('app.host', '0.0.0.0');

  await app.listen(port, host);
  logger.log(
    `🚀 ATMP Backend running on http://${host}:${port}/${globalPrefix} [${process.env.NODE_ENV || 'development'}]`,
  );
}

bootstrap();
