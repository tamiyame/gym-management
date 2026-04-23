import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import {
  CreateClassTemplateDto,
  UpdateClassTemplateDto,
} from './dto/class-templates.dto';

@Injectable()
export class ClassTemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateClassTemplateDto) {
    return this.prisma.classTemplate.create({
      data: {
        ...dto,
        defaultPrice:
          dto.defaultPrice !== undefined
            ? new Prisma.Decimal(dto.defaultPrice)
            : null,
      },
    });
  }

  async findAll() {
    return this.prisma.classTemplate.findMany({ orderBy: { createdAt: 'asc' } });
  }

  async findOne(id: string) {
    const t = await this.prisma.classTemplate.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Class template not found');
    return t;
  }

  async update(id: string, dto: UpdateClassTemplateDto) {
    await this.findOne(id);
    return this.prisma.classTemplate.update({
      where: { id },
      data: {
        ...dto,
        ...(dto.defaultPrice !== undefined && {
          defaultPrice: new Prisma.Decimal(dto.defaultPrice),
        }),
      },
    });
  }
}
