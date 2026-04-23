import { z } from 'zod';

export const ScanQrSchema = z.object({
  token: z.string().min(8).max(64),
  deviceId: z.string().min(1).max(64).default('default'),
  location: z.string().max(100).optional(),
});
export type ScanQrDto = z.infer<typeof ScanQrSchema>;

export const ManualCheckInSchema = z.object({
  memberId: z.string().uuid(),
  method: z.enum(['MANUAL', 'NFC_CARD']).default('MANUAL'),
  deviceId: z.string().min(1).max(64).default('staff-terminal'),
  location: z.string().max(100).optional(),
});
export type ManualCheckInDto = z.infer<typeof ManualCheckInSchema>;

export const AttendanceReportQuerySchema = z.object({
  from: z.string().datetime(),
  to: z.string().datetime(),
  memberId: z.string().uuid().optional(),
  coachId: z.string().uuid().optional(),
});
export type AttendanceReportQueryDto = z.infer<typeof AttendanceReportQuerySchema>;
