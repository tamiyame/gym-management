import { BadRequestException, Injectable } from '@nestjs/common';
import { BookingStatus, MembershipStatus, Prisma } from '@prisma/client';
import {
  BookingContext,
  BookingStrategy,
  CancelContext,
  CancelResult,
} from './booking-strategy.interface';

@Injectable()
export class SmallGroupStrategy implements BookingStrategy {
  async validate(ctx: BookingContext) {
    const { classInstance, membership, now } = ctx;

    if (membership.status !== MembershipStatus.ACTIVE) {
      throw new BadRequestException('Membership not active');
    }
    if (!membership.plan.allowedClassTypes.includes(classInstance.classType)) {
      throw new BadRequestException('Plan does not cover this class type');
    }
    if (membership.remainingSessions !== null && membership.remainingSessions <= 0) {
      throw new BadRequestException('No remaining sessions');
    }
    if (classInstance.endTime < now) {
      throw new BadRequestException('Class already ended');
    }
    if (membership.plan.minAdvanceHours) {
      const hoursUntil =
        (classInstance.startTime.getTime() - now.getTime()) / 3_600_000;
      if (hoursUntil < membership.plan.minAdvanceHours) {
        throw new BadRequestException(
          `Must book ${membership.plan.minAdvanceHours}h in advance`,
        );
      }
    }
  }

  async book(ctx: BookingContext, tx: Prisma.TransactionClient) {
    const { classInstance, member, membership } = ctx;

    await tx.$queryRaw`
      SELECT 1 FROM class_instances WHERE id = ${classInstance.id}::uuid FOR UPDATE
    `;
    const current = await tx.classInstance.findUniqueOrThrow({
      where: { id: classInstance.id },
    });

    const isFull = current.bookedCount >= current.capacity;
    const status = isFull ? BookingStatus.WAITLIST : BookingStatus.CONFIRMED;
    const waitlistPosition = isFull ? current.waitlistCount + 1 : null;

    const booking = await tx.booking.create({
      data: {
        memberId: member.id,
        classInstanceId: classInstance.id,
        membershipId: membership.id,
        status,
        waitlistPosition,
      },
    });

    if (isFull) {
      await tx.classInstance.update({
        where: { id: classInstance.id },
        data: { waitlistCount: { increment: 1 } },
      });
      return booking;
    }

    await tx.classInstance.update({
      where: { id: classInstance.id },
      data: { bookedCount: { increment: 1 } },
    });

    if (membership.plan.type !== 'TIME_BASED' && membership.remainingSessions !== null) {
      await tx.membership.update({
        where: { id: membership.id },
        data: { remainingSessions: { decrement: 1 } },
      });
      await tx.booking.update({
        where: { id: booking.id },
        data: { sessionDeducted: true },
      });
      booking.sessionDeducted = true;
    }
    return booking;
  }

  async cancel(ctx: CancelContext, tx: Prisma.TransactionClient): Promise<CancelResult> {
    const { booking, membership, now } = ctx;
    const hoursBefore =
      (booking.classInstance.startTime.getTime() - now.getTime()) / 3_600_000;
    const deadline = membership.plan.cancelDeadlineHours;
    const isLate = hoursBefore < deadline;
    const wasConfirmed = booking.status === BookingStatus.CONFIRMED;
    const wasWaitlist = booking.status === BookingStatus.WAITLIST;

    await tx.booking.update({
      where: { id: booking.id },
      data: { status: BookingStatus.CANCELLED, cancelledAt: now },
    });

    if (wasConfirmed) {
      await tx.classInstance.update({
        where: { id: booking.classInstanceId },
        data: { bookedCount: { decrement: 1 } },
      });
    } else if (wasWaitlist) {
      await tx.classInstance.update({
        where: { id: booking.classInstanceId },
        data: { waitlistCount: { decrement: 1 } },
      });
    }

    let deductSession = false;
    if (wasConfirmed && booking.sessionDeducted && !isLate) {
      await tx.membership.update({
        where: { id: membership.id },
        data: { remainingSessions: { increment: 1 } },
      });
    } else if (wasConfirmed && !booking.sessionDeducted && isLate) {
      deductSession = true;
      await tx.membership.update({
        where: { id: membership.id },
        data: { remainingSessions: { decrement: 1 } },
      });
    }

    return {
      deductSession,
      refundPayment: false,
      promoteWaitlist: wasConfirmed,
    };
  }
}
