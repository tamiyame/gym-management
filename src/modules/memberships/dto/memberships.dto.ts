import { z } from 'zod';

export const CreateMembershipSchema = z.object({
  memberId: z.string().uuid(),
  planId: z.string().uuid(),
  startDate: z.string().datetime(),
  pricePaid: z.coerce.number().nonnegative().optional(),
  activateImmediately: z.boolean().default(true),
  autoRenew: z.boolean().default(false),
  notes: z.string().max(2000).optional(),
});
export type CreateMembershipDto = z.infer<typeof CreateMembershipSchema>;

export const RenewMembershipSchema = z.object({
  pricePaid: z.coerce.number().nonnegative().optional(),
  notes: z.string().max(2000).optional(),
});
export type RenewMembershipDto = z.infer<typeof RenewMembershipSchema>;

export const UpdateAutoRenewSchema = z.object({
  autoRenew: z.boolean(),
});
export type UpdateAutoRenewDto = z.infer<typeof UpdateAutoRenewSchema>;

export const SuspendMembershipSchema = z
  .object({
    startDate: z.string().datetime(),
    endDate: z.string().datetime().optional(),
    reason: z.enum(['INJURY', 'TRAVEL', 'MEDICAL', 'PERSONAL', 'OTHER']),
    reasonDetail: z.string().max(1000).optional(),
    medicalCertUrl: z.string().url().optional(),
  })
  .refine(
    (data) => data.reason !== 'INJURY' || !!data.medicalCertUrl,
    { message: 'Medical certificate required for injury', path: ['medicalCertUrl'] },
  );
export type SuspendMembershipDto = z.infer<typeof SuspendMembershipSchema>;

export const ExpiringQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(7),
});
export type ExpiringQueryDto = z.infer<typeof ExpiringQuerySchema>;
