import {
  Body,
  Controller,
  Get,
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
import { CheckoutDto, CheckoutSchema, MarkSucceededDto, MarkSucceededSchema } from './dto/payments.dto';
import { PaymentsService } from './payments.service';

@ApiTags('payments')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('checkout')
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.MEMBER)
  @ApiOperation({ summary: 'Create a PENDING payment (Phase 5 will return ECPay form)' })
  checkout(
    @Body(new ZodValidationPipe(CheckoutSchema)) dto: CheckoutDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.payments.checkout(dto, user?.sub ?? null);
  }

  @Get(':id')
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.MEMBER)
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.payments.findOne(id);
  }

  @Get(':id/ecpay-form')
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.MEMBER)
  @ApiOperation({
    summary: 'Get ECPay hidden-form fields (client auto-posts to action URL)',
  })
  ecpayForm(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.payments.buildEcpayForm(id);
  }

  @Post(':id/mark-succeeded')
  @Roles(UserRole.ADMIN)
  @ApiOperation({
    summary:
      'Manually mark payment as SUCCESS (dev/testing only; Phase 5 replaces with ECPay webhook)',
  })
  markSucceeded(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(MarkSucceededSchema)) dto: MarkSucceededDto,
  ) {
    return this.payments.markSucceeded(id, dto);
  }
}
