/**
 * Provisions the platform owner. Needs server and database access; there is no web route for this.
 *   npm run platform:grant-owner            (asks for the account's verified email or mobile number)
 * The account must already exist, be verified, and must turn on two-factor authentication to use the panel.
 */
import 'dotenv/config';
import * as readline from 'readline/promises';
import { PrismaClient } from '@prisma/client';
import { PlatformAuditService } from '../modules/saas/core/platform-audit.service';
import { PrismaService } from '../core/database/prisma.service';

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const role = await prisma.platformRole.findUnique({ where: { key: 'PLATFORM_OWNER' } });
    if (!role) throw new Error('Start the backend once so the platform roles are created, then run this again.');
    const owner = await prisma.platformAdmin.findFirst({ where: { isPrimaryOwner: true }, include: { user: true } });
    if (owner) throw new Error(`A platform owner already exists (${owner.user.displayName || owner.userId}).`);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const id = (await rl.question('Verified email or mobile number (+country code) of the owner account: ')).trim();
    const value = id.includes('@') ? id.toLowerCase() : id.replace(/[\s()-]/g, '');
    const user = await prisma.user.findFirst({
      where: {
        status: 'ACTIVE',
        OR: [
          { email: value, emailVerifiedAt: { not: null } },
          { phoneNumber: value, phoneVerifiedAt: { not: null } },
        ],
      },
    });
    if (!user) throw new Error('No active, verified account uses that contact. Register and verify it first.');
    const yes = (await rl.question(`Make "${user.displayName || user.id}" the platform owner? Type YES: `)).trim();
    rl.close();
    if (yes !== 'YES') throw new Error('Cancelled. Nothing was changed.');
    await prisma.$transaction(async (tx) => {
      const data = { roleId: role.id, status: 'ACTIVE', isPrimaryOwner: true };
      const a = await tx.platformAdmin.upsert({ where: { userId: user.id }, create: { userId: user.id, ...data }, update: data });
      await new PlatformAuditService(prisma as unknown as PrismaService).log(
        { userId: null, label: 'Server console' },
        { action: 'admin.owner.provisioned', targetType: 'platform_admin', targetId: a.id, updated: { userId: user.id } },
        tx,
      );
    });
    console.log('Done. Sign in, turn on two-factor authentication in Account > Security, then open /super-admin.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
