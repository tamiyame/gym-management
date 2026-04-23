import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '@/common/decorators/roles.decorator';
import { RolesGuard } from '@/common/guards/roles.guard';
import { ZodValidationPipe } from '@/common/pipes/zod-validation.pipe';
import {
  CreateSubscriptionDto,
  CreateSubscriptionSchema,
  UpdateSubscriptionStatusDto,
  UpdateSubscriptionStatusSchema,
} from './dto/subscriptions.dto';
import { SubscriptionsService } from './subscriptions.service';

@ApiTags('subscriptions')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('subscriptions')
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Post()
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  create(
    @Body(new ZodValidationPipe(CreateSubscriptionSchema)) dto: CreateSubscriptionDto,
  ) {
    return this.subscriptions.create(dto);
  }

  @Get(':id')
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.MEMBER)
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.subscriptions.findOne(id);
  }

  @Get()
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.MEMBER)
  listByMember(@Query('memberId', new ParseUUIDPipe()) memberId: string) {
    return this.subscriptions.listByMember(memberId);
  }

  @Patch(':id/status')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  updateStatus(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(UpdateSubscriptionStatusSchema)) dto: UpdateSubscriptionStatusDto,
  ) {
    switch (dto.status) {
      case 'PAUSED':
        return this.subscriptions.pause(id);
      case 'ACTIVE':
        return this.subscriptions.resume(id);
      case 'CANCELLED':
        return this.subscriptions.cancel(id);
    }
  }
}
