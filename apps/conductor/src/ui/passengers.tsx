import { useMemo, useState } from "react";
import { useApp } from "../app/context";
import { cn } from "../lib/util";
import { stateOf, type PassengerState } from "../lib/view";
import type { ConsoleData } from "./console";

type Filter = "ALL" | "BOARDED" | "NOT_BOARDED" | "ISSUES";

export function Passengers({ data }: { data: ConsoleData }) {
  const { t } = useApp();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return data.view.filter((p) => {
      const s = stateOf(p);
      if (filter === "BOARDED" && s !== "BOARDED") return false;
      if (filter === "NOT_BOARDED" && s !== "NOT_BOARDED") return false;
      if (filter === "ISSUES" && p.passport === "VERIFIED" && s !== "HELD") return false;
      return !needle || `${p.name} ${p.seat} ${p.reference}`.toLowerCase().includes(needle);
    });
  }, [data.view, q, filter]);

  const label: Record<PassengerState, string> = { BOARDED: t("conductor.stBoarded"), NOT_BOARDED: t("conductor.stNotBoarded"), NO_SHOW: t("conductor.stNoShow"), HELD: t("conductor.stHeld") };
  const tone: Record<PassengerState, string> = { BOARDED: "bg-emerald-100 text-emerald-800", NOT_BOARDED: "bg-ink-100 text-ink-700", NO_SHOW: "bg-crimson-50 text-crimson-700", HELD: "bg-orange-100 text-orange-800" };

  return (
    <div className="p-3">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("conductor.searchPlaceholder")} aria-label={t("conductor.searchPlaceholder")} className="h-12 w-full rounded-xl border border-ink-300 bg-white px-3" />
      <div className="my-3 flex gap-2 overflow-x-auto pb-1" role="tablist">
        {([["ALL", "All"], ["BOARDED", t("conductor.stBoarded")], ["NOT_BOARDED", t("conductor.stNotBoarded")], ["ISSUES", "⚠"]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)} className={cn("h-9 shrink-0 rounded-full px-4 text-xs font-extrabold uppercase", filter === k ? "bg-ink-900 text-white" : "bg-white ring-1 ring-ink-900/10")}>{l}</button>
        ))}
      </div>
      <ul className="space-y-2">
        {rows.map((p) => {
          const s = stateOf(p);
          return (
            <li key={p.id} className="flex items-center gap-3 rounded-xl bg-white p-3 ring-1 ring-ink-900/5">
              <span className="grid h-11 w-12 shrink-0 place-items-center rounded-lg bg-ink-900 text-lg font-black text-gold-400">{p.seat}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{p.name}{p.unsynced ? <span className="ml-1 text-crimson-600" title="not synced yet">●</span> : null}</p>
                <p className="truncate text-xs font-medium text-ink-500">{p.nationality} · {p.reference} · {p.from}→{p.to}</p>
                {p.passport !== "VERIFIED" ? <p className="text-xs font-bold text-orange-700">{t("conductor.passportPending")}</p> : null}
              </div>
              <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[11px] font-extrabold uppercase", tone[s])}>{label[s]}</span>
            </li>
          );
        })}
        {rows.length === 0 ? <li className="p-6 text-center text-sm font-semibold text-ink-300">—</li> : null}
      </ul>
    </div>
  );
}
