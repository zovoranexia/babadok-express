import type { DualPrice, FxRate, Stop } from "@babadok/shared";

/** Server-side calls use API_URL (can be an internal hostname); the browser uses NEXT_PUBLIC_API_URL. */
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4100";
const serverBase = () => process.env.API_URL ?? API_URL;

export interface Departure {
  id: string;
  direction: "ID_TO_TL" | "TL_TO_ID";
  operator: { id: string; name: string };
  busPlate: string;
  busClass: "ECONOMY" | "EXECUTIVE";
  layout: "2+2";
  capacity: number;
  seatsLeft: number;
  from: { code: string; name: string; city: string; zone: "WITA" | "TLT" };
  to: { code: string; name: string; city: string; zone: "WITA" | "TLT" };
  departsAt: string;
  arrivesAt: string;
  durationMinutes: number;
  crossesBorder: boolean;
  borderStops: Array<{ code: string; name: string; bufferMinutes: number }>;
  fareUsdCents: number;
  facilities: string[];
  price: DualPrice;
}

export interface SearchResult {
  fx: FxRate;
  departures: Departure[];
}

export async function searchDepartures(params: Record<string, string>): Promise<SearchResult | null> {
  const qs = new URLSearchParams(params).toString();
  try {
    const res = await fetch(`${serverBase()}/departures?${qs}`, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as SearchResult;
  } catch {
    return null; // API down → page shows a friendly error state
  }
}

export async function getDeparture(id: string, from?: string, to?: string): Promise<{ fx: FxRate; departure: Departure } | null> {
  try {
    const qs = from && to ? `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}` : "";
    const res = await fetch(`${serverBase()}/departures/${encodeURIComponent(id)}${qs}`, { cache: "no-store" });
    return res.ok ? ((await res.json()) as { fx: FxRate; departure: Departure }) : null;
  } catch {
    return null;
  }
}

export async function getFx(): Promise<FxRate> {
  try {
    const res = await fetch(`${serverBase()}/fx`, { next: { revalidate: 600 } });
    if (res.ok) return (await res.json()) as FxRate;
  } catch {
    /* fall through */
  }
  return { idrPerUsd: 16300, source: "fallback", asOf: new Date().toISOString() };
}

export interface DepartureTimes {
  /** Kupang → Dili, local time in Kupang */
  ID_TO_TL: string[];
  /** Dili → Kupang, local time in Dili */
  TL_TO_ID: string[];
}

/** Today's departure times from the timetable; the published 07:00 if the API can't be reached. */
export async function getDepartureTimes(): Promise<DepartureTimes> {
  try {
    const res = await fetch(`${serverBase()}/timetable`, { next: { revalidate: 300 } });
    if (res.ok) {
      const t = (await res.json()) as DepartureTimes;
      if (t.ID_TO_TL?.length && t.TL_TO_ID?.length) return t;
    }
  } catch {
    /* fall through */
  }
  return { ID_TO_TL: ["07:00"], TL_TO_ID: ["07:00"] };
}

export type { Stop };
