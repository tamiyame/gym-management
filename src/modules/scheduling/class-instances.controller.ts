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
import { Public } from '@/common/decorators/public.decorator';
import { Roles } from '@/common/decorators/roles.decorator';
import { RolesGuard } from '@/common/guards/roles.guard';
import { ZodValidationPipe } from '@/common/pipes/zod-validation.pipe';
import { ClassInstancesService } from './class-instances.service';
import {
  AvailabilityQueryDto,
  AvailabilityQuerySchema,
  CreateClassInstanceDto,
  CreateClassInstanceSchema,
  ListClassInstancesQueryDto,
  ListClassInstancesQuerySchema,
  UpdateClassInstanceDto,
  UpdateClassInstanceSchema,
} from './dto/class-instances.dto';

@ApiTags('class-instances')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller()
export class ClassInstancesController {
  constructor(private readonly instances: ClassInstancesService) {}

  @Post('classes/instances')
  @Roles(UserRole.ADMIN, UserRole.COACH)
  create(
    @Body(new ZodValidationPipe(CreateClassInstanceSchema)) dto: CreateClassInstanceDto,
  ) {
    return this.instances.create(dto);
  }

  @Public()
  @Get('classes/instances')
  findAll(
    @Query(new ZodValidationPipe(ListClassInstancesQuerySchema)) query: ListClassInstancesQueryDto,
  ) {
    return this.instances.findAll(query);
  }

  @Public()
  @Get('classes/instances/:id')
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.instances.findOne(id);
  }

  @Patch('classes/instances/:id')
  @Roles(UserRole.ADMIN, UserRole.COACH)
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(UpdateClassInstanceSchema)) dto: UpdateClassInstanceDto,
  ) {
    if (dto.status === 'CANCELLED') {
      return this.instances.cancelInstance(id, dto.cancelReason);
    }
    return this.instances.update(id, dto);
  }

  @Get('coaches/:id/availability')
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.COACH, UserRole.MEMBER)
  availability(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query(new ZodValidationPipe(AvailabilityQuerySchema)) query: AvailabilityQueryDto,
  ) {
    return this.instances.coachAvailability(id, query);
  }
}
