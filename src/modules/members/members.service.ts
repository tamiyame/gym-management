import { Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { MemberStatus, Prisma } from '@prisma/client';
import { AppEvent, MemberCreatedEvent } from '@/events/events.types';
import { PrismaService } from '@/prisma/prisma.service';
import {
  CreateMemberDto,
  ListMembersQueryDto,
  UpdateHealthProfileDto,
  UpdateMemberDto,
} from './dto/members.dto';

@Injectable()
export class MembersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
  ) {}

  async create(dto: CreateMemberDto) {
    const memberNo = await this.generateMemberNo();
    const member = await this.prisma.member.create({
      data: {
        memberNo,
        name: dto.name,
        phone: dto.phone,
        email: dto.email,
        dob: dto.dob ? new Date(dto.dob) : undefined,
        gender: dto.gender,
        emergencyContact: dto.emergencyContact ?? undefined,
        healthProfile: dto.healthProfile ?? undefined,
        notes: dto.notes,
      },
    });

    const payload: MemberCreatedEvent = { memberId: member.id };
    this.events.emit(AppEvent.MemberCreated, payload);
    return member;
  }

  async findAll(params: ListMembersQueryDto) {
    const { page, limit, status, search } = params;
    const where: Prisma.MemberWhereInput = {
      ...(status && { status }),
      ...(search && {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { phone: { contains: search } },
          { memberNo: { contains: search, mode: 'insensitive' } },
        ],
      }),
    };

    const [total, items] = await this.prisma.$transaction([
      this.prisma.member.count({ where }),
      this.prisma.member.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return { total, items, page, limit };
  }

  async findOne(id: string) {
    const member = await this.prisma.member.findUnique({ where: { id } });
    if (!member) throw new NotFoundException('Member not found');
    return member;
  }

  async update(id: string, dto: UpdateMemberDto) {
    await this.findOne(id);
    return this.prisma.member.update({
      where: { id },
      data: {
        ...dto,
        dob: dto.dob ? new Date(dto.dob) : undefined,
        emergencyContact: dto.emergencyContact ?? undefined,
        healthProfile: dto.healthProfile ?? undefined,
      },
    });
  }

  async updateStatus(id: string, status: MemberStatus) {
    await this.findOne(id);
    return this.prisma.member.update({ where: { id }, data: { status } });
  }

  async updateHealthProfile(id: string, dto: UpdateHealthProfileDto) {
    await this.findOne(id);
    return this.prisma.member.update({
      where: { id },
      data: { healthProfile: dto },
    });
  }

  private async generateMemberNo(): Promise<string> {
    const count = await this.prisma.member.count();
    return `M${String(count + 1).padStart(5, '0')}`;
  }
}
