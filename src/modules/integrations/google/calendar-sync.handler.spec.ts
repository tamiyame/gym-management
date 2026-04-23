import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '@/prisma/prisma.service';
import { CalendarSyncHandler } from './calendar-sync.handler';
import { INTEGRATIONS_QUEUE } from './calendar-sync.processor';

describe('CalendarSyncHandler', () => {
  let handler: CalendarSyncHandler;
  let prisma: { booking: { findUnique: jest.Mock } };
  let queue: { add: jest.Mock };

  beforeEach(async () => {
    prisma = { booking: { findUnique: jest.fn() } };
    queue = { add: jest.fn().mockResolvedValue(undefined) };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CalendarSyncHandler,
        { provide: PrismaService, useValue: prisma },
        { provide: getQueueToken(INTEGRATIONS_QUEUE), useValue: queue },
      ],
    }).compile();
    handler = module.get(CalendarSyncHandler);
  });

  describe('onBookingCreated', () => {
    it('enqueues calendar-create with exponential backoff', async () => {
      await handler.onBookingCreated({
        bookingId: 'bk1',
        memberId: 'mb1',
        classInstanceId: 'ci1',
        coachId: 'co1',
      });
      expect(queue.add).toHaveBeenCalledWith(
        'calendar-create',
        { bookingId: 'bk1' },
        expect.objectContaining({
          attempts: 5,
          backoff: { type: 'exponential', delay: 30_000 },
        }),
      );
    });
  });

  describe('onBookingCancelled', () => {
    it('skips when booking has no googleEventId', async () => {
      prisma.booking.findUnique.mockResolvedValue({
        id: 'bk1',
        googleEventId: null,
        classInstance: { coachId: 'co1' },
      });
      await handler.onBookingCancelled({
        bookingId: 'bk1',
        classInstanceId: 'ci1',
        cancelledAt: new Date(),
        wasWaitlisted: false,
      });
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('enqueues calendar-delete when booking has googleEventId', async () => {
      prisma.booking.findUnique.mockResolvedValue({
        id: 'bk1',
        classInstanceId: 'ci1',
        googleEventId: 'evt_123',
        classInstance: { coachId: 'co1' },
      });
      await handler.onBookingCancelled({
        bookingId: 'bk1',
        classInstanceId: 'ci1',
        cancelledAt: new Date(),
        wasWaitlisted: false,
      });
      expect(queue.add).toHaveBeenCalledWith(
        'calendar-delete',
        expect.objectContaining({
          bookingId: 'bk1',
          classInstanceId: 'ci1',
          googleEventId: 'evt_123',
          coachId: 'co1',
        }),
        expect.objectContaining({ attempts: 5 }),
      );
    });
  });
});
