import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  BookingStatus,
  CheckInMethod,
  MemberStatus,
} from '@prisma/client';
import { addMinutes } from 'date-fns';
import { AppEvent } from '@/events/events.types';
import { PrismaService } from '@/prisma/prisma.service';
import { QrTokenService } from './qr-token.service';

@Injectable()
export class CheckInsService {
  private readonly logger = new Logger(CheckInsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly qrToken: QrTokenService,
    private readonly events: EventEmitter2,
  ) {}

  async generateQrForUser(userId: string) {
    const member = await this.prisma.member.findFirst({ where: { userId } });
    if (!member) throw new NotFoundException('No member record linked to this user');
    return this.qrToken.generate(member.id);
  }

  async generateQrForMember(memberId: string) {
    return this.qrToken.generate(memberId);
  }

  async scanQr(token: string, deviceId: string, location?: string) {
    const memberId = await this.qrToken.consume(token);
    if (!memberId) throw new BadRequestException('QR token expired or already used');
    return this.performCheckIn(memberId, CheckInMethod.QR, deviceId, location);
  }

  async manualCheckIn(
    memberId: string,
    method: CheckInMethod,
    deviceId: string,
    location?: string,
  ) {
    return this.performCheckIn(memberId, method, deviceId, location);
  }

  async checkOut(checkInId: string) {
    const existing = await this.prisma.checkIn.findUnique({ where: { id: checkInId } });
    if (!existing) throw new NotFoundException('Check-in not found');
    if (existing.checkedOutAt) {
      throw new BadRequestException('Already checked out');
    }
    return this.prisma.checkIn.update({
      where: { id: checkInId },
      data: { checkedOutAt: new Date() },
    });
  }

  private async performCheckIn(
    memberId: string,
    method: CheckInMethod,
    deviceId: string,
    location?: string,
  ) {
    const member = await this.prisma.member.findUnique({
      where: { id: memberId },
      include: {
        memberships: {
          where: { status: 'ACTIVE', endDate: { gte: new Date() } },
          include: { plan: true },
        },
      },
    });
    if (!member) throw new NotFoundException('Member not found');

    if (member.status !== MemberStatus.ACTIVE) {
      throw new BadRequestException(`Member ${member.status.toLowerCase()}`);
    }
    if (member.memberships.length === 0) {
      throw new BadRequestException('No active membership');
    }

    const now = new Date();
    const windowStart = addMinutes(now, -30);
    const windowEnd = addMinutes(now, 30);

    const booking = await this.prisma.booking.findFirst({
      where: {
        memberId,
        status: BookingStatus.CONFIRMED,
        classInstance: { startTime: { gte: windowStart, lte: windowEnd } },
      },
      include: { classInstance: true },
      orderBy: { classInstance: { startTime: 'asc' } },
    });

    const checkIn = await this.prisma.$transaction(async (tx) => {
      const ci = await tx.checkIn.create({
        data: {
          memberId,
          bookingId: booking?.id,
          method,
          deviceId,
          location,
        },
      });

      if (booking) {
        await tx.booking.update({
          where: { id: booking.id },
          data: { status: BookingStatus.ATTENDED },
        });
      }
      return ci;
    });

    if (booking) {
      this.events.emit(AppEvent.AttendanceRecorded, {
        memberId,
        bookingId: booking.id,
        classInstanceId: booking.classInstanceId,
        coachId: booking.classInstance.coachId,
      });
      this.logger.log(`Check-in ${checkIn.id} linked to booking ${booking.id}`);
    } else {
      this.logger.log(`Check-in ${checkIn.id} (walk-in, no booking match)`);
    }
    return checkIn;
  }
}
