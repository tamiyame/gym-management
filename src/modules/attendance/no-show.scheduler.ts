import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { BookingStatus, PlanType } from '@prisma/client';
import { addMinutes } from 'date-fns';
import { AppEvent } from '@/events/events.types';
import { PrismaService } from '@/prisma/prisma.service';

@Injectable()
export class NoShowScheduler {
  private readonly logger = new Logger(NoShowScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
  ) {}

  @Cron('*/30 * * * *', { timeZone: 'Asia/Taipei' })
  async markNoShows() {
    const cutoff = addMinutes(new Date(), -30);
    const noShows = await this.prisma.booking.findMany({
      where: {
        status: BookingStatus.CONFIRMED,
        classInstance: { endTime: { lt: cutoff } },
        checkIn: null,
      },
      include: {
        classInstance: true,
        membership: { include: { plan: true } },
      },
    });
    if (noShows.length === 0) return 0;

    for (const b of noShows) {
      await this.prisma.$transaction(async (tx) => {
        await tx.booking.update({
          where: { id: b.id },
          data: { status: BookingStatus.NO_SHOW },
        });
        if (
          b.membership &&
          !b.sessionDeducted &&
          b.membership.plan.type !== PlanType.TIME_BASED &&
          b.membership.remainingSessions !== null
        ) {
          await tx.membership.update({
            where: { id: b.membership.id },
            data: { remainingSessions: { decrement: 1 } },
          });
          await tx.booking.update({
            where: { id: b.id },
            data: { sessionDeducted: true },
          });
        }
      });
      this.events.emit(AppEvent.BookingNoShow, {
        bookingId: b.id,
        memberId: b.memberId,
        classInstanceId: b.classInstanceId,
      });
    }
    this.logger.log(`Marked ${noShows.length} bookings as NO_SHOW`);
    return noShows.length;
  }
}
