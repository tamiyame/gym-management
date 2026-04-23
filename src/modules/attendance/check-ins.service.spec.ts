import { BadRequestException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { BookingStatus, CheckInMethod, MemberStatus } from '@prisma/client';
import { AppEvent } from '@/events/events.types';
import { PrismaService } from '@/prisma/prisma.service';
import { CheckInsService } from './check-ins.service';
import { QrTokenService } from './qr-token.service';

describe('CheckInsService', () => {
  let service: CheckInsService;
  let prisma: any;
  let qr: { generate: jest.Mock; consume: jest.Mock };
  let events: { emit: jest.Mock };

  const activeMember = {
    id: 'mb1',
    status: MemberStatus.ACTIVE,
    memberships: [
      { id: 'mem1', status: 'ACTIVE', endDate: new Date(Date.now() + 86_400_000), plan: { type: 'SESSION_BASED' } },
    ],
  };

  beforeEach(async () => {
    prisma = {
      member: { findUnique: jest.fn(), findFirst: jest.fn() },
      booking: { findFirst: jest.fn(), update: jest.fn() },
      checkIn: { create: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
      $transaction: jest.fn(async (fn: any) => fn(prisma)),
    };
    qr = { generate: jest.fn(), consume: jest.fn() };
    events = { emit: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CheckInsService,
        { provide: PrismaService, useValue: prisma },
        { provide: QrTokenService, useValue: qr },
        { provide: EventEmitter2, useValue: events },
      ],
    }).compile();
    service = module.get(CheckInsService);
  });

  describe('scanQr', () => {
    it('rejects expired/unknown token', async () => {
      qr.consume.mockResolvedValue(null);
      await expect(service.scanQr('bad', 'd1')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('creates check-in and flips booking to ATTENDED when within ±30min of start', async () => {
      qr.consume.mockResolvedValue('mb1');
      prisma.member.findUnique.mockResolvedValue(activeMember);
      prisma.booking.findFirst.mockResolvedValue({
        id: 'bk1',
        classInstanceId: 'ci1',
        classInstance: { coachId: 'co1', startTime: new Date() },
      });
      prisma.checkIn.create.mockResolvedValue({ id: 'ck1' });

      const ci = await service.scanQr('valid', 'd1', 'gate-A');

      expect(ci.id).toBe('ck1');
      expect(prisma.booking.update).toHaveBeenCalledWith({
        where: { id: 'bk1' },
        data: { status: BookingStatus.ATTENDED },
      });
      expect(events.emit).toHaveBeenCalledWith(
        AppEvent.AttendanceRecorded,
        expect.objectContaining({ bookingId: 'bk1', classInstanceId: 'ci1', coachId: 'co1' }),
      );
    });

    it('walk-in: creates check-in without booking link when no booking matches window', async () => {
      qr.consume.mockResolvedValue('mb1');
      prisma.member.findUnique.mockResolvedValue(activeMember);
      prisma.booking.findFirst.mockResolvedValue(null);
      prisma.checkIn.create.mockResolvedValue({ id: 'ck1' });

      await service.scanQr('valid', 'd1');

      expect(prisma.checkIn.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          method: CheckInMethod.QR,
          bookingId: undefined,
        }),
      });
      expect(events.emit).not.toHaveBeenCalled();
    });

    it('rejects when member is not ACTIVE', async () => {
      qr.consume.mockResolvedValue('mb1');
      prisma.member.findUnique.mockResolvedValue({
        ...activeMember,
        status: MemberStatus.BLACKLISTED,
      });
      await expect(service.scanQr('v', 'd')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects when no active membership', async () => {
      qr.consume.mockResolvedValue('mb1');
      prisma.member.findUnique.mockResolvedValue({ ...activeMember, memberships: [] });
      await expect(service.scanQr('v', 'd')).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('manualCheckIn', () => {
    it('handles NFC_CARD method', async () => {
      prisma.member.findUnique.mockResolvedValue(activeMember);
      prisma.booking.findFirst.mockResolvedValue(null);
      prisma.checkIn.create.mockResolvedValue({ id: 'ck2', method: 'NFC_CARD' });

      await service.manualCheckIn('mb1', CheckInMethod.NFC_CARD, 'reader-1', 'gate-B');

      expect(prisma.checkIn.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          method: CheckInMethod.NFC_CARD,
          deviceId: 'reader-1',
          location: 'gate-B',
        }),
      });
    });
  });

  describe('checkOut', () => {
    it('refuses to check out twice', async () => {
      prisma.checkIn.findUnique.mockResolvedValue({ id: 'ck1', checkedOutAt: new Date() });
      await expect(service.checkOut('ck1')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('updates checkedOutAt', async () => {
      prisma.checkIn.findUnique.mockResolvedValue({ id: 'ck1', checkedOutAt: null });
      prisma.checkIn.update.mockResolvedValue({ id: 'ck1', checkedOutAt: new Date() });
      const r = await service.checkOut('ck1');
      expect(r.checkedOutAt).toBeTruthy();
    });
  });

  describe('generateQrForUser', () => {
    it('resolves member from user id then generates', async () => {
      prisma.member.findFirst.mockResolvedValue({ id: 'mb1' });
      qr.generate.mockResolvedValue({ token: 'tk', expiresIn: 15 });
      const r = await service.generateQrForUser('u1');
      expect(prisma.member.findFirst).toHaveBeenCalledWith({ where: { userId: 'u1' } });
      expect(qr.generate).toHaveBeenCalledWith('mb1');
      expect(r.token).toBe('tk');
    });
  });
});
