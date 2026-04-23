import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { AttendanceReportQueryDto } from './dto/check-ins.dto';

export interface MemberStat {
  memberId: string;
  memberName: string;
  memberNo: string;
  scheduled: number;
  attended: number;
  noShow: number;
  cancelled: number;
  attendanceRate: number;
}

@Injectable()
export class AttendanceReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async report(query: AttendanceReportQueryDto) {
    const from = new Date(query.from);
    const to = new Date(query.to);

    const where: Prisma.BookingWhereInput = {
      classInstance: {
        startTime: { gte: from, lte: to },
        ...(query.coachId && { coachId: query.coachId }),
      },
      ...(query.memberId && { memberId: query.memberId }),
    };

    const bookings = await this.prisma.booking.findMany({
      where,
      select: {
        memberId: true,
        status: true,
        member: { select: { name: true, memberNo: true } },
      },
    });

    const totals = new Map<string, MemberStat>();
    for (const b of bookings) {
      const stat = totals.get(b.memberId) ?? {
        memberId: b.memberId,
        memberName: b.member.name,
        memberNo: b.member.memberNo,
        scheduled: 0,
        attended: 0,
        noShow: 0,
        cancelled: 0,
        attendanceRate: 0,
      };
      if (b.status !== 'WAITLIST') stat.scheduled++;
      if (b.status === 'ATTENDED') stat.attended++;
      if (b.status === 'NO_SHOW') stat.noShow++;
      if (b.status === 'CANCELLED') stat.cancelled++;
      totals.set(b.memberId, stat);
    }

    const result = Array.from(totals.values()).map((s) => {
      const denominator = s.attended + s.noShow;
      s.attendanceRate = denominator > 0 ? s.attended / denominator : 0;
      return s;
    });

    return {
      from,
      to,
      totalBookings: bookings.length,
      members: result.sort((a, b) => b.attendanceRate - a.attendanceRate),
    };
  }
}
