import * as net from 'net';
import { SmtpTransportService } from '../../src/modules/notifications/services/smtp-transport.service';
import { NotificationTemplateService } from '../../src/modules/notifications/services/notification-template.service';
import { NotificationRegistryService } from '../../src/modules/notifications/services/notification-registry.service';
import { NotificationRuleService } from '../../src/modules/notifications/services/notification-rule.service';
import { PushTransportService } from '../../src/modules/notifications/services/push-transport.service';
import { NotificationPolicyService } from '../../src/modules/notifications/services/notification-policy.service';

/** Minimal real RFC 5321 TCP SMTP capture server for zero-mock wire protocol verification. */
function startLocalSmtpServer(opts?: { rejectAuth?: boolean; rejectData?: boolean }): Promise<{
  port: number;
  received: Array<{ mailFrom: string; rcptTo: string[]; rawData: string; commands: string[] }>;
  close: () => Promise<void>;
}> {
  const received: Array<{ mailFrom: string; rcptTo: string[]; rawData: string; commands: string[] }> = [];

  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      socket.write('220 local-smtp.test ESMTP Service Ready\r\n');
      let state: 'CMD' | 'AUTH_USER' | 'AUTH_PASS' | 'DATA' = 'CMD';
      let buffer = '';
      let dataBuf = '';
      let currentMail = { mailFrom: '', rcptTo: [] as string[], rawData: '', commands: [] as string[] };

      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        while (buffer.length > 0) {
          if (state === 'DATA') {
            const endIdx = buffer.indexOf('\r\n.\r\n');
            if (endIdx === -1) {
              dataBuf += buffer;
              buffer = '';
              break;
            }
            dataBuf += buffer.slice(0, endIdx);
            buffer = buffer.slice(endIdx + 5);
            currentMail.rawData = dataBuf.replace(/\r\n\.\./g, '\r\n.');
            state = 'CMD';
            if (opts?.rejectData) {
              socket.write('550 5.7.1 Message rejected by policy\r\n');
            } else {
              received.push(currentMail);
              socket.write('250 2.0.0 Ok: queued as local-msg-001\r\n');
            }
            currentMail = { mailFrom: '', rcptTo: [], rawData: '', commands: [] };
            dataBuf = '';
            continue;
          }

          const nl = buffer.indexOf('\r\n');
          if (nl === -1) break;
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 2);
          currentMail.commands.push(line);
          const upper = line.toUpperCase();

          if (state === 'AUTH_USER') {
            state = 'AUTH_PASS';
            socket.write('334 UGFzc3dvcmQ6\r\n');
            continue;
          }
          if (state === 'AUTH_PASS') {
            state = 'CMD';
            if (opts?.rejectAuth) socket.write('535 5.7.8 Authentication credentials invalid\r\n');
            else socket.write('235 2.7.0 Authentication successful\r\n');
            continue;
          }

          if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
            socket.write('250-local-smtp.test\r\n250-AUTH PLAIN LOGIN\r\n250 SIZE 35882577\r\n');
          } else if (upper.startsWith('AUTH PLAIN')) {
            if (opts?.rejectAuth) socket.write('535 5.7.8 Authentication credentials invalid\r\n');
            else socket.write('235 2.7.0 Authentication successful\r\n');
          } else if (upper.startsWith('AUTH LOGIN')) {
            state = 'AUTH_USER';
            socket.write('334 VXNlcm5hbWU6\r\n');
          } else if (upper.startsWith('MAIL FROM:')) {
            currentMail.mailFrom = line.slice(10).trim();
            socket.write('250 2.1.0 Ok\r\n');
          } else if (upper.startsWith('RCPT TO:')) {
            currentMail.rcptTo.push(line.slice(8).trim());
            socket.write('250 2.1.5 Ok\r\n');
          } else if (upper === 'DATA') {
            state = 'DATA';
            dataBuf = '';
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
          } else if (upper === 'QUIT') {
            socket.write('221 2.0.0 Bye\r\n');
            socket.end();
          } else {
            socket.write('250 Ok\r\n');
          }
        }
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        received,
        close: () => new Promise<void>((res) => server.close(() => res())),
      });
    });
  });
}

describe('Notification Engine Core Protocol & Logic Unit Tests', () => {
  describe('SmtpTransportService (Real TCP RFC 5321/5322)', () => {
    const smtp = new SmtpTransportService();

    it('performs AUTH PLAIN, sends HTML+text MIME email with dot-stuffing, and records ACCEPTED (not DELIVERED)', async () => {
      const srv = await startLocalSmtpServer();
      try {
        const handshake = await smtp.testConnection({
          host: '127.0.0.1',
          port: srv.port,
          username: 'mailer@acme.test',
          password: 'super-secret-smtp-password',
          encryptionMode: 'NONE',
          senderEmail: 'notifications@acme.test',
          senderName: 'Acme Workspace',
          timeoutMs: 4000,
        });
        expect(handshake.ok).toBe(true);

        const sendRes = await smtp.sendEmail(
          {
            host: '127.0.0.1',
            port: srv.port,
            username: 'mailer@acme.test',
            password: 'super-secret-smtp-password',
            encryptionMode: 'NONE',
            senderEmail: 'notifications@acme.test',
            senderName: 'Acme Workspace',
            replyToEmail: 'reply@acme.test',
          },
          {
            to: 'recipient@acme.test',
            subject: 'Assigned PROJ-101: Ship Notification Engine',
            html: '<h1>Assigned</h1><p>Open PROJ-101</p>',
            text: '.Leading dot test\nPlain text body',
          },
        );

        expect(sendRes.success).toBe(true);
        expect(sendRes.status).toBe('ACCEPTED');
        expect(sendRes.smtpResponseCode).toBe('250');
        expect(srv.received.length).toBe(1);
        expect(srv.received[0].rawData).toContain('Content-Type: multipart/alternative');
        expect(srv.received[0].rawData).toContain('Reply-To: reply@acme.test');
        expect(srv.received[0].rawData).toContain(
          Buffer.from('.Leading dot test\nPlain text body', 'utf8').toString('base64').slice(0, 24),
        );
      } finally {
        await srv.close();
      }
    });

    it('categorizes invalid SMTP credentials as AUTH failure without leaking the password', async () => {
      const srv = await startLocalSmtpServer({ rejectAuth: true });
      const secret = 'ULTRA_SECRET_TOKEN_XYZ_999';
      try {
        const res = await smtp.sendEmail(
          {
            host: '127.0.0.1',
            port: srv.port,
            username: 'baduser',
            password: secret,
            encryptionMode: 'NONE',
            senderEmail: 'noreply@acme.test',
          },
          { to: 'user@acme.test', subject: 'Test', text: 'Body' },
        );
        expect(res.success).toBe(false);
        expect(res.errorCategory).toBe('AUTH');
        expect(res.errorMessage).not.toContain(secret);
      } finally {
        await srv.close();
      }
    });
  });

  describe('NotificationTemplateService (XSS Escaping, Variable Checks & WhatsApp Lock)', () => {
    const prismaMock: any = {
      notificationEventDefinition: { upsert: jest.fn(), findUnique: jest.fn(), findMany: jest.fn() },
      notificationTemplate: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
      notificationTemplateVersion: { create: jest.fn() },
      notificationAuditLog: { create: jest.fn() },
    };
    const registry = new NotificationRegistryService(prismaMock);
    const audit = { record: jest.fn() } as any;
    const tplService = new NotificationTemplateService(prismaMock, registry, audit);

    it('HTML-escapes malicious variables inside rendered HTML email templates', async () => {
      prismaMock.notificationTemplate.findFirst.mockResolvedValue(null);
      prismaMock.notificationTemplate.findMany.mockResolvedValue([]);
      const rendered = await tplService.renderForDelivery({
        eventKey: 'task.assigned',
        channel: 'EMAIL',
        variables: {
          assigned_by_name: '<script>alert(1)</script>',
          actor_name: '<script>alert(1)</script>',
          task_key: 'PROJ-7',
          task_title: 'Review <img src=x onerror=alert(2)>',
          task_id: 'task-7',
          workspace_name: 'Acme & Co',
        },
        workspaceBranding: { name: 'Acme & Co', accentColor: '#4f46e5' },
      });

      expect(rendered.html).toBeDefined();
      expect(rendered.html).not.toContain('<script>alert(1)</script>');
      expect(rendered.html).not.toContain('<img src=x');
      expect(rendered.html).toContain('&lt;img src=x onerror=alert(2)&gt;');
      expect(rendered.text).toContain('PROJ-7');
      expect(rendered.text).toContain('/account?tab=notifications');
    });

    it('rejects unknown template variables and prevents workspace owners from rewriting WhatsApp template bodies', async () => {
      await expect(
        tplService.upsertTemplate(
          { userId: 'u1', isPlatformAdmin: true },
          {
            eventKey: 'task.assigned',
            channel: 'EMAIL',
            name: 'Invalid Vars',
            bodyTemplate: 'Hello {{non_existent_secret_var}}',
          },
        ),
      ).rejects.toThrow();

      prismaMock.notificationTemplate.findFirst.mockResolvedValue({
        id: 'plat-wa-1',
        providerTemplateName: 'task_assigned_util',
        isLocked: true,
        bodyParamsJson: '["{{task_key}}"]',
        headerParamsJson: '[]',
        buttonParamsJson: '[]',
      });

      await expect(
        tplService.upsertTemplate(
          { userId: 'ws-admin', isPlatformAdmin: false },
          {
            workspaceId: 'ws-1',
            eventKey: 'task.assigned',
            channel: 'WHATSAPP',
            name: 'Tamper WA Body',
            bodyTemplate: 'Arbitrary free-form text',
          },
        ),
      ).rejects.toThrow();
    });
  });

  describe('NotificationRuleService & Quiet Hours IANA Timezone Engine', () => {
    const ruleSvc = new NotificationRuleService({} as any, {} as any, {} as any);
    const policySvc = new NotificationPolicyService({} as any, {} as any, {} as any);

    it('evaluates EQUALS, IN, CONTAINS, IS_EMPTY, and BEFORE/AFTER rule conditions accurately', () => {
      const facts = {
        priority: 'URGENT',
        departmentId: 'dept-eng',
        tags: ['security', 'p0'],
        dueDate: '2026-12-10T10:00:00Z',
        notes: '',
      };
      expect(ruleSvc.evaluateCondition({ field: 'priority', operator: 'EQUALS', value: 'urgent' }, facts)).toBe(true);
      expect(ruleSvc.evaluateCondition({ field: 'departmentId', operator: 'IN', value: ['dept-hr', 'dept-eng'] }, facts)).toBe(true);
      expect(ruleSvc.evaluateCondition({ field: 'tags', operator: 'CONTAINS', value: 'sec' }, facts)).toBe(true);
      expect(ruleSvc.evaluateCondition({ field: 'notes', operator: 'IS_EMPTY' }, facts)).toBe(true);
      expect(ruleSvc.evaluateCondition({ field: 'dueDate', operator: 'BEFORE', value: '2026-12-11T00:00:00Z' }, facts)).toBe(true);
    });

    it('defers non-mandatory notifications across midnight in Asia/Kolkata IANA timezone until quietEndTime', () => {
      // 2026-12-01T18:00:00Z = 23:30 Asia/Kolkata (inside 22:00..08:00 quiet window)
      const nowUtc = new Date('2026-12-01T18:00:00.000Z');
      const decision = (policySvc as any).evaluateQuietHoursDeferral({
        now: nowUtc,
        category: 'TASK_UPDATE',
        priority: 'MEDIUM',
        isMandatory: false,
        userQuiet: {
          enabled: true,
          startTime: '22:00',
          endTime: '08:00',
          daysOfWeek: '1,2,3,4,5,6,7',
          timezone: 'Asia/Kolkata',
          weekendPreference: 'NONE',
          allowedUrgentCategories: '["SECURITY"]',
        },
        wsSettings: null,
        maxDeferHours: 18,
      });

      expect(decision.deferred).toBe(true);
      expect(decision.deliverAt).toBeDefined();
      // 08:00 IST on Dec 2 = 02:30 UTC on Dec 2
      expect(decision.deliverAt!.toISOString()).toBe('2026-12-02T02:30:00.000Z');
    });

    it('keeps mandatory notifications undelayed even during quiet hours', () => {
      const nowUtc = new Date('2026-12-01T18:00:00.000Z');
      const decision = (policySvc as any).evaluateQuietHoursDeferral({
        now: nowUtc,
        category: 'SECURITY',
        priority: 'HIGH',
        isMandatory: true,
        userQuiet: {
          enabled: true,
          startTime: '22:00',
          endTime: '08:00',
          daysOfWeek: '1,2,3,4,5,6,7',
          timezone: 'Asia/Kolkata',
        },
        wsSettings: null,
        maxDeferHours: 18,
      });
      expect(decision.deferred).toBe(false);
    });
  });

  describe('PushTransportService Guardrails', () => {
    const push = new PushTransportService();

    it('keeps Web Push disabled/configuration-error until valid VAPID keys exist, and generates valid P-256 keys', async () => {
      const unconf = await push.sendWebPush(
        { subject: '', publicKey: '', privateKey: '' },
        { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: 'x', auth: 'y' },
        { title: 'Hello', body: 'World' },
      );
      expect(unconf.success).toBe(false);
      expect(unconf.status).toBe('CONFIGURATION_ERROR');

      const keys = push.generateVapidKeys();
      expect(Buffer.from(keys.publicKey, 'base64url').length).toBe(65);
      expect(Buffer.from(keys.privateKey, 'base64url').length).toBe(32);
    });
  });
});
