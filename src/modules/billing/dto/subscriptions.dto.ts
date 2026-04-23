import { z } from 'zod';

export const CreateSubscriptionSchema = z.object({
  memberId: z.string().uuid(),
  membershipId: z.string().uuid(),
  planId: z.string().uuid(),
  nextChargeDate: z.string().datetime(),
  ecpayCreditToken: z.string().optional(),
});
export type CreateSubscriptionDto = z.infer<typeof CreateSubscriptionSchema>;

export const UpdateSubscriptionStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'PAUSED', 'CANCELLED']),
});
export type UpdateSubscriptionStatusDto = z.infer<typeof UpdateSubscriptionStatusSchema>;
