import { Injectable, Logger } from "@nestjs/common";
import type { FxRate } from "@babadok/shared";
import { DbService } from "../db/db.service";

export type FxRefresh =
  | { status: "updated"; rate: FxRate }
  | { status: "unchanged"; rate: FxRate }
  | { status: "skipped-override"; rate: FxRate }
  | { status: "feed-unavailable"; rate: FxRate; reason: string };

const plausible = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 1000 && n < 100_000;

/**
 * IDR-per-USD source of truth: the newest row of `exchange_rates`. Rows are only ever appended, so the table is the history.
 *   • 'mid-market'     written by the FX worker from a public feed (`refresh()`, hourly);
 *   • 'admin-override' written when the back-office pins a rate; the worker leaves it alone until it is cleared;
 *   • 'fallback'       the seeded FX_FALLBACK_IDR_PER_USD, used until the first feed answer arrives.
 * Serving a request never calls the network: `current()` only reads the database (cached for a few seconds), so a dead feed
 * cannot slow the site down — it just means the last good rate keeps being used. Each booking FREEZES the rate it was quoted at.
 */
@Injectable()
export class FxService {
  private readonly log = new Logger(FxService.name);
  private cached: { rate: FxRate; at: number } | null = null;
  private readonly CACHE_MS = 10_000;
  /** Swappable in tests. Public, key-less mid-market feed; no user data is sent. */
  fetchFeed: (url: string, init: RequestInit) => Promise<Response> = (u, i) => fetch(u, i);
  readonly feedUrl = process.env.FX_FEED_URL ?? "https://open.er-api.com/v6/latest/USD";

  constructor(private readonly db: DbService) {}

  private async latest(): Promise<{ idr: number; source: FxRate["source"]; at: Date } | null> {
    const [r] = await this.db.query<{ idr_per_usd: number; source: FxRate["source"]; effective_from: Date }>(
      "SELECT idr_per_usd, source, effective_from FROM exchange_rates ORDER BY effective_from DESC, id DESC LIMIT 1",
    );
    return r ? { idr: Number(r.idr_per_usd), source: r.source, at: r.effective_from } : null;
  }

  /** The newest rate that came from the market (or the seeded fallback), ignoring any override. Null if the table is empty. */
  async market(): Promise<FxRate | null> {
    const [r] = await this.db.query<{ idr_per_usd: number; source: FxRate["source"]; effective_from: Date }>(
      "SELECT idr_per_usd, source, effective_from FROM exchange_rates WHERE source <> 'admin-override' ORDER BY effective_from DESC, id DESC LIMIT 1",
    );
    return r ? { idrPerUsd: Math.round(Number(r.idr_per_usd)), source: r.source, asOf: r.effective_from.toISOString() } : null;
  }

  async current(): Promise<FxRate> {
    if (this.cached && Date.now() - this.cached.at < this.CACHE_MS) return this.cached.rate;
    const row = await this.latest();
    const rate: FxRate = row
      ? { idrPerUsd: Math.round(row.idr), source: row.source, asOf: row.at.toISOString() }
      : { idrPerUsd: Number(process.env.FX_FALLBACK_IDR_PER_USD ?? 16300), source: "fallback", asOf: new Date().toISOString() };
    this.cached = { rate, at: Date.now() };
    return rate;
  }

  private async insert(idr: number, source: FxRate["source"], userId?: string): Promise<FxRate> {
    await this.db.query("INSERT INTO exchange_rates (idr_per_usd, source, set_by) VALUES ($1,$2,$3)", [idr, source, userId ?? null]);
    this.cached = null;
    return this.current();
  }

  /** Pin a rate (back-office). The feed worker stops writing until `clearOverride()`. */
  async setOverride(idrPerUsd: number, userId?: string): Promise<FxRate> {
    if (!plausible(idrPerUsd)) throw new RangeError("idrPerUsd out of plausible range");
    return this.insert(idrPerUsd, "admin-override", userId);
  }

  /** Back to the market: re-instate the newest non-override rate as the current one. */
  async clearOverride(): Promise<FxRate> {
    const [prev] = await this.db.query<{ idr_per_usd: number; source: "mid-market" | "fallback" }>(
      "SELECT idr_per_usd, source FROM exchange_rates WHERE source <> 'admin-override' ORDER BY effective_from DESC, id DESC LIMIT 1",
    );
    if (prev) await this.insert(Number(prev.idr_per_usd), prev.source);
    else await this.insert(Number(process.env.FX_FALLBACK_IDR_PER_USD ?? 16300), "fallback");
    return (await this.refresh()).rate; // and pick up today's market rate straight away if the feed is reachable
  }

  /**
   * Ask the feed for today's rate and append it if it changed (or the last row is older than 6 h, so "as of" stays honest).
   * Never throws: a failing feed keeps the last good rate and reports `feed-unavailable`.
   */
  async refresh(): Promise<FxRefresh> {
    const last = await this.latest();
    const rate = await this.current();
    if (last?.source === "admin-override") return { status: "skipped-override", rate };
    try {
      const res = await this.fetchFeed(this.feedUrl, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`feed answered ${res.status}`);
      const body = (await res.json()) as { rates?: { IDR?: number } };
      const idr = body.rates?.IDR;
      if (!plausible(idr)) throw new Error("feed answered without a plausible IDR rate");
      const rounded = Math.round(idr);
      const fresh = last && last.source === "mid-market" && last.idr === rounded && Date.now() - last.at.getTime() < 6 * 3_600_000;
      if (fresh) return { status: "unchanged", rate };
      return { status: "updated", rate: await this.insert(rounded, "mid-market") };
    } catch (e) {
      const reason = (e as Error).message;
      this.log.warn(`FX feed unavailable (${reason}); keeping ${rate.idrPerUsd} IDR/USD from ${rate.asOf}`);
      return { status: "feed-unavailable", rate, reason };
    }
  }
}
