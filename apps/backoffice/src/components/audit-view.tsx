"use client";

import { useEffect, useState } from "react";
import { Badge, Card, Notice, PageTitle } from "@/components/ui";
import { call, explain } from "@/lib/client";
import type { AuditEntry } from "@/lib/types";

const TONE = (a: string) => (a.startsWith("passport.view") || a.startsWith("manifest.export") ? "amber" : a.includes("failed") ? "red" : a.startsWith("passport.review") ? "gold" : "gray") as "amber" | "red" | "gold" | "gray";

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
                  <td className="px-4 py-2.5 font-mono text-xs text-ink-500">{Object.keys(r.detail).length ? JSON.stringify(r.detail) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </div>
  );
}
