import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TimeTrackingService } from '../../src/modules/time-tracking/services/time-tracking.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';

describe('TimeTrackingService Unit Tests', () => {
  let service: TimeTrackingService;
  let prisma: PrismaService;
  let authz: AuthorizationService;
  let audit: AuditService;

  beforeEach(() => {
    prisma = {
      task: {
        findUnique: jest.fn(),
      },
      timeEntry: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
      },
    } as unknown as PrismaService;

    authz = {
      assertPermission: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuthorizationService;

    audit = {
      logEvent: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    service = new TimeTrackingService(prisma, authz, audit);
  });

  describe('startTimer()', () => {
    it('should start timer when user has no active timer running', async () => {
      (prisma.task.findUnique as jest.Mock).mockResolvedValue({
        id: 'task_1',
        workspaceId: 'ws_1',
      });

      // No active timer
      (prisma.timeEntry.findFirst as jest.Mock).mockResolvedValue(null);

      (prisma.timeEntry.create as jest.Mock).mockResolvedValue({
        id: 'entry_1',
        taskId: 'task_1',
        userId: 'user_1',
        entryType: 'TIMER',
        endedAt: null,
      });

      const timer = await service.startTimer('user_1', { taskId: 'task_1' });
      expect(timer.id).toBe('entry_1');
      expect(timer.endedAt).toBeNull();
    });

    it('should throw BadRequestException if user already has an active timer running', async () => {
      (prisma.task.findUnique as jest.Mock).mockResolvedValue({
        id: 'task_2',
        workspaceId: 'ws_1',
      });

      // Active timer already running
      (prisma.timeEntry.findFirst as jest.Mock).mockResolvedValue({
        id: 'entry_active',
        taskId: 'task_1',
        userId: 'user_1',
        entryType: 'TIMER',
        endedAt: null,
        task: { id: 'task_1', taskKey: 'PROJ-1', title: 'Task 1' },
      });

      await expect(
        service.startTimer('user_1', { taskId: 'task_2' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('stopTimer()', () => {
    it('should calculate duration in seconds server-authoritatively upon stopping', async () => {
      const startedAt = new Date(Date.now() - 3600 * 1000); // 1 hour ago

      (prisma.timeEntry.findFirst as jest.Mock).mockResolvedValue({
        id: 'entry_active',
        taskId: 'task_1',
        userId: 'user_1',
        workspaceId: 'ws_1',
        startedAt,
        endedAt: null,
      });

      (prisma.timeEntry.update as jest.Mock).mockImplementation(({ data }) => ({
        id: 'entry_active',
        ...data,
      }));

      const stopped = await service.stopTimer('user_1');
      expect(stopped.endedAt).toBeDefined();
      expect(stopped.durationSeconds).toBeGreaterThanOrEqual(3599);
      expect(stopped.durationSeconds).toBeLessThanOrEqual(3605);
    });

    it('should throw NotFoundException when stopping if no timer is running', async () => {
      (prisma.timeEntry.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(service.stopTimer('user_1')).rejects.toThrow(NotFoundException);
    });
  });
});
