import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';
import { GoogleCalendarService } from './google-calendar.service';

export const INTEGRATIONS_QUEUE = 'integrations';

interface CalendarCreateJob {
  bookingId: string;
}
interface CalendarDeleteJob {
  bookingId?: string;
  classInstanceId: string;
  googleEventId: string;
  coachId: string;
}

@Processor(INTEGRATIONS_QUEUE)
export class CalendarSyncProcessor extends WorkerHost {
  private readonly logger = new Logger(CalendarSyncProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly google: GoogleCalendarService,
  ) {
    super();
  }

  async process(job: Job) {
    switch (job.name) {
      case 'calendar-create':
        return this.handleCreate(job as Job<CalendarCreateJob>);
      case 'calendar-delete':
        return this.handleDelete(job as Job<CalendarDeleteJob>);
      default:
        this.logger.warn(`Unknown integrations job ${job.name}`);
    }
  }

  private async handleCreate(job: Job<CalendarCreateJob>) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: job.data.bookingId },
      include: {
        member: true,
        classInstance: { include: { coach: true } },
      },
    });
    if (!booking) {
      this.logger.warn(`Booking ${job.data.bookingId} not found; skipping calendar create`);
      return;
    }
    if (booking.status !== 'CONFIRMED' && booking.status !== 'ATTENDED') {
      this.logger.log(`Booking ${booking.id} not CONFIRMED; skip`);
      return;
    }

    const coach = booking.classInstance.coach;
    if (!coach.googleRefreshToken) {
      this.logger.log(`Coach ${coach.id} has no Google token; skip`);
      return;
    }

    // Already synced — avoid duplicates on retry.
    if (booking.googleEventId) {
      this.logger.log(`Booking ${booking.id} already has googleEventId; skip`);
      return;
    }

    const eventId = await this.google.createEvent(coach.googleRefreshToken, {
      summary: `${booking.classInstance.name} - ${booking.member.name}`,
      start: booking.classInstance.startTime,
      end: booking.classInstance.endTime,
      description: `Member #${booking.member.memberNo}`,
    });

    await this.prisma.booking.update({
      where: { id: booking.id },
      data: { googleEventId: eventId },
    });
    // For one-on-one bookings we also stamp the classInstance so other integrations can read it.
    if (!booking.classInstance.googleEventId) {
      await this.prisma.classInstance.update({
        where: { id: booking.classInstance.id },
        data: { googleEventId: eventId },
      });
    }
  }

  private async handleDelete(job: Job<CalendarDeleteJob>) {
    const coach = await this.prisma.coach.findUnique({ where: { id: job.data.coachId } });
    if (!coach?.googleRefreshToken) {
      this.logger.log(`Coach ${job.data.coachId} disconnected; skip delete`);
      return;
    }
    await this.google.deleteEvent(coach.googleRefreshToken, job.data.googleEventId);
    if (job.data.bookingId) {
      await this.prisma.booking.update({
        where: { id: job.data.bookingId },
        data: { googleEventId: null },
      });
    }
  }
}
