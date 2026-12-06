import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { imbalance, paymentLines, refundLines, splitCommission } from "./ledger";
import { canReschedule, computeRefunds, refundPercent } from "./refund-policy";
import { newBookingReference, signTicket, verifyTicket } from "../security/ticket-code";

describe("ledger postings", () => {
  it("splits commission without losing a rupiah", () => {
    for (const amt of [1, 7, 885_000, 645_500, 1_770_001]) {
      const { commission, operator } = splitCommission(amt, 1000);
      expect(commission + operator).toBe(amt);
    }
    expect(splitCommission(885_000, 1000)).toEqual({ commission: 88_500, operator: 796_500 });
  });

  it("every payment and refund posting balances per currency", () => {
    for (const cur of ["USD", "IDR"] as const) {
      expect(imbalance(paymentLines(cur, 4801, 1250))).toEqual({});
      expect(imbalance(refundLines(cur, 2161, 1250))).toEqual({});
    }
  });

  it("a posting that mixes currencies is flagged as unbalanced in each", () => {
    const bad = [
      { account: "GATEWAY_CLEARING" as const, currency: "USD" as const, debitMinor: 100, creditMinor: 0 },
      { account: "OPERATOR_PAYABLE" as const, currency: "IDR" as const, debitMinor: 0, creditMinor: 100 },
    ];
    expect(imbalance(bad)).toEqual({ USD: 100, IDR: -100 });
  });
});

describe("refund policy", () => {
  const departs = "2026-12-10T00:00:00Z";
  const at = (h: number) => new Date(new Date(departs).getTime() - h * 3_600_000);
  it("tiers by hours before departure", () => {
    expect(refundPercent(departs, at(72))).toBe(90);
    expect(refundPercent(departs, at(48))).toBe(90);
    expect(refundPercent(departs, at(47.9))).toBe(50);
    expect(refundPercent(departs, at(24))).toBe(50);
    expect(refundPercent(departs, at(23.9))).toBe(0);
    expect(refundPercent(departs, at(-1))).toBe(0);
  });
  it("reschedule: ≥24h and only once", () => {
    expect(canReschedule(departs, at(30), 0)).toBe(true);
    expect(canReschedule(departs, at(30), 1)).toBe(false);
    expect(canReschedule(departs, at(20), 0)).toBe(false);
  });
  it("refunds each payment in its own currency, flooring", () => {
    const r = computeRefunds([{ id: "a", currency: "USD", amountMinor: 2000 }, { id: "b", currency: "IDR", amountMinor: 489_001 }], 90);
    expect(r).toEqual([{ paymentId: "a", currency: "USD", refundMinor: 1800 }, { paymentId: "b", currency: "IDR", refundMinor: 440_100 }]);
    expect(computeRefunds([{ id: "a", currency: "USD", amountMinor: 2000 }], 0)).toEqual([]);
  });
});

describe("ticket codes", () => {
  const key = randomBytes(32);
  it("round-trips and rejects forgery / wrong key", () => {
    const code = signTicket("11111111-2222-4333-8444-555555555555", key);
    expect(verifyTicket(code, key)).toBe("11111111-2222-4333-8444-555555555555");
    expect(verifyTicket(code.replace("1111", "9999"), key)).toBeNull();
    expect(verifyTicket(code, randomBytes(32))).toBeNull();
    expect(verifyTicket("garbage", key)).toBeNull();
  });
  it("booking references avoid ambiguous characters", () => {
    for (let i = 0; i < 200; i++) expect(newBookingReference()).toMatch(/^BB-[A-HJKMNP-Z2-9]{6}$/);
  });
});
