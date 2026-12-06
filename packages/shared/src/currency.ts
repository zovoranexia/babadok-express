/**
 * Money is carried as integers in each currency's minor unit:
 *   USD → cents,  IDR → whole rupiah (IDR has no practical minor unit).
 * Fares are authored in USD cents (base currency); IDR is derived with the active
 * rate (mid-market feed, or an admin-defined override — see `fx_rates` table).
 */

export type Currency = "USD" | "IDR";

export interface FxRate {
  /** Rupiah per 1 US dollar. */
  idrPerUsd: number;
  source: "mid-market" | "admin-override" | "fallback";
  asOf: string; // ISO
}

/** IDR is rounded to the nearest Rp 500 so prices look like prices, not floating-point accidents. */
export function roundIdr(idr: number, step = 500): number {
  return Math.round(idr / step) * step;
}

export function usdCentsToIdr(usdCents: number, rate: FxRate): number {
  return roundIdr((usdCents / 100) * rate.idrPerUsd);
}

export function idrToUsdCents(idr: number, rate: FxRate): number {
  return Math.round((idr / rate.idrPerUsd) * 100);
}

export function formatUsd(usdCents: number, locale = "en-US"): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(usdCents / 100);
}

export function formatIdr(idr: number, locale = "id-ID"): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(idr);
}

export interface DualPrice {
  usdCents: number;
  idr: number;
  usdLabel: string;
  idrLabel: string;
}

export function dualPrice(usdCents: number, rate: FxRate): DualPrice {
  const idr = usdCentsToIdr(usdCents, rate);
  return { usdCents, idr, usdLabel: formatUsd(usdCents), idrLabel: formatIdr(idr) };
}

export function formatRate(rate: FxRate): string {
  return `1 USD = ${new Intl.NumberFormat("id-ID").format(rate.idrPerUsd)} IDR`;
}

/**
 * Split checkout: the traveller (or a group) may pay part in IDR (QRIS/VA/e-wallet) and
 * part in USD (card / TL bank). The USD portion is settled first; the remainder is
 * converted at the quote's rate. The rate is FROZEN on the booking at quote time so the
 * ledger always reconciles, whichever way the traveller splits.
 */
export interface SplitQuote {
  totalUsdCents: number;
  usdPortionCents: number;
  idrPortion: number;
  rate: FxRate;
}

export function splitCheckout(totalUsdCents: number, usdPortionCents: number, rate: FxRate): SplitQuote {
  if (!Number.isInteger(usdPortionCents) || usdPortionCents < 0 || usdPortionCents > totalUsdCents) {
    throw new RangeError("usdPortionCents must be an integer between 0 and the total");
  }
  const remainderUsd = totalUsdCents - usdPortionCents;
  return {
    totalUsdCents,
    usdPortionCents,
    idrPortion: remainderUsd === 0 ? 0 : usdCentsToIdr(remainderUsd, rate),
    rate,
  };
}
