"use client";

import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, Notice, PageTitle, inputCls } from "@/components/ui";
import { ApiError, call, explain } from "@/lib/client";
import type { FxRateInfo, FxState } from "@/lib/types";
import { timeAgo, utc } from "@/lib/utils";

const SOURCE: Record<FxRateInfo["source"], { label: string; tone: "green" | "gold" | "gray" }> = {
  "mid-market": { label: "Market feed", tone: "green" },
  "admin-override": { label: "Pinned by staff", tone: "gold" },
  fallback: { label: "Fallback (feed not reached yet)", tone: "gray" },
};
const n = (v: number) => v.toLocaleString("en-US");

/** The IDR-per-USD rate: what is in force, where it comes from, and a guarded way to pin it. */
export function FxView() {
  const [fx, setFx] = useState<FxState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [value, setValue] = useState("");
  const [confirmBig, setConfirmBig] = useState(false);

  const load = useCallback(async () => {
    try {
      setFx(await call<FxState>("admin/fx"));
      setError(null);
    } catch (e) {
      setError(explain(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const typed = Number(value.replace(/[, ]/g, ""));
  const valid = Number.isFinite(typed) && fx && typed >= fx.limits.min && typed <= fx.limits.max;
  const market = fx?.market?.idrPerUsd;
  const deviation = valid && market ? (typed / market - 1) * 100 : null;
  const far = deviation != null && Math.abs(deviation) > (fx?.limits.confirmAbovePct ?? 15);

  async function act(path: string, body?: unknown, done?: string) {
    setBusy(true);
    setOk(null);
    try {
      await call(path, { method: "POST", json: body ?? {} });
      setOk(done ?? "Done.");
      setValue("");
      setConfirmBig(false);
      await load();
    } catch (e) {
      // the API's "far from market" refusal is expected: show it and let the box be ticked
      setError(explain(e));
      if (e instanceof ApiError && e.code === "FX_FAR_FROM_MARKET") setConfirmBig(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageTitle title="Exchange rate" sub="IDR per 1 USD. New quotes use the rate shown here; bookings already made keep the rate they were quoted at." />
      {error ? <div className="mb-4"><Notice tone="error">{error}</Notice></div> : null}
      {ok ? <div className="mb-4"><Notice tone="ok">{ok}</Notice></div> : null}
      {!fx && !error ? <p className="animate-pulse text-ink-500">Loading…</p> : null}

      {fx ? (
        <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
          <Card className="p-6">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={SOURCE[fx.current.source].tone}>{SOURCE[fx.current.source].label}</Badge>
              <span className="text-xs font-medium text-ink-500">as of {utc(fx.current.asOf)} UTC · {timeAgo(fx.current.asOf)}</span>
            </div>
            <p className="mt-3 font-display text-6xl font-extrabold tabular-nums text-ink-950">{n(fx.current.idrPerUsd)}</p>
            <p className="font-display text-xl font-bold text-ink-500">IDR per 1 USD</p>

            {fx.overrideActive && market ? (
              <div className="mt-5 space-y-3">
                <Notice tone="info">A staff-set rate is in force. The market feed keeps being tracked underneath ({n(market)} IDR/USD, {timeAgo(fx.market!.asOf)}) but will not be used until you go back to it.</Notice>
                <Button variant="crimson" disabled={busy} onClick={() => void act("admin/fx/override/clear", undefined, "Back to the market rate.")}>Return to the market rate</Button>
              </div>
            ) : (
              <div className="mt-5">
                <Button variant="outline" size="sm" disabled={busy} onClick={() => void act("admin/fx/refresh", undefined, "Asked the feed for today's rate.")}>
                  <RefreshCw className="h-4 w-4" aria-hidden />Refresh from the feed now
                </Button>
                <p className="mt-2 text-xs font-medium text-ink-500">The worker also does this by itself every hour.</p>
              </div>
            )}
          </Card>

          <Card className="p-6">
            <h2 className="font-display text-2xl font-extrabold text-ink-950">{fx.overrideActive ? "Change the pinned rate" : "Pin a rate"}</h2>
            <p className="mt-1 text-sm text-ink-500">Use this only when the feed is wrong or unreachable. The change is recorded in the audit log with your name.</p>
            <form
              className="mt-4 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!valid) return;
                void act("admin/fx/override", { idrPerUsd: typed, confirmLargeChange: far && confirmBig }, `Rate pinned at ${n(typed)} IDR per USD.`);
              }}
            >
              <label className="block text-xs font-extrabold uppercase tracking-wider text-ink-500">
                IDR per 1 USD
                <input inputMode="decimal" value={value} onChange={(e) => { setValue(e.target.value); setConfirmBig(false); }} placeholder={market ? String(market) : "16300"} className={`${inputCls} mt-1 text-lg tabular-nums`} aria-invalid={value !== "" && !valid} />
              </label>
              {value !== "" && !valid ? <p className="text-xs font-semibold text-danger-700">Enter a number between {n(fx.limits.min)} and {n(fx.limits.max)}.</p> : null}
              {deviation != null ? (
                <p className={`text-sm font-semibold ${far ? "text-danger-700" : "text-ink-700"}`}>
                  {deviation >= 0 ? "+" : ""}{deviation.toFixed(1)}% compared with the market rate ({n(market!)}).
                </p>
              ) : null}
              {far ? (
                <label className="flex items-start gap-2 rounded-lg bg-danger-50 p-3 text-sm font-semibold text-danger-700">
                  <input type="checkbox" className="mt-1" checked={confirmBig} onChange={(e) => setConfirmBig(e.target.checked)} />
                  This is more than {fx.limits.confirmAbovePct}% away from the market. I have checked the number and mean it.
                </label>
              ) : null}
              <Button type="submit" variant="gold" disabled={busy || !valid || (far && !confirmBig)}>{fx.overrideActive ? "Update pinned rate" : "Pin this rate"}</Button>
            </form>
          </Card>

          <Card className="overflow-x-auto lg:col-span-2">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-gradient-to-r from-brand-800 to-brand-900 text-xs uppercase tracking-wider text-brand-100"><tr><th className="px-4 py-3">From (UTC)</th><th className="px-4 py-3 text-right">IDR per USD</th><th className="px-4 py-3">Source</th><th className="px-4 py-3">Set by</th></tr></thead>
              <tbody className="divide-y divide-ink-100">
                {fx.history.map((h, i) => (
                  <tr key={h.id} className={i === 0 ? "bg-flame-100/40" : ""}>
                    <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-ink-500">{utc(h.effectiveFrom)}{i === 0 ? <Badge className="ml-2" tone="gold">in force</Badge> : null}</td>
                    <td className="px-4 py-2.5 text-right font-bold tabular-nums">{n(h.idrPerUsd)}</td>
                    <td className="px-4 py-2.5"><Badge tone={SOURCE[h.source].tone}>{SOURCE[h.source].label}</Badge></td>
                    <td className="px-4 py-2.5 text-ink-700">{h.setBy ?? <span className="text-ink-300">automatic</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
