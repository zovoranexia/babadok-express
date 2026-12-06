import { Body, Controller, Post } from "@nestjs/common";
import { z } from "zod";
import { passengerIntakeSchema, earliestAcceptableExpiry } from "@babadok/shared";

const bodySchema = z.object({
  travelDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  passenger: z.unknown(),
});

/**
 * Authoritative server-side validation of passenger intake. The browser runs the SAME schema
 * from @babadok/shared for instant feedback, but never trust the client: bookings re-validate here.
 * Error `message`s are i18n keys (passport_expires_too_soon, invalid_passport_number, …).
 * This endpoint does NOT persist or log PII.
 */
@Controller("passengers")
export class PassengersController {
  @Post("validate")
  validate(@Body() body: unknown) {
    const b = bodySchema.safeParse(body);
    if (!b.success) return { ok: false, issues: [{ path: ["body"], code: "invalid_request" }] };
    const r = passengerIntakeSchema(b.data.travelDate).safeParse(b.data.passenger);
    if (r.success) return { ok: true };
    return {
      ok: false,
      earliestAcceptableExpiry: earliestAcceptableExpiry(b.data.travelDate),
      issues: r.error.issues.map((i) => ({ path: i.path, code: i.message })),
    };
  }
}
