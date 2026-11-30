import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DepartmentsService } from '../../src/modules/departments/services/departments.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

describe('DepartmentsService Unit Tests', () => {
  let service: DepartmentsService;
  let prisma: PrismaService;
  let authz: AuthorizationService;
  let audit: AuditService;

  beforeEach(() => {
    prisma = {
      workspace: {
        findUnique: jest.fn(),
      },
      department: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn(),
      },
      departmentMember: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        createMany: jest.fn(),
        update: jest.fn(),
        upsert: jest.fn(),
        delete: jest.fn(),
        count: jest.fn(),
      },
      departmentActivity: {
        create: jest.fn(),
        findMany: jest.fn(),
      },
      workspaceMembership: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      task: {
        findMany: jest.fn(),
        count: jest.fn(),
      },
      $transaction: jest.fn(async (cb) => {
        if (typeof cb === 'function') {
          return cb(prisma);
        }
        return cb;
      }),
    } as unknown as PrismaService;

    authz = {
      assertPermission: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuthorizationService;

    audit = {
      logEvent: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    service = new DepartmentsService(prisma, authz, audit);
  });

  describe('createDepartment', () => {
    it('creates a new department with auto-generated code and initial members', async () => {
      (prisma.workspace.findUnique as jest.Mock).mockResolvedValue({
        id: 'ws-1',
        organizationId: 'org-1',
        name: 'Acme Workspace',
      });
      (prisma.department.findFirst as jest.Mock).mockResolvedValue(null);
      (prisma.workspaceMembership.findUnique as jest.Mock).mockResolvedValue({
        id: 'mem-1',
        userId: 'mgr-1',
        status: 'ACTIVE',
      });
      (prisma.workspaceMembership.count as jest.Mock).mockResolvedValue(1);

      const createdMock = {
        id: 'dept-1',
        workspaceId: 'ws-1',
        organizationId: 'org-1',
        name: 'Engineering',
        code: 'ENG',
        description: 'Software development team',
        icon: 'code',
        color: '#3B82F6',
        status: 'ACTIVE',
        parentDepartmentId: null,
        managerId: 'mgr-1',
      };
      (prisma.department.create as jest.Mock).mockResolvedValue(createdMock);

      const result = await service.createDepartment('user-1', 'ws-1', {
        name: 'Engineering',
        description: 'Software development team',
        icon: 'code',
        color: '#3B82F6',
        managerId: 'mgr-1',
        memberIds: ['user-2'],
      });

      expect(authz.assertPermission).toHaveBeenCalledWith(
        'user-1',
        PermissionKey.DEPARTMENT_CREATE,
        { workspaceId: 'ws-1' },
      );
      expect(result.name).toBe('Engineering');
      expect(audit.logEvent).toHaveBeenCalled();
    });

    it('rejects duplicate department name in the same workspace', async () => {
      (prisma.workspace.findUnique as jest.Mock).mockResolvedValue({
        id: 'ws-1',
        organizationId: null,
      });
      (prisma.department.findFirst as jest.Mock).mockResolvedValue({
        id: 'dept-existing',
        name: 'Engineering',
      });

      await expect(
        service.createDepartment('user-1', 'ws-1', {
          name: 'Engineering',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects circular parent hierarchy', async () => {
      (prisma.workspace.findUnique as jest.Mock).mockResolvedValue({ id: 'ws-1' });
      (prisma.department.findFirst as jest.Mock).mockResolvedValue(null);

      // Parent dept exists and points back in a loop
      (prisma.department.findUnique as jest.Mock).mockImplementation(({ where }) => {
        if (where.id === 'dept-target') return { id: 'dept-target', parentDepartmentId: 'dept-target' };
        return null;
      });

      await expect(
        service.createDepartment('user-1', 'ws-1', {
          name: 'Core Services',
          parentDepartmentId: 'dept-target',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('getSummaryStats', () => {
    it('accurately computes department and member statistics', async () => {
      (prisma.department.count as jest.Mock)
        .mockResolvedValueOnce(5) // total
        .mockResolvedValueOnce(4); // active

      (prisma.departmentMember.findMany as jest.Mock).mockResolvedValue([
        { userId: 'u1' },
        { userId: 'u2' },
        { userId: 'u1' }, // duplicate membership across departments
      ]);

      (prisma.workspaceMembership.count as jest.Mock).mockResolvedValue(10); // total active workspace members

      const stats = await service.getSummaryStats('user-1', 'ws-1');

      expect(stats.totalDepartments).toBe(5);
      expect(stats.activeDepartments).toBe(4);
      expect(stats.totalMembers).toBe(2); // unique members across depts
      expect(stats.unassignedEmployees).toBe(8); // 10 - 2
    });
  });

  describe('addMember', () => {
    it('successfully adds an active workspace user to department', async () => {
      (prisma.department.findUnique as jest.Mock).mockResolvedValue({
        id: 'dept-1',
        workspaceId: 'ws-1',
        name: 'Engineering',
      });
      (prisma.workspaceMembership.count as jest.Mock).mockResolvedValue(1);
      (prisma.departmentMember.findUnique as jest.Mock).mockResolvedValue(null);
      (prisma.departmentMember.create as jest.Mock).mockResolvedValue({
        id: 'dm-1',
        departmentId: 'dept-1',
        userId: 'u2',
        departmentRole: 'MEMBER',
      });

      const member = await service.addMember('user-1', 'dept-1', {
        userId: 'u2',
        departmentRole: 'MEMBER',
      });

      expect(authz.assertPermission).toHaveBeenCalledWith(
        'user-1',
        PermissionKey.DEPARTMENT_MANAGE_MEMBERS,
        { workspaceId: 'ws-1' },
      );
      expect(member.userId).toBe('u2');
      expect(audit.logEvent).toHaveBeenCalled();
    });

    it('rejects adding a member that is not part of the workspace', async () => {
      (prisma.department.findUnique as jest.Mock).mockResolvedValue({
        id: 'dept-1',
        workspaceId: 'ws-1',
      });
      (prisma.workspaceMembership.count as jest.Mock).mockResolvedValue(0);

      await expect(
        service.addMember('user-1', 'dept-1', {
          userId: 'stranger-user',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects duplicate department membership', async () => {
      (prisma.department.findUnique as jest.Mock).mockResolvedValue({
        id: 'dept-1',
        workspaceId: 'ws-1',
      });
      (prisma.workspaceMembership.count as jest.Mock).mockResolvedValue(1);
      (prisma.departmentMember.findUnique as jest.Mock).mockResolvedValue({
        id: 'existing-dm',
        departmentId: 'dept-1',
        userId: 'u2',
      });

      await expect(
        service.addMember('user-1', 'dept-1', {
          userId: 'u2',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('assignManager', () => {
    it('assigns department head/manager and ensures elevated role', async () => {
      (prisma.department.findUnique as jest.Mock).mockResolvedValue({
        id: 'dept-1',
        workspaceId: 'ws-1',
        managerId: 'old-mgr',
      });
      (prisma.workspaceMembership.count as jest.Mock).mockResolvedValue(1);
      (prisma.departmentMember.upsert as jest.Mock).mockResolvedValue({
        id: 'dm-mgr',
        departmentId: 'dept-1',
        userId: 'new-mgr',
        departmentRole: 'HEAD',
      });

      const updatedDept = {
        id: 'dept-1',
        name: 'Engineering',
        managerId: 'new-mgr',
      };
      (prisma.department.update as jest.Mock).mockResolvedValue(updatedDept);

      const result = await service.assignManager('user-1', 'dept-1', {
        managerId: 'new-mgr',
      });

      expect(authz.assertPermission).toHaveBeenCalledWith(
        'user-1',
        PermissionKey.DEPARTMENT_MANAGE_MANAGERS,
        { workspaceId: 'ws-1' },
      );
      expect(result.managerId).toBe('new-mgr');
      expect(prisma.departmentMember.upsert).toHaveBeenCalled();
    });
  });

  describe('deleteDepartment', () => {
    it('soft deletes department and preserves historic tasks and employee records', async () => {
      (prisma.department.findUnique as jest.Mock).mockResolvedValue({
        id: 'dept-1',
        workspaceId: 'ws-1',
        name: 'Deprecated Dept',
      });

      const deletedMock = {
        id: 'dept-1',
        name: 'Deprecated Dept',
        deletedAt: new Date(),
      };
      (prisma.department.update as jest.Mock).mockResolvedValue(deletedMock);

      const result = await service.deleteDepartment('user-1', 'dept-1');

      expect(authz.assertPermission).toHaveBeenCalledWith(
        'user-1',
        PermissionKey.DEPARTMENT_DELETE,
        { workspaceId: 'ws-1' },
      );
      expect(prisma.department.updateMany).toHaveBeenCalledWith({
        where: { parentDepartmentId: 'dept-1' },
        data: { parentDepartmentId: null },
      });
      expect(result.success).toBe(true);
    });
  });
});
