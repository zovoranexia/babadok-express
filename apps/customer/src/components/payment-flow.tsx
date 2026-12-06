"use client";

import { ArrowRight, Banknote, Building2, CreditCard, Loader2, QrCode, SearchX, Smartphone, Timer, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createT, formatIdr, formatRate, formatTimeIn, formatUsd, splitCheckout, type Locale } from "@babadok/shared";
import { QrImage } from "@/components/qr-image";
import { StatusPanel } from "@/components/status-panel";
import { Button, buttonVariants } from "@/components/ui/button";
import { ApiError, api, tokenFor, type Instructions, type PaymentMethod, type PublicBooking } from "@/lib/bookings";
import { cn } from "@/lib/utils";

type Mode = "usd" | "idr" | "split";
interface IntentRes {
  intent: { id: string; method: PaymentMethod; currency: "USD" | "IDR"; amountMinor: number; instructions: Instructions };
  booking: PublicBooking;
}

const VA_BANKS = ["BCA", "MANDIRI", "BNI", "BRI"];
const EWALLETS = ["GOPAY", "OVO", "DANA", "SHOPEEPAY"];
const TL_BANKS = [
  { id: "BNU", label: "BNU Timor-Leste" },
  { id: "BANCO_MANDIRI_TL", label: "Banco Mandiri TL" },
  { id: "ANZ_TL", label: "ANZ Timor-Leste" },
  { id: "BNCTL", label: "BNCTL" },
];

const fmt = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

export function PaymentFlow({ locale, reference }: { locale: Locale; reference: string }) {
  const t = createT(locale);
  const router = useRouter();

  const [token, setToken] = useState<string | undefined>();
  const [booking, setBooking] = useState<PublicBooking | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [mode, setMode] = useState<Mode>("idr");
  const [usdPortion, setUsdPortion] = useState(0);
  const [method, setMethod] = useState<PaymentMethod>("QRIS");
  const [provider, setProvider] = useState<string>("BCA");
  const [intent, setIntent] = useState<IntentRes["intent"] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "error" | "ok"; text: string; retry?: boolean } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // ── load ──
  const refresh = useCallback(async (tk: string) => {
    try {
      const b = await api<PublicBooking>(`/bookings/${reference}`, { token: tk });
      setBooking(b);
      if (b.status === "CONFIRMED") router.replace(`/${locale}/booking/${reference}`);
      return b;
    } catch {
      setLoadError(true);
      return null;
    }
  }, [reference, locale, router]);

  useEffect(() => {
    const tk = tokenFor(reference);
    setToken(tk);
    if (!tk) setLoadError(true);
    else void refresh(tk).then((b) => b && setUsdPortion(Math.max(100, Math.round(b.total.usdCents / 2 / 100) * 100)));
  }, [reference, refresh]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // ── what are we charging right now? ──
  const usdLegPaid = booking?.payments.some((p) => p.currency === "USD" && p.status === "CAPTURED") ?? false;
  const leg: "USD" | "IDR" = !booking ? "IDR" : mode === "usd" ? "USD" : mode === "idr" ? "IDR" : usdLegPaid ? "IDR" : "USD";
  const legAmountMinor = useMemo(() => {
    if (!booking) return 0;
    if (leg === "IDR") return booking.due.idr;
    return mode === "split" ? Math.min(usdPortion, booking.due.usdCents) : booking.due.usdCents;
  }, [booking, leg, mode, usdPortion]);

  // keep the selected method consistent with the leg's currency
  useEffect(() => {
    setIntent(null);
    setMethod(leg === "USD" ? "CARD" : "QRIS");
    setProvider(leg === "USD" ? "" : "BCA");
  }, [leg]);

  const split = booking && mode === "split" && !usdLegPaid ? splitCheckout(booking.total.usdCents, usdPortion, booking.fx) : null;
  const remaining = booking?.holdExpiresAt ? new Date(booking.holdExpiresAt).getTime() - now : 0;
  const expired = booking ? booking.status === "EXPIRED" || (booking.status === "PENDING_PAYMENT" && !booking.holdExpiresAt) : false;

  async function start() {
    if (!token || !booking) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<IntentRes>(`/bookings/${reference}/payments`, { method: "POST", token, body: { method, ...(provider ? { provider } : {}), ...(split || leg === "USD" ? { amountMinor: legAmountMinor } : {}) } });
      setIntent(r.intent);
      setBooking(r.booking);
    } catch (e) {
      handle(e);
    } finally {
      setBusy(false);
    }
  }

  async function simulate(outcome: "success" | "fail") {
    if (!token || !intent) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ payment: { status: string }; booking: PublicBooking }>(`/bookings/${reference}/payments/${intent.id}/simulate`, { method: "POST", token, body: { outcome } });
      setBooking(r.booking);
      setIntent(null);
      if (r.payment.status === "FAILED") setMsg({ tone: "error", text: t("payment.failed") });
      else if (r.booking.status === "CONFIRMED") router.replace(`/${locale}/booking/${reference}`);
      else setMsg({ tone: "ok", text: t("payment.success") });
    } catch (e) {
      handle(e);
    } finally {
      setBusy(false);
    }
  }

  function handle(e: unknown) {
    if (e instanceof ApiError && e.code === "HOLD_EXPIRED") setMsg({ tone: "error", text: t("payment.holdLost"), retry: true });
    else if (e instanceof ApiError && e.code === "SEAT_LOST") setMsg({ tone: "error", text: t("payment.seatLost"), retry: true });
    else setMsg({ tone: "error", text: t("common.error") });
    if (token) void refresh(token);
  }

  if (loadError) {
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
  if (!booking) return <p className="animate-pulse-soft text-ink-500">{t("common.loading")}</p>;

  const trip = booking.trip;
  const usdTotal = booking.total.usdCents;
  const paidLabel = booking.paidUsdCents > 0 ? formatUsd(booking.paidUsdCents) : null;

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="space-y-6">
        {/* ── currency choice ── */}
        <section className="rounded-2xl bg-white p-5 shadow-card ring-1 ring-ink-900/5">
          <h2 className="font-display text-2xl font-extrabold text-ink-950">{t("payment.payIn")}</h2>
          <div role="radiogroup" className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(11.5rem,1fr))] gap-3">
            {([
              ["usd", t("payment.payUsd"), formatUsd(booking.due.usdCents)],
              ["idr", t("payment.payIdr"), formatIdr(booking.due.idr)],
              ["split", t("payment.paySplit"), "USD + IDR"],
            ] as const).map(([m, label, sub]) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                disabled={busy || (usdLegPaid && m !== "split") || (booking.paidUsdCents > 0 && m === "usd")}
                onClick={() => setMode(m)}
                className={cn("rounded-xl border-2 p-4 text-left transition disabled:opacity-40", mode === m ? "border-brand-600 bg-brand-50" : "border-ink-900/10 hover:border-flame-500")}
              >
                <span className="block text-sm font-bold text-ink-800">{label}</span>
                <span className="mt-1 block whitespace-nowrap font-display text-lg font-extrabold text-brand-600 tabular-nums">{sub}</span>
              </button>
            ))}
          </div>

          {mode === "split" && !usdLegPaid ? (
            <div className="mt-5 rounded-xl bg-mist-100 p-4">
              <label htmlFor="usd-split" className="flex items-baseline justify-between text-sm font-bold text-ink-800">
                {t("payment.splitUsdPart")}
                <span className="font-display text-2xl font-extrabold text-brand-600 tabular-nums">{formatUsd(usdPortion)}</span>
              </label>
              <input
                id="usd-split"
                type="range"
                min={100}
                max={Math.max(100, usdTotal - 100)}
                step={100}
                value={usdPortion}
                onChange={(e) => setUsdPortion(Number(e.target.value))}
                className="mt-3 w-full accent-brand-600"
              />
              <p className="mt-2 text-sm font-semibold text-ink-700">
                {t("payment.splitIdrPart")}: <span className="font-bold text-ink-950 tabular-nums">{split ? formatIdr(split.idrPortion) : ""}</span>
              </p>
              <p className="mt-1 text-xs font-medium text-ink-500">{t("payment.leg", { n: 1, total: 2 })} · USD → {t("payment.leg", { n: 2, total: 2 })} · IDR</p>
            </div>
          ) : null}
          {mode === "split" && usdLegPaid ? (
            <p className="mt-4 rounded-xl bg-flame-100 px-4 py-3 text-sm font-bold text-flame-700">{t("payment.leg", { n: 2, total: 2 })} · {t("payment.dueNow")}: {formatIdr(booking.due.idr)}</p>
          ) : null}
        </section>

        {/* ── methods ── */}
        <section className="rounded-2xl bg-white p-5 shadow-card ring-1 ring-ink-900/5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-2xl font-extrabold text-ink-950">{t("payment.chooseMethod")}</h2>
            <span className="rounded-full bg-flame-100 px-3 py-1 text-xs font-bold text-flame-700">{t("payment.simulated")}</span>
          </div>
          <p className="mt-1 text-sm font-semibold text-ink-500">{leg === "IDR" ? t("payment.indonesian") : t("payment.international")} · {leg === "IDR" ? formatIdr(legAmountMinor) : formatUsd(legAmountMinor)}</p>

          <div role="radiogroup" className="mt-4 grid gap-3 sm:grid-cols-2">
            {(leg === "IDR"
              ? ([["QRIS", t("payment.qris"), QrCode], ["BANK_VA", t("payment.virtualAccount"), Building2], ["EWALLET", t("payment.ewallet"), Smartphone]] as const)
              : ([["CARD", t("payment.card"), CreditCard], ["TL_BANK", t("payment.tlBank"), Banknote]] as const)
            ).map(([m, label, Icon]) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={method === m}
                disabled={busy || !!intent}
                onClick={() => {
                  setMethod(m);
                  setProvider(m === "BANK_VA" ? "BCA" : m === "EWALLET" ? "GOPAY" : m === "TL_BANK" ? "BNU" : "");
                }}
                className={cn("flex items-center gap-3 rounded-xl border-2 p-4 text-left font-bold transition disabled:opacity-50", method === m ? "border-brand-600 bg-brand-50" : "border-ink-900/10 hover:border-flame-500")}
              >
                <Icon className="h-6 w-6 text-brand-600" aria-hidden />
                {label}
              </button>
            ))}
          </div>

          {!intent && (method === "BANK_VA" || method === "EWALLET" || method === "TL_BANK") ? (
            <div className="mt-4">
              <label htmlFor="provider" className="mb-1 block text-xs font-bold uppercase tracking-wider text-ink-500">{method === "EWALLET" ? t("payment.ewallet") : t("payment.vaBank")}</label>
              <select id="provider" value={provider} onChange={(e) => setProvider(e.target.value)} className="h-12 w-full rounded-xl border border-ink-900/10 bg-white px-3 font-medium">
                {method === "BANK_VA" ? VA_BANKS.map((b) => <option key={b} value={b}>{b}</option>) : null}
                {method === "EWALLET" ? EWALLETS.map((b) => <option key={b} value={b}>{b}</option>) : null}
                {method === "TL_BANK" ? TL_BANKS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>) : null}
              </select>
            </div>
          ) : null}

          {/* instructions after the intent exists */}
          {intent ? (
            <div className="mt-5 rounded-xl border-2 border-dashed border-flame-500 bg-mist-50 p-5">
              {intent.instructions.kind === "QR" && intent.instructions.qrPayload ? (
                <div className="flex flex-col items-center gap-3 text-center">
                  <QrImage value={intent.instructions.qrPayload} size={200} label="QRIS" />
                  <p className="text-sm font-semibold text-ink-700">{t("payment.scanQris")}</p>
                </div>
              ) : null}
              {intent.instructions.kind === "VA" ? (
                <dl className="space-y-2 text-sm">
                  <div><dt className="text-xs font-bold uppercase tracking-wider text-ink-500">{t("payment.vaBank")}</dt><dd className="font-bold">{intent.instructions.provider}</dd></div>
                  <div><dt className="text-xs font-bold uppercase tracking-wider text-ink-500">{t("payment.vaNumber")}</dt><dd className="font-display text-3xl font-extrabold tracking-widest tabular-nums">{intent.instructions.vaNumber}</dd></div>
                </dl>
              ) : null}
              {intent.instructions.kind === "EWALLET" ? <p className="font-semibold">{t("payment.ewalletOpen", { provider: intent.instructions.provider ?? "" })}</p> : null}
              {intent.instructions.kind === "REDIRECT" ? <p className="font-semibold">{t("payment.cardRedirect")}</p> : null}
              <p className="mt-3 text-sm font-bold text-ink-800">{t("payment.transferExactly")}: <span className="font-display text-xl text-brand-600 tabular-nums">{intent.currency === "IDR" ? formatIdr(intent.amountMinor) : formatUsd(intent.amountMinor)}</span></p>

              <div className="mt-4 flex flex-wrap gap-3">
                <Button onClick={() => simulate("success")} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{t("payment.simulateSuccess")}</Button>
                <Button variant="outline" onClick={() => simulate("fail")} disabled={busy}>{t("payment.simulateFail")}</Button>
              </div>
            </div>
          ) : (
            <Button size="lg" className="mt-5 w-full" onClick={start} disabled={busy || expired || legAmountMinor <= 0}>
              {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : null}
              {t("payment.payNow")} · {leg === "IDR" ? formatIdr(legAmountMinor) : formatUsd(legAmountMinor)}
              <ArrowRight className="h-5 w-5" aria-hidden />
            </Button>
          )}

          {msg ? (
            <p role={msg.tone === "error" ? "alert" : "status"} className={cn("mt-4 flex flex-wrap items-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold", msg.tone === "error" ? "bg-danger-50 text-danger-700" : "bg-emerald-50 text-emerald-800")}>
              {msg.tone === "error" ? <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden /> : null}
              {msg.text}
              {msg.retry ? <Link href={`/${locale}/search?from=${trip.from.code}&to=${trip.to.code}&date=${trip.departsAt.slice(0, 10)}&pax=${booking.seats.length}`} className="underline">{t("nav.routes")}</Link> : null}
            </p>
          ) : null}
          {expired && !msg ? <p role="alert" className="mt-4 rounded-xl bg-danger-50 px-4 py-3 text-sm font-semibold text-danger-700">{t("payment.holdLost")}</p> : null}
        </section>
      </div>

      {/* ── summary ── */}
      <aside className="lg:sticky lg:top-28 lg:self-start">
        <div className="overflow-hidden rounded-2xl bg-white shadow-card ring-1 ring-ink-900/5">
          <div className="night-backdrop p-5 text-white">
            <p className="text-xs font-bold uppercase tracking-wider text-flame-300">{t("booking.reference")}</p>
            <p className="font-display text-3xl font-extrabold tracking-widest">{booking.reference}</p>
            <p className="mt-3 font-display text-2xl font-extrabold leading-none">{trip.from.city} <ArrowRight className="mx-1 inline h-4 w-4 text-flame-400" aria-hidden /> {trip.to.city}</p>
            <p className="mt-2 text-sm font-semibold tabular-nums text-mist-100">{formatTimeIn(trip.departsAt, trip.from.zone)} {trip.from.zone} / {formatTimeIn(trip.departsAt, trip.from.zone === "WITA" ? "TLT" : "WITA")} {trip.from.zone === "WITA" ? "TLT" : "WITA"}</p>
          </div>
          <div className="space-y-4 p-5">
            {booking.status === "PENDING_PAYMENT" && booking.holdExpiresAt ? (
              <p role="timer" aria-live="off" className={cn("flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-bold tabular-nums", remaining < 120_000 ? "bg-danger-50 text-danger-700" : "bg-flame-100 text-flame-700")}>
                <Timer className="h-4 w-4 shrink-0" aria-hidden />
                {t("payment.timeLeft", { time: fmt(remaining) })}
              </p>
            ) : null}
            <ul className="space-y-1 text-sm">
              {booking.passengers.map((p) => (
                <li key={p.id} className="flex justify-between gap-3"><span className="font-semibold">{p.fullName}</span><span className="font-bold text-brand-600">{p.seat}</span></li>
              ))}
            </ul>
            <div className="border-t border-dashed border-ink-900/15 pt-4">
              <div className="flex items-end justify-between">
                <span className="text-sm font-bold uppercase tracking-wider text-ink-500">{t("payment.total")}</span>
                <div className="text-right">
                  <p className="font-display text-4xl font-extrabold leading-none text-brand-600 tabular-nums">{booking.total.usdLabel}</p>
                  <p className="mt-1 text-sm font-bold tabular-nums">{booking.total.idrLabel}</p>
                </div>
              </div>
              {paidLabel ? <p className="mt-2 flex justify-between text-sm font-semibold text-emerald-700"><span>{t("payment.paidSoFar")}</span><span className="tabular-nums">{paidLabel}</span></p> : null}
              <p className="mt-2 text-right text-[11px] font-medium text-ink-500">{t("payment.exchangeRate")}: {formatRate(booking.fx)}</p>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
