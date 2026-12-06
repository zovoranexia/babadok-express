import { TZ, type ZoneLabel } from "./geo";

/**
 * All timestamps are stored and transmitted as UTC ISO-8601. Rendering is always
 * zone-explicit so a passenger never has to guess which side of the border an
 * "08:00" belongs to.
 */

export function formatTimeIn(isoUtc: string | Date, zone: ZoneLabel, locale = "en-GB"): string {
  const d = typeof isoUtc === "string" ? new Date(isoUtc) : isoUtc;
  return new Intl.DateTimeFormat(locale, {
    timeZone: TZ[zone],
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

export function formatDateIn(isoUtc: string | Date, zone: ZoneLabel, locale = "en-GB"): string {
  const d = typeof isoUtc === "string" ? new Date(isoUtc) : isoUtc;
  return new Intl.DateTimeFormat(locale, {
    timeZone: TZ[zone],
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

/** "08:00 WITA / 09:00 TLT" — WITA is UTC+8, TLT is UTC+9, so TLT is always +1h. */
export function formatDualTime(isoUtc: string | Date, locale = "en-GB"): string {
  return `${formatTimeIn(isoUtc, "WITA", locale)} WITA / ${formatTimeIn(isoUtc, "TLT", locale)} TLT`;
}

/** Local wall-clock time at a stop, labelled with that stop's own zone. */
export function formatAtStop(isoUtc: string | Date, zone: ZoneLabel, locale = "en-GB"): string {
  return `${formatTimeIn(isoUtc, zone, locale)} ${zone}`;
}

/** Calendar date (YYYY-MM-DD) in the given zone — what the traveller means by "15 March". */
export function localDateKey(isoUtc: string | Date, zone: ZoneLabel): string {
  const d = typeof isoUtc === "string" ? new Date(isoUtc) : isoUtc;
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ[zone], year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Convert a local wall-clock (YYYY-MM-DD + HH:mm) in a zone to a UTC Date. Neither zone observes DST. */
export function zonedToUtc(date: string, time: string, zone: ZoneLabel): Date {
  const offsetHours = zone === "WITA" ? 8 : 9;
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = time.split(":").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, d, hh - offsetHours, mm));
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, "0")}m`;
}
