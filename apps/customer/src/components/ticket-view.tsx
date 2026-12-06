"use client";

import { ArrowRight, CalendarClock, Check, CircleAlert, Download, Loader2, SearchX, ShieldAlert, ShieldCheck, ShieldQuestion, TriangleAlert, Undo2, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { LOCALE_LABELS, createT, formatDateIn, formatDuration, formatTimeIn, type Locale, type TranslationKey } from "@babadok/shared";
import { QrImage } from "@/components/qr-image";
import { StatusPanel } from "@/components/status-panel";
import { Button, buttonVariants } from "@/components/ui/button";
import { API_URL, type Departure } from "@/lib/api";
import { api, moneyLabel, tokenFor, type PassportStatus, type PublicBooking } from "@/lib/bookings";
import { cn } from "@/lib/utils";

const STATUS_KEY: Record<PublicBooking["status"], TranslationKey> = {
  PENDING_PAYMENT: "ticket.statusPending",
  CONFIRMED: "ticket.statusConfirmed",
  CANCELLED: "ticket.statusCancelled",
  EXPIRED: "ticket.statusExpired",
};

const PASSPORT_UI: Record<PassportStatus, { key: TranslationKey; cls: string; Icon: typeof ShieldCheck }> = {
  VERIFIED: { key: "ticket.passport.verified", cls: "bg-emerald-100 text-emerald-800", Icon: ShieldCheck },
  PENDING_REVIEW: { key: "ticket.passport.pending", cls: "bg-amber-100 text-amber-800", Icon: ShieldQuestion },
  REJECTED: { key: "ticket.passport.rejected", cls: "bg-red-100 text-red-800", Icon: ShieldAlert },
};

export function TicketView({ locale, reference }: { locale: Locale; reference: string }) {
  const t = createT(locale);
  const intl = LOCALE_LABELS[locale].intl;
  const [token, setToken] = useState<string | undefined>();
  const [b, setB] = useState<PublicBooking | null>(null);
  const [error, setError] = useState(false);
  const [panel, setPanel] = useState<null | "cancel" | "reschedule">(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async (tk: string) => {
    try {
      setB(await api<PublicBooking>(`/bookings/${reference}`, { token: tk }));
    } catch {
      setError(true);
    }
  }, [reference]);

  useEffect(() => {
    const tk = tokenFor(reference);
    setToken(tk);
    if (!tk) setError(true);
    else void load(tk);
  }, [reference, load]);

  async function download() {
    if (!token) return;
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/bookings/${reference}/ticket.pdf`, { headers: { "x-booking-token": token } });
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `Babadok-${reference}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      setNote(t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
<StatusPanel
        tone="warn"
        icon={<SearchX className="h-8 w-8" aria-hidden />}
        title={t("notFound.bookingTitle")}
        body={t("notFound.bookingBody")}
      >
        <Link href={`/${locale}/account`} className={buttonVariants({ variant: "gold" })}>{t("account.title")}</Link>
        <Link href={`/${locale}#book`} className={buttonVariants({ variant: "outline" })}>{t("notFound.search")}</Link>
      </StatusPanel>
    );
  }
  if (!b) return <p className="animate-pulse-soft text-ink-500">{t("common.loading")}</p>;

  const trip = b.trip;
  const confirmed = b.status === "CONFIRMED";
  const allVerified = b.passengers.every((p) => p.passportStatus === "VERIFIED");
  const anyRejected = b.passengers.some((p) => p.passportStatus === "REJECTED");

  const steps: Array<{ label: string; state: "done" | "current" | "todo" | "bad" }> = [
    { label: t("ticket.stepBooked"), state: "done" },
    { label: t("ticket.stepPaid"), state: confirmed ? "done" : "current" },
    { label: t("ticket.stepPassport"), state: !confirmed ? "todo" : anyRejected ? "bad" : allVerified ? "done" : "current" },
    { label: t("ticket.stepBoarding"), state: "todo" },
    ...(trip.crossesBorder ? [{ label: t("ticket.stepBorder"), state: "todo" as const }] : []),
    { label: t("ticket.stepArrived"), state: "todo" },
  ];

  return (
    <div className="space-y-8">
      {/* status banner */}
      <div className={cn("flex flex-wrap items-center justify-between gap-3 rounded-2xl p-5 shadow-card ring-1", confirmed ? "bg-emerald-50 ring-emerald-200" : b.status === "PENDING_PAYMENT" ? "bg-flame-100 ring-flame-300" : "bg-danger-50 ring-danger-200")}>
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-ink-500">{t("ticket.reference")}</p>
          <p className="font-display text-4xl font-extrabold tracking-widest text-ink-950">{b.reference}</p>
        </div>
        <span className={cn("rounded-full px-4 py-2 text-sm font-extrabold uppercase tracking-wider", confirmed ? "bg-emerald-600 text-white" : b.status === "PENDING_PAYMENT" ? "bg-flame-500 text-ink-950" : "bg-danger-600 text-white")}>
          {t(STATUS_KEY[b.status])}
        </span>
        {b.status === "PENDING_PAYMENT" ? (
          <Link href={`/${locale}/booking/${b.reference}/pay`} className={buttonVariants({ variant: "gold" })}>{t("ticket.payNow")}<ArrowRight className="h-4 w-4" /></Link>
        ) : null}
      </div>

      {b.status === "CANCELLED" && b.cancellation ? (
        <p role="status" className="rounded-xl bg-white p-4 text-sm font-semibold shadow-card">
          {b.cancellation.refunds.length > 0 ? t("ticket.refundedAs", { amounts: b.cancellation.refunds.map(moneyLabel_).join(" + ") }) : t("ticket.cancelNoRefund")}
        </p>
      ) : null}
      {note ? <p role="alert" className="rounded-xl bg-danger-50 p-4 text-sm font-semibold text-danger-700">{note}</p> : null}

      {/* trip */}
      <TripSummary trip={trip} intl={intl} t={t} />

      {/* timeline */}
      <section aria-label={t("ticket.timeline")} className="rounded-2xl bg-white p-5 shadow-card ring-1 ring-ink-900/5">
        <h2 className="font-display text-2xl font-extrabold text-ink-950">{t("ticket.timeline")}</h2>
        <ol className="mt-5 grid gap-4 sm:grid-flow-col sm:auto-cols-fr">
          {steps.map((s, i) => (
            <li key={s.label} className="relative flex items-center gap-3 sm:flex-col sm:text-center">
              {i > 0 ? <span aria-hidden className={cn("absolute -top-4 left-[1.15rem] h-4 w-0.5 sm:left-[calc(-50%+1.25rem)] sm:top-5 sm:h-0.5 sm:w-[calc(100%-2.5rem)]", s.state === "todo" ? "bg-ink-300/50" : "bg-flame-500")} /> : null}
              <span className={cn("relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-bold", s.state === "done" ? "bg-emerald-600 text-white" : s.state === "current" ? "bg-flame-500 text-ink-950 ring-4 ring-flame-300/60" : s.state === "bad" ? "bg-danger-600 text-white" : "bg-ink-300/40 text-ink-500")}>
                {s.state === "done" ? <Check className="h-5 w-5" aria-hidden /> : s.state === "bad" ? <X className="h-5 w-5" aria-hidden /> : i + 1}
              </span>
              <span className={cn("text-sm font-bold", s.state === "todo" ? "text-ink-500" : "text-ink-900")}>{s.label}</span>
            </li>
          ))}
        </ol>
      </section>

      {/* tickets */}
      <section className="grid gap-5 md:grid-cols-2">
        {b.passengers.map((p) => {
          const ui = PASSPORT_UI[p.passportStatus];
          return (
            <article key={p.id} className="overflow-hidden rounded-2xl bg-white shadow-card ring-1 ring-ink-900/5">
              <div className="flame-strip" aria-hidden />
              <div className="flex items-start justify-between gap-4 p-5">
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wider text-ink-500">{t("ticket.passengerLabel")}</p>
                  <p className="truncate font-display text-2xl font-extrabold text-ink-950">{p.fullName}</p>
                  <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
                    <div><dt className="text-xs font-bold uppercase tracking-wider text-ink-500">{t("ticket.seat")}</dt><dd className="font-display text-3xl font-extrabold text-brand-600">{p.seat}</dd></div>
                    <div><dt className="text-xs font-bold uppercase tracking-wider text-ink-500">{t("ticket.bus")}</dt><dd className="font-bold">{trip.busPlate}</dd></div>
                    <div><dt className="text-xs font-bold uppercase tracking-wider text-ink-500">{t("passenger.nationality")}</dt><dd className="font-bold">{p.nationality}</dd></div>
                    <div><dt className="text-xs font-bold uppercase tracking-wider text-ink-500">{t("ticket.passportLabel")}</dt><dd className="font-bold tracking-wider">{p.passportMasked}</dd></div>
                  </dl>
                </div>
                {confirmed && p.ticketCode ? (
                  <div className="shrink-0 text-center">
                    <QrImage value={p.ticketCode} size={132} label={`${t("ticket.title")} ${p.seat}`} />
                    <p className="mt-1 max-w-[132px] text-[10px] font-semibold leading-tight text-ink-500">{t("ticket.scanAtBoarding")}</p>
                  </div>
                ) : null}
              </div>
              <div className={cn("flex items-center gap-2 px-5 py-3 text-sm font-extrabold uppercase tracking-wider", ui.cls)}>
                <ui.Icon className="h-5 w-5" aria-hidden />
                {t(ui.key)}
              </div>
              {p.passportStatus !== "VERIFIED" && confirmed ? (
                <div className="space-y-2 bg-mist-50 px-5 py-3 text-xs font-semibold text-ink-700">
                  <p className="flex items-start gap-2">
                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-flame-600" aria-hidden />
                    {t(p.passportStatus === "REJECTED" ? "ticket.warnRejected" : "ticket.warnPending")}
                  </p>
                  {p.passportStatus === "REJECTED" && p.reviewNote ? <p className="rounded-lg bg-danger-50 px-3 py-2 text-danger-700">{t("ticket.rejectedBecause", { reason: p.reviewNote })}</p> : null}
                </div>
              ) : null}
              {token && b.status !== "CANCELLED" && b.status !== "EXPIRED" && (p.passportStatus === "REJECTED" || !p.hasDocument) ? (
                <PassportUpload reference={reference} token={token} passengerId={p.id} label={t(p.hasDocument ? "ticket.reupload" : "ticket.uploadNow")} doneLabel={t("ticket.reuploaded")} errorLabel={t("passenger.uploadFailed")} onDone={() => load(token)} />
              ) : null}
            </article>
          );
        })}
      </section>

      {/* actions */}
      {confirmed ? (
        <section className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <Button size="lg" onClick={download} disabled={busy}>
              {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <Download className="h-5 w-5" aria-hidden />}
              {b.passengers.length > 1 ? t("ticket.downloadAll") : t("ticket.download")}
            </Button>
            <Button size="lg" variant="outline" onClick={() => setPanel(panel === "reschedule" ? null : "reschedule")} aria-expanded={panel === "reschedule"}>
              <CalendarClock className="h-5 w-5" aria-hidden />{t("ticket.reschedule")}
            </Button>
            <Button size="lg" variant="outline" onClick={() => setPanel(panel === "cancel" ? null : "cancel")} aria-expanded={panel === "cancel"}>
              <Undo2 className="h-5 w-5" aria-hidden />{t("ticket.cancel")}
            </Button>
          </div>
          <p className="text-xs font-medium text-ink-500">{t("ticket.policy")}</p>

          {panel === "cancel" && token ? <CancelPanel locale={locale} reference={reference} token={token} onDone={(nb) => { setB(nb); setPanel(null); }} onClose={() => setPanel(null)} /> : null}
          {panel === "reschedule" && token ? <ReschedulePanel locale={locale} reference={reference} token={token} onDone={(nb) => { setB(nb); setPanel(null); setNote(null); }} onClose={() => setPanel(null)} /> : null}
        </section>
      ) : null}
    </div>
  );
}

const moneyLabel_ = (r: { currency: "USD" | "IDR"; amountMinor: number }) => moneyLabel(r);

/** Upload (or replace) one passenger's passport photo. The server checks the real file type, not the one the browser claims. */
function PassportUpload({ reference, token, passengerId, label, doneLabel, errorLabel, onDone }: { reference: string; token: string; passengerId: string; label: string; doneLabel: string; errorLabel: string; onDone: () => void }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  async function send(file: File) {
    setState("busy");
    try {
      const res = await fetch(`${API_URL}/bookings/${reference}/passengers/${passengerId}/passport`, { method: "POST", headers: { "content-type": file.type, "x-booking-token": token, "x-file-name": encodeURIComponent(file.name) }, body: file });
      if (!res.ok) throw new Error(String(res.status));
      setState("done");
      onDone();
    } catch {
      setState("error");
    }
  }
  return (
    <div className="border-t border-ink-100 bg-white px-5 py-3">
      {state === "done" ? <p role="status" className="text-sm font-bold text-emerald-700">{doneLabel}</p> : (
        <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl border-2 border-ink-900/80 px-4 text-sm font-bold transition hover:bg-ink-900 hover:text-white focus-within:ring-4 focus-within:ring-flame-400/40">
          {state === "busy" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          {label}
          <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="sr-only" disabled={state === "busy"} onChange={(e) => e.target.files?.[0] && send(e.target.files[0])} />
        </label>
      )}
      {state === "error" ? <p role="alert" className="mt-2 text-sm font-semibold text-danger-700">{errorLabel}</p> : null}
    </div>
  );
}

function TripSummary({ trip, intl, t }: { trip: Departure; intl: string; t: ReturnType<typeof createT> }) {
  const other = (z: "WITA" | "TLT") => (z === "WITA" ? "TLT" : "WITA");
  return (
    <section className="night-backdrop overflow-hidden rounded-2xl p-6 text-white shadow-card">
      <p className="text-xs font-bold uppercase tracking-wider text-flame-300">{trip.operator.name} · {formatDateIn(trip.departsAt, trip.from.zone, intl)}</p>
      <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-4">
        <div>
          <p className="font-display text-4xl font-extrabold tabular-nums">{formatTimeIn(trip.departsAt, trip.from.zone)}<span className="ml-1 text-base text-flame-300">{trip.from.zone}</span></p>
          <p className="text-xs tabular-nums text-mist-200/80">{formatTimeIn(trip.departsAt, other(trip.from.zone))} {other(trip.from.zone)}</p>
          <p className="mt-1 font-display text-xl font-bold">{trip.from.city}</p>
          <p className="text-xs text-mist-200/80">{trip.from.name}</p>
        </div>
        <div className="flex flex-col items-center gap-1 text-flame-300">
          <span className="text-xs font-bold tabular-nums">{formatDuration(trip.durationMinutes)}</span>
          <ArrowRight className="h-6 w-6" aria-hidden />
        </div>
        <div className="text-right">
          <p className="font-display text-4xl font-extrabold tabular-nums">{formatTimeIn(trip.arrivesAt, trip.to.zone)}<span className="ml-1 text-base text-flame-300">{trip.to.zone}</span></p>
          <p className="text-xs tabular-nums text-mist-200/80">{formatTimeIn(trip.arrivesAt, other(trip.to.zone))} {other(trip.to.zone)}</p>
          <p className="mt-1 font-display text-xl font-bold">{trip.to.city}</p>
          <p className="text-xs text-mist-200/80">{trip.to.name}</p>
        </div>
      </div>
    </section>
  );
}

function CancelPanel({ locale, reference, token, onDone, onClose }: { locale: Locale; reference: string; token: string; onDone: (b: PublicBooking) => void; onClose: () => void }) {
  const t = createT(locale);
  const [quote, setQuote] = useState<{ percent: number; refunds: Array<{ currency: "USD" | "IDR"; amountMinor: number }> } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);

  useEffect(() => {
    api<typeof quote>(`/bookings/${reference}/cancel-quote`, { token }).then(setQuote).catch(() => setErr(true));
  }, [reference, token]);

  async function confirm() {
    setBusy(true);
    try {
      onDone(await api<PublicBooking>(`/bookings/${reference}/cancel`, { method: "POST", token }));
    } catch {
      setErr(true);
      setBusy(false);
    }
  }

  return (
    <div role="region" aria-label={t("ticket.cancelTitle")} className="rounded-2xl border-2 border-danger-500/40 bg-white p-5 shadow-card">
      <h3 className="flex items-center gap-2 font-display text-2xl font-extrabold text-danger-700"><TriangleAlert className="h-5 w-5" aria-hidden />{t("ticket.cancelTitle")}</h3>
      {!quote && !err ? <p className="mt-3 animate-pulse-soft text-ink-500">{t("common.loading")}</p> : null}
      {err ? <p role="alert" className="mt-3 font-semibold text-danger-700">{t("common.error")}</p> : null}
      {quote ? (
        <p className="mt-3 font-semibold text-ink-800">
          {quote.percent > 0 ? t("ticket.cancelRefund", { percent: quote.percent, amounts: quote.refunds.map(moneyLabel_).join(" + ") }) : t("ticket.cancelNoRefund")}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-3">
        <Button variant="danger" onClick={confirm} disabled={!quote || busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{t("ticket.cancelConfirm")}</Button>
        <Button variant="ghost" onClick={onClose}>{t("ticket.cancelKeep")}</Button>
      </div>
    </div>
  );
}

function ReschedulePanel({ locale, reference, token, onDone, onClose }: { locale: Locale; reference: string; token: string; onDone: (b: PublicBooking) => void; onClose: () => void }) {
  const t = createT(locale);
  const intl = LOCALE_LABELS[locale].intl;
  const [data, setData] = useState<{ allowed: boolean; options: Departure[] } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err, setErr] = useState(false);

  useEffect(() => {
    api<{ allowed: boolean; options: Departure[] }>(`/bookings/${reference}/reschedule-options`, { token }).then(setData).catch(() => setErr(true));
  }, [reference, token]);

  async function move(id: string) {
    setBusyId(id);
    try {
      onDone(await api<PublicBooking>(`/bookings/${reference}/reschedule`, { method: "POST", token, body: { tripId: id } }));
    } catch {
      setErr(true);
      setBusyId(null);
    }
  }

  return (
    <div role="region" aria-label={t("ticket.rescheduleTitle")} className="rounded-2xl border-2 border-flame-500/60 bg-white p-5 shadow-card">
      <h3 className="font-display text-2xl font-extrabold text-ink-950">{t("ticket.rescheduleTitle")}</h3>
      <p className="mt-1 text-sm font-medium text-ink-500">{t("ticket.rescheduleBody")}</p>
      {!data && !err ? <p className="mt-3 animate-pulse-soft text-ink-500">{t("common.loading")}</p> : null}
      {err ? <p role="alert" className="mt-3 font-semibold text-danger-700">{t("common.error")}</p> : null}
      {data && !data.allowed ? <p className="mt-3 font-semibold text-ink-700">{t("ticket.rescheduleClosed")}</p> : null}
      {data?.allowed && data.options.length === 0 ? <p className="mt-3 font-semibold text-ink-700">{t("ticket.rescheduleNone")}</p> : null}
      <ul className="mt-4 grid gap-3">
        {data?.options.map((o) => (
          <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-mist-50 p-3 ring-1 ring-ink-900/5">
            <div>
              <p className="font-bold">{formatDateIn(o.departsAt, o.from.zone, intl)}</p>
              <p className="text-sm font-semibold tabular-nums text-ink-700">{formatTimeIn(o.departsAt, o.from.zone)} {o.from.zone} → {formatTimeIn(o.arrivesAt, o.to.zone)} {o.to.zone}</p>
            </div>
            <Button size="sm" onClick={() => move(o.id)} disabled={busyId !== null}>{busyId === o.id ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{t("ticket.rescheduleConfirm")}</Button>
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="sm" className="mt-3" onClick={onClose}>{t("common.cancel")}</Button>
    </div>
  );
}
