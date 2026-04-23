import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { MembershipStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import { AppEvent, PaymentSucceededEvent } from '@/events/events.types';
import { PrismaService } from '@/prisma/prisma.service';

export const BILLING_QUEUE = 'billing';

@Injectable()
export class BillingEventHandler {
  private readonly logger = new Logger(BillingEventHandler.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(BILLING_QUEUE) private readonly queue: Queue,
  ) {}

  @OnEvent(AppEvent.PaymentSucceeded)
  async onPaymentSucceeded(event: PaymentSucceededEvent) {
    const items = await this.prisma.paymentItem.findMany({
      where: { paymentId: event.paymentId },
    });

    for (const item of items) {
      if (!item.membershipId) continue;
      const m = await this.prisma.membership.findUnique({ where: { id: item.membershipId } });
      if (!m) continue;
      if (m.status === MembershipStatus.PENDING) {
        await this.prisma.membership.update({
          where: { id: item.membershipId },
          data: { status: MembershipStatus.ACTIVE },
        });
        this.logger.log(`Activated membership ${item.membershipId} via payment ${event.paymentId}`);
      }
    }

    await this.queue.add(
      'issue-invoice',
      { paymentId: event.paymentId },
      { attempts: 3, removeOnComplete: true },
    );
  }
}
