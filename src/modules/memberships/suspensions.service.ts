import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  BookingStatus,
  MembershipStatus,
  SubscriptionStatus,
} from '@prisma/client';
import { Queue } from 'bullmq';
import { addDays, isSameDay, startOfDay } from 'date-fns';
import { AppEvent, MembershipSuspendedEvent } from '@/events/events.types';
import { PrismaService } from '@/prisma/prisma.service';
import { SuspendMembershipDto } from './dto/memberships.dto';

export const MEMBERSHIP_QUEUE = 'membership';

@Injectable()
export class SuspensionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
    @InjectQueue(MEMBERSHIP_QUEUE) private readonly queue: Queue,
  ) {}

  async suspend(membershipId: string, dto: SuspendMembershipDto, userId: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const m = await tx.membership.findUnique({
        where: { id: membershipId },
        include: { plan: true, suspensions: true },
      });
      if (!m) throw new NotFoundException('Membership not found');
      if (m.status !== MembershipStatus.ACTIVE) {
        throw new BadRequestException('Only ACTIVE membership can be suspended');
      }

      const startDate = new Date(dto.startDate);
      const endDate = dto.endDate ? new Date(dto.endDate) : null;
      const now = new Date();

      if (startDate < startOfDay(now)) {
        throw new BadRequestException('Cannot suspend retroactively');
      }
      if (endDate && endDate <= startDate) {
        throw new BadRequestException('endDate must be after startDate');
      }
      if (dto.reason === 'INJURY' && !dto.medicalCertUrl) {
        throw new BadRequestException('Medical certificate required for injury');
      }

      const year = now.getFullYear();
      const usedDays = m.suspensions
        .filter((s) => s.startDate.getFullYear() === year)
        .reduce(
          (sum, s) =>
            sum + (s.daysExtended ?? daysBetween(s.startDate, s.endDate ?? now)),
          0,
        );
      const requestDays = endDate ? daysBetween(startDate, endDate) : 0;
      if (usedDays + requestDays > m.plan.maxSuspendDaysYearly) {
        throw new BadRequestException(
          `Exceeds yearly suspend quota (${m.plan.maxSuspendDaysYearly} days). Used: ${usedDays}, requested: ${requestDays}`,
        );
      }

      const suspension = await tx.membershipSuspension.create({
        data: {
          membershipId,
          startDate,
          endDate,
          reason: dto.reason,
          reasonDetail: dto.reasonDetail,
          daysExtended: endDate ? requestDays : null,
          medicalCertUrl: dto.medicalCertUrl,
          approvedById: userId,
        },
      });

      const startsToday = isSameDay(startDate, now);
      const newEnd = endDate ? addDays(m.endDate, requestDays) : m.endDate;

      await tx.membership.update({
        where: { id: membershipId },
        data: {
          status: startsToday ? MembershipStatus.SUSPENDED : MembershipStatus.ACTIVE,
          endDate: newEnd,
        },
      });

      if (startsToday) {
        const until = endDate ?? new Date('2999-12-31');
        await tx.booking.updateMany({
          where: {
            memberId: m.memberId,
            status: { in: [BookingStatus.CONFIRMED, BookingStatus.WAITLIST] },
            classInstance: { startTime: { gte: startDate, lte: until } },
          },
          data: {
            status: BookingStatus.CANCELLED,
            cancelReason: 'MEMBERSHIP_SUSPENDED',
            cancelledAt: now,
          },
        });
      }

      await tx.subscription.updateMany({
        where: { membershipId, status: SubscriptionStatus.ACTIVE },
        data: { status: SubscriptionStatus.PAUSED },
      });

      if (endDate) {
        const delay = Math.max(endDate.getTime() - Date.now(), 0);
        await this.queue.add(
          'auto-resume',
          { suspensionId: suspension.id, membershipId },
          { delay, attempts: 3, removeOnComplete: true, removeOnFail: false },
        );
      }

      const payload: MembershipSuspendedEvent = {
        membershipId,
        memberId: m.memberId,
        startDate,
        endDate,
        reason: dto.reason,
      };
      this.events.emit(AppEvent.MembershipSuspended, payload);

      return suspension;
    });
  }

  async resume(membershipId: string) {
    return this.prisma.$transaction(async (tx) => {
      const m = await tx.membership.findUnique({
        where: { id: membershipId },
        include: { suspensions: true },
      });
      if (!m) throw new NotFoundException('Membership not found');
      if (m.status !== MembershipStatus.SUSPENDED) {
        throw new BadRequestException('Not in SUSPENDED state');
      }

      const openSuspension = m.suspensions.find(
        (s) => s.endDate === null && s.startDate <= new Date(),
      );
      if (!openSuspension) {
        throw new BadRequestException('No open suspension to resume');
      }

      const resumeDate = new Date();
      const daysExtended = daysBetween(openSuspension.startDate, resumeDate);

      await tx.membershipSuspension.update({
        where: { id: openSuspension.id },
        data: { endDate: resumeDate, daysExtended },
      });

      const totalExtended = m.suspensions
        .filter((s) => s.id !== openSuspension.id)
        .reduce(
          (sum, s) => sum + (s.daysExtended ?? 0),
          0,
        ) + daysExtended;

      const newEnd = addDays(m.originalEndDate, totalExtended);

      await tx.membership.update({
        where: { id: membershipId },
        data: { status: MembershipStatus.ACTIVE, endDate: newEnd },
      });

      await tx.subscription.updateMany({
        where: { membershipId, status: SubscriptionStatus.PAUSED },
        data: { status: SubscriptionStatus.ACTIVE },
      });

      this.events.emit(AppEvent.MembershipResumed, { membershipId });
      return { membershipId, endDate: newEnd, daysExtended };
    });
  }

  async autoResume(membershipId: string) {
    const m = await this.prisma.membership.findUnique({
      where: { id: membershipId },
    });
    if (!m || m.status !== MembershipStatus.SUSPENDED) return;

    await this.prisma.$transaction([
      this.prisma.membership.update({
        where: { id: membershipId },
        data: { status: MembershipStatus.ACTIVE },
      }),
      this.prisma.subscription.updateMany({
        where: { membershipId, status: SubscriptionStatus.PAUSED },
        data: { status: SubscriptionStatus.ACTIVE },
      }),
    ]);
    this.events.emit(AppEvent.MembershipResumed, { membershipId });
  }
}

export function daysBetween(a: Date, b: Date): number {
  const diff = b.getTime() - a.getTime();
  if (diff <= 0) return 0;
  return Math.ceil(diff / 86_400_000);
}
