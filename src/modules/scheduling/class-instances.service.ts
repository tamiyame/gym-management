import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClassInstanceStatus, Prisma } from '@prisma/client';
import { addDays, endOfDay, startOfDay } from 'date-fns';
import { PrismaService } from '@/prisma/prisma.service';
import {
  AvailabilityQueryDto,
  CreateClassInstanceDto,
  ListClassInstancesQueryDto,
  UpdateClassInstanceDto,
} from './dto/class-instances.dto';

@Injectable()
export class ClassInstancesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateClassInstanceDto) {
    const coach = await this.prisma.coach.findUnique({ where: { id: dto.coachId } });
    if (!coach) throw new NotFoundException('Coach not found');
    if (!coach.isActive) throw new BadRequestException('Coach is not active');

    if (dto.templateId) {
      const template = await this.prisma.classTemplate.findUnique({
        where: { id: dto.templateId },
      });
      if (!template) throw new NotFoundException('Template not found');
    }

    try {
      return await this.prisma.classInstance.create({
        data: {
          templateId: dto.templateId,
          coachId: dto.coachId,
          name: dto.name,
          classType: dto.classType,
          startTime: new Date(dto.startTime),
          endTime: new Date(dto.endTime),
          capacity: dto.capacity,
        },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError ||
        (e as Error).message?.toLowerCase().includes('exclusion')
      ) {
        throw new BadRequestException('Coach already booked for this time slot');
      }
      throw e;
    }
  }

  async findAll(query: ListClassInstancesQueryDto) {
    const where: Prisma.ClassInstanceWhereInput = {
      ...(query.coachId && { coachId: query.coachId }),
      ...(query.classType && { classType: query.classType }),
      ...(query.status && { status: query.status }),
      ...((query.from || query.to) && {
        startTime: {
          ...(query.from && { gte: new Date(query.from) }),
          ...(query.to && { lte: new Date(query.to) }),
        },
      }),
    };
    return this.prisma.classInstance.findMany({
      where,
      include: { coach: { select: { id: true, name: true } }, template: true },
      orderBy: { startTime: 'asc' },
    });
  }

  async findOne(id: string) {
    const ci = await this.prisma.classInstance.findUnique({
      where: { id },
      include: { coach: true, template: true, bookings: true },
    });
    if (!ci) throw new NotFoundException('Class instance not found');
    return ci;
  }

  async update(id: string, dto: UpdateClassInstanceDto) {
    const existing = await this.findOne(id);

    if (
      dto.capacity !== undefined &&
      dto.capacity < existing.bookedCount
    ) {
      throw new BadRequestException(
        `Capacity cannot be lower than current bookedCount (${existing.bookedCount})`,
      );
    }

    return this.prisma.classInstance.update({
      where: { id },
      data: {
        ...dto,
        ...(dto.startTime && { startTime: new Date(dto.startTime) }),
        ...(dto.endTime && { endTime: new Date(dto.endTime) }),
      },
    });
  }

  async cancelInstance(id: string, reason?: string) {
    const ci = await this.findOne(id);
    if (ci.status === ClassInstanceStatus.CANCELLED) {
      throw new BadRequestException('Already cancelled');
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.booking.updateMany({
        where: {
          classInstanceId: id,
          status: { in: ['CONFIRMED', 'WAITLIST'] },
        },
        data: { status: 'CANCELLED', cancelReason: 'CLASS_CANCELLED', cancelledAt: new Date() },
      });
      return tx.classInstance.update({
        where: { id },
        data: { status: ClassInstanceStatus.CANCELLED, cancelReason: reason },
      });
    });
  }

  async coachAvailability(coachId: string, query: AvailabilityQueryDto) {
    const day = new Date(`${query.date}T00:00:00+08:00`);
    const coach = await this.prisma.coach.findUnique({ where: { id: coachId } });
    if (!coach) throw new NotFoundException('Coach not found');

    const from = startOfDay(day);
    const to = endOfDay(day);

    const busy = await this.prisma.classInstance.findMany({
      where: {
        coachId,
        status: { in: ['SCHEDULED', 'IN_PROGRESS'] },
        startTime: { gte: from, lte: to },
      },
      select: { id: true, name: true, startTime: true, endTime: true, bookedCount: true, capacity: true },
      orderBy: { startTime: 'asc' },
    });

    return {
      coachId,
      date: query.date,
      busy,
      nextDay: addDays(day, 1).toISOString(),
    };
  }
}
