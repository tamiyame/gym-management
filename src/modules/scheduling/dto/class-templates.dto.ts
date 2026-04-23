import { z } from 'zod';

const ClassTypeEnum = z.enum(['ONE_ON_ONE', 'SMALL_GROUP', 'LARGE_GROUP']);
const PlanTypeEnum = z.enum(['TIME_BASED', 'SESSION_BASED', 'PT_PACKAGE', 'GROUP_PACKAGE']);

export const CreateClassTemplateSchema = z.object({
  name: z.string().min(1).max(100),
  classType: ClassTypeEnum,
  defaultCapacity: z.coerce.number().int().positive(),
  durationMinutes: z.coerce.number().int().positive(),
  defaultPrice: z.coerce.number().nonnegative().optional(),
  requiredPlanTypes: z.array(PlanTypeEnum).default([]),
  description: z.string().max(2000).optional(),
  isActive: z.boolean().default(true),
});
export type CreateClassTemplateDto = z.infer<typeof CreateClassTemplateSchema>;

export const UpdateClassTemplateSchema = CreateClassTemplateSchema.partial();
export type UpdateClassTemplateDto = z.infer<typeof UpdateClassTemplateSchema>;
