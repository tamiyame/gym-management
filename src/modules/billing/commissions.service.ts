import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import {
  BookingStatus,
  ClassType,
  CommissionRule,
  CommissionStatus,
  Prisma,
} from '@prisma/client';
import { format, subMonths } from 'date-fns';
import { PrismaService } from '@/prisma/prisma.service';
import { AuditLogService } from './audit-log.service';
import {
  CreateCommissionRuleDto,
  ListCommissionsQueryDto,
} from './dto/commissions.dto';

interface ClassCompletedEvent {
  classInstanceId: string;
}

@Injectable()
export class CommissionsService {
  private readonly logger = new Logger(CommissionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  async createRule(dto: CreateCommissionRuleDto) {
    const coach = await this.prisma.coach.findUnique({ where: { id: dto.coachId } });
    if (!coach) throw new NotFoundException('Coach not found');
    return this.prisma.commissionRule.create({
      data: {
        coachId: dto.coachId,
        classType: dto.classType,
        ruleType: dto.ruleType,
        value: new Prisma.Decimal(dto.value),
        effectiveFrom: new Date(dto.effectiveFrom),
        effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
      },
    });
  }

  @OnEvent('class.completed')
  async onClassCompleted(event: ClassCompletedEvent) {
    await this.generateForClass(event.classInstanceId);
  }

  async generateForClass(classInstanceId: string) {
    const existing = await this.prisma.commissionRecord.findFirst({
      where: { classInstanceId },
    });
    if (existing) {
      this.logger.log(`Commission already generated for class ${classInstanceId}`);
      return existing;
    }

    const ci = await this.prisma.classInstance.findUnique({
      where: { id: classInstanceId },
      include: {
        bookings: {
          where: { status: BookingStatus.ATTENDED },
          include: { membership: { include: { plan: true } } },
        },
      },
    });
    if (!ci) throw new NotFoundException('Class instance not found');

    const rule = await this.getActiveRule(ci.coachId, ci.classType, ci.startTime);
    if (!rule) {
      this.logger.warn(`No commission rule for coach ${ci.coachId} / ${ci.classType}`);
      return null;
    }

    const attendees = ci.bookings.length;
    const computed = this.computeAmount(
      rule,
      attendees,
      ci.bookings.map((b) => Number(b.membership?.plan.price ?? 0)),
    );

    return this.prisma.commissionRecord.create({
      data: {
        coachId: ci.coachId,
        classInstanceId: ci.id,
        amount: new Prisma.Decimal(computed.amount),
        calculationDetail: computed.detail as Prisma.InputJsonValue,
        period: format(ci.startTime, 'yyyy-MM'),
      },
    });
  }

  computeAmount(
    rule: CommissionRule,
    attendees: number,
    prices: number[],
  ): { amount: number; detail: Record<string, unknown> } {
    switch (rule.ruleType) {
      case 'FIXED':
        return {
          amount: Number(rule.value),
          detail: { rule: 'FIXED', value: Number(rule.value), attendees },
        };
      case 'PERCENTAGE': {
        const revenue = prices.reduce((sum, p) => sum + p, 0);
        const amount = (revenue * Number(rule.value)) / 100;
        return {
          amount,
          detail: { rule: 'PERCENTAGE', percent: Number(rule.value), revenue, attendees },
        };
      }
      case 'TIERED':
        return {
          amount: Number(rule.value) * attendees,
          detail: { rule: 'TIERED', perHead: Number(rule.value), attendees },
        };
      default:
        return { amount: 0, detail: { rule: 'UNKNOWN' } };
    }
  }

  @Cron('0 10 1 * *', { timeZone: 'Asia/Taipei' })
  async monthlySettlement() {
    const lastMonth = format(subMonths(new Date(), 1), 'yyyy-MM');
    const result = await this.prisma.commissionRecord.updateMany({
      where: { period: lastMonth, status: CommissionStatus.PENDING },
      data: { status: CommissionStatus.APPROVED },
    });
    this.logger.log(`Monthly settlement for ${lastMonth}: ${result.count} records APPROVED`);
    return result;
  }

  async markPaid(id: string, userId: string | null) {
    const record = await this.prisma.commissionRecord.findUnique({ where: { id } });
    if (!record) throw new NotFoundException('Commission record not found');
    if (record.status !== CommissionStatus.APPROVED) {
      throw new BadRequestException(`Cannot pay ${record.status} commission`);
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const r = await tx.commissionRecord.update({
        where: { id },
        data: { status: CommissionStatus.PAID, settledAt: new Date() },
      });
      await this.audit.record(
        {
          userId,
          action: 'commission.paid',
          entityType: 'CommissionRecord',
          entityId: id,
          diff: { amount: Number(r.amount) } as Prisma.InputJsonValue,
        },
        tx,
      );
      return r;
    });
    return updated;
  }

  async list(query: ListCommissionsQueryDto) {
    return this.prisma.commissionRecord.findMany({
      where: {
        ...(query.coachId && { coachId: query.coachId }),
        ...(query.period && { period: query.period }),
        ...(query.status && { status: query.status }),
      },
      include: { coach: { select: { id: true, name: true } } },
      orderBy: [{ period: 'desc' }, { createdAt: 'desc' }],
    });
  }

  private async getActiveRule(
    coachId: string,
    classType: ClassType,
    when: Date,
  ): Promise<CommissionRule | null> {
    return this.prisma.commissionRule.findFirst({
      where: {
        coachId,
        classType,
        effectiveFrom: { lte: when },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: when } }],
      },
      orderBy: { effectiveFrom: 'desc' },
    });
  }
}
