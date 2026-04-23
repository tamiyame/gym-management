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
  UsePipes,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '@/common/decorators/roles.decorator';
import { RolesGuard } from '@/common/guards/roles.guard';
import { ZodValidationPipe } from '@/common/pipes/zod-validation.pipe';
import {
  CreateMemberDto,
  CreateMemberSchema,
  ListMembersQueryDto,
  ListMembersQuerySchema,
  UpdateHealthProfileDto,
  UpdateHealthProfileSchema,
  UpdateMemberDto,
  UpdateMemberSchema,
  UpdateStatusDto,
  UpdateStatusSchema,
} from './dto/members.dto';
import { MembersService } from './members.service';

@ApiTags('members')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('members')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Post()
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  @ApiOperation({ summary: 'Create a new member' })
  @UsePipes(new ZodValidationPipe(CreateMemberSchema))
  create(@Body() dto: CreateMemberDto) {
    return this.members.create(dto);
  }

  @Get()
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.COACH)
  @ApiOperation({ summary: 'List members (paginated, searchable)' })
  findAll(
    @Query(new ZodValidationPipe(ListMembersQuerySchema)) query: ListMembersQueryDto,
  ) {
    return this.members.findAll(query);
  }

  @Get(':id')
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.COACH)
  @ApiOperation({ summary: 'Get one member' })
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.members.findOne(id);
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  @ApiOperation({ summary: 'Update a member' })
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(UpdateMemberSchema)) dto: UpdateMemberDto,
  ) {
    return this.members.update(id, dto);
  }

  @Patch(':id/status')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Update member status' })
  updateStatus(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(UpdateStatusSchema)) dto: UpdateStatusDto,
  ) {
    return this.members.updateStatus(id, dto.status);
  }

  @Post(':id/health-profile')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  @ApiOperation({ summary: 'Update member health profile' })
  updateHealthProfile(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(UpdateHealthProfileSchema)) dto: UpdateHealthProfileDto,
  ) {
    return this.members.updateHealthProfile(id, dto);
  }
}
