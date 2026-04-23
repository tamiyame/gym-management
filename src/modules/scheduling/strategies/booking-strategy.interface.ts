import {
  Booking,
  ClassInstance,
  ClassTemplate,
  Member,
  Membership,
  Plan,
  Prisma,
} from '@prisma/client';

export interface BookingContext {
  member: Member;
  classInstance: ClassInstance & { template: ClassTemplate | null };
  membership: Membership & { plan: Plan };
  now: Date;
}

export interface CancelContext {
  booking: Booking & { classInstance: ClassInstance };
  membership: Membership & { plan: Plan };
  now: Date;
}

export interface CancelResult {
  deductSession: boolean;
  refundPayment: boolean;
  promoteWaitlist: boolean;
}

export interface BookingStrategy {
  validate(ctx: BookingContext): Promise<void>;
  book(ctx: BookingContext, tx: Prisma.TransactionClient): Promise<Booking>;
  cancel(ctx: CancelContext, tx: Prisma.TransactionClient): Promise<CancelResult>;
}
