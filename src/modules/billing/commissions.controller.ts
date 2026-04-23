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
import { CommissionsService } from './commissions.service';
import {
  CreateCommissionRuleDto,
  CreateCommissionRuleSchema,
  ListCommissionsQueryDto,
  ListCommissionsQuerySchema,
} from './dto/commissions.dto';

@ApiTags('commissions')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('commissions')
export class CommissionsController {
  constructor(private readonly commissions: CommissionsService) {}

  @Get()
  @Roles(UserRole.ADMIN, UserRole.COACH)
  list(@Query(new ZodValidationPipe(ListCommissionsQuerySchema)) query: ListCommissionsQueryDto) {
    return this.commissions.list(query);
  }

  @Post('rules')
  @Roles(UserRole.ADMIN)
  createRule(
    @Body(new ZodValidationPipe(CreateCommissionRuleSchema)) dto: CreateCommissionRuleDto,
  ) {
    return this.commissions.createRule(dto);
  }

  @Post(':id/pay')
  @Roles(UserRole.ADMIN)
  pay(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.commissions.markPaid(id, user?.sub ?? null);
  }
}
