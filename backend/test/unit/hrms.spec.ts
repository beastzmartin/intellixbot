import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SecretBoxService } from '../../src/modules/auth/services/secret-box.service';
import { PermissionKey, PermissionScope, getModuleForPermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import {
  computeDocumentExpiryStatus,
  maskSensitiveValue,
  renderDocumentTemplate,
  sanitizeCsvCell,
} from '../../src/modules/hrms/constants/hrms.constants';
import { HrmsAccessService } from '../../src/modules/hrms/services/hrms-access.service';
import { HrmsEmployeesService } from '../../src/modules/hrms/services/hrms-employees.service';
import { HrmsDocumentsService } from '../../src/modules/hrms/services/hrms-documents.service';
import { CATALOG_BY_KEY } from '../../src/modules/saas/core/catalog';

describe('HRMS Module Unit Suite', () => {
  describe('Pure helpers & security sanitizers', () => {
    it('registers HRMS entitlement catalog keys and maps hrms.* permissions to hrms module', () => {
      expect(CATALOG_BY_KEY.get('hrms')?.kind).toBe('MODULE');
      expect(CATALOG_BY_KEY.get('hrms_directory')?.kind).toBe('FEATURE');
      expect(CATALOG_BY_KEY.get('hrms_confidential')?.kind).toBe('FEATURE');
      expect(CATALOG_BY_KEY.get('hrms_employees_max')?.kind).toBe('LIMIT');
      expect(getModuleForPermissionKey(PermissionKey.HRMS_VIEW)).toBe('hrms');
      expect(getModuleForPermissionKey(PermissionKey.HRMS_CONFIDENTIAL_VIEW)).toBe('hrms');
      expect(getModuleForPermissionKey(PermissionKey.HRMS_DOCUMENTS_MANAGE)).toBe('hrms');
    });

    it('interpolates document template placeholders safely', () => {
      const rendered = renderDocumentTemplate(
        'Offer for {{employee.fullName}} ({{employee.employeeCode}}) at {{workspace.name}} — {{unknown.key}}',
        { 'employee.fullName': 'Aarav Mehta', 'employee.employeeCode': 'EMP-0012', 'workspace.name': 'Acme Corp' },
      );
      expect(rendered).toBe('Offer for Aarav Mehta (EMP-0012) at Acme Corp — ');
    });

    it('computes document expiry status accurately', () => {
      const now = new Date('2026-12-05T00:00:00.000Z');
      expect(computeDocumentExpiryStatus(null, 30, 'ACTIVE', now)).toBe('ACTIVE');
      expect(computeDocumentExpiryStatus(new Date('2026-12-01T00:00:00.000Z'), 30, 'ACTIVE', now)).toBe('EXPIRED');
      expect(computeDocumentExpiryStatus(new Date('2026-12-20T00:00:00.000Z'), 30, 'ACTIVE', now)).toBe('EXPIRING_SOON');
      expect(computeDocumentExpiryStatus(new Date('2027-06-01T00:00:00.000Z'), 30, 'ACTIVE', now)).toBe('ACTIVE');
      expect(computeDocumentExpiryStatus(new Date('2026-12-01T00:00:00.000Z'), 30, 'ARCHIVED', now)).toBe('ARCHIVED');
    });

    it('masks sensitive identifiers and neutralizes CSV formula injection', () => {
      expect(maskSensitiveValue('123456789012')).toBe('••••••••9012');
      expect(maskSensitiveValue('999')).toBe('••••');
      expect(maskSensitiveValue(null)).toBeNull();

      expect(sanitizeCsvCell('=CMD|"/C calc"!A0')).toBe('"\'=CMD|""/C calc""!A0"');
      expect(sanitizeCsvCell(' +1234')).toBe("' +1234");
      expect(sanitizeCsvCell('＝HYPERLINK("x")')).toBe('"\'＝HYPERLINK(""x"")"');
      expect(sanitizeCsvCell('Aarav, Mehta')).toBe('"Aarav, Mehta"');
    });
  });

  describe('HrmsAccessService — Personal isolation, subscriptions, expiry & seats', () => {
    const makeAccess = (overrides: {
      wsType?: string;
      entitlements?: any;
      sub?: any;
      hrmsItem?: any;
      seatsUsed?: number;
      expiredPolicy?: string;
      roleKey?: string;
      isOwner?: boolean;
      canPerm?: boolean;
    }) => {
      const prisma: any = {
        workspace: { findUnique: jest.fn().mockResolvedValue({ type: overrides.wsType || 'BUSINESS' }) },
        workspaceSubscription: { findUnique: jest.fn().mockResolvedValue(overrides.sub ?? { billingMode: 'MODULAR', status: 'ACTIVE' }) },
        subscriptionItem: { findFirst: jest.fn().mockResolvedValue(overrides.hrmsItem ?? { seats: 10 }) },
        employee: { count: jest.fn().mockResolvedValue(overrides.seatsUsed ?? 3) },
        moduleSeatAssignment: { count: jest.fn().mockResolvedValue(2) },
        hrmsWorkspaceSettings: { findUnique: jest.fn().mockResolvedValue(null) },
      };
      const authz: any = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.ALL),
        resolveUserSecurityContext: jest.fn().mockResolvedValue({
          role: { key: overrides.roleKey || 'HR_ADMIN' },
          isOwner: overrides.isOwner ?? false,
        }),
        can: jest.fn().mockResolvedValue(overrides.canPerm ?? true),
      };
      const entitlements: any = {
        forWorkspace: jest.fn().mockResolvedValue(
          overrides.entitlements ?? {
            workspaceId: 'ws-1',
            isPersonal: false,
            status: 'ACTIVE',
            access: 'FULL',
            modules: new Set(['hrms', 'hrms_directory', 'hrms_org_structure', 'hrms_documents', 'hrms_custom_fields', 'hrms_bulk_ops', 'hrms_confidential', 'hrms_audit']),
            limits: {},
          },
        ),
        assertFeature: jest.fn().mockResolvedValue(undefined),
      };
      const settings: any = {
        get: jest.fn().mockResolvedValue(overrides.expiredPolicy ?? 'INHERIT'),
      };
      return { service: new HrmsAccessService(prisma, authz, entitlements, settings), prisma, authz };
    };

    it('blocks personal workspaces completely and leaves them unaffected', async () => {
      const { service } = makeAccess({ wsType: 'PERSONAL' });
      const state = await service.getSubscriptionState('ws-personal');
      expect(state.isPersonal).toBe(true);
      expect(state.available).toBe(false);

      await expect(
        service.assertAccess('u-1', 'ws-personal', PermissionKey.HRMS_VIEW),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks unsubscribed organizational workspaces with upgradeRequired', async () => {
      const { service } = makeAccess({
        entitlements: {
          workspaceId: 'ws-1',
          isPersonal: false,
          status: 'ACTIVE',
          access: 'FULL',
          modules: new Set(['tasks']),
          limits: {},
        },
      });
      await expect(
        service.assertAccess('u-1', 'ws-1', PermissionKey.HRMS_VIEW),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'HRMS_SUBSCRIPTION_REQUIRED', upgradeRequired: true }),
      });
    });

    it('enforces READ_ONLY and RESTRICTED_SELF_SERVICE policies on expired subscriptions without deleting data', async () => {
      const { service: roService } = makeAccess({
        entitlements: {
          workspaceId: 'ws-1',
          isPersonal: false,
          status: 'EXPIRED',
          access: 'READ_ONLY',
          modules: new Set(['hrms', 'hrms_directory']),
          limits: {},
        },
        expiredPolicy: 'READ_ONLY',
      });
      // Read succeeds
      const readRes = await roService.assertAccess('u-1', 'ws-1', PermissionKey.HRMS_DIRECTORY_VIEW);
      expect(readRes.state.access).toBe('READ_ONLY');
      // Write blocked
      await expect(
        roService.assertAccess('u-1', 'ws-1', PermissionKey.HRMS_EMPLOYEES_CREATE, { write: true }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'HRMS_READ_ONLY' }),
      });

      // RESTRICTED_SELF_SERVICE downgrades scope to OWN
      const { service: ssService } = makeAccess({
        entitlements: {
          workspaceId: 'ws-1',
          isPersonal: false,
          status: 'EXPIRED',
          access: 'READ_ONLY',
          modules: new Set(['hrms', 'hrms_directory']),
          limits: {},
        },
        expiredPolicy: 'RESTRICTED_SELF_SERVICE',
      });
      const ssRes = await ssService.assertAccess('u-1', 'ws-1', PermissionKey.HRMS_DIRECTORY_VIEW, {
        allowSelfServiceWhenRestricted: true,
      });
      expect(ssRes.scope).toBe(PermissionScope.OWN);
    });

    it('enforces HRMS per-employee seat limits', async () => {
      const { service } = makeAccess({ hrmsItem: { seats: 5 }, seatsUsed: 5 });
      await expect(service.assertEmployeeSeatCapacity('ws-1', 1)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'HRMS_SEAT_LIMIT_REACHED', limit: 5, used: 5 }),
      });
    });

    it('enforces strict document-level confidentiality permissions', async () => {
      const { service: execAccess } = makeAccess({ roleKey: 'HR_EXECUTIVE', canPerm: false });
      const denied = await execAccess.canAccessDocument({
        actorId: 'u-exec',
        workspaceId: 'ws-1',
        roleKey: 'HR_EXECUTIVE',
        isOwner: false,
        document: { category: 'NDA', visibility: 'CONFIDENTIAL_HR_ONLY', isConfidential: true, employeeId: 'emp-2' },
        employeeUserId: 'u-2',
        isDirectOrSecondaryManager: false,
      });
      expect(denied).toBe(false);

      const { service: selfAccess } = makeAccess({ roleKey: 'MEMBER', canPerm: false });
      const selfAllowed = await selfAccess.canAccessDocument({
        actorId: 'u-2',
        workspaceId: 'ws-1',
        roleKey: 'MEMBER',
        isOwner: false,
        document: { category: 'OFFER_LETTER', visibility: 'EMPLOYEE_AND_HR', isConfidential: false, employeeId: 'emp-2' },
        employeeUserId: 'u-2',
        isDirectOrSecondaryManager: false,
      });
      expect(selfAllowed).toBe(true);
    });
  });

  describe('HrmsEmployeesService — Encryption, Cycle Detection & Account-less Employees', () => {
    const secretBox = new SecretBoxService({
      get: (_k: string, d?: string) => d || 'unit_test_secret_key_32_characters_minimum_length',
    } as unknown as ConfigService);

    it('detects direct and transitive reporting manager cycles across account-less employees', async () => {
      const prisma: any = {
        employee: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'emp-a', primaryManagerEmployeeId: 'emp-b', status: 'ACTIVE', archivedAt: null },
            { id: 'emp-b', primaryManagerEmployeeId: 'emp-c', status: 'ACTIVE', archivedAt: null },
            { id: 'emp-c', primaryManagerEmployeeId: null, status: 'ACTIVE', archivedAt: null },
            { id: 'emp-d', primaryManagerEmployeeId: null, status: 'ACTIVE', archivedAt: null },
          ]),
        },
      };
      const service = new HrmsEmployeesService(prisma, {} as any, {} as any, secretBox);

      await expect(service.assertNoEmployeeManagerCycle('ws-1', 'emp-a', 'emp-a')).rejects.toThrow(BadRequestException);
      await expect(service.assertNoEmployeeManagerCycle('ws-1', 'emp-c', 'emp-a')).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'CIRCULAR_REPORTING' }),
      });
      await expect(service.assertNoEmployeeManagerCycle('ws-1', 'emp-c', 'emp-d')).resolves.toBeUndefined();
    });

    it('masks confidential & bank details by default and audits when revealed', async () => {
      const bankSealed = secretBox.seal(
        JSON.stringify({ bankName: 'HDFC', accountNumber: '987654321098', routingOrIfsc: 'HDFC0001234' }),
        'hrms:ws-1:emp-1:bank',
      );
      const confSealed = secretBox.seal(
        JSON.stringify({ nationalId: 'ABCDE1234F', ctcAmount: '1800000', hrNotes: 'Top performer' }),
        'hrms:ws-1:emp-1:conf',
      );
      const prisma: any = {
        employee: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'emp-1',
            workspaceId: 'ws-1',
            userId: null,
            employeeCode: 'EMP-0001',
            fullName: 'Priya Sharma',
            status: 'ACTIVE',
            employmentType: 'FULL_TIME',
            personalInfo: { bloodGroup: 'O+' },
            emergencyContacts: [],
            qualifications: [],
            previousEmployment: [],
            customFieldValues: {},
            bankDetailsEncrypted: bankSealed,
            confidentialInfoEncrypted: confSealed,
          }),
        },
        hrmsCustomFieldDefinition: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const access: any = {
        assertAccess: jest.fn().mockResolvedValue({ scope: PermissionScope.ALL, roleKey: 'HR_ADMIN', isOwner: false }),
        resolveVisibleEmployeeIds: jest.fn().mockResolvedValue(null),
        getFieldAccess: jest.fn().mockResolvedValue({
          employment: { view: true, edit: true },
          personal: { view: true, edit: true },
          emergency: { view: true, edit: true },
          qualifications: { view: true, edit: true },
          bank: { view: true, edit: true },
          confidential: { view: true, edit: true },
        }),
      };
      const audit: any = { log: jest.fn().mockResolvedValue(undefined) };
      const service = new HrmsEmployeesService(prisma, access, audit, secretBox);

      const masked = await service.getProfile('u-hr', 'ws-1', 'emp-1', { revealConfidential: false });
      expect((masked.bankDetails as any).accountNumber).toBe('••••••••1098');
      expect((masked.bankDetails as any).masked).toBe(true);
      expect((masked.confidentialInfo as any).nationalId).toBe('••••••234F');
      expect(audit.log).not.toHaveBeenCalled();

      const revealed = await service.getProfile('u-hr', 'ws-1', 'emp-1', { revealConfidential: true });
      expect((revealed.bankDetails as any).accountNumber).toBe('987654321098');
      expect((revealed.confidentialInfo as any).nationalId).toBe('ABCDE1234F');
      expect(audit.log).toHaveBeenCalledTimes(2);
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'BANK_DETAILS_VIEWED' }));
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'CONFIDENTIAL_VIEWED' }));
    });

    it('prevents duplicate member linking', async () => {
      const prisma: any = {
        $transaction: jest.fn(async (fn: any) =>
          fn({
            employee: {
              findFirst: jest
                .fn()
                .mockResolvedValueOnce({ id: 'emp-1', workspaceId: 'ws-1', userId: null, employeeCode: 'EMP-0001' })
                .mockResolvedValueOnce({ id: 'emp-2', employeeCode: 'EMP-0002' }),
            },
            workspaceMembership: {
              findUnique: jest.fn().mockResolvedValue({ id: 'mem-1', status: 'ACTIVE' }),
            },
          }),
        ),
      };
      const access: any = { assertAccess: jest.fn().mockResolvedValue({}) };
      const service = new HrmsEmployeesService(prisma, access, { log: jest.fn() } as any, secretBox);

      await expect(service.linkWorkspaceMember('u-hr', 'ws-1', 'emp-1', 'u-dup')).rejects.toThrow(ConflictException);
    });
  });

  describe('HrmsDocumentsService — Template generation & acknowledgment', () => {
    it('generates an employee document from template with interpolated variables', async () => {
      const createdDoc = {
        id: 'doc-1',
        workspaceId: 'ws-1',
        employeeId: 'emp-1',
        title: 'Offer Letter — Rohan Das',
        category: 'OFFER_LETTER',
        generatedContent: 'Welcome Rohan Das (EMP-0042) to Intellix Corp as Senior Engineer.',
        versions: [{ versionNumber: 1 }],
      };
      const prisma: any = {
        hrmsDocumentTemplate: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'tpl-1',
            name: 'Offer Letter',
            category: 'OFFER_LETTER',
            bodyTemplate: 'Welcome {{employee.fullName}} ({{employee.employeeCode}}) to {{workspace.name}} as {{employee.designation}}.',
            isConfidential: false,
            requiresAcknowledgment: true,
            defaultExpiryDays: 30,
            version: 1,
          }),
        },
        employee: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'emp-1',
            employeeCode: 'EMP-0042',
            fullName: 'Rohan Das',
            designation: 'Senior Engineer',
            employmentType: 'FULL_TIME',
          }),
        },
        workspace: { findUnique: jest.fn().mockResolvedValue({ name: 'Intellix Corp' }) },
        $transaction: jest.fn(async (fn: any) =>
          fn({
            hrmsEmployeeDocument: {
              create: jest.fn().mockResolvedValue(createdDoc),
              findUniqueOrThrow: jest.fn().mockResolvedValue(createdDoc),
            },
            hrmsDocumentVersion: { create: jest.fn().mockResolvedValue({}) },
          }),
        ),
      };
      const access: any = {
        assertAccess: jest.fn().mockResolvedValue({ scope: 'TEAM' }),
        resolveVisibleEmployeeIds: jest.fn().mockResolvedValue(['emp-1']),
      };
      const audit: any = { log: jest.fn().mockResolvedValue(undefined) };
      const service = new HrmsDocumentsService(prisma, access, audit);

      const res = await service.generateFromTemplate('u-hr', 'ws-1', 'emp-1', { templateId: 'tpl-1' });
      expect(res.id).toBe('doc-1');
      expect(res.downloadUrl).toContain('/hrms/documents/doc-1/download');
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'DOCUMENT_UPLOADED' }));
    });
  });
});
