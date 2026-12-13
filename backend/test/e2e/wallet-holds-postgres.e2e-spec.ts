/**
 * AUTO-RT-002: direct wallet charges, admin debits and refunds must not spend money that an active hold reserved.
 * Runs on a REAL PostgreSQL database whose name ends in _test (default `task_management_walletholds_test`; create it
 * with `DATABASE_URL=<that url> npx prisma migrate deploy`). Never the development database.
 */
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../src/core/database/prisma.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { PlatformSettingsService } from '../../src/modules/saas/core/platform-settings.service';
import { WalletsService } from '../../src/modules/saas/core/wallets.service';
import { CentralWalletService } from '../../src/modules/saas/core/central-wallet.service';

function testUrl(): string {
  if (process.env.WALLET_HOLDS_TEST_DATABASE_URL) return process.env.WALLET_HOLDS_TEST_DATABASE_URL;
  const m = fs
    .readFileSync(path.join(__dirname, '../../.env'), 'utf8')
    .match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '').replace('task_management_dev', 'task_management_walletholds_test');
}
const URL_ = testUrl();
if (!/_test(\?|$)/.test(URL_)) throw new Error('Refusing to run against a non-test database.');

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
const db = prisma as unknown as PrismaService;
const settings = { get: async () => 'INR' } as unknown as PlatformSettingsService;
const wallets = new WalletsService(db, settings);
// quote() is not used here, so no entitlements are needed
const central = new CentralWalletService(db, wallets, {} as EntitlementsService);

const RUN = `wh${Date.now()}`;
let workspaceId = '';

async function seedWorkspace(): Promise<string> {
  const user = await prisma.user.create({
    data: { email: `${RUN}@example.com`, displayName: 'Wallet hold test' },
  });
  const ws = await prisma.workspace.create({
    data: { name: `Wallet ${RUN}`, slug: RUN, ownerId: user.id, createdBy: user.id },
  });
  return ws.id;
}

type Quote = Parameters<CentralWalletService['reserve']>[1]['quote'];
const quote = (amountMinor: number): Quote =>
  ({
    kind: 'CHARGEABLE',
    meterKey: 'automation_runs',
    quantity: 1,
    unitPriceMinor: amountMinor,
    unitSize: 1,
    amountMinor,
    currency: 'INR',
    priceVersion: 'test',
  }) as Quote;

describe('wallet charges respect holds (AUTO-RT-002, real PostgreSQL)', () => {
  beforeAll(async () => {
    workspaceId = await seedWorkspace();
    await wallets.credit(workspaceId, {
      kind: 'CASH',
      amountMinor: 1000,
      category: 'RECHARGE',
      reason: 'test top-up',
      reference: `${RUN}:topup`,
    });
    const r = await central.reserve(workspaceId, {
      reference: `${RUN}:hold`,
      quote: quote(800),
      scope: 'NOTIFICATION',
      expiresAt: new Date(Date.now() + 60 * 60_000),
    });
    expect(r.status).toBe('HELD');
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('refuses a charge that would eat into the held amount', async () => {
    expect(await wallets.available(workspaceId)).toBe(200);
    expect(await wallets.charge(workspaceId, 300, 'whatsapp usage', `${RUN}:c1`)).toBe(
      'INSUFFICIENT',
    );
    expect(await wallets.charge(workspaceId, 200, 'whatsapp usage', `${RUN}:c2`)).toBe('CHARGED');
    const total = await prisma.wallet.aggregate({
      where: { workspaceId },
      _sum: { balanceMinor: true },
    });
    expect(total._sum.balanceMinor).toBe(800);
  });

  it('refuses an admin-style debit below the held amount with FUNDS_HELD', async () => {
    await expect(
      wallets.debit(
        workspaceId,
        {
          kind: 'CASH',
          amountMinor: 1,
          category: 'ADJUSTMENT',
          reason: 'test',
          reference: `${RUN}:adj`,
        },
        undefined,
        { respectHolds: true },
      ),
    ).rejects.toMatchObject({ response: { code: 'FUNDS_HELD' } });
  });

  it('still lets the hold itself commit in full', async () => {
    const c = await central.commit(`${RUN}:hold`, 1);
    expect(c.status).toBe('COMMITTED');
    const total = await prisma.wallet.aggregate({
      where: { workspaceId },
      _sum: { balanceMinor: true },
    });
    expect(total._sum.balanceMinor).toBe(0);
  });
});
