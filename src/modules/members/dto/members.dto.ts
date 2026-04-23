import { z } from 'zod';

const HealthProfileSchema = z.object({
  parqAnswers: z.record(z.boolean()).optional(),
  injuries: z.array(z.string()).optional(),
  medications: z.array(z.string()).optional(),
  chronicConditions: z.array(z.string()).optional(),
});

export const CreateMemberSchema = z.object({
  name: z.string().min(1).max(50),
  phone: z.string().regex(/^09\d{8}$/, 'Invalid TW mobile'),
  email: z.string().email().optional(),
  dob: z.string().datetime().optional(),
  gender: z.enum(['M', 'F', 'OTHER']).optional(),
  emergencyContact: z
    .object({
      name: z.string(),
      phone: z.string(),
      relation: z.string(),
    })
    .optional(),
  healthProfile: HealthProfileSchema.optional(),
  notes: z.string().max(2000).optional(),
});
export type CreateMemberDto = z.infer<typeof CreateMemberSchema>;

export const UpdateMemberSchema = CreateMemberSchema.partial();
export type UpdateMemberDto = z.infer<typeof UpdateMemberSchema>;

export const UpdateStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'INACTIVE', 'BLACKLISTED']),
});
export type UpdateStatusDto = z.infer<typeof UpdateStatusSchema>;

export const UpdateHealthProfileSchema = HealthProfileSchema;
export type UpdateHealthProfileDto = z.infer<typeof UpdateHealthProfileSchema>;

export const ListMembersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['ACTIVE', 'INACTIVE', 'BLACKLISTED']).optional(),
  search: z.string().optional(),
});
export type ListMembersQueryDto = z.infer<typeof ListMembersQuerySchema>;
