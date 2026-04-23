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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser, RequestUser } from '@/common/decorators/current-user.decorator';
import { Roles } from '@/common/decorators/roles.decorator';
import { RolesGuard } from '@/common/guards/roles.guard';
import { ZodValidationPipe } from '@/common/pipes/zod-validation.pipe';
import {
  CreateMembershipDto,
  CreateMembershipSchema,
  ExpiringQueryDto,
  ExpiringQuerySchema,
  RenewMembershipDto,
  RenewMembershipSchema,
  SuspendMembershipDto,
  SuspendMembershipSchema,
  UpdateAutoRenewDto,
  UpdateAutoRenewSchema,
} from './dto/memberships.dto';
import { MembershipsService } from './memberships.service';
import { SuspensionsService } from './suspensions.service';

@ApiTags('memberships')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller()
export class MembershipsController {
  constructor(
    private readonly memberships: MembershipsService,
    private readonly suspensions: SuspensionsService,
  ) {}

  @Post('memberships')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  @ApiOperation({ summary: 'Open a new membership (enroll)' })
  create(@Body(new ZodValidationPipe(CreateMembershipSchema)) dto: CreateMembershipDto) {
    return this.memberships.create(dto);
  }

  @Get('memberships/expiring')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  expiring(@Query(new ZodValidationPipe(ExpiringQuerySchema)) query: ExpiringQueryDto) {
    return this.memberships.expiring(query);
  }

  @Get('memberships/:id')
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.COACH)
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.memberships.findOne(id);
  }

  @Get('members/:memberId/memberships')
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.COACH)
  listByMember(@Param('memberId', new ParseUUIDPipe()) memberId: string) {
    return this.memberships.listByMember(memberId);
  }

  @Post('memberships/:id/suspend')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  @ApiOperation({ summary: 'Suspend membership (extends end date)' })
  suspend(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(SuspendMembershipSchema)) dto: SuspendMembershipDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.suspensions.suspend(id, dto, user?.sub ?? null);
  }

  @Post('memberships/:id/resume')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  @ApiOperation({ summary: 'Resume a suspended membership' })
  resume(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.suspensions.resume(id);
  }

  @Post('memberships/:id/renew')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  @ApiOperation({ summary: 'Renew membership (creates a new record)' })
  renew(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(RenewMembershipSchema)) dto: RenewMembershipDto,
  ) {
    return this.memberships.renew(id, dto);
  }

  @Patch('memberships/:id/auto-renew')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  setAutoRenew(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(UpdateAutoRenewSchema)) dto: UpdateAutoRenewDto,
  ) {
    return this.memberships.setAutoRenew(id, dto.autoRenew);
  }
}
