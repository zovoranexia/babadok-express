export const cn = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

export function fmtDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.abs(minutes % 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

/** Short, locale-neutral clock time in a fixed zone — so a phone set to the wrong time zone still shows the bus's zone. */
export function clock(iso: string, zone: "WITA" | "TLT"): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone === "WITA" ? "Asia/Makassar" : "Asia/Dili", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
}

export function localClock(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
}
