import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import PDFDocument = require('pdfkit');
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { D, amountInWords, currencySymbol, toMoneyString } from '../domain/payroll-calculator';
import { sanitizePayslipPdfFilename } from '../domain/payroll-payslip-identity';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { HrmsCompensationService } from './hrms-compensation.service';
import { HrmsPayrollRunsService } from './hrms-payroll-runs.service';

@Injectable()
export class HrmsPayrollPdfService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    private readonly runs: HrmsPayrollRunsService,
    private readonly compensation: HrmsCompensationService,
  ) {}

  private async renderPdfBuffer(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 42, bufferPages: true });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      build(doc);
      doc.end();
    });
  }

  private drawBrandingHeader(
    doc: PDFKit.PDFDocument,
    branding: {
      companyName: string;
      workspaceName: string;
      address?: string | null;
      taxId?: string | null;
      accentColor?: string | null;
      docTitle: string;
      docSubtitle: string;
    },
  ) {
    const accent = /^#[0-9a-fA-F]{6}$/.test(branding.accentColor || '') ? branding.accentColor! : '#18181b';
    doc.rect(42, 36, 511, 4).fill(accent);
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(16).text(branding.companyName, 42, 48, { width: 320 });
    doc.fillColor('#4b5563').font('Helvetica').fontSize(9);
    if (branding.address) {
      doc.text(branding.address, 42, 68, { width: 310 });
    }
    if (branding.taxId) {
      doc.text(`Tax / Reg ID: ${branding.taxId}`, 42, doc.y + 2, { width: 310 });
    }

    doc.fillColor(accent).font('Helvetica-Bold').fontSize(13).text(branding.docTitle, 360, 48, { width: 193, align: 'right' });
    doc.fillColor('#6b7280').font('Helvetica').fontSize(9).text(branding.docSubtitle, 360, 66, { width: 193, align: 'right' });

    const dividerY = Math.max(doc.y + 10, 98);
    doc.moveTo(42, dividerY).lineTo(553, dividerY).strokeColor('#e5e7eb').lineWidth(1).stroke();
    doc.y = dividerY + 12;
  }

  private drawFooter(doc: PDFKit.PDFDocument, footerText: string, hashNote?: string) {
    const bottomY = 775;
    doc.moveTo(42, bottomY - 8).lineTo(553, bottomY - 8).strokeColor('#e5e7eb').lineWidth(0.75).stroke();
    doc.fillColor('#6b7280').font('Helvetica').fontSize(8).text(footerText, 42, bottomY, { width: 330 });
    if (hashNote) {
      doc.fillColor('#6b7280').font('Helvetica').fontSize(7.5).text(hashNote, 380, bottomY, { width: 173, align: 'right' });
    }
  }

  private async resolveWorkspaceBranding(workspaceId: string, legalEntityId?: string | null) {
    const [ws, wsSettings, legal] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true, logoUrl: true } }),
      this.prisma.workspaceSettings.findUnique({ where: { workspaceId }, select: { customBranding: true } }),
      legalEntityId
        ? this.prisma.hrmsLegalEntity.findFirst({ where: { id: legalEntityId, workspaceId } })
        : this.prisma.hrmsLegalEntity.findFirst({ where: { workspaceId, isDefault: true, deletedAt: null } }),
    ]);
    let parsed: Record<string, any> = {};
    try {
      if (wsSettings?.customBranding) parsed = JSON.parse(wsSettings.customBranding);
    } catch {
      parsed = {};
    }
    return {
      companyName: legal?.name || ws?.name || 'Organization',
      workspaceName: ws?.name || 'Workspace',
      address: legal?.address || null,
      taxId: legal?.taxId || legal?.registrationNumber || null,
      accentColor: parsed.accentColor || '#18181b',
      footerText: parsed.footerText || 'Confidential computer-generated payroll document. No signature required.',
    };
  }

  // ============================================================================
  // 1. Branded Payslip PDF (from immutable finalized snapshot)
  // ============================================================================

  async generatePayslipPdf(
    actorId: string,
    workspaceId: string,
    payslipId: string,
    reqMeta?: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<{ filename: string; buffer: Buffer }> {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_PAYSLIPS_SELF_VIEW],
      { feature: 'hrms_payslips', allowSelfServiceWhenRestricted: true },
    );

    const payslip = await this.prisma.hrmsPayslip.findFirst({
      where: { id: payslipId, workspaceId },
      include: { employee: { select: { id: true, userId: true, employeeCode: true, fullName: true } } },
    });
    if (!payslip) throw new NotFoundException({ code: 'PAYSLIP_NOT_FOUND', message: 'Payslip not found.' });

    const isSelf = Boolean(payslip.employee.userId && payslip.employee.userId === actorId);
    const hasPayrollView = auth.matchedPermission === PermissionKey.HRMS_PAYROLL_VIEW;
    if (!hasPayrollView && (!isSelf || !payslip.isPublished)) {
      throw new ForbiddenException({ code: 'PAYSLIP_ACCESS_DENIED', message: 'You are not authorized to download this payslip.' });
    }
    await this.access.assertEmployeeInScope(actorId, workspaceId, auth.scope, payslip.employee, 'PAYSLIP_ACCESS_DENIED');

    return this.renderPayslipPdfFromRecord(actorId, workspaceId, payslip, reqMeta);
  }

  /** Renders a verified own published payslip PDF for My Workplace self-service after caller authorization. */
  async generateSelfPayslipPdfForEmployee(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    payslipId: string,
    reqMeta?: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<{ filename: string; buffer: Buffer }> {
    const payslip = await this.prisma.hrmsPayslip.findFirst({
      where: { id: payslipId, workspaceId, employeeId, isPublished: true },
      include: { employee: { select: { id: true, userId: true, employeeCode: true, fullName: true } } },
    });
    if (!payslip) {
      throw new NotFoundException({
        code: 'PAYSLIP_NOT_FOUND',
        message: 'Published payslip not found for your employee profile.',
      });
    }
    return this.renderPayslipPdfFromRecord(actorId, workspaceId, payslip, reqMeta);
  }

  private async renderPayslipPdfFromRecord(
    actorId: string,
    workspaceId: string,
    payslip: any,
    reqMeta?: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<{ filename: string; buffer: Buffer }> {
    const snap = this.runs.openPayrollJson<any>(workspaceId, 'payslip', payslip.id, payslip.snapshotEncrypted);
    if (!snap) throw new NotFoundException({ code: 'PAYSLIP_SNAPSHOT_UNAVAILABLE', message: 'Payslip snapshot could not be opened.' });

    const curr = snap.currency || payslip.currency || 'INR';
    const sym = curr === 'INR' ? 'INR ' : currencySymbol(curr);

    const buffer = await this.renderPdfBuffer((doc) => {
      this.drawBrandingHeader(doc, {
        companyName: snap.branding?.legalEntityName || snap.branding?.workspaceName || 'Organization',
        workspaceName: snap.branding?.workspaceName || 'Workspace',
        address: snap.branding?.legalEntityAddress,
        taxId: snap.branding?.legalEntityTaxId,
        accentColor: snap.branding?.accentColor,
        docTitle: 'PAYSLIP',
        docSubtitle: `${snap.payslipNumber}  |  Period ${snap.periodKey}${snap.runNumber ? `  |  ${snap.runNumber}` : ''}`,
      });

      // Employee metadata grid
      const startY = doc.y;
      doc.rect(42, startY, 511, 74).fillAndStroke('#f9fafb', '#e5e7eb');
      doc.fillColor('#111827').font('Helvetica-Bold').fontSize(10).text(snap.employee?.fullName || '', 54, startY + 10);
      doc.fillColor('#4b5563').font('Helvetica').fontSize(8.5);
      doc.text(`Employee ID: ${snap.employee?.employeeCode || '-'}`, 54, startY + 26);
      doc.text(`Designation: ${snap.employee?.designation || '-'}`, 54, startY + 40);
      doc.text(`Department: ${snap.employee?.department || '-'}`, 54, startY + 54);

      doc.text(`Pay Period: ${snap.periodKey}${snap.runType ? ` (${snap.runType})` : ''}`, 300, startY + 12);
      doc.text(`Payable / LOP Days: ${snap.attendance?.payableDays || 0} / ${snap.attendance?.lopDays || 0}`, 300, startY + 26);
      doc.text(`Bank: ${snap.employee?.bankName || '-'} (${snap.employee?.maskedAccountNumber || 'On file'})`, 300, startY + 40);
      doc.text(`Pay Date: ${snap.payDate ? String(snap.payDate).slice(0, 10) : '-'}`, 300, startY + 54);

      doc.y = startY + 90;

      // Earnings & Deductions side-by-side table
      const tableTop = doc.y;
      doc.rect(42, tableTop, 250, 20).fill('#18181b');
      doc.rect(303, tableTop, 250, 20).fill('#18181b');
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9);
      doc.text('Earnings', 50, tableTop + 5);
      doc.text('Amount', 200, tableTop + 5, { width: 84, align: 'right' });
      doc.text('Deductions', 311, tableTop + 5);
      doc.text('Amount', 461, tableTop + 5, { width: 84, align: 'right' });

      const earnings: Array<{ name: string; amount: string }> = [
        ...(snap.earnings || []),
        ...(snap.reimbursements || []),
      ];
      const deductions: Array<{ name: string; amount: string }> = snap.deductions || [];
      const rowCount = Math.max(earnings.length, deductions.length, 1);

      let y = tableTop + 22;
      doc.font('Helvetica').fontSize(8.5);
      for (let i = 0; i < rowCount; i++) {
        if (i % 2 === 1) {
          doc.rect(42, y - 2, 250, 18).fill('#f9fafb');
          doc.rect(303, y - 2, 250, 18).fill('#f9fafb');
        }
        doc.fillColor('#111827');
        if (earnings[i]) {
          doc.text(earnings[i].name, 50, y + 2, { width: 145 });
          doc.text(`${sym}${earnings[i].amount}`, 200, y + 2, { width: 84, align: 'right' });
        }
        if (deductions[i]) {
          doc.text(deductions[i].name, 311, y + 2, { width: 145 });
          doc.text(`${sym}${deductions[i].amount}`, 461, y + 2, { width: 84, align: 'right' });
        }
        y += 18;
      }

      // Totals row
      doc.rect(42, y, 250, 22).fillAndStroke('#f3f4f6', '#d1d5db');
      doc.rect(303, y, 250, 22).fillAndStroke('#f3f4f6', '#d1d5db');
      doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9);
      const totalInflow = toMoneyString(D(snap.totals?.totalEarnings || 0).plus(D(snap.totals?.reimbursements || 0)));
      doc.text('Total Earnings & Reimb.', 50, y + 6);
      doc.text(`${sym}${totalInflow}`, 195, y + 6, { width: 89, align: 'right' });
      doc.text('Total Deductions', 311, y + 6);
      doc.text(`${sym}${snap.totals?.totalDeductions || '0.00'}`, 456, y + 6, { width: 89, align: 'right' });

      // Net Pay highlight box
      const netY = y + 36;
      doc.rect(42, netY, 511, 48).fillAndStroke('#111827', '#111827');
      doc.fillColor('#d1d5db').font('Helvetica').fontSize(8.5).text('NET PAYABLE FOR PERIOD', 54, netY + 8);
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(15).text(`${sym}${snap.totals?.netPay || '0.00'}`, 54, netY + 21);
      doc.fillColor('#e5e7eb').font('Helvetica').fontSize(8.5).text(
        amountInWords(snap.totals?.netPay || 0, curr),
        230,
        netY + 24,
        { width: 310, align: 'right' },
      );

      // Employer contributions note
      if ((snap.employerContributions || []).length > 0) {
        const erY = netY + 62;
        doc.fillColor('#374151').font('Helvetica-Bold').fontSize(9).text('Employer Contributions (Part of CTC)', 42, erY);
        let ey = erY + 14;
        doc.font('Helvetica').fontSize(8.5).fillColor('#4b5563');
        for (const er of snap.employerContributions) {
          doc.text(`${er.name}: ${sym}${er.amount}`, 42, ey);
          ey += 13;
        }
      }

      this.drawFooter(
        doc,
        snap.branding?.footerText || 'System-generated confidential payslip.',
        `Immutable SHA-256: ${payslip.snapshotHash.slice(0, 16)}`,
      );
    });

    await Promise.all([
      this.prisma.hrmsPayslipAccessLog.create({
        data: {
          workspaceId,
          payslipId: payslip.id,
          employeeId: payslip.employeeId,
          actorId,
          action: 'DOWNLOAD_PAYSLIP_PDF',
          ipAddress: reqMeta?.ipAddress || null,
          userAgent: reqMeta?.userAgent || null,
        },
      }),
      this.audit.log({
        workspaceId,
        actorId,
        employeeId: payslip.employeeId,
        category: 'PAYROLL',
        action: 'PAYSLIP_PDF_DOWNLOADED',
        resourceType: 'HrmsPayslip',
        resourceId: payslip.id,
        summary: `Downloaded branded PDF payslip ${payslip.payslipNumber}`,
        ipAddress: reqMeta?.ipAddress || null,
        userAgent: reqMeta?.userAgent || null,
      }),
    ]);

    return { filename: sanitizePayslipPdfFilename(payslip.payslipNumber), buffer };
  }

  // ============================================================================
  // 2. Branded Salary Statement PDF (Multi-Period)
  // ============================================================================

  async generateSalaryStatementPdf(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    fromPeriod?: string,
    toPeriod?: string,
    reqMeta?: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<{ filename: string; buffer: Buffer }> {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_COMPENSATION_VIEW, PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_PAYSLIPS_SELF_VIEW],
      { feature: 'hrms_payslips', allowSelfServiceWhenRestricted: true },
    );

    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
      include: { department: { select: { name: true } }, designationRef: { select: { name: true } } },
    });
    if (!employee) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    const isSelf = Boolean(employee.userId && employee.userId === actorId);
    const hasAdminPerm = auth.matchedPermission !== PermissionKey.HRMS_PAYSLIPS_SELF_VIEW;
    if (!hasAdminPerm && !isSelf) {
      throw new ForbiddenException({ code: 'SALARY_STATEMENT_DENIED', message: 'Not authorized to access this salary statement.' });
    }
    await this.access.assertEmployeeInScope(actorId, workspaceId, auth.scope, employee, 'SALARY_STATEMENT_DENIED');

    const payslips = await this.prisma.hrmsPayslip.findMany({
      where: {
        workspaceId,
        employeeId: employee.id,
        ...(isSelf && !hasAdminPerm ? { isPublished: true } : {}),
        ...(fromPeriod ? { periodKey: { gte: fromPeriod } } : {}),
        ...(toPeriod ? { periodKey: { lte: toPeriod } } : {}),
      },
      include: {
        payrollRun: { select: { runNumber: true, runType: true, status: true, reversedByRunId: true } },
      },
      orderBy: [{ periodKey: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });

    const branding = await this.resolveWorkspaceBranding(workspaceId, employee.legalEntityId);
    const curr = payslips[0]?.currency || 'INR';
    const sym = curr === 'INR' ? 'INR ' : currencySymbol(curr);

    const buffer = await this.renderPdfBuffer((doc) => {
      this.drawBrandingHeader(doc, {
        ...branding,
        docTitle: 'SALARY STATEMENT',
        docSubtitle: `${fromPeriod || 'Start'} to ${toPeriod || 'Latest'}`,
      });

      doc.fillColor('#111827').font('Helvetica-Bold').fontSize(10).text(`${employee.fullName} (${employee.employeeCode})`, 42, doc.y);
      doc.fillColor('#4b5563').font('Helvetica').fontSize(8.5).text(
        `${employee.designationRef?.name || employee.designation || 'Employee'} · ${employee.department?.name || 'General'}`,
        42,
        doc.y + 2,
      );
      doc.y += 14;

      // Table header
      const top = doc.y;
      doc.rect(42, top, 511, 20).fill('#18181b');
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5);
      doc.text('Period', 50, top + 6);
      doc.text('Payslip #', 120, top + 6);
      doc.text('Gross Pay', 250, top + 6, { width: 90, align: 'right' });
      doc.text('Deductions', 350, top + 6, { width: 90, align: 'right' });
      doc.text('Net Pay', 450, top + 6, { width: 95, align: 'right' });

      let y = top + 24;
      let sumGross = D(0);
      let sumDed = D(0);
      let sumNet = D(0);
      let activeIssuanceCount = 0;
      doc.font('Helvetica').fontSize(8.5);

      for (const p of payslips) {
        const isReversed =
          p.payrollRun?.status === 'REVERSED' || Boolean(p.payrollRun?.reversedByRunId);
        if (!isReversed) {
          activeIssuanceCount += 1;
          sumGross = sumGross.plus(D(p.grossPay));
          sumDed = sumDed.plus(D(p.totalDeductions));
          sumNet = sumNet.plus(D(p.netPay));
        }
        doc.fillColor(isReversed ? '#6b7280' : '#111827');
        doc.text(p.periodKey, 50, y);
        doc.text(isReversed ? `${p.payslipNumber} (REVERSED)` : p.payslipNumber, 120, y, { width: 128 });
        doc.text(`${sym}${toMoneyString(p.grossPay)}`, 250, y, { width: 90, align: 'right' });
        doc.text(`${sym}${toMoneyString(p.totalDeductions)}`, 350, y, { width: 90, align: 'right' });
        doc.text(`${sym}${toMoneyString(p.netPay)}`, 450, y, { width: 95, align: 'right' });
        y += 18;
      }

      doc.rect(42, y + 2, 511, 22).fillAndStroke('#f3f4f6', '#d1d5db');
      doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9);
      doc.text(`Active Total (${activeIssuanceCount} issuances)`, 50, y + 8);
      doc.text(`${sym}${toMoneyString(sumGross)}`, 250, y + 8, { width: 90, align: 'right' });
      doc.text(`${sym}${toMoneyString(sumDed)}`, 350, y + 8, { width: 90, align: 'right' });
      doc.text(`${sym}${toMoneyString(sumNet)}`, 450, y + 8, { width: 95, align: 'right' });

      this.drawFooter(doc, branding.footerText, `Generated ${new Date().toISOString().slice(0, 10)}`);
    });

    await this.prisma.hrmsPayslipAccessLog.create({
      data: {
        workspaceId,
        employeeId: employee.id,
        actorId,
        action: 'DOWNLOAD_STATEMENT_PDF',
        ipAddress: reqMeta?.ipAddress || null,
        userAgent: reqMeta?.userAgent || null,
      },
    });

    return { filename: `Salary-Statement-${employee.employeeCode}.pdf`, buffer };
  }

  // ============================================================================
  // 3. Branded Compensation / Increment Letter PDF
  // ============================================================================

  async generateCompensationLetterPdf(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    compensationId?: string,
    reqMeta?: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<{ filename: string; buffer: Buffer }> {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_COMPENSATION_VIEW, PermissionKey.HRMS_COMPENSATION_MANAGE, PermissionKey.HRMS_PAYSLIPS_SELF_VIEW],
      { feature: 'hrms_payslips', allowSelfServiceWhenRestricted: true },
    );

    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
      include: { department: { select: { name: true } }, designationRef: { select: { name: true } } },
    });
    if (!employee) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    const isSelf = Boolean(employee.userId && employee.userId === actorId);
    const hasAdminPerm = auth.matchedPermission !== PermissionKey.HRMS_PAYSLIPS_SELF_VIEW;
    if (!hasAdminPerm && !isSelf) {
      throw new ForbiddenException({ code: 'COMPENSATION_LETTER_DENIED', message: 'Not authorized to download this compensation letter.' });
    }
    await this.access.assertEmployeeInScope(actorId, workspaceId, auth.scope, employee, 'COMPENSATION_LETTER_DENIED');

    const comp = compensationId
      ? await this.prisma.hrmsEmployeeCompensation.findFirst({ where: { id: compensationId, workspaceId, employeeId: employee.id } })
      : await this.prisma.hrmsEmployeeCompensation.findFirst({
          where: { workspaceId, employeeId: employee.id, status: 'ACTIVE' },
          orderBy: { version: 'desc' },
        });
    if (!comp) throw new NotFoundException({ code: 'COMPENSATION_NOT_FOUND', message: 'No compensation record found.' });

    const components = this.compensation.openCompensationComponents(workspaceId, employee.id, comp.componentsEncrypted);
    const branding = await this.resolveWorkspaceBranding(workspaceId, employee.legalEntityId);
    const sym = comp.currency === 'INR' ? 'INR ' : currencySymbol(comp.currency);

    const buffer = await this.renderPdfBuffer((doc) => {
      this.drawBrandingHeader(doc, {
        ...branding,
        docTitle: 'COMPENSATION LETTER',
        docSubtitle: `Effective ${comp.effectiveFrom.toISOString().slice(0, 10)}  |  v${comp.version}`,
      });

      doc.fillColor('#111827').font('Helvetica').fontSize(10);
      doc.text(`Date: ${new Date().toISOString().slice(0, 10)}`, 42, doc.y);
      doc.moveDown(0.7);
      doc.font('Helvetica-Bold').text(`To: ${employee.fullName} (${employee.employeeCode})`);
      doc.font('Helvetica').fillColor('#4b5563').text(
        `${employee.designationRef?.name || employee.designation || 'Employee'} · ${employee.department?.name || 'General'}`,
      );
      doc.moveDown(1);

      doc.fillColor('#111827').font('Helvetica').fontSize(9.5).text(
        `We are pleased to confirm your compensation structure with ${branding.companyName}, effective ${comp.effectiveFrom.toISOString().slice(0, 10)}. Your annualized Cost to Company (CTC) is ${sym}${toMoneyString(comp.annualCtc)} (${amountInWords(comp.annualCtc, comp.currency)}), structured on a ${comp.wageType.toLowerCase()} wage basis.`,
        { width: 511, lineGap: 3 },
      );
      doc.moveDown(1);

      const boxY = doc.y;
      doc.rect(42, boxY, 511, 52).fillAndStroke('#f9fafb', '#e5e7eb');
      doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9);
      doc.text(`Annual CTC: ${sym}${toMoneyString(comp.annualCtc)}`, 54, boxY + 10);
      doc.text(`Fixed Annual: ${sym}${toMoneyString(comp.fixedAnnualAmount)}`, 54, boxY + 28);
      doc.text(`Variable Target: ${sym}${toMoneyString(comp.variableAnnualTarget)}`, 300, boxY + 10);
      doc.text(`Monthly Gross: ${sym}${toMoneyString(comp.monthlyGross)}`, 300, boxY + 28);

      doc.y = boxY + 68;

      const tTop = doc.y;
      doc.rect(42, tTop, 511, 20).fill('#18181b');
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5);
      doc.text('Component', 50, tTop + 6);
      doc.text('Category', 230, tTop + 6);
      doc.text('Calculation', 340, tTop + 6);
      doc.text('Value / Rate', 445, tTop + 6, { width: 100, align: 'right' });

      let y = tTop + 24;
      doc.font('Helvetica').fontSize(8.5);
      for (const c of components) {
        doc.fillColor('#111827');
        doc.text(`${c.name} (${c.code})`, 50, y, { width: 175 });
        doc.text(c.componentType, 230, y, { width: 105 });
        doc.text(c.calcMethod, 340, y, { width: 100 });
        doc.text(c.formulaExpression ? 'Formula' : String(c.value), 445, y, { width: 100, align: 'right' });
        y += 18;
      }

      if (comp.revisionReason) {
        doc.y = y + 14;
        doc.fillColor('#4b5563').font('Helvetica').fontSize(8.5).text(`Revision Note: ${comp.revisionReason}`, 42, doc.y);
      }

      this.drawFooter(doc, branding.footerText, `Confidential · ${employee.employeeCode} · v${comp.version}`);
    });

    await Promise.all([
      this.prisma.hrmsPayslipAccessLog.create({
        data: {
          workspaceId,
          employeeId: employee.id,
          actorId,
          action: 'DOWNLOAD_COMPENSATION_LETTER_PDF',
          ipAddress: reqMeta?.ipAddress || null,
          userAgent: reqMeta?.userAgent || null,
        },
      }),
      this.audit.log({
        workspaceId,
        actorId,
        employeeId: employee.id,
        category: 'COMPENSATION',
        action: 'COMPENSATION_LETTER_PDF_DOWNLOADED',
        resourceType: 'HrmsEmployeeCompensation',
        resourceId: comp.id,
        summary: `Downloaded compensation letter PDF v${comp.version} for ${employee.employeeCode}`,
        ipAddress: reqMeta?.ipAddress || null,
        userAgent: reqMeta?.userAgent || null,
      }),
    ]);

    return { filename: `Compensation-Letter-${employee.employeeCode}-v${comp.version}.pdf`, buffer };
  }
}
