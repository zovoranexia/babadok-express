import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { SEAT_ID_PATTERN, createT, isLocale, localDateKey, type Locale } from "@babadok/shared";
import { PassengerForm } from "@/components/passenger-form";
import { TaisBand } from "@/components/tais-band";
import { getDeparture } from "@/lib/api";

export const metadata: Metadata = { title: "Passengers" };

export default async function PassengersPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ trip?: string; seats?: string; from?: string; to?: string }> }) {
  const { locale: raw } = await params;
  if (!isLocale(raw)) notFound();
  const locale: Locale = raw;
  const t = createT(locale);
  const { trip, seats: seatsRaw, from, to } = await searchParams;

  const seats = [...new Set((seatsRaw ?? "").split(",").filter((s) => SEAT_ID_PATTERN.test(s)))].slice(0, 6);
  if (!trip || seats.length === 0) notFound();
  const res = await getDeparture(trip, from, to);
  if (!res) notFound();

  // Passport validity is measured against the date the traveller crosses out of their origin.
  const travelDate = localDateKey(res.departure.departsAt, res.departure.from.zone);

  return (
    <div>
      <div className="tais-backdrop text-white">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
          <p className="font-display text-sm font-bold uppercase tracking-[0.22em] text-gold-300">{res.departure.from.city} → {res.departure.to.city} · {travelDate}</p>
          <h1 className="mt-1 font-display text-4xl font-extrabold uppercase sm:text-5xl">{t("passenger.title")}</h1>
          <p className="mt-2 text-cream-100/90">{t("passenger.subtitle")}</p>
        </div>
        <TaisBand />
      </div>
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <PassengerForm locale={locale} seats={seats} travelDate={travelDate} tripId={res.departure.id} fromCode={res.departure.from.code} toCode={res.departure.to.code} />
      </div>
    </div>
  );
}
