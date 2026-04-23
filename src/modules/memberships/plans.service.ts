import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { CreatePlanDto, ListPlansQueryDto, UpdatePlanDto } from './dto/plans.dto';

@Injectable()
export class PlansService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreatePlanDto) {
    return this.prisma.plan.create({
      data: {
        ...dto,
        price: new Prisma.Decimal(dto.price),
      },
    });
  }

  async findAll(query: ListPlansQueryDto) {
    return this.prisma.plan.findMany({
      where: {
        ...(query.isActive !== undefined && { isActive: query.isActive }),
        ...(query.type && { type: query.type }),
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async findOne(id: string) {
    const plan = await this.prisma.plan.findUnique({ where: { id } });
    if (!plan) throw new NotFoundException('Plan not found');
    return plan;
  }

  async update(id: string, dto: UpdatePlanDto) {
    await this.findOne(id);
    return this.prisma.plan.update({
      where: { id },
      data: {
        ...dto,
        ...(dto.price !== undefined && { price: new Prisma.Decimal(dto.price) }),
      },
    });
  }
}
