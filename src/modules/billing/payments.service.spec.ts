import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { PaymentStatus, Prisma } from '@prisma/client';
import { AppEvent } from '@/events/events.types';
import { EcpayService } from '@/modules/integrations/ecpay/ecpay.service';
import { PrismaService } from '@/prisma/prisma.service';
import { AuditLogService } from './audit-log.service';
import { PaymentsService } from './payments.service';

describe('PaymentsService', () => {
  let service: PaymentsService;
  let prisma: any;
  let events: { emit: jest.Mock };
  let audit: { record: jest.Mock };

  beforeEach(async () => {
    prisma = {
      member: { findUnique: jest.fn() },
      payment: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      invoice: { create: jest.fn() },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn(async (fn: any) => fn(prisma)),
    };
    events = { emit: jest.fn() };
    audit = { record: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: PrismaService, useValue: prisma },
        { provide: EventEmitter2, useValue: events },
        { provide: AuditLogService, useValue: audit },
        {
          provide: EcpayService,
          useValue: { buildCheckoutParams: jest.fn() },
        },
      ],
    }).compile();
    service = module.get(PaymentsService);
  });

  describe('checkout', () => {
    it('creates PENDING payment with total calculated from items', async () => {
      prisma.member.findUnique.mockResolvedValue({ id: 'mb1' });
      prisma.payment.create.mockImplementation(({ data }: any) =>
        Promise.resolve({ id: 'p1', ...data, items: [] }),
      );

      const res = await service.checkout(
        {
          memberId: 'mb1',
          method: 'CREDIT_CARD',
          items: [
            { itemType: 'MEMBERSHIP', description: '月卡', quantity: 1, unitPrice: 2000 },
            { itemType: 'PRODUCT', description: '毛巾', quantity: 2, unitPrice: 150 },
          ],
        },
        'admin',
      );

      const call = prisma.payment.create.mock.calls[0][0];
      expect(call.data.status).toBe(PaymentStatus.PENDING);
      expect(call.data.amount).toBeInstanceOf(Prisma.Decimal);
      expect(Number(call.data.amount)).toBe(2300);
      expect(call.data.merchantTradeNo).toMatch(/^GYM/);
      expect(audit.record).toHaveBeenCalled();
      expect(res.id).toBe('p1');
    });

    it('returns existing payment when idempotencyKey matches', async () => {
      const existing = { id: 'p-existing' };
      prisma.payment.findUnique.mockResolvedValue(existing);

      const res = await service.checkout(
        {
          memberId: 'mb1',
          method: 'CREDIT_CARD',
          idempotencyKey: 'key-1',
          items: [{ itemType: 'MEMBERSHIP', description: 'x', quantity: 1, unitPrice: 100 }],
        },
        'admin',
      );
      expect(res).toBe(existing);
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('rejects total of zero', async () => {
      prisma.member.findUnique.mockResolvedValue({ id: 'mb1' });
      await expect(
        service.checkout(
          {
            memberId: 'mb1',
            method: 'CREDIT_CARD',
            items: [{ itemType: 'MEMBERSHIP', description: 'x', quantity: 1, unitPrice: 0 }],
          },
          'admin',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects unknown member', async () => {
      prisma.member.findUnique.mockResolvedValue(null);
      await expect(
        service.checkout(
          {
            memberId: 'mb1',
            method: 'CREDIT_CARD',
            items: [{ itemType: 'MEMBERSHIP', description: 'x', quantity: 1, unitPrice: 100 }],
          },
          'admin',
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('markSucceeded', () => {
    it('updates payment status and emits PaymentSucceeded with membershipIds', async () => {
      prisma.payment.findUnique.mockResolvedValue({
        id: 'p1',
        memberId: 'mb1',
        amount: new Prisma.Decimal(2000),
        status: PaymentStatus.PENDING,
        items: [
          { id: 'i1', membershipId: 'm1' },
          { id: 'i2', membershipId: null },
        ],
        invoice: null,
        refunds: [],
      });
      prisma.payment.update.mockResolvedValue({
        id: 'p1',
        memberId: 'mb1',
        amount: new Prisma.Decimal(2000),
        status: PaymentStatus.SUCCESS,
        items: [
          { id: 'i1', membershipId: 'm1' },
          { id: 'i2', membershipId: null },
        ],
      });

      await service.markSucceeded('p1', { externalTxnId: 'ECPAY123' });

      expect(events.emit).toHaveBeenCalledWith(
        AppEvent.PaymentSucceeded,
        expect.objectContaining({ paymentId: 'p1', membershipIds: ['m1'], amount: 2000 }),
      );
    });

    it('is idempotent when already SUCCESS', async () => {
      prisma.payment.findUnique.mockResolvedValue({
        id: 'p1',
        memberId: 'mb1',
        amount: new Prisma.Decimal(2000),
        status: PaymentStatus.SUCCESS,
        items: [],
        invoice: null,
        refunds: [],
      });
      const res = await service.markSucceeded('p1', {});
      expect(res.status).toBe(PaymentStatus.SUCCESS);
      expect(prisma.payment.update).not.toHaveBeenCalled();
    });

    it('rejects marking non-pending payment as success', async () => {
      prisma.payment.findUnique.mockResolvedValue({
        id: 'p1',
        memberId: 'mb1',
        amount: new Prisma.Decimal(2000),
        status: PaymentStatus.FAILED,
        items: [],
        invoice: null,
        refunds: [],
      });
      await expect(service.markSucceeded('p1', {})).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
