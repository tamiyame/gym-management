import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { SubscriptionStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import { startOfDay } from 'date-fns';
import { PrismaService } from '@/prisma/prisma.service';
import { BILLING_QUEUE } from './billing-event.handler';
import { CreateSubscriptionDto } from './dto/subscriptions.dto';

@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(BILLING_QUEUE) private readonly queue: Queue,
  ) {}

  async create(dto: CreateSubscriptionDto) {
    const existing = await this.prisma.subscription.findUnique({
      where: { membershipId: dto.membershipId },
    });
    if (existing) {
      throw new BadRequestException('Subscription already exists for this membership');
    }
    return this.prisma.subscription.create({
      data: {
        memberId: dto.memberId,
        membershipId: dto.membershipId,
        planId: dto.planId,
        nextChargeDate: new Date(dto.nextChargeDate),
        ecpayCreditToken: dto.ecpayCreditToken,
        status: SubscriptionStatus.ACTIVE,
      },
    });
  }

  async cancel(id: string) {
    const sub = await this.prisma.subscription.findUnique({ where: { id } });
    if (!sub) throw new NotFoundException('Subscription not found');
    return this.prisma.subscription.update({
      where: { id },
      data: { status: SubscriptionStatus.CANCELLED },
    });
  }

  async pause(id: string) {
    const sub = await this.prisma.subscription.findUnique({ where: { id } });
    if (!sub) throw new NotFoundException('Subscription not found');
    if (sub.status !== SubscriptionStatus.ACTIVE) {
      throw new BadRequestException('Only ACTIVE subscriptions can be paused');
    }
    return this.prisma.subscription.update({
      where: { id },
      data: { status: SubscriptionStatus.PAUSED },
    });
  }

  async resume(id: string) {
    const sub = await this.prisma.subscription.findUnique({ where: { id } });
    if (!sub) throw new NotFoundException('Subscription not found');
    if (sub.status !== SubscriptionStatus.PAUSED) {
      throw new BadRequestException('Only PAUSED subscriptions can be resumed');
    }
    return this.prisma.subscription.update({
      where: { id },
      data: { status: SubscriptionStatus.ACTIVE },
    });
  }

  async findOne(id: string) {
    const sub = await this.prisma.subscription.findUnique({
      where: { id },
      include: { plan: true, membership: true },
    });
    if (!sub) throw new NotFoundException('Subscription not found');
    return sub;
  }

  async listByMember(memberId: string) {
    return this.prisma.subscription.findMany({
      where: { memberId },
      include: { plan: true, membership: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Cron('0 4 * * *', { timeZone: 'Asia/Taipei' })
  async processDailyCharges() {
    const today = startOfDay(new Date());
    const subs = await this.prisma.subscription.findMany({
      where: { status: SubscriptionStatus.ACTIVE, nextChargeDate: { lte: today } },
      select: { id: true },
    });
    for (const sub of subs) {
      await this.queue.add(
        'subscription-charge',
        { subscriptionId: sub.id },
        { attempts: 1, removeOnComplete: true },
      );
    }
    this.logger.log(`Queued ${subs.length} daily subscription charges`);
  }
}
