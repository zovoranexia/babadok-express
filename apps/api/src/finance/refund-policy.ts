import type { Currency } from "./ledger";

/**
 * Cancellation & change policy (business rules — edit here, one place):
 *
 *   ≥ 48 h before departure   refund 90 %  (10 % admin fee)
 *   24 – 48 h                 refund 50 %
 *   < 24 h or departed        no refund
 *
 *   Reschedule: free, once per booking, up to 24 h before departure, same route & class.
 */
export const REFUND_TIERS = [
  { minHours: 48, percent: 90 },
  { minHours: 24, percent: 50 },
] as const;

export const RESCHEDULE_MIN_HOURS = 24;
export const RESCHEDULE_MAX_PER_BOOKING = 1;

export const hoursUntil = (departsAtIso: string, now: Date): number => (new Date(departsAtIso).getTime() - now.getTime()) / 3_600_000;

export function refundPercent(departsAtIso: string, now: Date): number {
  const h = hoursUntil(departsAtIso, now);
  for (const t of REFUND_TIERS) if (h >= t.minHours) return t.percent;
  return 0;
}

export function canReschedule(departsAtIso: string, now: Date, rescheduledCount: number): boolean {
  return hoursUntil(departsAtIso, now) >= RESCHEDULE_MIN_HOURS && rescheduledCount < RESCHEDULE_MAX_PER_BOOKING;
}

export interface PaymentLike {
  id: string;
  currency: Currency;
  amountMinor: number;
}

/** Refund each captured payment in ITS OWN currency, pro-rata — USD stays USD, IDR stays IDR. Floors, so the house never over-refunds. */
export function computeRefunds(payments: PaymentLike[], percent: number): Array<{ paymentId: string; currency: Currency; refundMinor: number }> {
  return payments
    .map((p) => ({ paymentId: p.id, currency: p.currency, refundMinor: Math.floor((p.amountMinor * percent) / 100) }))
    .filter((r) => r.refundMinor > 0);
}
