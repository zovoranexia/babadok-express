"use client";

import { useEffect, useState } from "react";
import { Badge, Card, Notice, PageTitle } from "@/components/ui";
import { call, explain } from "@/lib/client";
import type { AuditEntry } from "@/lib/types";

const CHANGES = ["timetable.", "crew.", "bus.", "schedule.assign", "network.update"];
const TONE = (a: string) => (a.startsWith("passport.view") || a.startsWith("manifest.export") ? "amber" : a.includes("failed") ? "red" : a.startsWith("passport.review") || CHANGES.some((c) => a.startsWith(c)) ? "gold" : "gray") as "amber" | "red" | "gold" | "gray";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const days = (mask: number) => (mask === 127 ? "every day" : [1, 2, 3, 4, 5, 6, 0].filter((d) => mask & (1 << d)).map((d) => DAY_NAMES[d]).join(", "));
const dirName = (d: unknown) => (d === "ID_TO_TL" ? "Kupang → Dili" : d === "TL_TO_ID" ? "Dili → Kupang" : "");

/** A plain-English line for the staff changes people actually read; anything else stays as raw JSON. */
function describe(action: string, d: Record<string, unknown>): string | null {
  const s = (k: string) => (typeof d[k] === "string" ? (d[k] as string) : undefined);
  const parts: string[] = [];
  switch (action) {
    case "timetable.create": return `New ${s("time") ?? ""} departure ${dirName(d.direction)}, ${days(Number(d.weekdays))}${s("effectiveFrom") ? `, from ${s("effectiveFrom")}` : ""}`;
    case "timetable.change":
      if (s("time")) parts.push(`time → ${s("time")}`);
      if (typeof d.weekdays === "number") parts.push(`days → ${days(d.weekdays)}`);
      if (s("busId")) parts.push("coach changed");
      return `${parts.join(", ") || "changed"}${s("effectiveFrom") ? ` (from ${s("effectiveFrom")})` : ""}`;
    case "timetable.end": return `Last day ${s("lastDay") ?? "today"}`;
    case "timetable.skip": return `Cancelled ${s("date") ?? ""}${s("reason") ? ` — ${s("reason")}` : ""}`;
    case "timetable.unskip": return `Put back ${s("date") ?? ""}`;
    case "crew.create": return `Added ${s("name") ?? ""} (${String(d.role ?? "").toLowerCase()})`;
    case "crew.update":
      if (s("name")) parts.push(`renamed to ${s("name")}`);
      if (d.active === false) parts.push("stopped");
      if (d.active === true) parts.push("reactivated");
      if ("licenceNo" in d) parts.push("licence updated");
      if ("userId" in d) parts.push(d.userId ? "app login linked" : "app login removed");
      return parts.join(", ") || "updated";
    case "bus.create": return `Added coach ${s("plate") ?? ""}`;
    case "bus.update":
      if (s("plate")) parts.push(`plate → ${s("plate")}`);
      if (d.active === false) parts.push("taken out of service");
      if (d.active === true) parts.push("put in service");
      if ("gpsDeviceId" in d) parts.push("GPS device updated");
      return parts.join(", ") || "updated";
    default: return null;
  }
}

/** Who looked at or changed sensitive data. Values are never recorded — only ids and decisions. */
export function AuditView() {
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { call<AuditEntry[]>("admin/audit").then(setRows).catch((e) => setError(explain(e))); }, []);
  return (
    <div>
      <PageTitle title="Audit log" sub="Latest 200 events. Passport views and manifest exports are always recorded." />
      {error ? <Notice tone="error">{error}</Notice> : null}
      {!rows && !error ? <p className="animate-pulse text-ink-500">Loading…</p> : null}
      {rows ? (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-gradient-to-r from-brand-800 to-brand-900 text-xs uppercase tracking-wider text-brand-100"><tr><th className="px-4 py-3">Time (UTC)</th><th className="px-4 py-3">Who</th><th className="px-4 py-3">Action</th><th className="px-4 py-3">Target</th><th className="px-4 py-3">Detail</th></tr></thead>
            <tbody className="divide-y divide-ink-100">
              {rows.length === 0 ? <tr><td colSpan={5} className="px-4 py-8 text-center font-semibold text-ink-300">Nothing recorded yet.</td></tr> : null}
              {rows.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-ink-500">{r.at.slice(0, 19).replace("T", " ")}</td>
                  <td className="px-4 py-2.5 font-semibold">{r.actor?.email ?? <span className="text-ink-300">anonymous</span>}<span className="block text-xs font-medium text-ink-500">{r.actor?.role}{r.ip ? ` · ${r.ip}` : ""}</span></td>
                  <td className="px-4 py-2.5"><Badge tone={TONE(r.action)}>{r.action}</Badge></td>
                  <td className="px-4 py-2.5 font-mono text-xs">{r.entity}{r.entityId ? `:${r.entityId.slice(0, 13)}` : ""}</td>
                  <td className="px-4 py-2.5 text-xs text-ink-500" title={Object.keys(r.detail).length ? JSON.stringify(r.detail) : undefined}>
                    {describe(r.action, r.detail) ?? <span className="font-mono">{Object.keys(r.detail).length ? JSON.stringify(r.detail) : ""}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </div>
  );
}
