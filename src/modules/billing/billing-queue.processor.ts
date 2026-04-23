import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger, forwardRef } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  SubscriptionStatus,
} from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { addDays } from 'date-fns';
import { EcpayService } from '@/modules/integrations/ecpay/ecpay.service';
import { PrismaService } from '@/prisma/prisma.service';
import { BILLING_QUEUE } from './billing-event.handler';

interface SubscriptionChargeJob {
  subscriptionId: string;
}
interface IssueInvoiceJob {
  paymentId: string;
}

@Processor(BILLING_QUEUE)
export class BillingQueueProcessor extends WorkerHost {
  private readonly logger = new Logger(BillingQueueProcessor.name);
  private readonly maxRetries = 3;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
    @Inject(forwardRef(() => EcpayService)) private readonly ecpay: EcpayService,
    @InjectQueue(BILLING_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  async process(job: Job) {
    switch (job.name) {
      case 'subscription-charge':
        return this.handleCharge(job as Job<SubscriptionChargeJob>);
      case 'issue-invoice':
        return this.handleInvoice(job as Job<IssueInvoiceJob>);
      default:
        this.logger.warn(`Unknown billing job ${job.name}`);
    }
  }

  private async handleCharge(job: Job<SubscriptionChargeJob>) {
    const sub = await this.prisma.subscription.findUnique({
      where: { id: job.data.subscriptionId },
      include: { plan: true, membership: true },
    });
    if (!sub || sub.status !== SubscriptionStatus.ACTIVE) {
      this.logger.log(`Skip charge ${job.data.subscriptionId}: not ACTIVE`);
      return;
    }
    if (!sub.ecpayCreditToken) {
      this.logger.error(`Subscription ${sub.id} has no credit token`);
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: { failedAttempts: { increment: 1 }, status: SubscriptionStatus.FAILED },
      });
      return;
    }

    const merchantTradeNo = `REC${Date.now().toString(36).toUpperCase()}${sub.id.slice(0, 6)}`;
    try {
      const result = await this.ecpay.chargeRecurring(
        sub.ecpayCreditToken,
        Number(sub.plan.price),
        merchantTradeNo,
      );

      await this.prisma.$transaction(async (tx) => {
        const payment = await tx.payment.create({
          data: {
            memberId: sub.memberId,
            amount: sub.plan.price,
            method: PaymentMethod.CREDIT_CARD,
            status: PaymentStatus.SUCCESS,
            merchantTradeNo,
            externalTxnId: result.tradeNo,
            paidAt: result.paidAt,
            rawResponse: result.raw as Prisma.InputJsonValue,
            items: {
              create: [
                {
                  itemType: 'RENEWAL',
                  description: `${sub.plan.name} 自動續約`,
                  quantity: 1,
                  unitPrice: sub.plan.price,
                  membershipId: sub.membershipId,
                },
              ],
            },
          },
        });
        if (sub.plan.durationDays) {
          await tx.membership.update({
            where: { id: sub.membershipId },
            data: { endDate: addDays(sub.membership.endDate, sub.plan.durationDays) },
          });
        }
        await tx.subscription.update({
          where: { id: sub.id },
          data: {
            lastChargedAt: new Date(),
            nextChargeDate: sub.plan.durationDays
              ? addDays(sub.nextChargeDate, sub.plan.durationDays)
              : sub.nextChargeDate,
            failedAttempts: 0,
          },
        });
        await this.queue.add('issue-invoice', { paymentId: payment.id }, { attempts: 3 });
      });
      this.logger.log(`Recurring charge OK for sub ${sub.id}`);
    } catch (e) {
      this.logger.error(`Recurring charge failed for sub ${sub.id}: ${(e as Error).message}`);
      const nextAttempts = sub.failedAttempts + 1;
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: { failedAttempts: nextAttempts },
      });
      if (nextAttempts >= this.maxRetries) {
        await this.prisma.subscription.update({
          where: { id: sub.id },
          data: { status: SubscriptionStatus.FAILED },
        });
        this.events.emit('subscription.failed.finally', { subscriptionId: sub.id });
      } else {
        await this.queue.add(
          'subscription-charge',
          { subscriptionId: sub.id },
          { delay: 24 * 3_600_000, attempts: 1 },
        );
      }
    }
  }

  private async handleInvoice(job: Job<IssueInvoiceJob>) {
    const payment = await this.prisma.payment.findUnique({
      where: { id: job.data.paymentId },
      include: { items: true, invoice: true, member: true },
    });
    if (!payment) {
      this.logger.warn(`Invoice: payment ${job.data.paymentId} not found`);
      return;
    }
    if (payment.invoice?.status === InvoiceStatus.ISSUED) {
      this.logger.log(`Invoice for ${payment.id} already ISSUED`);
      return;
    }
    if (!payment.invoice) {
      this.logger.log(
        `No PENDING invoice recorded for payment ${payment.id}; skipping (caller must create pending invoice with carrier info)`,
      );
      return;
    }

    try {
      const salesAmount = Math.round(Number(payment.amount) / 1.05);
      const taxAmount = Number(payment.amount) - salesAmount;
      const result = await this.ecpay.issueInvoice({
        paymentId: payment.id,
        relateNumber: payment.merchantTradeNo,
        carrierType: payment.invoice.carrierType,
        carrierId: payment.invoice.carrierId ?? undefined,
        buyerIdentifier: payment.invoice.buyerIdentifier ?? undefined,
        buyerName: payment.invoice.buyerName ?? undefined,
        donateNpoBan: payment.invoice.donateNpoBan ?? undefined,
        items: payment.items.map((it) => ({
          description: it.description,
          quantity: it.quantity,
          unitPrice: Number(it.unitPrice),
        })),
        totalAmount: Number(payment.amount),
        salesAmount,
        taxAmount,
      });

      await this.prisma.invoice.update({
        where: { id: payment.invoice.id },
        data: {
          status: InvoiceStatus.ISSUED,
          invoiceNumber: result.invoiceNumber,
          randomCode: result.randomCode,
          issuedAt: result.issuedAt,
          salesAmount: new Prisma.Decimal(salesAmount),
          taxAmount: new Prisma.Decimal(taxAmount),
          totalAmount: payment.amount,
          ecpayInvoiceId: result.invoiceNumber,
          rawResponse: result.raw as Prisma.InputJsonValue,
        },
      });
      this.logger.log(`Invoice ${result.invoiceNumber} issued for payment ${payment.id}`);
    } catch (e) {
      this.logger.error(`Invoice issue failed for ${payment.id}: ${(e as Error).message}`);
      throw e;
    }
  }
}
