import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '@/common/decorators/roles.decorator';
import { RolesGuard } from '@/common/guards/roles.guard';
import { ZodValidationPipe } from '@/common/pipes/zod-validation.pipe';
import { BookingsService } from './bookings.service';
import {
  CancelBookingDto,
  CancelBookingSchema,
  CreateBookingDto,
  CreateBookingSchema,
  RescheduleBookingDto,
  RescheduleBookingSchema,
} from './dto/bookings.dto';

@ApiTags('bookings')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post()
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.MEMBER)
  create(@Body(new ZodValidationPipe(CreateBookingSchema)) dto: CreateBookingDto) {
    return this.bookings.create(dto);
  }

  @Get()
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.COACH)
  listByMember(@Query('memberId', new ParseUUIDPipe()) memberId: string) {
    return this.bookings.listByMember(memberId);
  }

  @Get(':id')
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.COACH, UserRole.MEMBER)
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.bookings.findOne(id);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.MEMBER)
  cancel(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(CancelBookingSchema)) dto: CancelBookingDto,
  ) {
    return this.bookings.cancel(id, dto.reason);
  }

  @Post(':id/reschedule')
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.MEMBER)
  reschedule(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(RescheduleBookingSchema)) dto: RescheduleBookingDto,
  ) {
    return this.bookings.reschedule(id, dto);
  }
}
