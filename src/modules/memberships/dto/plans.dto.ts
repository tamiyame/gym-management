import { z } from 'zod';

const PlanTypeEnum = z.enum(['TIME_BASED', 'SESSION_BASED', 'PT_PACKAGE', 'GROUP_PACKAGE']);
const ClassTypeEnum = z.enum(['ONE_ON_ONE', 'SMALL_GROUP', 'LARGE_GROUP']);

export const CreatePlanSchema = z.object({
  name: z.string().min(1).max(100),
  type: PlanTypeEnum,
  price: z.coerce.number().nonnegative(),
  durationDays: z.coerce.number().int().positive().optional(),
  sessionCount: z.coerce.number().int().positive().optional(),
  allowedClassTypes: z.array(ClassTypeEnum).default([]),
  minAdvanceHours: z.coerce.number().int().nonnegative().optional(),
  cancelDeadlineHours: z.coerce.number().int().nonnegative().default(24),
  maxSuspendDaysYearly: z.coerce.number().int().nonnegative().default(30),
  isActive: z.boolean().default(true),
  description: z.string().max(2000).optional(),
});
export type CreatePlanDto = z.infer<typeof CreatePlanSchema>;

export const UpdatePlanSchema = CreatePlanSchema.partial();
export type UpdatePlanDto = z.infer<typeof UpdatePlanSchema>;

export const ListPlansQuerySchema = z.object({
  isActive: z
    .union([z.literal('true'), z.literal('false'), z.boolean()])
    .transform((v) => (typeof v === 'boolean' ? v : v === 'true'))
    .optional(),
  type: PlanTypeEnum.optional(),
});
export type ListPlansQueryDto = z.infer<typeof ListPlansQuerySchema>;
