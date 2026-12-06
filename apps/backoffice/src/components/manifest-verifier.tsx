"use client";

import { ArrowLeft, Check, FileSpreadsheet, FileText, FileType2, Loader2, ShieldAlert, ShieldCheck, ShieldQuestion, X, ZoomIn } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { MIN_PASSPORT_VALIDITY_MONTHS, formatTimeIn, isPassportValidForTravel, localDateKey } from "@babadok/shared";
import { Badge, Button, Card, Notice, inputCls } from "@/components/ui";
import { call, download, explain } from "@/lib/client";
import type { Manifest, ManifestPassenger, PassengerDetail, PassportStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUS: Record<PassportStatus, { label: string; tone: "green" | "amber" | "red"; icon: typeof ShieldCheck }> = {
  VERIFIED: { label: "Passport verified", tone: "green", icon: ShieldCheck },
  PENDING_REVIEW: { label: "Pending review", tone: "amber", icon: ShieldQuestion },
  REJECTED: { label: "Passport rejected", tone: "red", icon: ShieldAlert },
};
const AUTHORITIES = [
  ["ID_IMIGRASI", "Indonesia · Imigrasi"],
  ["ID_BEA_CUKAI", "Indonesia · Bea Cukai"],
  ["TL_MIGRACAO", "Timor-Leste · Migração"],
  ["TL_ALFANDEGA", "Timor-Leste · Alfândega"],
  ["INTERNAL", "Internal copy"],
] as const;
const REASONS = ["Photo is blurry or cropped", "Name does not match the booking", "Passport number does not match the image", "Passport expires too soon", "Document is not a passport photo page"];

export function ManifestVerifier({ tripId }: { tripId: string }) {
  const [m, setM] = useState<Manifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"ALL" | PassportStatus>("ALL");
  const [selected, setSelected] = useState<string | null>(null);
  const [authority, setAuthority] = useState<(typeof AUTHORITIES)[number][0]>("ID_IMIGRASI");
  const [exporting, setExporting] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setM(await call<Manifest>(`admin/trips/${encodeURIComponent(tripId)}/manifest`));
      setError(null);
    } catch (e) {
      setError(explain(e));
    }
  }, [tripId]);
  useEffect(() => { void load(); }, [load]);

  const list = useMemo(() => (m?.passengers ?? []).filter((p) => filter === "ALL" || p.status === filter), [m, filter]);

  async function doExport(format: "csv" | "xlsx" | "pdf") {
    setExporting(format);
    try {
      await download(`admin/trips/${encodeURIComponent(tripId)}/export?authority=${authority}&format=${format}`, `manifest.${format}`);
    } catch (e) {
      setError(explain(e));
    } finally {
      setExporting(null);
    }
  }

  if (!m) return <div>{error ? <Notice tone="error">{error}</Notice> : <p className="animate-pulse text-ink-500">Loading…</p>}</div>;
  const t = m.trip;
  const s = m.summary;

  return (
    <div>
      <Link href="/manifests" className="mb-3 inline-flex items-center gap-1.5 text-sm font-bold text-ink-500 hover:text-ink-900"><ArrowLeft className="h-4 w-4" aria-hidden />All manifests</Link>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl font-extrabold tracking-tight">{t.from.city} → {t.to.city}</h1>
          <p className="mt-1 text-sm font-semibold tabular-nums text-ink-500">{formatTimeIn(t.departsAt, t.from.zone)} {t.from.zone} · {localDateKey(t.departsAt, t.from.zone)} · {t.busPlate}{m.assignment.driver ? ` · driver ${m.assignment.driver.name}` : ""}</p>
        </div>
        <Card className="flex flex-wrap items-end gap-3 p-3">
          <div>
            <label htmlFor="auth" className="mb-1 block text-xs font-bold uppercase tracking-wider text-ink-500">Export for</label>
            <select id="auth" value={authority} onChange={(e) => setAuthority(e.target.value as typeof authority)} className={cn(inputCls, "w-52")}>
              {AUTHORITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          {([["csv", "CSV", FileText], ["xlsx", "Excel", FileSpreadsheet], ["pdf", "PDF", FileType2]] as const).map(([f, label, Icon]) => (
            <Button key={f} variant="dark" onClick={() => doExport(f)} disabled={!!exporting || s.total === 0}>{exporting === f ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" aria-hidden />}{label}</Button>
          ))}
        </Card>
      </div>
      {error ? <div className="mb-4"><Notice tone="error">{error}</Notice></div> : null}

      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Filter passengers">
        {([["ALL", `All ${s.total}`], ["PENDING_REVIEW", `Pending ${s.pending}`], ["VERIFIED", `Verified ${s.verified}`], ["REJECTED", `Rejected ${s.rejected}`]] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)} className={cn("rounded-full px-4 py-1.5 text-sm font-bold transition", filter === k ? "bg-brand-700 text-white shadow-sm" : "bg-white text-ink-700 ring-1 ring-ink-900/10 hover:ring-ink-900/40")}>{label}</button>
        ))}
        {s.missingDocuments > 0 ? <Badge tone="amber" className="self-center">{s.missingDocuments} without a photo</Badge> : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <Card className="max-h-[calc(100dvh-14rem)] overflow-auto">
          {list.length === 0 ? <p className="p-6 text-sm font-semibold text-ink-300">{s.total === 0 ? "No confirmed passengers on this departure yet." : "Nobody matches this filter."}</p> : null}
          <ul className="divide-y divide-ink-100">
            {list.map((p) => <PassengerRow key={p.passengerId} p={p} active={p.passengerId === selected} onSelect={() => setSelected(p.passengerId)} />)}
          </ul>
        </Card>
        <div>
          {selected ? <Detail key={selected} passengerId={selected} onChanged={load} onNext={() => { const i = list.findIndex((p) => p.passengerId === selected); const nxt = list.slice(i + 1).find((p) => p.status === "PENDING_REVIEW") ?? null; setSelected(nxt?.passengerId ?? selected); }} /> : (
            <Card className="grid min-h-64 place-items-center p-10 text-center text-ink-500"><div><ShieldQuestion className="mx-auto mb-3 h-10 w-10 text-ink-300" aria-hidden /><p className="font-semibold">Select a passenger to inspect their passport.</p><p className="mt-1 text-sm">Opening a record is written to the audit log.</p></div></Card>
          )}
        </div>
      </div>
    </div>
  );
}

function PassengerRow({ p, active, onSelect }: { p: ManifestPassenger; active: boolean; onSelect: () => void }) {
  const st = STATUS[p.status];
  return (
    <li>
      <button type="button" onClick={onSelect} aria-current={active} className={cn("flex w-full items-center gap-3 px-4 py-3 text-left transition", active ? "bg-flame-100" : "hover:bg-mist-50")}>
        <span className="grid h-9 w-11 shrink-0 place-items-center rounded-lg bg-brand-800 font-display text-lg font-extrabold text-flame-300">{p.seat}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold">{p.fullName}</span>
          <span className="block text-xs font-medium text-ink-500">{p.nationality} · {p.reference} · {p.fromCode}→{p.toCode}{p.channel === "POS" ? " · loket" : ""}</span>
        </span>
        <span className="flex flex-col items-end gap-1">
          <Badge tone={st.tone}><st.icon className="h-3 w-3" aria-hidden />{p.status === "PENDING_REVIEW" ? "pending" : p.status.toLowerCase()}</Badge>
          {!p.hasDocument ? <span className="text-[10px] font-bold text-amber-700">no photo</span> : null}
          {p.boarding !== "NOT_BOARDED" ? <span className={cn("text-[10px] font-bold uppercase", p.boarding === "BOARDED" ? "text-emerald-700" : "text-danger-700")}>{p.boarding.replace(/_/g, " ").toLowerCase()}</span> : null}
        </span>
      </button>
    </li>
  );
}

function Detail({ passengerId, onChanged, onNext }: { passengerId: string; onChanged: () => void; onNext: () => void }) {
  const [d, setD] = useState<PassengerDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [zoom, setZoom] = useState(false);

  useEffect(() => { call<PassengerDetail>(`admin/passengers/${passengerId}`).then(setD).catch((e) => setError(explain(e))); }, [passengerId]);

  async function decide(status: PassportStatus, note?: string) {
    setBusy(true);
    setError(null);
    try {
      await call(`admin/passengers/${passengerId}/review`, { method: "POST", json: { status, note } });
      setD((x) => (x ? { ...x, status } : x));
      setRejecting(false);
      await onChanged();
      if (status !== "PENDING_REVIEW") onNext();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }

  if (!d) return <Card className="p-8">{error ? <Notice tone="error">{error}</Notice> : <p className="animate-pulse text-ink-500">Loading…</p>}</Card>;

  const travelDate = localDateKey(d.trip.departsAt, d.trip.from.zone);
  const expiryOk = isPassportValidForTravel(d.passportExpiry, travelDate);
  const numberOk = /^[A-Z0-9]{5,20}$/.test(d.passportNumber);
  const st = STATUS[d.status];
  const isPdf = d.document?.contentType === "application/pdf";

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-brand-800 to-brand-900 px-5 py-4 text-white">
        <div><p className="font-display text-2xl font-extrabold">{d.fullName}</p><p className="text-xs font-medium text-mist-200/70">Seat {d.seat} · {d.booking.reference} · {d.booking.from}→{d.booking.to}</p></div>
        <Badge tone={st.tone}><st.icon className="h-3.5 w-3.5" aria-hidden />{st.label}</Badge>
      </div>

      <div className="grid gap-5 p-5 xl:grid-cols-2">
        <div>
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-500">Passport image</h3>
          {d.document ? (
            <div>
              {isPdf ? (
                <object data={d.document.url} type="application/pdf" className="h-80 w-full rounded-lg ring-1 ring-ink-900/10" aria-label="Passport PDF"><a href={d.document.url} target="_blank" rel="noopener noreferrer" className="underline">Open PDF</a></object>
              ) : (
                <button type="button" onClick={() => setZoom((z) => !z)} className={cn("group relative block w-full overflow-auto rounded-lg bg-ink-100 ring-1 ring-ink-900/10", zoom ? "max-h-[70vh] cursor-zoom-out" : "cursor-zoom-in")} aria-label={zoom ? "Zoom out" : "Zoom in"}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={d.document.url} alt={`Passport page of ${d.fullName}`} className={cn("mx-auto block", zoom ? "w-[200%] max-w-none" : "max-h-80 w-full object-contain")} referrerPolicy="no-referrer" />
                  {!zoom ? <span className="absolute right-2 top-2 rounded-md bg-black/60 p-1.5 text-white opacity-0 transition group-hover:opacity-100"><ZoomIn className="h-4 w-4" aria-hidden /></span> : null}
                </button>
              )}
              <p className="mt-2 text-xs font-medium text-ink-500">{d.document.fileName} · {(d.document.sizeBytes / 1024).toFixed(0)} KB · uploaded {d.document.uploadedAt.slice(0, 16).replace("T", " ")} UTC · link expires in 5 min</p>
            </div>
          ) : <Notice tone="info">No passport image has been uploaded for this passenger.</Notice>}
        </div>

        <div>
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-500">Details entered by the traveller</h3>
          <dl className="space-y-2.5 text-sm">
            <Row label="Full name" value={d.fullName} />
            <Row label="Passport number" value={d.passportNumber} mono check={numberOk} />
            <Row label="Nationality" value={d.nationality} />
            <Row label="Expiry" value={d.passportExpiry} mono check={expiryOk} note={expiryOk ? `≥ ${MIN_PASSPORT_VALIDITY_MONTHS} months after ${travelDate}` : `Less than ${MIN_PASSPORT_VALIDITY_MONTHS} months valid on ${travelDate} — border will refuse`} />
          </dl>
          <p className="mt-3 text-xs font-medium text-ink-500">Compare each value with the image. This view is recorded in the audit log.</p>
          {d.review ? <p className="mt-3 rounded-lg bg-mist-100 px-3 py-2 text-xs font-semibold text-ink-700">Last decision: {d.review.status.toLowerCase().replace("_", " ")} by {d.review.by}{d.review.note ? ` — “${d.review.note}”` : ""}</p> : null}
        </div>
      </div>

      <div className="border-t border-ink-100 bg-mist-50 p-5">
        {error ? <div className="mb-3"><Notice tone="error">{error}</Notice></div> : null}
        {rejecting ? (
          <div className="space-y-3">
            <p className="text-sm font-bold">Why is this passport rejected? <span className="font-medium text-ink-500">(the traveller sees this)</span></p>
            <div className="flex flex-wrap gap-2">{REASONS.map((r) => <button key={r} type="button" onClick={() => setReason(r)} className={cn("rounded-full px-3 py-1 text-xs font-bold ring-1", reason === r ? "bg-brand-600 text-white ring-brand-600" : "bg-white ring-ink-900/15 hover:ring-ink-900/40")}>{r}</button>)}</div>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Or type a reason…" maxLength={200} className={inputCls} aria-label="Rejection reason" />
            <div className="flex gap-2"><Button variant="crimson" onClick={() => decide("REJECTED", reason)} disabled={busy || !reason.trim()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}Confirm rejection</Button><Button variant="ghost" onClick={() => setRejecting(false)}>Cancel</Button></div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-3">
            <Button variant="green" size="lg" onClick={() => decide("VERIFIED")} disabled={busy || !d.document || d.status === "VERIFIED"}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" />}Verify passport</Button>
            <Button variant="crimson" size="lg" onClick={() => setRejecting(true)} disabled={busy || d.status === "REJECTED"}><X className="h-5 w-5" />Reject…</Button>
            <Button variant="outline" size="lg" onClick={() => decide("PENDING_REVIEW")} disabled={busy || d.status === "PENDING_REVIEW"}>Back to pending</Button>
          </div>
        )}
      </div>
    </Card>
  );
}

function Row({ label, value, mono, check, note }: { label: string; value: string; mono?: boolean; check?: boolean; note?: string }) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg bg-mist-50 px-3 py-2">
      <div className="min-w-0"><dt className="text-[11px] font-bold uppercase tracking-wider text-ink-500">{label}</dt><dd className={cn("break-all text-base font-bold", mono && "font-mono tracking-wider")}>{value}</dd>{note ? <p className={cn("text-xs font-semibold", check === false ? "text-danger-700" : "text-emerald-700")}>{note}</p> : null}</div>
      {check !== undefined ? (check ? <Check className="mt-1 h-5 w-5 shrink-0 text-emerald-600" aria-label="looks valid" /> : <ShieldAlert className="mt-1 h-5 w-5 shrink-0 text-danger-600" aria-label="problem" />) : null}
    </div>
  );
}
