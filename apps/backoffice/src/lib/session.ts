/** Name of the httpOnly cookie holding the staff token. JavaScript in the browser can never read it. */
export const COOKIE = "bb_staff";

/** Where the BFF forwards to. Server-side only. */
export const API_URL = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4100";

/** Which API paths the browser may reach through the proxy. Everything else is refused here, before it reaches the API. */
export const ALLOWED_PREFIXES = ["admin/", "schedules/", "departures", "stops", "fx", "telemetry/"] as const;
