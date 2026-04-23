import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { BookingStatus, PlanType } from '@prisma/client';
import { AppEvent } from '@/events/events.types';
import { PrismaService } from '@/prisma/prisma.service';
import { NoShowScheduler } from './no-show.scheduler';

describe('NoShowScheduler', () => {
  let scheduler: NoShowScheduler;
  let prisma: any;
  let events: { emit: jest.Mock };

  beforeEach(async () => {
    prisma = {
      booking: { findMany: jest.fn(), update: jest.fn() },
      membership: { update: jest.fn() },
      $transaction: jest.fn(async (fn: any) => fn(prisma)),
    };
    events = { emit: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NoShowScheduler,
        { provide: PrismaService, useValue: prisma },
        { provide: EventEmitter2, useValue: events },
      ],
    }).compile();
    scheduler = module.get(NoShowScheduler);
  });

  it('returns 0 when no CONFIRMED bookings ended >30min ago without check-in', async () => {
    prisma.booking.findMany.mockResolvedValue([]);
    expect(await scheduler.markNoShows()).toBe(0);
  });

  it('flips CONFIRMED → NO_SHOW and deducts session for SESSION_BASED plan', async () => {
    prisma.booking.findMany.mockResolvedValue([
      {
        id: 'bk1',
        memberId: 'mb1',
        classInstanceId: 'ci1',
        sessionDeducted: false,
        membership: {
          id: 'mem1',
          remainingSessions: 5,
          plan: { type: PlanType.SESSION_BASED },
        },
      },
    ]);
    await scheduler.markNoShows();
    expect(prisma.booking.update).toHaveBeenCalledWith({
      where: { id: 'bk1' },
      data: { status: BookingStatus.NO_SHOW },
    });
    expect(prisma.membership.update).toHaveBeenCalledWith({
      where: { id: 'mem1' },
      data: { remainingSessions: { decrement: 1 } },
    });
    expect(events.emit).toHaveBeenCalledWith(AppEvent.BookingNoShow, expect.any(Object));
  });

  it('does not deduct session for TIME_BASED plan', async () => {
    prisma.booking.findMany.mockResolvedValue([
      {
        id: 'bk2',
        memberId: 'mb1',
        classInstanceId: 'ci1',
        sessionDeducted: false,
        membership: { id: 'mem1', remainingSessions: null, plan: { type: PlanType.TIME_BASED } },
      },
    ]);
    await scheduler.markNoShows();
    expect(prisma.membership.update).not.toHaveBeenCalled();
  });

  it('does not double-deduct when sessionDeducted=true', async () => {
    prisma.booking.findMany.mockResolvedValue([
      {
        id: 'bk3',
        memberId: 'mb1',
        classInstanceId: 'ci1',
        sessionDeducted: true,
        membership: {
          id: 'mem1',
          remainingSessions: 5,
          plan: { type: PlanType.SESSION_BASED },
        },
      },
    ]);
    await scheduler.markNoShows();
    expect(prisma.membership.update).not.toHaveBeenCalled();
  });
});
