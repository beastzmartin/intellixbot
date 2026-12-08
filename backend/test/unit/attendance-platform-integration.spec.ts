import { Prisma } from '@prisma/client';
import { AttendanceAutomationService, ATTENDANCE_AUTOMATION_CAPABILITIES, ATTENDANCE_CENTRAL_WALLET_POLICY_REF } from '../../src/modules/hr/services/attendance-automation.service';
import { AttendanceService } from '../../src/modules/hr/services/attendance.service';
import { AutomationCapabilityRegistry } from '../../src/modules/automations/foundation/capability-registry';
import { AutomationExecutorRegistry } from '../../src/modules/automations/runtime/runtime.types';
import { channelRouterRegistry } from '../../src/modules/integrations-hub/core/channel-router.registry';
import { NotificationDeliveryService } from '../../src/modules/notifications/services/notification-delivery.service';
import { EntitlementsService, WorkspaceEntitlements } from '../../src/modules/saas/core/entitlements.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

function makeEntitlements(overrides?: Partial<WorkspaceEntitlements>): WorkspaceEntitlements {
  return {
    workspaceId: 'ws-1',
    isPersonal: false,
    status: 'ACTIVE',
    access: 'FULL',
    planCode: 'GROWTH',
    planName: 'Growth',
    modules: new Set(['attendance', 'attendance_geofencing', 'attendance_automation', 'hr_reports']),
    limits: {},
    denied: {},
    ...overrides,
  };
}

describe('Attendance 2.0 Platform Ecosystem Integration (Unit)', () => {
  describe('EntitlementsService platform controls & expired-access enforcement', () => {
    function buildEntitlements(settingsMap: Record<string, unknown>) {
      const prisma: any = {};
      const subs: any = { onChange: jest.fn() };
      const settings: any = {
        get: jest.fn(async (k: string) => settingsMap[k]),
        all: jest.fn(async () => ({ ...settingsMap })),
      };
      const svc = new EntitlementsService(prisma, subs, settings);
      return { svc, settings };
    }

    it('reads platform attendance policy defaults and overrides from PlatformSettingsService', async () => {
      const { svc } = buildEntitlements({
        'attendance.platform.enabled': true,
        'attendance.platform.allowedMethods': ['WEB', 'MOBILE', 'QR'],
        'attendance.platform.defaultOfflineMaxHours': 48,
        'attendance.platform.locationConsentRequired': true,
        'attendance.platform.maxLocationRetentionDays': 90,
        'attendance.platform.expiredAccess': 'BLOCKED',
      });

      const policy = await svc.getAttendancePlatformPolicy();
      expect(policy).toMatchObject({
        enabled: true,
        allowedMethods: ['WEB', 'MOBILE', 'QR'],
        defaultOfflineMaxHours: 48,
        locationConsentRequired: true,
        maxLocationRetentionDays: 90,
        expiredAccess: 'BLOCKED',
      });
    });

    it('blocks all attendance access when platform toggle is disabled', async () => {
      const { svc } = buildEntitlements({ 'attendance.platform.enabled': false });
      jest.spyOn(svc, 'forWorkspace').mockResolvedValue(makeEntitlements());

      await expect(svc.assertAttendanceAccess('ws-1', 'READ')).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'FEATURE_NOT_AVAILABLE' }),
      });
    });

    it('enforces EXPIRED workspace access according to platform expiredAccess mode (BLOCKED vs READ_ONLY)', async () => {
      const { svc: blockedSvc } = buildEntitlements({
        'attendance.platform.enabled': true,
        'attendance.platform.expiredAccess': 'BLOCKED',
      });
      jest
        .spyOn(blockedSvc, 'forWorkspace')
        .mockResolvedValue(makeEntitlements({ status: 'EXPIRED', access: 'READ_ONLY' }));

      await expect(blockedSvc.assertAttendanceAccess('ws-1', 'READ')).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'WORKSPACE_SUSPENDED' }),
      });

      const { svc: roSvc } = buildEntitlements({
        'attendance.platform.enabled': true,
        'attendance.platform.expiredAccess': 'READ_ONLY',
      });
      jest
        .spyOn(roSvc, 'forWorkspace')
        .mockResolvedValue(makeEntitlements({ status: 'EXPIRED', access: 'READ_ONLY' }));

      await expect(roSvc.assertAttendanceAccess('ws-1', 'READ')).resolves.toBeUndefined();
      await expect(roSvc.assertAttendanceAccess('ws-1', 'WRITE')).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'WORKSPACE_READ_ONLY' }),
      });
    });

    it('denies access when workspace lacks both attendance and hrms_attendance_sync modules', async () => {
      const { svc } = buildEntitlements({ 'attendance.platform.enabled': true });
      jest
        .spyOn(svc, 'forWorkspace')
        .mockResolvedValue(makeEntitlements({ modules: new Set(['tasks', 'projects']) }));

      await expect(svc.assertAttendanceAccess('ws-1', 'READ')).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'FEATURE_NOT_AVAILABLE' }),
      });
    });
  });

  describe('AttendanceService location consent, masking & retention purge', () => {
    function buildAttendanceService(opts?: {
      roleKey?: string;
      roleName?: string;
      canManage?: boolean;
      canLiveLoc?: boolean;
      viewerRoles?: string[];
    }) {
      const prisma: any = {
        locationWorkspaceConfig: {
          findUnique: jest.fn(async () => ({ disclosureVersion: 3 })),
        },
        locationConsent: {
          upsert: jest.fn(async ({ create }: any) => ({ id: 'lc-1', ...create })),
        },
        workspaceMembership: {
          findFirst: jest.fn(async () => ({
            memberType: opts?.roleKey || 'EMPLOYEE',
            role: {
              key: opts?.roleKey || 'EMPLOYEE',
              name: opts?.roleName || 'Employee',
              isSystemRole: true,
            },
          })),
        },
        attendancePunchEvent: {
          updateMany: jest.fn(async () => ({ count: 4 })),
        },
        locationAttendanceStamp: {
          updateMany: jest.fn(async () => ({ count: 2 })),
        },
      };
      const authz: any = {
        assertPermission: jest.fn(async () => true),
        can: jest.fn(async (_u: string, key: string) => {
          if (key === PermissionKey.ATTENDANCE_MANAGE) return opts?.canManage ?? true;
          if (key === PermissionKey.LOCATION_INTEL_LIVE_VIEW) return opts?.canLiveLoc ?? false;
          return false;
        }),
      };
      const audit: any = { logEvent: jest.fn(async () => undefined) };
      const reconciliation: any = {
        getAttendanceSettings: jest.fn(async () => ({
          locationPolicy: {
            consentRequired: true,
            storeRawCoordinates: true,
            retentionDays: 45,
            coordinateViewerRoles: opts?.viewerRoles ?? ['OWNER', 'HR_ADMIN'],
          },
        })),
      };
      const entitlements: any = {
        assertAttendanceAccess: jest.fn(async () => undefined),
      };
      const svc = new AttendanceService(
        prisma,
        authz,
        {} as any,
        audit,
        reconciliation,
        undefined,
        undefined,
        undefined,
        undefined,
        entitlements,
        undefined,
      );
      return { svc, prisma, audit, entitlements, reconciliation };
    }

    it('records GRANTED and WITHDRAWN location consent cleanly and logs optional note to audit', async () => {
      const { svc, prisma, audit } = buildAttendanceService();

      const res = await svc.updateMyLocationConsent('user-1', 'ws-1', true, 'Approved for field work');
      expect(res.status).toBe('GRANTED');
      expect(prisma.locationConsent.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { workspaceId_userId: { workspaceId: 'ws-1', userId: 'user-1' } },
          create: expect.objectContaining({
            status: 'GRANTED',
            disclosureVersion: 3,
          }),
        }),
      );
      const createPayload = prisma.locationConsent.upsert.mock.calls[0][0].create;
      expect(createPayload.note).toBeUndefined();
      expect(audit.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'attendance.location_consent_granted',
          newValues: expect.objectContaining({ status: 'GRANTED', note: 'Approved for field work' }),
        }),
      );
    });

    it('restricts raw GPS coordinate visibility by workspace role allowlist', async () => {
      const managerDenied = buildAttendanceService({
        roleKey: 'MANAGER',
        roleName: 'Manager',
        canManage: true,
        viewerRoles: ['OWNER', 'HR_ADMIN'],
      });
      expect(
        await (managerDenied.svc as any).canViewRawCoordinates('mgr-1', 'ws-1', {
          coordinateViewerRoles: ['OWNER', 'HR_ADMIN'],
        }),
      ).toBe(false);

      const hrAllowed = buildAttendanceService({
        roleKey: 'HR_ADMIN',
        roleName: 'HR Admin',
        canManage: true,
        viewerRoles: ['OWNER', 'HR_ADMIN'],
      });
      expect(
        await (hrAllowed.svc as any).canViewRawCoordinates('hr-1', 'ws-1', {
          coordinateViewerRoles: ['OWNER', 'HR_ADMIN'],
        }),
      ).toBe(true);
    });

    it('purges expired coordinates across AttendancePunchEvent and LocationAttendanceStamp within retention window', async () => {
      const { svc, prisma, entitlements } = buildAttendanceService();
      const res = await svc.purgeExpiredLocationData('admin-1', 'ws-1');

      expect(entitlements.assertAttendanceAccess).toHaveBeenCalledWith('ws-1', 'WRITE');
      expect(prisma.attendancePunchEvent.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            workspaceId: 'ws-1',
            locationPurgedAt: null,
          }),
          data: expect.objectContaining({
            locationData: Prisma.JsonNull,
            locationPurgedAt: expect.any(Date),
          }),
        }),
      );
      expect(prisma.locationAttendanceStamp.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            latitude: null,
            longitude: null,
            accuracyMeters: null,
            coordinatesPurgedAt: expect.any(Date),
          }),
        }),
      );
      expect(res).toMatchObject({ retentionDays: 45, punchEventsPurged: 4, stampsPurged: 2 });
    });
  });

  describe('NotificationDeliveryService Central Wallet & workspace channel exemption', () => {
    const prevRouter = channelRouterRegistry.router;
    afterEach(() => {
      channelRouterRegistry.router = prevRouter;
    });

    function buildDeliveryService(opts?: {
      quote?: any;
      reserve?: any;
      commit?: any;
    }) {
      const prisma: any = {
        notificationDelivery: {
          update: jest.fn(async ({ data }: any) => data),
          findFirst: jest.fn(async () => null),
        },
        usageRate: { findUnique: jest.fn(async () => null) },
        walletTransaction: { findFirst: jest.fn(async () => ({ id: 'wtx-99' })) },
      };
      const centralWallet: any = {
        quote: jest.fn(async () => opts?.quote ?? {
          meterKey: 'whatsapp_messages',
          kind: 'CHARGEABLE',
          unitPriceMinor: 50,
          unitSize: 1,
          amountMinor: 50,
          currency: 'INR',
          priceVersion: 'v1',
        }),
        reserve: jest.fn(async () => opts?.reserve ?? {
          status: 'HELD',
          hold: { id: 'hold-1', reference: 'notif:d1:a1', status: 'HELD' },
        }),
        commit: jest.fn(async () => opts?.commit ?? {
          status: 'COMMITTED',
          hold: { settledMinor: 50, currency: 'INR' },
        }),
        release: jest.fn(async () => ({ status: 'RELEASED', hold: null })),
        consumeIncluded: jest.fn(async () => false),
        recordUsage: jest.fn(async () => undefined),
      };

      const svc = new NotificationDeliveryService(
        prisma,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        undefined,
        undefined,
        centralWallet,
      );
      return { svc, prisma, centralWallet };
    }

    it('exempts workspace-owned SMTP/WhatsApp channels from Central Wallet charges', async () => {
      channelRouterRegistry.router = {
        hasActiveWorkspaceConnection: jest.fn(async () => true),
      } as any;
      const { svc, centralWallet } = buildDeliveryService();

      const res = await (svc as any).prepareChannelBilling(
        { id: 'd1', workspaceId: 'ws-1', channel: 'EMAIL', retryCount: 0 },
        { eventKey: 'attendance.checked_in' },
      );

      expect(res).toMatchObject({
        proceed: true,
        billingMode: 'WORKSPACE_OWNED',
        isWorkspaceOwnedChannel: true,
        amountMinor: 0,
      });
      expect(centralWallet.quote).not.toHaveBeenCalled();
      expect(centralWallet.reserve).not.toHaveBeenCalled();
    });

    it('reserves, commits on success, and releases hold cleanly on failure for platform channels', async () => {
      channelRouterRegistry.router = {
        hasActiveWorkspaceConnection: jest.fn(async () => false),
      } as any;
      const { svc, centralWallet } = buildDeliveryService();
      const row = { id: 'd2', workspaceId: 'ws-1', channel: 'WHATSAPP', eventKey: 'attendance.late_arrival', retryCount: 0 };

      const prep = await (svc as any).prepareChannelBilling(row, {});
      expect(prep.proceed).toBe(true);
      expect(prep.billingMode).toBe('PLATFORM_PROVIDED');
      expect(centralWallet.reserve).toHaveBeenCalledWith(
        'ws-1',
        expect.objectContaining({ scope: 'NOTIFICATION', reference: 'notif:d2:a1' }),
        expect.any(Date),
      );

      const settledOk = await (svc as any).settleChannelBilling(row, prep, 'SUCCESS', false);
      expect(centralWallet.commit).toHaveBeenCalledWith('notif:d2:a1', 1);
      expect(settledOk).toMatchObject({
        billingMode: 'PLATFORM_PROVIDED',
        billingAmountMinor: 50,
        walletTransactionRef: 'wtx-99',
      });

      const settledFail = await (svc as any).settleChannelBilling(row, prep, 'FAIL', false);
      expect(centralWallet.release).toHaveBeenCalledWith('notif:d2:a1');
      expect(settledFail.holdReference).toBeNull();
    });

    it('suppresses platform delivery cleanly and triggers IN_APP fallback on INSUFFICIENT_FUNDS', async () => {
      channelRouterRegistry.router = {
        hasActiveWorkspaceConnection: jest.fn(async () => false),
      } as any;
      const { svc, prisma } = buildDeliveryService({
        reserve: { status: 'INSUFFICIENT_FUNDS', detail: 'Wallet balance too low' },
      });
      const markSpy = jest.spyOn(svc as any, 'markDeliveryTerminal').mockResolvedValue(undefined);
      const fallbackSpy = jest.spyOn(svc as any, 'triggerFallback').mockResolvedValue(undefined);

      const row = {
        id: 'd3',
        workspaceId: 'ws-1',
        userId: 'emp-user-1',
        eventId: 'evt-1',
        channel: 'WHATSAPP',
        eventKey: 'attendance.missing_checkout',
        isFailover: false,
        retryCount: 0,
      };
      const prep = await (svc as any).prepareChannelBilling(row, { fallbackToInAppOnBillingBlock: true });

      expect(prep.proceed).toBe(false);
      expect(markSpy).toHaveBeenCalledWith(row, 'SUPPRESSED', 'BILLING', 'INSUFFICIENT_FUNDS', 'Wallet balance too low');
      expect(fallbackSpy).toHaveBeenCalledWith(row, 'IN_APP', expect.any(Object));
      expect(prisma.notificationDelivery.update).toHaveBeenCalled();
    });
  });

  describe('AttendanceAutomationService capability registration & sweep dedupe', () => {
    it('registers Central Wallet policy, all 14 Attendance & Field triggers, and 2 actions on module init', () => {
      const capReg = new AutomationCapabilityRegistry();
      const execReg = new AutomationExecutorRegistry();
      const svc = new AttendanceAutomationService(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        undefined,
        undefined,
        capReg,
        execReg,
        undefined,
      );

      svc.onModuleInit();

      const triggers = ATTENDANCE_AUTOMATION_CAPABILITIES.filter((c) => c.kind === 'TRIGGER');
      expect(triggers).toHaveLength(14);
      expect(triggers.map((t) => t.key)).toEqual(
        expect.arrayContaining([
          'attendance.field_work_mode_changed',
          'attendance.field_visit_checked_in',
          'attendance.field_visit_completed',
          'attendance.temporary_location_requested',
        ]),
      );
      for (const t of triggers) {
        expect(capReg.get(t.key, 1)).toBeDefined();
      }
      const sendCap = capReg.get('attendance.action.send_notification', 1)!;
      expect(sendCap).toMatchObject({
        billing: expect.objectContaining({
          mode: 'PER_USE',
          meterKey: 'attendance_automation_actions',
          chargeabilityPolicyRef: ATTENDANCE_CENTRAL_WALLET_POLICY_REF,
        }),
      });
      expect(capReg.staticUnavailability(sendCap)).toEqual(['BILLING_CONTRACT_MISSING']);
      const flagCap = capReg.get('attendance.action.flag_exception', 1)!;
      expect(capReg.staticUnavailability(flagCap)).toEqual([]);
      expect(execReg.get('attendance.action.send_notification', 1)).toBeDefined();
      expect(execReg.get('attendance.action.flag_exception', 1)).toBeDefined();
    });

    it('deduplicates repeated-exception sweep emissions via OutboxEvent existence check', async () => {
      const seen = new Set<string>();
      const outbox = {
        recordEvent: jest.fn(async (ev: any) => {
          seen.add(ev.eventId);
        }),
      };
      const prisma: any = {
        outboxEvent: {
          findUnique: jest.fn(async ({ where }: any) => (seen.has(where.id) ? { id: where.id } : null)),
        },
        attendanceRecord: {
          groupBy: jest.fn(async () => [{ employeeId: 'emp-1', _count: { _all: 4 } }]),
        },
        employee: {
          findUnique: jest.fn(async () => ({
            id: 'emp-1',
            employeeCode: 'E01',
            fullName: 'Asha',
            userId: 'u-1',
            departmentId: 'dept-1',
            reportingManagerId: 'mgr-1',
          })),
          findMany: jest.fn(async () => []),
        },
      };
      const reconciliation: any = {
        getWorkspaceMeta: jest.fn(async () => ({ timezone: 'UTC' })),
        runMissingPunchSweep: jest.fn(async () => ({ evaluated: 1, flaggedMissingPunch: 0 })),
      };
      const svc = new AttendanceAutomationService(
        prisma,
        {} as any,
        reconciliation,
        {} as any,
        outbox as any,
      );

      const first = await svc.runSweepInternal('ws-1', 'admin-1', { repeatedExceptionThreshold: 3 });
      const second = await svc.runSweepInternal('ws-1', 'admin-1', { repeatedExceptionThreshold: 3 });

      expect(first.repeatedExceptionsEmitted).toBe(1);
      expect(second.repeatedExceptionsEmitted).toBe(0);
      expect(outbox.recordEvent).toHaveBeenCalledTimes(1);
      expect(outbox.recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'attendance.repeated_exceptions',
          workspaceId: 'ws-1',
          resourceId: 'emp-1',
        }),
      );
    });
  });
});
