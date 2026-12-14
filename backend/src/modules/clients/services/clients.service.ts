import { EntitlementsService } from '../../saas/core/entitlements.service';
import { BadRequestException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { refreshSignOffsOfClient } from './client-signoff.helper';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { PhoneService } from '../../auth/services/phone.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ClientContactInputDto, CreateClientDto, UpdateClientDto } from '../dto/client.dto';

@Injectable()
export class ClientsService {
  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional() private readonly phoneService?: PhoneService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) { }

  private normalizePhone(phone?: string | null): string | null {
    if (!phone || !phone.trim()) return null;
    try {
      return this.phoneService ? this.phoneService.normalizeToE164(phone.trim()) : phone.trim();
    } catch {
      return phone.trim();
    }
  }

  async listWorkspaceClients(
    userId: string,
    workspaceId: string,
    query?: { search?: string; status?: string; clientType?: string },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.CLIENT_READ, { workspaceId });

    const where: any = {
      workspaceId,
      deletedAt: null,
    };
    if (query?.status && query.status !== 'ALL') {
      where.status = query.status;
    } else if (!query?.status) {
      where.status = { not: 'ARCHIVED' };
    }
    if (query?.clientType && query.clientType !== 'ALL') {
      where.clientType = query.clientType;
    }

    let clients: any[];
    try {
      clients = await this.prisma.client.findMany({
        where,
        include: {
          contacts: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] },
          projects: {
            include: {
              project: {
                select: { id: true, name: true, identifierPrefix: true, status: true, color: true, progress: true },
              },
            },
          },
          _count: {
            select: { contacts: true, projects: true, invitations: true },
          },
        },
        orderBy: [{ updatedAt: 'desc' }],
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        clients = this.devStore.clients.get(workspaceId) || [];
      } else {
        throw err;
      }
    }

    if (query?.search?.trim()) {
      const q = query.search.trim().toLowerCase();
      return clients.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.companyName?.toLowerCase().includes(q) ||
          c.email?.toLowerCase().includes(q) ||
          c.phoneNumber?.toLowerCase().includes(q) ||
          c.contactPerson?.toLowerCase().includes(q) ||
          c.contacts.some(
            (ct: any) =>
              ct.fullName.toLowerCase().includes(q) ||
              ct.email?.toLowerCase().includes(q) ||
              ct.phoneNumber?.toLowerCase().includes(q),
          ),
      );
    }

    return clients;
  }

  async getClient(userId: string, workspaceId: string, clientId: string) {
    await this.authz.assertPermission(userId, PermissionKey.CLIENT_READ, { workspaceId });

    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      include: {
        contacts: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] },
        projects: {
          include: {
            project: {
              select: {
                id: true,
                name: true,
                identifierPrefix: true,
                status: true,
                progressStatus: true,
                progress: true,
                color: true,
                startDate: true,
                dueDate: true,
              },
            },
            contact: { select: { id: true, fullName: true, email: true, phoneNumber: true, designation: true } },
          },
          orderBy: { createdAt: 'desc' },
        },
        invitations: {
          orderBy: { createdAt: 'desc' },
          take: 25,
          select: {
            id: true,
            projectId: true,
            fullName: true,
            email: true,
            phoneNumber: true,
            projectRole: true,
            deliveryChannels: true,
            deliveryStatus: true,
            status: true,
            expiresAt: true,
            createdAt: true,
            acceptedAt: true,
          },
        },
      },
    });

    if (!client || client.deletedAt || client.workspaceId !== workspaceId) {
      throw new NotFoundException({ code: 'CLIENT_NOT_FOUND', message: 'Client not found.' });
    }

    return client;
  }

  async createClient(userId: string, workspaceId: string, dto: CreateClientDto) {
    await this.authz.assertPermission(userId, PermissionKey.CLIENT_CREATE, { workspaceId });
    await this.entitlements?.assertCapacity(workspaceId, 'clients_max');

    const normalizedEmail = dto.email?.trim().toLowerCase() || null;
    const normalizedPhone = this.normalizePhone(dto.phoneNumber);

    const client = await this.prisma.$transaction(async (tx) => {
      const created = await tx.client.create({
        data: {
          workspaceId,
          clientType: dto.clientType || 'COMPANY',
          name: dto.name.trim(),
          companyName: dto.companyName?.trim() || (dto.clientType === 'COMPANY' ? dto.name.trim() : null),
          email: normalizedEmail,
          phoneNumber: normalizedPhone,
          contactPerson: dto.contactPerson?.trim() || (dto.clientType === 'INDIVIDUAL' ? dto.name.trim() : null),
          designation: dto.designation?.trim() || null,
          avatarUrl: dto.avatarUrl?.trim() || null,
          logoUrl: dto.logoUrl?.trim() || null,
          internalNotes: dto.internalNotes?.trim() || null,
          status: 'ACTIVE',
          createdBy: userId,
        },
      });

      const contacts = dto.contacts && dto.contacts.length > 0
        ? dto.contacts
        : (dto.contactPerson || normalizedEmail || normalizedPhone)
          ? [
            {
              fullName: dto.contactPerson?.trim() || dto.name.trim(),
              email: normalizedEmail || undefined,
              phoneNumber: normalizedPhone || undefined,
              designation: dto.designation?.trim() || undefined,
              isPrimary: true,
            },
          ]
          : [];

      for (let i = 0; i < contacts.length; i++) {
        const ct = contacts[i];
        await tx.clientContact.create({
          data: {
            workspaceId,
            clientId: created.id,
            fullName: ct.fullName.trim(),
            email: ct.email?.trim().toLowerCase() || null,
            phoneNumber: this.normalizePhone(ct.phoneNumber),
            designation: ct.designation?.trim() || null,
            isPrimary: ct.isPrimary ?? i === 0,
            status: 'ACTIVE',
          },
        });
      }

      return tx.client.findUnique({
        where: { id: created.id },
        include: { contacts: true },
      });
    });

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'client.created',
      resourceType: 'client',
      resourceId: client?.id,
      newValues: { name: dto.name, clientType: dto.clientType || 'COMPANY' },
    });

    return client;
  }

  async updateClient(userId: string, workspaceId: string, clientId: string, dto: UpdateClientDto) {
    await this.authz.assertPermission(userId, PermissionKey.CLIENT_UPDATE, { workspaceId });

    const existing = await this.prisma.client.findUnique({ where: { id: clientId } });
    if (!existing || existing.deletedAt || existing.workspaceId !== workspaceId) {
      throw new NotFoundException({ code: 'CLIENT_NOT_FOUND', message: 'Client not found.' });
    }

    const updated = await this.prisma.client.update({
      where: { id: clientId },
      data: {
        clientType: dto.clientType,
        name: dto.name?.trim(),
        companyName: dto.companyName !== undefined ? dto.companyName?.trim() || null : undefined,
        email: dto.email !== undefined ? dto.email?.trim().toLowerCase() || null : undefined,
        phoneNumber: dto.phoneNumber !== undefined ? this.normalizePhone(dto.phoneNumber) : undefined,
        contactPerson: dto.contactPerson !== undefined ? dto.contactPerson?.trim() || null : undefined,
        designation: dto.designation !== undefined ? dto.designation?.trim() || null : undefined,
        avatarUrl: dto.avatarUrl !== undefined ? dto.avatarUrl?.trim() || null : undefined,
        logoUrl: dto.logoUrl !== undefined ? dto.logoUrl?.trim() || null : undefined,
        internalNotes: dto.internalNotes !== undefined ? dto.internalNotes?.trim() || null : undefined,
        status: dto.status,
        archivedAt: dto.status === 'ARCHIVED' ? new Date() : dto.status ? null : undefined,
      },
      include: { contacts: true },
    });

    // If client is deactivated or archived, immediately revoke active project client access
    if (dto.status && dto.status !== 'ACTIVE') {
      await this.prisma.projectClient.updateMany({
        where: { clientId, workspaceId, status: 'ACTIVE' },
        data: { status: 'SUSPENDED' },
      });
      await refreshSignOffsOfClient(this.prisma, clientId);
    }

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'client.updated',
      resourceType: 'client',
      resourceId: clientId,
      newValues: { name: updated.name, status: updated.status },
    });

    return updated;
  }

  async archiveClient(userId: string, workspaceId: string, clientId: string) {
    await this.authz.assertPermission(userId, PermissionKey.CLIENT_ARCHIVE, { workspaceId });
    return this.updateClient(userId, workspaceId, clientId, { status: 'ARCHIVED' });
  }

  async addContact(
    userId: string,
    workspaceId: string,
    clientId: string,
    dto: ClientContactInputDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.CLIENT_UPDATE, { workspaceId });
    const client = await this.prisma.client.findUnique({ where: { id: clientId } });
    if (!client || client.deletedAt || client.workspaceId !== workspaceId) {
      throw new NotFoundException({ code: 'CLIENT_NOT_FOUND', message: 'Client not found.' });
    }

    if (!dto.email?.trim() && !dto.phoneNumber?.trim()) {
      throw new BadRequestException({
        code: 'CONTACT_IDENTIFIER_REQUIRED',
        message: 'Provide at least an email address or a WhatsApp phone number for the contact person.',
      });
    }

    if (dto.isPrimary) {
      await this.prisma.clientContact.updateMany({
        where: { clientId },
        data: { isPrimary: false },
      });
    }

    return this.prisma.clientContact.create({
      data: {
        workspaceId,
        clientId,
        fullName: dto.fullName.trim(),
        email: dto.email?.trim().toLowerCase() || null,
        phoneNumber: this.normalizePhone(dto.phoneNumber),
        designation: dto.designation?.trim() || null,
        isPrimary: dto.isPrimary ?? false,
        status: 'ACTIVE',
      },
    });
  }

  async removeContact(userId: string, workspaceId: string, clientId: string, contactId: string) {
    await this.authz.assertPermission(userId, PermissionKey.CLIENT_UPDATE, { workspaceId });
    const contact = await this.prisma.clientContact.findUnique({ where: { id: contactId } });
    if (!contact || contact.clientId !== clientId || contact.workspaceId !== workspaceId) {
      throw new NotFoundException({ code: 'CONTACT_NOT_FOUND', message: 'Client contact not found.' });
    }

    await this.prisma.projectClient.updateMany({
      where: { clientId, contactId },
      data: { status: 'REVOKED' },
    });
    await refreshSignOffsOfClient(this.prisma, clientId);

    await this.prisma.clientContact.update({
      where: { id: contactId },
      data: { status: 'REVOKED' },
    });

    return { success: true };
  }
}
