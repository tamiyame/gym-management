import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { BookingStatus, MembershipStatus, Prisma } from '@prisma/client';
import {
  BookingContext,
  BookingStrategy,
  CancelContext,
  CancelResult,
} from './booking-strategy.interface';

@Injectable()
export class OneOnOneStrategy implements BookingStrategy {
  async validate(ctx: BookingContext) {
    const { membership, classInstance, now } = ctx;
    if (membership.status !== MembershipStatus.ACTIVE) {
      throw new BadRequestException('Membership not active');
    }
    if (membership.plan.type !== 'PT_PACKAGE') {
      throw new BadRequestException('PT package required');
    }
    if ((membership.remainingSessions ?? 0) <= 0) {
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

    if (current.bookedCount >= current.capacity) {
      throw new ConflictException('Slot already taken');
    }

    const booking = await tx.booking.create({
      data: {
        memberId: member.id,
        classInstanceId: classInstance.id,
        membershipId: membership.id,
        status: BookingStatus.CONFIRMED,
        sessionDeducted: true,
      },
    });

    await tx.classInstance.update({
      where: { id: classInstance.id },
      data: { bookedCount: { increment: 1 } },
    });
    await tx.membership.update({
      where: { id: membership.id },
      data: { remainingSessions: { decrement: 1 } },
    });

    return booking;
  }

  async cancel(ctx: CancelContext, tx: Prisma.TransactionClient): Promise<CancelResult> {
    const { booking, membership, now } = ctx;
    const hoursBefore =
      (booking.classInstance.startTime.getTime() - now.getTime()) / 3_600_000;
    const isLate = hoursBefore < membership.plan.cancelDeadlineHours;

    await tx.booking.update({
      where: { id: booking.id },
      data: { status: BookingStatus.CANCELLED, cancelledAt: now },
    });
    await tx.classInstance.update({
      where: { id: booking.classInstanceId },
      data: { bookedCount: { decrement: 1 } },
    });

    if (!isLate && booking.sessionDeducted) {
      await tx.membership.update({
        where: { id: membership.id },
        data: { remainingSessions: { increment: 1 } },
      });
    }

    return { deductSession: isLate, refundPayment: false, promoteWaitlist: false };
  }
}
