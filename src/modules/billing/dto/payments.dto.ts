import { z } from 'zod';

const CarrierEnum = z.enum(['MEMBER', 'MOBILE', 'CITIZEN', 'DONATE', 'PAPER']);

export const CheckoutItemSchema = z.object({
  itemType: z.enum(['MEMBERSHIP', 'RENEWAL', 'PRODUCT', 'LATE_FEE']),
  referenceId: z.string().uuid().optional(),
  description: z.string().min(1).max(200),
  quantity: z.coerce.number().int().positive().default(1),
  unitPrice: z.coerce.number().nonnegative(),
  membershipId: z.string().uuid().optional(),
});
export type CheckoutItemDto = z.infer<typeof CheckoutItemSchema>;

export const CheckoutSchema = z.object({
  memberId: z.string().uuid(),
  method: z.enum(['CREDIT_CARD', 'ATM', 'LINE_PAY', 'CASH', 'BANK_TRANSFER']).default('CREDIT_CARD'),
  items: z.array(CheckoutItemSchema).min(1),
  idempotencyKey: z.string().min(1).max(64).optional(),
  carrier: z
    .object({
      carrierType: CarrierEnum,
      carrierId: z.string().max(64).optional(),
      buyerIdentifier: z.string().regex(/^\d{8}$/, '統編必須 8 位').optional(),
      buyerName: z.string().max(100).optional(),
      donateNpoBan: z.string().max(64).optional(),
    })
    .optional(),
});
export type CheckoutDto = z.infer<typeof CheckoutSchema>;

export const MarkSucceededSchema = z.object({
  externalTxnId: z.string().optional(),
  paidAt: z.string().datetime().optional(),
  rawResponse: z.record(z.any()).optional(),
});
export type MarkSucceededDto = z.infer<typeof MarkSucceededSchema>;
