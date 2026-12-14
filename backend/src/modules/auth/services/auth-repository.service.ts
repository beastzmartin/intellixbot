import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import {
  AuthTicket,
  MfaCredential,
  OAuthAccount,
  OtpChallenge,
  PasswordCredential,
  Prisma,
  SecurityEvent,
  User,
  UserAuthMethod,
  WorkspaceAuthPolicy,
} from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { authDevStore as mem } from '../auth-dev.store';
import { isDatabaseConnectionError, isLocalDevEnvironment, TicketType } from '../auth.constants';

const OPEN_STATUSES = ['PENDING_SEND', 'SENT', 'DELIVERY_UNKNOWN'];

function blankUser(data: Partial<User>): User {
  const now = new Date();
  return {
    id: `user_dev_${crypto.randomUUID().slice(0, 12)}`,
    phoneNumber: null,
    email: null,
    emailVerifiedAt: null,
    termsAcceptedAt: null,
    accountType: 'INTERNAL',
    phoneVerifiedAt: null,
    displayName: null,
    avatarUrl: null,
    locale: 'en',
    timezone: 'UTC',
    timeFormat: '12H',
    onboardingCompletedAt: null,
    status: 'ACTIVE',
    lastLoginAt: null,
    lastActiveAt: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null, suspendedAt: null, suspensionReason: null,
    ...data,
  };
}

/**
 * Persistence boundary for identity & authentication data.
 * Every method runs against PostgreSQL; the in-memory branch is reachable only in local
 * development/tests when the database connection itself fails.
 */
@Injectable()
export class AuthRepository {
  constructor(private readonly prisma: PrismaService) {}

  private async run<T>(db: () => Promise<T>, dev: () => T): Promise<T> {
    try {
      return await db();
    } catch (err) {
      if (isLocalDevEnvironment() && isDatabaseConnectionError(err)) return dev();
      throw err;
    }
  }

  // ---------------------------------------------------------------- Users

  findUserById(id: string): Promise<User | null> {
    return this.run(
      () => this.prisma.user.findUnique({ where: { id } }),
      () => mem.users.get(id) || null,
    );
  }

  findUserByPhone(phoneNumber: string): Promise<User | null> {
    return this.run(
      () => this.prisma.user.findUnique({ where: { phoneNumber } }),
      () => [...mem.users.values()].find((u) => u.phoneNumber === phoneNumber) || null,
    );
  }

  /** Only ownership-proven e-mails identify an account. */
  findUserByVerifiedEmail(email: string): Promise<User | null> {
    return this.run(
      () => this.prisma.user.findFirst({ where: { email, emailVerifiedAt: { not: null } } }),
      () => [...mem.users.values()].find((u) => u.email === email && u.emailVerifiedAt) || null,
    );
  }

  async findUserByIdentifier(
    channel: 'WHATSAPP' | 'EMAIL',
    identifier: string,
  ): Promise<User | null> {
    return channel === 'EMAIL'
      ? this.findUserByVerifiedEmail(identifier)
      : this.findUserByPhone(identifier);
  }

  /**
   * Creates one global account. A verified e-mail claim releases any *unverified* legacy row that
   * was squatting the same address. Unique constraints make concurrent creation fail closed.
   */
  createUser(
    data: Partial<User>,
    extras: {
      passwordHash?: string;
      oauth?: {
        provider: string;
        providerAccountId: string;
        email: string | null;
        displayName?: string | null;
        avatarUrl?: string | null;
      };
    } = {},
  ): Promise<User> {
    return this.run(
      () =>
        this.prisma.$transaction(async (tx) => {
          if (data.email) {
            await tx.user.updateMany({
              where: { email: data.email, emailVerifiedAt: null },
              data: { email: null },
            });
          }
          return tx.user.create({
            data: {
              ...(data as Prisma.UserUncheckedCreateInput),
              ...(extras.passwordHash
                ? { passwordCredential: { create: { passwordHash: extras.passwordHash } } }
                : {}),
              ...(extras.oauth ? { oauthAccounts: { create: extras.oauth } } : {}),
            } as Prisma.UserCreateInput,
          });
        }),
      () => {
        const user = blankUser(data);
        mem.users.set(user.id, user);
        if (extras.passwordHash) this.devSetPassword(user.id, extras.passwordHash);
        if (extras.oauth) this.devLinkOAuth(user.id, extras.oauth);
        return user;
      },
    );
  }

  /**
   * Adopts an owner-created pending account once its contact has been proven, instead of creating a
   * second global account. Only unrevoked activations count, and the claim is single-winner.
   */
  claimPendingAccount(
    channel: 'WHATSAPP' | 'EMAIL',
    contact: string,
    profile: Partial<User>,
  ): Promise<User | null> {
    return this.run(
      async () => {
        if (typeof this.prisma.invitation?.findFirst !== 'function') return null;
        const pending = await this.prisma.invitation.findFirst({
          where: {
            kind: 'ACTIVATION',
            provisionedUserId: { not: null },
            status: { in: ['PENDING', 'SENT', 'DELIVERED', 'EXPIRED'] },
            ...(channel === 'EMAIL'
              ? { recipientEmail: contact }
              : { recipientPhoneNumber: contact }),
          },
          orderBy: { createdAt: 'asc' },
        });
        if (!pending?.provisionedUserId) return null;
        const id = pending.provisionedUserId;
        const now = new Date();
        return this.prisma.$transaction(async (tx) => {
          if (channel === 'EMAIL') {
            await tx.user.updateMany({
              where: { email: contact, emailVerifiedAt: null },
              data: { email: null },
            });
          }
          const claimed = await tx.user.updateMany({
            where: { id, status: 'PENDING_ACTIVATION' },
            data: {
              status: 'ACTIVE',
              ...(channel === 'EMAIL'
                ? { email: contact, emailVerifiedAt: now }
                : { phoneNumber: contact, phoneVerifiedAt: now }),
              ...(channel === 'EMAIL' && profile.phoneNumber
                ? {
                    phoneNumber: profile.phoneNumber,
                    phoneVerifiedAt: profile.phoneVerifiedAt || now,
                  }
                : {}),
              ...(channel === 'WHATSAPP' && profile.email && profile.emailVerifiedAt
                ? {
                    email: profile.email,
                    emailVerifiedAt: profile.emailVerifiedAt,
                  }
                : {}),
              ...(profile.displayName ? { displayName: profile.displayName } : {}),
              ...(profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
              ...(profile.accountType ? { accountType: profile.accountType } : {}),
              ...(profile.termsAcceptedAt ? { termsAcceptedAt: profile.termsAcceptedAt } : {}),
            },
          });
          if (claimed.count === 1) {
            // Accounts prepared by the platform have no workspace to join, so nothing else is pending
            await tx.invitation.updateMany({
              where: { provisionedUserId: id, kind: 'ACTIVATION', workspaceId: null, organizationId: null },
              data: { status: 'ACCEPTED', acceptedAt: now, acceptedBy: id },
            });
          }
          return claimed.count === 1 ? tx.user.findUnique({ where: { id } }) : null;
        });
      },
      () => null,
    );
  }

  updateUser(id: string, data: Partial<User>): Promise<User> {
    return this.run(
      () =>
        this.prisma.user.update({ where: { id }, data: data as Prisma.UserUncheckedUpdateInput }),
      () => {
        const user = mem.users.get(id);
        if (!user) throw new Error('User not found.');
        Object.assign(user, data, { updatedAt: new Date() });
        return user;
      },
    );
  }

  /**
   * Transactionally assigns a *verified* identifier to an account.
   * `fromUserId` is set only by the explicit duplicate-resolution flow.
   */
  assignIdentifier(
    userId: string,
    channel: 'WHATSAPP' | 'EMAIL',
    value: string,
    fromUserId?: string,
  ): Promise<User> {
    const now = new Date();
    const set =
      channel === 'EMAIL'
        ? { email: value, emailVerifiedAt: now }
        : { phoneNumber: value, phoneVerifiedAt: now };
    const clear =
      channel === 'EMAIL'
        ? { email: null, emailVerifiedAt: null }
        : { phoneNumber: null, phoneVerifiedAt: null };
    return this.run(
      () =>
        this.prisma.$transaction(
          async (tx) => {
            if (fromUserId) {
              await tx.user.update({ where: { id: fromUserId }, data: clear });
            } else if (channel === 'EMAIL') {
              await tx.user.updateMany({
                where: { email: value, emailVerifiedAt: null, id: { not: userId } },
                data: { email: null },
              });
            }
            return tx.user.update({ where: { id: userId }, data: set });
          },
          { isolationLevel: 'Serializable' },
        ),
      () => {
        if (fromUserId) Object.assign(mem.users.get(fromUserId) || {}, clear);
        const user = mem.users.get(userId);
        if (!user) throw new Error('User not found.');
        return Object.assign(user, set);
      },
    );
  }

  // ---------------------------------------------------------------- Passwords

  getPassword(userId: string): Promise<PasswordCredential | null> {
    return this.run(
      () => this.prisma.passwordCredential.findUnique({ where: { userId } }),
      () => mem.passwords.get(userId) || null,
    );
  }

  private devSetPassword(userId: string, passwordHash: string): PasswordCredential {
    const now = new Date();
    const row = { userId, passwordHash, changedAt: now, createdAt: now, updatedAt: now };
    mem.passwords.set(userId, row);
    return row;
  }

  setPassword(userId: string, passwordHash: string): Promise<PasswordCredential> {
    return this.run(
      () =>
        this.prisma.passwordCredential.upsert({
          where: { userId },
          create: { userId, passwordHash },
          update: { passwordHash, changedAt: new Date() },
        }),
      () => this.devSetPassword(userId, passwordHash),
    );
  }

  /** Transparent re-hash on login; does not count as a password change. */
  async rehashPassword(userId: string, oldHash: string, newHash: string): Promise<void> {
    await this.run(
      () =>
        this.prisma.passwordCredential
          .updateMany({ where: { userId, passwordHash: oldHash }, data: { passwordHash: newHash } })
          .then(() => undefined),
      () => {
        const row = mem.passwords.get(userId);
        if (row?.passwordHash === oldHash) row.passwordHash = newHash;
      },
    );
  }

  async deletePassword(userId: string): Promise<void> {
    await this.run(
      () => this.prisma.passwordCredential.deleteMany({ where: { userId } }).then(() => undefined),
      () => void mem.passwords.delete(userId),
    );
  }

  // ---------------------------------------------------------------- Login methods

  listAuthMethods(userId: string): Promise<UserAuthMethod[]> {
    return this.run(
      () => this.prisma.userAuthMethod.findMany({ where: { userId } }),
      () => [...mem.authMethods.values()].filter((m) => m.userId === userId),
    );
  }

  async upsertAuthMethod(
    userId: string,
    method: string,
    data: { enabled?: boolean; lastUsedAt?: Date },
  ): Promise<void> {
    await this.run(
      () =>
        this.prisma.userAuthMethod
          .upsert({
            where: { userId_method: { userId, method } },
            create: { userId, method, ...data },
            update: data,
          })
          .then(() => undefined),
      () => {
        const key = `${userId}:${method}`;
        const now = new Date();
        const row = mem.authMethods.get(key) || {
          id: crypto.randomUUID(),
          userId,
          method,
          enabled: true,
          lastUsedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        mem.authMethods.set(key, { ...row, ...data, updatedAt: now });
      },
    );
  }

  // ---------------------------------------------------------------- OAuth

  findOAuth(provider: string, providerAccountId: string): Promise<OAuthAccount | null> {
    return this.run(
      () =>
        this.prisma.oAuthAccount.findUnique({
          where: { provider_providerAccountId: { provider, providerAccountId } },
        }),
      () =>
        [...mem.oauthAccounts.values()].find(
          (a) => a.provider === provider && a.providerAccountId === providerAccountId,
        ) || null,
    );
  }

  listOAuth(userId: string): Promise<OAuthAccount[]> {
    return this.run(
      () => this.prisma.oAuthAccount.findMany({ where: { userId } }),
      () => [...mem.oauthAccounts.values()].filter((a) => a.userId === userId),
    );
  }

  private devLinkOAuth(
    userId: string,
    d: {
      provider: string;
      providerAccountId: string;
      email: string | null;
      displayName?: string | null;
      avatarUrl?: string | null;
    },
  ): void {
    const id = crypto.randomUUID();
    mem.oauthAccounts.set(id, {
      id,
      userId,
      provider: d.provider,
      providerAccountId: d.providerAccountId,
      email: d.email,
      displayName: d.displayName ?? null,
      avatarUrl: d.avatarUrl ?? null,
      lastUsedAt: new Date(),
      createdAt: new Date(),
    });
  }

  async linkOAuth(
    userId: string,
    d: {
      provider: string;
      providerAccountId: string;
      email: string | null;
      displayName?: string | null;
      avatarUrl?: string | null;
    },
  ): Promise<void> {
    await this.run(
      () =>
        this.prisma.oAuthAccount
          .create({
            data: {
              userId,
              provider: d.provider,
              providerAccountId: d.providerAccountId,
              email: d.email,
              displayName: d.displayName ?? null,
              avatarUrl: d.avatarUrl ?? null,
              lastUsedAt: new Date(),
            },
          })
          .then(() => undefined),
      () => this.devLinkOAuth(userId, d),
    );
  }

  async updateOAuthProfile(
    userId: string,
    provider: string,
    data: {
      email?: string | null;
      displayName?: string | null;
      avatarUrl?: string | null;
      lastUsedAt?: Date;
    },
  ): Promise<void> {
    await this.run(
      () =>
        this.prisma.oAuthAccount
          .updateMany({
            where: { userId, provider },
            data,
          })
          .then(() => undefined),
      () => {
        for (const a of mem.oauthAccounts.values()) {
          if (a.userId === userId && a.provider === provider) {
            Object.assign(a, data);
          }
        }
      },
    );
  }

  async unlinkOAuth(userId: string, provider: string): Promise<void> {
    await this.run(
      () =>
        this.prisma.oAuthAccount.deleteMany({ where: { userId, provider } }).then(() => undefined),
      () => {
        for (const [id, a] of mem.oauthAccounts) {
          if (a.userId === userId && a.provider === provider) mem.oauthAccounts.delete(id);
        }
      },
    );
  }

  // ---------------------------------------------------------------- MFA

  getMfa(userId: string): Promise<MfaCredential | null> {
    return this.run(
      () =>
        this.prisma.mfaCredential.findUnique({ where: { userId_type: { userId, type: 'TOTP' } } }),
      () => mem.mfa.get(userId) || null,
    );
  }

  async savePendingMfa(userId: string, secretEncrypted: string): Promise<void> {
    await this.run(
      () =>
        this.prisma.mfaCredential
          .upsert({
            where: { userId_type: { userId, type: 'TOTP' } },
            create: { userId, secretEncrypted },
            update: { secretEncrypted, confirmedAt: null, lastUsedStep: null },
          })
          .then(() => undefined),
      () =>
        void mem.mfa.set(userId, {
          id: crypto.randomUUID(),
          userId,
          type: 'TOTP',
          secretEncrypted,
          lastUsedStep: null,
          confirmedAt: null,
          createdAt: new Date(),
        }),
    );
  }

  /** Compare-and-set so one TOTP time-step can be accepted at most once, even concurrently. */
  claimMfaStep(userId: string, step: number, confirm = false): Promise<boolean> {
    return this.run(
      async () => {
        const res = await this.prisma.mfaCredential.updateMany({
          where: {
            userId,
            type: 'TOTP',
            OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }],
          },
          data: { lastUsedStep: step, ...(confirm ? { confirmedAt: new Date() } : {}) },
        });
        return res.count === 1;
      },
      () => {
        const row = mem.mfa.get(userId);
        if (!row || (row.lastUsedStep !== null && row.lastUsedStep >= step)) return false;
        row.lastUsedStep = step;
        if (confirm) row.confirmedAt = new Date();
        return true;
      },
    );
  }

  async deleteMfa(userId: string): Promise<void> {
    await this.run(
      () =>
        this.prisma
          .$transaction([
            this.prisma.mfaCredential.deleteMany({ where: { userId } }),
            this.prisma.mfaRecoveryCode.deleteMany({ where: { userId } }),
          ])
          .then(() => undefined),
      () => {
        mem.mfa.delete(userId);
        for (const [id, c] of mem.recoveryCodes)
          if (c.userId === userId) mem.recoveryCodes.delete(id);
      },
    );
  }

  async replaceRecoveryCodes(userId: string, hashes: string[]): Promise<void> {
    await this.run(
      () =>
        this.prisma
          .$transaction([
            this.prisma.mfaRecoveryCode.deleteMany({ where: { userId } }),
            this.prisma.mfaRecoveryCode.createMany({
              data: hashes.map((codeHash) => ({ userId, codeHash })),
            }),
          ])
          .then(() => undefined),
      () => {
        for (const [id, c] of mem.recoveryCodes)
          if (c.userId === userId) mem.recoveryCodes.delete(id);
        for (const codeHash of hashes) {
          const id = crypto.randomUUID();
          mem.recoveryCodes.set(id, { id, userId, codeHash, usedAt: null, createdAt: new Date() });
        }
      },
    );
  }

  consumeRecoveryCode(userId: string, codeHash: string): Promise<boolean> {
    return this.run(
      async () => {
        const res = await this.prisma.mfaRecoveryCode.updateMany({
          where: { userId, codeHash, usedAt: null },
          data: { usedAt: new Date() },
        });
        return res.count === 1;
      },
      () => {
        const row = [...mem.recoveryCodes.values()].find(
          (c) => c.userId === userId && c.codeHash === codeHash && !c.usedAt,
        );
        if (!row) return false;
        row.usedAt = new Date();
        return true;
      },
    );
  }

  countRecoveryCodes(userId: string): Promise<number> {
    return this.run(
      () => this.prisma.mfaRecoveryCode.count({ where: { userId, usedAt: null } }),
      () => [...mem.recoveryCodes.values()].filter((c) => c.userId === userId && !c.usedAt).length,
    );
  }

  // ---------------------------------------------------------------- OTP challenges

  async invalidateOpenChallenges(
    channel: 'WHATSAPP' | 'EMAIL',
    identifier: string,
    purpose: string,
    userId: string | null,
  ): Promise<void> {
    const now = new Date();
    await this.run(
      () =>
        this.prisma.otpChallenge
          .updateMany({
            where: {
              ...(channel === 'EMAIL' ? { email: identifier } : { phoneNumber: identifier }),
              purpose,
              userId,
              status: { in: OPEN_STATUSES },
            },
            data: { status: 'INVALIDATED', invalidatedAt: now },
          })
          .then(() => undefined),
      () => {
        for (const c of mem.challenges.values()) {
          const id = channel === 'EMAIL' ? c.email : c.phoneNumber;
          if (
            id === identifier &&
            c.purpose === purpose &&
            c.userId === userId &&
            OPEN_STATUSES.includes(c.status)
          ) {
            c.status = 'INVALIDATED';
            c.invalidatedAt = now;
          }
        }
      },
    );
  }

  createChallenge(
    data: Prisma.OtpChallengeUncheckedCreateInput & { id: string },
  ): Promise<OtpChallenge> {
    return this.run(
      () => this.prisma.otpChallenge.create({ data }),
      () => {
        const row = {
          phoneNumber: null,
          email: null,
          channel: 'WHATSAPP',
          userId: null,
          payload: null,
          requestIp: null,
          purpose: 'LOGIN',
          status: 'PENDING_SEND',
          attemptCount: 0,
          maxAttempts: 5,
          providerMessageId: null,
          consumedAt: null,
          invalidatedAt: null,
          createdAt: new Date(),
          ...data,
        } as OtpChallenge;
        mem.challenges.set(row.id, row);
        return row;
      },
    );
  }

  findChallenge(id: string): Promise<OtpChallenge | null> {
    return this.run(
      () => this.prisma.otpChallenge.findUnique({ where: { id } }),
      () => (mem.challenges.has(id) ? { ...(mem.challenges.get(id) as OtpChallenge) } : null),
    );
  }

  async updateChallenge(id: string, data: Partial<OtpChallenge>): Promise<void> {
    await this.run(
      async () => {
        await this.prisma.otpChallenge.update({ where: { id }, data });
      },
      () => void Object.assign(mem.challenges.get(id) || {}, data),
    );
  }

  /**
   * PHX-017: exactly one caller may replace a challenge. The resend time and the age limit are part of the write,
   * so parallel retries cannot each send a code. A consumed or already replaced challenge is never claimed.
   */
  claimChallengeForResend(id: string, maxAgeMs: number): Promise<boolean> {
    const now = new Date();
    const oldest = new Date(now.getTime() - maxAgeMs);
    return this.run(
      async () => {
        const res = await this.prisma.otpChallenge.updateMany({
          where: {
            id,
            status: { notIn: ['CONSUMED', 'INVALIDATED'] },
            resendAvailableAt: { lte: now },
            createdAt: { gte: oldest },
          },
          data: { status: 'INVALIDATED', invalidatedAt: now },
        });
        return res.count === 1;
      },
      () => {
        const c = mem.challenges.get(id);
        if (!c || ['CONSUMED', 'INVALIDATED'].includes(c.status)) return false;
        if (c.resendAvailableAt > now || c.createdAt < oldest) return false;
        c.status = 'INVALIDATED';
        c.invalidatedAt = now;
        return true;
      },
    );
  }

  /** Records the delivery result, unless the challenge was used or replaced while the provider answered. */
  async markChallengeSubmitted(
    id: string,
    data: { status: string; providerMessageId: string | null },
  ): Promise<void> {
    await this.run(
      async () => {
        await this.prisma.otpChallenge.updateMany({ where: { id, status: 'PENDING_SEND' }, data });
      },
      () => {
        const c = mem.challenges.get(id);
        if (c?.status === 'PENDING_SEND') Object.assign(c, data);
      },
    );
  }

  /** Atomically spends one verification attempt *before* the code is compared. */
  spendChallengeAttempt(id: string, maxAttempts: number): Promise<boolean> {
    return this.run(
      async () => {
        const res = await this.prisma.otpChallenge.updateMany({
          where: { id, status: { in: OPEN_STATUSES }, attemptCount: { lt: maxAttempts } },
          data: { attemptCount: { increment: 1 } },
        });
        return res.count === 1;
      },
      () => {
        const c = mem.challenges.get(id);
        if (!c || !OPEN_STATUSES.includes(c.status) || c.attemptCount >= maxAttempts) return false;
        c.attemptCount += 1;
        return true;
      },
    );
  }

  /** Atomic single-use consumption: only one concurrent verifier can win. */
  consumeChallenge(id: string): Promise<boolean> {
    const now = new Date();
    return this.run(
      async () => {
        const res = await this.prisma.otpChallenge.updateMany({
          where: { id, status: { in: OPEN_STATUSES }, consumedAt: null },
          data: { status: 'CONSUMED', consumedAt: now },
        });
        return res.count === 1;
      },
      () => {
        const c = mem.challenges.get(id);
        if (!c || !OPEN_STATUSES.includes(c.status) || c.consumedAt) return false;
        c.status = 'CONSUMED';
        c.consumedAt = now;
        return true;
      },
    );
  }

  // ---------------------------------------------------------------- Tickets

  static hashToken(raw: string): string {
    return crypto.createHash('sha256').update(raw).digest('hex');
  }

  async issueTicket(
    type: TicketType,
    opts: { userId?: string | null; payload?: Record<string, unknown>; ttlSeconds: number },
  ): Promise<string> {
    const raw = crypto.randomBytes(32).toString('base64url');
    const data = {
      id: crypto.randomUUID(),
      type,
      userId: opts.userId || null,
      tokenHash: AuthRepository.hashToken(raw),
      payload: opts.payload ? JSON.stringify(opts.payload) : null,
      expiresAt: new Date(Date.now() + opts.ttlSeconds * 1000),
    };
    await this.run(
      () => this.prisma.authTicket.create({ data }).then(() => undefined),
      () =>
        void mem.tickets.set(data.id, {
          ...data,
          attemptCount: 0,
          consumedAt: null,
          createdAt: new Date(),
        }),
    );
    return raw;
  }

  async findTicket(type: TicketType, raw: string): Promise<AuthTicket | null> {
    if (!raw) return null;
    const tokenHash = AuthRepository.hashToken(raw);
    const row = await this.run(
      () => this.prisma.authTicket.findUnique({ where: { tokenHash } }),
      () => [...mem.tickets.values()].find((t) => t.tokenHash === tokenHash) || null,
    );
    if (!row || row.type !== type || row.consumedAt || row.expiresAt <= new Date()) return null;
    return row;
  }

  spendTicketAttempt(id: string, max: number): Promise<boolean> {
    return this.run(
      async () => {
        const res = await this.prisma.authTicket.updateMany({
          where: { id, consumedAt: null, attemptCount: { lt: max } },
          data: { attemptCount: { increment: 1 } },
        });
        return res.count === 1;
      },
      () => {
        const t = mem.tickets.get(id);
        if (!t || t.consumedAt || t.attemptCount >= max) return false;
        t.attemptCount += 1;
        return true;
      },
    );
  }

  async updateTicketPayload(id: string, payload: Record<string, unknown>): Promise<void> {
    const serialized = JSON.stringify(payload);
    await this.run(
      () =>
        this.prisma.authTicket
          .update({ where: { id }, data: { payload: serialized } })
          .then(() => undefined),
      () => {
        const t = mem.tickets.get(id);
        if (t) t.payload = serialized;
      },
    );
  }

  consumeTicket(id: string): Promise<boolean> {
    const now = new Date();
    return this.run(
      async () => {
        const res = await this.prisma.authTicket.updateMany({
          where: { id, consumedAt: null, expiresAt: { gt: now } },
          data: { consumedAt: now },
        });
        return res.count === 1;
      },
      () => {
        const t = mem.tickets.get(id);
        if (!t || t.consumedAt || t.expiresAt <= now) return false;
        t.consumedAt = now;
        return true;
      },
    );
  }

  async invalidateTickets(userId: string, type: TicketType): Promise<void> {
    const now = new Date();
    await this.run(
      () =>
        this.prisma.authTicket
          .updateMany({ where: { userId, type, consumedAt: null }, data: { consumedAt: now } })
          .then(() => undefined),
      () => {
        for (const t of mem.tickets.values()) {
          if (t.userId === userId && t.type === type && !t.consumedAt) t.consumedAt = now;
        }
      },
    );
  }

  // ---------------------------------------------------------------- Devices & security events

  /** Returns whether the account has any known device and whether this one is among them. */
  touchDevice(
    userId: string,
    deviceHash: string,
    label: string,
  ): Promise<{ isNew: boolean; hadOthers: boolean }> {
    const now = new Date();
    return this.run(
      async () => {
        const [existing, total] = await Promise.all([
          this.prisma.knownDevice.findUnique({
            where: { userId_deviceHash: { userId, deviceHash } },
          }),
          this.prisma.knownDevice.count({ where: { userId } }),
        ]);
        await this.prisma.knownDevice.upsert({
          where: { userId_deviceHash: { userId, deviceHash } },
          create: { userId, deviceHash, label },
          update: { lastSeenAt: now, label },
        });
        return { isNew: !existing, hadOthers: total > 0 };
      },
      () => {
        const key = `${userId}:${deviceHash}`;
        const existing = mem.devices.get(key);
        const hadOthers = [...mem.devices.values()].some((d) => d.userId === userId);
        mem.devices.set(key, {
          id: existing?.id || crypto.randomUUID(),
          userId,
          deviceHash,
          label,
          firstSeenAt: existing?.firstSeenAt || now,
          lastSeenAt: now,
        });
        return { isNew: !existing, hadOthers };
      },
    );
  }

  async createSecurityEvent(data: Omit<SecurityEvent, 'id' | 'createdAt'>): Promise<void> {
    await this.run(
      () => this.prisma.securityEvent.create({ data }).then(() => undefined),
      () => {
        mem.securityEvents.unshift({ ...data, id: crypto.randomUUID(), createdAt: new Date() });
        if (mem.securityEvents.length > 2000) mem.securityEvents.length = 2000;
      },
    );
  }

  listSecurityEvents(userId: string, skip: number, take: number): Promise<SecurityEvent[]> {
    return this.run(
      () =>
        this.prisma.securityEvent.findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          skip,
          take,
        }),
      () => mem.securityEvents.filter((e) => e.userId === userId).slice(skip, skip + take),
    );
  }

  // ---------------------------------------------------------------- Workspace policy

  getWorkspacePolicy(workspaceId: string): Promise<WorkspaceAuthPolicy | null> {
    return this.run(
      () => this.prisma.workspaceAuthPolicy.findUnique({ where: { workspaceId } }),
      () => mem.workspacePolicies.get(workspaceId) || null,
    );
  }

  saveWorkspacePolicy(
    workspaceId: string,
    data: Omit<WorkspaceAuthPolicy, 'workspaceId' | 'createdAt' | 'updatedAt'>,
  ): Promise<WorkspaceAuthPolicy> {
    return this.run(
      () =>
        this.prisma.workspaceAuthPolicy.upsert({
          where: { workspaceId },
          create: { workspaceId, ...data },
          update: data,
        }),
      () => {
        const now = new Date();
        const row = {
          workspaceId,
          createdAt: mem.workspacePolicies.get(workspaceId)?.createdAt || now,
          updatedAt: now,
          ...data,
        };
        mem.workspacePolicies.set(workspaceId, row);
        return row;
      },
    );
  }

  /** Does this account hold an elevated role in any shared workspace? */
  isPrivilegedAnywhere(userId: string): Promise<boolean> {
    return this.run(
      async () => {
        const [owned, member] = await Promise.all([
          this.prisma.workspace.count({
            where: { ownerId: userId, type: { not: 'PERSONAL' }, deletedAt: null },
          }),
          this.prisma.workspaceMembership.count({
            where: {
              userId,
              status: 'ACTIVE',
              workspace: { type: { not: 'PERSONAL' }, deletedAt: null },
              role: { key: { in: ['OWNER', 'ADMIN'] } },
            },
          }),
        ]);
        return owned + member > 0;
      },
      () => false,
    );
  }
}
