import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { PhoneService } from './services/phone.service';
import { OtpCryptoService } from './services/otp-crypto.service';
import { IntellixService } from './providers/intellix/intellix.service';
import { SessionService } from './services/session.service';
import { RateLimiterService } from './services/rate-limiter.service';
import { AuthService } from './services/auth.service';
import { AuthController } from './controllers/auth.controller';
import { AccountSecurityController } from './controllers/account-security.controller';
import { GoogleController } from './controllers/google.controller';
import { WorkspaceAuthPolicyController } from './controllers/workspace-auth-policy.controller';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RecentAuthGuard } from './guards/recent-auth.guard';
import { EmailService } from '../invitations/services/email.service';
import { AccountNoticeService } from './services/account-notice.service';
import { RestrictedScopeService } from './services/restricted-scope.service';
import { AuthRepository } from './services/auth-repository.service';
import { ChallengeService } from './services/challenge.service';
import { IdentifierService } from './services/identifier.service';
import { LoginService } from './services/login.service';
import { RecoveryService } from './services/recovery.service';
import { PasswordService } from './services/password.service';
import { SecretBoxService } from './services/secret-box.service';
import { MfaService } from './services/mfa.service';
import { SecurityEventService } from './services/security-event.service';
import { GoogleOAuthService } from './services/google-oauth.service';
import { AccountSecurityService } from './services/account-security.service';
import { WorkspaceAuthPolicyService } from './services/workspace-auth-policy.service';
import { WorkspaceAuthPolicyAdminService } from './services/workspace-auth-policy-admin.service';

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>(
          'auth.jwtSecret',
          'dev_test_jwt_access_token_secret_strictly_32_chars',
        ),
        signOptions: {
          expiresIn: config.get<number>('auth.jwtTtlSeconds', 900),
        },
      }),
    }),
  ],
  controllers: [
    AuthController,
    GoogleController,
    AccountSecurityController,
    WorkspaceAuthPolicyController,
  ],
  providers: [
    PhoneService,
    OtpCryptoService,
    IntellixService,
    SessionService,
    RateLimiterService,
    AuthService,
    EmailService,
    AccountNoticeService,
    RestrictedScopeService,
    AuthRepository,
    ChallengeService,
    IdentifierService,
    LoginService,
    RecoveryService,
    PasswordService,
    SecretBoxService,
    MfaService,
    SecurityEventService,
    GoogleOAuthService,
    AccountSecurityService,
    WorkspaceAuthPolicyService,
    WorkspaceAuthPolicyAdminService,
    JwtAuthGuard,
    RecentAuthGuard,
  ],
  exports: [
    AuthService,
    EmailService,
    MfaService,
    RestrictedScopeService,
    AuthRepository,
    AccountNoticeService,
    ChallengeService,
    LoginService,
    IdentifierService,
    RateLimiterService,
    SessionService,
    PhoneService,
    IntellixService,
    SecurityEventService,
    AccountSecurityService,
    WorkspaceAuthPolicyService,
    JwtAuthGuard,
    RecentAuthGuard,
    SecretBoxService,
    JwtModule,
  ],
})
export class AuthModule {}
