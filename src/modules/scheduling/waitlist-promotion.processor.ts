import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BookingStatus } from '@prisma/client';
import { Job } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';
import { SCHEDULING_QUEUE } from './bookings.service';

interface PromoteJob {
  classInstanceId: string;
}

@Processor(SCHEDULING_QUEUE)
export class WaitlistPromotionProcessor extends WorkerHost {
  private readonly logger = new Logger(WaitlistPromotionProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
  ) {
    super();
  }

  async process(job: Job<PromoteJob>) {
    if (job.name !== 'promote-waitlist') return;

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT 1 FROM class_instances WHERE id = ${job.data.classInstanceId}::uuid FOR UPDATE
      `;
      const ci = await tx.classInstance.findUnique({
        where: { id: job.data.classInstanceId },
      });
      if (!ci || ci.bookedCount >= ci.capacity) return;

      const first = await tx.booking.findFirst({
        where: { classInstanceId: ci.id, status: BookingStatus.WAITLIST },
        orderBy: { waitlistPosition: 'asc' },
        include: { membership: { include: { plan: true } } },
      });
      if (!first) return;

      await tx.booking.update({
        where: { id: first.id },
        data: {
          status: BookingStatus.CONFIRMED,
          waitlistPosition: null,
          sessionDeducted: first.membership?.plan.type !== 'TIME_BASED',
        },
      });

      await tx.classInstance.update({
        where: { id: ci.id },
        data: {
          bookedCount: { increment: 1 },
          waitlistCount: { decrement: 1 },
        },
      });

      if (
        first.membership &&
        first.membership.plan.type !== 'TIME_BASED' &&
        first.membership.remainingSessions !== null
      ) {
        await tx.membership.update({
          where: { id: first.membership.id },
          data: { remainingSessions: { decrement: 1 } },
        });
      }

      await tx.$executeRaw`
        UPDATE bookings SET waitlist_position = waitlist_position - 1
        WHERE class_instance_id = ${ci.id}::uuid AND status = 'WAITLIST'
      `;

      this.events.emit('booking.promoted', {
        bookingId: first.id,
        memberId: first.memberId,
      });
      this.logger.log(`Promoted booking ${first.id} in class ${ci.id}`);
    });
  }
}
