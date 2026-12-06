"use client";

import { ArrowRight, Banknote, Camera, CheckCircle2, Loader2, Printer, Radio, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LAYOUTS, STOPS, dualPrice, earliestAcceptableExpiry, formatDuration, formatTimeIn, localDateKey, passengerIntakeSchema, type FxRate, type SeatState } from "@babadok/shared";
import { Badge, Button, Card, Notice, PageTitle, inputCls } from "@/components/ui";
import { ApiError, call, explain, openPdf } from "@/lib/client";
import type { Trip } from "@/lib/types";
import { cn, idr, usd } from "@/lib/utils";

interface Pax { fullName: string; passportNumber: string; nationality: string; passportExpiry: string }
const EMPTY: Pax = { fullName: "", passportNumber: "", nationality: "", passportExpiry: "" };
const NATS = ["IDN", "TLS", "PRT", "AUS", "SGP", "MYS", "PHL", "CHN", "JPN", "KOR", "IND", "NZL", "USA", "GBR", "BRA"];
type Step = "search" | "seats" | "details" | "done";
interface SaleResult { booking: { reference: string; passengers: Array<{ id: string; seat: string; fullName: string }> }; cash: { currency: "USD" | "IDR"; amountMinor: number } }

/** Loket / point of sale: fast walk-in sale, cash in either currency, ticket printed at the counter. */
export function PosSale() {
  const [step, setStep] = useState<Step>("search");
  const [from, setFrom] = useState("KPG");
  const [to, setTo] = useState("DIL");
  const [date, setDate] = useState(() => localDateKey(new Date(), "WITA"));
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [fx, setFx] = useState<FxRate | null>(null);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [seats, setSeats] = useState<Record<string, SeatState>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [live, setLive] = useState(false);
  const [pax, setPax] = useState<Record<string, Pax>>({});
  const [phone, setPhone] = useState("");
  const [cash, setCash] = useState<"USD" | "IDR">("USD");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<Record<string, Record<string, string>>>({});
  const [sale, setSale] = useState<SaleResult | null>(null);
  const [scanned, setScanned] = useState<Record<string, boolean>>({});
  const token = useRef<string>(typeof crypto !== "undefined" ? crypto.randomUUID() : "");
  const selectedRef = useRef<string[]>([]);
  selectedRef.current = selected;
  const tripRef = useRef<Trip | null>(null);
  tripRef.current = trip;

  const releaseAll = useCallback(() => {
    const t = tripRef.current;
    if (!t || selectedRef.current.length === 0) return;
    void fetch(`/api/schedules/${t.id}/seats/release`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ seats: selectedRef.current, token: token.current }), keepalive: true }).catch(() => undefined);
  }, []);
  useEffect(() => () => releaseAll(), [releaseAll]);

  // ── step 1: search ──
  async function search(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await call<{ fx: FxRate; departures: Trip[] }>(`departures?from=${from}&to=${to}&date=${date}&passengers=1`);
      setTrips(r.departures);
      setFx(r.fx);
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }

  // ── step 2: live seat map ──
  useEffect(() => {
    if (step !== "seats" || !trip) return;
    const es = new EventSource(`/api/schedules/${trip.id}/seats/stream`);
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    es.addEventListener("snapshot", (e) => { setSeats((JSON.parse((e as MessageEvent).data) as { seats: Record<string, SeatState> }).seats); setLive(true); });
    const apply = (s: SeatState) => (e: Event) => {
      const ev = JSON.parse((e as MessageEvent).data) as { seats: string[] };
      setSeats((cur) => ({ ...cur, ...Object.fromEntries(ev.seats.map((x) => [x, s])) }));
      if (s === "AVAILABLE") setSelected((cur) => cur.filter((x) => !ev.seats.includes(x))); // our hold lapsed
    };
    es.addEventListener("held", apply("HELD"));
    es.addEventListener("released", apply("AVAILABLE"));
    es.addEventListener("sold", apply("SOLD"));
    return () => es.close();
  }, [step, trip]);

  function pick(t: Trip) {
    token.current = crypto.randomUUID();
    setTrip(t);
    setSeats({});
    setSelected([]);
    setStep("seats");
  }

  async function toggle(seat: string) {
    if (!trip || busy) return;
    setError(null);
    setBusy(true);
    try {
      if (selected.includes(seat)) {
        const next = selected.filter((s) => s !== seat);
        setSelected(next);
        await call(`schedules/${trip.id}/seats/release`, { method: "POST", json: { seats: [seat], token: token.current } });
      } else {
        if (selected.length >= 6) return;
        await call(`schedules/${trip.id}/seats/hold`, { method: "POST", json: { seats: [...selected, seat], token: token.current } });
        setSelected((s) => [...s, seat]);
      }
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }

  // ── step 3: details & cash ──
  const travelDate = trip ? localDateKey(trip.departsAt, trip.from.zone) : "";
  const total = useMemo(() => (trip && fx ? dualPrice(trip.fareUsdCents * Math.max(1, selected.length), fx) : null), [trip, fx, selected.length]);
  const sorted = useMemo(() => [...selected].sort((a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b)), [selected]);

  async function complete() {
    if (!trip) return;
    const schema = passengerIntakeSchema(travelDate);
    const errs: Record<string, Record<string, string>> = {};
    for (const s of sorted) {
      const r = schema.safeParse(pax[s] ?? EMPTY);
      if (!r.success) errs[s] = Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message === "passport_expires_too_soon" ? `Must be valid ≥ 6 months after ${travelDate}` : "Check this field"]));
    }
    setFieldErr(errs);
    if (Object.keys(errs).length > 0) return;

    setBusy(true);
    setError(null);
    try {
      const res = await call<SaleResult>("admin/pos/bookings", {
        method: "POST",
        json: { tripId: trip.id, from: trip.from.code, to: trip.to.code, cashCurrency: cash, holdToken: token.current, contact: phone.trim() ? { phone: phone.trim() } : undefined, passengers: sorted.map((s) => ({ seat: s, ...(pax[s] ?? EMPTY) })) },
      });
      setSelected([]); // seats are now sold, nothing left to release
      setSale(res);
      setStep("done");
    } catch (err) {
      if (err instanceof ApiError && err.code === "INVALID_PASSENGERS") {
        const issues = (err.body?.issues as Array<{ index: number; field: string; code: string }> | undefined) ?? [];
        setFieldErr(Object.fromEntries(issues.map((i) => [sorted[i.index] ?? "", { [i.field]: i.code === "passport_expires_too_soon" ? "Passport expires too soon" : "Check this field" }])));
      }
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }

  async function scan(pid: string, file: File) {
    try {
      await call(`admin/passengers/${pid}/passport`, { method: "POST", raw: await file.arrayBuffer(), contentType: file.type || "application/octet-stream" });
      setScanned((s) => ({ ...s, [pid]: true }));
    } catch (e) {
      setError(explain(e));
    }
  }

  function reset() {
    setStep("search");
    setTrip(null);
    setTrips(null);
    setSelected([]);
    setPax({});
    setPhone("");
    setSale(null);
    setScanned({});
    setFieldErr({});
    setError(null);
    token.current = crypto.randomUUID();
  }

  const layout = trip ? LAYOUTS[trip.layout] : null;

  return (
    <div>
      <PageTitle title="Loket · walk-in sale" sub="Sell a ticket at the counter. Cash in US dollars or Rupiah; seats are locked live with the online shop.">
        {step !== "search" && step !== "done" ? <Button variant="outline" onClick={() => { releaseAll(); reset(); }}><RotateCcw className="h-4 w-4" />Start over</Button> : null}
      </PageTitle>
      {error ? <div className="mb-4"><Notice tone="error">{error}</Notice></div> : null}

      {step === "search" ? (
        <div className="grid gap-6 xl:grid-cols-[360px_minmax(0,1fr)]">
          <Card className="p-5">
            <form onSubmit={search} className="space-y-4">
              <Field label="From" id="from"><select id="from" value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls}>{STOPS.map((s) => <option key={s.code} value={s.code}>{s.city} — {s.name}</option>)}</select></Field>
              <Field label="To" id="to"><select id="to" value={to} onChange={(e) => setTo(e.target.value)} className={inputCls}>{STOPS.map((s) => <option key={s.code} value={s.code}>{s.city} — {s.name}</option>)}</select></Field>
              <Field label="Date (origin's local calendar)" id="date"><input id="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} required /></Field>
              <Button type="submit" size="lg" className="w-full" disabled={busy || from === to}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : null}Find departures</Button>
            </form>
          </Card>
          <div className="space-y-3">
            {trips && trips.length === 0 ? <Notice tone="info">No bookable departures. Walk-in sales close 30 minutes before departure.</Notice> : null}
            {trips?.map((t) => (
              <button key={t.id} type="button" onClick={() => pick(t)} className="block w-full text-left">
                <Card className="flex flex-wrap items-center justify-between gap-4 p-4 transition hover:ring-flame-500">
                  <div>
                    <div className="flex items-center gap-2"><Badge tone="gold">Babadok Express</Badge><span className="text-xs font-semibold text-ink-500">{t.busPlate}</span></div>
                    <p className="mt-1 font-display text-3xl font-extrabold tabular-nums">{formatTimeIn(t.departsAt, t.from.zone)}<span className="ml-1 text-sm text-brand-600">{t.from.zone}</span> <ArrowRight className="mx-1 inline h-4 w-4 text-flame-600" aria-hidden /> {formatTimeIn(t.arrivesAt, t.to.zone)}<span className="ml-1 text-sm text-brand-600">{t.to.zone}</span></p>
                    <p className="text-sm font-semibold text-ink-500">{formatDuration(t.durationMinutes)} · {t.seatsLeft} seats left</p>
                  </div>
                  <div className="text-right"><p className="font-display text-3xl font-extrabold text-brand-600">{t.price.usdLabel}</p><p className="text-sm font-bold">{t.price.idrLabel}</p></div>
                </Card>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {step === "seats" && trip && layout ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between"><h2 className="font-display text-2xl font-extrabold">Seats</h2><Badge tone={live ? "green" : "amber"}><Radio className="h-3 w-3" aria-hidden />{live ? "live" : "connecting"}</Badge></div>
            <div className="mx-auto w-fit space-y-2" role="group" aria-label="Seat map">
              {[
                ...Array.from({ length: layout.rows }, (_, i) => ({ r: i + 1, cols: layout.columns as readonly string[] })),
                ...(layout.bench ? [{ r: layout.rows + 1, cols: layout.bench as readonly string[] }] : []),
              ].map(({ r, cols }) => (
                <div key={r} className={cn("flex items-center gap-1.5", r > layout.rows && "mt-4 border-t border-dashed border-ink-900/15 pt-3")}>
                  <span className="w-6 text-right text-[11px] font-bold text-ink-300">{r}</span>
                  {cols.map((c, i) => {
                    if (c === "_") return <span key={i} className="w-5" aria-hidden />;
                    const id = `${r}${c}`;
                    const mine = selected.includes(id);
                    const st = seats[id];
                    const off = !st || st === "SOLD" || (st === "HELD" && !mine);
                    return (
                      <button key={id} type="button" disabled={off || busy} onClick={() => toggle(id)} aria-pressed={mine} aria-label={`${id} ${mine ? "selected" : st === "SOLD" ? "sold" : st === "HELD" ? "held" : "available"}`}
                        className={cn("grid h-11 place-items-center rounded-t-xl rounded-b-md border-2 text-[11px] font-bold transition", r > layout.rows ? "w-[2.35rem]" : "w-11", mine ? "border-flame-600 bg-flame-500 text-ink-950" : st === "SOLD" ? "border-ink-900 bg-ink-800 text-ink-500" : st === "HELD" ? "border-ink-300 bg-ink-100 text-ink-500" : !st ? "border-ink-100 bg-ink-100/50" : "border-brand-300 bg-white hover:bg-brand-50")}>
                        {st === "SOLD" ? <X className="h-3.5 w-3.5" aria-hidden /> : id}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </Card>
          <Card className="h-fit p-5">
            <p className="font-display text-2xl font-extrabold">{trip.from.city} → {trip.to.city}</p>
            <p className="text-sm font-semibold tabular-nums text-ink-500">{formatTimeIn(trip.departsAt, trip.from.zone)} {trip.from.zone} · {trip.busPlate}</p>
            <p className="mt-4 text-xs font-bold uppercase tracking-wider text-ink-500">Selected ({selected.length}/6)</p>
            <div className="mt-2 flex min-h-9 flex-wrap gap-2">{sorted.length === 0 ? <span className="text-sm text-ink-300">Tap seats on the map</span> : sorted.map((s) => <span key={s} className="rounded-lg bg-flame-500 px-2.5 py-1 text-sm font-bold text-ink-950">{s}</span>)}</div>
            {total && selected.length > 0 ? <p className="mt-4 font-display text-4xl font-extrabold text-brand-600 tabular-nums">{total.usdLabel} <span className="text-lg text-ink-700">· {total.idrLabel}</span></p> : null}
            <Button size="lg" className="mt-5 w-full" disabled={selected.length === 0} onClick={() => { setPax(Object.fromEntries(sorted.map((s) => [s, pax[s] ?? EMPTY]))); setStep("details"); }}>Passenger details<ArrowRight className="h-5 w-5" /></Button>
          </Card>
        </div>
      ) : null}

      {step === "details" && trip && total ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-4">
            {sorted.map((s, idx) => {
              const p = pax[s] ?? EMPTY;
              const e = fieldErr[s] ?? {};
              const set = (k: keyof Pax, v: string) => setPax((x) => ({ ...x, [s]: { ...(x[s] ?? EMPTY), [k]: v } }));
              return (
                <Card key={s} className="p-4">
                  <div className="mb-3 flex items-center gap-3"><span className="rounded-lg bg-flame-500 px-3 py-1 font-display text-lg font-extrabold">{s}</span><span className="text-sm font-bold text-ink-500">Passenger {idx + 1}</span></div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Full name (as in passport)" id={`n-${s}`} error={e.fullName} className="sm:col-span-2"><input id={`n-${s}`} value={p.fullName} onChange={(x) => set("fullName", x.target.value)} className={cn(inputCls, e.fullName && "border-danger-500")} autoComplete="off" /></Field>
                    <Field label="Passport number" id={`p-${s}`} error={e.passportNumber}><input id={`p-${s}`} value={p.passportNumber} onChange={(x) => set("passportNumber", x.target.value.toUpperCase())} className={cn(inputCls, "font-mono tracking-widest", e.passportNumber && "border-danger-500")} autoComplete="off" spellCheck={false} /></Field>
                    <Field label="Nationality" id={`c-${s}`} error={e.nationality}><select id={`c-${s}`} value={p.nationality} onChange={(x) => set("nationality", x.target.value)} className={cn(inputCls, e.nationality && "border-danger-500")}><option value="" />{NATS.map((n) => <option key={n}>{n}</option>)}</select></Field>
                    <Field label={`Expiry (≥ ${earliestAcceptableExpiry(travelDate)})`} id={`e-${s}`} error={e.passportExpiry}><input id={`e-${s}`} type="date" value={p.passportExpiry} onChange={(x) => set("passportExpiry", x.target.value)} className={cn(inputCls, e.passportExpiry && "border-danger-500")} /></Field>
                  </div>
                </Card>
              );
            })}
            <Card className="p-4"><Field label="Contact phone (optional — for passport & schedule messages)" id="phone"><input id="phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} placeholder="+670…" /></Field></Card>
          </div>

          <Card className="h-fit p-5 xl:sticky xl:top-6">
            <h2 className="font-display text-2xl font-extrabold">Cash received</h2>
            {/* one option per row: the label on the left and the amount on the right, so even Rp 10.000.000 fits this narrow panel */}
            <div role="radiogroup" className="mt-3 grid gap-2">
              {(["USD", "IDR"] as const).map((c) => (
                <button key={c} type="button" role="radio" aria-checked={cash === c} onClick={() => setCash(c)} className={cn("flex items-center justify-between gap-3 rounded-xl border-2 px-4 py-3 text-left transition", cash === c ? "border-brand-600 bg-brand-50" : "border-ink-900/10 hover:border-flame-500")}>
                  <span className="flex items-center gap-2.5">
                    <span aria-hidden className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2", cash === c ? "border-brand-600" : "border-ink-300")}>
                      <span className={cn("h-2.5 w-2.5 rounded-full transition", cash === c ? "bg-brand-600" : "bg-transparent")} />
                    </span>
                    <span className="text-xs font-bold uppercase tracking-wide text-ink-500">{c === "USD" ? "US dollars" : "Rupiah"}</span>
                  </span>
                  <span className="whitespace-nowrap font-display text-lg font-extrabold tabular-nums text-brand-600">{c === "USD" ? usd(total.usdCents) : idr(total.idr)}</span>
                </button>
              ))}
            </div>
            <p className="mt-3 text-xs font-medium text-ink-500">{selected.length} × {usd(trip.fareUsdCents)} · rate 1 USD = {fx ? new Intl.NumberFormat("id-ID").format(fx.idrPerUsd) : "—"} IDR</p>
            <Button size="lg" className="mt-5 w-full" onClick={complete} disabled={busy}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Banknote className="h-5 w-5" />}Take cash &amp; issue ticket</Button>
          </Card>
        </div>
      ) : null}

      {step === "done" && sale ? (
        <Card className="mx-auto max-w-2xl overflow-hidden">
          <div className="bg-emerald-600 p-6 text-center text-white"><CheckCircle2 className="mx-auto h-12 w-12" aria-hidden /><p className="mt-2 font-display text-3xl font-extrabold">Sale complete</p><p className="font-display text-5xl font-extrabold tracking-widest">{sale.booking.reference}</p><p className="mt-1 text-sm font-semibold">Cash: {sale.cash.currency === "USD" ? usd(sale.cash.amountMinor) : idr(sale.cash.amountMinor)}</p></div>
          <div className="space-y-3 p-5">
            <Button size="lg" className="w-full" onClick={() => openPdf(`admin/pos/bookings/${sale.booking.reference}/ticket.pdf`).catch((e) => setError(explain(e)))}><Printer className="h-5 w-5" />Print ticket (PDF)</Button>
            <p className="pt-2 text-xs font-bold uppercase tracking-wider text-ink-500">Scan passports (sends to the manifest officer for review)</p>
            {sale.booking.passengers.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-3 rounded-lg bg-mist-50 px-3 py-2">
                <span className="text-sm font-bold">{p.seat} · {p.fullName}</span>
                {scanned[p.id] ? <Badge tone="green">photo sent</Badge> : (
                  <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border-2 border-ink-900/20 bg-white px-3 text-sm font-bold hover:border-ink-900 focus-within:ring-4 focus-within:ring-flame-400/40"><Camera className="h-4 w-4" aria-hidden />Scan / photo<input type="file" accept="image/*,application/pdf" capture="environment" className="sr-only" onChange={(e) => e.target.files?.[0] && scan(p.id, e.target.files[0])} /></label>
                )}
              </div>
            ))}
            <Button variant="outline" size="lg" className="w-full" onClick={reset}>New sale</Button>
          </div>
        </Card>
      ) : null}
    </div>
  );
}

function Field({ label, id, error, className, children }: { label: string; id: string; error?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-xs font-bold uppercase tracking-wider text-ink-500">{label}</label>
      {children}
      {error ? <p role="alert" className="mt-1 text-xs font-semibold text-danger-700">{error}</p> : null}
    </div>
  );
}
