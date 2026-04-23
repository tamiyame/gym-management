import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { MembershipStatus, Prisma } from '@prisma/client';
import { AppEvent } from '@/events/events.types';
import { PrismaService } from '@/prisma/prisma.service';
import { MembershipsService } from './memberships.service';

describe('MembershipsService', () => {
  let service: MembershipsService;
  let prisma: any;
  let events: { emit: jest.Mock };

  beforeEach(async () => {
    prisma = {
      plan: { findUnique: jest.fn() },
      member: { findUnique: jest.fn() },
      membership: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn(async (fn: any) => fn(prisma)),
    };
    events = { emit: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MembershipsService,
        { provide: PrismaService, useValue: prisma },
        { provide: EventEmitter2, useValue: events },
      ],
    }).compile();
    service = module.get(MembershipsService);
  });

  const plan = {
    id: 'p1',
    isActive: true,
    durationDays: 30,
    sessionCount: null,
    price: new Prisma.Decimal(2000),
  };

  describe('create', () => {
    it('computes endDate from plan durationDays and emits activated event', async () => {
      prisma.plan.findUnique.mockResolvedValue(plan);
      prisma.member.findUnique.mockResolvedValue({ id: 'mb1' });
      prisma.membership.create.mockImplementation(({ data }: any) =>
        Promise.resolve({ id: 'm1', ...data, status: data.status }),
      );

      const start = new Date('2026-04-23');
      const res = await service.create({
        memberId: 'mb1',
        planId: 'p1',
        startDate: start.toISOString(),
        activateImmediately: true,
        autoRenew: false,
      });

      expect(res.status).toBe(MembershipStatus.ACTIVE);
      const created = prisma.membership.create.mock.calls[0][0].data;
      const diff = Math.round(
        (created.endDate.getTime() - created.startDate.getTime()) / 86_400_000,
      );
      expect(diff).toBe(30);
      expect(events.emit).toHaveBeenCalledWith(AppEvent.MembershipActivated, {
        membershipId: 'm1',
      });
    });

    it('throws when plan is inactive', async () => {
      prisma.plan.findUnique.mockResolvedValue({ ...plan, isActive: false });
      prisma.member.findUnique.mockResolvedValue({ id: 'mb1' });
      await expect(
        service.create({
          memberId: 'mb1',
          planId: 'p1',
          startDate: new Date().toISOString(),
          activateImmediately: true,
          autoRenew: false,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws when plan missing', async () => {
      prisma.plan.findUnique.mockResolvedValue(null);
      await expect(
        service.create({
          memberId: 'mb1',
          planId: 'p1',
          startDate: new Date().toISOString(),
          activateImmediately: true,
          autoRenew: false,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws when member missing', async () => {
      prisma.plan.findUnique.mockResolvedValue(plan);
      prisma.member.findUnique.mockResolvedValue(null);
      await expect(
        service.create({
          memberId: 'mb1',
          planId: 'p1',
          startDate: new Date().toISOString(),
          activateImmediately: true,
          autoRenew: false,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('does not emit activated event when PENDING', async () => {
      prisma.plan.findUnique.mockResolvedValue(plan);
      prisma.member.findUnique.mockResolvedValue({ id: 'mb1' });
      prisma.membership.create.mockImplementation(({ data }: any) =>
        Promise.resolve({ id: 'm1', ...data }),
      );
      await service.create({
        memberId: 'mb1',
        planId: 'p1',
        startDate: new Date().toISOString(),
        activateImmediately: false,
        autoRenew: false,
      });
      expect(events.emit).not.toHaveBeenCalled();
    });
  });

  describe('renew', () => {
    it('creates new membership starting from existing endDate when not yet expired', async () => {
      const existingEnd = new Date(Date.now() + 10 * 86_400_000);
      prisma.membership.findUnique.mockResolvedValue({
        id: 'm1',
        memberId: 'mb1',
        planId: 'p1',
        status: MembershipStatus.ACTIVE,
        endDate: existingEnd,
        autoRenew: false,
        plan,
        suspensions: [],
      });
      prisma.membership.create.mockImplementation(({ data }: any) =>
        Promise.resolve({ id: 'm2', ...data }),
      );

      const res = await service.renew('m1', {});
      const created = prisma.membership.create.mock.calls[0][0].data;
      expect(created.startDate.getTime()).toBeGreaterThanOrEqual(existingEnd.getTime() - 86_400_000);
      expect(res.id).toBe('m2');
    });

    it('rejects renewal of cancelled membership', async () => {
      prisma.membership.findUnique.mockResolvedValue({
        id: 'm1',
        memberId: 'mb1',
        planId: 'p1',
        status: MembershipStatus.CANCELLED,
        endDate: new Date(),
        autoRenew: false,
        plan,
        suspensions: [],
      });
      await expect(service.renew('m1', {})).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('setAutoRenew', () => {
    it('toggles autoRenew flag', async () => {
      prisma.membership.findUnique.mockResolvedValue({
        id: 'm1',
        plan,
        suspensions: [],
      });
      prisma.membership.update.mockResolvedValue({ id: 'm1', autoRenew: true });
      const res = await service.setAutoRenew('m1', true);
      expect(res.autoRenew).toBe(true);
    });
  });
});
