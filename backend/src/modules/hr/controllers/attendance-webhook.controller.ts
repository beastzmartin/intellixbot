import { Body, Controller, Headers, HttpCode, HttpStatus, Param, Post, Req, UseInterceptors } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { DecimalNumberInterceptor } from '../../../common/interceptors/decimal-number.interceptor';
import { IngestDeviceWebhookDto } from '../dto/hr.dto';
import { AttendanceService } from '../services/attendance.service';

/**
 * Signed external device / biometric push webhook endpoint.
 * Authentication is strictly enforced per-adapter via HMAC-SHA256 signature (`x-attendance-signature`)
 * or timing-safe shared secret (`x-attendance-secret`) stored sealed inside `AttendanceDeviceAdapter`.
 */
@ApiTags('Attendance Device Webhooks')
@Controller('webhooks/attendance')
@UseInterceptors(DecimalNumberInterceptor)
export class AttendanceWebhookController {
  constructor(private readonly attendanceService: AttendanceService) {}

  @Post(':workspaceId/:adapterId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ingest signed biometric or access-control attendance punches' })
  async ingest(
    @Param('workspaceId') workspaceId: string,
    @Param('adapterId') adapterId: string,
    @Headers('x-attendance-secret') secretHeader: string | undefined,
    @Headers('x-attendance-signature') signatureHeader: string | undefined,
    @Req() req: any,
    @Body() dto: IngestDeviceWebhookDto,
  ) {
    const rawBody =
      typeof req?.rawBody === 'string'
        ? req.rawBody
        : Buffer.isBuffer(req?.rawBody)
          ? req.rawBody.toString('utf8')
          : JSON.stringify(req?.body ?? dto ?? {});
    return this.attendanceService.ingestBiometricWebhook(workspaceId, adapterId, dto, {
      secretHeader,
      signatureHeader,
      rawBody,
    });
  }
}
