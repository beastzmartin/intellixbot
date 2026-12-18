import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ManualPaymentSubmission, PaymentMethodConfig, Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { BillingService } from '../billing/billing.service';
import { parseJson } from '../core/catalog';
import { MeteringService } from '../core/metering.service';
import { PlatformActor, PlatformAuditService } from '../core/platform-audit.service';
import { referenceKey } from './pricing';
import { inspectAndValidateUpload, normalizeMimeType } from '../../integrations/file-security.util';

export const METHOD_TYPES = ['UPI', 'QR_CODE', 'BANK_TRANSFER', 'OTHER'] as const;
export type MethodType = (typeof METHOD_TYPES)[number];
const PROOF_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);
const PROOF_MAX = 10 * 1024 * 1024;
const QR_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const fmt = (minor: number, currency: string) => `${currency} ${(minor / 100).toFixed(2)}`;

/** Fields each method type must provide, so customers always get complete instructions. */
const REQUIRED: Record<MethodType, string[]> = {
  UPI: ['upiId', 'payeeName'],
  QR_CODE: ['payeeName'],
  BANK_TRANSFER: ['accountName', 'accountNumber', 'bankName'],
  OTHER: [],
};
const ALLOWED_DETAILS = ['upiId', 'payeeName', 'accountName', 'accountNumber', 'ifsc', 'bankName', 'branch', 'swift', 'iban', 'note'];

export interface MethodInput {
  type: MethodType;
  label: string;
  instructions?: string | null;
  details?: Record<string, string>;
  currency?: string | null;
  isActive?: boolean;
  sortOrder?: number;
}
export interface SubmissionInput {
  methodId: string;
  reference: string;
  amountMinor: number;
  paidAt: string;
  note?: string;
}
export interface ProofFile {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

/**
 * Offline payments: customers pay by UPI, QR or bank transfer and submit the reference and proof; a platform
 * administrator verifies it. Only an approval fulfils the order, and every step is audited.
 */
@Injectable()
export class ManualPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly storage: PlatformStorageService,
    private readonly audit: PlatformAuditService,
    private readonly metering: MeteringService,
  ) {}

  // ---------------------------------------------------------------- Methods

  private cleanDetails(type: MethodType, raw: Record<string, string> = {}): Record<string, string> {
    const out: Record<string, string> = {};
    for (const k of ALLOWED_DETAILS) {
      const v = raw[k];
      if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 200);
    }
    const missing = REQUIRED[type].filter((k) => !out[k]);
    if (missing.length) {
      throw new BadRequestException({ code: 'METHOD_DETAILS_MISSING', message: `Add ${missing.join(', ')} for this payment method.` });
    }
    if (out.upiId && !/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/.test(out.upiId)) {
      throw new BadRequestException({ code: 'INVALID_UPI_ID', message: 'Enter a valid UPI ID, like business@bank.' });
    }
    if (out.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(out.ifsc.toUpperCase())) {
      throw new BadRequestException({ code: 'INVALID_IFSC', message: 'Enter a valid 11-character IFSC code.' });
    }
    if (out.ifsc) out.ifsc = out.ifsc.toUpperCase();
    return out;
  }

  listMethods(activeOnly = false) {
    return this.prisma.paymentMethodConfig.findMany({ where: activeOnly ? { isActive: true } : {}, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  }

  methodView(m: PaymentMethodConfig) {
    return { id: m.id, type: m.type, label: m.label, instructions: m.instructions, details: parseJson<Record<string, string>>(m.details, {}), currency: m.currency, hasQr: Boolean(m.qrAssetId), isActive: m.isActive, sortOrder: m.sortOrder };
  }

  async saveMethod(actor: PlatformActor, d: MethodInput, reason: string, id?: string) {
    if (!METHOD_TYPES.includes(d.type)) throw new BadRequestException({ code: 'INVALID_METHOD_TYPE', message: 'Unknown payment method type.' });
    const data = {
      type: d.type,
      label: d.label.trim(),
      instructions: d.instructions?.trim() || null,
      details: JSON.stringify(this.cleanDetails(d.type, d.details)),
      currency: d.currency?.toUpperCase() || null,
      isActive: d.isActive ?? true,
      sortOrder: d.sortOrder ?? 0,
    };
    return this.prisma.$transaction(async (tx) => {
      const before = id ? await tx.paymentMethodConfig.findUnique({ where: { id } }) : null;
      if (id && !before) throw new NotFoundException({ code: 'METHOD_NOT_FOUND', message: 'Payment method not found.' });
      if (d.type === 'QR_CODE' && data.isActive && !before?.qrAssetId) {
        // A QR method can be saved inactive first, then activated once its image is uploaded
        data.isActive = false;
      }
      const row = id ? await tx.paymentMethodConfig.update({ where: { id }, data }) : await tx.paymentMethodConfig.create({ data });
      await this.audit.log(actor, { action: id ? 'billing.method.updated' : 'billing.method.created', targetType: 'payment_method', targetId: row.id, previous: before ? this.methodView(before) : undefined, updated: this.methodView(row), reason }, tx);
      return this.methodView(row);
    });
  }

  async uploadQr(actor: PlatformActor, id: string, file: ProofFile | undefined, reason: string) {
    if (!file?.buffer?.length) throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Choose a QR code image.' });
    const actualBytes = file.buffer.byteLength;
    const normMime = normalizeMimeType(file.mimetype);
    if (!QR_TYPES.has(normMime) || actualBytes > 2 * 1024 * 1024) {
      throw new BadRequestException({ code: 'INVALID_QR_IMAGE', message: 'Upload a PNG, JPEG or WebP image up to 2 MB.' });
    }
    let inspected;
    try {
      inspected = inspectAndValidateUpload({
        originalFileName: file.originalname || 'qr.png',
        mimeType: normMime,
        buffer: file.buffer,
        maxBytes: 2 * 1024 * 1024,
        requireImage: true,
      });
    } catch {
      throw new BadRequestException({ code: 'INVALID_QR_IMAGE', message: 'Upload a valid PNG, JPEG or WebP image up to 2 MB.' });
    }
    const m = await this.prisma.paymentMethodConfig.findUnique({ where: { id } });
    if (!m) throw new NotFoundException({ code: 'METHOD_NOT_FOUND', message: 'Payment method not found.' });
    const stored = await this.storage.uploadFile({
      ownerUserId: actor.userId as string,
      entityType: 'PAYMENT_QR',
      entityId: id,
      originalFileName: inspected.cleanFileName,
      mimeType: inspected.verifiedMimeType,
      buffer: inspected.buffer,
      isPrivate: true,
    });
    let row: PaymentMethodConfig;
    try {
      row = await this.prisma.paymentMethodConfig.update({ where: { id }, data: { qrAssetId: stored.assetId, ...(m.type === 'QR_CODE' ? { isActive: true } : {}) } });
    } catch (err) {
      await this.storage.deleteObject({ providerKey: stored.providerKey, storageKey: stored.storageKey, bucketName: stored.bucketName, assetId: stored.assetId }).catch(() => undefined);
      throw err;
    }
    await this.audit.log(actor, { action: 'billing.method.qr_uploaded', targetType: 'payment_method', targetId: id, updated: { assetId: stored.assetId }, reason });
    return this.methodView(row);
  }

  /** The QR image of an active method, for customers who are paying. */
  async qrImage(id: string): Promise<{ buffer: Buffer; mimeType: string }> {
    const m = await this.prisma.paymentMethodConfig.findUnique({ where: { id } });
    if (!m?.qrAssetId) throw new NotFoundException({ code: 'QR_NOT_FOUND', message: 'This method has no QR code.' });
    const asset = await this.storage.getAssetById(m.qrAssetId);
    const buffer = await this.storage.downloadObject({ providerKey: asset.providerKey, storageKey: asset.storageKey, bucketName: asset.bucketName });
    return { buffer, mimeType: asset.mimeType };
  }

  // ------------------------------------------------------------ Submissions

  /**
   * Records that an order was paid offline. The amount must match the order; a transaction reference can
   * back only one live submission anywhere on the platform.
   */
  async submit(userId: string, workspaceId: string, paymentId: string, d: SubmissionInput, file?: ProofFile) {
    const p = await this.prisma.payment.findFirst({ where: { id: paymentId, workspaceId, provider: 'MANUAL' } });
    if (!p) throw new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Order not found.' });
    if (p.status !== 'PENDING') {
      throw new BadRequestException({
        code: 'ORDER_NOT_OPEN',
        message: p.status === 'UNDER_REVIEW' ? 'A payment for this order is already being verified.' : 'This order is closed and can no longer be paid.',
      });
    }
    if (p.expiresAt && p.expiresAt <= new Date()) throw new BadRequestException({ code: 'ORDER_EXPIRED', message: 'This order has expired. Place a new order.' });
    const method = await this.prisma.paymentMethodConfig.findFirst({ where: { id: d.methodId, isActive: true } });
    if (!method) throw new BadRequestException({ code: 'METHOD_NOT_AVAILABLE', message: 'Choose one of the listed payment methods.' });
    if (d.amountMinor !== p.amountMinor) {
      throw new BadRequestException({ code: 'AMOUNT_MISMATCH', message: `The order total is ${fmt(p.amountMinor, p.currency)}. Pay the exact amount, or contact support if you paid a different amount.` });
    }
    const key = referenceKey(d.reference);
    if (key.length < 6 || key.length > 40) {
      throw new BadRequestException({ code: 'INVALID_REFERENCE', message: 'Enter the transaction reference (UTR) exactly as your bank or UPI app shows it.' });
    }
    const paidAt = new Date(d.paidAt);
    if (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > Date.now() + 5 * 60_000 || paidAt < new Date(p.createdAt.getTime() - 86_400_000)) {
      throw new BadRequestException({ code: 'INVALID_PAID_AT', message: 'Enter the date you paid. It cannot be before the order or in the future.' });
    }
    let validatedProof: { buffer: Buffer; mimeType: string; originalFileName: string } | undefined;
    if (file) {
      if (!file.buffer?.byteLength) {
        throw new BadRequestException({ code: 'INVALID_PROOF', message: 'Upload a screenshot (PNG, JPEG, WebP) or a PDF.' });
      }
      if (!PROOF_TYPES.has(normalizeMimeType(file.mimetype))) {
        throw new BadRequestException({ code: 'INVALID_PROOF', message: 'Upload a screenshot (PNG, JPEG, WebP) or a PDF.' });
      }
      if (file.buffer.byteLength > PROOF_MAX) {
        throw new BadRequestException({ code: 'PROOF_TOO_LARGE', message: 'The proof file can be at most 10 MB.' });
      }
      try {
        const checked = inspectAndValidateUpload({
          originalFileName: file.originalname || 'proof.png',
          mimeType: file.mimetype,
          buffer: file.buffer,
          maxBytes: PROOF_MAX,
        });
        validatedProof = {
          buffer: checked.buffer,
          mimeType: checked.verifiedMimeType,
          originalFileName: checked.cleanFileName,
        };
      } catch {
        throw new BadRequestException({ code: 'INVALID_PROOF', message: 'Upload a valid screenshot (PNG, JPEG, WebP) or PDF.' });
      }
    }
    if (await this.prisma.manualPaymentSubmission.findFirst({ where: { referenceKey: key, status: { in: ['SUBMITTED', 'APPROVED'] } } })) {
      throw new ConflictException({ code: 'DUPLICATE_REFERENCE', message: 'This transaction reference was already submitted. Each payment can be used once.' });
    }
    const proof = validatedProof
      ? await this.storage.uploadFile({ workspaceId, ownerUserId: userId, entityType: 'PAYMENT_PROOF', entityId: paymentId, originalFileName: validatedProof.originalFileName, mimeType: validatedProof.mimeType, buffer: validatedProof.buffer, isPrivate: true })
      : null;
    let row: ManualPaymentSubmission;
    try {
      row = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "payments" WHERE "id" = ${paymentId} FOR UPDATE`;
        const claimed = await tx.payment.updateMany({ where: { id: paymentId, status: 'PENDING' }, data: { status: 'UNDER_REVIEW' } });
        if (!claimed.count) throw new BadRequestException({ code: 'ORDER_NOT_OPEN', message: 'This order is no longer open for payment.' });
        return tx.manualPaymentSubmission.create({
          data: { paymentId, workspaceId, methodId: method.id, reference: d.reference.trim().slice(0, 80), referenceKey: key, amountMinor: d.amountMinor, currency: p.currency, paidAt, proofAssetId: proof?.assetId, proofName: proof?.originalFileName, note: d.note?.trim().slice(0, 500) || null, submittedBy: userId },
        });
      });
    } catch (err) {
      if (proof) await this.storage.deleteObject({ providerKey: proof.providerKey, storageKey: proof.storageKey, bucketName: proof.bucketName, assetId: proof.assetId }).catch(() => undefined);
      if ((err as Prisma.PrismaClientKnownRequestError).code === 'P2002') {
        throw new ConflictException({ code: 'DUPLICATE_REFERENCE', message: 'This transaction reference was already submitted. Each payment can be used once.' });
      }
      throw err;
    }
    await this.metering.notifyBilling(
      workspaceId,
      'billing.payment_submitted',
      { amount: fmt(p.amountMinor, p.currency), reference: row.reference },
      `submitted:${row.id}`,
      { title: 'Payment submitted for verification', body: `Reference ${row.reference} for ${fmt(p.amountMinor, p.currency)} is being verified.` },
    );
    return this.submissionView(row);
  }

  submissionView(s: ManualPaymentSubmission & { method?: PaymentMethodConfig | null }) {
    return { id: s.id, paymentId: s.paymentId, workspaceId: s.workspaceId, method: s.method ? { id: s.method.id, type: s.method.type, label: s.method.label } : { id: s.methodId }, reference: s.reference, amountMinor: s.amountMinor, currency: s.currency, paidAt: s.paidAt, hasProof: Boolean(s.proofAssetId), proofName: s.proofName, note: s.note, status: s.status, reviewNote: s.reviewNote, reviewedAt: s.reviewedAt, createdAt: s.createdAt };
  }

  async forWorkspace(workspaceId: string) {
    const rows = await this.prisma.manualPaymentSubmission.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, take: 100, include: { method: true } });
    return rows.map((r) => this.submissionView(r));
  }

  /** Proof files are private: only the submitting workspace's billing people and platform reviewers reach them. */
  async proof(submissionId: string, workspaceId?: string): Promise<{ buffer: Buffer; mimeType: string; name: string }> {
    const s = await this.prisma.manualPaymentSubmission.findUnique({ where: { id: submissionId } });
    if (!s || (workspaceId && s.workspaceId !== workspaceId) || !s.proofAssetId) {
      throw new NotFoundException({ code: 'PROOF_NOT_FOUND', message: 'No proof file for this payment.' });
    }
    const asset = await this.storage.getAssetById(s.proofAssetId);
    this.storage.assertWorkspaceIsolation(asset.workspaceId, s.workspaceId);
    const buffer = await this.storage.downloadObject({ providerKey: asset.providerKey, storageKey: asset.storageKey, bucketName: asset.bucketName });
    return { buffer, mimeType: asset.mimeType, name: s.proofName || 'proof' };
  }

  // ------------------------------------------------------------------ Queue

  async queue(q: { status?: string; page?: number; limit?: number; search?: string }) {
    const limit = Math.min(100, Math.max(1, q.limit || 25));
    const page = Math.max(1, q.page || 1);
    const where: Prisma.ManualPaymentSubmissionWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.search ? { OR: [{ reference: { contains: q.search, mode: 'insensitive' } }, { referenceKey: { contains: q.search.toUpperCase() } }] } : {}),
    };
    const [rows, total, counts] = await Promise.all([
      this.prisma.manualPaymentSubmission.findMany({ where, orderBy: { createdAt: q.status === 'SUBMITTED' ? 'asc' : 'desc' }, skip: (page - 1) * limit, take: limit, include: { method: true, payment: true } }),
      this.prisma.manualPaymentSubmission.count({ where }),
      this.prisma.manualPaymentSubmission.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const workspaces = await this.prisma.workspace.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.workspaceId))] } }, select: { id: true, name: true } });
    return {
      items: rows.map((r) => ({
        ...this.submissionView(r),
        workspaceName: workspaces.find((w) => w.id === r.workspaceId)?.name || null,
        order: { amountMinor: r.payment.amountMinor, currency: r.payment.currency, status: r.payment.status, createdAt: r.payment.createdAt, expiresAt: r.payment.expiresAt },
      })),
      total,
      page,
      limit,
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
    };
  }

  async detail(id: string) {
    const s = await this.prisma.manualPaymentSubmission.findUnique({ where: { id }, include: { method: true, payment: true } });
    if (!s) throw new NotFoundException({ code: 'SUBMISSION_NOT_FOUND', message: 'Submission not found.' });
    const [workspace, invoice, history, previous] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: s.workspaceId }, select: { id: true, name: true, ownerId: true } }),
      this.prisma.workspaceInvoice.findUnique({ where: { paymentId: s.paymentId }, select: { id: true, invoiceNumber: true, status: true, lines: true, subtotalMinor: true, discountMinor: true, taxMinor: true, amountCents: true, currency: true, dueAt: true } }),
      this.prisma.platformAuditLog.findMany({ where: { targetType: 'manual_payment', targetId: id }, orderBy: { createdAt: 'asc' }, select: { action: true, reason: true, createdAt: true, adminLabel: true } }),
      this.prisma.manualPaymentSubmission.findMany({ where: { paymentId: s.paymentId, id: { not: id } }, orderBy: { createdAt: 'desc' }, include: { method: true } }),
    ]);
    return {
      ...this.submissionView(s),
      method: this.methodView(s.method),
      workspace,
      order: { id: s.payment.id, amountMinor: s.payment.amountMinor, currency: s.payment.currency, status: s.payment.status, createdAt: s.payment.createdAt, expiresAt: s.payment.expiresAt, intent: parseJson(s.payment.intent, null) },
      invoice: invoice && { ...invoice, lines: parseJson(invoice.lines, []) },
      previous: previous.map((p) => this.submissionView(p)),
      history,
    };
  }

  /**
   * Approval claims the submission first (only one reviewer can win), then fulfils the order exactly once.
   * If fulfilment fails, the claim is released so the review can be retried.
   */
  async approve(actor: PlatformActor, id: string, reason: string) {
    const s = await this.prisma.manualPaymentSubmission.findUnique({ where: { id }, include: { payment: true } });
    if (!s) throw new NotFoundException({ code: 'SUBMISSION_NOT_FOUND', message: 'Submission not found.' });
    if (s.status === 'APPROVED') return this.detail(id);
    if (s.status !== 'SUBMITTED') throw new BadRequestException({ code: 'ALREADY_REVIEWED', message: `This submission was already ${s.status.toLowerCase().replace('_', ' ')}.` });
    if (actor.userId && (s.submittedBy === actor.userId || s.payment.createdBy === actor.userId)) {
      throw new ForbiddenException({ code: 'SELF_APPROVAL', message: 'You cannot verify a payment you placed or submitted yourself.' });
    }
    const claimed = await this.prisma.manualPaymentSubmission.updateMany({ where: { id, status: 'SUBMITTED' }, data: { status: 'APPROVED', reviewerId: actor.userId, reviewNote: reason, reviewedAt: new Date() } });
    if (!claimed.count) return this.detail(id);
    try {
      await this.prisma.payment.update({ where: { id: s.paymentId }, data: { offlineReference: s.reference } });
      const note = await this.billing.fulfil(s.paymentId, { kind: 'PAID', amountMinor: s.amountMinor, currency: s.currency, providerPaymentId: `manual:${s.id}` }, actor, reason);
      if (note && note !== 'Already fulfilled') throw new BadRequestException({ code: 'NOT_FULFILLED', message: note });
    } catch (err) {
      await this.prisma.manualPaymentSubmission.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'SUBMITTED', reviewerId: null, reviewNote: null, reviewedAt: null } });
      throw err;
    }
    await this.audit.log(actor, { action: 'billing.manual_payment.approved', targetType: 'manual_payment', targetId: id, workspaceId: s.workspaceId, updated: { paymentId: s.paymentId, amountMinor: s.amountMinor, reference: s.reference }, reason });
    return this.detail(id);
  }

  /** Reject closes the order; Request correction reopens it for a new submission. */
  async decline(actor: PlatformActor, id: string, kind: 'REJECT' | 'CORRECTION', reason: string) {
    const s = await this.prisma.manualPaymentSubmission.findUnique({ where: { id }, include: { payment: true } });
    if (!s) throw new NotFoundException({ code: 'SUBMISSION_NOT_FOUND', message: 'Submission not found.' });
    if (s.status !== 'SUBMITTED') throw new BadRequestException({ code: 'ALREADY_REVIEWED', message: `This submission was already ${s.status.toLowerCase().replace('_', ' ')}.` });
    const status = kind === 'REJECT' ? 'REJECTED' : 'CORRECTION_REQUESTED';
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "payments" WHERE "id" = ${s.paymentId} FOR UPDATE`;
      const r = await tx.manualPaymentSubmission.updateMany({ where: { id, status: 'SUBMITTED' }, data: { status, reviewerId: actor.userId, reviewNote: reason, reviewedAt: new Date() } });
      if (!r.count) throw new BadRequestException({ code: 'ALREADY_REVIEWED', message: 'Someone else reviewed this submission just now.' });
      if (kind === 'REJECT') {
        await tx.payment.updateMany({ where: { id: s.paymentId, status: 'UNDER_REVIEW' }, data: { status: 'CANCELLED', failureCode: 'PAYMENT_REJECTED', failureMessage: reason.slice(0, 200), idempotencyKey: null } });
        await tx.workspaceInvoice.updateMany({ where: { paymentId: s.paymentId, status: 'OPEN' }, data: { status: 'VOID' } });
      } else {
        // The customer gets the full validity period again to correct it
        const p = await tx.payment.findUniqueOrThrow({ where: { id: s.paymentId } });
        const left = p.expiresAt ? Math.max(p.expiresAt.getTime(), Date.now() + 3 * 86_400_000) : null;
        await tx.payment.updateMany({ where: { id: s.paymentId, status: 'UNDER_REVIEW' }, data: { status: 'PENDING', ...(left ? { expiresAt: new Date(left) } : {}) } });
      }
      await this.audit.log(actor, { action: kind === 'REJECT' ? 'billing.manual_payment.rejected' : 'billing.manual_payment.correction_requested', targetType: 'manual_payment', targetId: id, workspaceId: s.workspaceId, updated: { paymentId: s.paymentId, reference: s.reference }, reason }, tx);
    });
    await this.metering.notifyBilling(
      s.workspaceId,
      kind === 'REJECT' ? 'billing.payment_rejected' : 'billing.payment_correction',
      { amount: fmt(s.amountMinor, s.currency), reference: s.reference, reason },
      `${status}:${id}`,
      kind === 'REJECT'
        ? { title: 'Payment could not be verified', body: `Reference ${s.reference} was rejected: ${reason}` }
        : { title: 'Payment needs a correction', body: reason },
    );
    return this.detail(id);
  }
}
