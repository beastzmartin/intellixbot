import { ForbiddenException } from '@nestjs/common';

export interface VerifiedIdentity {
  /** Ownership-proven E.164 number, or null. */
  phone: string | null;
  /** Ownership-proven lower-case e-mail, or null. */
  email: string | null;
}

export interface InvitationTarget {
  phone?: string | null;
  email?: string | null;
}

export function verifiedIdentity(user: {
  phoneNumber: string | null;
  phoneVerifiedAt: Date | null;
  email: string | null;
  emailVerifiedAt: Date | null;
}): VerifiedIdentity {
  return {
    phone: user.phoneVerifiedAt ? user.phoneNumber : null,
    email: user.emailVerifiedAt && user.email ? user.email.trim().toLowerCase() : null,
  };
}

/** An addressed invitation can only be used by someone who has *verified* one of its contacts. */
export function matchesInvitationRecipient(
  target: InvitationTarget,
  who: VerifiedIdentity,
): boolean {
  const email = target.email?.trim().toLowerCase() || null;
  if (!target.phone && !email) return true;
  return Boolean(
    (target.phone && who.phone && target.phone === who.phone) ||
    (email && who.email && email === who.email),
  );
}

export function assertInvitationRecipient(
  target: InvitationTarget,
  who: VerifiedIdentity,
  code = 'INVITATION_RECIPIENT_MISMATCH',
): void {
  if (matchesInvitationRecipient(target, who)) return;
  const contact =
    target.phone && target.email
      ? 'mobile number or email address'
      : target.phone
        ? 'mobile number'
        : 'email address';
  throw new ForbiddenException({
    code,
    message: `This invitation was sent to a different ${contact}. Sign in with that ${contact}, or verify it in Account Settings, then open the invitation again.`,
  });
}
