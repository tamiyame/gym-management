import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import {
  InvoiceStatus,
  PaymentStatus,
  Prisma,
  RefundStatus,
} from '@prisma/client';
import { EcpayService } from '@/modules/integrations/ecpay/ecpay.service';
import { PrismaService } from '@/prisma/prisma.service';
import { AuditLogService } from './audit-log.service';
import { RefundRequestDto } from './dto/refunds.dto';

@Injectable()
export class RefundsService {
  private readonly logger = new Logger(RefundsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    @Inject(forwardRef(() => EcpayService)) private readonly ecpay: EcpayService,
  ) {}

  async request(dto: RefundRequestDto, userId: string | null) {
    const payment = await this.prisma.payment.findUnique({
      where: { id: dto.paymentId },
      include: { refunds: true, invoice: true },
    });
    if (!payment) throw new NotFoundException('Payment not found');

    if (
      payment.status !== PaymentStatus.SUCCESS &&
      payment.status !== PaymentStatus.PARTIAL_REFUND
    ) {
      throw new BadRequestException(
        'Only SUCCESS or PARTIAL_REFUND payments can be refunded',
      );
    }

    const committed = payment.refunds
      .filter((r) => r.status === RefundStatus.COMPLETED || r.status === RefundStatus.PENDING || r.status === RefundStatus.APPROVED)
      .reduce((sum, r) => sum + Number(r.amount), 0);
    if (committed + dto.amount > Number(payment.amount)) {
      throw new BadRequestException(
        `Refund amount exceeds paid amount. Paid ${payment.amount}, already reserved ${committed}`,
      );
    }

    const refund = await this.prisma.$transaction(async (tx) => {
      const r = await tx.refund.create({
        data: {
          paymentId: dto.paymentId,
          amount: new Prisma.Decimal(dto.amount),
          reason: dto.reason,
          reasonDetail: dto.reasonDetail,
          status: RefundStatus.PENDING,
        },
      });
      await this.audit.record(
        {
          userId,
          action: 'refund.requested',
          entityType: 'Refund',
          entityId: r.id,
          diff: { amount: dto.amount, reason: dto.reason } as Prisma.InputJsonValue,
        },
        tx,
      );
      return r;
    });
    return refund;
  }

  async approve(refundId: string, userId: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const refund = await tx.refund.findUnique({
        where: { id: refundId },
        include: { payment: { include: { invoice: true } } },
      });
      if (!refund) throw new NotFoundException('Refund not found');
      if (refund.status !== RefundStatus.PENDING) {
        throw new BadRequestException(`Cannot approve ${refund.status} refund`);
      }

      // Call ECPay credit-card refund if original txn was processed via ECPay.
      if (refund.payment.externalTxnId) {
        const refundTradeNo = `REF${Date.now().toString(36).toUpperCase()}${refund.id.slice(0, 6)}`;
        const result = await this.ecpay.refund(
          refund.payment.externalTxnId,
          Number(refund.amount),
          refundTradeNo,
        );
        if (!result.ok) {
          throw new BadRequestException(
            `ECPay refund failed: ${JSON.stringify(result.raw)}`,
          );
        }
      }

      // If invoice was issued, record an ALLOWANCE invoice locally.
      // (Real ECPay allowance issue API call is similar to issue-invoice; kept local here.)
      if (
        refund.payment.invoice &&
        refund.payment.invoice.status === InvoiceStatus.ISSUED
      ) {
        await tx.invoice.create({
          data: {
            paymentId: refund.paymentId,
            carrierType: refund.payment.invoice.carrierType,
            carrierId: refund.payment.invoice.carrierId,
            buyerIdentifier: refund.payment.invoice.buyerIdentifier,
            buyerName: refund.payment.invoice.buyerName,
            salesAmount: refund.amount,
            taxAmount: new Prisma.Decimal(0),
            totalAmount: refund.amount,
            status: InvoiceStatus.ALLOWANCE,
          },
        });
      }

      const updated = await tx.refund.update({
        where: { id: refundId },
        data: {
          status: RefundStatus.COMPLETED,
          refundedAt: new Date(),
          approvedById: userId,
        },
      });

      const totalRefunded = await tx.refund.aggregate({
        where: { paymentId: refund.paymentId, status: RefundStatus.COMPLETED },
        _sum: { amount: true },
      });
      const refunded = Number(totalRefunded._sum.amount ?? 0);
      const paid = Number(refund.payment.amount);
      const newPaymentStatus =
        refunded >= paid ? PaymentStatus.REFUNDED : PaymentStatus.PARTIAL_REFUND;

      await tx.payment.update({
        where: { id: refund.paymentId },
        data: { status: newPaymentStatus },
      });

      await this.audit.record(
        {
          userId,
          action: 'refund.approved',
          entityType: 'Refund',
          entityId: refundId,
          diff: {
            amount: Number(refund.amount),
            paymentId: refund.paymentId,
            newPaymentStatus,
          } as Prisma.InputJsonValue,
        },
        tx,
      );

      this.logger.log(
        `Refund ${refundId} approved, payment ${refund.paymentId} -> ${newPaymentStatus}`,
      );
      return updated;
    });
  }

  async reject(refundId: string, reason: string, userId: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const refund = await tx.refund.findUnique({ where: { id: refundId } });
      if (!refund) throw new NotFoundException('Refund not found');
      if (refund.status !== RefundStatus.PENDING) {
        throw new BadRequestException(`Cannot reject ${refund.status} refund`);
      }
      const updated = await tx.refund.update({
        where: { id: refundId },
        data: {
          status: RefundStatus.REJECTED,
          reasonDetail: refund.reasonDetail
            ? `${refund.reasonDetail}\n[REJECT] ${reason}`
            : `[REJECT] ${reason}`,
          approvedById: userId,
        },
      });
      await this.audit.record(
        {
          userId,
          action: 'refund.rejected',
          entityType: 'Refund',
          entityId: refundId,
          diff: { reason } as Prisma.InputJsonValue,
        },
        tx,
      );
      return updated;
    });
  }

  async findOne(id: string) {
    const refund = await this.prisma.refund.findUnique({
      where: { id },
      include: { payment: true, approvedBy: true },
    });
    if (!refund) throw new NotFoundException('Refund not found');
    return refund;
  }

  async listByPayment(paymentId: string) {
    return this.prisma.refund.findMany({
      where: { paymentId },
      orderBy: { createdAt: 'desc' },
    });
  }
}
