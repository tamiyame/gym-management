import { BadRequestException } from '@nestjs/common';
import {
  BookingStatus,
  ClassType,
  MembershipStatus,
  PlanType,
} from '@prisma/client';
import { BookingContext, CancelContext } from './booking-strategy.interface';
import { SmallGroupStrategy } from './small-group.strategy';

function makeCtx(overrides: Partial<BookingContext> = {}): BookingContext {
  const now = new Date();
  const start = new Date(now.getTime() + 24 * 3_600_000);
  const end = new Date(start.getTime() + 60 * 60_000);
  return {
    member: { id: 'mb1' } as any,
    classInstance: {
      id: 'ci1',
      coachId: 'c1',
      classType: ClassType.SMALL_GROUP,
      capacity: 6,
      bookedCount: 0,
      waitlistCount: 0,
      startTime: start,
      endTime: end,
      template: null,
      status: 'SCHEDULED',
    } as any,
    membership: {
      id: 'mem1',
      status: MembershipStatus.ACTIVE,
      remainingSessions: 5,
      plan: {
        type: PlanType.SESSION_BASED,
        allowedClassTypes: [ClassType.SMALL_GROUP],
        minAdvanceHours: null,
        cancelDeadlineHours: 12,
      },
    } as any,
    now,
    ...overrides,
  };
}

function makeTx() {
  return {
    $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    classInstance: {
      findUniqueOrThrow: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    booking: {
      create: jest.fn(),
      update: jest.fn(),
    },
    membership: {
      update: jest.fn(),
    },
  } as any;
}

describe('SmallGroupStrategy', () => {
  const strategy = new SmallGroupStrategy();

  describe('validate', () => {
    it('rejects non-ACTIVE membership', async () => {
      const ctx = makeCtx();
      ctx.membership.status = MembershipStatus.SUSPENDED;
      await expect(strategy.validate(ctx)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects plan that does not cover class type', async () => {
      const ctx = makeCtx();
      ctx.membership.plan.allowedClassTypes = [ClassType.LARGE_GROUP];
      await expect(strategy.validate(ctx)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects zero remaining sessions', async () => {
      const ctx = makeCtx();
      (ctx.membership as any).remainingSessions = 0;
      await expect(strategy.validate(ctx)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects classes already ended', async () => {
      const ctx = makeCtx();
      ctx.classInstance.startTime = new Date(ctx.now.getTime() - 3_600_000);
      ctx.classInstance.endTime = new Date(ctx.now.getTime() - 60_000);
      await expect(strategy.validate(ctx)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects when booked too close to class (minAdvanceHours)', async () => {
      const ctx = makeCtx();
      (ctx.membership.plan as any).minAdvanceHours = 48;
      await expect(strategy.validate(ctx)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('passes when all conditions met', async () => {
      const ctx = makeCtx();
      await expect(strategy.validate(ctx)).resolves.toBeUndefined();
    });
  });

  describe('book', () => {
    it('creates CONFIRMED booking + increments bookedCount when under capacity', async () => {
      const ctx = makeCtx();
      const tx = makeTx();
      tx.classInstance.findUniqueOrThrow.mockResolvedValue({
        id: 'ci1',
        capacity: 6,
        bookedCount: 3,
        waitlistCount: 0,
      });
      tx.booking.create.mockImplementation(({ data }: any) =>
        Promise.resolve({ id: 'b1', ...data, sessionDeducted: false }),
      );

      const booking = await strategy.book(ctx, tx);
      expect(booking.status).toBe(BookingStatus.CONFIRMED);
      expect(tx.classInstance.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { bookedCount: { increment: 1 } } }),
      );
      // SESSION_BASED → decrement session + set sessionDeducted=true
      expect(tx.membership.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { remainingSessions: { decrement: 1 } } }),
      );
    });

    it('pushes to WAITLIST when class full, no session deduction', async () => {
      const ctx = makeCtx();
      const tx = makeTx();
      tx.classInstance.findUniqueOrThrow.mockResolvedValue({
        id: 'ci1',
        capacity: 6,
        bookedCount: 6,
        waitlistCount: 2,
      });
      tx.booking.create.mockImplementation(({ data }: any) =>
        Promise.resolve({ id: 'b1', ...data, sessionDeducted: false }),
      );

      const booking = await strategy.book(ctx, tx);
      expect(booking.status).toBe(BookingStatus.WAITLIST);
      expect(booking.waitlistPosition).toBe(3);
      expect(tx.classInstance.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { waitlistCount: { increment: 1 } } }),
      );
      expect(tx.membership.update).not.toHaveBeenCalled();
    });

    it('does NOT deduct session when plan is TIME_BASED', async () => {
      const ctx = makeCtx();
      (ctx.membership.plan as any).type = PlanType.TIME_BASED;
      (ctx.membership as any).remainingSessions = null;
      const tx = makeTx();
      tx.classInstance.findUniqueOrThrow.mockResolvedValue({
        id: 'ci1',
        capacity: 6,
        bookedCount: 3,
        waitlistCount: 0,
      });
      tx.booking.create.mockResolvedValue({ id: 'b1', status: 'CONFIRMED', sessionDeducted: false });

      await strategy.book(ctx, tx);
      expect(tx.membership.update).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    function makeCancelCtx(overrides: any = {}): CancelContext {
      const now = new Date();
      return {
        booking: {
          id: 'b1',
          classInstanceId: 'ci1',
          status: BookingStatus.CONFIRMED,
          sessionDeducted: true,
          classInstance: {
            startTime: new Date(now.getTime() + 48 * 3_600_000),
          },
          ...overrides.booking,
        } as any,
        membership: {
          id: 'mem1',
          plan: { cancelDeadlineHours: 12 },
        } as any,
        now,
      };
    }

    it('refunds session on early cancel of CONFIRMED booking', async () => {
      const ctx = makeCancelCtx();
      const tx = makeTx();
      const res = await strategy.cancel(ctx, tx);
      expect(res.promoteWaitlist).toBe(true);
      expect(tx.membership.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { remainingSessions: { increment: 1 } } }),
      );
    });

    it('deducts session on late cancel when not previously deducted', async () => {
      const ctx = makeCancelCtx({
        booking: {
          sessionDeducted: false,
          classInstance: { startTime: new Date(Date.now() + 1 * 3_600_000) },
        },
      });
      const tx = makeTx();
      const res = await strategy.cancel(ctx, tx);
      expect(res.deductSession).toBe(true);
      expect(tx.membership.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { remainingSessions: { decrement: 1 } } }),
      );
    });

    it('does not trigger waitlist promotion when cancelling WAITLIST booking', async () => {
      const ctx = makeCancelCtx({ booking: { status: BookingStatus.WAITLIST, sessionDeducted: false } });
      const tx = makeTx();
      const res = await strategy.cancel(ctx, tx);
      expect(res.promoteWaitlist).toBe(false);
      expect(tx.classInstance.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { waitlistCount: { decrement: 1 } } }),
      );
    });
  });
});
