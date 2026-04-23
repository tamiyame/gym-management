import { z } from 'zod';

const ClassTypeEnum = z.enum(['ONE_ON_ONE', 'SMALL_GROUP', 'LARGE_GROUP']);

export const CreateCommissionRuleSchema = z.object({
  coachId: z.string().uuid(),
  classType: ClassTypeEnum,
  ruleType: z.enum(['FIXED', 'PERCENTAGE', 'TIERED']),
  value: z.coerce.number().nonnegative(),
  effectiveFrom: z.string().datetime(),
  effectiveTo: z.string().datetime().optional(),
});
export type CreateCommissionRuleDto = z.infer<typeof CreateCommissionRuleSchema>;

export const ListCommissionsQuerySchema = z.object({
  coachId: z.string().uuid().optional(),
  period: z
    .string()
    .regex(/^\d{4}-\d{2}$/, 'Format must be YYYY-MM')
    .optional(),
  status: z.enum(['PENDING', 'APPROVED', 'PAID']).optional(),
});
export type ListCommissionsQueryDto = z.infer<typeof ListCommissionsQuerySchema>;
