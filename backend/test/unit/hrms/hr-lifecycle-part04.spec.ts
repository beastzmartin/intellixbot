import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  assertIndependentRecruitmentOrExitActor,
  assertOffboardingEligibleForRevocation,
  computeOffboardingReviewHash,
  computeOfferReviewHash,
  computeRequisitionReviewHash,
  isOpeningPubliclyEligible,
  isWorkspaceActiveForPublicCareers,
  serializePublicJobOpening,
  validateOffboardingDecisionTransition,
  validateOfferActionTransition,
  validateRequisitionTransition,
} from '../../../src/modules/hrms/domain/hr-lifecycle-consistency';
import { HrmsDocumentsService } from '../../../src/modules/hrms/services/hrms-documents.service';
import { PermissionKey, PermissionScope } from '../../../src/modules/rbac/constants/permissions.constant';

describe('Project Phoenix Phase 06 Part 4 — PHX-005 & PHX-027 Domain & Storage Failure Recovery', () => {
  describe('State machines & payload hashes (PHX-027)', () => {
    it('enforces strict requisition, offer, and offboarding transitions', () => {
      expect(validateRequisitionTransition('PENDING_APPROVAL', 'APPROVED')).toBe('APPROVED');
      expect(() => validateRequisitionTransition('REJECTED', 'APPROVED')).toThrow(ConflictException);
      expect(() => validateRequisitionTransition('APPROVED', 'APPROVED')).toThrow(ConflictException);

      // Offer cannot skip APPROVE -> SEND or SEND -> ACCEPT
      expect(() => validateOfferActionTransition('PENDING_APPROVAL', 'SEND')).toThrow(ConflictException);
      expect(() => validateOfferActionTransition('APPROVED', 'ACCEPT')).toThrow(ConflictException);
      expect(validateOfferActionTransition('PENDING_APPROVAL', 'APPROVE')).toBe('APPROVED');
      expect(validateOfferActionTransition('APPROVED', 'SEND')).toBe('SENT');
      expect(validateOfferActionTransition('SENT', 'ACCEPT')).toBe('ACCEPTED');
      expect(validateOfferActionTransition('SENT', 'WITHDRAW')).toBe('WITHDRAWN');
      expect(() => validateOfferActionTransition('ACCEPTED', 'DECLINE')).toThrow(ConflictException);

      // Offboarding exit transitions and premature revocation blocking
      expect(() => assertOffboardingEligibleForRevocation('PENDING_APPROVAL')).toThrow(ConflictException);
      expect(() => assertOffboardingEligibleForRevocation('SUBMITTED')).toThrow(ConflictException);
      expect(() => assertOffboardingEligibleForRevocation('REJECTED')).toThrow(ConflictException);
      expect(() => assertOffboardingEligibleForRevocation('WITHDRAWN')).toThrow(ConflictException);
      expect(() => assertOffboardingEligibleForRevocation('COMPLETED')).toThrow(ConflictException);
      expect(() => assertOffboardingEligibleForRevocation('CLEARANCE_IN_PROGRESS')).not.toThrow();

      expect(validateOffboardingDecisionTransition('PENDING_APPROVAL', 'APPROVE')).toBe('CLEARANCE_IN_PROGRESS');
      expect(validateOffboardingDecisionTransition('CLEARANCE_IN_PROGRESS', 'WITHDRAW')).toBe('WITHDRAWN');
      expect(() => validateOffboardingDecisionTransition('COMPLETED', 'APPROVE')).toThrow(ConflictException);
    });

    it('detects stale review payload tampering across requisition, offer CTC, and offboarding LWD', () => {
      const reqHash = computeRequisitionReviewHash({
        workspaceId: 'ws-1',
        requisitionId: 'req-1',
        title: 'Backend Engineer',
        departmentId: 'dept-eng',
        vacancyCount: 1,
        minSalary: 1000000,
        maxSalary: 1500000,
        employmentType: 'FULL_TIME',
      });
      const reqMutatedHash = computeRequisitionReviewHash({
        workspaceId: 'ws-1',
        requisitionId: 'req-1',
        title: 'Backend Engineer',
        departmentId: 'dept-eng',
        vacancyCount: 5,
        minSalary: 1000000,
        maxSalary: 1500000,
        employmentType: 'FULL_TIME',
      });
      expect(reqHash).not.toBe(reqMutatedHash);

      const offHash = computeOfferReviewHash({
        workspaceId: 'ws-1',
        offerId: 'ofr-1',
        applicationId: 'app-1',
        annualCtc: 1200000,
        currency: 'INR',
        proposedJoiningDate: '2026-12-01',
        departmentId: 'dept-eng',
        designationId: 'des-1',
      });
      expect(offHash).not.toBe(
        computeOfferReviewHash({
          workspaceId: 'ws-1',
          offerId: 'ofr-1',
          applicationId: 'app-1',
          annualCtc: 2400000,
          currency: 'INR',
          proposedJoiningDate: '2026-12-01',
          departmentId: 'dept-eng',
          designationId: 'des-1',
        }),
      );

      const exitHash = computeOffboardingReviewHash({
        workspaceId: 'ws-1',
        caseId: 'off-1',
        employeeId: 'emp-1',
        separationType: 'RESIGNATION',
        requestedLastWorkingDate: '2026-12-31',
        noticePeriodDays: 30,
      });
      expect(exitHash).not.toBe(
        computeOffboardingReviewHash({
          workspaceId: 'ws-1',
          caseId: 'off-1',
          employeeId: 'emp-1',
          separationType: 'TERMINATION',
          requestedLastWorkingDate: '2026-12-31',
          noticePeriodDays: 30,
        }),
      );
    });

    it('rejects self-approval by creator/initiator or affected employee without owner exception', () => {
      expect(() =>
        assertIndependentRecruitmentOrExitActor({
          actorId: 'u-maker',
          initiatorIds: ['u-maker'],
          subjectUserIds: ['u-other'],
        }),
      ).toThrow(ForbiddenException);

      expect(() =>
        assertIndependentRecruitmentOrExitActor({
          actorId: 'u-subject',
          initiatorIds: ['u-maker'],
          subjectUserIds: ['u-subject'],
        }),
      ).toThrow(ForbiddenException);

      expect(() =>
        assertIndependentRecruitmentOrExitActor({
          actorId: 'u-checker',
          initiatorIds: ['u-maker'],
          subjectUserIds: ['u-subject'],
        }),
      ).not.toThrow();
    });

    it('enforces public careers eligibility across workspace state, org state, vacancy count, expiry, and requisition approval', () => {
      expect(isWorkspaceActiveForPublicCareers({ status: 'ACTIVE', type: 'ORGANIZATION' })).toBe(true);
      expect(isWorkspaceActiveForPublicCareers({ status: 'SUSPENDED', type: 'ORGANIZATION' })).toBe(false);
      expect(isWorkspaceActiveForPublicCareers({ status: 'ACTIVE', type: 'PERSONAL' })).toBe(false);
      expect(isWorkspaceActiveForPublicCareers({ status: 'ACTIVE', type: 'ORGANIZATION', suspendedAt: new Date() })).toBe(false);
      expect(isWorkspaceActiveForPublicCareers({ status: 'ACTIVE', type: 'ORGANIZATION', organization: { status: 'SUSPENDED' } })).toBe(false);

      const now = new Date('2026-12-16T00:00:00Z');
      expect(
        isOpeningPubliclyEligible(
          { status: 'OPEN', isPublic: true, vacancyCount: 2, filledCount: 1, requisitionId: 'r1', requisition: { status: 'APPROVED' } },
          now,
        ),
      ).toBe(true);
      expect(isOpeningPubliclyEligible({ status: 'OPEN', isPublic: false, vacancyCount: 1, filledCount: 0 }, now)).toBe(false);
      expect(isOpeningPubliclyEligible({ status: 'OPEN', isPublic: true, closedAt: new Date('2026-12-15T00:00:00Z') }, now)).toBe(false);
      expect(isOpeningPubliclyEligible({ status: 'OPEN', isPublic: true, vacancyCount: 1, filledCount: 1 }, now)).toBe(false);
      expect(
        isOpeningPubliclyEligible(
          { status: 'OPEN', isPublic: true, vacancyCount: 1, filledCount: 0, requisitionId: 'r1', requisition: { status: 'PENDING_APPROVAL' } },
          now,
        ),
      ).toBe(false);

      const serialized = serializePublicJobOpening({
        id: 'open-1',
        openingCode: 'JOB-2026-0001',
        title: 'Security Engineer',
        employmentType: 'FULL_TIME',
        workMode: 'REMOTE',
        locationText: 'Remote',
        description: 'Secure systems',
        requirements: null,
        vacancyCount: 3,
        filledCount: 1,
        currency: 'INR',
        showSalaryPublicly: false,
        minSalary: 1000000,
        maxSalary: 1800000,
        applicationQuestions: [],
        publishedAt: now,
        // Simulated internal keys that must not be forwarded
        ...({ requisitionId: 'req-secret', hiringManagerEmployeeId: 'emp-mgr', createdById: 'u-1' } as any),
      });
      expect(serialized.vacancyCount).toBe(2);
      expect(serialized.minSalary).toBeNull();
      expect((serialized as any).requisitionId).toBeUndefined();
      expect((serialized as any).hiringManagerEmployeeId).toBeUndefined();
    });
  });

  describe('Storage & metadata failure rollback (PHX-005 STORAGE-01..09)', () => {
    const fileMock = { originalname: 'pan.pdf', mimetype: 'application/pdf', buffer: Buffer.from('%PDF-1.4'), size: 8 };

    function makeDocDeps(txOverrides: Record<string, any> = {}) {
      const storage = {
        uploadFile: jest.fn().mockResolvedValue({ assetId: 'asset-new-1', storageKey: 'k1', providerKey: 'local', bucketName: 'local', byteSize: 8 }),
        deleteObject: jest.fn().mockResolvedValue(undefined),
        deleteFile: jest.fn().mockResolvedValue(undefined),
        getFileDownloadUrl: jest.fn(),
        readFileBuffer: jest.fn(),
      };
      const audit = { log: jest.fn(), logInTx: jest.fn().mockResolvedValue(undefined) };
      const access = {
        assertAccess: jest.fn().mockResolvedValue({
          scope: PermissionScope.ALL,
          isOwner: true,
          state: { features: { documents: true, confidential: true } },
        }),
        hasPermission: jest.fn().mockResolvedValue(true),
        resolveVisibleEmployeeIds: jest.fn().mockResolvedValue(null),
      };
      const prisma: any = {
        employee: { findFirst: jest.fn().mockResolvedValue({ id: 'emp-1', workspaceId: 'ws-1', fullName: 'Emp One', employeeCode: 'E1', userId: 'u-1' }) },
        hrmsEmployeeDocument: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
        hrmsDocumentVersion: { create: jest.fn(), findFirst: jest.fn() },
        $transaction: jest.fn(async (fn: any) => fn({ ...prisma, ...txOverrides })),
      };
      const svc = new HrmsDocumentsService(prisma, access as any, audit as any, storage as any);
      return { svc, storage, audit, access, prisma };
    }

    it('cleans up uploaded storage object and emits zero success audits when upload DB transaction fails', async () => {
      const { svc, storage, audit } = makeDocDeps({
        hrmsEmployeeDocument: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockRejectedValue(new Error('DB_WRITE_FAILED')),
        },
      });

      await expect(
        svc.uploadDocument('u-hr', 'ws-1', 'emp-1', { title: 'PAN Card', category: 'ID_PROOF' } as any, fileMock),
      ).rejects.toThrow('DB_WRITE_FAILED');

      expect(storage.uploadFile).toHaveBeenCalledTimes(1);
      expect(storage.deleteObject).toHaveBeenCalledWith(expect.objectContaining({ assetId: 'asset-new-1' }));
      expect(audit.logInTx).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('preserves existing valid version and cleans up replacement object if uploadNewVersion DB fails', async () => {
      const existingDoc = {
        id: 'doc-1',
        workspaceId: 'ws-1',
        employeeId: 'emp-1',
        title: 'Contract',
        isConfidential: false,
        currentAssetId: 'asset-old-valid',
        currentVersion: 1,
        deletedAt: null,
        reminderDaysBefore: 30,
        expiryDate: null,
        requiresAcknowledgment: false,
        employee: { id: 'emp-1', fullName: 'Emp One', employeeCode: 'E1' },
      };
      const { svc, storage, audit, prisma } = makeDocDeps({
        hrmsEmployeeDocument: {
          findFirst: jest.fn().mockResolvedValue(existingDoc),
          update: jest.fn().mockRejectedValue(new Error('VERSION_DB_FAILED')),
        },
        hrmsDocumentVersion: {
          create: jest.fn().mockResolvedValue({ id: 'ver-2' }),
        },
      });
      prisma.hrmsEmployeeDocument.findFirst.mockResolvedValue(existingDoc);

      await expect(svc.uploadNewVersion('u-hr', 'ws-1', 'doc-1', fileMock, 'Updated contract')).rejects.toThrow('VERSION_DB_FAILED');

      // New asset deleted; original valid asset NEVER deleted
      expect(storage.deleteObject).toHaveBeenCalledTimes(1);
      expect(storage.deleteObject).toHaveBeenCalledWith(expect.objectContaining({ assetId: 'asset-new-1' }));
      expect(storage.deleteObject).not.toHaveBeenCalledWith(expect.objectContaining({ assetId: 'asset-old-valid' }));
      expect(audit.logInTx).not.toHaveBeenCalled();
    });

    it('performs zero storage deletes on out-of-scope or confidential-unauthorized delete attempts', async () => {
      const confDoc = {
        id: 'doc-conf',
        workspaceId: 'ws-1',
        employeeId: 'emp-finance',
        title: 'Disciplinary Note',
        isConfidential: true,
        currentAssetId: 'asset-conf-1',
        deletedAt: null,
        versions: [{ assetId: 'asset-conf-1' }],
      };
      const { svc, storage, access, prisma } = makeDocDeps();
      prisma.hrmsEmployeeDocument.findFirst.mockResolvedValue(confDoc);
      access.hasPermission.mockImplementation(async (_u: string, _w: string, perm: string) => perm !== PermissionKey.HRMS_DOCUMENTS_CONFIDENTIAL);
      access.assertAccess.mockResolvedValue({ scope: PermissionScope.ALL, isOwner: false, state: {} });

      await expect(svc.deleteDocument('u-hr', 'ws-1', 'doc-conf')).rejects.toThrow(ForbiddenException);
      expect(storage.deleteObject).not.toHaveBeenCalled();
    });
  });
});
