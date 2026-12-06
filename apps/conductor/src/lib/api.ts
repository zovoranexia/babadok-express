import { kv } from "./db";
import type { Eta, EventResult, Manifest, OutboxEvent, Session, TripSummary } from "./types";

/** API address, fixed at build time (VITE_API_URL). The page and the service worker share this module. */
export const API_URL: string = import.meta.env.VITE_API_URL ?? "http://localhost:4100";

/** The device has no usable connection (airplane mode, no signal, DNS, server down). Retry later; lose nothing. */
export class NetworkError extends Error {}
/** The server answered "who are you?". The queue is kept; the conductor signs in again and it resumes. */
export class AuthError extends Error {}
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super(code ?? `HTTP ${status}`);
  }
}

export async function getSession(): Promise<Session | undefined> {
  return kv.get<Session>("session");
}

async function request<T>(path: string, init: RequestInit & { auth?: boolean; timeoutMs?: number } = {}): Promise<T> {
  const { auth = true, timeoutMs = 20_000, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (rest.body) headers.set("content-type", "application/json");
  if (auth) {
    const s = await getSession();
    if (!s) throw new AuthError("not signed in");
    headers.set("authorization", `Bearer ${s.token}`);
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...rest, headers, signal: ctl.signal, cache: "no-store" });
  } catch {
    throw new NetworkError("network unreachable"); // fetch rejects only when there is no response at all
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401) throw new AuthError("session expired");
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { code?: string; message?: { code?: string } } | null;
    throw new ApiError(res.status, body?.code ?? body?.message?.code);
  }
  return (await res.json()) as T;
}

export const api = {
  login: (email: string, password: string) => request<Session & { staff: Session["staff"] }>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }), auth: false }),
  trips: () => request<TripSummary[]>("/conductor/trips"),
  manifest: (tripId: string) => request<Manifest>(`/conductor/trips/${encodeURIComponent(tripId)}/manifest`),
  eta: (tripId: string) => request<Eta>(`/conductor/trips/${encodeURIComponent(tripId)}/eta`, { timeoutMs: 10_000 }),
  sync: (events: OutboxEvent[]) => request<{ results: EventResult[]; manifests: Record<string, Manifest>; serverTime: string }>("/conductor/sync", { method: "POST", body: JSON.stringify({ events }), timeoutMs: 30_000 }),
};
