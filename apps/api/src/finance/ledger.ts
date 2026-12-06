/**
 * Double-entry postings for the `ledger_entries` table (db/migrations/001_init.sql). These pure functions build the
 * lines; BookingStore writes them inside the same transaction as the payment, and the database re-checks the balance.
 *
 * Rules (enforced here AND by a deferred constraint trigger + append-only trigger in Postgres):
 *   • every posting balances PER CURRENCY — USD-gateway and IDR-gateway books reconcile independently;
 *   • amounts are integer minor units (USD cents, IDR rupiah);
 *   • entries are append-only — corrections are reversing postings.
 *
 * Accounts used here
 *   GATEWAY_CLEARING     money held at the payment gateway (asset)
 *   OPERATOR_PAYABLE     what we owe the bus operator (liability)
 *   PLATFORM_COMMISSION  our take (revenue)
 */

export type Currency = "USD" | "IDR";
export type LedgerAccount = "GATEWAY_CLEARING" | "OPERATOR_PAYABLE" | "PLATFORM_COMMISSION";

export interface LedgerLine {
  account: LedgerAccount;
  currency: Currency;
  debitMinor: number;
  creditMinor: number;
  memo?: string;
}

const line = (account: LedgerAccount, currency: Currency, debitMinor: number, creditMinor: number, memo?: string): LedgerLine => ({ account, currency, debitMinor, creditMinor, memo });

/** Split an amount into platform commission and operator share. Commission is floored; the operator gets the remainder, so nothing is ever lost to rounding. */
export function splitCommission(amountMinor: number, commissionBps: number): { commission: number; operator: number } {
  if (!Number.isInteger(amountMinor) || amountMinor < 0) throw new RangeError("amount must be a non-negative integer");
  if (!Number.isInteger(commissionBps) || commissionBps < 0 || commissionBps > 10_000) throw new RangeError("commissionBps must be 0..10000");
  const commission = Math.floor((amountMinor * commissionBps) / 10_000);
  return { commission, operator: amountMinor - commission };
}

/** Money in: DR gateway clearing; CR operator payable + platform commission. */
export function paymentLines(currency: Currency, amountMinor: number, commissionBps: number): LedgerLine[] {
  const { commission, operator } = splitCommission(amountMinor, commissionBps);
  return [
    line("GATEWAY_CLEARING", currency, amountMinor, 0, "payment captured"),
    ...(operator > 0 ? [line("OPERATOR_PAYABLE", currency, 0, operator, "operator share")] : []),
    ...(commission > 0 ? [line("PLATFORM_COMMISSION", currency, 0, commission, "commission")] : []),
  ];
}

/** Money out (cancellation refund): reverses the same split, so a retained cancellation fee stays shared in the original ratio. */
export function refundLines(currency: Currency, refundMinor: number, commissionBps: number): LedgerLine[] {
  const { commission, operator } = splitCommission(refundMinor, commissionBps);
  return [
    ...(operator > 0 ? [line("OPERATOR_PAYABLE", currency, operator, 0, "operator share reversed")] : []),
    ...(commission > 0 ? [line("PLATFORM_COMMISSION", currency, commission, 0, "commission reversed")] : []),
    line("GATEWAY_CLEARING", currency, 0, refundMinor, "refund paid out"),
  ];
}

export function imbalance(lines: LedgerLine[]): Partial<Record<Currency, number>> {
  const out: Partial<Record<Currency, number>> = {};
  for (const l of lines) out[l.currency] = (out[l.currency] ?? 0) + l.debitMinor - l.creditMinor;
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== 0)) as Partial<Record<Currency, number>>;
}

