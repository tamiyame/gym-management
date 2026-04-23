export enum AppEvent {
  MemberCreated = 'member.created',
  MembershipActivated = 'membership.activated',
  MembershipSuspended = 'membership.suspended',
  MembershipResumed = 'membership.resumed',
  MembershipExpiringSoon = 'membership.expiring.soon',
  BookingCreated = 'booking.created',
  BookingCancelled = 'booking.cancelled',
  BookingNoShow = 'booking.no_show',
  PaymentSucceeded = 'payment.succeeded',
  PaymentFailed = 'payment.failed',
  AttendanceRecorded = 'attendance.recorded',
}

export interface MemberCreatedEvent {
  memberId: string;
}

export interface MembershipSuspendedEvent {
  membershipId: string;
  memberId: string;
  startDate: Date;
  endDate: Date | null;
  reason: string;
}

export interface BookingCreatedEvent {
  bookingId: string;
  memberId: string;
  classInstanceId: string;
  coachId: string;
}

export interface BookingCancelledEvent {
  bookingId: string;
  classInstanceId: string;
  cancelledAt: Date;
  wasWaitlisted: boolean;
}

export interface PaymentSucceededEvent {
  paymentId: string;
  memberId: string;
  amount: number;
  membershipIds: string[];
}
