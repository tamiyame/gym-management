import { z } from 'zod';

export const GoogleCallbackSchema = z.object({
  code: z.string().min(1),
  state: z.string().min(1),
  scope: z.string().optional(),
  error: z.string().optional(),
});
export type GoogleCallbackDto = z.infer<typeof GoogleCallbackSchema>;
