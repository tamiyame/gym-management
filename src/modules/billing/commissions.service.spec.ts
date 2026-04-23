import { Test, TestingModule } from '@nestjs/testing';
import { CommissionRule, Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { AuditLogService } from './audit-log.service';
import { CommissionsService } from './commissions.service';

function rule(type: 'FIXED' | 'PERCENTAGE' | 'TIERED', value: number): CommissionRule {
  return {
    id: 'rule1',
    coachId: 'c1',
    classType: 'SMALL_GROUP',
    ruleType: type,
    value: new Prisma.Decimal(value),
    effectiveFrom: new Date('2026-01-01'),
    effectiveTo: null,
  };
}

describe('CommissionsService', () => {
  let service: CommissionsService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      commissionRule: { findFirst: jest.fn(), create: jest.fn() },
      commissionRecord: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        findUnique: jest.fn(),
      },
      classInstance: { findUnique: jest.fn() },
      coach: { findUnique: jest.fn() },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn(async (fn: any) => fn(prisma)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CommissionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditLogService, useValue: { record: jest.fn() } },
      ],
    }).compile();
    service = module.get(CommissionsService);
  });

  describe('computeAmount', () => {
    it('FIXED returns rule value regardless of attendees', () => {
      const res = service.computeAmount(rule('FIXED', 800), 5, [1000, 1000, 1000]);
      expect(res.amount).toBe(800);
    });

    it('PERCENTAGE multiplies sum(prices) by value%', () => {
      const res = service.computeAmount(rule('PERCENTAGE', 20), 3, [1000, 500, 300]);
      expect(res.amount).toBeCloseTo(360); // (1800 * 20 / 100)
    });

    it('TIERED multiplies value by attendees', () => {
      const res = service.computeAmount(rule('TIERED', 100), 6, []);
      expect(res.amount).toBe(600);
    });
  });

  describe('generateForClass', () => {
    it('skips generation when record already exists', async () => {
      prisma.commissionRecord.findFirst.mockResolvedValue({ id: 'existing' });
      const res = await service.generateForClass('ci1');
      expect(res).toEqual({ id: 'existing' });
      expect(prisma.commissionRecord.create).not.toHaveBeenCalled();
    });

    it('computes FIXED amount and persists record', async () => {
      prisma.commissionRecord.findFirst.mockResolvedValue(null);
      prisma.classInstance.findUnique.mockResolvedValue({
        id: 'ci1',
        coachId: 'c1',
        classType: 'SMALL_GROUP',
        startTime: new Date('2026-04-15T10:00:00+08:00'),
        bookings: [
          { status: 'ATTENDED', membership: { plan: { price: new Prisma.Decimal(2000) } } },
          { status: 'ATTENDED', membership: { plan: { price: new Prisma.Decimal(2000) } } },
        ],
      });
      prisma.commissionRule.findFirst.mockResolvedValue(rule('FIXED', 500));
      prisma.commissionRecord.create.mockImplementation(({ data }: any) =>
        Promise.resolve({ id: 'cr1', ...data }),
      );

      const res = await service.generateForClass('ci1');
      expect(res).toMatchObject({ period: '2026-04' });
      const call = prisma.commissionRecord.create.mock.calls[0][0];
      expect(Number(call.data.amount)).toBe(500);
    });
  });

  describe('monthlySettlement', () => {
    it('flips last-month PENDING records to APPROVED', async () => {
      prisma.commissionRecord.updateMany.mockResolvedValue({ count: 3 });
      const res = await service.monthlySettlement();
      expect(res.count).toBe(3);
      const call = prisma.commissionRecord.updateMany.mock.calls[0][0];
      expect(call.data).toEqual({ status: 'APPROVED' });
      expect(call.where.period).toMatch(/^\d{4}-\d{2}$/);
    });
  });
});
