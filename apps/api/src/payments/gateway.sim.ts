import { createHash, randomBytes } from "node:crypto";
import type { Currency } from "../finance/ledger";

/**
 * SIMULATED payment gateway (demo mode). It mimics the shape of Midtrans / Xendit (Indonesia) and
 * Stripe-style card acquirers (international) without moving money and — importantly — WITHOUT
 * ever receiving card numbers: card payments are a redirect/hosted page in real life, so the
 * simulation is just an intent + an outcome. Swap this class for real adapters behind `PaymentGateway`.
 */

/** CASH is taken at the loket (POS) and never goes through the online gateway; its currency is chosen per sale. */
export type PaymentMethod = "QRIS" | "BANK_VA" | "EWALLET" | "CARD" | "TL_BANK" | "CASH";

/** Which currency each online method settles in. Indonesian rails are IDR; international rails are USD. */
export const METHOD_CURRENCY: Record<PaymentMethod, Currency> = {
  QRIS: "IDR",
  BANK_VA: "IDR",
  EWALLET: "IDR",
  CARD: "USD",
  TL_BANK: "USD",
  CASH: "USD",
};

export const VA_BANKS = ["BCA", "MANDIRI", "BNI", "BRI"] as const;
export const EWALLETS = ["GOPAY", "OVO", "DANA", "SHOPEEPAY"] as const;
export const TL_BANKS = ["BNU", "BANCO_MANDIRI_TL", "ANZ_TL", "BNCTL"] as const;

export interface Instructions {
  kind: "QR" | "VA" | "EWALLET" | "REDIRECT";
  /** QRIS: the EMV-style string to render as a QR. */
  qrPayload?: string;
  /** Bank VA number. */
  vaNumber?: string;
  provider?: string;
  /** Hosted-page URL stand-in for card / TL bank. */
  redirectUrl?: string;
  expiresAt: string;
}

export interface Intent {
  id: string;
  method: PaymentMethod;
  currency: Currency;
  amountMinor: number;
  provider?: string;
  instructions: Instructions;
  status: "PENDING" | "CAPTURED" | "FAILED";
  gatewayRef?: string;
  failureReason?: string;
  createdAt: string;
}

const digits = (seed: string, n: number) =>
  BigInt("0x" + createHash("sha256").update(seed).digest("hex")).toString().padEnd(n, "7").slice(0, n);

export function createIntent(input: { bookingRef: string; method: PaymentMethod; amountMinor: number; provider?: string }): Intent {
  const id = `pi_${randomBytes(9).toString("base64url")}`;
  const currency = METHOD_CURRENCY[input.method];
  const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
  let instructions: Instructions;

  switch (input.method) {
    case "QRIS":
      // Not a spec-valid EMV QR — a labelled placeholder that renders as a scannable demo code.
      instructions = { kind: "QR", qrPayload: `SIM-QRIS|${id}|${input.bookingRef}|IDR${input.amountMinor}`, expiresAt };
      break;
    case "BANK_VA":
      instructions = { kind: "VA", provider: input.provider ?? "BCA", vaNumber: `8077${digits(id, 11)}`, expiresAt };
      break;
    case "EWALLET":
      instructions = { kind: "EWALLET", provider: input.provider ?? "GOPAY", expiresAt };
      break;
    default:
      instructions = { kind: "REDIRECT", provider: input.provider, redirectUrl: `https://pay.sim.babadok.test/${id}`, expiresAt };
  }

  return { id, method: input.method, currency, amountMinor: input.amountMinor, provider: input.provider, instructions, status: "PENDING", createdAt: new Date().toISOString() };
}

/** Resolve an intent. `outcome` stands in for the customer completing (or abandoning) the payment. */
export function settle(intent: Intent, outcome: "success" | "fail"): Intent {
  if (intent.status !== "PENDING") return intent; // idempotent: a replay returns the first result
  return outcome === "success"
    ? { ...intent, status: "CAPTURED", gatewayRef: `sim_${randomBytes(6).toString("hex")}` }
    : { ...intent, status: "FAILED", failureReason: "declined_by_issuer" };
}
