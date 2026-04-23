import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Public } from '@/common/decorators/public.decorator';
import { Roles } from '@/common/decorators/roles.decorator';
import { RolesGuard } from '@/common/guards/roles.guard';
import { ZodValidationPipe } from '@/common/pipes/zod-validation.pipe';
import { ClassTemplatesService } from './class-templates.service';
import {
  CreateClassTemplateDto,
  CreateClassTemplateSchema,
  UpdateClassTemplateDto,
  UpdateClassTemplateSchema,
} from './dto/class-templates.dto';

@ApiTags('class-templates')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('classes/templates')
export class ClassTemplatesController {
  constructor(private readonly templates: ClassTemplatesService) {}

  @Public()
  @Get()
  findAll() {
    return this.templates.findAll();
  }

  @Public()
  @Get(':id')
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.templates.findOne(id);
  }

  @Post()
  @Roles(UserRole.ADMIN)
  create(@Body(new ZodValidationPipe(CreateClassTemplateSchema)) dto: CreateClassTemplateDto) {
    return this.templates.create(dto);
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN)
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(UpdateClassTemplateSchema)) dto: UpdateClassTemplateDto,
  ) {
    return this.templates.update(id, dto);
  }
}
