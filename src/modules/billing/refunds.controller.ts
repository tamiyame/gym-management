import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser, RequestUser } from '@/common/decorators/current-user.decorator';
import { Roles } from '@/common/decorators/roles.decorator';
import { RolesGuard } from '@/common/guards/roles.guard';
import { ZodValidationPipe } from '@/common/pipes/zod-validation.pipe';
import {
  RefundRequestDto,
  RefundRequestSchema,
  RejectRefundDto,
  RejectRefundSchema,
} from './dto/refunds.dto';
import { RefundsService } from './refunds.service';

@ApiTags('refunds')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('refunds')
export class RefundsController {
  constructor(private readonly refunds: RefundsService) {}

  @Post()
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.MEMBER)
  request(
    @Body(new ZodValidationPipe(RefundRequestSchema)) dto: RefundRequestDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.refunds.request(dto, user?.sub ?? null);
  }

  @Post(':id/approve')
  @Roles(UserRole.ADMIN)
  approve(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.refunds.approve(id, user?.sub ?? null);
  }

  @Post(':id/reject')
  @Roles(UserRole.ADMIN)
  reject(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(RejectRefundSchema)) dto: RejectRefundDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.refunds.reject(id, dto.reason, user?.sub ?? null);
  }

  @Get(':id')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.refunds.findOne(id);
  }

  @Get()
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  listByPayment(@Query('paymentId', new ParseUUIDPipe()) paymentId: string) {
    return this.refunds.listByPayment(paymentId);
  }
}
