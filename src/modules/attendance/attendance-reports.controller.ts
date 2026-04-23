import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '@/common/decorators/roles.decorator';
import { RolesGuard } from '@/common/guards/roles.guard';
import { ZodValidationPipe } from '@/common/pipes/zod-validation.pipe';
import { AttendanceReportsService } from './attendance-reports.service';
import {
  AttendanceReportQueryDto,
  AttendanceReportQuerySchema,
} from './dto/check-ins.dto';

@ApiTags('attendance')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('attendance')
export class AttendanceReportsController {
  constructor(private readonly reports: AttendanceReportsService) {}

  @Get('reports')
  @Roles(UserRole.ADMIN, UserRole.STAFF, UserRole.COACH)
  report(
    @Query(new ZodValidationPipe(AttendanceReportQuerySchema)) query: AttendanceReportQueryDto,
  ) {
    return this.reports.report(query);
  }
}
