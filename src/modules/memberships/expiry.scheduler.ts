import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { MembershipStatus } from '@prisma/client';
import { addDays, endOfDay, startOfDay } from 'date-fns';
import { AppEvent } from '@/events/events.types';
import { PrismaService } from '@/prisma/prisma.service';

@Injectable()
export class ExpiryScheduler {
  private readonly logger = new Logger(ExpiryScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
  ) {}

  @Cron('0 9 * * *', { timeZone: 'Asia/Taipei' })
  async sendExpiryReminders() {
    const thresholds = [7, 3, 1];
    for (const days of thresholds) {
      const target = addDays(new Date(), days);
      const memberships = await this.prisma.membership.findMany({
        where: {
          status: MembershipStatus.ACTIVE,
          endDate: { gte: startOfDay(target), lte: endOfDay(target) },
        },
        include: { member: true, plan: true },
      });

      for (const m of memberships) {
        this.events.emit(AppEvent.MembershipExpiringSoon, {
          membershipId: m.id,
          memberId: m.memberId,
          daysLeft: days,
        });
      }
      this.logger.log(`Expiry reminders queued for ${days}-day threshold: ${memberships.length}`);
    }
  }

  @Cron('5 0 * * *', { timeZone: 'Asia/Taipei' })
  async markExpired() {
    const result = await this.prisma.membership.updateMany({
      where: { status: MembershipStatus.ACTIVE, endDate: { lt: new Date() } },
      data: { status: MembershipStatus.EXPIRED },
    });
    if (result.count > 0) {
      this.logger.log(`Marked ${result.count} memberships as EXPIRED`);
    }
  }
}
