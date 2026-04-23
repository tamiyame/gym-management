import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Queue } from 'bullmq';
import {
  AppEvent,
  BookingCancelledEvent,
  BookingCreatedEvent,
} from '@/events/events.types';
import { PrismaService } from '@/prisma/prisma.service';
import { INTEGRATIONS_QUEUE } from './calendar-sync.processor';

@Injectable()
export class CalendarSyncHandler {
  private readonly logger = new Logger(CalendarSyncHandler.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(INTEGRATIONS_QUEUE) private readonly queue: Queue,
  ) {}

  @OnEvent(AppEvent.BookingCreated)
  async onBookingCreated(event: BookingCreatedEvent) {
    await this.queue.add(
      'calendar-create',
      { bookingId: event.bookingId },
      {
        attempts: 5,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: true,
        removeOnFail: false,
      },
    );
    this.logger.log(`Enqueued calendar-create for booking ${event.bookingId}`);
  }

  @OnEvent(AppEvent.BookingCancelled)
  async onBookingCancelled(event: BookingCancelledEvent) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: event.bookingId },
      include: { classInstance: true },
    });
    if (!booking?.googleEventId) return;
    await this.queue.add(
      'calendar-delete',
      {
        bookingId: booking.id,
        classInstanceId: booking.classInstanceId,
        googleEventId: booking.googleEventId,
        coachId: booking.classInstance.coachId,
      },
      {
        attempts: 5,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: true,
        removeOnFail: false,
      },
    );
    this.logger.log(`Enqueued calendar-delete for booking ${event.bookingId}`);
  }
}
