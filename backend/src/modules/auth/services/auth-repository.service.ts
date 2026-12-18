import { ConflictException, Injectable } from '@nestjs/common';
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
import { PermissionScope } from '../../rbac/constants/permissions.constant';
import { authDevStore as mem } from '../auth-dev.store';
import {
  isDatabaseConnectionError,
  isLocalDevEnvironment,
  isPrivilegedRoleKey,
  PRIVILEGED_ROLE_KEYS,
  TicketType,
} from '../auth.constants';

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
   * Adopts an owner-created pending account once its contact(s) have been proven, instead of
   * creating a duplicate global account. Supports phone-invited, email-invited, and already
   * phone/email-populated PENDING_ACTIVATION accounts atomically without reactivating
   * suspended/disabled/deleted users or merging conflicting accounts.
   */
  claimOrActivatePendingAccount(params: {
    existingPendingUserId?: string;
    verifiedEmail?: string | null;
    verifiedPhone?: string | null;
    profile: Partial<User>;
    passwordHash?: string;
    oauth?: {
      provider: string;
      providerAccountId: string;
      email: string | null;
      displayName?: string | null;
      avatarUrl?: string | null;
    };
  }): Promise<User | null> {
    const { existingPendingUserId, verifiedEmail, verifiedPhone, profile, passwordHash, oauth } = params;
    return this.run(
      async () => {
        const candidateIds = new Set<string>();
        if (existingPendingUserId) candidateIds.add(existingPendingUserId);

        if (verifiedPhone) {
          const byPhone = await this.prisma.user.findFirst({
            where: { phoneNumber: verifiedPhone, status: 'PENDING_ACTIVATION', deletedAt: null },
            select: { id: true },
          });
          if (byPhone?.id) candidateIds.add(byPhone.id);
        }

        if (verifiedEmail) {
          const byEmail = await this.prisma.user.findFirst({
            where: { email: verifiedEmail, status: 'PENDING_ACTIVATION', deletedAt: null },
            select: { id: true },
          });
          if (byEmail?.id) candidateIds.add(byEmail.id);
        }

        if (typeof this.prisma.invitation?.findMany === 'function' && (verifiedEmail || verifiedPhone)) {
          const invMatches = await this.prisma.invitation.findMany({
            where: {
              kind: 'ACTIVATION',
              provisionedUserId: { not: null },
              status: { in: ['PENDING', 'SENT', 'DELIVERED'] },
              expiresAt: { gt: new Date() },
              OR: [
                ...(verifiedEmail ? [{ recipientEmail: verifiedEmail }] : []),
                ...(verifiedPhone ? [{ recipientPhoneNumber: verifiedPhone }] : []),
              ],
            },
            orderBy: { createdAt: 'asc' },
            select: { provisionedUserId: true },
          });
          for (const inv of invMatches) {
            if (inv.provisionedUserId) candidateIds.add(inv.provisionedUserId);
          }
        } else if (typeof this.prisma.invitation?.findFirst === 'function' && (verifiedEmail || verifiedPhone)) {
          const pending = await this.prisma.invitation.findFirst({
            where: {
              kind: 'ACTIVATION',
              provisionedUserId: { not: null },
              status: { in: ['PENDING', 'SENT', 'DELIVERED'] },
              expiresAt: { gt: new Date() },
              OR: [
                ...(verifiedEmail ? [{ recipientEmail: verifiedEmail }] : []),
                ...(verifiedPhone ? [{ recipientPhoneNumber: verifiedPhone }] : []),
              ],
            },
            orderBy: { createdAt: 'asc' },
          });
          if (pending?.provisionedUserId) candidateIds.add(pending.provisionedUserId);
        }

        if (candidateIds.size === 0) return null;

        const eligibleRows = await this.prisma.user.findMany({
          where: { id: { in: [...candidateIds] }, status: 'PENDING_ACTIVATION', deletedAt: null },
          select: { id: true },
        });
        if (eligibleRows.length === 0) return null;
        if (eligibleRows.length > 1) {
          throw new ConflictException({
            code: 'ACCOUNT_CONFLICT',
            message:
              'Pending invitations for this email and mobile number belong to different accounts. Contact your workspace administrator.',
          });
        }

        const id = eligibleRows[0].id;
        const now = new Date();
        return this.prisma.$transaction(async (tx) => {
          const target = await tx.user.findUnique({ where: { id } });
          if (!target || target.deletedAt || target.status !== 'PENDING_ACTIVATION') {
            return null;
          }

          if (verifiedPhone) {
            const phoneOther = await tx.user.findFirst({
              where: { phoneNumber: verifiedPhone, id: { not: id } },
              select: { id: true },
            });
            if (phoneOther) {
              throw new ConflictException({
                code: 'PHONE_BELONGS_TO_ANOTHER_ACCOUNT',
                message: 'This mobile number is already registered with another account.',
              });
            }
          }

          if (verifiedEmail) {
            const verifiedOther = await tx.user.findFirst({
              where: { email: verifiedEmail, emailVerifiedAt: { not: null }, id: { not: id } },
              select: { id: true },
            });
            if (verifiedOther) {
              throw new ConflictException({
                code: 'IDENTIFIER_BELONGS_TO_ANOTHER_ACCOUNT',
                message: 'Another account already holds this verified email address.',
              });
            }
            await tx.user.updateMany({
              where: { email: verifiedEmail, emailVerifiedAt: null, id: { not: id } },
              data: { email: null },
            });
          }

          if (oauth) {
            const oauthOther = await tx.oAuthAccount.findUnique({
              where: {
                provider_providerAccountId: {
                  provider: oauth.provider,
                  providerAccountId: oauth.providerAccountId,
                },
              },
              select: { userId: true },
            });
            if (oauthOther && oauthOther.userId !== id) {
              throw new ConflictException({
                code: 'GOOGLE_ALREADY_LINKED',
                message: 'This Google account is connected to a different account.',
              });
            }
          }

          const resolvedEmail = verifiedEmail || profile.email || null;
          const resolvedEmailVerifiedAt = verifiedEmail
            ? now
            : profile.email && profile.emailVerifiedAt
              ? profile.emailVerifiedAt
              : null;
          const resolvedPhone = verifiedPhone || profile.phoneNumber || null;
          const resolvedPhoneVerifiedAt = verifiedPhone
            ? now
            : profile.phoneNumber
              ? profile.phoneVerifiedAt || now
              : null;

          const claimed = await tx.user.updateMany({
            where: { id, status: 'PENDING_ACTIVATION', deletedAt: null },
            data: {
              status: 'ACTIVE',
              ...(resolvedEmail ? { email: resolvedEmail, emailVerifiedAt: resolvedEmailVerifiedAt } : {}),
              ...(resolvedPhone ? { phoneNumber: resolvedPhone, phoneVerifiedAt: resolvedPhoneVerifiedAt } : {}),
              ...(profile.displayName ? { displayName: profile.displayName } : {}),
              ...(profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
              ...(profile.accountType &&
              (!target.accountType ||
                target.accountType === 'INTERNAL' ||
                profile.accountType === 'HYBRID')
                ? { accountType: profile.accountType }
                : {}),
              ...(profile.termsAcceptedAt ? { termsAcceptedAt: profile.termsAcceptedAt } : {}),
            },
          });
          if (claimed.count !== 1) return null;

          if (passwordHash) {
            const existingPw = await tx.passwordCredential.findUnique({ where: { userId: id } });
            if (!existingPw) {
              await tx.passwordCredential.create({ data: { userId: id, passwordHash } });
            }
          }

          if (oauth) {
            const userOAuths = await tx.oAuthAccount.findMany({ where: { userId: id } });
            if (!userOAuths.some((a) => a.provider === oauth.provider)) {
              await tx.oAuthAccount.create({
                data: {
                  userId: id,
                  provider: oauth.provider,
                  providerAccountId: oauth.providerAccountId,
                  email: oauth.email,
                  displayName: oauth.displayName ?? null,
                  avatarUrl: oauth.avatarUrl ?? null,
                  lastUsedAt: now,
                },
              });
            }
          }

          // Accounts prepared at platform level have no workspace to join; preserve all workspace/org invitations
          if (typeof tx.invitation?.updateMany === 'function') {
            await tx.invitation.updateMany({
              where: {
                provisionedUserId: id,
                kind: 'ACTIVATION',
                workspaceId: null,
                organizationId: null,
              },
              data: { status: 'ACCEPTED', acceptedAt: now, acceptedBy: id },
            });
          }

          return tx.user.findUnique({ where: { id } });
        });
      },
      () => {
        const match = [...mem.users.values()].find(
          (u) =>
            !u.deletedAt &&
            u.status === 'PENDING_ACTIVATION' &&
            ((existingPendingUserId && u.id === existingPendingUserId) ||
              (verifiedPhone && u.phoneNumber === verifiedPhone) ||
              (verifiedEmail && u.email === verifiedEmail)),
        );
        if (!match) return null;
        const now = new Date();
        Object.assign(match, {
          status: 'ACTIVE',
          ...(verifiedEmail ? { email: verifiedEmail, emailVerifiedAt: now } : {}),
          ...(verifiedPhone ? { phoneNumber: verifiedPhone, phoneVerifiedAt: now } : {}),
          ...(profile.displayName ? { displayName: profile.displayName } : {}),
          ...(profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
          ...(profile.termsAcceptedAt ? { termsAcceptedAt: profile.termsAcceptedAt } : {}),
          updatedAt: now,
        });
        if (passwordHash && !mem.passwords.has(match.id)) {
          this.devSetPassword(match.id, passwordHash);
        }
        if (oauth) this.devLinkOAuth(match.id, oauth);
        return match;
      },
    );
  }

  claimPendingAccount(
    channel: 'WHATSAPP' | 'EMAIL',
    contact: string,
    profile: Partial<User>,
  ): Promise<User | null> {
    return this.claimOrActivatePendingAccount({
      verifiedEmail: channel === 'EMAIL' ? contact : profile.email || null,
      verifiedPhone: channel === 'WHATSAPP' ? contact : profile.phoneNumber || null,
      profile,
    });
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

  /** Does this account hold an elevated system, HR/payroll/managerial, custom, or org-level role anywhere? */
  isPrivilegedAnywhere(userId: string): Promise<boolean> {
    return this.run(
      async () => {
        const now = new Date();
        const activeMembershipFilter = {
          userId,
          status: 'ACTIVE',
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          workspace: { type: { not: 'PERSONAL' }, deletedAt: null, status: { not: 'DELETED' } },
        };

        const [ownedWs, ownedOrg, platAdmin] = await Promise.all([
          this.prisma.workspace.count({
            where: { ownerId: userId, type: { not: 'PERSONAL' }, deletedAt: null, status: { not: 'DELETED' } },
          }),
          typeof (this.prisma as any).organization?.count === 'function'
            ? (this.prisma as any).organization.count({
                where: { ownerId: userId, deletedAt: null, status: 'ACTIVE' },
              })
            : Promise.resolve(0),
          typeof (this.prisma as any).platformAdmin?.count === 'function'
            ? (this.prisma as any).platformAdmin.count({
                where: { userId, status: 'ACTIVE' },
              })
            : Promise.resolve(0),
        ]);
        if (ownedWs + ownedOrg + platAdmin > 0) return true;

        if (typeof this.prisma.workspaceMembership?.findMany === 'function') {
          const memberships = await this.prisma.workspaceMembership.findMany({
            where: activeMembershipFilter,
            select: {
              role: {
                select: {
                  key: true,
                  permissions: {
                    where: { granted: true, scope: { not: PermissionScope.NO_ACCESS } },
                    select: { permission: { select: { key: true } } },
                  },
                },
              },
              permissionOverrides: {
                select: { effect: true, scope: true, permission: { select: { key: true } } },
              },
            },
          });
          for (const m of memberships) {
            const grantedKeys = new Set<string>();
            for (const rp of m.role?.permissions || []) {
              if (rp?.permission?.key) grantedKeys.add(rp.permission.key);
            }
            for (const ov of m.permissionOverrides || []) {
              const key = ov?.permission?.key;
              if (!key) continue;
              if (ov.effect === 'DENY' || ov.scope === PermissionScope.NO_ACCESS) {
                grantedKeys.delete(key);
              } else if (ov.effect === 'ALLOW') {
                grantedKeys.add(key);
              }
            }
            if (isPrivilegedRoleKey(false, m.role?.key, { grantedPermissionKeys: grantedKeys })) {
              return true;
            }
          }
        } else {
          const count = await this.prisma.workspaceMembership.count({
            where: {
              ...activeMembershipFilter,
              role: { key: { in: [...PRIVILEGED_ROLE_KEYS] } },
            },
          });
          if (count > 0) return true;
        }

        if (typeof (this.prisma as any).organizationMembership?.findMany === 'function') {
          const orgMemberships = await (this.prisma as any).organizationMembership.findMany({
            where: {
              userId,
              status: 'ACTIVE',
              organization: { deletedAt: null, status: 'ACTIVE' },
            },
            select: {
              role: {
                select: {
                  key: true,
                  permissions: {
                    where: { granted: true, scope: { not: PermissionScope.NO_ACCESS } },
                    select: { permission: { select: { key: true } } },
                  },
                },
              },
            },
          });
          for (const om of orgMemberships) {
            const grantedKeys = (om.role?.permissions || [])
              .map((rp: any) => rp?.permission?.key)
              .filter(Boolean);
            if (
              isPrivilegedRoleKey(false, undefined, {
                orgRoleKey: om.role?.key,
                grantedPermissionKeys: grantedKeys,
              })
            ) {
              return true;
            }
          }
        } else if (typeof (this.prisma as any).organizationMembership?.count === 'function') {
          const orgCount = await (this.prisma as any).organizationMembership.count({
            where: {
              userId,
              status: 'ACTIVE',
              organization: { deletedAt: null, status: 'ACTIVE' },
              role: { key: { in: [...PRIVILEGED_ROLE_KEYS] } },
            },
          });
          if (orgCount > 0) return true;
        }

        return false;
      },
      () => false,
    );
  }
}
