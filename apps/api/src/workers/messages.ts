import { LOCALE_LABELS, createT, formatDateIn, formatTimeIn, isLocale, type Locale } from "@babadok/shared";
import type { DepartureDto } from "../catalog/catalog.data";
import type { Template } from "./outbox";

export interface Rendered {
  subject: string;
  text: string;
  html: string;
  /** Email only: attach the PDF e-ticket (needs the booking to still be confirmed). */
  attachTicket: boolean;
}

const asLocale = (l: string): Locale => (isLocale(l) ? l : "en");

/** The non-personal facts a message needs, formatted in the traveller's language. Stored in the outbox row, so the worker needs no catalog. */
export function tripFacts(trip: DepartureDto, locale: string, seats: string[]) {
  const intl = LOCALE_LABELS[asLocale(locale)].intl;
  const z = trip.from.zone;
  return {
    route: `${trip.from.city} → ${trip.to.city}`,
    when: `${formatDateIn(trip.departsAt, z, intl)}, ${formatTimeIn(trip.departsAt, z)} ${z}`,
    seats: seats.join(", "),
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Small, table-free HTML in the brand colours; every mail client renders it, and the plain text is always sent alongside. */
function html(subject: string, text: string): string {
  const body = esc(text)
    .split("\n")
    .map((l) => (l ? `<p style="margin:0 0 10px">${l}</p>` : ""))
    .join("");
  return `<!doctype html><html><body style="margin:0;background:#F5F8FC;font-family:Arial,Helvetica,sans-serif;color:#0B1530">
<div style="max-width:560px;margin:0 auto">
<div style="background:#174DB4;border-bottom:4px solid #FF944B;padding:18px 22px;color:#fff;font-size:20px;font-weight:bold;letter-spacing:1px">BABADOK EXPRESS</div>
<div style="padding:22px;font-size:15px;line-height:1.5"><h1 style="margin:0 0 14px;font-size:18px">${esc(subject)}</h1>${body}</div>
<div style="padding:14px 22px;font-size:12px;color:#5B6B8A">Guarantee Your Safe Travel</div>
</div></body></html>`;
}

/** Turn an outbox row into the text actually sent. Pure: same row in, same message out. */
export function render(template: Template, locale: string, payload: Record<string, unknown>): Rendered {
  const t = createT(asLocale(locale));
  const p = (k: string) => String(payload[k] ?? "");
  const base = { ref: p("ref"), route: p("route"), when: p("when"), seats: p("seats") };
  let subject: string;
  let text: string;
  let attachTicket = false;

  switch (template) {
    case "ticket.confirmed":
      subject = t("notify.confirmedSubject", base);
      text = t("notify.confirmedBody", base);
      attachTicket = true;
      break;
    case "ticket.rescheduled":
      subject = t("notify.rescheduledSubject", base);
      text = t("notify.rescheduledBody", base);
      attachTicket = true;
      break;
    case "booking.cancelled":
      subject = t("notify.cancelledSubject", base);
      text = t("notify.cancelledBody", { ...base, percent: p("percent") });
      break;
    case "passport.reviewed": {
      subject = t("notify.passportSubject", base);
      const rejected = payload.status === "REJECTED";
      text = rejected ? t("notify.passportRejectedBody", { seat: p("seat"), note: p("note") }) : t("notify.passportVerifiedBody", { seat: p("seat") });
      break;
    }
  }
  return { subject, text, html: html(subject, text), attachTicket };
}
