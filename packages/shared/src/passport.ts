import { z } from "zod";

/** Border authorities (Imigrasi ID / Migração TL) require ≥ 6 months' validity at the time of travel. */
export const MIN_PASSPORT_VALIDITY_MONTHS = 6;

/** Add whole calendar months in UTC, clamping to month-end (31 Aug + 6m → 28/29 Feb). */
export function addMonthsUtc(date: Date, months: number): Date {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + months;
  const day = date.getUTCDate();
  const lastDayOfTarget = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, lastDayOfTarget)));
}

const parseDay = (iso: string): Date => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
};

/**
 * True when the passport is valid for at least `minMonths` AFTER the travel date.
 * Both arguments are YYYY-MM-DD (or full ISO; the time part is ignored).
 * Used identically on the frontend (instant feedback) and backend (authoritative).
 */
export function isPassportValidForTravel(expiryIso: string, travelIso: string, minMonths = MIN_PASSPORT_VALIDITY_MONTHS): boolean {
  const expiry = parseDay(expiryIso);
  const requiredUntil = addMonthsUtc(parseDay(travelIso), minMonths);
  return expiry.getTime() >= requiredUntil.getTime();
}

/** Earliest acceptable expiry date for a given travel date. Handy for date-picker `min`. */
export function earliestAcceptableExpiry(travelIso: string, minMonths = MIN_PASSPORT_VALIDITY_MONTHS): string {
  return addMonthsUtc(parseDay(travelIso), minMonths).toISOString().slice(0, 10);
}

/** ICAO 9303 passports: 6–9 alphanumerics. We accept 5–20 to tolerate older/special documents; staff verify the scan. */
export const passportNumberSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{5,20}$/, "invalid_passport_number");

export const passengerIntakeSchema = (travelDateIso: string) =>
  z
    .object({
      fullName: z.string().trim().min(2, "name_required").max(120),
      passportNumber: passportNumberSchema,
      /** ISO 3166-1 alpha-3, e.g. IDN, TLS, AUS. */
      nationality: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "invalid_nationality"),
      passportExpiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "invalid_date"),
      dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "invalid_date").optional(),
    })
    .refine((p) => isPassportValidForTravel(p.passportExpiry, travelDateIso), {
      path: ["passportExpiry"],
      message: "passport_expires_too_soon",
    });

export type PassengerIntake = z.infer<ReturnType<typeof passengerIntakeSchema>>;

export type PassportReviewStatus = "PENDING_REVIEW" | "VERIFIED" | "REJECTED";
