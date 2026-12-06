"use client";

import { ArrowRight, FileCheck2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatDateIn, formatTimeIn, localDateKey } from "@babadok/shared";
import { Badge, Card, Notice, PageTitle, inputCls } from "@/components/ui";
import { call, explain } from "@/lib/client";
import type { TripRow } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Pick a departure to review. Shows how many passengers still need their passport checked. */
export function ManifestList() {
  const [from, setFrom] = useState(() => localDateKey(new Date(Date.now() - 86_400_000), "WITA"));
  const [rows, setRows] = useState<TripRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRows(null);
    call<TripRow[]>(`admin/trips?from=${from}&days=8`).then((r) => { setRows(r); setError(null); }).catch((e) => setError(explain(e)));
  }, [from]);

  return (
    <div>
      <PageTitle title="Manifests" sub="Verify passports and export passenger lists for the border posts.">
        <div>
          <label htmlFor="from" className="mb-1 block text-xs font-bold uppercase tracking-wider text-ink-500">From date</label>
          <input id="from" type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className={cn(inputCls, "w-44")} />
        </div>
      </PageTitle>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {!rows && !error ? <p className="animate-pulse text-ink-500">Loading…</p> : null}
      <ul className="space-y-3">
        {rows?.map((r) => {
          const t = r.trip;
          return (
            <li key={t.id}>
              <Link href={`/manifests/${encodeURIComponent(t.id)}`} className="block rounded-2xl focus-visible:outline-offset-4">
                <Card className="flex flex-wrap items-center justify-between gap-4 p-4 transition hover:ring-gold-500">
                  <div>
                    <p className="font-display text-2xl font-extrabold uppercase leading-none">{t.from.city} <ArrowRight className="mx-1 inline h-4 w-4 text-gold-600" aria-hidden /> {t.to.city}</p>
                    <p className="mt-1 text-sm font-semibold tabular-nums text-ink-500">{formatDateIn(t.departsAt, t.from.zone, "en-GB")} · {formatTimeIn(t.departsAt, t.from.zone)} {t.from.zone} · {t.busPlate} · {t.busClass.toLowerCase()}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge tone={r.bookings.passengers ? "gold" : "gray"}>{r.bookings.passengers} passengers</Badge>
                    <FileCheck2 className="h-5 w-5 text-ink-300" aria-hidden />
                  </div>
                </Card>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
