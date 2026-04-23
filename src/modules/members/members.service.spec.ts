import { NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { AppEvent } from '@/events/events.types';
import { PrismaService } from '@/prisma/prisma.service';
import { MembersService } from './members.service';

describe('MembersService', () => {
  let service: MembersService;
  let prisma: {
    member: {
      count: jest.Mock;
      create: jest.Mock;
      findMany: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
    };
    $transaction: jest.Mock;
  };
  let events: { emit: jest.Mock };

  beforeEach(async () => {
    prisma = {
      member: {
        count: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn(),
    };
    events = { emit: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MembersService,
        { provide: PrismaService, useValue: prisma },
        { provide: EventEmitter2, useValue: events },
      ],
    }).compile();
    service = module.get(MembersService);
  });

  describe('create', () => {
    it('generates memberNo in M00001 format and emits MemberCreated event', async () => {
      prisma.member.count.mockResolvedValue(0);
      prisma.member.create.mockResolvedValue({
        id: 'new-id',
        memberNo: 'M00001',
        name: 'Alice',
        phone: '0912345678',
      });

      const result = await service.create({
        name: 'Alice',
        phone: '0912345678',
      });

      expect(prisma.member.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          memberNo: 'M00001',
          name: 'Alice',
          phone: '0912345678',
        }),
      });
      expect(events.emit).toHaveBeenCalledWith(AppEvent.MemberCreated, {
        memberId: 'new-id',
      });
      expect(result.memberNo).toBe('M00001');
    });

    it('increments memberNo based on existing count', async () => {
      prisma.member.count.mockResolvedValue(41);
      prisma.member.create.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'id', ...data }),
      );
      await service.create({ name: 'Bob', phone: '0911111111' });
      expect(prisma.member.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ memberNo: 'M00042' }) }),
      );
    });
  });

  describe('findAll', () => {
    it('paginates and returns total + items', async () => {
      prisma.$transaction.mockResolvedValue([3, [{ id: '1' }, { id: '2' }]]);
      const res = await service.findAll({ page: 1, limit: 20 });
      expect(res).toEqual({
        total: 3,
        items: [{ id: '1' }, { id: '2' }],
        page: 1,
        limit: 20,
      });
    });

    it('applies status + search filter', async () => {
      prisma.$transaction.mockResolvedValue([0, []]);
      await service.findAll({ page: 1, limit: 20, status: 'ACTIVE', search: 'alice' });
      expect(prisma.$transaction).toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('throws NotFoundException when missing', async () => {
      prisma.member.findUnique.mockResolvedValue(null);
      await expect(service.findOne('x')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('returns the member when found', async () => {
      prisma.member.findUnique.mockResolvedValue({ id: 'x' });
      await expect(service.findOne('x')).resolves.toEqual({ id: 'x' });
    });
  });

  describe('updateStatus', () => {
    it('updates status after existence check', async () => {
      prisma.member.findUnique.mockResolvedValue({ id: 'x' });
      prisma.member.update.mockResolvedValue({ id: 'x', status: 'BLACKLISTED' });
      const res = await service.updateStatus('x', 'BLACKLISTED');
      expect(res.status).toBe('BLACKLISTED');
    });
  });
});
