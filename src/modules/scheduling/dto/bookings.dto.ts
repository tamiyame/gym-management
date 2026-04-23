import { z } from 'zod';

export const CreateBookingSchema = z.object({
  memberId: z.string().uuid(),
  classInstanceId: z.string().uuid(),
  membershipId: z.string().uuid().optional(),
});
export type CreateBookingDto = z.infer<typeof CreateBookingSchema>;

export const CancelBookingSchema = z.object({
  reason: z.string().max(500).optional(),
});
export type CancelBookingDto = z.infer<typeof CancelBookingSchema>;

export const RescheduleBookingSchema = z.object({
  newClassInstanceId: z.string().uuid(),
});
export type RescheduleBookingDto = z.infer<typeof RescheduleBookingSchema>;
