import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { AppEvent, PaymentSucceededEvent } from '@/events/events.types';
import { EcpayService } from '@/modules/integrations/ecpay/ecpay.service';
import { PrismaService } from '@/prisma/prisma.service';
import { AuditLogService } from './audit-log.service';
import {
  CheckoutDto,
  MarkSucceededDto,
} from './dto/payments.dto';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
    private readonly audit: AuditLogService,
    @Inject(forwardRef(() => EcpayService)) private readonly ecpay: EcpayService,
  ) {}

  async checkout(dto: CheckoutDto, userId: string | null) {
    if (dto.idempotencyKey) {
      const existing = await this.prisma.payment.findUnique({
        where: { idempotencyKey: dto.idempotencyKey },
        include: { items: true, invoice: true },
      });
      if (existing) return existing;
    }

    const member = await this.prisma.member.findUnique({ where: { id: dto.memberId } });
    if (!member) throw new NotFoundException('Member not found');

    const total = dto.items.reduce(
      (sum, item) => sum + item.unitPrice * item.quantity,
      0,
    );
    if (total <= 0) throw new BadRequestException('Total amount must be > 0');

    const merchantTradeNo = this.generateMerchantTradeNo();

    const payment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.payment.create({
        data: {
          memberId: dto.memberId,
          amount: new Prisma.Decimal(total),
          method: dto.method as PaymentMethod,
          status: PaymentStatus.PENDING,
          merchantTradeNo,
          idempotencyKey: dto.idempotencyKey,
          items: {
            create: dto.items.map((item) => ({
              itemType: item.itemType,
              referenceId: item.referenceId,
              description: item.description,
              quantity: item.quantity,
              unitPrice: new Prisma.Decimal(item.unitPrice),
              membershipId: item.membershipId,
            })),
          },
        },
        include: { items: true },
      });

      if (dto.carrier) {
        const zero = new Prisma.Decimal(0);
        await tx.invoice.create({
          data: {
            paymentId: created.id,
            carrierType: dto.carrier.carrierType,
            carrierId: dto.carrier.carrierId,
            buyerIdentifier: dto.carrier.buyerIdentifier,
            buyerName: dto.carrier.buyerName,
            donateNpoBan: dto.carrier.donateNpoBan,
            salesAmount: zero,
            taxAmount: zero,
            totalAmount: new Prisma.Decimal(total),
            status: InvoiceStatus.PENDING,
          },
        });
      }

      await this.audit.record(
        {
          userId,
          action: 'payment.created',
          entityType: 'Payment',
          entityId: created.id,
          diff: { amount: total, items: dto.items.length } as Prisma.InputJsonValue,
        },
        tx,
      );

      return created;
    });

    this.logger.log(`Checkout created: ${payment.id} (${merchantTradeNo})`);
    return payment;
  }

  /** Return ECPay hidden-form params for PENDING credit-card payments. */
  async buildEcpayForm(id: string) {
    const payment = await this.findOne(id);
    if (payment.status !== PaymentStatus.PENDING) {
      throw new BadRequestException(`Payment is ${payment.status}; only PENDING can be redirected`);
    }
    if (payment.method !== PaymentMethod.CREDIT_CARD) {
      throw new BadRequestException(`Only CREDIT_CARD payments use ECPay checkout`);
    }
    return this.ecpay.buildCheckoutParams({
      merchantTradeNo: payment.merchantTradeNo,
      amount: Number(payment.amount),
      items: payment.items.map((it) => ({
        description: it.description,
        quantity: it.quantity,
        unitPrice: Number(it.unitPrice),
      })),
    });
  }

  async findOne(id: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { id },
      include: { items: true, invoice: true, refunds: true },
    });
    if (!payment) throw new NotFoundException('Payment not found');
    return payment;
  }

  async findByMerchantTradeNo(merchantTradeNo: string) {
    return this.prisma.payment.findUnique({
      where: { merchantTradeNo },
      include: { items: true },
    });
  }

  async markSucceeded(id: string, dto: MarkSucceededDto) {
    const payment = await this.findOne(id);
    if (payment.status === PaymentStatus.SUCCESS) return payment;
    if (payment.status !== PaymentStatus.PENDING) {
      throw new BadRequestException(`Cannot mark ${payment.status} as SUCCESS`);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const p = await tx.payment.update({
        where: { id },
        data: {
          status: PaymentStatus.SUCCESS,
          externalTxnId: dto.externalTxnId,
          paidAt: dto.paidAt ? new Date(dto.paidAt) : new Date(),
          rawResponse: dto.rawResponse as Prisma.InputJsonValue | undefined,
        },
        include: { items: true },
      });
      await this.audit.record(
        {
          action: 'payment.succeeded',
          entityType: 'Payment',
          entityId: p.id,
          diff: { externalTxnId: dto.externalTxnId } as Prisma.InputJsonValue,
        },
        tx,
      );
      return p;
    });

    const membershipIds = updated.items
      .map((it) => it.membershipId)
      .filter((v): v is string => !!v);

    const payload: PaymentSucceededEvent = {
      paymentId: updated.id,
      memberId: updated.memberId,
      amount: Number(updated.amount),
      membershipIds,
    };
    this.events.emit(AppEvent.PaymentSucceeded, payload);
    return updated;
  }

  async markFailed(id: string, rawResponse?: Record<string, unknown>) {
    const payment = await this.findOne(id);
    if (payment.status !== PaymentStatus.PENDING) {
      throw new BadRequestException(`Cannot mark ${payment.status} as FAILED`);
    }
    const updated = await this.prisma.payment.update({
      where: { id },
      data: {
        status: PaymentStatus.FAILED,
        rawResponse: rawResponse as Prisma.InputJsonValue | undefined,
      },
    });
    this.events.emit(AppEvent.PaymentFailed, { paymentId: id });
    return updated;
  }

  private generateMerchantTradeNo(): string {
    const ts = Date.now().toString(36).toUpperCase();
    const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
    return `GYM${ts}${rand}`.slice(0, 20);
  }
}
