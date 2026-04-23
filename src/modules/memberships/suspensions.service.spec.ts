import { getQueueToken } from '@nestjs/bullmq';
import { BadRequestException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { MembershipStatus } from '@prisma/client';
import { addDays } from 'date-fns';
import { PrismaService } from '@/prisma/prisma.service';
import { MEMBERSHIP_QUEUE, SuspensionsService } from './suspensions.service';

type PrismaMock = {
  membership: { findUnique: jest.Mock; update: jest.Mock };
  membershipSuspension: { create: jest.Mock; update: jest.Mock };
  booking: { updateMany: jest.Mock };
  subscription: { updateMany: jest.Mock };
  $transaction: jest.Mock;
};

function buildPrismaMock(): PrismaMock {
  const tx = {
    membership: { findUnique: jest.fn(), update: jest.fn() },
    membershipSuspension: { create: jest.fn(), update: jest.fn() },
    booking: { updateMany: jest.fn() },
    subscription: { updateMany: jest.fn() },
  };
  return {
    membership: tx.membership,
    membershipSuspension: tx.membershipSuspension,
    booking: tx.booking,
    subscription: tx.subscription,
    $transaction: jest.fn(async (fn: (tx: any) => Promise<any>) => fn(tx)),
  };
}

describe('SuspensionsService', () => {
  let service: SuspensionsService;
  let prisma: PrismaMock;
  let events: { emit: jest.Mock };
  let queue: { add: jest.Mock };

  const buildMembership = (overrides: Partial<Record<string, any>> = {}) => ({
    id: 'm1',
    memberId: 'mb1',
    planId: 'p1',
    startDate: new Date('2026-01-01'),
    endDate: new Date('2026-12-31'),
    originalEndDate: new Date('2026-12-31'),
    status: MembershipStatus.ACTIVE,
    suspensions: [],
    plan: { id: 'p1', maxSuspendDaysYearly: 30 },
    ...overrides,
  });

  beforeEach(async () => {
    prisma = buildPrismaMock();
    events = { emit: jest.fn() };
    queue = { add: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SuspensionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: EventEmitter2, useValue: events },
        { provide: getQueueToken(MEMBERSHIP_QUEUE), useValue: queue },
      ],
    }).compile();
    service = module.get(SuspensionsService);
  });

  describe('suspend', () => {
    it('extends endDate by the suspension length for a definite suspension', async () => {
      const m = buildMembership({ endDate: new Date('2026-12-31') });
      prisma.membership.findUnique.mockResolvedValue(m);
      prisma.membershipSuspension.create.mockImplementation(({ data }) =>
        Promise.resolve({ id: 's1', ...data }),
      );

      const today = new Date();
      const startDate = today.toISOString();
      const endDate = addDays(today, 30).toISOString();

      await service.suspend(
        'm1',
        { startDate, endDate, reason: 'TRAVEL' },
        'admin',
      );

      const updateCall = prisma.membership.update.mock.calls[0][0];
      const newEnd: Date = updateCall.data.endDate;
      const origEnd = new Date('2026-12-31').getTime();
      // Expect extension of ~30 days (allow off-by-one for day math)
      const diff = Math.round((newEnd.getTime() - origEnd) / 86_400_000);
      expect(diff).toBe(30);
      expect(updateCall.data.status).toBe(MembershipStatus.SUSPENDED);
    });

    it('rejects when yearly quota exceeded', async () => {
      const m = buildMembership({
        suspensions: [
          {
            startDate: new Date(),
            endDate: addDays(new Date(), 25),
            daysExtended: 25,
          },
        ],
      });
      prisma.membership.findUnique.mockResolvedValue(m);

      const today = new Date();
      const end = addDays(today, 10);

      await expect(
        service.suspend(
          'm1',
          { startDate: today.toISOString(), endDate: end.toISOString(), reason: 'PERSONAL' },
          'admin',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects if membership is not ACTIVE', async () => {
      prisma.membership.findUnique.mockResolvedValue(
        buildMembership({ status: MembershipStatus.SUSPENDED }),
      );
      await expect(
        service.suspend(
          'm1',
          { startDate: new Date().toISOString(), reason: 'OTHER' },
          'admin',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('requires medical cert for INJURY reason', async () => {
      prisma.membership.findUnique.mockResolvedValue(buildMembership());
      await expect(
        service.suspend(
          'm1',
          { startDate: new Date().toISOString(), reason: 'INJURY' },
          'admin',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('cancels overlapping bookings when suspension starts today', async () => {
      const m = buildMembership();
      prisma.membership.findUnique.mockResolvedValue(m);
      prisma.membershipSuspension.create.mockImplementation(({ data }) =>
        Promise.resolve({ id: 's1', ...data }),
      );
      const today = new Date();

      await service.suspend(
        'm1',
        {
          startDate: today.toISOString(),
          endDate: addDays(today, 10).toISOString(),
          reason: 'TRAVEL',
        },
        'admin',
      );

      expect(prisma.booking.updateMany).toHaveBeenCalled();
    });

    it('pauses ACTIVE subscriptions', async () => {
      prisma.membership.findUnique.mockResolvedValue(buildMembership());
      prisma.membershipSuspension.create.mockImplementation(({ data }) =>
        Promise.resolve({ id: 's1', ...data }),
      );
      const today = new Date();

      await service.suspend(
        'm1',
        {
          startDate: today.toISOString(),
          endDate: addDays(today, 5).toISOString(),
          reason: 'TRAVEL',
        },
        'admin',
      );

      expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
        where: { membershipId: 'm1', status: 'ACTIVE' },
        data: { status: 'PAUSED' },
      });
    });

    it('enqueues auto-resume job when endDate is set', async () => {
      prisma.membership.findUnique.mockResolvedValue(buildMembership());
      prisma.membershipSuspension.create.mockImplementation(({ data }) =>
        Promise.resolve({ id: 's1', ...data }),
      );
      const today = new Date();

      await service.suspend(
        'm1',
        {
          startDate: today.toISOString(),
          endDate: addDays(today, 7).toISOString(),
          reason: 'PERSONAL',
        },
        'admin',
      );

      expect(queue.add).toHaveBeenCalledWith(
        'auto-resume',
        expect.objectContaining({ suspensionId: 's1', membershipId: 'm1' }),
        expect.objectContaining({ attempts: 3 }),
      );
    });
  });

  describe('resume', () => {
    it('computes extension from original endDate + all suspension days on resume', async () => {
      const startedAt = addDays(new Date(), -10);
      const m = buildMembership({
        status: MembershipStatus.SUSPENDED,
        originalEndDate: new Date('2026-12-31'),
        endDate: new Date('2026-12-31'),
        suspensions: [
          {
            id: 's-open',
            startDate: startedAt,
            endDate: null,
            daysExtended: null,
          },
        ],
      });
      prisma.membership.findUnique.mockResolvedValue(m);

      const res = await service.resume('m1');

      expect(res.daysExtended).toBeGreaterThanOrEqual(10);
      expect(prisma.membershipSuspension.update).toHaveBeenCalled();
      const updateCall = prisma.membership.update.mock.calls[0][0];
      expect(updateCall.data.status).toBe(MembershipStatus.ACTIVE);
      const newEnd: Date = updateCall.data.endDate;
      const diff = Math.round((newEnd.getTime() - new Date('2026-12-31').getTime()) / 86_400_000);
      expect(diff).toBeGreaterThanOrEqual(10);
    });

    it('reactivates paused subscriptions on resume', async () => {
      const m = buildMembership({
        status: MembershipStatus.SUSPENDED,
        suspensions: [
          { id: 's-open', startDate: addDays(new Date(), -5), endDate: null, daysExtended: null },
        ],
      });
      prisma.membership.findUnique.mockResolvedValue(m);

      await service.resume('m1');

      expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
        where: { membershipId: 'm1', status: 'PAUSED' },
        data: { status: 'ACTIVE' },
      });
    });

    it('throws when no open suspension exists', async () => {
      const m = buildMembership({
        status: MembershipStatus.SUSPENDED,
        suspensions: [],
      });
      prisma.membership.findUnique.mockResolvedValue(m);
      await expect(service.resume('m1')).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
