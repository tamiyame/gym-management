import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser, RequestUser } from '@/common/decorators/current-user.decorator';
import { Roles } from '@/common/decorators/roles.decorator';
import { RolesGuard } from '@/common/guards/roles.guard';
import { ZodValidationPipe } from '@/common/pipes/zod-validation.pipe';
import { CheckInsService } from './check-ins.service';
import {
  ManualCheckInDto,
  ManualCheckInSchema,
  ScanQrDto,
  ScanQrSchema,
} from './dto/check-ins.dto';

@ApiTags('check-ins')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('check-ins')
export class CheckInsController {
  constructor(private readonly checkIns: CheckInsService) {}

  @Post('qr-token')
  @Roles(UserRole.MEMBER, UserRole.ADMIN, UserRole.STAFF)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '產生 15 秒 TTL 的 QR token（會員自取）' })
  async qrToken(@CurrentUser() user: RequestUser) {
    return this.checkIns.generateQrForUser(user.sub);
  }

  @Post('scan')
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.COACH)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '場端掃描 QR（原子性 GETDEL 防重放）' })
  scan(@Body(new ZodValidationPipe(ScanQrSchema)) dto: ScanQrDto) {
    return this.checkIns.scanQr(dto.token, dto.deviceId, dto.location);
  }

  @Post('manual')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '手動簽到 / NFC 卡' })
  manual(@Body(new ZodValidationPipe(ManualCheckInSchema)) dto: ManualCheckInDto) {
    return this.checkIns.manualCheckIn(dto.memberId, dto.method, dto.deviceId, dto.location);
  }

  @Post(':id/check-out')
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.MEMBER)
  @HttpCode(HttpStatus.OK)
  checkOut(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.checkIns.checkOut(id);
  }
}
