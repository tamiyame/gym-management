import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { MembershipStatus, Prisma } from '@prisma/client';
import { addDays, endOfDay, startOfDay } from 'date-fns';
import { AppEvent } from '@/events/events.types';
import { PrismaService } from '@/prisma/prisma.service';
import {
  CreateMembershipDto,
  ExpiringQueryDto,
  RenewMembershipDto,
} from './dto/memberships.dto';

@Injectable()
export class MembershipsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
  ) {}

  async create(dto: CreateMembershipDto) {
    const plan = await this.prisma.plan.findUnique({ where: { id: dto.planId } });
    if (!plan) throw new NotFoundException('Plan not found');
    if (!plan.isActive) throw new BadRequestException('Plan is not active');

    const member = await this.prisma.member.findUnique({ where: { id: dto.memberId } });
    if (!member) throw new NotFoundException('Member not found');

    return this.prisma.$transaction(async (tx) => {
      const startDate = new Date(dto.startDate);
      const endDate = plan.durationDays
        ? addDays(startDate, plan.durationDays)
        : addDays(startDate, 365);

      const membership = await tx.membership.create({
        data: {
          memberId: dto.memberId,
          planId: plan.id,
          startDate,
          endDate,
          originalEndDate: endDate,
          remainingSessions: plan.sessionCount,
          totalSessions: plan.sessionCount,
          status: dto.activateImmediately
            ? MembershipStatus.ACTIVE
            : MembershipStatus.PENDING,
          autoRenew: dto.autoRenew,
          pricePaid: new Prisma.Decimal(dto.pricePaid ?? plan.price.toNumber()),
          notes: dto.notes,
        },
      });

      if (membership.status === MembershipStatus.ACTIVE) {
        this.events.emit(AppEvent.MembershipActivated, { membershipId: membership.id });
      }
      return membership;
    });
  }

  async findOne(id: string) {
    const m = await this.prisma.membership.findUnique({
      where: { id },
      include: { plan: true, member: true, suspensions: { orderBy: { createdAt: 'desc' } } },
    });
    if (!m) throw new NotFoundException('Membership not found');
    return m;
  }

  async listByMember(memberId: string) {
    return this.prisma.membership.findMany({
      where: { memberId },
      include: { plan: true, suspensions: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async renew(id: string, dto: RenewMembershipDto) {
    const current = await this.findOne(id);
    if (current.status === MembershipStatus.CANCELLED) {
      throw new BadRequestException('Cannot renew a cancelled membership');
    }
    const plan = current.plan;

    const baseDate =
      current.endDate > new Date() ? current.endDate : new Date();
    const newStart = startOfDay(baseDate);
    const newEnd = plan.durationDays
      ? addDays(newStart, plan.durationDays)
      : addDays(newStart, 365);

    return this.prisma.membership.create({
      data: {
        memberId: current.memberId,
        planId: plan.id,
        startDate: newStart,
        endDate: newEnd,
        originalEndDate: newEnd,
        remainingSessions: plan.sessionCount,
        totalSessions: plan.sessionCount,
        status: MembershipStatus.ACTIVE,
        autoRenew: current.autoRenew,
        pricePaid: new Prisma.Decimal(dto.pricePaid ?? plan.price.toNumber()),
        notes: dto.notes,
      },
    });
  }

  async setAutoRenew(id: string, autoRenew: boolean) {
    await this.findOne(id);
    return this.prisma.membership.update({ where: { id }, data: { autoRenew } });
  }

  async expiring(query: ExpiringQueryDto) {
    const target = addDays(new Date(), query.days);
    return this.prisma.membership.findMany({
      where: {
        status: MembershipStatus.ACTIVE,
        endDate: { gte: startOfDay(new Date()), lte: endOfDay(target) },
      },
      include: { member: true, plan: true },
      orderBy: { endDate: 'asc' },
    });
  }
}
