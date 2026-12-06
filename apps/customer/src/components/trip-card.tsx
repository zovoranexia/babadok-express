import Link from "next/link";
import { ArrowRight, Armchair, Droplets, Landmark, Plug, Snowflake, Wifi } from "lucide-react";
import { LOCALE_LABELS, createT, formatDateIn, formatDuration, formatRate, formatTimeIn, type FxRate, type Locale } from "@babadok/shared";
import { buttonVariants } from "@/components/ui/button";
import type { Departure } from "@/lib/api";
import { cn } from "@/lib/utils";

const FACILITY_ICON: Record<string, { icon: typeof Snowflake; label: string }> = {
  AC: { icon: Snowflake, label: "A/C" },
  USB: { icon: Plug, label: "USB" },
  WIFI: { icon: Wifi, label: "Wi-Fi" },
  RECLINING: { icon: Armchair, label: "Reclining" },
  TOILET: { icon: Droplets, label: "WC" },
};

/** One zone, plus the equivalent in the other zone — "06:00 WITA · 07:00 TLT". */
function DualClock({ iso, zone, locale, big }: { iso: string; zone: "WITA" | "TLT"; locale: Locale; big?: boolean }) {
  const other = zone === "WITA" ? "TLT" : "WITA";
  return (
    <div className="leading-tight">
      <div className={cn("font-display font-extrabold tabular-nums text-ink-950", big ? "text-4xl" : "text-3xl")}>
        {formatTimeIn(iso, zone)}
        <span className="ml-1.5 text-sm font-bold tracking-wider text-crimson-600">{zone}</span>
      </div>
      <div className="text-xs font-semibold tabular-nums text-ink-500">
        {formatTimeIn(iso, other)} {other}
      </div>
    </div>
  );
}

export function TripCard({ trip, locale, pax, fx, query }: { trip: Departure; locale: Locale; pax: number; fx: FxRate; query: string }) {
  const t = createT(locale);
  const intl = LOCALE_LABELS[locale].intl;
  const soldOut = trip.seatsLeft < pax;
  const low = trip.seatsLeft <= 6;
  const totalLabel = pax > 1 ? `${pax} × ` : "";

  return (
    <article className="group relative overflow-hidden rounded-2xl bg-white shadow-card ring-1 ring-ink-900/5 transition hover:ring-gold-500/60">
      <div className="absolute inset-y-0 left-0 w-1.5 bg-gradient-to-b from-crimson-600 via-gold-500 to-ink-900" aria-hidden />
      <div className="grid gap-5 p-5 pl-7 md:grid-cols-[1fr_auto] md:items-center">
        <div>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs font-bold">
            <span className="rounded-full bg-ink-900 px-2.5 py-1 uppercase tracking-wider text-cream-100">{t(trip.busClass === "EXECUTIVE" ? "search.executive" : "search.economy")}</span>
            <span className="text-ink-500">{trip.operator.name}</span>
            <span className="text-ink-300">·</span>
            <span className="text-ink-500">{formatDateIn(trip.departsAt, trip.from.zone, intl)}</span>
          </div>

          <div className="grid grid-cols-[auto_1fr_auto] items-center gap-4">
            <div>
              <DualClock iso={trip.departsAt} zone={trip.from.zone} locale={locale} big />
              <p className="mt-1 text-sm font-semibold text-ink-800">{trip.from.city}</p>
              <p className="text-xs text-ink-500">{trip.from.name}</p>
            </div>

            <div className="flex flex-col items-center gap-1 px-1 text-center">
              <span className="text-xs font-bold tabular-nums text-ink-500">{formatDuration(trip.durationMinutes)}</span>
              <div className="relative flex w-full items-center" aria-hidden>
                <span className="h-2.5 w-2.5 rounded-full border-2 border-crimson-600 bg-white" />
                <span className="h-0.5 flex-1 bg-gradient-to-r from-crimson-600 to-gold-500" />
                {trip.borderStops.length > 0 ? <Landmark className="mx-1 h-4 w-4 shrink-0 text-gold-600" /> : null}
                <span className="h-0.5 flex-1 bg-gradient-to-r from-gold-500 to-ink-900" />
                <ArrowRight className="h-4 w-4 shrink-0 text-ink-900" />
              </div>
              {trip.crossesBorder ? <span className="text-[11px] font-bold uppercase tracking-wider text-gold-700">{t("trip.crossesBorder")}</span> : null}
            </div>

            <div className="text-right">
              <div className="flex justify-end">
                <DualClock iso={trip.arrivesAt} zone={trip.to.zone} locale={locale} big />
              </div>
              <p className="mt-1 text-sm font-semibold text-ink-800">{trip.to.city}</p>
              <p className="text-xs text-ink-500">{trip.to.name}</p>
            </div>
          </div>

          {trip.borderStops.length > 0 ? (
            <ul className="mt-4 flex flex-wrap gap-2 text-xs">
              {trip.borderStops.map((b) => (
                <li key={b.code} className="flex items-center gap-1.5 rounded-lg bg-gold-100 px-2.5 py-1.5 font-semibold text-gold-700">
                  <Landmark className="h-3.5 w-3.5" aria-hidden />
                  {t("trip.borderStop", { minutes: b.bufferMinutes, gate: b.name })}
                </li>
              ))}
            </ul>
          ) : null}

          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium text-ink-500">
            {trip.facilities.map((f) => {
              const meta = FACILITY_ICON[f];
              if (!meta) return null;
              const Icon = meta.icon;
              return (
                <li key={f} className="flex items-center gap-1">
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                  {meta.label}
                </li>
              );
            })}
          </ul>
        </div>

        <div className="flex items-end justify-between gap-4 border-t border-dashed border-ink-900/15 pt-4 md:min-w-[210px] md:flex-col md:items-end md:border-l md:border-t-0 md:pl-6 md:pt-0">
          <div className="md:text-right">
            <p className="text-[11px] font-bold uppercase tracking-wider text-ink-500">
              {t("trip.fromPrice")} · {t("trip.perPerson")}
            </p>
            <p className="font-display text-4xl font-extrabold leading-none text-crimson-600">{trip.price.usdLabel}</p>
            <p className="mt-0.5 text-sm font-bold text-ink-800">{trip.price.idrLabel}</p>
            <p className="mt-0.5 text-[10px] font-medium text-ink-500" title={formatRate(fx)}>
              {formatRate(fx)}
            </p>
            {pax > 1 ? <p className="mt-1 text-xs font-semibold text-ink-700">{totalLabel}{trip.price.usdLabel}</p> : null}
          </div>
          <div className="flex flex-col items-end gap-2">
            <p className={cn("text-xs font-bold", soldOut ? "text-crimson-600" : low ? "text-crimson-600" : "text-emerald-700")}>
              {soldOut ? t("trip.soldOut") : t("trip.seatsLeft", { count: trip.seatsLeft })}
            </p>
            {soldOut ? (
              <span className={cn(buttonVariants({ variant: "outline", size: "md" }), "pointer-events-none opacity-50")}>{t("trip.soldOut")}</span>
            ) : (
              <Link href={`/${locale}/trips/${trip.id}/seats?${query}`} className={buttonVariants({ variant: "gold", size: "md" })}>
                {t("trip.selectSeats")}
                <ArrowRight className="h-4 w-4" />
              </Link>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
