/**
 * Canonical stop catalogue for the Dili ⇄ Kupang corridor (via the Mota'ain border).
 *
 * NOTE: coordinates are approximate placeholders suitable for map pins and ETA
 * estimation. Operations staff correct them via the Route & Schedule configurator
 * (stored as PostGIS geography(Point,4326) in the `stops` table).
 */

export type Country = "ID" | "TL";
export type StopKind = "terminal" | "border" | "waypoint";

/** IANA zones. WITA = UTC+8 (Asia/Makassar), TLT = UTC+9 (Asia/Dili). */
export const TZ = {
  WITA: "Asia/Makassar",
  TLT: "Asia/Dili",
} as const;

export type ZoneLabel = keyof typeof TZ;

export interface Stop {
  code: string;
  name: string;
  city: string;
  country: Country;
  kind: StopKind;
  timezone: (typeof TZ)[ZoneLabel];
  zone: ZoneLabel;
  lat: number;
  lng: number;
}

/**
 * In travel order Kupang → Dili. Pick-up points are Terminal Bimoku (Kupang) and Timor Plaza (Dili); the published route
 * also calls at Soe, Kefamenanu and Atambua. Mota'ain (Indonesian post) and Batugade (Timorese post) are the border.
 */
export const STOPS: readonly Stop[] = [
  { code: "KPG", name: "Terminal Bimoku", city: "Kupang", country: "ID", kind: "terminal", timezone: TZ.WITA, zone: "WITA", lat: -10.1397, lng: 123.6763 },
  { code: "SOE", name: "Soe", city: "Soe", country: "ID", kind: "terminal", timezone: TZ.WITA, zone: "WITA", lat: -9.8605, lng: 124.2833 },
  { code: "KEF", name: "Kefamenanu", city: "Kefa", country: "ID", kind: "terminal", timezone: TZ.WITA, zone: "WITA", lat: -9.4469, lng: 124.4786 },
  { code: "ATB", name: "Atambua", city: "Atambua", country: "ID", kind: "terminal", timezone: TZ.WITA, zone: "WITA", lat: -9.1062, lng: 124.8927 },
  { code: "MOT", name: "PLBN Mota'ain (Indonesia)", city: "Mota'ain", country: "ID", kind: "border", timezone: TZ.WITA, zone: "WITA", lat: -8.9599, lng: 124.9512 },
  { code: "BTG", name: "Batugade border post (Timor-Leste)", city: "Batugade", country: "TL", kind: "border", timezone: TZ.TLT, zone: "TLT", lat: -8.9584, lng: 124.953 },
  { code: "ATA", name: "Atabae", city: "Atabae", country: "TL", kind: "waypoint", timezone: TZ.TLT, zone: "TLT", lat: -8.8153, lng: 125.1551 },
  { code: "LIQ", name: "Liquiçá", city: "Liquiçá", country: "TL", kind: "waypoint", timezone: TZ.TLT, zone: "TLT", lat: -8.5898, lng: 125.3409 },
  { code: "DIL", name: "Timor Plaza", city: "Dili", country: "TL", kind: "terminal", timezone: TZ.TLT, zone: "TLT", lat: -8.5529, lng: 125.544 },
] as const;

export const stopByCode = (code: string): Stop | undefined => STOPS.find((s) => s.code === code);

/** Great-circle distance in km (haversine). Used for ETA fallback when PostGIS isn't in the loop. */
export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
