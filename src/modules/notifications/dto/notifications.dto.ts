import { z } from 'zod';

export const ChannelEnum = z.enum(['LINE', 'EMAIL']);
export type Channel = z.infer<typeof ChannelEnum>;

export const SendNotificationSchema = z.object({
  to: z.string().uuid(),
  channels: z.array(ChannelEnum).min(1),
  template: z.string().min(1).max(100),
  variables: z.record(z.any()).default({}),
});
export type SendNotificationDto = z.infer<typeof SendNotificationSchema>;
