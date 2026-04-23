import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  BookingStatus,
  ClassType,
  Prisma,
} from '@prisma/client';
import { Queue } from 'bullmq';
import {
  AppEvent,
  BookingCancelledEvent,
  BookingCreatedEvent,
} from '@/events/events.types';
import { PrismaService } from '@/prisma/prisma.service';
import { CreateBookingDto, RescheduleBookingDto } from './dto/bookings.dto';
import {
  BookingContext,
  BookingStrategy,
} from './strategies/booking-strategy.interface';
import { OneOnOneStrategy } from './strategies/one-on-one.strategy';
import { SmallGroupStrategy } from './strategies/small-group.strategy';

export const SCHEDULING_QUEUE = 'scheduling';

@Injectable()
export class BookingsService {
  private readonly strategies: Record<ClassType, BookingStrategy>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
    @InjectQueue(SCHEDULING_QUEUE) private readonly queue: Queue,
    one: OneOnOneStrategy,
    small: SmallGroupStrategy,
  ) {
    this.strategies = {
      ONE_ON_ONE: one,
      SMALL_GROUP: small,
      LARGE_GROUP: small,
    };
  }

  async create(dto: CreateBookingDto) {
    return this.prisma.$transaction(async (tx) => {
      const classInstance = await tx.classInstance.findUnique({
        where: { id: dto.classInstanceId },
        include: { template: true },
      });
      if (!classInstance) throw new NotFoundException('Class instance not found');
      if (classInstance.status !== 'SCHEDULED') {
        throw new BadRequestException('Class is not open for booking');
      }

      const member = await tx.member.findUnique({ where: { id: dto.memberId } });
      if (!member) throw new NotFoundException('Member not found');
      if (member.status !== 'ACTIVE') {
        throw new BadRequestException('Member is not active');
      }

      const membership = await this.pickMembership(
        tx,
        dto.memberId,
        classInstance.classType,
        dto.membershipId,
      );

      const strategy = this.strategies[classInstance.classType];
      const ctx: BookingContext = { member, classInstance, membership, now: new Date() };
      await strategy.validate(ctx);
      const booking = await strategy.book(ctx, tx);

      const payload: BookingCreatedEvent = {
        bookingId: booking.id,
        memberId: dto.memberId,
        classInstanceId: classInstance.id,
        coachId: classInstance.coachId,
      };
      this.events.emit(AppEvent.BookingCreated, payload);
      return booking;
    });
  }

  async cancel(bookingId: string, reason?: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        include: {
          classInstance: true,
          membership: { include: { plan: true } },
        },
      });
      if (!booking) throw new NotFoundException('Booking not found');
      if (booking.status === BookingStatus.CANCELLED) {
        throw new BadRequestException('Already cancelled');
      }
      if (!booking.membership) {
        throw new BadRequestException('Booking has no linked membership');
      }

      const strategy = this.strategies[booking.classInstance.classType];
      const outcome = await strategy.cancel(
        { booking, membership: booking.membership, now: new Date() },
        tx,
      );

      if (reason) {
        await tx.booking.update({ where: { id: booking.id }, data: { cancelReason: reason } });
      }

      const payload: BookingCancelledEvent = {
        bookingId,
        classInstanceId: booking.classInstanceId,
        cancelledAt: new Date(),
        wasWaitlisted: booking.status === BookingStatus.WAITLIST,
      };
      this.events.emit(AppEvent.BookingCancelled, payload);

      return { booking, outcome, classInstanceId: booking.classInstanceId };
    });

    if (result.outcome.promoteWaitlist) {
      await this.queue.add(
        'promote-waitlist',
        { classInstanceId: result.classInstanceId },
        { attempts: 3, removeOnComplete: true },
      );
    }

    return result;
  }

  async reschedule(bookingId: string, dto: RescheduleBookingDto) {
    const old = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { classInstance: true, membership: { include: { plan: true } } },
    });
    if (!old) throw new NotFoundException('Booking not found');
    if (old.status === BookingStatus.CANCELLED) {
      throw new BadRequestException('Cannot reschedule cancelled booking');
    }

    await this.cancel(bookingId, 'RESCHEDULED');
    return this.create({
      memberId: old.memberId,
      classInstanceId: dto.newClassInstanceId,
      membershipId: old.membershipId ?? undefined,
    });
  }

  async listByMember(memberId: string) {
    return this.prisma.booking.findMany({
      where: { memberId },
      include: { classInstance: true },
      orderBy: { bookedAt: 'desc' },
    });
  }

  async findOne(id: string) {
    const b = await this.prisma.booking.findUnique({
      where: { id },
      include: { classInstance: true, membership: { include: { plan: true } } },
    });
    if (!b) throw new NotFoundException('Booking not found');
    return b;
  }

  private async pickMembership(
    tx: Prisma.TransactionClient,
    memberId: string,
    classType: ClassType,
    preferId?: string,
  ) {
    if (preferId) {
      const m = await tx.membership.findUnique({
        where: { id: preferId },
        include: { plan: true },
      });
      if (!m) throw new NotFoundException('Membership not found');
      if (m.memberId !== memberId) {
        throw new BadRequestException('Membership does not belong to this member');
      }
      return m;
    }
    const memberships = await tx.membership.findMany({
      where: {
        memberId,
        status: 'ACTIVE',
        plan: { allowedClassTypes: { has: classType } },
      },
      include: { plan: true },
      orderBy: [{ remainingSessions: 'asc' }, { endDate: 'asc' }],
    });
    if (memberships.length === 0) {
      throw new BadRequestException('No valid membership for this class');
    }
    return memberships[0];
  }
}
