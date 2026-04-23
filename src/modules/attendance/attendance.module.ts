import { Module } from '@nestjs/common';
import { AttendanceReportsController } from './attendance-reports.controller';
import { AttendanceReportsService } from './attendance-reports.service';
import { CheckInsController } from './check-ins.controller';
import { CheckInsService } from './check-ins.service';
import { NoShowScheduler } from './no-show.scheduler';
import { QrTokenService } from './qr-token.service';

@Module({
  controllers: [CheckInsController, AttendanceReportsController],
  providers: [QrTokenService, CheckInsService, NoShowScheduler, AttendanceReportsService],
  exports: [CheckInsService, QrTokenService],
})
export class AttendanceModule {}
