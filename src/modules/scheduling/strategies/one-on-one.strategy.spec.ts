import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  BookingStatus,
  ClassType,
  MembershipStatus,
  PlanType,
} from '@prisma/client';
import { BookingContext, CancelContext } from './booking-strategy.interface';
import { OneOnOneStrategy } from './one-on-one.strategy';

function makeCtx(overrides: Partial<BookingContext> = {}): BookingContext {
  const now = new Date();
  const start = new Date(now.getTime() + 24 * 3_600_000);
  return {
    member: { id: 'mb1' } as any,
    classInstance: {
      id: 'ci1',
      coachId: 'c1',
      classType: ClassType.ONE_ON_ONE,
      capacity: 1,
      bookedCount: 0,
      waitlistCount: 0,
      startTime: start,
      endTime: new Date(start.getTime() + 60 * 60_000),
      template: null,
      status: 'SCHEDULED',
    } as any,
    membership: {
      id: 'mem1',
      status: MembershipStatus.ACTIVE,
      remainingSessions: 10,
      plan: {
        type: PlanType.PT_PACKAGE,
        allowedClassTypes: [ClassType.ONE_ON_ONE],
        minAdvanceHours: null,
        cancelDeadlineHours: 24,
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
    booking: { create: jest.fn(), update: jest.fn() },
    membership: { update: jest.fn() },
  } as any;
}

describe('OneOnOneStrategy', () => {
  const strategy = new OneOnOneStrategy();

  it('requires PT_PACKAGE plan', async () => {
    const ctx = makeCtx();
    (ctx.membership.plan as any).type = PlanType.SESSION_BASED;
    await expect(strategy.validate(ctx)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects when no remaining sessions', async () => {
    const ctx = makeCtx();
    (ctx.membership as any).remainingSessions = 0;
    await expect(strategy.validate(ctx)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('books and deducts session atomically', async () => {
    const ctx = makeCtx();
    const tx = makeTx();
    tx.classInstance.findUniqueOrThrow.mockResolvedValue({
      id: 'ci1',
      capacity: 1,
      bookedCount: 0,
    });
    tx.booking.create.mockImplementation(({ data }: any) =>
      Promise.resolve({ id: 'b1', ...data }),
    );

    const booking = await strategy.book(ctx, tx);
    expect(booking.status).toBe(BookingStatus.CONFIRMED);
    expect(booking.sessionDeducted).toBe(true);
    expect(tx.membership.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { remainingSessions: { decrement: 1 } } }),
    );
  });

  it('throws Conflict when slot already taken', async () => {
    const ctx = makeCtx();
    const tx = makeTx();
    tx.classInstance.findUniqueOrThrow.mockResolvedValue({
      id: 'ci1',
      capacity: 1,
      bookedCount: 1,
    });
    await expect(strategy.book(ctx, tx)).rejects.toBeInstanceOf(ConflictException);
  });

  it('refunds session on early cancel', async () => {
    const now = new Date();
    const ctx: CancelContext = {
      booking: {
        id: 'b1',
        classInstanceId: 'ci1',
        status: BookingStatus.CONFIRMED,
        sessionDeducted: true,
        classInstance: { startTime: new Date(now.getTime() + 48 * 3_600_000) },
      } as any,
      membership: { id: 'mem1', plan: { cancelDeadlineHours: 24 } } as any,
      now,
    };
    const tx = makeTx();
    const res = await strategy.cancel(ctx, tx);
    expect(res.deductSession).toBe(false);
    expect(tx.membership.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { remainingSessions: { increment: 1 } } }),
    );
  });

  it('keeps session deducted on late cancel', async () => {
    const now = new Date();
    const ctx: CancelContext = {
      booking: {
        id: 'b1',
        classInstanceId: 'ci1',
        status: BookingStatus.CONFIRMED,
        sessionDeducted: true,
        classInstance: { startTime: new Date(now.getTime() + 2 * 3_600_000) },
      } as any,
      membership: { id: 'mem1', plan: { cancelDeadlineHours: 24 } } as any,
      now,
    };
    const tx = makeTx();
    const res = await strategy.cancel(ctx, tx);
    expect(res.deductSession).toBe(true);
    expect(tx.membership.update).not.toHaveBeenCalled();
  });
});
