import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  AppEvent,
  BookingCreatedEvent,
  MembershipSuspendedEvent,
  PaymentSucceededEvent,
} from '@/events/events.types';
import { PrismaService } from '@/prisma/prisma.service';
import { NotificationsService } from './notifications.service';

@Injectable()
export class NotificationsHandler {
  private readonly logger = new Logger(NotificationsHandler.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly prisma: PrismaService,
  ) {}

  @OnEvent(AppEvent.MembershipExpiringSoon)
  async onExpiring(e: { membershipId: string; memberId: string; daysLeft: number }) {
    const m = await this.prisma.membership.findUnique({
      where: { id: e.membershipId },
      include: { plan: true },
    });
    if (!m) return;
    await this.notifications.send({
      to: e.memberId,
      channels: ['LINE', 'EMAIL'],
      template: 'membership.expiring_soon',
      variables: {
        daysLeft: e.daysLeft,
        planName: m.plan.name,
        endDate: m.endDate.toISOString().slice(0, 10),
        renewUrl: '/admin/#/memberships',
      },
    });
  }

  @OnEvent(AppEvent.MembershipSuspended)
  async onSuspended(e: MembershipSuspendedEvent) {
    await this.notifications.send({
      to: e.memberId,
      channels: ['LINE', 'EMAIL'],
      template: 'membership.suspended',
      variables: {
        startDate: e.startDate.toISOString().slice(0, 10),
        reason: e.reason,
      },
    });
  }

  @OnEvent(AppEvent.MembershipResumed)
  async onResumed(e: { membershipId: string }) {
    const m = await this.prisma.membership.findUnique({ where: { id: e.membershipId } });
    if (!m) return;
    await this.notifications.send({
      to: m.memberId,
      channels: ['LINE', 'EMAIL'],
      template: 'membership.resumed',
      variables: { endDate: m.endDate.toISOString().slice(0, 10) },
    });
  }

  @OnEvent(AppEvent.BookingCreated)
  async onBooked(e: BookingCreatedEvent) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: e.bookingId },
      include: { classInstance: true },
    });
    if (!booking) return;
    const template =
      booking.status === 'WAITLIST' ? 'booking.waitlisted' : 'booking.confirmed';
    await this.notifications.send({
      to: e.memberId,
      channels: ['LINE'],
      template,
      variables: {
        className: booking.classInstance.name,
        startTime: booking.classInstance.startTime.toISOString(),
        position: booking.waitlistPosition ?? 0,
      },
    });
  }

  @OnEvent(AppEvent.BookingNoShow)
  async onNoShow(e: { bookingId: string; memberId: string }) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: e.bookingId },
      include: { classInstance: true },
    });
    if (!booking) return;
    await this.notifications.send({
      to: e.memberId,
      channels: ['LINE', 'EMAIL'],
      template: 'booking.no_show',
      variables: {
        className: booking.classInstance.name,
        startTime: booking.classInstance.startTime.toISOString(),
      },
    });
  }

  @OnEvent('booking.promoted')
  async onPromoted(e: { bookingId: string; memberId: string }) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: e.bookingId },
      include: { classInstance: true },
    });
    if (!booking) return;
    await this.notifications.send({
      to: e.memberId,
      channels: ['LINE', 'EMAIL'],
      template: 'booking.promoted',
      variables: {
        className: booking.classInstance.name,
        startTime: booking.classInstance.startTime.toISOString(),
      },
    });
  }

  @OnEvent(AppEvent.PaymentSucceeded)
  async onPaymentSucceeded(e: PaymentSucceededEvent) {
    const payment = await this.prisma.payment.findUnique({ where: { id: e.paymentId } });
    if (!payment) return;
    await this.notifications.send({
      to: e.memberId,
      channels: ['LINE', 'EMAIL'],
      template: 'payment.succeeded',
      variables: {
        amount: Number(payment.amount),
        tradeNo: payment.merchantTradeNo,
      },
    });
  }

  @OnEvent(AppEvent.PaymentFailed)
  async onPaymentFailed(e: { paymentId: string }) {
    const payment = await this.prisma.payment.findUnique({ where: { id: e.paymentId } });
    if (!payment) return;
    await this.notifications.send({
      to: payment.memberId,
      channels: ['LINE', 'EMAIL'],
      template: 'payment.failed',
      variables: { amount: Number(payment.amount) },
    });
  }

  @OnEvent('subscription.failed.finally')
  async onSubscriptionFinallyFailed(e: { subscriptionId: string }) {
    const sub = await this.prisma.subscription.findUnique({
      where: { id: e.subscriptionId },
      include: { plan: true },
    });
    if (!sub) return;
    await this.notifications.send({
      to: sub.memberId,
      channels: ['LINE', 'EMAIL'],
      template: 'subscription.failed.finally',
      variables: { planName: sub.plan.name },
    });
  }
}
