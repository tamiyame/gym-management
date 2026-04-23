import { z } from 'zod';

export const RefundRequestSchema = z.object({
  paymentId: z.string().uuid(),
  amount: z.coerce.number().positive(),
  reason: z.string().min(1).max(200),
  reasonDetail: z.string().max(2000).optional(),
});
export type RefundRequestDto = z.infer<typeof RefundRequestSchema>;

export const RejectRefundSchema = z.object({
  reason: z.string().min(1).max(500),
});
export type RejectRefundDto = z.infer<typeof RejectRefundSchema>;
