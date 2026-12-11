/**
 * DEC-353 on REAL PostgreSQL: low-balance alerts raised inside wallet debits (P0-3), their idempotency and re-arming,
 * concurrent settlement, and giving back unused included allowance.
 * Runs only against a database whose name ends in _test (default `task_management_walletholds_test`; create it with
 * `DATABASE_URL=<that url> npx prisma migrate deploy`). Never the development database.
 */
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../src/core/database/prisma.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { PlatformSettingsService } from '../../src/modules/saas/core/platform-settings.service';
import { WalletsService } from '../../src/modules/saas/core/wallets.service';
import { CentralWalletService } from '../../src/modules/saas/core/central-wallet.service';
import { OutboxService } from '../../src/modules/events/services/outbox.service';
import { WalletAlertService } from '../../src/modules/saas/customer/wallet-alert.service';

function testUrl(): string {
  if (process.env.WALLET_HOLDS_TEST_DATABASE_URL) return process.env.WALLET_HOLDS_TEST_DATABASE_URL;
  const m = fs.readFileSync(path.join(__dirname, '../../.env'), 'utf8').match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '').replace('task_management_dev', 'task_management_walletholds_test');
}
const URL_ = testUrl();
if (!/_test(\?|$)/.test(URL_)) throw new Error('Refusing to run against a non-test database.');

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
const db = prisma as unknown as PrismaService;
const settings = { get: async () => 'INR' } as unknown as PlatformSettingsService;
const outbox = new OutboxService(db);
const wallets = new WalletsService(db, settings, outbox);
const entitlements = { forWorkspace: async () => ({ planCode: 't', limits: { whatsapp_messages: 5 } }) } as unknown as EntitlementsService;
const central = new CentralWalletService(db, wallets, entitlements);
const authz = { assertPermission: async () => undefined, can: async () => true } as any;
const alerts = new WalletAlertService(db, authz);

const RUN = `ncc${Date.now()}`;
let workspaceId = '';
let ownerId = '';

const lowEvents = () =>
  prisma.outboxEvent.findMany({ where: { eventType: 'billing.alert', workspaceId } }).then((rows) =>
    rows.filter((r) => {
      const p = JSON.parse(r.payload);
      return p.data?._producer === 'saas.wallet' && p.data?.alertType === 'LOW_BALANCE';
    }),
  );

const quote = (amountMinor: number) =>
  ({ kind: 'CHARGEABLE', meterKey: 'whatsapp_messages', quantity: 1, unitPriceMinor: amountMinor, unitSize: 1, amountMinor, currency: 'INR', priceVersion: 't' }) as any;

async function spend(ref: string, amount: number) {
  const r = await central.reserve(workspaceId, { reference: ref, quote: quote(amount), scope: 'NOTIFICATION', expiresAt: new Date(Date.now() + 600_000) });
  expect(r.status).toBe('HELD');
  return central.commit(ref, 1);
}

describe('Notification Command Center on PostgreSQL (DEC-353)', () => {
  beforeAll(async () => {
    const user = await prisma.user.create({ data: { email: `${RUN}@example.com`, displayName: 'NCC test' } });
    ownerId = user.id;
    const ws = await prisma.workspace.create({ data: { name: `NCC ${RUN}`, slug: RUN, ownerId, createdBy: ownerId } });
    workspaceId = ws.id;
    await wallets.credit(workspaceId, { kind: 'CASH', amountMinor: 1000, category: 'RECHARGE', reason: 'test', reference: `${RUN}:topup` });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('saves a customer threshold (validated, audited path) and reports it armed', async () => {
    const v = await alerts.update(ownerId, workspaceId, { thresholdMinor: 500, recipientMode: 'OWNER_ONLY', channels: ['EMAIL'] });
    expect(v).toMatchObject({ enabled: true, thresholdMinor: 500, state: 'ARMED', basis: 'TOTAL_BALANCE', totalBalanceMinor: 1000 });
    // In-app is always added so the alert can arrive when the wallet cannot pay for email
    expect(v.channels).toEqual(['IN_APP', 'EMAIL']);
  });

  it('21. a central-wallet commit that crosses the threshold writes exactly one alert event in the same transaction', async () => {
    await spend(`${RUN}:a`, 300); // 700: above
    expect(await lowEvents()).toHaveLength(0);
    await spend(`${RUN}:b`, 250); // 450: crossed
    expect(await lowEvents()).toHaveLength(1);
    expect((await alerts.view(workspaceId)).state).toBe('TRIGGERED');
  });

  it('22. further debits below the threshold do not alert again', async () => {
    await spend(`${RUN}:c`, 50);
    await wallets.charge(workspaceId, 25, 'metering', `${RUN}:meter`);
    expect(await lowEvents()).toHaveLength(1);
  });

  it('23. a recharge above the threshold re-arms; the next crossing alerts once more', async () => {
    await wallets.credit(workspaceId, { kind: 'CASH', amountMinor: 1000, category: 'RECHARGE', reason: 'test', reference: `${RUN}:topup2` });
    expect((await alerts.view(workspaceId)).state).toBe('ARMED');
    const total = (await alerts.view(workspaceId)).totalBalanceMinor;
    await spend(`${RUN}:d`, total - 400);
    expect(await lowEvents()).toHaveLength(2);
  });

  it('22b. concurrent debits that both cross produce one alert', async () => {
    await wallets.credit(workspaceId, { kind: 'CASH', amountMinor: 2000, category: 'RECHARGE', reason: 'test', reference: `${RUN}:topup3` });
    const before = (await lowEvents()).length;
    const total = (await alerts.view(workspaceId)).totalBalanceMinor;
    const each = Math.ceil((total - 400) / 2);
    await Promise.all([spend(`${RUN}:p1`, each), spend(`${RUN}:p2`, each)]);
    expect((await lowEvents()).length).toBe(before + 1);
  });

  it('13. concurrent workers committing the same hold charge it once', async () => {
    const r = await central.reserve(workspaceId, { reference: `${RUN}:race`, quote: quote(10), scope: 'NOTIFICATION', expiresAt: new Date(Date.now() + 600_000) });
    expect(r.status).toBe('HELD');
    const out = await Promise.all([central.commit(`${RUN}:race`, 1), central.commit(`${RUN}:race`, 1), central.commit(`${RUN}:race`, 1)]);
    expect(out.filter((o) => o.status === 'COMMITTED')).toHaveLength(1);
    const debits = await prisma.walletTransaction.count({ where: { reference: { startsWith: `hold:${RUN}:race` } } });
    expect(debits).toBe(1);
  });

  it('12. unused included allowance is given back exactly once', async () => {
    expect(await central.consumeIncluded(workspaceId, 'whatsapp_messages', 1, `${RUN}:incl`)).toBe(true);
    const period = new Date().toISOString().slice(0, 7);
    const after = await prisma.usageCounter.findUnique({ where: { workspaceId_metric_period: { workspaceId, metric: 'whatsapp_messages', period } } });
    const [a, b] = await Promise.all([
      central.restoreIncluded(workspaceId, 'whatsapp_messages', 1, `${RUN}:incl`),
      central.restoreIncluded(workspaceId, 'whatsapp_messages', 1, `${RUN}:incl`),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const restored = await prisma.usageCounter.findUnique({ where: { workspaceId_metric_period: { workspaceId, metric: 'whatsapp_messages', period } } });
    expect(restored!.value).toBe(after!.value - 1);
  });

  it('turning the alert off stops alerts', async () => {
    await alerts.update(ownerId, workspaceId, { thresholdMinor: null });
    const before = (await lowEvents()).length;
    await spend(`${RUN}:off`, 5);
    expect((await lowEvents()).length).toBe(before);
    expect((await alerts.view(workspaceId)).state).toBe('OFF');
  });
});
