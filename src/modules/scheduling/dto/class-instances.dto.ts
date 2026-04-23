import { z } from 'zod';

const ClassTypeEnum = z.enum(['ONE_ON_ONE', 'SMALL_GROUP', 'LARGE_GROUP']);

export const CreateClassInstanceSchema = z
  .object({
    templateId: z.string().uuid().optional(),
    coachId: z.string().uuid(),
    name: z.string().min(1).max(100),
    classType: ClassTypeEnum,
    startTime: z.string().datetime(),
    endTime: z.string().datetime(),
    capacity: z.coerce.number().int().positive(),
  })
  .refine((d) => new Date(d.endTime) > new Date(d.startTime), {
    message: 'endTime must be after startTime',
    path: ['endTime'],
  });
export type CreateClassInstanceDto = z.infer<typeof CreateClassInstanceSchema>;

export const UpdateClassInstanceSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  startTime: z.string().datetime().optional(),
  endTime: z.string().datetime().optional(),
  capacity: z.coerce.number().int().positive().optional(),
  status: z.enum(['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']).optional(),
  cancelReason: z.string().max(500).optional(),
});
export type UpdateClassInstanceDto = z.infer<typeof UpdateClassInstanceSchema>;

export const ListClassInstancesQuerySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  coachId: z.string().uuid().optional(),
  classType: ClassTypeEnum.optional(),
  status: z.enum(['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']).optional(),
});
export type ListClassInstancesQueryDto = z.infer<typeof ListClassInstancesQuerySchema>;

export const AvailabilityQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD'),
});
export type AvailabilityQueryDto = z.infer<typeof AvailabilityQuerySchema>;
