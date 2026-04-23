import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { InvoiceStatus, PaymentStatus, Prisma, RefundStatus } from '@prisma/client';
import { EcpayService } from '@/modules/integrations/ecpay/ecpay.service';
import { PrismaService } from '@/prisma/prisma.service';
import { AuditLogService } from './audit-log.service';
import { RefundsService } from './refunds.service';

describe('RefundsService', () => {
  let service: RefundsService;
  let prisma: any;
  let audit: { record: jest.Mock };

  beforeEach(async () => {
    prisma = {
      payment: { findUnique: jest.fn(), update: jest.fn() },
      refund: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        aggregate: jest.fn(),
      },
      invoice: { create: jest.fn() },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn(async (fn: any) => fn(prisma)),
    };
    audit = { record: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RefundsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditLogService, useValue: audit },
        {
          provide: EcpayService,
          useValue: {
            refund: jest.fn().mockResolvedValue({ ok: true, raw: { RtnCode: '1' } }),
          },
        },
      ],
    }).compile();
    service = module.get(RefundsService);
  });

  describe('request', () => {
    it('rejects refund exceeding paid amount', async () => {
      prisma.payment.findUnique.mockResolvedValue({
        id: 'p1',
        amount: new Prisma.Decimal(1000),
        status: PaymentStatus.SUCCESS,
        refunds: [{ status: RefundStatus.COMPLETED, amount: new Prisma.Decimal(800) }],
        invoice: null,
      });
      await expect(
        service.request({ paymentId: 'p1', amount: 300, reason: 'test' }, 'admin'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('allows partial refund within remaining balance', async () => {
      prisma.payment.findUnique.mockResolvedValue({
        id: 'p1',
        amount: new Prisma.Decimal(1000),
        status: PaymentStatus.SUCCESS,
        refunds: [{ status: RefundStatus.COMPLETED, amount: new Prisma.Decimal(300) }],
        invoice: null,
      });
      prisma.refund.create.mockImplementation(({ data }: any) =>
        Promise.resolve({ id: 'r1', ...data }),
      );
      const res = await service.request(
        { paymentId: 'p1', amount: 500, reason: 'partial' },
        'admin',
      );
      expect(res.id).toBe('r1');
    });

    it('rejects when payment is not SUCCESS', async () => {
      prisma.payment.findUnique.mockResolvedValue({
        id: 'p1',
        amount: new Prisma.Decimal(1000),
        status: PaymentStatus.PENDING,
        refunds: [],
        invoice: null,
      });
      await expect(
        service.request({ paymentId: 'p1', amount: 100, reason: 'x' }, 'admin'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('approve', () => {
    it('marks payment REFUNDED when refunding full amount', async () => {
      prisma.refund.findUnique.mockResolvedValue({
        id: 'r1',
        paymentId: 'p1',
        amount: new Prisma.Decimal(1000),
        status: RefundStatus.PENDING,
        payment: { id: 'p1', amount: new Prisma.Decimal(1000), externalTxnId: 'T1', invoice: null },
      });
      prisma.refund.update.mockResolvedValue({ id: 'r1' });
      prisma.refund.aggregate.mockResolvedValue({ _sum: { amount: new Prisma.Decimal(1000) } });

      await service.approve('r1', 'admin');

      expect(prisma.payment.update).toHaveBeenCalledWith({
        where: { id: 'p1' },
        data: { status: PaymentStatus.REFUNDED },
      });
    });

    it('marks payment PARTIAL_REFUND when only part is refunded', async () => {
      prisma.refund.findUnique.mockResolvedValue({
        id: 'r1',
        paymentId: 'p1',
        amount: new Prisma.Decimal(400),
        status: RefundStatus.PENDING,
        payment: { id: 'p1', amount: new Prisma.Decimal(1000), externalTxnId: 'T1', invoice: null },
      });
      prisma.refund.update.mockResolvedValue({ id: 'r1' });
      prisma.refund.aggregate.mockResolvedValue({ _sum: { amount: new Prisma.Decimal(400) } });

      await service.approve('r1', 'admin');

      expect(prisma.payment.update).toHaveBeenCalledWith({
        where: { id: 'p1' },
        data: { status: PaymentStatus.PARTIAL_REFUND },
      });
    });

    it('creates ALLOWANCE invoice when original invoice ISSUED', async () => {
      prisma.refund.findUnique.mockResolvedValue({
        id: 'r1',
        paymentId: 'p1',
        amount: new Prisma.Decimal(1000),
        status: RefundStatus.PENDING,
        payment: {
          id: 'p1',
          amount: new Prisma.Decimal(1000),
          externalTxnId: 'T1',
          invoice: {
            id: 'inv1',
            status: InvoiceStatus.ISSUED,
            carrierType: 'MOBILE',
            carrierId: '/ABC1234',
            buyerIdentifier: null,
            buyerName: null,
          },
        },
      });
      prisma.refund.update.mockResolvedValue({ id: 'r1' });
      prisma.refund.aggregate.mockResolvedValue({ _sum: { amount: new Prisma.Decimal(1000) } });

      await service.approve('r1', 'admin');

      expect(prisma.invoice.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: InvoiceStatus.ALLOWANCE,
            paymentId: 'p1',
            carrierType: 'MOBILE',
          }),
        }),
      );
    });

    it('rejects approving non-pending refund', async () => {
      prisma.refund.findUnique.mockResolvedValue({
        id: 'r1',
        paymentId: 'p1',
        amount: new Prisma.Decimal(100),
        status: RefundStatus.COMPLETED,
        payment: { id: 'p1', amount: new Prisma.Decimal(1000), invoice: null },
      });
      await expect(service.approve('r1', 'admin')).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('reject', () => {
    it('rejects a pending refund and appends audit log', async () => {
      prisma.refund.findUnique.mockResolvedValue({
        id: 'r1',
        status: RefundStatus.PENDING,
        reasonDetail: 'orig',
      });
      prisma.refund.update.mockResolvedValue({ id: 'r1', status: RefundStatus.REJECTED });
      await service.reject('r1', 'duplicate request', 'admin');
      expect(prisma.refund.update).toHaveBeenCalled();
      expect(audit.record).toHaveBeenCalled();
    });
  });
});
