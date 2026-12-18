import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  validateSync,
} from 'class-validator';

export enum Environment {
  Development = 'development',
  Production = 'production',
  Test = 'test',
  Staging = 'staging',
}

export class EnvironmentVariables {
  /** Required: a process that does not say where it runs must not start with development behaviour. */
  @IsEnum(Environment, {
    message: 'NODE_ENV must be set to development, test, staging or production',
  })
  NODE_ENV!: Environment;

  @IsString()
  @IsNotEmpty()
  APP_NAME: string = 'task-management-backend';

  @IsString()
  @IsNotEmpty()
  APP_HOST: string = '0.0.0.0';

  @IsInt()
  @Min(1024)
  @Max(65535)
  @IsOptional()
  APP_PORT: number = 4000;

  @IsString()
  @IsNotEmpty()
  API_PREFIX: string = 'api';

  @IsString()
  @IsNotEmpty()
  API_VERSION: string = 'v1';

  @IsString()
  @IsOptional()
  APP_VERSION?: string;

  @IsString()
  @IsOptional()
  RELEASE_VERSION?: string;

  @IsString()
  @IsOptional()
  APP_COMMIT_SHA?: string;

  @IsString()
  @IsOptional()
  APP_BUILD_TIME?: string;

  @IsString()
  @IsOptional()
  RELEASE_STAGE?: string;

  @IsString()
  @IsNotEmpty()
  CORS_ALLOWED_ORIGINS: string = 'http://localhost:3000';

  @IsBoolean()
  @IsOptional()
  CORS_CREDENTIALS: boolean = true;

  /** Request-limit window in seconds (not milliseconds). */
  @IsInt()
  @Min(1)
  @Max(3600)
  @IsOptional()
  THROTTLE_TTL: number = 60;

  @IsInt()
  @Min(1)
  @IsOptional()
  THROTTLE_LIMIT: number = 120;

  @IsString()
  @IsNotEmpty()
  DATABASE_URL!: string;

  @IsString()
  @IsNotEmpty()
  REDIS_HOST: string = 'localhost';

  @IsInt()
  @Min(1)
  @Max(65535)
  @IsOptional()
  REDIS_PORT: number = 6379;

  @IsString()
  @IsOptional()
  REDIS_PASSWORD?: string;

  @IsInt()
  @Min(0)
  @IsOptional()
  REDIS_DB: number = 0;

  @IsString()
  @IsOptional()
  REDIS_KEY_PREFIX: string = 'atmp:';

  @IsString()
  @IsOptional()
  LOG_LEVEL: string = 'info';

  @IsBoolean()
  @IsOptional()
  SWAGGER_ENABLED: boolean = true;

  @IsString()
  @IsOptional()
  SWAGGER_PATH: string = '/api/docs';

  // --- Phase 2: IntellixAPI WhatsApp Configuration ---
  @IsString()
  @IsOptional()
  INTELLIX_API_BASE_URL?: string;

  @IsString()
  @IsOptional()
  INTELLIX_API_KEY?: string;

  @IsString()
  @IsOptional()
  INTELLIX_API_URL: string = 'https://crmapi.intellixapi.com/api/meta';

  @IsString()
  @IsOptional()
  INTELLIX_API_VERSION: string = 'v19.0';

  @IsString()
  @IsOptional()
  INTELLIX_PHONE_NUMBER_ID: string = '1394502523753822';

  @IsString()
  @IsOptional()
  INTELLIX_WABA_ID: string = '1041581705631825';

  @IsString()
  @IsOptional()
  INTELLIX_BUSINESS_ID: string = '1490786844110668';

  @IsString()
  @IsOptional()
  INTELLIX_ACCESS_TOKEN?: string;

  @IsString()
  @IsOptional()
  INTELLIX_AUTH_TEMPLATE: string = 'authentication_template';

  @IsString()
  @IsOptional()
  INTELLIX_INVITATION_TEMPLATE?: string;

  @IsString()
  @IsOptional()
  INTELLIX_CLIENT_INVITATION_TEMPLATE?: string;

  @IsString()
  @IsOptional()
  INTELLIX_PROJECT_UPDATE_TEMPLATE?: string;

  @IsString()
  @IsOptional()
  INTELLIX_TASK_REMINDER_TEMPLATE?: string;

  @IsString()
  @IsOptional()
  INTELLIX_REPORT_TEMPLATE?: string;

  @IsString()
  @IsOptional()
  INTELLIX_TEMPLATE_LANGUAGE: string = 'en';

  @IsString()
  @IsOptional()
  INTELLIX_INVITATION_TEMPLATE_LANGUAGE: string = 'en';

  @IsString()
  @IsOptional()
  APP_WEB_URL: string = 'http://localhost:3000';

  @IsString()
  @IsOptional()
  EMAIL_API_URL?: string;

  @IsString()
  @IsOptional()
  EMAIL_API_KEY?: string;

  @IsString()
  @IsOptional()
  EMAIL_FROM?: string;

  @IsInt()
  @Min(1000)
  @IsOptional()
  INTELLIX_REQUEST_TIMEOUT_MS: number = 10000;

  // --- Phase 2: OTP Security Configuration ---
  @IsInt()
  @Min(4)
  @Max(10)
  @IsOptional()
  OTP_LENGTH: number = 6;

  @IsInt()
  @Min(60)
  @Max(900)
  @IsOptional()
  OTP_EXPIRY_SECONDS: number = 300; // 5 minutes

  @IsInt()
  @Min(10)
  @Max(300)
  @IsOptional()
  OTP_RESEND_SECONDS: number = 60; // 60s cooldown

  @IsInt()
  @Min(1)
  @Max(10)
  @IsOptional()
  OTP_MAX_ATTEMPTS: number = 5;

  @IsString()
  @IsOptional()
  OTP_HASH_SECRET?: string;

  // --- Phase 2: Authentication & Sessions ---
  @IsString()
  @IsOptional()
  AUTH_ACCESS_TOKEN_SECRET?: string;

  @IsInt()
  @Min(60)
  @IsOptional()
  AUTH_ACCESS_TOKEN_TTL_SECONDS: number = 900; // 15 minutes

  @IsInt()
  @Min(3600)
  @IsOptional()
  AUTH_REFRESH_TOKEN_TTL_SECONDS: number = 2592000; // 30 days

  // --- Phase 2: Abuse Prevention Defaults ---
  @IsInt()
  @Min(1)
  @IsOptional()
  OTP_PHONE_MAX_REQUESTS_PER_HOUR: number = 5;

  @IsInt()
  @Min(1)
  @IsOptional()
  OTP_PHONE_MAX_REQUESTS_PER_DAY: number = 15;

  @IsInt()
  @Min(1)
  @IsOptional()
  OTP_IP_MAX_REQUESTS_PER_HOUR: number = 30;

  // --- Localhost & Development Test Defaults ---
  @IsString()
  @IsOptional()
  DEFAULT_TEST_OTP?: string;

  @IsString()
  @IsOptional()
  ADMIN_PHONE_NUMBER?: string;

  @IsString()
  @IsOptional()
  ADMIN_DISPLAY_NAME?: string = 'System Administrator';

  // --- Multi-login authentication ---
  /** Encrypts authenticator (TOTP) secrets at rest. */
  @IsString()
  @IsOptional()
  AUTH_ENCRYPTION_KEY?: string;

  @IsInt()
  @Min(900)
  @IsOptional()
  AUTH_SHORT_SESSION_TTL_SECONDS: number = 43200;

  @IsInt()
  @Min(3600)
  @IsOptional()
  AUTH_SESSION_ABSOLUTE_TTL_SECONDS: number = 7776000;

  @IsString()
  @IsOptional()
  AUTH_MFA_ISSUER?: string;

  @IsString()
  @IsOptional()
  AUTH_PASSWORD_BREACH_CHECK?: string;

  @IsString()
  @IsOptional()
  GOOGLE_OAUTH_CLIENT_ID?: string;

  @IsString()
  @IsOptional()
  GOOGLE_OAUTH_CLIENT_SECRET?: string;

  @IsString()
  @IsOptional()
  GOOGLE_OAUTH_REDIRECT_URI?: string;

  @IsString()
  @IsOptional()
  INTELLIX_SECURITY_ALERT_TEMPLATE?: string;

  @IsString()
  @IsOptional()
  INTELLIX_ACCOUNT_NOTICE_TEMPLATE?: string;

  // --- WhatsApp AI Assistant Phase 1 (Default OFF) ---
  @IsString()
  @IsOptional()
  WHATSAPP_ASSISTANT_ENABLED?: string;

  @IsString()
  @IsOptional()
  WHATSAPP_ASSISTANT_PLATFORM_TEXT_ENABLED?: string;

  @IsString()
  @IsOptional()
  WHATSAPP_ASSISTANT_WORKSPACE_TEXT_ENABLED?: string;

  @IsString()
  @IsOptional()
  WHATSAPP_ASSISTANT_INTERACTIVE_ENABLED?: string;

  @IsString()
  @IsOptional()
  WHATSAPP_ASSISTANT_TEMPLATE_FALLBACK_ENABLED?: string;

  @IsInt()
  @Min(0)
  @Max(3600)
  @IsOptional()
  WHATSAPP_ASSISTANT_SESSION_SAFETY_MARGIN_SECONDS: number = 60;

  @IsInt()
  @Min(64)
  @Max(4096)
  @IsOptional()
  WHATSAPP_ASSISTANT_MAX_TEXT_LENGTH: number = 4096;

  // --- WhatsApp AI Assistant Phase 2 (inbound worker, default OFF) ---
  @IsString()
  @IsOptional()
  WHATSAPP_ASSISTANT_DRAFTING_ENABLED?: string;

  @IsString()
  @IsOptional()
  WHATSAPP_ASSISTANT_PLATFORM_VOICE_ENABLED?: string;

  @IsString()
  @IsOptional()
  WHATSAPP_ASSISTANT_WORKSPACE_VOICE_ENABLED?: string;

  @IsString()
  @IsOptional()
  WHATSAPP_ASSISTANT_PILOT_WORKSPACE_IDS?: string;

  @IsString()
  @IsOptional()
  WHATSAPP_ASSISTANT_PHONE_NUMBER_ID?: string;

  @IsString()
  @IsOptional()
  WHATSAPP_ASSISTANT_MEDIA_HOSTS?: string;

  @IsInt()
  @Min(1)
  @Max(32)
  @IsOptional()
  WHATSAPP_ASSISTANT_CONCURRENCY: number = 4;

  @IsInt()
  @Min(1)
  @Max(120)
  @IsOptional()
  WHATSAPP_ASSISTANT_MESSAGES_PER_MINUTE: number = 10;

  @IsInt()
  @Min(5)
  @Max(600)
  @IsOptional()
  WHATSAPP_ASSISTANT_MAX_AUDIO_SECONDS: number = 120;

  @IsInt()
  @Min(65536)
  @Max(16777216)
  @IsOptional()
  WHATSAPP_ASSISTANT_MAX_AUDIO_BYTES: number = 2097152;

  @IsString()
  @IsOptional()
  INTELLIX_WEBHOOK_URL_KEY?: string;

  @IsString()
  @IsOptional()
  EMAIL_WEBHOOK_SIGNING_SECRET?: string;

  /** Express "trust proxy" value (e.g. "1"). Required behind a proxy for correct per-IP limits. */
  @IsString()
  @IsOptional()
  TRUST_PROXY?: string;

  @IsInt()
  @Min(2)
  @Max(100)
  @IsOptional()
  DB_POOL_SIZE?: number;

  @IsInt()
  @Min(1)
  @Max(120)
  @IsOptional()
  DB_POOL_TIMEOUT_SECONDS?: number;

  @IsInt()
  @Min(1)
  @Max(60)
  @IsOptional()
  DB_CONNECT_TIMEOUT_SECONDS?: number;

  @IsInt()
  @Min(1000)
  @Max(300000)
  @IsOptional()
  DB_STATEMENT_TIMEOUT_MS?: number;

  @IsString()
  @IsOptional()
  REDIS_REQUIRED?: string;
}

export function validateEnvironment(config: Record<string, unknown>) {
  const validatedConfig = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    const errorDetails = errors
      .map((err) => {
        const constraints = Object.values(err.constraints || {}).join(', ');
        return `  - Property "${err.property}": ${constraints}`;
      })
      .join('\n');

    throw new Error(
      `\n=======================================================\n` +
      `CONFIG VALIDATION ERROR: Invalid environment variables!\n` +
      `=======================================================\n` +
      `${errorDetails}\n` +
      `Please verify your .env file or environment definitions.\n`,
    );
  }

  // Security check for every deployed mode: enforce strong secrets (PRODUCTION_DEPLOYMENT_RUNBOOK.md, section 2)
  if ([Environment.Production, Environment.Staging].includes(validatedConfig.NODE_ENV)) {
    if (
      !validatedConfig.OTP_HASH_SECRET ||
      validatedConfig.OTP_HASH_SECRET.includes('default_insecure') ||
      validatedConfig.OTP_HASH_SECRET.length < 32
    ) {
      throw new Error(
        'SECURITY INVARIANT VIOLATION: Production and staging require a dedicated, cryptographically strong OTP_HASH_SECRET (min 32 characters).',
      );
    }
    if (
      !validatedConfig.AUTH_ACCESS_TOKEN_SECRET ||
      validatedConfig.AUTH_ACCESS_TOKEN_SECRET.includes('default_insecure') ||
      validatedConfig.AUTH_ACCESS_TOKEN_SECRET.length < 32
    ) {
      throw new Error(
        'SECURITY INVARIANT VIOLATION: Production and staging require a dedicated, cryptographically strong AUTH_ACCESS_TOKEN_SECRET (min 32 characters).',
      );
    }
  }

  if ([Environment.Production, Environment.Staging].includes(validatedConfig.NODE_ENV)) {
    if (!validatedConfig.AUTH_ENCRYPTION_KEY || validatedConfig.AUTH_ENCRYPTION_KEY.length < 32) {
      throw new Error(
        'SECURITY INVARIANT VIOLATION: Production and staging require a dedicated AUTH_ENCRYPTION_KEY (min 32 characters).',
      );
    }
    if (String(config.PLATFORM_ADMIN_MFA_OPTIONAL) === 'true') {
      throw new Error(
        'SECURITY INVARIANT VIOLATION: PLATFORM_ADMIN_MFA_OPTIONAL must not be set outside local development.',
      );
    }
    if (validatedConfig.DEFAULT_TEST_OTP) {
      throw new Error(
        'SECURITY INVARIANT VIOLATION: DEFAULT_TEST_OTP must not be set outside local development.',
      );
    }
    if (
      validatedConfig.AUTH_ACCESS_TOKEN_SECRET ===
      'dev_test_jwt_access_token_secret_strictly_32_chars'
    ) {
      throw new Error(
        'SECURITY INVARIANT VIOLATION: Production and staging cannot use development fallback AUTH_ACCESS_TOKEN_SECRET.',
      );
    }
    if (
      validatedConfig.CORS_ALLOWED_ORIGINS.split(',').some((o) => {
        const t = o.trim();
        return t === '*' || t.includes('*');
      })
    ) {
      throw new Error(
        'SECURITY INVARIANT VIOLATION: CORS_ALLOWED_ORIGINS must list explicit origins without wildcards because requests carry credentials.',
      );
    }
    if (config.CORS_ALLOWED_ORIGINS !== undefined) {
      const explicitRaw = String(config.CORS_ALLOWED_ORIGINS).trim();
      const origins = explicitRaw
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean);
      if (origins.length === 0) {
        throw new Error(
          'SECURITY INVARIANT VIOLATION: CORS_ALLOWED_ORIGINS cannot be empty when explicitly configured in production or staging.',
        );
      }
      for (const origin of origins) {
        let parsed: URL;
        try {
          parsed = new URL(origin);
        } catch {
          throw new Error(`SECURITY INVARIANT VIOLATION: Invalid CORS origin "${origin}".`);
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error(`SECURITY INVARIANT VIOLATION: Invalid CORS origin protocol "${origin}".`);
        }
      }
    }
  }

  return validatedConfig;
}
